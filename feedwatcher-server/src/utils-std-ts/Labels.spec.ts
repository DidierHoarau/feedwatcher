import {
  LABEL_MAX_CHARS,
  LABELS_MAX_COUNT,
  normalizeLabel,
  normalizeLabels,
} from "./Labels";

describe("Labels", () => {
  test("normalizes a single label", () => {
    expect(normalizeLabel("  news  ")).toBe("news");
    expect(normalizeLabel("")).toBeNull();
    expect(normalizeLabel("   ")).toBeNull();
    expect(normalizeLabel("x".repeat(LABEL_MAX_CHARS + 1))).toBeNull();
    expect(normalizeLabel(123 as any)).toBeNull();
  });

  test("normalizes a label list with trim, length, dedupe and count caps", () => {
    expect(normalizeLabels([" news ", "news", "", "   ", "tech", 42])).toEqual([
      "news",
      "tech",
    ]);
    expect(
      normalizeLabels(["x".repeat(LABEL_MAX_CHARS + 1), "ok"]),
    ).toEqual(["ok"]);
    const many = Array.from({ length: 60 }, (_, index) => `label-${index}`);
    expect(normalizeLabels(many)).toHaveLength(LABELS_MAX_COUNT);
    expect(normalizeLabels(null)).toEqual([]);
    expect(normalizeLabels("news")).toEqual([]);
  });
});
