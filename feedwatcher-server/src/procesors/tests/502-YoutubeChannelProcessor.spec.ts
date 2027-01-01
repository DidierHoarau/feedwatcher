import axios, { AxiosResponse } from "axios";
import { Source } from "../../model/Source";
import { SourceFetchErrorClassify } from "../../model/SourceFetchError";
import processor from "../../../processors-system/502-YoutubeChannelProcessor";

const CHANNEL_ID = "UCRAOycPjsSgcEyQcuJD_ENA";
const FEED_URL = `https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`;

const FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <title>RiskReversal Media</title>
  <id>yt:channel:${CHANNEL_ID}</id>
  <link rel="alternate" href="https://www.youtube.com/channel/${CHANNEL_ID}"/>
  <link rel="self" href="${FEED_URL}"/>
  <entry>
    <id>yt:video:abc123VIDEo</id>
    <title>Test video title</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=abc123VIDEo"/>
    <published>2026-09-01T10:00:00+00:00</published>
    <media:thumbnail url="https://i.ytimg.com/vi/abc123VIDEo/hqdefault.jpg" width="480" height="360"/>
  </entry>
</feed>`;

// Consent interstitial: no channel ID anywhere in the HTML
const CONSENT_PAGE_HTML = `<!DOCTYPE html><html lang="en"><head>
<title>Before you continue to YouTube</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
</head><body>
<div role="heading">Before you continue to YouTube</div>
<form action="https://consent.youtube.com/m?continue=https%3A%2F%2Fwww.youtube.com%2F&amp;gl=HK" method="POST">
<input type="hidden" name="bl" value="boq_identityfrontendconsentserver.20260901.00.00">
<input type="submit" value="Reject all">
</form>
</body></html>`;

const SNIPPET_LEGACY_CHANNEL_ID = `<a href="https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}">RSS</a>`;
const SNIPPET_EXTERNAL_ID = `window["ytInitialData"] = {"metadata":{"channelMetadataRenderer":{"externalId":"${CHANNEL_ID}","title":"RiskReversal Media"}}};`;
const SNIPPET_META_IDENTIFIER = `<meta itemprop="identifier" content="${CHANNEL_ID}">`;
const SNIPPET_CANONICAL_LINK = `<link rel="canonical" href="https://www.youtube.com/channel/${CHANNEL_ID}">`;
const SNIPPET_CHANNEL_ID_JSON = `{"responseContext":{},"channelId":"${CHANNEL_ID}"}`;
const SNIPPET_PAGE_TITLE = `<meta property="og:title" content="RiskReversal Media">`;
const SNIPPET_PAGE_TITLE_ENCODED = `<meta property="og:title" content="A &amp; B Show">`;
const PAGE_WITH_ID_AND_TITLE = `<html><head>${SNIPPET_PAGE_TITLE}</head><body>${SNIPPET_EXTERNAL_ID}</body></html>`;

function reply(data: unknown, status = 200): AxiosResponse {
  return { data, status } as AxiosResponse;
}

function httpError(status: number): Error {
  return Object.assign(
    new Error(`Request failed with status code ${status}`),
    { response: { status, headers: {}, data: "" } }
  );
}

function mockYouTubeResponses(
  pageHtml: string | null,
  opts?: { isShort?: boolean }
): jest.SpyInstance {
  const spy = jest
    .spyOn(axios, "get")
    .mockImplementation(async (url: string): Promise<AxiosResponse> => {
      if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
        return reply(FEED_XML);
      }
      if (url.startsWith("https://www.youtube.com/shorts/")) {
        if (opts && opts.isShort) {
          return reply("<html></html>");
        }
        throw new Error("Request failed with status code 302");
      }
      return reply(pageHtml === null ? "" : pageHtml);
    });
  return spy;
}

function mockNetworkBlocked(): jest.SpyInstance {
  return jest
    .spyOn(axios, "get")
    .mockRejectedValue(new Error("No network expected in this test"));
}

afterEach(() => {
  jest.restoreAllMocks();
  processor.resetShortsCache();
  processor.resetFeedCircuitForTests();
});

function newSource(url: string): Source {
  const source = new Source();
  source.info = { url };
  return source;
}

describe("YouTube processor: getInfo", () => {
  test("returns correct metadata and documents supported URLs", () => {
    const info = processor.getInfo();
    expect(info.title).toBe("YouTube Channel");
    expect(info.icon).toBe("youtube");
    expect(info.description).toContain("@handle");
    expect(info.description).toContain("/channel/");
    expect(info.description).toContain("/user/");
    expect(info.description).toContain("/c/");
  });
});

describe("YouTube processor: URL matching", () => {
  test("Non-YouTube URL returns null without network calls", async () => {
    const spy = mockNetworkBlocked();
    const result = await processor.test(newSource("https://example.com/@riskreversalmedia"));
    expect(result).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  test("Bare YouTube root URL returns null without network calls", async () => {
    const spy = mockNetworkBlocked();
    const result = await processor.test(newSource("https://www.youtube.com/"));
    expect(result).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  test("YouTube watch URL returns null without network calls", async () => {
    const spy = mockNetworkBlocked();
    const result = await processor.test(
      newSource("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
    );
    expect(result).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  test("YouTube feeds URL returns null (handled by RSS processor)", async () => {
    const spy = mockNetworkBlocked();
    const result = await processor.test(newSource(FEED_URL));
    expect(result).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("YouTube processor: channel ID resolution", () => {
  test("URL: handle without www resolves and returns feed title", async () => {
    mockYouTubeResponses(SNIPPET_LEGACY_CHANNEL_ID);
    const result = await processor.test(
      newSource("https://youtube.com/@riskreversalmedia")
    );
    expect(result).toEqual({
      name: "RiskReversal Media",
      icon: "youtube",
      channelId: CHANNEL_ID,
    });
  });

  test("URL: www handle resolves", async () => {
    mockYouTubeResponses(SNIPPET_LEGACY_CHANNEL_ID);
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    expect(result).not.toBeNull();
    expect(result.channelId).toBe(CHANNEL_ID);
  });

  test("URL: m.youtube.com handle resolves", async () => {
    mockYouTubeResponses(SNIPPET_LEGACY_CHANNEL_ID);
    const result = await processor.test(
      newSource("https://m.youtube.com/@riskreversalmedia")
    );
    expect(result).not.toBeNull();
  });

  test("URL: /user/ resolves", async () => {
    mockYouTubeResponses(SNIPPET_LEGACY_CHANNEL_ID);
    const result = await processor.test(
      newSource("https://www.youtube.com/user/SomeUser")
    );
    expect(result).not.toBeNull();
  });

  test("URL: /c/ resolves", async () => {
    mockYouTubeResponses(SNIPPET_LEGACY_CHANNEL_ID);
    const result = await processor.test(
      newSource("https://www.youtube.com/c/SomeCustomName")
    );
    expect(result).not.toBeNull();
  });

  test("Page with channel_id= resolves the channel ID", async () => {
    mockYouTubeResponses(SNIPPET_LEGACY_CHANNEL_ID);
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    expect(result).not.toBeNull();
    expect(result.channelId).toBe(CHANNEL_ID);
  });

  test("Page with only externalId in ytInitialData resolves the channel ID", async () => {
    mockYouTubeResponses(SNIPPET_EXTERNAL_ID);
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    expect(result).not.toBeNull();
    expect(result.channelId).toBe(CHANNEL_ID);
  });

  test("Page with only meta itemprop identifier resolves the channel ID", async () => {
    mockYouTubeResponses(SNIPPET_META_IDENTIFIER);
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    expect(result).not.toBeNull();
    expect(result.channelId).toBe(CHANNEL_ID);
  });

  test("Page with only canonical channel link resolves the channel ID", async () => {
    mockYouTubeResponses(SNIPPET_CANONICAL_LINK);
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    expect(result).not.toBeNull();
    expect(result.channelId).toBe(CHANNEL_ID);
  });

  test("Page with only channelId JSON field resolves the channel ID", async () => {
    mockYouTubeResponses(SNIPPET_CHANNEL_ID_JSON);
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    expect(result).not.toBeNull();
    expect(result.channelId).toBe(CHANNEL_ID);
  });

  test("Consent interstitial page (no channel ID) returns null and does not fetch the feed", async () => {
    const spy = mockYouTubeResponses(CONSENT_PAGE_HTML);
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    expect(result).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test("Page fetch failure returns null instead of throwing", async () => {
    jest.spyOn(axios, "get").mockRejectedValue(new Error("connect ETIMEDOUT"));
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    expect(result).toBeNull();
  });

  test("/channel/UC... URL uses the ID from the URL without fetching the page", async () => {
    const spy = mockYouTubeResponses(null);
    const result = await processor.test(
      newSource(`https://www.youtube.com/channel/${CHANNEL_ID}`)
    );
    expect(result).not.toBeNull();
    expect(result.channelId).toBe(CHANNEL_ID);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      FEED_URL,
      expect.objectContaining({ headers: expect.anything() })
    );
  });

  test("Stored channelId is reused without fetching the page", async () => {
    const spy = mockYouTubeResponses(null);
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    source.info.channelId = CHANNEL_ID;
    const result = await processor.test(source);
    expect(result).not.toBeNull();
    expect(result.channelId).toBe(CHANNEL_ID);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      FEED_URL,
      expect.objectContaining({ headers: expect.anything() })
    );
  });

  test("Malformed channel IDs are rejected", async () => {
    const spy = jest.spyOn(axios, "get");
    for (const badId of [
      "UCRAOycPjsSgcEyQcuJD_EN", // too short
      "UCRAOycPjsSgcEyQcuJD_ENAx", // too long
      "not-a-real-channel-id",
    ]) {
      spy.mockImplementation(
        async (): Promise<AxiosResponse> =>
          reply(
            `<a href="https://www.youtube.com/feeds/videos.xml?channel_id=${badId}">RSS</a>`
          )
      );
      const result = await processor.test(
        newSource("https://www.youtube.com/@riskreversalmedia")
      );
      expect(result).toBeNull();
    }
  });
  test("Does not retry a 404 feed response (dead channel)", async () => {
    let feedCalls = 0;
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          feedCalls++;
          throw httpError(404);
        }
        return reply(PAGE_WITH_ID_AND_TITLE);
      });
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    // The source is still accepted via the page title, but the feed is only
    // requested once: a 4xx never recovers within the retry delays.
    expect(result).not.toBeNull();
    expect(result.name).toBe("RiskReversal Media");
    expect(feedCalls).toBe(1);
  });

  test("Does not retry a 429 feed response (rate limited)", async () => {
    let feedCalls = 0;
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          feedCalls++;
          throw httpError(429);
        }
        return reply(PAGE_WITH_ID_AND_TITLE);
      });
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    expect(result).not.toBeNull();
    expect(feedCalls).toBe(1);
  });

  test("Retries the feed fetch on a 5xx response", async () => {
    let feedCalls = 0;
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          feedCalls++;
          if (feedCalls === 1) {
            throw httpError(500);
          }
          return reply(FEED_XML);
        }
        return reply(SNIPPET_LEGACY_CHANNEL_ID);
      });
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    expect(result).not.toBeNull();
    expect(result.channelId).toBe(CHANNEL_ID);
    expect(feedCalls).toBe(2);
  });

  test("Retries the feed fetch on a network error", async () => {
    let feedCalls = 0;
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          feedCalls++;
          if (feedCalls === 1) {
            throw Object.assign(new Error("socket hang up"), {
              code: "ECONNRESET",
            });
          }
          return reply(FEED_XML);
        }
        return reply(SNIPPET_LEGACY_CHANNEL_ID);
      });
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    expect(result).not.toBeNull();
    expect(feedCalls).toBe(2);
  });

  test("Registered source with stored channelId returns without network calls", async () => {
    const spy = mockNetworkBlocked();
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    source.info.channelId = CHANNEL_ID;
    source.info.processorPath = "/processors/502-YoutubeChannelProcessor.js";
    const result = await processor.test(source);
    expect(result).toEqual({
      name: source.name,
      icon: "youtube",
      channelId: CHANNEL_ID,
    });
    expect(spy).not.toHaveBeenCalled();
  });

  test("Feed endpoint blocked: source is accepted with the page title", async () => {
    let feedCalls = 0;
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          feedCalls++;
          throw httpError(404);
        }
        return reply(PAGE_WITH_ID_AND_TITLE);
      });
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    expect(result).not.toBeNull();
    expect(result.name).toBe("RiskReversal Media");
    expect(result.channelId).toBe(CHANNEL_ID);
    expect(feedCalls).toBeGreaterThan(0);
  });

  test("Feed endpoint blocked with /channel/ URL: page is fetched for the title", async () => {
    let pageCalls = 0;
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          throw httpError(404);
        }
        pageCalls++;
        return reply(PAGE_WITH_ID_AND_TITLE);
      });
    const result = await processor.test(
      newSource(`https://www.youtube.com/channel/${CHANNEL_ID}`)
    );
    expect(result).not.toBeNull();
    expect(result.name).toBe("RiskReversal Media");
    expect(result.channelId).toBe(CHANNEL_ID);
    expect(pageCalls).toBe(1);
  });

  test("Page title HTML entities are decoded", async () => {
    const html = `<html><head>${SNIPPET_PAGE_TITLE_ENCODED}</head><body>${SNIPPET_EXTERNAL_ID}</body></html>`;
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          throw httpError(404);
        }
        return reply(html);
      });
    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia")
    );
    expect(result).not.toBeNull();
    expect(result.name).toBe("A & B Show");
  });
});

