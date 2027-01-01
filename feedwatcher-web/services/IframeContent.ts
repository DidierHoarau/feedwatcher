import DOMPurify from "dompurify";
import { isSafeHttpUrl } from "~~/services/SafeUrl";

export interface IframeThemeColors {
  bg: string;
  fg: string;
  link: string;
}

export const IFRAME_THEME_TOKENS: Record<"light" | "dark", IframeThemeColors> = {
  light: { bg: "#ffffff", fg: "#1a1a1a", link: "#1a56db" },
  dark: { bg: "#11191f", fg: "#c2cfd6", link: "#6ea8fe" },
};

export interface IframeSrcdocOptions {
  includeHeightScript?: boolean;
  bodyPadding?: string;
  fontSize?: string;
  extraCss?: string;
}

// Built via concatenation: SFC tooling ends the <script> block at the first
// literal closing tag, even inside a string.
const IFRAME_CLOSING_TAGS = "</" + "script></body></html>";

function readCssVariable(name: string): string {
  if (typeof document === "undefined" || typeof getComputedStyle === "undefined") {
    return "";
  }
  return getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
}

function currentThemeIsDark(): boolean {
  if (typeof document !== "undefined") {
    const explicit = document.documentElement.getAttribute("data-theme");
    if (explicit === "dark") return true;
    if (explicit === "light") return false;
  }
  if (typeof localStorage !== "undefined") {
    const stored = localStorage.getItem("UI_THEME");
    if (stored === "dark") return true;
    if (stored === "light") return false;
  }
  return (
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(prefers-color-scheme: dark)").matches
  );
}

/** The sandboxed frame does not inherit parent CSS variables: resolve them. */
export function getIframeThemeColors(): IframeThemeColors {
  const fallback = IFRAME_THEME_TOKENS[currentThemeIsDark() ? "dark" : "light"];
  return {
    bg: readCssVariable("--iframe-bg") || fallback.bg,
    fg: readCssVariable("--iframe-text") || fallback.fg,
    link: readCssVariable("--iframe-link") || fallback.link,
  };
}

export function sanitizeIframeContent(content: unknown): string {
  if (typeof content !== "string" || content === "") return "";
  const clean = DOMPurify.sanitize(content, {
    ADD_TAGS: ["iframe"],
    ADD_ATTR: [
      "allow",
      "allowfullscreen",
      "frameborder",
      "loading",
      "referrerpolicy",
      "scrolling",
    ],
    FORBID_TAGS: ["script", "object", "embed"],
    FORBID_ATTR: ["srcdoc"],
  });
  if (typeof DOMParser === "undefined") return clean;
  // Keep only http(s) iframes (video embeds) and lock their capabilities.
  const doc = new DOMParser().parseFromString(
    `<!DOCTYPE html><html><body>${clean}</body></html>`,
    "text/html",
  );
  doc.querySelectorAll("iframe").forEach((iframe) => {
    const src = iframe.getAttribute("src") || "";
    if (!isSafeHttpUrl(src)) {
      iframe.remove();
      return;
    }
    iframe.setAttribute("sandbox", "allow-scripts allow-presentation");
  });
  return doc.body.innerHTML;
}

export function buildIframeSrcdoc(
  content: unknown,
  options: IframeSrcdocOptions = {},
): string {
  const { bg, fg, link } = getIframeThemeColors();
  const sanitized = sanitizeIframeContent(content);
  const padding = options.bodyPadding ?? "0.5em";
  const fontSize = options.fontSize ?? "14px";
  const extraCss = options.extraCss ?? "";
  let heightScript = "";
  if (options.includeHeightScript) {
    heightScript = `<script>
        (function () {
          function report() {
            window.parent.postMessage(
              { type: "FW_IFRAME_HEIGHT", height: document.body.scrollHeight },
              "*"
            );
          }
          window.addEventListener("load", report);
          try {
            new ResizeObserver(report).observe(document.body);
          } catch (err) {
            setInterval(report, 1000);
          }
        })();
      `;
  }
  return `<!DOCTYPE html><html><head><style>
        body { margin: 0; padding: ${padding}; font-family: sans-serif; font-size: ${fontSize}; word-break: break-word; overflow-wrap: break-word; background-color: ${bg}; color: ${fg}; }
        img { max-width: 100%; height: auto; }
        a { color: ${link}; }
        ${extraCss}
      </style></head><body>${sanitized}${heightScript}${IFRAME_CLOSING_TAGS}`;
}
