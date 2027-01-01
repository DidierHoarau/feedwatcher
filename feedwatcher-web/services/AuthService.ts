import { AuthService as CommonAuthService } from "@devopsplaybook.io/common-web/services/AuthService";
import { jwtDecode } from "jwt-decode";
import { AuthenticationStore } from "~~/stores/AuthenticationStore";
import { PodcastPlayerStore } from "~~/stores/PodcastPlayerStore";
import { SourceItemsStore } from "~~/stores/SourceItemsStore";
import { SourcesStore } from "~~/stores/SourcesStore";
import { UserProcessorInfoStore } from "~~/stores/UserProcessorInfoStore";

const AUTH_TOKEN_KEY = "auth_token";

export class AuthService {
  public static async isAuthenticated(): Promise<boolean> {
    return Boolean(await AuthService.getToken());
  }

  public static async saveToken(token: string): Promise<void> {
    const previousToken = localStorage.getItem(AUTH_TOKEN_KEY);
    await CommonAuthService.saveToken(token);
    if (previousToken !== token) {
      await AuthService.clearApiCache();
    }
  }

  public static async removeToken(token?: string): Promise<void> {
    await CommonAuthService.removeToken(token);
    await AuthService.clearApiCache();
  }

  // Purge cached API responses so that after a logout/login change the next
  // user on a shared browser never sees the previous user's data.
  public static async clearApiCache(): Promise<void> {
    if (
      typeof navigator !== "undefined" &&
      navigator.serviceWorker?.controller
    ) {
      navigator.serviceWorker.controller.postMessage({
        type: "FW_CLEAR_API_CACHE",
      });
    }
    if (typeof caches !== "undefined") {
      try {
        const cacheNames = await caches.keys();
        await Promise.all(
          cacheNames
            .filter(
              (name) => name.startsWith("fw-") && name.includes("dynamic"),
            )
            .map((name) => caches.delete(name)),
        );
      } catch {
        // CacheStorage unavailable: nothing to clear.
      }
    }
  }

  public static async getToken() {
    const token = await CommonAuthService.getToken();
    if (!token) {
      return null;
    }
    try {
      const decoded: any = jwtDecode(token);
      if (typeof decoded?.exp !== "number") {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        return null;
      }
      return token;
    } catch {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      return null;
    }
  }

  public static async getAuthHeader(): Promise<any> {
    try {
      const token = await AuthService.getToken();
      if (token) {
        return {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        };
      }
      return {};
    } catch {
      return {};
    }
  }

  public static startSessionRenewal(options?: { intervalMs?: number }): () => void {
    return CommonAuthService.startSessionRenewal(options);
  }

  /** Stop playback, drop every per-user store, and clear the session. */
  public static async logout(): Promise<void> {
    try {
      PodcastPlayerStore().stop(false);
    } catch {
      // No active Pinia (tests/bootstrap): nothing to stop.
    }
    try {
      const processorStore = UserProcessorInfoStore();
      if (processorStore.nextCheck) {
        clearTimeout(processorStore.nextCheck);
        processorStore.nextCheck = null;
      }
      processorStore.$reset();
      SourcesStore().$reset();
      SourceItemsStore().$reset();
      AuthenticationStore().isAuthenticated = false;
    } catch {
      // Stores unavailable: token removal is still performed below.
    }
    await AuthService.removeToken();
  }
}