describe("YouTube processor: fetchLatest", () => {
  test("Resolves via stored channelId and returns items with metadata", async () => {
    mockYouTubeResponses(CONSENT_PAGE_HTML, { isShort: false });
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    source.info.channelId = CHANNEL_ID;
    const sourceItems = await processor.fetchLatest(source, null);
    expect(sourceItems.length).toBe(1);
    const firstItem = sourceItems[0];
    expect(firstItem.title).toBe("Test video title");
    expect(firstItem.url).toBe("https://www.youtube.com/watch?v=abc123VIDEo");
    expect(firstItem.datePublished).toBeInstanceOf(Date);
    expect(firstItem.datePublished.getTime()).not.toBeNaN();
    expect(firstItem.thumbnail).toMatch(/^https?:\/\/.+/);
    expect(firstItem.content).toContain("/embed/abc123VIDEo/");
  });

  test("Marks shorts items", async () => {
    mockYouTubeResponses(CONSENT_PAGE_HTML, { isShort: true });
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    source.info.channelId = CHANNEL_ID;
    const sourceItems = await processor.fetchLatest(source, null);
    expect(sourceItems[0].title).toBe("Test video title (#shorts)");
  });

  test("probes each video at most once per fetch cycle (M4)", async () => {
    const duplicateFeedXml = FEED_XML.replace(
      "</feed>",
      `<entry>
    <id>yt:video:abc123VIDEo</id>
    <title>Test video title</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=abc123VIDEo"/>
    <published>2026-09-01T10:00:00+00:00</published>
    <media:thumbnail url="https://i.ytimg.com/vi/abc123VIDEo/hqdefault.jpg" width="480" height="360"/>
  </entry></feed>`
    );
    let shortsProbeCount = 0;
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          return reply(duplicateFeedXml);
        }
        if (url.startsWith("https://www.youtube.com/shorts/")) {
          shortsProbeCount++;
          return reply("<html></html>");
        }
        return reply("");
      });
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    source.info.channelId = CHANNEL_ID;

    const sourceItems = await processor.fetchLatest(source, null);

    expect(sourceItems).toHaveLength(2);
    expect(shortsProbeCount).toBe(1);
    expect(sourceItems[0].title).toContain("(#shorts)");
    expect(sourceItems[1].title).toContain("(#shorts)");
  });

  test("does not re-probe videos already classified in a previous cycle", async () => {
    let shortsProbeCount = 0;
    const spy = jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          return reply(FEED_XML);
        }
        if (url.startsWith("https://www.youtube.com/shorts/")) {
          shortsProbeCount++;
          return reply("<html></html>", 302);
        }
        return reply("");
      });
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    source.info.channelId = CHANNEL_ID;

    const firstCycle = await processor.fetchLatest(source, null);
    const secondCycle = await processor.fetchLatest(source, null);

    expect(shortsProbeCount).toBe(1);
    expect(firstCycle[0].title).toBe("Test video title");
    expect(secondCycle[0].title).toBe("Test video title");
    // The feed is fetched once per cycle, the shorts probe only once overall.
    expect(spy.mock.calls.filter((call) => String(call[0]).includes("/shorts/")))
      .toHaveLength(1);
  });

  test("bounds every outbound request with a timeout (M4)", async () => {
    const spy = mockYouTubeResponses(CONSENT_PAGE_HTML, { isShort: true });
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    source.info.channelId = CHANNEL_ID;

    await processor.fetchLatest(source, null);

    for (const call of spy.mock.calls) {
      const config = call[1] as any;
      expect(config?.timeout).toBe(10000);
    }
  });

  test("Throws a meaningful error when the channel ID cannot be resolved", async () => {
    mockYouTubeResponses(CONSENT_PAGE_HTML, { isShort: false });
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    await expect(processor.fetchLatest(source, null)).rejects.toThrow(
      `Could not resolve YouTube channel ID for ${source.info.url}`
    );
  });

  test("Throws a meaningful error when the feed is unreachable", async () => {
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (): Promise<AxiosResponse> => {
        throw httpError(404);
      });
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    source.info.channelId = CHANNEL_ID;
    await expect(processor.fetchLatest(source, null)).rejects.toThrow(
      `YouTube feed not reachable for channel ${CHANNEL_ID}`
    );
  });
});

