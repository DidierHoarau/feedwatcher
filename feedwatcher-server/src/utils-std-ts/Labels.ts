export const LABELS_MAX_COUNT = 50;
export const LABEL_MAX_CHARS = 200;

export function normalizeLabel(label: any): string | null {
  if (typeof label !== "string") {
    return null;
  }
  const trimmed = label.trim();
  if (trimmed.length === 0 || trimmed.length > LABEL_MAX_CHARS) {
    return null;
  }
  return trimmed;
}

export function normalizeLabels(labels: any): string[] {
  if (!Array.isArray(labels)) {
    return [];
  }
  const normalized: string[] = [];
  for (const label of labels) {
    const normalizedLabel = normalizeLabel(label);
    if (normalizedLabel === null || normalized.includes(normalizedLabel)) {
      continue;
    }
    normalized.push(normalizedLabel);
    if (normalized.length >= LABELS_MAX_COUNT) {
      break;
    }
  }
  return normalized;
}
