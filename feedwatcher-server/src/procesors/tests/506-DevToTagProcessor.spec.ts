import axios from "axios";
import * as dns from "dns";
import { Source } from "../../model/Source";
import processor from "../../../processors-system/506-DevToTagProcessor";

const ssrfHttp = require("../../../processors-system/lib/ssrf-http");
const { createFeedFetchContext } = require(
  "../../../processors-system/lib/feed-cache"
);

jest.mock("axios", () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

jest.mock("dns", () => ({
  promises: { lookup: jest.fn() },
}));

const publicLookup = [{ address: "93.184.216.34", family: 4 }] as any;

const DEVTO_FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>DEV Community</title>
    <item>
      <title>Post one</title>
      <link>https://dev.to/author/post-one</link>
      <guid>https://dev.to/author/post-one</guid>
      <pubDate>Fri, 02 Jan 2026 00:00:00 GMT</pubDate>
      <description>Description one</description>
    </item>
    <item>
      <title>Guid only</title>
      <guid>https://dev.to/author/guid-only</guid>
      <description>Description two</description>
    </item>
  </channel>
</rss>`;

function feedResponse(xml: string) {
  return {
    status: 200,
    headers: { "content-type": "application/rss+xml" },
    data: xml,
  } as any;
}

describe("DevToTag processor", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(dns.promises.lookup).mockResolvedValue(publicLookup);
  });

  afterAll(() => {
    ssrfHttp.closeAgents();
  });

  test("test resolves a valid tag feed through the SSRF-safe helper", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce(feedResponse(DEVTO_FEED_XML));
    const source = new Source();
    source.info = { url: "https://dev.to/t/javascript" };

    await expect(processor.test(source)).resolves.toEqual({
      name: "DEV Community",
      icon: "code",
    });
    expect(axios.get).toHaveBeenCalledWith(
      "https://dev.to/feed/tag/javascript",
      expect.objectContaining({
        timeout: 30000,
        maxContentLength: 5 * 1024 * 1024,
        httpsAgent: expect.anything(),
      })
    );
  });

  test("fetchLatest maps feed items", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce(feedResponse(DEVTO_FEED_XML));
    const source = new Source();
    source.info = { url: "https://www.dev.to/t/javascript" };

    const sourceItems = await processor.fetchLatest(source, null);

    expect(sourceItems).toHaveLength(2);
    expect(sourceItems[0]).toMatchObject({
      url: "https://dev.to/author/post-one",
      title: "Post one",
      content: "Description one",
    });
    expect(sourceItems[0].datePublished.toISOString()).toBe(
      "2026-01-02T00:00:00.000Z"
    );
    expect(sourceItems[1].url).toBe("https://dev.to/author/guid-only");
    expect(new Date(sourceItems[1].datePublished).getUTCFullYear()).not.toBe(
      1970
    );
  });

  test("decodes and re-encodes the tag segment once", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce(feedResponse(DEVTO_FEED_XML));
    const source = new Source();
    source.info = { url: "https://dev.to/t/c%2B%2B" };

    await processor.fetchLatest(source, null);

    expect(axios.get).toHaveBeenCalledWith(
      "https://dev.to/feed/tag/c%2B%2B",
      expect.anything()
    );
  });

  test("test and fetchLatest share one HTTP GET per cycle", async () => {
    jest.mocked(axios.get).mockResolvedValue(feedResponse(DEVTO_FEED_XML));
    const source = new Source();
    source.info = { url: "https://dev.to/t/javascript" };
    const context = createFeedFetchContext();

    const detected = await processor.test(source, context);
    const sourceItems = await processor.fetchLatest(source, null, context);

    expect(detected).toEqual({ name: "DEV Community", icon: "code" });
    expect(sourceItems).toHaveLength(2);
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  test("test returns null for an unparseable body", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce({
      status: 200,
      headers: { "content-type": "text/html" },
      data: "<html>not a feed</html>",
    } as any);
    const source = new Source();
    source.info = { url: "https://dev.to/t/javascript" };

    await expect(processor.test(source)).resolves.toBeNull();
  });

  test.each([
    "https://dev.to.evil.com/t/javascript",
    "https://evil.example/dev.to/t/javascript",
    "https://evil.example/?u=dev.to/t/javascript",
    "https://evil.example/t/javascript",
    "https://dev.to/t/",
    "https://dev.to/t/javascript/extra",
    "https://dev.to/t/%E0%A4%A",
    "https://user:pass@dev.to/t/javascript",
    "not a url",
  ])("rejects unsupported URL %s without any HTTP call", async (url) => {
    const source = new Source();
    source.info = { url };

    await expect(processor.test(source)).resolves.toBeNull();
    await expect(processor.fetchLatest(source, null)).rejects.toThrow(
      "Invalid Dev.to tag URL"
    );
    expect(axios.get).not.toHaveBeenCalled();
  });

  test("test propagates HTTP status errors with Retry-After", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce({
      status: 503,
      headers: { "retry-after": "60" },
      data: "",
    } as any);
    const source = new Source();
    source.info = { url: "https://dev.to/t/javascript" };

    await expect(processor.test(source)).rejects.toMatchObject({
      name: "SsrfHttpError",
      statusCode: 502,
      response: { status: 503, headers: { "retry-after": "60" } },
    });
  });

  test("test propagates network errors", async () => {
    jest
      .mocked(axios.get)
      .mockRejectedValueOnce(
        Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })
      );
    const source = new Source();
    source.info = { url: "https://dev.to/t/javascript" };

    await expect(processor.test(source)).rejects.toMatchObject({
      name: "SsrfHttpError",
      statusCode: 502,
      code: "ETIMEDOUT",
    });
  });
});
