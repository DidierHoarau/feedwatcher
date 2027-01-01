import { Span } from "@opentelemetry/sdk-trace";
import Database from "better-sqlite3";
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
import { Rules } from "../model/Rules";
import { OTelLogger, OTelSetTracer, OTelTracer } from "../OTelContext";
import {
  RulesDataGet,
  RulesDataListForUser,
  RulesDataUpdate,
} from "./RulesData";

const SQL_DIR = path.join(__dirname, "..", "..", "sql");

const otelBootstrapConfig = new Config();
OTelSetTracer(new StandardTracer(otelBootstrapConfig));
DbUtilsSetOTel(OTelTracer(), OTelLogger());

let tempDirs: string[] = [];
let span: Span;

beforeEach(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedwatcher-rules-"));
  tempDirs.push(dir);
  const config = new Config();
  config.DATA_DIR = dir;
  config.DATABASE_TYPE = "sqlite";
  span = OTelTracer().startSpan("test");
  await DbUtilsInit(span, config, SQL_DIR);
});

afterEach(() => {
  const db = DbUtilsGetDatabase();
  if (db && typeof db.close === "function") {
    try {
      db.close();
    } catch {
      // already closed
    }
  }
  for (const dir of tempDirs) {
    fs.removeSync(dir);
  }
  tempDirs = [];
});

describe("RulesData", () => {
  test("updating twice keeps a single row per user (M8)", async () => {
    const first = new Rules();
    first.userId = "user-1";
    first.info = [{ id: "rule-1" } as any];
    await RulesDataUpdate(span, first);

    const second = new Rules();
    second.userId = "user-1";
    second.info = [{ id: "rule-2" } as any];
    await RulesDataUpdate(span, second);

    const rows = await DbUtilsQuerySQL(
      span,
      "SELECT * FROM rules WHERE userId = ?",
      ["user-1"],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(second.id);

    const loaded = await RulesDataGet(span, second.id);
    expect(loaded.id).toBe(second.id);
    expect(loaded.userId).toBe("user-1");
    expect(loaded.info).toEqual([{ id: "rule-2" }]);

    const listed = await RulesDataListForUser(span, "user-1");
    expect(listed.id).toBe(second.id);
    expect(listed.info).toEqual([{ id: "rule-2" }]);

    const oldRule = await RulesDataGet(span, first.id);
    expect(oldRule.id).toBeTruthy();
    expect(oldRule.id).not.toBe(first.id);
  });

  test("enforces a unique index on rules.userId (M8)", async () => {
    const db = DbUtilsGetDatabase();
    const indexes = db.pragma("index_list('rules')") as any[];
    const uniqueUserId = indexes.find(
      (index) => index.name === "rules_userId",
    );
    expect(uniqueUserId).toBeTruthy();
    expect(uniqueUserId.unique).toBe(1);
  });

  test("migration deduplicates legacy duplicate rows keeping the latest (M8)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedwatcher-rules-mig-"));
    tempDirs.push(dir);
    const legacyDb = new Database(path.join(dir, "legacy.sqlite"));
    legacyDb.exec(
      "CREATE TABLE rules (id VARCHAR(50) NOT NULL, userId VARCHAR(50) NOT NULL, info TEXT NOT NULL)",
    );
    legacyDb
      .prepare("INSERT INTO rules (id, userId, info) VALUES (?, ?, ?)")
      .run("rule-old", "user-1", JSON.stringify([]));
    legacyDb
      .prepare("INSERT INTO rules (id, userId, info) VALUES (?, ?, ?)")
      .run("rule-new", "user-1", JSON.stringify([]));
    legacyDb.exec(fs.readFileSync(path.join(SQL_DIR, "init-0019.sql"), "utf8"));
    const rows = legacyDb
      .prepare("SELECT id FROM rules WHERE userId = ?")
      .all("user-1") as any[];
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("rule-new");
    legacyDb.close();
  });
});
