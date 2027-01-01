import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import {
  BREAKPOINT_MOBILE_PX,
  BREAKPOINT_TABLET_MAX_PX,
  BREAKPOINT_TABLET_MIN_PX,
  Z_INDEX,
} from "~~/services/LayoutTokens";

const webRoot = resolve(process.cwd(), ".");
const read = (relative: string) => readFileSync(resolve(webRoot, relative), "utf8");

describe("CSS design tokens and layout", () => {
  const variablesCss = read("assets/css/variables.css");
  const sharedCss = read("assets/css/shared.css");

  test("variables.css defines spacing, breakpoint, z-index and iframe tokens", () => {
    for (const token of [
      "--space-2xs:",
      "--space-lg:",
      "--breakpoint-mobile:",
      "--breakpoint-tablet-min:",
      "--breakpoint-tablet-max:",
      "--z-index-popover:",
      "--z-index-modal:",
      "--iframe-bg:",
      "--iframe-text:",
      "--iframe-link:",
    ]) {
      expect(variablesCss).toContain(token);
    }
  });

  test("theme blocks are ordered light root, media dark, explicit dark, explicit light", () => {
    const root = variablesCss.indexOf(":root {");
    const media = variablesCss.indexOf("@media (prefers-color-scheme: dark)");
    const mediaSelector = variablesCss.indexOf(
      ':root:not([data-theme="light"])',
    );
    const dark = variablesCss.indexOf(':root[data-theme="dark"]');
    const light = variablesCss.indexOf(':root[data-theme="light"]');

    expect(root).toBeGreaterThanOrEqual(0);
    expect(media).toBeGreaterThan(root);
    expect(mediaSelector).toBeGreaterThan(media);
    expect(dark).toBeGreaterThan(mediaSelector);
    expect(light).toBeGreaterThan(dark);
  });

  test("LayoutTokens matches the documented CSS breakpoints and z-index tokens", () => {
    expect(variablesCss).toContain(
      `--breakpoint-mobile: ${BREAKPOINT_MOBILE_PX}px;`,
    );
    expect(variablesCss).toContain(
      `--breakpoint-tablet-min: ${BREAKPOINT_TABLET_MIN_PX}px;`,
    );
    expect(variablesCss).toContain(
      `--breakpoint-tablet-max: ${BREAKPOINT_TABLET_MAX_PX}px;`,
    );
    expect(variablesCss).toContain(`--z-index-popover: ${Z_INDEX.popover};`);
    expect(variablesCss).toContain(`--z-index-modal: ${Z_INDEX.modal};`);
  });

  test("shared.css has the extracted health, progress and non-duplicated theme rules", () => {
    expect(sharedCss).toContain(".source-health-failing");
    expect(sharedCss).toContain(".source-tree-health-failing");
    expect(sharedCss).toContain(".progress-bar {");
    expect(sharedCss).toContain(".progress-bar-fill {");
    expect(sharedCss).toContain(
      ':root[data-theme="dark"] #sources-list,\n:root[data-theme="light"] #sources-list {',
    );
    expect(
      sharedCss.match(/:root\[data-theme="dark"\] #sources-list/g),
    ).toHaveLength(1);
    expect(
      sharedCss.match(/:root\[data-theme="light"\] #sources-list/g),
    ).toHaveLength(1);
  });

  test("mobile tab bar uses CSS grid", () => {
    const navigation = read("components/Navigation.vue");
    const mobileBlock = navigation.slice(
      navigation.indexOf("@media (max-width: 700px)"),
    );
    expect(mobileBlock).toContain("display: grid;");
    expect(mobileBlock).toContain("grid-auto-flow: column;");
    expect(mobileBlock).toContain("grid-auto-columns: 1fr;");
  });

  test("empty public stylesheet and its link are removed", () => {
    expect(existsSync(resolve(webRoot, "public/styles.css"))).toBe(false);
    expect(read("nuxt.config.ts")).not.toContain("/styles.css");
  });

  test("modal/popover layers use z-index variables and lodash is gone", () => {
    expect(read("components/ConfirmPopover.vue")).toContain(
      "var(--z-index-popover)",
    );
    expect(read("components/AppModal.vue")).toContain("var(--z-index-modal)");
    expect(read("package.json")).not.toContain('"lodash"');
  });
});
