import { Span } from "@opentelemetry/sdk-trace";
import { v4 as uuidv4 } from "uuid";
import {
  DbUtilsExecSQL,
  DbUtilsQuerySQL,
} from "@devopsplaybook.io/common-utils";
import { OTelTracer } from "../OTelContext";
import { SourceItemsDataGetForUser } from "./SourceItemsData";

export interface PodcastPlaybackPosition {
  positionSeconds: number;
  durationSeconds: number;
  dateUpdated: string;
}

export async function PodcastPlaybackDataGetForItem(
  context: Span,
  itemId: string,
  userId: string,
): Promise<PodcastPlaybackPosition | null> {
  const span = OTelTracer().startSpan("PodcastPlaybackDataGetForItem", context);
  try {
    const playbackRaw = await DbUtilsQuerySQL(
      span,
      "SELECT positionSeconds, durationSeconds, dateUpdated FROM podcast_playback WHERE itemId = ? AND userId = ?",
      [itemId, userId],
    );
    if (playbackRaw.length === 0) {
      return null;
    }
    return {
      positionSeconds: Number(playbackRaw[0].positionSeconds) || 0,
      durationSeconds: Number(playbackRaw[0].durationSeconds) || 0,
      dateUpdated: playbackRaw[0].dateUpdated,
    };
  } finally {
    span.end();
  }
}

// Returns true when the item belongs to the user and the position was saved,
// false when the user does not own the item (the route maps this to 404).
export async function PodcastPlaybackDataSetForItem(
  context: Span,
  itemId: string,
  userId: string,
  positionSeconds: number,
  durationSeconds: number,
): Promise<boolean> {
  const span = OTelTracer().startSpan("PodcastPlaybackDataSetForItem", context);
  try {
    // Ownership guard: positions are per-user, an item the user does not own is
    // never saved.
    const sourceItem = await SourceItemsDataGetForUser(span, itemId, userId);
    if (!sourceItem) {
      return false;
    }
    await DbUtilsExecSQL(
      span,
      "INSERT INTO podcast_playback " +
        "(id, itemId, userId, positionSeconds, durationSeconds, dateUpdated) " +
        "VALUES (?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(itemId, userId) DO UPDATE SET " +
        "positionSeconds = excluded.positionSeconds, " +
        "durationSeconds = excluded.durationSeconds, " +
        "dateUpdated = excluded.dateUpdated",
      [
        uuidv4(),
        itemId,
        userId,
        Math.round(positionSeconds),
        Math.round(durationSeconds),
        new Date().toISOString(),
      ],
    );
    return true;
  } finally {
    span.end();
  }
}
