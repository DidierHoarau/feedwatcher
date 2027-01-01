import axios from "axios";
import Config from "~~/services/Config";

export interface ServerStatus {
  started?: boolean;
  podcastSearchEnabled?: boolean;
  notificationsEnabled?: boolean;
  vapidPublicKey?: string;
  newsletterEnabled?: boolean;
}

let cachedStatus: ServerStatus | null = null;
let inFlight: Promise<ServerStatus> | null = null;

/** Fetch `/api/status` once and share the cached result across callers. */
export async function fetchServerStatus(force = false): Promise<ServerStatus> {
  if (cachedStatus && !force) {
    return cachedStatus;
  }
  if (inFlight) {
    return inFlight;
  }
  inFlight = axios
    .get(`${(await Config.get()).SERVER_URL}/status`)
    .then((res) => {
      const status: ServerStatus =
        res.data && typeof res.data === "object" ? res.data : {};
      cachedStatus = status;
      return status;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export function useServerStatus() {
  return { fetchServerStatus };
}

/** Test helper: drop the cached status between specs. */
export function resetServerStatus(): void {
  cachedStatus = null;
  inFlight = null;
}
