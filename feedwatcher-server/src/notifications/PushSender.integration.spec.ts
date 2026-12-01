import { Span } from "@opentelemetry/sdk-trace";
import {
  DbUtilsGetDatabase,
  DbUtilsInit,
  DbUtilsQuerySQL,
  DbUtilsSetOTel,
} from "@devopsplaybook.io/common-utils";
import { StandardTracer } from "@devopsplaybook.io/otel-utils";
import * as fs from "fs-extra";
import * as os from "os";
import * as path from "path";
import { Config } from "../Config";
import { OTelLogger, OTelSetTracer, OTelTracer } from "../OTelContext";
import {
  PushSenderGetPublicKey,
  PushSenderInit,
  PushSenderIsEnabled,
} from "./PushSender";

const SQL_DIR = path.join(__dirname, "..", "..", "sql");

const otelBootstrapConfig = new Config();
OTelSetTracer(new StandardTracer(otelBootstrapConfig));
DbUtilsSetOTel(OTelTracer(), OTelLogger());

let tempDirs: string[] = [];

function newTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedwatcher-vapid-"));
  tempDirs.push(dir);
  return dir;
}

function newConfig(dataDir: string): Config {
  const config = new Config();
  config.DATA_DIR = dataDir;
  config.DATABASE_TYPE = "sqlite";
  config.VAPID_PUBLIC_KEY = "";
  config.VAPID_PRIVATE_KEY = "";
  return config;
}

async function initDb(config: Config): Promise<Span> {
  const span = OTelTracer().startSpan("test");
  await DbUtilsInit(span, config, SQL_DIR);
  return span;
}

function closeDb(): void {
  const db = DbUtilsGetDatabase();
  if (db && typeof db.close === "function") {
    try {
      db.close();
    } catch {
      // already closed
    }
  }
}

afterEach(() => {
  closeDb();
  for (const dir of tempDirs) {
    fs.removeSync(dir);
  }
  tempDirs = [];
});

test("persists generated VAPID keys in a fresh metadata table and reuses them", async () => {
  const dataDir = newTempDir();

  const firstConfig = newConfig(dataDir);
  const firstSpan = await initDb(firstConfig);
  await PushSenderInit(firstSpan, firstConfig);

  expect(PushSenderIsEnabled()).toBe(true);
  const generatedPublicKey = PushSenderGetPublicKey();
  expect(generatedPublicKey).not.toBe("");

  const rows = await DbUtilsQuerySQL(
    firstSpan,
    "SELECT type, value FROM metadata WHERE type IN ('vapid_public_key', 'vapid_private_key')",
  );
  expect(rows).toHaveLength(2);
  const stored = Object.fromEntries(
    rows.map((row: any) => [row.type, row.value]),
  );
  expect(typeof stored.vapid_public_key).toBe("string");
  expect(typeof stored.vapid_private_key).toBe("string");
  expect(stored.vapid_public_key).toBe(generatedPublicKey);

  // Reboot on the same data directory: the stored keys must be reused, not
  // regenerated.
  closeDb();
  const secondConfig = newConfig(dataDir);
  const secondSpan = await initDb(secondConfig);
  await PushSenderInit(secondSpan, secondConfig);

  expect(PushSenderIsEnabled()).toBe(true);
  expect(PushSenderGetPublicKey()).toBe(generatedPublicKey);
});
