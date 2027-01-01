// eslint-disable-next-line @typescript-eslint/no-var-requires
const { loadFeed } = require("./lib/feed-cache");
const { feedToSourceItems } = require("./lib/feed-items");

const FETCH_OPTIONS = {
  timeoutMs: 10000,
  maxContentLength: 5 * 1024 * 1024,
};

// eslint-disable-next-line no-undef
module.exports = {
  //
  getInfo: () => {
    return {
      title: "RSS Feed",
      description:
        "Follows an RSS feed. <br/>Expected URLs: RSS or Atom feed URL",
      icon: "rss",
    };
  },

  test: async (source, context) => {
    try {
      const feed = await loadFeed(source.info.url, context, FETCH_OPTIONS);
      if (feed.title) {
        return { name: feed.title, icon: "rss" };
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
    const feed = await loadFeed(source.info.url, context, FETCH_OPTIONS);
    return feedToSourceItems(feed);
  },
};
