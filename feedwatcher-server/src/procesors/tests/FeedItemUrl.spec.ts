const { sanitizeFeedItemUrl } = require(
  "../../../processors-system/lib/feed-item-url"
);

describe("sanitizeFeedItemUrl", () => {
  test.each([
    ["javascript:alert(1)"],
    ["JavaScript:alert(1)"],
    ["data:text/html,<script>alert(1)</script>"],
    ["file:///etc/passwd"],
    ["mailto:a@b.com"],
    ["ftp://example.com/file"],
    ["//evil.com/path"],
    ["/relative/path"],
    ["../relative"],
    ["garbage"],
    [""],
    ["   "],
  ])("drops non-http(s) value %p", (value) => {
    expect(sanitizeFeedItemUrl(value)).toBe("");
  });

  test.each([[null], [undefined], [42], [{}], [[]]])(
    "drops non-string value %p",
    (value) => {
      expect(sanitizeFeedItemUrl(value)).toBe("");
    }
  );

  test.each([
    ["http://example.com/a", "http://example.com/a"],
    ["https://example.com/a", "https://example.com/a"],
    ["HTTPS://Example.com/a", "HTTPS://Example.com/a"],
    ["  https://example.com/a  ", "https://example.com/a"],
  ])("keeps absolute http(s) value %p", (value, expected) => {
    expect(sanitizeFeedItemUrl(value)).toBe(expected);
  });
});
