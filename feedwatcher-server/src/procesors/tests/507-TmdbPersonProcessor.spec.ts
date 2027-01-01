import axios from "axios";
import * as dns from "dns";
import { Source } from "../../model/Source";
import processor from "../../../processors-system/507-TmdbPersonProcessor";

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

describe("TMDB person processor: per-item identity", () => {
  const previousApiKey = process.env.FEEDWATCHER_TMDB_API_KEY;

  beforeAll(() => {
    process.env.FEEDWATCHER_TMDB_API_KEY = "test-api-key";
  });

  afterAll(() => {
    ssrfHttp.closeAgents();
    if (previousApiKey === undefined) {
      delete process.env.FEEDWATCHER_TMDB_API_KEY;
    } else {
      process.env.FEEDWATCHER_TMDB_API_KEY = previousApiKey;
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(dns.promises.lookup).mockResolvedValue(publicLookup);
    jest.mocked(axios.get).mockResolvedValue(
      jsonResponse({
        cast: [
          {
            id: 11,
            title: "Cast Movie",
            original_title: "Cast Movie",
            release_date: "2020-01-01",
            character: "Hero",
            overview: "",
          },
        ],
        crew: [
          {
            id: 22,
            title: "Crew Movie",
            original_title: "Crew Movie",
            release_date: "2021-01-01",
            job: "Director",
            overview: "",
          },
        ],
      })
    );
  });

  test("gives cast and crew credits distinct itemIds", async () => {
    const source = new Source();
    source.info = { url: "https://www.themoviedb.org/person/123-john-doe" };

    const sourceItems = await processor.fetchLatest(source, null);

    expect(sourceItems).toHaveLength(2);
    expect(sourceItems.map((item: any) => item.info.itemId)).toEqual([
      "cast:11",
      "crew:22",
    ]);
    for (const item of sourceItems) {
      expect(item.url).toBe(source.info.url);
    }
    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(axios.get).toHaveBeenCalledWith(
      "https://api.themoviedb.org/3/person/123/movie_credits?api_key=test-api-key",
      expect.objectContaining({
        timeout: 30000,
        maxContentLength: 5 * 1024 * 1024,
        httpsAgent: expect.anything(),
      })
    );
  });

  test("test resolves the person name through the SSRF-safe helper", async () => {
    jest
      .mocked(axios.get)
      .mockResolvedValueOnce(jsonResponse({ name: "John Doe" }));
    const source = new Source();
    source.info = { url: "https://www.themoviedb.org/person/123-john-doe" };

    await expect(processor.test(source)).resolves.toEqual({
      name: "John Doe",
      icon: "film",
    });
    expect(axios.get).toHaveBeenCalledWith(
      "https://api.themoviedb.org/3/person/123?api_key=test-api-key",
      expect.anything()
    );
  });

  test("test returns null for a person without a name", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce(jsonResponse({}));
    const source = new Source();
    source.info = { url: "https://www.themoviedb.org/person/123-john-doe" };

    await expect(processor.test(source)).resolves.toBeNull();
  });

  test.each([
    "https://themoviedb.org.evil.com/person/1-x",
    "https://evil.example/?u=themoviedb.org/person/1",
    "https://www.themoviedb.org/person/not-a-number",
    "https://www.themoviedb.org/tv/1-show",
    "not a url",
  ])("rejects unsupported URL %s without any HTTP call", async (url) => {
    const source = new Source();
    source.info = { url };

    await expect(processor.test(source)).resolves.toBeNull();
    await expect(processor.fetchLatest(source, null)).rejects.toThrow(
      "Invalid TMDB URL"
    );
    expect(axios.get).not.toHaveBeenCalled();
  });

  test("propagates an HTTP error with its status", async () => {
    jest.mocked(axios.get).mockResolvedValue({
      status: 503,
      headers: {},
      data: "",
    } as any);
    const source = new Source();
    source.info = { url: "https://www.themoviedb.org/person/123-john-doe" };

    await expect(processor.test(source)).rejects.toMatchObject({
      name: "SsrfHttpError",
      statusCode: 502,
      response: { status: 503 },
    });
  });

  test("returns credits when the last saved item has no knownItems", async () => {
    const source = new Source();
    source.info = { url: "https://www.themoviedb.org/person/123-john-doe" };

    for (const lastSourceItemSaved of [
      { info: {} },
      { info: { knownItems: null } },
      { info: { knownItems: "legacy" } },
      { info: { price: 1 } },
    ]) {
      const sourceItems = await processor.fetchLatest(
        source,
        lastSourceItemSaved as any
      );
      expect(sourceItems).toHaveLength(2);
    }
  });

  test("filters out credits already recorded in knownItems", async () => {
    const source = new Source();
    source.info = { url: "https://www.themoviedb.org/person/123-john-doe" };

    const sourceItems = await processor.fetchLatest(source, {
      info: { knownItems: { cast: [11], crew: [] } },
    } as any);

    expect(sourceItems).toHaveLength(1);
    expect(sourceItems[0].info.itemId).toBe("crew:22");
  });

  test("handles credits responses without cast or crew arrays", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce(jsonResponse({ crew: null }));
    const source = new Source();
    source.info = { url: "https://www.themoviedb.org/person/123-john-doe" };

    await expect(processor.fetchLatest(source, null)).resolves.toEqual([]);
  });

  test("returns null in test and fetchLatest when the API key is missing", async () => {
    delete process.env.FEEDWATCHER_TMDB_API_KEY;
    try {
      const source = new Source();
      source.info = { url: "https://www.themoviedb.org/person/123-john-doe" };

      await expect(processor.test(source)).resolves.toBeNull();
      await expect(processor.fetchLatest(source, null)).resolves.toBeNull();
      expect(axios.get).not.toHaveBeenCalled();
    } finally {
      process.env.FEEDWATCHER_TMDB_API_KEY = "test-api-key";
    }
  });
});
