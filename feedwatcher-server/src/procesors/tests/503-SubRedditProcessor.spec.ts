import axios from "axios";
import * as dns from "dns";
import { Source } from "../../model/Source";
import processor from "../../../processors-system/503-SubRedditProcessor";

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

const REDDIT_FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>r/programming</title>
  <id>/r/programming/.rss</id>
  <entry>
    <id>t3_post1</id>
    <title>Post one</title>
    <link rel="alternate" href="https://example.com/post-1"/>
    <content>Content one</content>
    <published>2026-01-02T00:00:00Z</published>
  </entry>
  <entry>
    <id>t3_post2</id>
    <title>Unsafe link</title>
    <link rel="alternate" href="javascript:alert(1)"/>
    <content>Content two</content>
    <published>2026-01-01T00:00:00Z</published>
  </entry>
</feed>`;

function feedResponse(xml: string) {
  return {
    status: 200,
    headers: { "content-type": "application/atom+xml" },
    data: xml,
  } as any;
}

describe("SubReddit processor", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(dns.promises.lookup).mockResolvedValue(publicLookup);
  });

  afterAll(() => {
    ssrfHttp.closeAgents();
  });

  test("test resolves a subreddit feed through the SSRF-safe helper", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce(feedResponse(REDDIT_FEED_XML));
    const source = new Source();
    source.info = { url: "https://reddit.com/r/programming" };

    await expect(processor.test(source)).resolves.toEqual({
      name: "r/programming",
      icon: "reddit",
    });
    expect(axios.get).toHaveBeenCalledWith(
      "https://www.reddit.com/r/programming.rss",
      expect.objectContaining({
        timeout: 30000,
        maxContentLength: 5 * 1024 * 1024,
        httpsAgent: expect.anything(),
      })
    );
  });

  test("fetchLatest maps feed items and drops unsafe links", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce(feedResponse(REDDIT_FEED_XML));
    const source = new Source();
    source.info = { url: "https://old.reddit.com/r/programming" };

    const sourceItems = await processor.fetchLatest(source, null);

    expect(sourceItems).toHaveLength(1);
    expect(sourceItems[0]).toMatchObject({
      url: "https://example.com/post-1",
      title: "Post one",
      content: "Content one",
    });
    expect(sourceItems[0].datePublished.toISOString()).toBe(
      "2026-01-02T00:00:00.000Z"
    );
    expect(axios.get).toHaveBeenCalledWith(
      "https://www.reddit.com/r/programming.rss",
      expect.anything()
    );
  });

  test("test and fetchLatest share one HTTP GET per cycle", async () => {
    jest.mocked(axios.get).mockResolvedValue(feedResponse(REDDIT_FEED_XML));
    const source = new Source();
    source.info = { url: "https://www.reddit.com/r/programming" };
    const context = createFeedFetchContext();

    const detected = await processor.test(source, context);
    const sourceItems = await processor.fetchLatest(source, null, context);

    expect(detected).toEqual({ name: "r/programming", icon: "reddit" });
    expect(sourceItems).toHaveLength(1);
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  test("test returns null for an unparseable body", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce({
      status: 200,
      headers: { "content-type": "text/html" },
      data: "<html>not a feed</html>",
    } as any);
    const source = new Source();
    source.info = { url: "https://www.reddit.com/r/programming" };

    await expect(processor.test(source)).resolves.toBeNull();
  });

  test.each([
    "https://reddit.com.evil.com/r/x",
    "https://evil.example/reddit.com/r/x",
    "https://evil.example/?u=reddit.com/r/x",
    "https://evil.example/r/x",
    "https://reddit.com/r/bad-sub",
    "https://reddit.com/r/",
    "https://user:pass@reddit.com/r/x",
    "not a url",
  ])("rejects unsupported URL %s without any HTTP call", async (url) => {
    const source = new Source();
    source.info = { url };

    await expect(processor.test(source)).resolves.toBeNull();
    await expect(processor.fetchLatest(source, null)).rejects.toThrow(
      "Invalid Sub-Reddit URL"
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
    source.info = { url: "https://www.reddit.com/r/programming" };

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
    source.info = { url: "https://www.reddit.com/r/programming" };

    await expect(processor.test(source)).rejects.toMatchObject({
      name: "SsrfHttpError",
      statusCode: 502,
      code: "ETIMEDOUT",
    });
  });
});
