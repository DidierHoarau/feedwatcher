// Escapes the LIKE wildcards (`%`, `_`) and the escape character itself so a
// user-supplied label is matched literally when used inside a LIKE pattern
// with `ESCAPE '\'`.
export function escapeSqlLike(value: string): string {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/%/g, "\\%")
    .replace(/_/g, "\\_");
}

export function labelLikePattern(label: string): string {
  return `${escapeSqlLike(label)}/%`;
}
