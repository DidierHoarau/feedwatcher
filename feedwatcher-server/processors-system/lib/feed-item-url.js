// Feed item links come from untrusted feeds and are stored verbatim, then
// opened in the browser. Keep only absolute http(s) URLs; drop everything else
// (javascript:, data:, file:, mailto:, protocol-relative, relative, garbage)
// by returning "" so the caller can treat the item as having no webpage URL.
// The trimmed original is returned (not URL.href) so valid stored URLs and
// their dedupe keys stay unchanged.
function sanitizeFeedItemUrl(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return trimmed;
    }
  } catch {
    // relative or malformed
  }
  return "";
}

module.exports = { sanitizeFeedItemUrl };
