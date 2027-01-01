// Shared mapping of parsed feed items to source items for the feed-based
// bundled processors. Plain CommonJS so bundled processors can require it.
const { sanitizeFeedItemUrl } = require("./feed-item-url");

function feedToSourceItems(feed, fetchTime) {
  const now = fetchTime || new Date();
  const sourceItems = [];
  feed.items.forEach((item) => {
    // Fall back to the guid when the feed item has no link; without a usable
    // identity the item cannot be opened or deduplicated, so skip it. Only
    // absolute http(s) URLs are kept so a hostile feed cannot inject a
    // javascript:/data:/file: link that the web app would open.
    const url = sanitizeFeedItemUrl(item.url) || sanitizeFeedItemUrl(item.id);
    if (!url) {
      return;
    }
    const published = item.published ? new Date(item.published) : null;
    const hasValidDate = published && !isNaN(published.getTime());
    const sourceItem = {};
    sourceItem.url = url;
    sourceItem.title = item.title;
    sourceItem.content = item.content || item.description || "";
    // Date-less or invalid dates fall back to the fetch time instead of
    // epoch, so fresh items sort sensibly; url-based dedupe keeps
    // re-fetched items from accumulating.
    sourceItem.datePublished = hasValidDate ? published : now;
    sourceItem.thumbnail = item.image ? item.image.url : null;
    sourceItems.push(sourceItem);
  });
  return sourceItems;
}

module.exports = { feedToSourceItems };
