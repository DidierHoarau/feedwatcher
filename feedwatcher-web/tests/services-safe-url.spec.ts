import { describe, expect, test } from "vitest";
import { isSafeHttpUrl } from "~~/services/SafeUrl";

describe("isSafeHttpUrl", () => {
  test.each([
    "http://example.com/a",
    "https://example.com/a",
    "HTTPS://Example.com/a",
    "  https://example.com/a  ",
  ])("accepts %p", (value) => {
    expect(isSafeHttpUrl(value)).toBe(true);
  });

  test.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "mailto:a@b.com",
    "ftp://example.com/file",
    "//evil.com/path",
    "/relative/path",
    "../relative",
    "garbage",
    "",
    "   ",
  ])("rejects %p", (value) => {
    expect(isSafeHttpUrl(value)).toBe(false);
  });

  test.each([[null], [undefined], [42], [{}], [[]]])(
    "rejects non-string %p",
    (value) => {
      expect(isSafeHttpUrl(value)).toBe(false);
    }
  );
});
