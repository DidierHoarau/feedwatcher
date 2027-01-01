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
import * as http from "http";
import * as os from "os";
import * as path from "path";
import { Config } from "../../Config";
import { Source } from "../../model/Source";
import { OTelLogger, OTelSetTracer, OTelTracer } from "../../OTelContext";
import { ProcessorsFetchSourceItems, ProcessorsInit } from "../Processors";
import { ProcessorsFetchFailureLogMessage } from "../Processors";
import { ProcessorsFetchFailuresSummary } from "../Processors";

const ssrfHttp = require("../../../processors-system/lib/ssrf-http.js");

const SQL_DIR = path.join(__dirname, "..", "..", "..", "sql");
const PROCESSORS_SYSTEM_DIR = path.join(__dirname, "..", "..", "..", "processors-system");

const otelBootstrapConfig = new Config();
OTelSetTracer(new StandardTracer(otelBootstrapConfig));
DbUtilsSetOTel(OTelTracer(), OTelLogger());

const RSS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Local RSS Feed</title>
    <item>
      <title>RSS Item A</title>
      <link>https://example.com/rss-a</link>
      <guid>https://example.com/rss-a</guid>
      <pubDate>Wed, 01 Oct 2025 12:00:00 GMT</pubDate>
      <description>A</description>
    </item>
    <item>
      <title>RSS Item B</title>
      <link>https://example.com/rss-b</link>
      <guid>https://example.com/rss-b</guid>
      <pubDate>Thu, 02 Oct 2025 12:00:00 GMT</pubDate>
      <description>B</description>
    </item>
  </channel>
</rss>`;

const PODCAST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Local Podcast</title>
    <item>
      <title>Episode 1</title>
      <link>https://example.com/episode-1</link>
      <guid>https://example.com/episode-1</guid>
      <pubDate>Wed, 01 Oct 2025 12:00:00 GMT</pubDate>
      <enclosure url="https://example.com/episode-1.mp3" type="audio/mpeg" length="1"/>
    </item>
  </channel>
</rss>`;

const OLD_FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Old Feed</title>
    <item>
      <title>Old Item</title>
      <link>https://example.com/old-item</link>
      <guid>https://example.com/old-item</guid>
      <pubDate>Tue, 15 Dec 2026 12:00:00 GMT</pubDate>
      <description>Old</description>
    </item>
  </channel>
</rss>`;

const NEW_FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>New Feed</title>
    <item>
      <title>New Item A</title>
      <link>https://example.com/new-a</link>
      <guid>https://example.com/new-a</guid>
      <pubDate>Wed, 01 Jan 2025 12:00:00 GMT</pubDate>
      <description>New A</description>
    </item>
    <item>
      <title>New Item B</title>
      <link>https://example.com/new-b</link>
      <guid>https://example.com/new-b</guid>
      <pubDate>Thu, 02 Jan 2025 12:00:00 GMT</pubDate>
      <description>New B</description>
    </item>
  </channel>
</rss>`;

const ATOM_XML = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Local Atom Feed</title>
  <updated>2025-10-02T12:00:00Z</updated>
  <entry>
    <title>Atom Item A</title>
    <link href="https://example.com/atom-a"/>
    <id>https://example.com/atom-a</id>
    <updated>2025-10-01T12:00:00Z</updated>
    <summary>A</summary>
  </entry>