const ALT_FEED_TEMPLATE = "https://invidious.example/feed/channel/{channelId}";
const ALT_FEED_URL = `https://invidious.example/feed/channel/${CHANNEL_ID}`;
const DEFAULT_FEED_TEMPLATE =
  "https://www.youtube.com/feeds/videos.xml?channel_id={channelId}";

describe("YouTube processor: fetchLatest feed URL fallback", () => {
  afterEach(() => {
    delete process.env.FEEDWATCHER_YOUTUBE_FEED_URLS;
  });

  function newYouTubeSource(): Source {
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    source.info.channelId = CHANNEL_ID;
    return source;
  }

  test("uses the default endpoint when the env var is unset", async () => {
    const spy = jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url === FEED_URL) {
          return reply(FEED_XML);
        }
        if (url.startsWith("https://www.youtube.com/shorts/")) {
          throw new Error("Request failed with status code 302");
        }
        return reply("");
      });

    const sourceItems = await processor.fetchLatest(newYouTubeSource(), null);

    expect(sourceItems).toHaveLength(1);
    expect(spy.mock.calls[0][0]).toBe(FEED_URL);
  });

  test("falls back to the next template when the first endpoint 404s", async () => {
    process.env.FEEDWATCHER_YOUTUBE_FEED_URLS = `${DEFAULT_FEED_TEMPLATE},${ALT_FEED_TEMPLATE}`;
    const calledUrls: string[] = [];
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        calledUrls.push(url);
        if (url === FEED_URL) {
          throw httpError(404);
        }
        if (url === ALT_FEED_URL) {
          return reply(FEED_XML);
        }
        if (url.startsWith("https://www.youtube.com/shorts/")) {
          throw new Error("Request failed with status code 302");
        }
        return reply("");
      });

    const sourceItems = await processor.fetchLatest(newYouTubeSource(), null);

    expect(sourceItems).toHaveLength(1);
    expect(calledUrls).toContain(ALT_FEED_URL);
    // 4xx responses are not retried: the failed template is requested once.
    expect(calledUrls.filter((url) => url === FEED_URL)).toHaveLength(1);
  });

  test("ignores templates without the {channelId} placeholder", async () => {
    process.env.FEEDWATCHER_YOUTUBE_FEED_URLS =
      "https://invidious.example/feed/channel";
    const spy = jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url === FEED_URL) {
          return reply(FEED_XML);
        }
        if (url.startsWith("https://www.youtube.com/shorts/")) {
          throw new Error("Request failed with status code 302");
        }
        return reply("");
      });

    const sourceItems = await processor.fetchLatest(newYouTubeSource(), null);

    expect(sourceItems).toHaveLength(1);
    expect(spy.mock.calls[0][0]).toBe(FEED_URL);
  });

  test("throws the existing error message when every template fails", async () => {
    process.env.FEEDWATCHER_YOUTUBE_FEED_URLS = `${DEFAULT_FEED_TEMPLATE},${ALT_FEED_TEMPLATE}`;
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url === FEED_URL || url === ALT_FEED_URL) {
          throw httpError(404);
        }
        throw new Error(`Unexpected url ${url}`);
      });

    await expect(processor.fetchLatest(newYouTubeSource(), null)).rejects.toThrow(
      `YouTube feed not reachable for channel ${CHANNEL_ID}`
    );
  });
});

