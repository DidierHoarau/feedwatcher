import { Span } from "@opentelemetry/sdk-trace";
import { v4 as uuidv4 } from "uuid";
import {
  DbUtilsExecSQL,
  DbUtilsGetDatabase,
  DbUtilsGetType,
  DbUtilsQuerySQL,
} from "@devopsplaybook.io/common-utils";
import { OTelTracer } from "../OTelContext";
import { SourceItemsDataGetForUser } from "./SourceItemsData";

const MAX_TAG_LENGTH = 200;

export async function ItemTagsDataListForUser(
  context: Span,
  userId: string,
): Promise<string[]> {
  const span = OTelTracer().startSpan("ItemTagsDataListForUser", context);
  try {
    const tagsRaw = await DbUtilsQuerySQL(
      span,
      "SELECT DISTINCT name FROM sources_items_tags WHERE userId = ? ORDER BY name",
      [userId],
    );
    return tagsRaw.map((tagRaw: any) => tagRaw.name);
  } finally {
    span.end();
  }
}

export async function ItemTagsDataGetForItem(
  context: Span,
  itemId: string,
  userId: string,
): Promise<string[]> {
  const span = OTelTracer().startSpan("ItemTagsDataGetForItem", context);
  try {
    const tagsRaw = await DbUtilsQuerySQL(
      span,
      "SELECT name FROM sources_items_tags WHERE itemId = ? AND userId = ? ORDER BY name",
      [itemId, userId],
    );
    return tagsRaw.map((tagRaw: any) => tagRaw.name);
  } finally {
    span.end();
  }
}

// Returns true when the item belongs to the user and the tag set was replaced,
// false when the user does not own the item (the route maps this to 404).
export async function ItemTagsDataSetForItem(
  context: Span,
  itemId: string,
  userId: string,
  tags: string[],
): Promise<boolean> {
  const span = OTelTracer().startSpan("ItemTagsDataSetForItem", context);
  try {
    const normalized = normalizeTags(tags);
    if (DbUtilsGetType() === "postgres") {
      // Unsupported backend (README: SQLite-only): best-effort sequential writes.
      const sourceItem = await SourceItemsDataGetForUser(span, itemId, userId);
      if (!sourceItem) {
        return false;
      }
      await DbUtilsExecSQL(
        span,
        "DELETE FROM sources_items_tags WHERE itemId = ? AND userId = ?",
        [itemId, userId],
      );
      for (const tag of normalized) {
        // eslint-disable-next-line no-await-in-loop
        await DbUtilsExecSQL(
          span,
          "INSERT INTO sources_items_tags (id, itemId, userId, name) VALUES (?, ?, ?, ?)",
          [uuidv4(), itemId, userId, tag],
        );
      }
      return true;
    }
    // One synchronous better-sqlite3 transaction: ownership check, delete and
    // inserts are all-or-nothing so concurrent updates cannot interleave and a
    // failure rolls the previous tags back.
    const db = DbUtilsGetDatabase();
    const ownershipStmt = db.prepare(
      "SELECT 1 FROM sources_items i " +
        "JOIN sources s ON s.id = i.sourceId " +
        "WHERE i.id = ? AND s.userId = ?",
    );
    const deleteStmt = db.prepare(
      "DELETE FROM sources_items_tags WHERE itemId = ? AND userId = ?",
    );
    const insertStmt = db.prepare(
      "INSERT INTO sources_items_tags (id, itemId, userId, name) VALUES (?, ?, ?, ?)",
    );
    const replaceTags = db.transaction((tagsToStore: string[]) => {
      if (!ownershipStmt.get(itemId, userId)) {
        return false;
      }
      deleteStmt.run(itemId, userId);
      for (const tag of tagsToStore) {
        insertStmt.run(uuidv4(), itemId, userId, tag);
      }
      return true;
    });
    return replaceTags(normalized) === true;
  } finally {
    span.end();
  }
}

export function normalizeTags(tags: string[]): string[] {
  const normalized: string[] = [];
  for (const tag of tags || []) {
    const value = String(tag || "")
      .trim()
      .slice(0, MAX_TAG_LENGTH);
    if (value.length === 0 || normalized.includes(value)) {
      continue;
    }
    normalized.push(value);
  }
  return normalized;
}