</feed>`;

interface RequestRecord {
  url: string;
  headers: http.IncomingHttpHeaders;
}

let tempDir: string;
let processorsUserDir: string;
let server: http.Server;
let baseUrl: string;
let requests: RequestRecord[];
let connectionCount: number;
let handler: (req: http.IncomingMessage, res: http.ServerResponse) => void;
let span: Span;

function send(res: http.ServerResponse, status: number, headers: any, body = ""): void {
  res.writeHead(status, headers);
  res.end(body);
}

// A user processor fixture that never performs HTTP requests: it exercises
// per-item identity, same-timestamp items and invalid dates end-to-end.
const FIXTURE_PROCESSOR = `
module.exports = {
  getInfo: () => ({
    title: "Same URL Fixture",
    description: "Test fixture",
    icon: "gear",
  }),
  test: async (source) => {
    const url = (source.info && source.info.url) || "";
    if (
      url.includes("/same-url") ||
      url.includes("/same-timestamp") ||
      url.includes("/bad-date") ||
      url.includes("/fallthrough")
    ) {
      return { name: "Fixture Source", icon: "gear" };
    }
    return null;
  },
  fetchLatest: async (source, lastSourceItemSaved) => {
    const url = source.info.url;
    if (url.includes("/fallthrough")) {
      throw new Error("first matching processor failed");
    }
    if (url.includes("/same-url")) {
      return [
        { url, title: "Same A", content: "", datePublished: new Date("2025-01-01T00:00:00Z"), info: { itemId: "a" } },
        { url, title: "Same B", content: "", datePublished: new Date("2025-01-02T00:00:00Z"), info: { itemId: "b" } },
        { url, title: "Same C", content: "", datePublished: new Date("2025-01-03T00:00:00Z"), info: { itemId: "c" } },
      ];
    }
    if (url.includes("/same-timestamp")) {
      const date = new Date("2025-02-01T00:00:00Z");
      const items = [
        { url, title: "Timestamp A", content: "", datePublished: date, info: { itemId: "a" } },
      ];
      if (lastSourceItemSaved) {
        items.push({ url, title: "Timestamp C", content: "", datePublished: date, info: { itemId: "c" } });
      }
      return items;
    }
    if (url.includes("/bad-date")) {
      return [
        { url, title: "Bad Date Good 1", content: "", datePublished: new Date("2025-03-01T00:00:00Z"), info: { itemId: "good-1" } },
        { url, title: "Bad Date Invalid", content: "", datePublished: "not a date", info: { itemId: "bad" } },
        { url, title: "Bad Date Good 2", content: "", datePublished: "2025-03-02T00:00:00.000Z", info: { itemId: "good-2" } },
      ];
    }
    return [];
  },
};
`;

const FALLTHROUGH_FALLBACK_PROCESSOR = `
module.exports = {
  getInfo: () => ({
    title: "Fallthrough Fallback",
    description: "Test fixture",
    icon: "gear",
  }),
  test: async (source) => {
    const url = (source.info && source.info.url) || "";
    if (url.includes("/fallthrough")) {
      return { name: "Fallback Source", icon: "gear" };
    }
    return null;
  },
  fetchLatest: async (source) => {
    globalThis.__fallthroughFallbackCalls =
      (globalThis.__fallthroughFallbackCalls || 0) + 1;
    return [
      {
        url: source.info.url + "/item",
        title: "Fallback Item",
        content: "",
        datePublished: new Date("2025-04-01T00:00:00Z"),
      },
    ];
  },
};
`;

const STATUS_FIXTURE_PROCESSOR = `
const http = require("http");
module.exports = {
  getInfo: () => ({
    title: "Status Fixture",
    description: "Test fixture",
    icon: "gear",
  }),
  test: async (source) => {
    const url = (source.info && source.info.url) || "";
    if (url.includes("/status-503")) {
      return { name: "Status Source", icon: "gear" };
    }
    return null;
  },
  fetchLatest: async (source) => {
    return await new Promise((resolve, reject) => {
      const req = http.get(source.info.url, (res) => {
        res.resume();
        res.on("end", () => {
          const err = new Error(
            "Request failed with status code " + res.statusCode
          );
          err.response = {
            status: res.statusCode,
            headers: res.headers,
            data: "",
          };
          reject(err);
        });
      });
      req.on("error", reject);
    });
  },
};
`;

beforeAll(async () => {
  processorsUserDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-fetch-user-"));
  // The fixture must exist before ProcessorsInit scans the user directory.
  fs.writeFileSync(
    path.join(processorsUserDir, "001-SameUrlFixture.js"),
    FIXTURE_PROCESSOR,
  );
  fs.writeFileSync(
    path.join(processorsUserDir, "002-FallthroughFallback.js"),
    FALLTHROUGH_FALLBACK_PROCESSOR,
  );
  fs.writeFileSync(
    path.join(processorsUserDir, "003-StatusFixture.js"),
    STATUS_FIXTURE_PROCESSOR,
  );
  const config = new Config();
  config.PROCESSORS_USER = processorsUserDir;
  config.PROCESSORS_SYSTEM = PROCESSORS_SYSTEM_DIR;
  config.SOURCE_ALLOW_PRIVATE_NETWORK = true;
  config.SOURCE_DISABLE_THRESHOLD = 2;
  await ProcessorsInit(undefined, config);
});

afterAll(() => {
  fs.removeSync(processorsUserDir);
});

beforeEach(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "feedwatcher-fetch-"));
  const config = new Config();
  config.DATA_DIR = tempDir;
  config.DATABASE_TYPE = "sqlite";
  span = OTelTracer().startSpan("test");
  await DbUtilsInit(span, config, SQL_DIR);

  requests = [];
  connectionCount = 0;
  handler = (_req, res) => send(res, 404, {});
  server = http.createServer((req, res) => {
    requests.push({ url: String(req.url), headers: req.headers });
    handler(req, res);
  });
  server.on("connection", () => {
    connectionCount++;
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", resolve),
  );
  const address = server.address() as any;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  if (server) {
    ssrfHttp.closeAgents();
    if (typeof (server as any).closeAllConnections === "function") {
      (server as any).closeAllConnections();
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  const db = DbUtilsGetDatabase();
  if (db && typeof db.close === "function") {
    try {
      db.close();
    } catch {
      // already closed
    }
  }
  fs.removeSync(tempDir);
});

async function createSourceWithInfo(
  sourceId: string,
  info: any,
): Promise<Source> {
  const source = new Source();
  source.id = sourceId;
  source.userId = "user-1";
  source.name = "Test Source";
  source.info = { ...info };
  await DbUtilsExecSQL(
    span,
    "INSERT INTO sources (id, userId, name, info) VALUES (?, ?, ?, ?)",
    [sourceId, source.userId, source.name, JSON.stringify(source.info)],
  );
  return source;
}

async function createSource(sourceId: string, url: string): Promise<Source> {
  return createSourceWithInfo(sourceId, { url });
}

const RSS_PROCESSOR_PATH = path.resolve(
  PROCESSORS_SYSTEM_DIR,
  "800-RssProcessor.js",
);
const PODCAST_PROCESSOR_PATH = path.resolve(
  PROCESSORS_SYSTEM_DIR,
  "700-PodcastProcessor.js",
);

async function reloadSource(sourceId: string): Promise<Source> {
  const rows = await DbUtilsQuerySQL(span, "SELECT * FROM sources WHERE id = ?", [
    sourceId,
  ]);
  const source = new Source();
  source.id = rows[0].id;
  source.userId = rows[0].userId;
  source.name = rows[0].name;
  source.info = JSON.parse(rows[0].info);
  return source;
}

async function countItems(sourceId: string): Promise<number> {
  const rows = await DbUtilsQuerySQL(
    span,
    "SELECT COUNT(*) as count FROM sources_items WHERE sourceId = ?",
    [sourceId],
  );
  return rows[0].count;
}

async function getFetchState(sourceId: string): Promise<any> {
  const rows = await DbUtilsQuerySQL(
    span,
    "SELECT * FROM sources_fetch_state WHERE sourceId = ?",
    [sourceId],
  );
  return rows[0] || null;
}

describe("ProcessorsFetchSourceItems request amplification", () => {
  test("RSS source: one GET per cycle and conditional GET on the second", async () => {
    handler = (req, res) => {
      if (req.url !== "/feed.xml") {
        return send(res, 404, {});
      }
      if (req.headers["if-none-match"] === '"v1"') {
        return send(res, 304, { ETag: '"v1"' });
      }
      return send(
        res,
        200,
        { "Content-Type": "application/rss+xml", ETag: '"v1"' },
        RSS_XML,
      );
    };
    const source = await createSource("src-rss", `${baseUrl}/feed.xml`);

    await ProcessorsFetchSourceItems(span, source);

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("/feed.xml");
    expect(await countItems("src-rss")).toBe(2);
    const firstState = await getFetchState("src-rss");
    expect(firstState).toMatchObject({
      url: `${baseUrl}/feed.xml`,
      etag: '"v1"',
    });
    const firstInfo = (await reloadSource("src-rss")).info;
    expect(firstInfo.processorPath).toContain("800-RssProcessor");
    expect(firstInfo.fetchErrorCount).toBe(0);

    const sourceAgain = await reloadSource("src-rss");
    const fetchBefore = new Date(firstInfo.dateFetched).getTime();
    await new Promise((r) => setTimeout(r, 5));
    await ProcessorsFetchSourceItems(span, sourceAgain);

    expect(requests).toHaveLength(2);
    expect(requests[1].url).toBe("/feed.xml");
    expect(requests[1].headers["if-none-match"]).toBe('"v1"');
    expect(await countItems("src-rss")).toBe(2);
    const secondInfo = (await reloadSource("src-rss")).info;
    expect(secondInfo.fetchErrorCount).toBe(0);
    expect(new Date(secondInfo.dateFetched).getTime()).toBeGreaterThan(
      fetchBefore,
    );
    expect(secondInfo.lastFetchError).toBeUndefined();
  });

  test("200 responses update the stored validators", async () => {
    let etag = '"v1"';
    handler = (req, res) => {
      send(res, 200, { "Content-Type": "application/rss+xml", ETag: etag }, RSS_XML);
    };
    const source = await createSource("src-etag", `${baseUrl}/feed.xml`);
    await ProcessorsFetchSourceItems(span, source);
    expect((await getFetchState("src-etag")).etag).toBe('"v1"');

    etag = '"v2"';
    await ProcessorsFetchSourceItems(span, await reloadSource("src-etag"));
    expect((await getFetchState("src-etag")).etag).toBe('"v2"');
  });

  test("podcast source: one GET per cycle", async () => {
    handler = (_req, res) => {
      send(res, 200, { "Content-Type": "application/rss+xml" }, PODCAST_XML);
    };
    const source = await createSource("src-podcast", `${baseUrl}/podcast.xml`);

    await ProcessorsFetchSourceItems(span, source);

    expect(requests).toHaveLength(1);
    expect(await countItems("src-podcast")).toBe(1);
    expect((await reloadSource("src-podcast")).info.processorPath).toContain(
      "700-PodcastProcessor",
    );
  });

  test("a redirect is followed once per hop and the result is shared", async () => {
    handler = (req, res) => {
      if (req.url === "/feed") {
        return send(res, 302, { Location: `${baseUrl}/feed.xml` });
      }
      if (req.url === "/feed.xml") {
        return send(res, 200, { "Content-Type": "application/rss+xml" }, RSS_XML);
      }
      return send(res, 404, {});
    };
    const source = await createSource("src-redirect", `${baseUrl}/feed`);

    await ProcessorsFetchSourceItems(span, source);

    expect(requests.map((request) => request.url)).toEqual([
      "/feed",
      "/feed.xml",
    ]);
    expect(await countItems("src-redirect")).toBe(2);
  });

  test("re-fetching without validators keeps URL dedupe", async () => {
    handler = (_req, res) => {
      send(res, 200, { "Content-Type": "application/rss+xml" }, RSS_XML);
    };
    const source = await createSource("src-dedupe", `${baseUrl}/feed.xml`);

    await ProcessorsFetchSourceItems(span, source);
    await ProcessorsFetchSourceItems(span, await reloadSource("src-dedupe"));

    expect(requests).toHaveLength(2);
    expect(await countItems("src-dedupe")).toBe(2);
  });

  test("Atom feeds are parsed and deduplicated like RSS", async () => {
    handler = (_req, res) => {
      send(res, 200, { "Content-Type": "application/atom+xml" }, ATOM_XML);
    };
    const source = await createSource("src-atom", `${baseUrl}/atom.xml`);

    await ProcessorsFetchSourceItems(span, source);

    expect(requests).toHaveLength(1);
    expect(await countItems("src-atom")).toBe(1);
    expect((await reloadSource("src-atom")).info.processorPath).toContain(
      "800-RssProcessor",
    );
  });
});

describe("ProcessorsFetchSourceItems item identity and tolerance", () => {
  async function getTitles(sourceId: string): Promise<string[]> {
    const rows = await DbUtilsQuerySQL(
      span,
      "SELECT title FROM sources_items WHERE sourceId = ? ORDER BY title",
      [sourceId],
    );
    return rows.map((row: any) => row.title);
  }

  test("stores every item of a processor that reuses the source URL", async () => {
    const source = await createSource("src-same-url", `${baseUrl}/same-url`);
    await ProcessorsFetchSourceItems(span, source);
    expect(await countItems("src-same-url")).toBe(3);

    await ProcessorsFetchSourceItems(span, await reloadSource("src-same-url"));

    expect(await countItems("src-same-url")).toBe(3);
    expect(await getTitles("src-same-url")).toEqual([
      "Same A",
      "Same B",
      "Same C",
    ]);
  });

  test("keeps items that share the latest timestamp", async () => {
    const source = await createSource(
      "src-same-timestamp",
      `${baseUrl}/same-timestamp`,
    );
    await ProcessorsFetchSourceItems(span, source);
    expect(await getTitles("src-same-timestamp")).toEqual(["Timestamp A"]);

    await ProcessorsFetchSourceItems(
      span,
      await reloadSource("src-same-timestamp"),
    );

    expect(await countItems("src-same-timestamp")).toBe(2);
    expect(await getTitles("src-same-timestamp")).toEqual([
      "Timestamp A",
      "Timestamp C",
    ]);
  });

  test("skips an invalid item, accepts ISO strings and does not disable the source", async () => {
    const source = await createSource("src-bad-date", `${baseUrl}/bad-date`);

    await ProcessorsFetchSourceItems(span, source);
    expect(await getTitles("src-bad-date")).toEqual([
      "Bad Date Good 1",
      "Bad Date Good 2",
    ]);
    const info = (await reloadSource("src-bad-date")).info;
    expect(info.fetchErrorCount).toBe(0);
    expect(info.autoDisabled).toBeUndefined();

    for (let cycle = 0; cycle < 2; cycle++) {
      await ProcessorsFetchSourceItems(
        span,
        await reloadSource("src-bad-date"),
      );
    }

    expect(await countItems("src-bad-date")).toBe(2);
    const infoAfter = (await reloadSource("src-bad-date")).info;
    expect(infoAfter.fetchErrorCount).toBe(0);
    expect(infoAfter.autoDisabled).toBeUndefined();
  });
});

describe("ProcessorsFetchFailureLogMessage (L6)", () => {
  function newSource(): Source {
    const source = new Source();
    source.id = "src-1";
    source.name = "Source One";
    source.info = {};
    return source;
  }

  test("logs the stored fetch error instead of a missing processor", () => {
    const source = newSource();
    source.info.lastFetchError = "HTTP 500";

    const message = ProcessorsFetchFailureLogMessage(
      source,
      new Error("HTTP 500"),
    );

    expect(message).toContain("HTTP 500");
    expect(message).not.toContain("No processor found");
  });

  test("keeps the no-processor wording when no processor matched", () => {
    const source = newSource();

    expect(ProcessorsFetchFailureLogMessage(source, null)).toBe(
      "No processor found for src-1 (Source One)",
    );
  });
});

describe("ProcessorsFetchSourceItems keep-alive and outcomes", () => {
  test("reuses one TCP connection across two fetch cycles", async () => {
    handler = (_req, res) => {
      send(res, 200, { "Content-Type": "application/rss+xml" }, RSS_XML);
    };
    const source = await createSource("src-keepalive", `${baseUrl}/feed.xml`);

    await ProcessorsFetchSourceItems(span, source);
    await ProcessorsFetchSourceItems(span, await reloadSource("src-keepalive"));

    expect(requests).toHaveLength(2);
    expect(connectionCount).toBe(1);
  });

  test("does not fall through to later processors when the first match fails", async () => {
    (globalThis as any).__fallthroughFallbackCalls = 0;
    const source = await createSource(
      "src-fallthrough",
      `${baseUrl}/fallthrough`,
    );

    const outcome = await ProcessorsFetchSourceItems(span, source);

    expect(await countItems("src-fallthrough")).toBe(0);
    expect((globalThis as any).__fallthroughFallbackCalls || 0).toBe(0);
    expect(outcome).toMatchObject({
      sourceId: "src-fallthrough",
      processed: false,
      errorClass: "unknown",
      circuitOpen: false,
    });
    const info = (await reloadSource("src-fallthrough")).info;
    expect(info.fetchErrorCount).toBe(1);
  });

  test("returns a rateLimited outcome for a 503 response and records it", async () => {
    handler = (_req, res) => {
      send(res, 503, { "Retry-After": "60" }, "");
    };
    const source = await createSource("src-503", `${baseUrl}/status-503`);

    const outcome = await ProcessorsFetchSourceItems(
      span,
      source,
      undefined,
      { suppressFailureLog: true },
    );

    expect(outcome).toMatchObject({
      sourceId: "src-503",
      processed: false,
      errorClass: "rateLimited",
      status: 503,
      circuitOpen: false,
    });
    const info = (await reloadSource("src-503")).info;
    expect(info.fetchErrorCount).toBe(1);
    expect(info.lastFetchErrorClass).toBe("rateLimited");
    expect(info.lastFetchErrorStatus).toBe(503);
    expect(info.retryAfterUntil).toBeTruthy();
    expect(new Date(info.retryAfterUntil).getTime()).toBeGreaterThan(
      Date.now(),
    );
  });
});

describe("ProcessorsFetchFailuresSummary", () => {
  test("returns null when nothing failed", () => {
    expect(ProcessorsFetchFailuresSummary([])).toBeNull();
    expect(
      ProcessorsFetchFailuresSummary([
        {
          sourceId: "a",
          processed: true,
          errorClass: null,
          status: null,
          circuitOpen: false,
        },
        {
          sourceId: "b",
          processed: false,
          skipped: true,
          errorClass: null,
          status: null,
          circuitOpen: false,
        },
      ]),
    ).toBeNull();
  });

  test("groups failures by error class and status", () => {
    expect(
      ProcessorsFetchFailuresSummary([
        {
          sourceId: "a",
          processed: false,
          errorClass: "rateLimited",
          status: 503,
          circuitOpen: false,
        },
        {
          sourceId: "b",
          processed: false,
          errorClass: "rateLimited",
          status: 503,
          circuitOpen: false,
        },
        {
          sourceId: "c",
          processed: false,
          errorClass: "transient",
          status: null,
          circuitOpen: false,
        },
      ]),
    ).toBe("Source fetch cycle summary: 3 failed (rateLimited 503: 2, transient: 1)");
  });

  test("labels circuit-open and no-processor outcomes", () => {
    expect(
      ProcessorsFetchFailuresSummary([
        {
          sourceId: "a",
          processed: false,
          errorClass: "circuitOpen",
          status: null,
          circuitOpen: true,
        },
        {
          sourceId: "b",
          processed: false,
          errorClass: "noProcessor",
          status: null,
          circuitOpen: false,
        },
      ]),
    ).toBe("Source fetch cycle summary: 2 failed (circuit open: 1, no processor: 1)");
  });
});

describe("ProcessorsFetchSourceItems saved processor selection (H2/H3)", () => {
  test("existing RSS source against 503 + Retry-After records the real rate-limited error", async () => {
    handler = (_req, res) => {
      send(res, 503, { "Retry-After": "60" }, "");
    };
    const source = await createSourceWithInfo("src-rss-503", {
      url: `${baseUrl}/feed.xml`,
      processorPath: RSS_PROCESSOR_PATH,
    });

    const outcome = await ProcessorsFetchSourceItems(
      span,
      source,
      undefined,
      { suppressFailureLog: true },
    );

    expect(requests).toHaveLength(1);
    expect(outcome).toMatchObject({
      sourceId: "src-rss-503",
      processed: false,
      errorClass: "rateLimited",
      status: 503,
      circuitOpen: false,
    });
    const info = (await reloadSource("src-rss-503")).info;
    expect(info.lastFetchErrorClass).toBe("rateLimited");
    expect(info.lastFetchErrorStatus).toBe(503);
    expect(info.lastFetchError).not.toContain("No processor found");
    expect(info.retryAfterUntil).toBeTruthy();
    expect(new Date(info.retryAfterUntil).getTime()).toBeGreaterThan(
      Date.now(),
    );
  });

  test("existing RSS source against 404 records a permanent error", async () => {
    handler = (_req, res) => {
      send(res, 404, {}, "");
    };
    const source = await createSourceWithInfo("src-rss-404", {
      url: `${baseUrl}/feed.xml`,
      processorPath: RSS_PROCESSOR_PATH,
    });

    const outcome = await ProcessorsFetchSourceItems(
      span,
      source,
      undefined,
      { suppressFailureLog: true },
    );

    expect(outcome).toMatchObject({
      sourceId: "src-rss-404",
      processed: false,
      errorClass: "permanent",
      status: 404,
    });
    const info = (await reloadSource("src-rss-404")).info;
    expect(info.lastFetchErrorClass).toBe("permanent");
    expect(info.lastFetchErrorStatus).toBe(404);
    expect(info.lastFetchError).not.toContain("No processor found");
  });

  test("existing RSS source with a 200 non-XML body records a processor mismatch, not noProcessor", async () => {
    handler = (_req, res) => {
      send(res, 200, { "Content-Type": "text/html" }, "<html>not a feed</html>");
    };
    const source = await createSourceWithInfo("src-rss-html", {
      url: `${baseUrl}/feed.xml`,
      processorPath: RSS_PROCESSOR_PATH,
    });

    const outcome = await ProcessorsFetchSourceItems(
      span,
      source,
      undefined,
      { suppressFailureLog: true },
    );

    expect(outcome).toMatchObject({
      sourceId: "src-rss-html",
      processed: false,
      errorClass: "unknown",
      status: null,
    });
    const info = (await reloadSource("src-rss-html")).info;
    expect(info.lastFetchErrorClass).toBe("unknown");
    expect(info.lastFetchError).toContain("did not match source");
    expect(info.lastFetchError).not.toContain("No processor found");
  });

  test("existing podcast source against 503 + Retry-After records the real error", async () => {
    handler = (_req, res) => {
      send(res, 503, { "Retry-After": "120" }, "");
    };
    const source = await createSourceWithInfo("src-podcast-503", {
      url: `${baseUrl}/podcast.xml`,
      processorPath: PODCAST_PROCESSOR_PATH,
    });

    const outcome = await ProcessorsFetchSourceItems(
      span,
      source,
      undefined,
      { suppressFailureLog: true },
    );

    expect(requests).toHaveLength(1);
    expect(outcome).toMatchObject({
      sourceId: "src-podcast-503",
      processed: false,
      errorClass: "rateLimited",
      status: 503,
    });
    const info = (await reloadSource("src-podcast-503")).info;
    expect(info.lastFetchErrorClass).toBe("rateLimited");
    expect(info.lastFetchErrorStatus).toBe(503);
    expect(info.lastFetchError).not.toContain("No processor found");
    expect(info.retryAfterUntil).toBeTruthy();
  });

  test("saved processor is not offered to another matching processor", async () => {
    (globalThis as any).__fallthroughFallbackCalls = 0;
    handler = (_req, res) => {
      send(res, 503, { "Retry-After": "60" }, "");
    };
    const source = await createSourceWithInfo("src-saved-same-url", {
      url: `${baseUrl}/same-url`,
      processorPath: RSS_PROCESSOR_PATH,
    });

    const outcome = await ProcessorsFetchSourceItems(
      span,
      source,
      undefined,
      { suppressFailureLog: true },
    );

    expect(requests).toHaveLength(1);
    expect(outcome).toMatchObject({
      sourceId: "src-saved-same-url",
      processed: false,
      errorClass: "rateLimited",
      status: 503,
    });
    // 001-SameUrlFixture would have returned 3 items with no HTTP call.
    expect(await countItems("src-saved-same-url")).toBe(0);
    expect((globalThis as any).__fallthroughFallbackCalls || 0).toBe(0);
  });

  test("saved processor short-circuits the full detection path", async () => {
    (globalThis as any).__fallthroughFallbackCalls = 0;
    handler = (_req, res) => {
      send(res, 503, { "Retry-After": "60" }, "");
    };
    const source = await createSourceWithInfo("src-saved-fallthrough", {
      url: `${baseUrl}/fallthrough`,
      processorPath: RSS_PROCESSOR_PATH,
    });

    const outcome = await ProcessorsFetchSourceItems(
      span,
      source,
      undefined,
      { suppressFailureLog: true },
    );

    expect(requests).toHaveLength(1);
    expect(outcome).toMatchObject({
      sourceId: "src-saved-fallthrough",
      processed: false,
      errorClass: "rateLimited",
      status: 503,
    });
    expect((globalThis as any).__fallthroughFallbackCalls || 0).toBe(0);
  });

  test("a missing saved processor file falls back to detection and stores the real path", async () => {
    handler = (_req, res) => {
      send(res, 200, { "Content-Type": "application/rss+xml" }, RSS_XML);
    };
    const source = await createSourceWithInfo("src-missing-proc", {
      url: `${baseUrl}/feed.xml`,
      processorPath: "/nonexistent/999-MissingProcessor.js",
    });

    const outcome = await ProcessorsFetchSourceItems(span, source);

    expect(outcome).toMatchObject({
      sourceId: "src-missing-proc",
      processed: true,
      errorClass: null,
    });
    expect(await countItems("src-missing-proc")).toBe(2);
    const info = (await reloadSource("src-missing-proc")).info;
    expect(info.processorPath).toBe(RSS_PROCESSOR_PATH);
    expect(requests).toHaveLength(1);
  });
});

describe("ProcessorsFetchSourceItems stale error recovery (L25)", () => {
  test("a 200 recovery clears all stale error fields", async () => {
    let mode: "503" | "200" = "503";
    handler = (_req, res) => {
      if (mode === "503") {
        return send(res, 503, { "Retry-After": "60" }, "");
      }
      return send(res, 200, { "Content-Type": "application/rss+xml" }, RSS_XML);
    };
    const source = await createSourceWithInfo("src-recover", {
      url: `${baseUrl}/feed.xml`,
      processorPath: RSS_PROCESSOR_PATH,
    });

    await ProcessorsFetchSourceItems(span, source, undefined, {
      suppressFailureLog: true,
    });
    const failedInfo = (await reloadSource("src-recover")).info;
    expect(failedInfo.lastFetchError).toBeTruthy();
    expect(failedInfo.lastFetchErrorDate).toBeTruthy();
    expect(failedInfo.lastFetchErrorStatus).toBe(503);
    expect(failedInfo.lastFetchErrorClass).toBe("rateLimited");
    expect(failedInfo.retryAfterUntil).toBeTruthy();
    expect(failedInfo.fetchErrorCount).toBe(1);

    mode = "200";
    const outcome = await ProcessorsFetchSourceItems(
      span,
      await reloadSource("src-recover"),
      undefined,
      { suppressFailureLog: true },
    );

    expect(outcome).toMatchObject({
      sourceId: "src-recover",
      processed: true,
      errorClass: null,
      status: null,
    });
    const recovered = (await reloadSource("src-recover")).info;
    expect(recovered.lastFetchError).toBeUndefined();
    expect(recovered.lastFetchErrorDate).toBeUndefined();
    expect(recovered.lastFetchErrorStatus).toBeUndefined();
    expect(recovered.lastFetchErrorClass).toBeUndefined();
    expect(recovered.fetchErrorCount).toBe(0);
    expect(recovered.retryAfterUntil).toBeUndefined();
    expect(recovered.dateFetched).toBeTruthy();
    expect(recovered.lastItemDate).toBeTruthy();
    expect(await countItems("src-recover")).toBe(2);
  });

  test("a 304 after an error clears all stale error fields", async () => {
    let mode: "200" | "503" | "304" = "200";
    handler = (req, res) => {
      if (mode === "503") {
        return send(res, 503, { "Retry-After": "60" }, "");
      }
      if (mode === "304") {
        if (req.headers["if-none-match"] === '"v1"') {
          return send(res, 304, { ETag: '"v1"' });
        }
        return send(res, 500, {}, "");
      }
      return send(
        res,
        200,
        { "Content-Type": "application/rss+xml", ETag: '"v1"' },
        RSS_XML,
      );
    };
    const source = await createSourceWithInfo("src-recover-304", {
      url: `${baseUrl}/feed.xml`,
      processorPath: RSS_PROCESSOR_PATH,
    });

    await ProcessorsFetchSourceItems(span, source, undefined, {
      suppressFailureLog: true,
    });
    const initial = (await reloadSource("src-recover-304")).info;
    expect(initial.fetchErrorCount).toBe(0);

    mode = "503";
    await ProcessorsFetchSourceItems(span, await reloadSource("src-recover-304"), undefined, {
      suppressFailureLog: true,
    });
    const failedInfo = (await reloadSource("src-recover-304")).info;
    expect(failedInfo.lastFetchError).toBeTruthy();
    expect(failedInfo.lastFetchErrorDate).toBeTruthy();
    expect(failedInfo.lastFetchErrorStatus).toBe(503);
    expect(failedInfo.lastFetchErrorClass).toBe("rateLimited");
    expect(failedInfo.retryAfterUntil).toBeTruthy();

    mode = "304";
    const outcome = await ProcessorsFetchSourceItems(
      span,
      await reloadSource("src-recover-304"),
      undefined,
      { suppressFailureLog: true },
    );

    expect(outcome).toMatchObject({
      sourceId: "src-recover-304",
      processed: true,
      errorClass: null,
      status: null,
    });
    const recovered = (await reloadSource("src-recover-304")).info;
    expect(recovered.lastFetchError).toBeUndefined();
    expect(recovered.lastFetchErrorDate).toBeUndefined();
    expect(recovered.lastFetchErrorStatus).toBeUndefined();
    expect(recovered.lastFetchErrorClass).toBeUndefined();
    expect(recovered.fetchErrorCount).toBe(0);
    expect(recovered.retryAfterUntil).toBeUndefined();
    expect(recovered.dateFetched).toBeTruthy();
    expect(await countItems("src-recover-304")).toBe(2);
  });
});

describe("ProcessorsFetchSourceItems URL edit baseline reset (M24)", () => {
  test("resets the item baseline on URL edit and keeps dedupe afterwards", async () => {
    handler = (req, res) => {
      if (req.url === "/old-feed.xml") {
        return send(res, 200, { "Content-Type": "application/rss+xml" }, OLD_FEED_XML);
      }
      if (req.url === "/new-feed.xml") {
        return send(res, 200, { "Content-Type": "application/rss+xml" }, NEW_FEED_XML);
      }
      return send(res, 404, {});
    };
    const oldUrl = `${baseUrl}/old-feed.xml`;
    const newUrl = `${baseUrl}/new-feed.xml`;
    await createSource("src-url-edit", oldUrl);

    await ProcessorsFetchSourceItems(span, await reloadSource("src-url-edit"));
    expect(await countItems("src-url-edit")).toBe(1);
    const beforeEdit = (await reloadSource("src-url-edit")).info;
    expect(beforeEdit.itemsBaselineUrl).toBe(oldUrl);
    expect(beforeEdit.itemsBaselineDate).toBeTruthy();

    // Simulate the URL edit performed by SourcesIdRoutes.
    const edited = await reloadSource("src-url-edit");
    edited.info.url = newUrl;
    edited.info.itemsBaselineUrl = newUrl;
    edited.info.processorPath = undefined;
    edited.info.lastItemDate = undefined;
    edited.info.itemsBaselineDate = undefined;
    await DbUtilsExecSQL(
      span,
      "UPDATE sources SET info = ? WHERE id = ?",
      [JSON.stringify(edited.info), "src-url-edit"],
    );

    const outcome = await ProcessorsFetchSourceItems(
      span,
      await reloadSource("src-url-edit"),
    );
    expect(outcome).toMatchObject({ processed: true });
    expect(await countItems("src-url-edit")).toBe(3);
    const afterNewFetch = (await reloadSource("src-url-edit")).info;
    expect(afterNewFetch.itemsBaselineUrl).toBe(newUrl);
    expect(new Date(afterNewFetch.itemsBaselineDate).toISOString()).toBe(
      "2025-01-02T12:00:00.000Z",
    );

    await ProcessorsFetchSourceItems(
      span,
      await reloadSource("src-url-edit"),
    );
    expect(await countItems("src-url-edit")).toBe(3);
    const afterSecondFetch = (await reloadSource("src-url-edit")).info;
    expect(afterSecondFetch.itemsBaselineUrl).toBe(newUrl);
    expect(new Date(afterSecondFetch.itemsBaselineDate).toISOString()).toBe(
      "2025-01-02T12:00:00.000Z",
    );

    const titles = (
      await DbUtilsQuerySQL(
        span,
        "SELECT title FROM sources_items WHERE sourceId = ? ORDER BY title",
        ["src-url-edit"],
      )
    ).map((row: any) => row.title);
    expect(titles).toEqual(["New Item A", "New Item B", "Old Item"]);
  });
});
