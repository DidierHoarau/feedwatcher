import axios from "axios";
import * as dns from "dns";
import { Source } from "../../model/Source";
import processor from "../../../processors-system/505-WikipediaProcessor";

describe("Wikipedia processor: Test URL", () => {
  //
  test("URL: Normal", async () => {
    const source = new Source();
    source.info.url = "https://en.wikipedia.org/wiki/Earth";
    const testResult = await processor.test(source);
    expect(testResult.name).toBeDefined();
    expect(testResult.icon).toBeDefined();
  });

  test("URL: Mobile", async () => {
    const source = new Source();
    source.info.url = "https://en.m.wikipedia.org/wiki/Earth";
    const testResult = await processor.test(source);
    expect(testResult.name).toBeDefined();
    expect(testResult.icon).toBeDefined();
  });

  test("URL: Root URL", async () => {
    const source = new Source();
    source.info.url = "https://en.wikipedia.org/";
    const testResult = await processor.test(source);
    expect(testResult).toBeNull();
  });

  test("URL: Invalid URL", async () => {
    const source = new Source();
    source.info.url = "https://hellowikipedia.org/";
    const testResult = await processor.test(source);
    expect(testResult).toBeNull();
  });
});

describe("Wikipedia processor: Get Items", () => {
  //
  test("Page: Earth", async () => {
    const source = new Source();
    source.info.url = "https://en.wikipedia.org/wiki/Earth";
    const sourceItems = await processor.fetchLatest(source, null);
    expect(sourceItems.length).toBeGreaterThan(0);
  });
});

describe("Wikipedia processor: rejected attacker-style URLs", () => {
  let axiosSpy: jest.SpyInstance;

  beforeEach(() => {
    jest
      .spyOn(dns.promises, "lookup")
      .mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as any);
    axiosSpy = jest.spyOn(axios, "get").mockResolvedValue({
      status: 200,
      headers: { "content-type": "application/json" },
      data: JSON.stringify({ title: "Earth" }),
    } as any);
  });

  afterEach(() => {
    axiosSpy.mockRestore();
    jest.restoreAllMocks();
  });

  test.each([
    "https://attacker.com/.wikipedia.org/wiki/Earth",
    "https://en.wikipedia.org.evil.com/wiki/Earth",
    "https://en.wikipedia.org/admin",
    "https://en.wikipedia.org/wiki/",
    "ftp://en.wikipedia.org/wiki/Earth",
    "https://user:pass@en.wikipedia.org/wiki/Earth",
  ])("returns null without fetching for %s", async (url) => {
    const source = new Source();
    source.info.url = url;

    await expect(processor.test(source)).resolves.toBeNull();
    expect(axiosSpy).not.toHaveBeenCalled();
  });

  test("fetches the REST endpoint only for the validated language", async () => {
    const source = new Source();
    source.info.url = "https://en.wikipedia.org/wiki/Earth";

    await expect(processor.test(source)).resolves.toEqual({
      name: "Earth",
      icon: "wikipedia",
    });
    expect(axiosSpy).toHaveBeenCalledTimes(1);
    expect(axiosSpy.mock.calls[0][0]).toBe(
      "https://en.wikipedia.org/w/rest.php/v1/page/Earth/bare"
    );
  });

  test("rejects fetchLatest for an attacker-style URL", async () => {
    const source = new Source();
    source.info.url = "https://attacker.com/.wikipedia.org/wiki/Earth";

    await expect(processor.fetchLatest(source, null)).rejects.toThrow(
      "Invalid Wikipedia URL"
    );
    expect(axiosSpy).not.toHaveBeenCalled();
  });
});