describe("YouTube processor: bounded retries and circuit breaker", () => {
  function storedSource(): Source {
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    source.info.channelId = CHANNEL_ID;
    return source;
  }

  test("persistent 503 performs at most two feed requests per fetch cycle", async () => {
    jest.spyOn(Math, "random").mockReturnValue(0);
    let feedCalls = 0;
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          feedCalls++;
          throw httpError(503);
        }
        throw new Error(`Unexpected url ${url}`);
      });

    await expect(processor.fetchLatest(storedSource(), null)).rejects.toThrow(
      `YouTube feed not reachable for channel ${CHANNEL_ID}`
    );

    expect(feedCalls).toBe(2);
  });

  test("503 with Retry-After is not retried in-process and keeps the retry delay", async () => {
    let feedCalls = 0;
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          feedCalls++;
          throw Object.assign(httpError(503), {
            response: { status: 503, headers: { "retry-after": "120" }, data: "" },
          });
        }
        throw new Error(`Unexpected url ${url}`);
      });

    const error = await processor.fetchLatest(storedSource(), null).catch((e) => e);

    expect(feedCalls).toBe(1);
    expect(error.message).toContain(
      `YouTube feed not reachable for channel ${CHANNEL_ID}`
    );
    expect(SourceFetchErrorClassify(error)).toEqual({
      status: 503,
      errorClass: "rateLimited",
      retryAfterSeconds: 120,
    });
  });

  test("opens the circuit after three consecutive failures and skips requests", async () => {
    jest.spyOn(Math, "random").mockReturnValue(0);
    let feedCalls = 0;
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          feedCalls++;
        }
        throw httpError(503);
      });
    const source = storedSource();

    for (let cycle = 0; cycle < 3; cycle++) {
      await expect(processor.fetchLatest(source, null)).rejects.toThrow(
        `YouTube feed not reachable for channel ${CHANNEL_ID}`
      );
    }
    expect(feedCalls).toBe(6);

    const error = await processor.fetchLatest(source, null).catch((e) => e);
    expect(error.name).toBe("FeedCircuitOpenError");
    expect(error.circuitOpen).toBe(true);
    expect(feedCalls).toBe(6);
  });

  test("allows attempts once the circuit cooldown elapsed and success resets failures", async () => {
    const realNow = Date.now();
    let now = realNow;
    jest.spyOn(Date, "now").mockImplementation(() => now);
    jest.spyOn(Math, "random").mockReturnValue(0);

    let feedFails = true;
    let feedCalls = 0;
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          feedCalls++;
          if (feedFails) {
            throw httpError(503);
          }
          return reply(FEED_XML);
        }
        if (url.startsWith("https://www.youtube.com/shorts/")) {
          return reply("", 302);
        }
        throw new Error(`Unexpected url ${url}`);
      });
    const source = storedSource();

    for (let cycle = 0; cycle < 3; cycle++) {
      await expect(processor.fetchLatest(source, null)).rejects.toThrow();
    }
    await expect(processor.fetchLatest(source, null)).rejects.toMatchObject({
      circuitOpen: true,
    });
    expect(feedCalls).toBe(6);

    now = realNow + 16 * 60 * 1000;
    feedFails = false;
    const items = await processor.fetchLatest(source, null);
    expect(items).toHaveLength(1);
    expect(feedCalls).toBe(7);

    feedFails = true;
    await expect(processor.fetchLatest(source, null)).rejects.toThrow(
      `YouTube feed not reachable for channel ${CHANNEL_ID}`
    );
    expect(feedCalls).toBe(9);

    feedFails = false;
    await expect(processor.fetchLatest(source, null)).resolves.toHaveLength(1);
  });
});

