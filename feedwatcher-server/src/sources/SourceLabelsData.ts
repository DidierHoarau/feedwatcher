import { Span } from "@opentelemetry/sdk-trace";
import { Source } from "../model/Source";
import { v4 as uuidv4 } from "uuid";
import { SourcesDataGet, SourcesDataInvalidateUserCache } from "./SourcesData";
import {
  DbUtilsExecSQL,
  DbUtilsGetDatabase,
  DbUtilsGetType,
  DbUtilsQuerySQL,
} from "@devopsplaybook.io/common-utils";
import { OTelTracer } from "../OTelContext";
import { normalizeLabels } from "../utils-std-ts/Labels";

export async function SourceLabelsDataListForUser(
  context: Span,
  userId: string,
): Promise<Source[]> {
  const span = OTelTracer().startSpan("SourceLabelsDataListForUser", context);
  try {
    const sourceLabelsRaw = await DbUtilsQuerySQL(
      span,
      "SELECT sources_labels.name as labelName, " +
        "  sources.name as sourceName, " +
        "  sources.id as sourceId, " +
        "  sources.info as sourceInfo " +
        "FROM sources " +
        "  LEFT JOIN sources_labels ON sources_labels.sourceId = sources.id " +
        "WHERE sources.userId = ?",
      [userId],
    );
    const sourcesLabels = [];
    for (const sourceLabelRaw of sourceLabelsRaw) {
      sourceLabelRaw.sourceInfo = JSON.parse(sourceLabelRaw.sourceInfo) || {};
      sourcesLabels.push(sourceLabelRaw);
    }
    return sourcesLabels;
  } finally {
    span.end();
  }
}

// Trims, drops empty/whitespace-only and oversized labels, de-duplicates and
// caps the count, mirroring the UserNotificationSettings label rules so source
// labels and user-settings labels cannot drift.
export function normalizeSourceLabels(labels: string[]): string[] {
  return normalizeLabels(labels);
}

export async function SourceLabelsDataSetSourceLabels(
  context: Span,
  sourceId: string,
  labels: string[],
): Promise<void> {
  const span = OTelTracer().startSpan(
    "SourceLabelsDataSetSourceLabels",
    context,
  );
  try {
    const normalized = normalizeSourceLabels(labels);
    if (DbUtilsGetType() === "postgres") {
      // Unsupported backend (README: SQLite-only): best-effort sequential writes.
      await DbUtilsExecSQL(
        span,
        "DELETE FROM sources_labels WHERE sourceId = ?",
        [sourceId],
      );
      for (const label of normalized) {
        // eslint-disable-next-line no-await-in-loop
        await DbUtilsExecSQL(
          span,
          "INSERT INTO sources_labels (id,sourceId,name,info) VALUES (?,?,?,?)",
          [uuidv4(), sourceId, label, JSON.stringify({})],
        );
      }
    } else {
      // Replace all labels in one synchronous better-sqlite3 transaction so a
      // failure rolls the delete back (all-or-nothing) and concurrent updates
      // cannot interleave a mixed label set.
      const db = DbUtilsGetDatabase();
      const deleteStmt = db.prepare(
        "DELETE FROM sources_labels WHERE sourceId = ?",
      );
      const insertStmt = db.prepare(
        "INSERT INTO sources_labels (id,sourceId,name,info) VALUES (?,?,?,?)",
      );
      const replaceLabels = db.transaction((sourceLabels: string[]) => {
        deleteStmt.run(sourceId);
        for (const label of sourceLabels) {
          insertStmt.run(uuidv4(), sourceId, label, JSON.stringify({}));
        }
      });
      replaceLabels(normalized);
    }
    const source = await SourcesDataGet(span, sourceId);
    // The source may have been deleted concurrently: nothing to invalidate then.
    if (source) {
      SourcesDataInvalidateUserCache(span, source.userId);
    }
  } finally {
    span.end();
  }
}

export async function SourceLabelsDataGetSourceLabels(
  context: Span,
  sourceId: string,
): Promise<any[]> {
  const span = OTelTracer().startSpan(
    "SourceLabelsDataGetSourceLabels",
    context,
  );
  try {
    const labelsRaw = await DbUtilsQuerySQL(
      span,
      "SELECT * FROM sources_labels WHERE sourceId = ?",
      [sourceId],
    );
    const labels = [];
    for (const labelRaw of labelsRaw) {
      labelRaw.info = JSON.parse(labelRaw.info) || {};
      labels.push(labelRaw);
    }
    return labels;
  } finally {
    span.end();
  }
}
