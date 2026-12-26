import { Span } from "@opentelemetry/sdk-trace";
import { DbUtilsExecSQL, DbUtilsQuerySQL } from "@devopsplaybook.io/common-utils";

export interface SourceFetchState {
  url: string;
  etag: string | null;
  lastModified: string | null;
}

export async function SourcesFetchStateDataGet(
  context: Span,
  sourceId: string,
): Promise<SourceFetchState | null> {
  const rowsRaw = await DbUtilsQuerySQL(
    context,
    "SELECT url, etag, lastModified FROM sources_fetch_state WHERE sourceId = ?",
    [sourceId],
  );
  let state: SourceFetchState | null = null;
  if (rowsRaw.length > 0) {
    state = {
      url: rowsRaw[0].url,
      etag: rowsRaw[0].etag ?? null,
      lastModified: rowsRaw[0].lastModified ?? null,
    };
  }
  return state;
}

export async function SourcesFetchStateDataSave(
  context: Span,
  sourceId: string,
  state: SourceFetchState,
): Promise<void> {
  await DbUtilsExecSQL(
    context,
    "INSERT INTO sources_fetch_state (sourceId, url, etag, lastModified, dateUpdated) " +
      "VALUES (?, ?, ?, ?, ?) " +
      "ON CONFLICT(sourceId) DO UPDATE SET " +
      "  url = excluded.url, " +
      "  etag = excluded.etag, " +
      "  lastModified = excluded.lastModified, " +
      "  dateUpdated = excluded.dateUpdated",
    [sourceId, state.url, state.etag, state.lastModified, new Date().toISOString()],
  );
}

export async function SourcesFetchStateDataDelete(
  context: Span,
  sourceId: string,
): Promise<void> {
  await DbUtilsExecSQL(
    context,
    "DELETE FROM sources_fetch_state WHERE sourceId = ?",
    [sourceId],
  );
}