describe("YouTube processor: shorts probing concurrency and cancellation", () => {
  function feedXmlWithVideos(count: number): string {
    const entries = [];
    for (let index = 0; index < count; index++) {
      const videoId = `vid${String(index).padStart(8, "0")}`;
      entries.push(`<entry>
    <id>yt:video:${videoId}</id>
    <title>Video ${index}</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=${videoId}"/>
    <published>2026-09-01T10:00:00+00:00</published>
    <media:thumbnail url="https://i.ytimg.com/vi/${videoId}/hqdefault.jpg" width="480" height="360"/>
  </entry>`);
    }
    return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <title>Many Videos</title>
  <id>yt:channel:${CHANNEL_ID}</id>
  <link rel="alternate" href="https://www.youtube.com/channel/${CHANNEL_ID}"/>
  <link rel="self" href="${FEED_URL}"/>
  ${entries.join("\n")}
</feed>`;
  }

  test("probes multiple videos with at most four requests in flight and keeps order", async () => {
    const feedXml = feedXmlWithVideos(8);
    let inFlight = 0;
    let maxInFlight = 0;
    const probeCounts = new Map<string, number>();
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          return reply(feedXml);
        }
        const match = /\/shorts\/(.+)$/.exec(url);
        if (!match) {
          throw new Error(`Unexpected url ${url}`);
        }
        const videoId = match[1];
        probeCounts.set(videoId, (probeCounts.get(videoId) || 0) + 1);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 10));
        inFlight--;
        const index = Number(videoId.replace("vid", ""));
        return reply("", index % 2 === 0 ? 200 : 302);
      });
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    source.info.channelId = CHANNEL_ID;

    const items = await processor.fetchLatest(source, null);

    expect(items).toHaveLength(8);
    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(probeCounts.size).toBe(8);
    for (const count of probeCounts.values()) {
      expect(count).toBe(1);
    }
    items.forEach((item, index) => {
      const expected = `Video ${index}${index % 2 === 0 ? " (#shorts)" : ""}`;
      expect(item.title).toBe(expected);
    });
  });

  test("forwards the abort signal to feed and shorts requests in fetchLatest", async () => {
    const controller = new AbortController();
    const spy = mockYouTubeResponses(CONSENT_PAGE_HTML, { isShort: true });
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    source.info.channelId = CHANNEL_ID;

    await processor.fetchLatest(source, null, { signal: controller.signal });

    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2);
    for (const call of spy.mock.calls) {
      expect((call[1] as any)?.signal).toBe(controller.signal);
    }
  });

  test("forwards the abort signal to page and feed requests in test", async () => {
    const controller = new AbortController();
    const spy = mockYouTubeResponses(SNIPPET_LEGACY_CHANNEL_ID);

    const result = await processor.test(
      newSource("https://www.youtube.com/@riskreversalmedia"),
      { signal: controller.signal }
    );

    expect(result).not.toBeNull();
    expect(spy.mock.calls.length).toBe(2);
    for (const call of spy.mock.calls) {
      expect((call[1] as any)?.signal).toBe(controller.signal);
    }
  });
});

describe("YouTube processor: live e2e (skipped gracefully when offline)", () => {
  const LIVE_URL = "https://youtube.com/@riskreversalmedia";

  test("test() resolves the reported channel", async () => {
    const source = newSource(LIVE_URL);
    let testResult;
    try {
      testResult = await processor.test(source);
    } catch {
      console.warn("Skipping: YouTube unreachable");
      return;
    }
    if (!testResult) {
      console.warn("Skipping: YouTube channel could not be resolved");
      return;
    }
    expect(testResult.name).toBe("RiskReversal Media");
    expect(testResult.channelId).toBe(CHANNEL_ID);
  }, 20000);

  test("fetchLatest() returns items with metadata and embed", async () => {
    const source = newSource(LIVE_URL);
    source.info.channelId = CHANNEL_ID;
    let sourceItems;
    try {
      sourceItems = await processor.fetchLatest(source, null);
    } catch {
      console.warn("Skipping: YouTube unreachable");
      return;
    }
    if (!sourceItems || sourceItems.length === 0) {
      console.warn("Skipping: no items returned (network may be unavailable)");
      return;
    }
    const firstItem = sourceItems[0];
    expect(firstItem.title).toBeDefined();
    expect(firstItem.datePublished).toBeInstanceOf(Date);
    expect(firstItem.thumbnail).toMatch(/^https?:\/\/.+/);
    expect(firstItem.content).toContain("https://www.youtube.com/embed/");
  }, 20000);
});

describe("YouTube processor: malformed feed entries", () => {
  const MALFORMED_FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
  <title>Malformed Feed</title>
  <id>yt:channel:${CHANNEL_ID}</id>
  <link rel="alternate" href="https://www.youtube.com/channel/${CHANNEL_ID}"/>
  <link rel="self" href="${FEED_URL}"/>
  <entry>
    <id>yt:video:abc123VIDEo</id>
    <title>Valid id unsafe link</title>
    <link rel="alternate" href="javascript:alert(1)"/>
    <published>2026-09-01T10:00:00+00:00</published>
  </entry>
  <entry>
    <id>yt:video:short</id>
    <title>Short id</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=short"/>
    <published>2026-09-01T09:00:00+00:00</published>
    <media:thumbnail url="https://i.ytimg.com/vi/short/hqdefault.jpg"/>
  </entry>
  <entry>
    <id>not-a-video-id</id>
    <title>Missing video id</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=missing"/>
    <published>2026-09-01T08:00:00+00:00</published>
  </entry>
  <entry>
    <id>yt:video:abc$%^badid</id>
    <title>Invalid characters</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=invalid"/>
    <published>2026-09-01T07:00:00+00:00</published>
  </entry>
</feed>`;

  test("handles missing thumbnails, unsafe links and invalid video ids without probing them", async () => {
    const shortUrls: string[] = [];
    jest
      .spyOn(axios, "get")
      .mockImplementation(async (url: string): Promise<AxiosResponse> => {
        if (url.startsWith("https://www.youtube.com/feeds/videos.xml")) {
          return reply(MALFORMED_FEED_XML);
        }
        if (url.startsWith("https://www.youtube.com/shorts/")) {
          shortUrls.push(url);
          return reply("<html></html>", 302);
        }
        return reply("");
      });
    const source = newSource("https://www.youtube.com/@riskreversalmedia");
    source.info.channelId = CHANNEL_ID;

    const sourceItems = await processor.fetchLatest(source, null);

    expect(sourceItems).toHaveLength(4);
    const byTitle: Record<string, any> = Object.fromEntries(
      sourceItems.map((item: any) => [item.title, item])
    );

    const valid = byTitle["Valid id unsafe link"];
    expect(valid.url).toBe("");
    expect(valid.thumbnail).toBeNull();
    expect(valid.content).toContain("/embed/abc123VIDEo/");

    expect(byTitle["Short id"].content).not.toContain("/embed/");
    expect(byTitle["Missing video id"].content).not.toContain("/embed/");
    expect(byTitle["Invalid characters"].content).not.toContain("/embed/");

    expect(shortUrls).toEqual(["https://www.youtube.com/shorts/abc123VIDEo"]);
    for (const item of sourceItems) {
      expect(item.title).not.toContain("(#shorts)");
    }
  });
});
