import axios from "axios";
import * as dns from "dns";
import { Source } from "../../model/Source";
import processor from "../../../processors-system/504-DockerHubProcessor";

const ssrfHttp = require("../../../processors-system/lib/ssrf-http");

jest.mock("axios", () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

jest.mock("dns", () => ({
  promises: { lookup: jest.fn() },
}));

const publicLookup = [{ address: "93.184.216.34", family: 4 }] as any;

function jsonResponse(data: any) {
  return {
    status: 200,
    headers: { "content-type": "application/json" },
    data: JSON.stringify(data),
  } as any;
}

describe("DockerHub processor: per-item identity", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(dns.promises.lookup).mockResolvedValue(publicLookup);
  });

  afterAll(() => {
    ssrfHttp.closeAgents();
  });

  test("returns every tag sharing the source URL with a distinct itemId", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce(
      jsonResponse({
        results: [
          {
            name: "latest",
            full_size: 10,
            tag_last_pushed: "2026-01-02T00:00:00Z",
          },
          {
            name: "1.0",
            full_size: 20,
            tag_last_pushed: "2026-01-01T00:00:00Z",
          },
        ],
      })
    );
    const source = new Source();
    source.info = { url: "https://hub.docker.com/r/library/nginx" };

    const sourceItems = await processor.fetchLatest(source, null);

    expect(sourceItems).toHaveLength(2);
    expect(sourceItems.map((item: any) => item.info.itemId)).toEqual([
      "latest",
      "1.0",
    ]);
    for (const item of sourceItems) {
      expect(item.url).toBe(source.info.url);
    }
    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(axios.get).toHaveBeenCalledWith(
      "https://hub.docker.com/v2/repositories/library/nginx/tags",
      expect.objectContaining({
        timeout: 30000,
        maxContentLength: 5 * 1024 * 1024,
        httpsAgent: expect.anything(),
      })
    );
  });

  test("maps the shorthand /_/<image> URL to the library namespace", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce(jsonResponse({ results: [] }));
    const source = new Source();
    source.info = { url: "https://hub.docker.com/_/nginx" };

    await processor.fetchLatest(source, null);

    expect(axios.get).toHaveBeenCalledWith(
      "https://hub.docker.com/v2/repositories/library/nginx/tags",
      expect.anything()
    );
  });

  test("decodes and re-encodes captured path segments once", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce(jsonResponse({ results: [] }));
    const source = new Source();
    source.info = { url: "https://hub.docker.com/r/my%20user/my%2Fimage" };

    await processor.fetchLatest(source, null);

    expect(axios.get).toHaveBeenCalledWith(
      "https://hub.docker.com/v2/repositories/my%20user/my%2Fimage/tags",
      expect.anything()
    );
  });

  test.each([
    "https://hub.docker.com.evil.com/r/library/nginx",
    "https://evil.example/?u=hub.docker.com/r/library/nginx",
    "https://evil.example/r/library/nginx",
    "https://hub.docker.com/r/library/nginx/extra",
    "https://user:pass@hub.docker.com/r/library/nginx",
    "ftp://hub.docker.com/r/library/nginx",
    "not a url",
  ])("rejects unsupported URL %s without any HTTP call", async (url) => {
    const source = new Source();
    source.info = { url };

    await expect(processor.test(source)).resolves.toBeNull();
    await expect(processor.fetchLatest(source, null)).rejects.toThrow(
      "Invalid Docker Hub URL"
    );
    expect(axios.get).not.toHaveBeenCalled();
  });

  test("propagates an HTTP error with its status", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce({
      status: 503,
      headers: { "retry-after": "60" },
      data: "",
    } as any);
    const source = new Source();
    source.info = { url: "https://hub.docker.com/r/library/nginx" };

    await expect(processor.fetchLatest(source, null)).rejects.toMatchObject({
      name: "SsrfHttpError",
      statusCode: 502,
      response: { status: 503, headers: { "retry-after": "60" } },
    });
  });
});
