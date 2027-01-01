import { normalizeLabels } from "../utils-std-ts/Labels";

export interface UserNotificationSettings {
  digest: boolean;
  newItems: "off" | "all" | "labels";
  newItemsLabels: string[];
}

export interface UserNewsletterSettings {
  ignoredFeedIds: string[];
}

export interface UserSettings {
  notifications: UserNotificationSettings;
  summaryPrompt: string;
  newsletter: UserNewsletterSettings;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  notifications: {
    digest: false,
    newItems: "off",
    newItemsLabels: [],
  },
  summaryPrompt: "",
  newsletter: {
    ignoredFeedIds: [],
  },
};

const SUMMARY_PROMPT_MAX_CHARS = 5000;
export {
  LABEL_MAX_CHARS,
  LABELS_MAX_COUNT,
} from "../utils-std-ts/Labels";
const IGNORED_FEED_IDS_MAX_COUNT = 200;
const FEED_ID_MAX_CHARS = 128;

function normalizeIgnoredFeedIds(input: any): string[] {
  const feedIds: string[] = [];
  if (!Array.isArray(input)) {
    return feedIds;
  }
  for (const feedId of input) {
    if (typeof feedId !== "string") {
      continue;
    }
    const trimmed = feedId.trim();
    if (
      trimmed.length === 0 ||
      trimmed.length > FEED_ID_MAX_CHARS ||
      feedIds.includes(trimmed)
    ) {
      continue;
    }
    feedIds.push(trimmed);
    if (feedIds.length >= IGNORED_FEED_IDS_MAX_COUNT) {
      break;
    }
  }
  return feedIds;
}

// Merges arbitrary input over the defaults; anything missing, malformed or
// out of bounds silently falls back to its default value.
export function UserSettingsFromJson(json: any): UserSettings {
  const settings: UserSettings = {
    notifications: { ...DEFAULT_USER_SETTINGS.notifications },
    summaryPrompt: DEFAULT_USER_SETTINGS.summaryPrompt,
    newsletter: { ignoredFeedIds: [] },
  };
  if (!json || typeof json !== "object") {
    return settings;
  }
  const notifications = json.notifications;
  if (notifications && typeof notifications === "object") {
    if (typeof notifications.digest === "boolean") {
      settings.notifications.digest = notifications.digest;
    }
    if (
      notifications.newItems === "off" ||
      notifications.newItems === "all" ||
      notifications.newItems === "labels"
    ) {
      settings.notifications.newItems = notifications.newItems;
    }
    if (Array.isArray(notifications.newItemsLabels)) {
      settings.notifications.newItemsLabels = normalizeLabels(
        notifications.newItemsLabels,
      );
    }
  }
  if (typeof json.summaryPrompt === "string") {
    settings.summaryPrompt = json.summaryPrompt.substring(
      0,
      SUMMARY_PROMPT_MAX_CHARS,
    );
  }
  if (json.newsletter && typeof json.newsletter === "object") {
    settings.newsletter.ignoredFeedIds = normalizeIgnoredFeedIds(
      json.newsletter.ignoredFeedIds,
    );
  }
  return settings;
}

export function UserSettingsToJson(settings: UserSettings): string {
  return JSON.stringify(settings);
}
