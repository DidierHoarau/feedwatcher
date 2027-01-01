// eslint-disable-next-line @typescript-eslint/no-var-requires
const { loadJson } = require("./lib/feed-cache");

const FETCH_OPTIONS = {
  timeoutMs: 30000,
  maxContentLength: 5 * 1024 * 1024,
};

const ALLOWED_HOSTS = new Set(["coingecko.com", "www.coingecko.com"]);
const THROTTLE_MS = 24 * 3600 * 1000;

function parseCoinGeckoUrl(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }
  if (url.username || url.password) {
    return null;
  }
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) {
    return null;
  }
  const match = /^\/en\/coins\/([^/?#]+)\/?$/.exec(url.pathname);
  if (!match) {
    return null;
  }
  let coin;
  try {
    coin = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  if (!coin) {
    return null;
  }
  return { coin };
}

// eslint-disable-next-line no-undef
module.exports = {
  //
  getInfo: () => {
    return {
      title: "CoinGecko",
      description:
        "Get a price of a crypto currency once per day. <br/>" +
        "Expected URLs: https://www.coingecko.com/en/coins/[coin]",
      icon: "coin",
    };
  },

  test: async (source, context) => {
    const parsed = parseCoinGeckoUrl(source.info.url);
    if (!parsed) {
      return null;
    }
    if (source.info.processorPath) {
      return { name: source.name || parsed.coin, icon: "coin" };
    }
    const info = await loadJson(
      `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(parsed.coin)}`,
      context,
      FETCH_OPTIONS,
    );
    if (info && info.name) {
      return { name: `${info.name} (${info.symbol})`, icon: "coin" };
    }
    return null;
  },

  fetchLatest: async (source, lastSourceItemSaved, context) => {
    const parsed = parseCoinGeckoUrl(source.info.url);
    if (!parsed) {
      throw new Error(`Invalid CoinGecko URL: ${source.info.url}`);
    }
    const { coin } = parsed;
    if (
      lastSourceItemSaved &&
      Date.now() - new Date(lastSourceItemSaved.datePublished).getTime() <
        THROTTLE_MS
    ) {
      return [];
    }
    const data = await loadJson(
      `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(coin)}&vs_currencies=usd`,
      context,
      FETCH_OPTIONS,
    );
    const info = data && data[coin];
    if (!info || typeof info.usd !== "number") {
      throw new Error(`CoinGecko did not return a USD price for ${coin}`);
    }
    const value = info.usd;
    const sourceItems = [];
    const sourceItem = {};
    const now = new Date();
    sourceItem.url = source.info.url;
    sourceItem.title = `Price: USD ${value}`;
    if (lastSourceItemSaved && value > lastSourceItemSaved.info.price) {
      sourceItem.title += " (up)";
    } else if (lastSourceItemSaved && value < lastSourceItemSaved.info.price) {
      sourceItem.title += " (down)";
    }
    sourceItem.content = "";
    sourceItem.datePublished = now;
    // One price per day reuses the source URL: dedupe on the price timestamp.
    sourceItem.info = { price: value, itemId: now.toISOString() };
    sourceItems.push(sourceItem);
    return sourceItems;
  },
};
