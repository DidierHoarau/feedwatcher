import axios from "axios";
import * as dns from "dns";
import { Source } from "../../model/Source";
import processor from "../../../processors-system/602-CoinGeckoProcessor";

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

describe("CoinGecko processor: per-item identity", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(dns.promises.lookup).mockResolvedValue(publicLookup);
    jest.mocked(axios.get).mockResolvedValue(jsonResponse({ bitcoin: { usd: 100 } }));
  });

  afterAll(() => {
    ssrfHttp.closeAgents();
  });

  test("dates the daily price and dedupes it on its timestamp", async () => {
    const source = new Source();
    source.info = { url: "https://www.coingecko.com/en/coins/bitcoin" };

    const sourceItems = await processor.fetchLatest(source, null);

    expect(sourceItems).toHaveLength(1);
    expect(sourceItems[0].info).toEqual({
      price: 100,
      itemId: sourceItems[0].datePublished.toISOString(),
    });
    expect(sourceItems[0].url).toBe(source.info.url);
    expect(axios.get).toHaveBeenCalledWith(
      "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd",
      expect.objectContaining({
        timeout: 30000,
        maxContentLength: 5 * 1024 * 1024,
        httpsAgent: expect.anything(),
      })
    );
  });

  test("returns no item when the last price is less than a day old", async () => {
    const source = new Source();
    source.info = { url: "https://www.coingecko.com/en/coins/bitcoin" };
    const lastSourceItemSaved = {
      datePublished: new Date(),
      info: { price: 99 },
    };

    const sourceItems = await processor.fetchLatest(
      source,
      lastSourceItemSaved as any
    );

    expect(sourceItems).toEqual([]);
    expect(axios.get).not.toHaveBeenCalled();
  });

  test("fetches again once the last price is a day old", async () => {
    const source = new Source();
    source.info = { url: "https://www.coingecko.com/en/coins/bitcoin" };
    const lastSourceItemSaved = {
      datePublished: new Date(Date.now() - 25 * 3600 * 1000),
      info: { price: 99 },
    };

    const sourceItems = await processor.fetchLatest(
      source,
      lastSourceItemSaved as any
    );

    expect(sourceItems).toHaveLength(1);
    expect(sourceItems[0].title).toBe("Price: USD 100 (up)");
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  test("test does not call the API for an already-detected source", async () => {
    const source = new Source();
    source.name = "My Bitcoin";
    source.info = {
      url: "https://www.coingecko.com/en/coins/bitcoin",
      processorPath: "/app/processors-system/602-CoinGeckoProcessor.js",
    };

    await expect(processor.test(source)).resolves.toEqual({
      name: "My Bitcoin",
      icon: "coin",
    });
    expect(axios.get).not.toHaveBeenCalled();
  });

  test("test falls back to the coin name when the source has no name", async () => {
    const source = new Source();
    source.info = {
      url: "https://www.coingecko.com/en/coins/bitcoin",
      processorPath: "/app/processors-system/602-CoinGeckoProcessor.js",
    };

    await expect(processor.test(source)).resolves.toEqual({
      name: "bitcoin",
      icon: "coin",
    });
    expect(axios.get).not.toHaveBeenCalled();
  });

  test("test calls /coins/<coin> for a new source", async () => {
    jest
      .mocked(axios.get)
      .mockResolvedValueOnce(jsonResponse({ name: "Bitcoin", symbol: "btc" }));
    const source = new Source();
    source.info = { url: "https://www.coingecko.com/en/coins/bitcoin" };

    await expect(processor.test(source)).resolves.toEqual({
      name: "Bitcoin (btc)",
      icon: "coin",
    });
    expect(axios.get).toHaveBeenCalledWith(
      "https://api.coingecko.com/api/v3/coins/bitcoin",
      expect.anything()
    );
  });

  test("decodes and re-encodes the coin segment once", async () => {
    jest
      .mocked(axios.get)
      .mockResolvedValueOnce(jsonResponse({ "one/two": { usd: 1 } }));
    const source = new Source();
    source.info = {
      url: "https://www.coingecko.com/en/coins/one%2Ftwo",
    };

    const sourceItems = await processor.fetchLatest(source, null);

    expect(sourceItems).toHaveLength(1);
    expect(axios.get).toHaveBeenCalledWith(
      "https://api.coingecko.com/api/v3/simple/price?ids=one%2Ftwo&vs_currencies=usd",
      expect.anything()
    );
  });

  test.each([
    "https://coingecko.com.evil.com/en/coins/bitcoin",
    "https://evil.example/?u=coingecko.com/en/coins/bitcoin",
    "https://evil.example/en/coins/bitcoin",
    "https://www.coingecko.com/en/coins/",
    "https://www.coingecko.com/en/coins/bitcoin/extra",
    "https://www.coingecko.com/en/coins/%E0%A4%A",
    "not a url",
  ])("rejects unsupported URL %s without any HTTP call", async (url) => {
    const source = new Source();
    source.info = { url };

    await expect(processor.test(source)).resolves.toBeNull();
    await expect(processor.fetchLatest(source, null)).rejects.toThrow(
      "Invalid CoinGecko URL"
    );
    expect(axios.get).not.toHaveBeenCalled();
  });

  test("throws a clear error when the price response has no USD value", async () => {
    jest.mocked(axios.get).mockResolvedValueOnce(jsonResponse({ bitcoin: {} }));
    const source = new Source();
    source.info = { url: "https://www.coingecko.com/en/coins/bitcoin" };

    await expect(processor.fetchLatest(source, null)).rejects.toThrow(
      "CoinGecko did not return a USD price for bitcoin"
    );
  });

  test("propagates an HTTP error from the API", async () => {
    jest.mocked(axios.get).mockResolvedValue({
      status: 503,
      headers: {},
      data: "",
    } as any);
    const source = new Source();
    source.info = { url: "https://www.coingecko.com/en/coins/bitcoin" };

    await expect(processor.test(source)).rejects.toMatchObject({
      name: "SsrfHttpError",
      statusCode: 502,
      response: { status: 503 },
    });
  });
});
