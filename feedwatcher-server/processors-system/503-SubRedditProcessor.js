// eslint-disable-next-line @typescript-eslint/no-var-requires
const { loadFeed } = require("./lib/feed-cache");
const { feedToSourceItems } = require("./lib/feed-items");

const FETCH_OPTIONS = {
  timeoutMs: 30000,
  maxContentLength: 5 * 1024 * 1024,
};

const ALLOWED_HOSTS = new Set(["reddit.com", "www.reddit.com", "old.reddit.com"]);

function parseSubRedditUrl(raw) {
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
  const match = /^\/r\/([A-Za-z0-9_]+)(?:\/.*)?$/.exec(url.pathname);
  if (!match) {
    return null;
  }
  return { subReddit: match[1] };
}

function feedUrlFor(subReddit) {
  return `https://www.reddit.com/r/${encodeURIComponent(subReddit)}.rss`;
}

// eslint-disable-next-line no-undef
module.exports = {
  //
  getInfo: () => {
    return {
      title: "Sub-Reddit",
      description: "Follows posts from a subreddit. <br/>" + "Expected URLs: https://reddit.com/r/[subreddit]",
      icon: "reddit",
    };
  },

  test: async (source, context) => {
    const parsed = parseSubRedditUrl(source.info.url);
    if (!parsed) {
      return null;
    }
    try {
      const feed = await loadFeed(
        feedUrlFor(parsed.subReddit),
        context,
        FETCH_OPTIONS,
      );
      if (feed.title) {
        return { name: feed.title, icon: "reddit" };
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
    const parsed = parseSubRedditUrl(source.info.url);
    if (!parsed) {
      throw new Error(`Invalid Sub-Reddit URL: ${source.info.url}`);
    }
    const feed = await loadFeed(
      feedUrlFor(parsed.subReddit),
      context,
      FETCH_OPTIONS,
    );
    return feedToSourceItems(feed);
  },
};
