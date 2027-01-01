import {
  EventBus as CommonEventBus,
  EventTypes as CommonEventTypes,
} from "@devopsplaybook.io/common-web/composables/EventBus";

// One shared mitt instance for local and common-web events (alerts, auth
// updates, renewal failures).
export const EventBus = CommonEventBus;

export const EventTypes = {
  ...CommonEventTypes,
  ITEMS_UPDATED: "ITEMS_UPDATED",
  SOURCES_UPDATED: "SOURCES_UPDATED",
  AUTH_UPDATED: "AUTH_UPDATED",
  ALERT_MESSAGE: "ALERT_MESSAGE",
  OPEN_ITEM: "OPEN_ITEM",
  OPEN_ITEM_TAGS: "OPEN_ITEM_TAGS",
  SHORTCUTS_HELP: "SHORTCUTS_HELP",
  PLAY_PODCAST: "PLAY_PODCAST",
} as const;

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** Extract a displayable string from an axios error or any thrown value. */
export function extractErrorText(error: any): string {
  const data = error?.response?.data;
  return (
    nonEmptyString(data?.error) ||
    nonEmptyString(data?.message) ||
    nonEmptyString(error?.message) ||
    nonEmptyString(error) ||
    nonEmptyString(data) ||
    "Unexpected error"
  );
}

export function handleError(error: any): void {
  console.error(error);
  EventBus.emit(EventTypes.ALERT_MESSAGE, {
    type: "error",
    text: extractErrorText(error),
  });
}
