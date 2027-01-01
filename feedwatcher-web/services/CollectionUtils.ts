export function matchesCriteria(item: any, criteria: Record<string, any>): boolean {
  if (!item || typeof item !== "object") return false;
  return Object.entries(criteria).every(([key, expected]) => {
    const actual = item[key];
    if (expected && typeof expected === "object" && !Array.isArray(expected)) {
      return matchesCriteria(actual, expected);
    }
    return actual === expected;
  });
}

export function findBy<T = any>(
  items: T[] | null | undefined,
  criteria: Record<string, any>,
): T | undefined {
  return Array.isArray(items)
    ? items.find((item) => matchesCriteria(item, criteria))
    : undefined;
}

export function findIndexBy<T = any>(
  items: T[] | null | undefined,
  criteria: Record<string, any>,
): number {
  if (!Array.isArray(items)) return -1;
  return items.findIndex((item) => matchesCriteria(item, criteria));
}

function compareValues(a: any, b: any): number {
  if (a === b) return 0;
  if (a === undefined || a === null) return -1;
  if (b === undefined || b === null) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

/** Stable multi-key ascending sort (lodash sortBy equivalent). */
export function sortByKeys<T = any>(items: T[], keys: string[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => {
      for (const key of keys) {
        const comparison = compareValues(left.item?.[key], right.item?.[key]);
        if (comparison !== 0) return comparison;
      }
      return left.index - right.index;
    })
    .map((entry) => entry.item);
}
