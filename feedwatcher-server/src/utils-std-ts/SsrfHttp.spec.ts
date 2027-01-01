import axios from "axios";
import * as dns from "dns";
import * as http from "http";
import * as https from "https";

const ssrfHttp = require("../../processors-system/lib/ssrf-http.js");

jest.mock("axios", () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

jest.mock("dns", () => ({
  promises: { lookup: jest.fn() },
}));

const publicLookup = [{ address: "93.184.216.34", family: 4 }] as any;

afterAll(() => {
  ssrfHttp.closeAgents();
});

function okResponse(data = "ok", contentType = "text/plain") {
  return {
    status: 200,
    headers: { "content-type": contentType },
    data,
  } as any;
}

function agentLookup(agent: any, options: any): Promise<any> {
  return new Promise((resolve) => {
    agent.options.lookup("example.com", options, (...args: any[]) => {
      resolve(args);
    });
  });
}

describe("ssrf-http isPrivateAddress", () => {
  beforeEach(() => {
    ssrfHttp.configure({ allowPrivateNetwork: false });
  });

  test.each([
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "10.255.255.255",
    "100.64.0.1",
    "100.127.255.255",
    "127.0.0.1",
    "127.255.255.254",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.1",
    "192.0.2.1",
    "192.168.0.1",
    "192.88.99.1",
    "198.18.0.1",
    "198.19.255.255",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::127.0.0.1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "fe90::1",
    "febf::1",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:0:127.0.0.1",
    "::ffff:0:7f00:1",
    "64:ff9b::7f00:1",
    "64:ff9b:1::7f00:1",
    "2002:7f00:1::",
    "2001:db8::1",
    "2001:2::1",
    "2001:1f::1",
    "2001:20::1",
    "100::1",
    "not-an-ip",
    "",
  ])("flags %s as private", (ip) => {
    expect(ssrfHttp.isPrivateAddress(ip)).toBe(true);
  });

  test.each([
    "8.8.8.8",
    "1.1.1.1",
    "93.184.216.34",
    "100.63.255.255",
    "100.128.0.0",
    "172.32.0.1",
    "192.0.1.1",
    "2606:4700:4700::1111",
    "::ffff:8.8.8.8",
  ])("accepts %s as public", (ip) => {
    expect(ssrfHttp.isPrivateAddress(ip)).toBe(false);
  });
});

describe("ssrf-http validateUrl", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    ssrfHttp.configure({ allowPrivateNetwork: false });
    jest.mocked(dns.promises.lookup).mockResolvedValue(publicLookup);
  });

  test.each([
    "ftp://example.com/x",
    "file:///etc/passwd",
    "gopher://example.com/",
    "https://user:pass@example.com/feed",
    "http://2130706433/",
    "http://0x7f000001/",
    "http://127.1/",
    "http://127.0.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/x",
  ])("rejects %s before any HTTP call", async (url) => {
    await expect(ssrfHttp.validateUrl(url)).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(axios.get).not.toHaveBeenCalled();
  });

  test("rejects a private hostname without any HTTP call", async () => {
    jest
      .mocked(dns.promises.lookup)
      .mockResolvedValue([{ address: "10.0.0.5", family: 4 }] as any);
    await expect(
      ssrfHttp.validateUrl("https://internal.example/feed")
    ).rejects.toThrow("URL not allowed");
    expect(axios.get).not.toHaveBeenCalled();
  });

  test("rejects a host that resolves to both public and private addresses", async () => {
    jest.mocked(dns.promises.lookup).mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
      { address: "192.168.1.10", family: 4 },
    ] as any);
    await expect(
      ssrfHttp.validateUrl("https://mixed.example/feed")
    ).rejects.toThrow("URL not allowed");
  });

  test("returns the validated public address to pin for a hostname", async () => {
    const result = await ssrfHttp.validateUrl("https://example.com/feed");
    expect(result.address).toBe("93.184.216.34");
    expect(result.family).toBe(4);
    expect(dns.promises.lookup).toHaveBeenCalledTimes(1);
  });
});

