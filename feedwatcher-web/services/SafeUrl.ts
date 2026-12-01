// Feed item URLs are untrusted: they are stored from feeds and shown/opened
// by the app. Only absolute http(s) URLs may reach window.open or an iframe.
export function isSafeHttpUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
