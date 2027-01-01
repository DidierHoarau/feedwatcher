// eslint-disable-next-line @typescript-eslint/no-var-requires
const { loadFeed } = require("./lib/feed-cache");
const { feedToSourceItems } = require("./lib/feed-items");

const FETCH_OPTIONS = {
  timeoutMs: 30000,
  maxContentLength: 5 * 1024 * 1024,
};

const ALLOWED_HOSTS = new Set(["dev.to", "www.dev.to"]);

function parseDevToTagUrl(raw) {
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
  const match = /^\/t\/([^/?#]+)\/?$/.exec(url.pathname);
  if (!match) {
    return null;
  }
  let tag;
  try {
    tag = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  if (!tag) {
    return null;
  }
  return { tag };
}

function feedUrlFor(tag) {
  return `https://dev.to/feed/tag/${encodeURIComponent(tag)}`;
}

// eslint-disable-next-line no-undef
module.exports = {
  //
  getInfo: () => {
    return {
      title: "Dev.to Tag",
      description: "Follows post from a dev.to Tags. <br/>" + "Expected URLs: https://dev.to/t/[tag]",
      icon: "code",
    };
  },

  test: async (source, context) => {
    const parsed = parseDevToTagUrl(source.info.url);
    if (!parsed) {
      return null;
    }
    try {
      const feed = await loadFeed(feedUrlFor(parsed.tag), context, FETCH_OPTIONS);
      if (feed.title) {
        return { name: feed.title, icon: "code" };
      }
      return null;
    } catch (err) {
      if (err && err.feedParseError) {
        return null;
      }
      throw err;
    }
  },

  fetchLatest: async (source, lastSourceItemSaved, context) => {
    const parsed = parseDevToTagUrl(source.info.url);
    if (!parsed) {
      throw new Error(`Invalid Dev.to tag URL: ${source.info.url}`);
    }
    const feed = await loadFeed(feedUrlFor(parsed.tag), context, FETCH_OPTIONS);
    return feedToSourceItems(feed);
  },
};
