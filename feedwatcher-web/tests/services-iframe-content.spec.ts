import { beforeEach, describe, expect, test } from "vitest";
import {
  buildIframeSrcdoc,
  getIframeThemeColors,
  IFRAME_THEME_TOKENS,
  sanitizeIframeContent,
} from "~~/services/IframeContent";

describe("IframeContent sanitization", () => {
  beforeEach(() => {
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("style");
    localStorage.clear();
  });

  test("strips scripts and event handlers from feed content", () => {
    const clean = sanitizeIframeContent(
      '<p onclick="alert(1)">Hello</p><script>window.alert(2)</script><img src="https://example.com/a.png" onerror="alert(3)">',
    );

    expect(clean).toContain("<p>Hello</p>");
    expect(clean).toContain("https://example.com/a.png");
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("onerror");
  });

  test("keeps safe http(s) iframe embeds with a locked sandbox", () => {
    const clean = sanitizeIframeContent(
      '<iframe src="https://www.youtube.com/embed/abc123" allowfullscreen></iframe>',
    );

    expect(clean).toContain("https://www.youtube.com/embed/abc123");
    expect(clean).toContain('sandbox="allow-scripts allow-presentation"');
  });

  test("drops unsafe iframe sources and srcdoc iframes", () => {
    const clean = sanitizeIframeContent(
      '<iframe src="javascript:alert(1)"></iframe><iframe srcdoc="<script>alert(1)</script>"></iframe><p>kept</p>',
    );

    expect(clean).not.toContain("<iframe");
    expect(clean).not.toContain("javascript:");
    expect(clean).toContain("<p>kept</p>");
  });

  test("builds one srcdoc with the height script only when requested", () => {
    const listSrcdoc = buildIframeSrcdoc("<p>Hello <b>world</b></p>", {
      includeHeightScript: true,
    });
    const dialogSrcdoc = buildIframeSrcdoc("<p>Hello <b>world</b></p>", {
      includeHeightScript: false,
    });

    expect(listSrcdoc).toContain("FW_IFRAME_HEIGHT");
    expect(listSrcdoc).toContain("<p>Hello <b>world</b></p>");
    expect(dialogSrcdoc).not.toContain("FW_IFRAME_HEIGHT");
    expect(dialogSrcdoc).toContain("<p>Hello <b>world</b></p>");
  });

  test("resolves iframe colors from theme tokens and explicit theme", () => {
    document.documentElement.setAttribute("data-theme", "dark");
    expect(getIframeThemeColors()).toEqual(IFRAME_THEME_TOKENS.dark);

    document.documentElement.setAttribute("data-theme", "light");
    expect(getIframeThemeColors()).toEqual(IFRAME_THEME_TOKENS.light);

    document.documentElement.setAttribute("data-theme", "light");
    document.documentElement.style.setProperty("--iframe-bg", "#123456");
    expect(getIframeThemeColors().bg).toBe("#123456");
  });
});