describe("ssrf-http fetchText", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    ssrfHttp.configure({ allowPrivateNetwork: false });
    jest.mocked(dns.promises.lookup).mockResolvedValue(publicLookup);
  });

  test("pins the validated IP in the agent lookup (no second resolution)", async () => {
    jest.mocked(axios.get).mockResolvedValue(okResponse());

    await ssrfHttp.fetchText("https://example.com/feed", {
      allowedContentTypes: ["text/plain"],
    });

    expect(dns.promises.lookup).toHaveBeenCalledTimes(1);
    const options = jest.mocked(axios.get).mock.calls[0][1] as any;
    expect(options.proxy).toBe(false);
    expect(options.maxRedirects).toBe(0);
    expect(options.httpsAgent).toBeInstanceOf(https.Agent);

    const scalar = await agentLookup(options.httpsAgent, {});
    expect(scalar).toEqual([null, "93.184.216.34", 4]);
    const all = await agentLookup(options.httpsAgent, { all: true });
    expect(all).toEqual([null, [{ address: "93.184.216.34", family: 4 }]]);
  });

  test("does not re-resolve DNS when a rebinding answer would be private", async () => {
    jest
      .mocked(dns.promises.lookup)
      .mockResolvedValueOnce(publicLookup)
      .mockResolvedValue([{ address: "10.0.0.5", family: 4 }] as any);
    jest.mocked(axios.get).mockResolvedValue(okResponse());

    await ssrfHttp.fetchText("https://example.com/feed", {
      allowedContentTypes: ["text/plain"],
    });

    expect(dns.promises.lookup).toHaveBeenCalledTimes(1);
    const options = jest.mocked(axios.get).mock.calls[0][1] as any;
    const scalar = await agentLookup(options.httpsAgent, {});
    expect(scalar).toEqual([null, "93.184.216.34", 4]);
  });

  test("rejects a redirect to a private address before requesting it", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce({
      status: 302,
      headers: { location: "http://127.0.0.1/secret" },
      data: "",
    } as any);

    await expect(
      ssrfHttp.fetchText("https://example.com/redirect")
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  test("follows redirects up to the limit and rejects more", async () => {
    jest.mocked(axios.get).mockResolvedValue({
      status: 302,
      headers: { location: "https://example.com/next" },
      data: "",
    } as any);

    await expect(
      ssrfHttp.fetchText("https://example.com/redirect")
    ).rejects.toThrow("Too many redirects");
    expect(axios.get).toHaveBeenCalledTimes(4);
  });

  test("follows a relative redirect", async () => {
    jest
      .mocked(axios.get)
      .mockResolvedValueOnce({
        status: 301,
        headers: { location: "/feed.xml" },
        data: "",
      } as any)
      .mockResolvedValueOnce(okResponse("<rss/>"));

    const response = await ssrfHttp.fetchText("https://example.com/start");

    expect(response.data).toBe("<rss/>");
    expect(jest.mocked(axios.get).mock.calls[1][0]).toBe(
      "https://example.com/feed.xml"
    );
  });

  test("returns 502 for a non-2xx status", async () => {
    jest.mocked(axios.get).mockResolvedValue({
      status: 404,
      headers: {},
      data: "missing",
    } as any);

    await expect(
      ssrfHttp.fetchText("https://example.com/missing")
    ).rejects.toMatchObject({ statusCode: 502 });
  });

  test("preserves the upstream status and Retry-After on 503", async () => {
    jest.mocked(axios.get).mockResolvedValue({
      status: 503,
      headers: { "Retry-After": "60", "Content-Type": "text/plain" },
      data: "unavailable",
    } as any);

    const error = await ssrfHttp
      .fetchText("https://example.com/feed")
      .catch((err: any) => err);

    expect(error).toBeInstanceOf(ssrfHttp.SsrfHttpError);
    expect(error.name).toBe("SsrfHttpError");
    expect(error.message).toBe("Failed to fetch URL (HTTP 503)");
    expect(error.statusCode).toBe(502);
    expect(error.response).toEqual({
      status: 503,
      headers: { "retry-after": "60", "content-type": "text/plain" },
    });
  });

  test("normalizes AxiosHeaders-style response headers", async () => {
    jest.mocked(axios.get).mockResolvedValue({
      status: 429,
      headers: {
        toJSON: () => ({ "Retry-After": "120", "X-Other": "1" }),
      },
      data: "",
    } as any);

    await expect(
      ssrfHttp.fetchText("https://example.com/feed")
    ).rejects.toMatchObject({
      statusCode: 502,
      response: {
        status: 429,
        headers: { "retry-after": "120", "x-other": "1" },
      },
    });
  });

  test("keeps the network error code and cause on transport failures", async () => {
    const networkError = Object.assign(new Error("timeout of 10000ms exceeded"), {
      code: "ETIMEDOUT",
    });
    jest.mocked(axios.get).mockRejectedValue(networkError);

    const error = await ssrfHttp
      .fetchText("https://example.com/feed")
      .catch((err: any) => err);

    expect(error).toBeInstanceOf(ssrfHttp.SsrfHttpError);
    expect(error.message).toBe("Failed to fetch URL");
    expect(error.statusCode).toBe(502);
    expect(error.code).toBe("ETIMEDOUT");
    expect(error.cause).toBe(networkError);
  });

  test("maps the size-cap error to 413", async () => {
    const sizeError: any = new Error("maxContentLength size exceeded");
    sizeError.code = "ERR_FR_MAX_CONTENT_LENGTH_EXCEEDED";
    jest.mocked(axios.get).mockRejectedValue(sizeError);

    await expect(
      ssrfHttp.fetchText("https://example.com/huge")
    ).rejects.toMatchObject({ statusCode: 413 });
  });

  test("rejects a disallowed content type with 415", async () => {
    jest.mocked(axios.get).mockResolvedValue(okResponse("{}", "text/html"));

    await expect(
      ssrfHttp.fetchText("https://example.com/api", {
        allowedContentTypes: ["application/json"],
      })
    ).rejects.toMatchObject({ statusCode: 415 });
  });

  test("does not restrict the content type when the allow-list is null", async () => {
    jest.mocked(axios.get).mockResolvedValue(okResponse("feed", "text/xml"));

    await expect(
      ssrfHttp.fetchText("https://example.com/feed", {
        allowedContentTypes: null,
      })
    ).resolves.toMatchObject({ data: "feed" });
  });

  test("returns 304 as a normal result instead of a failed redirect", async () => {
    jest.mocked(axios.get).mockResolvedValue({
      status: 304,
      headers: { etag: '"v1"' },
      data: "",
    } as any);

    const response = await ssrfHttp.fetchText("https://example.com/feed", {
      headers: { "If-None-Match": '"v1"' },
    });

    expect(response.status).toBe(304);
    expect(response.headers.etag).toBe('"v1"');
    expect(response.data).toBe("");
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  test("forwards conditional request headers to axios", async () => {
    jest.mocked(axios.get).mockResolvedValue(okResponse("feed", "text/xml"));

    await ssrfHttp.fetchText("https://example.com/feed", {
      headers: {
        "If-None-Match": '"v2"',
        "If-Modified-Since": "Wed, 01 Oct 2025 12:00:00 GMT",
      },
    });

    const options = jest.mocked(axios.get).mock.calls[0][1] as any;
    expect(options.headers["If-None-Match"]).toBe('"v2"');
    expect(options.headers["If-Modified-Since"]).toBe(
      "Wed, 01 Oct 2025 12:00:00 GMT"
    );
    expect(options.headers["User-Agent"]).toContain("FeedWatcher");
  });

  test("forwards an AbortSignal to axios", async () => {
    jest.mocked(axios.get).mockResolvedValue(okResponse());
    const controller = new AbortController();

    await ssrfHttp.fetchText("https://example.com/feed", {
      signal: controller.signal,
    });

    const options = jest.mocked(axios.get).mock.calls[0][1] as any;
    expect(options.signal).toBe(controller.signal);
  });

  test("caps content length and timeout by default", async () => {
    jest.mocked(axios.get).mockResolvedValue(okResponse());

    await ssrfHttp.fetchText("https://example.com/feed", {
      allowedContentTypes: ["text/plain"],
    });

    const options = jest.mocked(axios.get).mock.calls[0][1] as any;
    expect(options.maxContentLength).toBe(2 * 1024 * 1024);
    expect(options.timeout).toBe(10000);
  });

  test("uses an http agent for http URLs", async () => {
    jest.mocked(axios.get).mockResolvedValue(okResponse());

    await ssrfHttp.fetchText("http://example.com/feed", {
      allowedContentTypes: ["text/plain"],
    });

    const options = jest.mocked(axios.get).mock.calls[0][1] as any;
    expect(options.httpAgent).toBeInstanceOf(http.Agent);
    expect(options.httpsAgent).toBeUndefined();
  });
});

describe("ssrf-http keep-alive agent cache", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    ssrfHttp.configure({ allowPrivateNetwork: false });
    jest.mocked(dns.promises.lookup).mockResolvedValue(publicLookup);
    ssrfHttp.closeAgents();
  });

  afterAll(() => {
    ssrfHttp.closeAgents();
  });

  test("reuses the same keep-alive agent for the same pinned address", async () => {
    jest.mocked(axios.get).mockResolvedValue(okResponse());

    await ssrfHttp.fetchText("https://example.com/one");
    await ssrfHttp.fetchText("https://example.com/two");

    const first = jest.mocked(axios.get).mock.calls[0][1] as any;
    const second = jest.mocked(axios.get).mock.calls[1][1] as any;
    expect(first.httpsAgent).toBe(second.httpsAgent);
    expect(first.httpsAgent).toBeInstanceOf(https.Agent);
    expect(first.httpsAgent.keepAlive).toBe(true);
  });

  test("uses a different agent when the validated address changes", async () => {
    jest.mocked(axios.get).mockResolvedValue(okResponse());
    await ssrfHttp.fetchText("https://example.com/feed");
    const first = jest.mocked(axios.get).mock.calls[0][1] as any;

    jest
      .mocked(dns.promises.lookup)
      .mockResolvedValue([{ address: "93.184.216.35", family: 4 }] as any);
    await ssrfHttp.fetchText("https://example.com/feed");
    const second = jest.mocked(axios.get).mock.calls[1][1] as any;

    expect(second.httpsAgent).not.toBe(first.httpsAgent);
    expect(second.httpsAgent).toBeInstanceOf(https.Agent);
  });

  test("closeAgents destroys and clears the cached agents", async () => {
    jest.mocked(axios.get).mockResolvedValue(okResponse());
    await ssrfHttp.fetchText("https://example.com/feed");
    const agent = jest.mocked(axios.get).mock.calls[0][1].httpsAgent;
    const destroySpy = jest.spyOn(agent, "destroy");

    ssrfHttp.closeAgents();

    expect(destroySpy).toHaveBeenCalledTimes(1);
    await ssrfHttp.fetchText("https://example.com/feed");
    const nextAgent = jest.mocked(axios.get).mock.calls[1][1].httpsAgent;
    expect(nextAgent).not.toBe(agent);
  });
});

