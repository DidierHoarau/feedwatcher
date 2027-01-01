import { Span } from "@opentelemetry/sdk-trace";
import {
  DbUtilsExecSQL,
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
  normalizeSourceLabels,
  SourceLabelsDataSetSourceLabels,
} from "./SourceLabelsData";
import { SourcesDataInvalidateUserCache } from "./SourcesData";

jest.mock("./SourcesData", () => {
  const actual = jest.requireActual("./SourcesData");
  return {
    ...actual,
    SourcesDataInvalidateUserCache: jest.fn(),
  };
});

const SQL_DIR = path.join(__dirname, "..", "..", "sql");

const otelBootstrapConfig = new Config();
OTelSetTracer(new StandardTracer(otelBootstrapConfig));
DbUtilsSetOTel(OTelTracer(), OTelLogger());

let tempDirs: string[] = [];
let span: Span;

beforeEach(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedwatcher-labels-"));
  tempDirs.push(dir);
  const config = new Config();
  config.DATA_DIR = dir;
  config.DATABASE_TYPE = "sqlite";
  span = OTelTracer().startSpan("test");
  await DbUtilsInit(span, config, SQL_DIR);
  await DbUtilsExecSQL(
    span,
    "INSERT INTO sources (id, userId, name, info) VALUES (?, ?, ?, ?)",
    ["src-1", "user-1", "Test Source", JSON.stringify({})],
  );
  jest.clearAllMocks();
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

async function storedLabels(): Promise<string[]> {
  const rows = await DbUtilsQuerySQL(
    span,
    "SELECT name FROM sources_labels WHERE sourceId = ? ORDER BY name",
    ["src-1"],
  );
  return rows.map((row) => row.name);
}

function failOnBoomTrigger(): void {
  DbUtilsGetDatabase().exec(
    "CREATE TRIGGER boom_trig BEFORE INSERT ON sources_labels " +
      "WHEN NEW.name = 'boom' BEGIN SELECT RAISE(ABORT, 'boom'); END;",
  );
}

describe("normalizeSourceLabels", () => {
  test("trims, drops empties/oversized, de-duplicates and caps the count", () => {
    const labels = [" news ", "news", "", "   ", "tech", "x".repeat(201)];
    expect(normalizeSourceLabels(labels)).toEqual(["news", "tech"]);

    const many = Array.from({ length: 60 }, (_, index) => `label-${index}`);
    expect(normalizeSourceLabels(many)).toHaveLength(50);
  });
});

describe("SourceLabelsDataSetSourceLabels (sqlite)", () => {
  test("stores the normalized labels", async () => {
    await SourceLabelsDataSetSourceLabels(span, "src-1", [
      " news ",
      "news",
      "  ",
      "",
      "tech",
      "x".repeat(201),
    ]);

    expect(await storedLabels()).toEqual(["news", "tech"]);
  });

  test("caps the stored labels at 50", async () => {
    const labels = Array.from({ length: 60 }, (_, index) => `label-${index}`);
    await SourceLabelsDataSetSourceLabels(span, "src-1", labels);

    expect((await storedLabels()).length).toBe(50);
  });

  test("replacing an existing set removes the old rows", async () => {
    await SourceLabelsDataSetSourceLabels(span, "src-1", ["old"]);
    await SourceLabelsDataSetSourceLabels(span, "src-1", ["new"]);

    expect(await storedLabels()).toEqual(["new"]);
  });

  test("an empty array deletes all labels", async () => {
    await SourceLabelsDataSetSourceLabels(span, "src-1", ["old", "older"]);
    await SourceLabelsDataSetSourceLabels(span, "src-1", []);

    expect(await storedLabels()).toEqual([]);
  });

  test("is atomic: an insert failure rolls the delete back", async () => {
    await SourceLabelsDataSetSourceLabels(span, "src-1", ["old"]);
    failOnBoomTrigger();

    await expect(
      SourceLabelsDataSetSourceLabels(span, "src-1", ["new", "boom"]),
    ).rejects.toThrow();

    expect(await storedLabels()).toEqual(["old"]);
  });

  test("invalidates the cache once on success", async () => {
    await SourceLabelsDataSetSourceLabels(span, "src-1", ["a"]);

    expect(SourcesDataInvalidateUserCache).toHaveBeenCalledTimes(1);
    expect(SourcesDataInvalidateUserCache).toHaveBeenCalledWith(
      expect.anything(),
      "user-1",
    );
  });

  test("does not invalidate the cache on failure", async () => {
    failOnBoomTrigger();

    await expect(
      SourceLabelsDataSetSourceLabels(span, "src-1", ["boom"]),
    ).rejects.toThrow();

    expect(SourcesDataInvalidateUserCache).not.toHaveBeenCalled();
  });

  test("does not throw when the source was deleted concurrently (L28)", async () => {
    await expect(
      SourceLabelsDataSetSourceLabels(span, "missing-source", ["news"]),
    ).resolves.toBeUndefined();

    expect(SourcesDataInvalidateUserCache).not.toHaveBeenCalled();
  });
});
