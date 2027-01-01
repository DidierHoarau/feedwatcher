import axios from "axios";
import * as dns from "dns";
import { Source } from "../../model/Source";
import processor from "../../../processors-system/501-GitHubReleasesProcessor";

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

describe("GitHub releases processor", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(dns.promises.lookup).mockResolvedValue(publicLookup);
  });

  afterAll(() => {
    ssrfHttp.closeAgents();
  });

  test("test resolves a valid repository URL without any HTTP call", async () => {
    const source = new Source();
    source.info = { url: "https://github.com/owner/repo" };

    await expect(processor.test(source)).resolves.toEqual({
      name: "repo",
      icon: "github",
    });
    expect(axios.get).not.toHaveBeenCalled();
  });

  test("fetchLatest returns releases through the SSRF-safe helper", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce(
      jsonResponse([
        {
          html_url: "https://github.com/owner/repo/releases/tag/v1.0",
          name: "v1.0",
          body: "Release notes",
          created_at: "2026-01-02T00:00:00Z",
        },
        {
          html_url: "javascript:alert(1)",
          name: "bad",
          body: null,
          created_at: "2026-01-01T00:00:00Z",
        },
      ])
    );
    const source = new Source();
    source.info = { url: "https://github.com/owner/repo" };

    const sourceItems = await processor.fetchLatest(source, null);

    expect(sourceItems).toHaveLength(2);
    expect(sourceItems[0]).toMatchObject({
      url: "https://github.com/owner/repo/releases/tag/v1.0",
      title: "owner/repo: v1.0",
      content: "Release notes",
    });
    expect(sourceItems[0].datePublished.toISOString()).toBe(
      "2026-01-02T00:00:00.000Z"
    );
    expect(sourceItems[1].url).toBe("");
    expect(sourceItems[1].content).toBe("");
    expect(axios.get).toHaveBeenCalledWith(
      "https://api.github.com/repos/owner/repo/releases",
      expect.objectContaining({
        timeout: 30000,
        maxContentLength: 5 * 1024 * 1024,
        httpsAgent: expect.anything(),
      })
    );
  });

  test("decodes and re-encodes captured path segments once", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce(jsonResponse([]));
    const source = new Source();
    source.info = { url: "https://github.com/my%20org/my%2Frepo" };

    await processor.fetchLatest(source, null);

    expect(axios.get).toHaveBeenCalledWith(
      "https://api.github.com/repos/my%20org/my%2Frepo/releases",
      expect.anything()
    );
  });

  test.each([
    "https://evil.example/?u=github.com/a/b",
    "https://github.com.evil.com/a/b",
    "https://evil.example/a/b",
    "https://github.com/a",
    "https://github.com/a/b/extra",
    "https://user:pass@github.com/a/b",
    "ftp://github.com/a/b",
    "https://github.com/%E0%A4%A/b",
    "not a url",
  ])("rejects unsupported URL %s without any HTTP call", async (url) => {
    const source = new Source();
    source.info = { url };

    await expect(processor.test(source)).resolves.toBeNull();
    await expect(processor.fetchLatest(source, null)).rejects.toThrow(
      "Invalid GitHub URL"
    );
    expect(axios.get).not.toHaveBeenCalled();
  });

  test("propagates HTTP status errors", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce({
      status: 503,
      headers: { "retry-after": "60" },
      data: "",
    } as any);
    const source = new Source();
    source.info = { url: "https://github.com/owner/repo" };

    await expect(processor.fetchLatest(source, null)).rejects.toMatchObject({
      name: "SsrfHttpError",
      statusCode: 502,
      response: { status: 503, headers: { "retry-after": "60" } },
    });
  });
});