describe("ssrf-http trusted origins", () => {
  const trusted = "http://127.0.0.1:8080";

  beforeEach(() => {
    jest.clearAllMocks();
    ssrfHttp.configure({ allowPrivateNetwork: false });
    jest.mocked(dns.promises.lookup).mockResolvedValue(publicLookup);
  });

  afterAll(() => {
    ssrfHttp.configure({ allowPrivateNetwork: false });
  });

  test("permits a private address for the exact trusted origin", async () => {
    await expect(
      ssrfHttp.validateUrl("http://127.0.0.1:8080/feed", {
        trustedOrigins: [trusted],
      }),
    ).resolves.toMatchObject({ address: "127.0.0.1", family: 4 });
  });

  test.each([
    ["http://127.0.0.1:9090/feed", "a different port"],
    ["https://127.0.0.1:8080/feed", "a different scheme"],
    ["http://10.0.0.5:8080/feed", "a different host"],
  ])("rejects a private address on %s (%s)", async (url) => {
    await expect(
      ssrfHttp.validateUrl(url, { trustedOrigins: [trusted] }),
    ).rejects.toThrow("URL not allowed");
  });

  test("rejects userinfo even for a trusted origin", async () => {
    await expect(
      ssrfHttp.validateUrl("http://user:pass@127.0.0.1:8080/feed", {
        trustedOrigins: [trusted],
      }),
    ).rejects.toThrow("Invalid URL");
  });

  test("keeps other private hostnames blocked", async () => {
    jest
      .mocked(dns.promises.lookup)
      .mockResolvedValue([{ address: "10.0.0.5", family: 4 }] as any);
    await expect(
      ssrfHttp.validateUrl(
        "http://feedwatcher-newsletter.feedwatcher.svc.cluster.local:8080/api/feeds",
        { trustedOrigins: [trusted] },
      ),
    ).rejects.toThrow("URL not allowed");
  });

  test("pins the private address of a trusted hostname", async () => {
    jest
      .mocked(dns.promises.lookup)
      .mockResolvedValue([{ address: "10.0.0.5", family: 4 }] as any);
    const validated = await ssrfHttp.validateUrl(
      "http://feedwatcher-newsletter.feedwatcher.svc.cluster.local:8080/api/feeds",
      {
        trustedOrigins: [
          "http://feedwatcher-newsletter.feedwatcher.svc.cluster.local:8080",
        ],
      },
    );
    expect(validated.address).toBe("10.0.0.5");
    expect(dns.promises.lookup).toHaveBeenCalledTimes(1);
  });

  test("rejects a redirect to another origin for a trusted fetch", async () => {
    jest
      .mocked(axios.get)
      .mockResolvedValueOnce({
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
        data: "",
      } as any);

    await expect(
      ssrfHttp.fetchText("http://127.0.0.1:8080/feed", {
        trustedOrigins: [trusted],
        allowedContentTypes: null,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  test("follows a same-origin redirect for a trusted fetch", async () => {
    jest
      .mocked(axios.get)
      .mockResolvedValueOnce({
        status: 302,
        headers: { location: "/feed.xml" },
        data: "",
      } as any)
      .mockResolvedValueOnce(okResponse("feed", "text/xml"));

    const response = await ssrfHttp.fetchText("http://127.0.0.1:8080/start", {
      trustedOrigins: [trusted],
      allowedContentTypes: null,
    });

    expect(response.data).toBe("feed");
    expect(jest.mocked(axios.get).mock.calls[1][0]).toBe(
      "http://127.0.0.1:8080/feed.xml",
    );
  });

  test("leaves the global private-network flag untouched", async () => {
    jest.mocked(axios.get).mockResolvedValue(okResponse());
    await ssrfHttp.fetchText("http://127.0.0.1:8080/feed", {
      trustedOrigins: [trusted],
    });
    await expect(
      ssrfHttp.validateUrl("http://127.0.0.1:8080/feed"),
    ).rejects.toThrow("URL not allowed");
  });
});

describe("ssrf-http private-network opt-in", () => {
  afterAll(() => {
    ssrfHttp.configure({ allowPrivateNetwork: false });
  });

  test("permits private targets only when configured", async () => {
    jest.clearAllMocks();
    await expect(
      ssrfHttp.validateUrl("http://127.0.0.1/feed")
    ).rejects.toMatchObject({ statusCode: 400 });

    ssrfHttp.configure({ allowPrivateNetwork: true });
    await expect(
      ssrfHttp.validateUrl("http://127.0.0.1/feed")
    ).resolves.toMatchObject({ address: "127.0.0.1" });

    jest.mocked(axios.get).mockResolvedValue(okResponse());
    await expect(
      ssrfHttp.fetchText("http://127.0.0.1/feed", {
        allowedContentTypes: ["text/plain"],
      })
    ).resolves.toMatchObject({ data: "ok" });
    expect(axios.get).toHaveBeenCalledTimes(1);
  });
});

describe("ssrf-http per-call private-network override (M4)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    ssrfHttp.configure({ allowPrivateNetwork: false });
    jest.mocked(dns.promises.lookup).mockResolvedValue(publicLookup);
  });

  afterAll(() => {
    ssrfHttp.configure({ allowPrivateNetwork: false });
  });

  test("allowPrivateNetwork: false wins over the global flag", async () => {
    ssrfHttp.configure({ allowPrivateNetwork: true });

    await expect(
      ssrfHttp.validateUrl("http://127.0.0.1/feed", {
        allowPrivateNetwork: false,
      }),
    ).rejects.toThrow("URL not allowed");
  });

  test("allowPrivateNetwork: true permits a private target without changing the global flag", async () => {
    await expect(
      ssrfHttp.validateUrl("http://127.0.0.1/feed", {
        allowPrivateNetwork: true,
      }),
    ).resolves.toMatchObject({ address: "127.0.0.1", family: 4 });

    await expect(
      ssrfHttp.validateUrl("http://127.0.0.1/feed"),
    ).rejects.toThrow("URL not allowed");
  });

  test("fetchText forwards allowPrivateNetwork: true to every hop", async () => {
    jest.mocked(axios.get).mockResolvedValue(okResponse());

    await expect(
      ssrfHttp.fetchText("http://127.0.0.1/feed", {
        allowedContentTypes: ["text/plain"],
        allowPrivateNetwork: true,
      }),
    ).resolves.toMatchObject({ data: "ok" });
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  test("fetchText forwards allowPrivateNetwork: false over the global flag", async () => {
    ssrfHttp.configure({ allowPrivateNetwork: true });

    await expect(
      ssrfHttp.fetchText("http://127.0.0.1/feed", {
        allowedContentTypes: ["text/plain"],
        allowPrivateNetwork: false,
      }),
    ).rejects.toThrow("URL not allowed");
    expect(axios.get).not.toHaveBeenCalled();
  });
});
