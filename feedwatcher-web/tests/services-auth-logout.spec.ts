import axios from "axios";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { AuthService } from "~~/services/AuthService";
import { AuthenticationStore } from "~~/stores/AuthenticationStore";
import { PodcastPlayerStore } from "~~/stores/PodcastPlayerStore";
import { SourceItemsStore } from "~~/stores/SourceItemsStore";
import { SourcesStore } from "~~/stores/SourcesStore";
import { UserProcessorInfoStore } from "~~/stores/UserProcessorInfoStore";

vi.mock("axios");

describe("AuthService.logout", () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    vi.mocked(axios.put).mockReset();
  });

  test("stops playback without saving and clears per-user state", async () => {
    localStorage.setItem("auth_token", "token");
    const authentication = AuthenticationStore();
    authentication.isAuthenticated = true;

    const player = PodcastPlayerStore();
    const audio = {
      pause: vi.fn(),
      src: "https://example.com/episode.mp3",
      currentTime: 42,
      duration: 100,
    };
    player.currentItem = { id: "item-1" } as any;
    player.isPlaying = true;
    player.currentTime = 42;
    player._audio = audio as any;

    const processor = UserProcessorInfoStore();
    processor.nextCheck = setTimeout(() => {}, 60_000) as any;
    const nextCheck = processor.nextCheck;
    processor.status = "running";

    const sources = SourcesStore();
    sources.sources = [{ sourceId: "source-1" }] as any[];
    sources.selectedSourceId = "source-1";

    const sourceItems = SourceItemsStore();
    sourceItems.sourceItems = [{ id: "item-1" }] as any[];

    await AuthService.logout();

    expect(audio.pause).toHaveBeenCalled();
    expect(axios.put).not.toHaveBeenCalled();
    expect(player.currentItem).toBeNull();
    expect(player.isPlaying).toBe(false);
    expect(player.currentTime).toBe(0);
    expect(processor.status).toBe("idle");
    expect(processor.nextCheck).toBeNull();
    expect(sources.sources).toEqual([]);
    expect(sources.selectedSourceId).toBe("");
    expect(sourceItems.sourceItems).toEqual([]);
    expect(authentication.isAuthenticated).toBe(false);
    expect(localStorage.getItem("auth_token")).toBeNull();
    clearTimeout(nextCheck);
  });
});