describe("Wikipedia processor: hidden revisions", () => {
  beforeEach(() => {
    jest
      .spyOn(dns.promises, "lookup")
      .mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as any);
    jest.spyOn(axios, "get").mockImplementation(async (url: string) => {
      if (String(url).includes("/history")) {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          data: JSON.stringify({
            revisions: [
              {
                id: 1,
                timestamp: "2026-01-01T00:00:00Z",
                comment: "initial",
                user: { name: "Alice" },
                delta: 1,
                size: 10,
              },
              {
                id: 2,
                timestamp: "2026-01-02T00:00:00Z",
                comment: null,
                user: null,
                delta: 2,
                size: 12,
              },
              {
                id: null,
                timestamp: "2026-01-03T00:00:00Z",
                comment: "deleted",
                user: null,
                delta: 0,
                size: 12,
              },
            ],
          }),
        } as any;
      }
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        data: JSON.stringify({ title: "Earth" }),
      } as any;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("returns revisions with suppressed comment/user and skips unidentified ones", async () => {
    const source = new Source();
    source.info.url = "https://en.wikipedia.org/wiki/Earth";

    const sourceItems = await processor.fetchLatest(source, null);

    expect(sourceItems).toHaveLength(2);
    expect(sourceItems.map((item: any) => item.info.itemId)).toEqual([1, 2]);
    expect(sourceItems[1].content).toContain("(hidden user)");
    expect(sourceItems[1].url).toBe(source.info.url);
  });
});

describe("Wikipedia processor: content escaping and page encoding", () => {
  const publicLookup = [{ address: "93.184.216.34", family: 4 }] as any;
  let axiosSpy: jest.SpyInstance;

  function jsonResponse(data: any) {
    return {
      status: 200,
      headers: { "content-type": "application/json" },
      data: JSON.stringify(data),
    } as any;
  }

  beforeEach(() => {
    jest
      .spyOn(dns.promises, "lookup")
      .mockResolvedValue(publicLookup);
    axiosSpy = jest.spyOn(axios, "get").mockImplementation(async (url: any) => {
      if (String(url).includes("/history")) {
        return jsonResponse({
          revisions: [
            {
              id: 10,
              timestamp: "2026-01-01T00:00:00Z",
              comment: `<a href="https://evil.example">click</a><script>alert(1)</script>`,
              user: { name: `<b onmouseover="alert(2)">Mallory</b>` },
              delta: 5,
              size: 10,
            },
          ],
        });
      }
      return jsonResponse({ title: "C++" });
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test("escapes comment and user name in item content", async () => {
    const source = new Source();
    source.info.url = "https://en.wikipedia.org/wiki/C%2B%2B%20%2FStandard";

    const sourceItems = await processor.fetchLatest(source, null);

    expect(sourceItems).toHaveLength(1);
    const content: string = sourceItems[0].content;
    expect(content).not.toContain("<script>");
    expect(content).not.toContain(`<a href="https://evil.example">`);
    expect(content).not.toContain(`<b onmouseover="alert(2)">`);
    expect(content).toContain(
      `&lt;a href=&quot;https://evil.example&quot;&gt;click&lt;/a&gt;&lt;script&gt;alert(1)&lt;/script&gt;`
    );
    expect(content).toContain(
      `&lt;b onmouseover=&quot;alert(2)&quot;&gt;Mallory&lt;/b&gt;`
    );
    expect(sourceItems[0].title).not.toContain("<script>");
  });

  test("encodes the page name in REST URLs and the diff link", async () => {
    const source = new Source();
    source.info.url = "https://en.wikipedia.org/wiki/C%2B%2B%20%2FStandard";

    await expect(processor.test(source)).resolves.toEqual({
      name: "C++",
      icon: "wikipedia",
    });
    expect(axiosSpy.mock.calls[0][0]).toBe(
      "https://en.wikipedia.org/w/rest.php/v1/page/C%2B%2B%20%2FStandard/bare"
    );

    axiosSpy.mockClear();
    axiosSpy.mockImplementation(async (url: any) => {
      if (String(url).includes("/history")) {
        return jsonResponse({
          revisions: [
            {
              id: 1,
              timestamp: "2026-01-01T00:00:00Z",
              comment: "one",
              user: { name: "Alice" },
              delta: 1,
              size: 1,
            },
            {
              id: 2,
              timestamp: "2026-01-02T00:00:00Z",
              comment: "two",
              user: { name: "Alice" },
              delta: 1,
              size: 2,
            },
          ],
        });
      }
      return jsonResponse({ title: "C++" });
    });

    const sourceItems = await processor.fetchLatest(source, null);

    expect(axiosSpy.mock.calls[0][0]).toBe(
      "https://en.wikipedia.org/w/rest.php/v1/page/C%2B%2B%20%2FStandard/history"
    );
    expect(sourceItems).toHaveLength(2);
    expect(sourceItems[1].content).toContain(
      "https://en.wikipedia.org/w/index.php?title=C%2B%2B%20%2FStandard&diff=2&oldid=1"
    );
  });

  test("hidden revisions between valid ones keep oldid of the last emitted revision", async () => {
    axiosSpy.mockImplementationOnce(async () =>
      jsonResponse({
        revisions: [
          {
            id: 10,
            timestamp: "2026-01-01T00:00:00Z",
            comment: "first",
            user: { name: "Alice" },
            delta: 1,
            size: 10,
          },
          {
            id: 11,
            timestamp: null,
            comment: "hidden revision without timestamp",
            user: null,
            delta: 0,
            size: 10,
          },
          {
            id: null,
            timestamp: "2026-01-03T00:00:00Z",
            comment: "suppressed id",
            user: null,
            delta: 0,
            size: 10,
          },
          {
            id: 12,
            timestamp: "2026-01-04T00:00:00Z",
            comment: null,
            user: null,
            delta: 2,
            size: 12,
          },
        ],
      })
    );
    const source = new Source();
    source.info.url = "https://en.wikipedia.org/wiki/Earth";

    const sourceItems = await processor.fetchLatest(source, null);

    expect(sourceItems.map((item: any) => item.info.itemId)).toEqual([10, 12]);
    expect(sourceItems[0].content).not.toContain("Difference:");
    expect(sourceItems[1].content).toContain("diff=12&oldid=10");
    expect(sourceItems[1].content).not.toContain("oldid=11");
    expect(sourceItems[1].content).toContain("(hidden user)");
  });
});
