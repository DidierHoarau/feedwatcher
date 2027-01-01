import axios from "axios";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  fetchServerStatus,
  resetServerStatus,
  useServerStatus,
} from "~~/composables/useServerStatus";

vi.mock("axios");

describe("useServerStatus", () => {
  beforeEach(() => {
    resetServerStatus();
    vi.mocked(axios.get).mockReset();
  });

  test("caches the status across callers and supports an explicit refresh", async () => {
    vi.mocked(axios.get).mockResolvedValue({
      data: { newsletterEnabled: true },
    } as any);
    const { fetchServerStatus: fromComposable } = useServerStatus();

    await fetchServerStatus();
    await fromComposable();

    expect(vi.mocked(axios.get)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(axios.get)).toHaveBeenCalledWith("/api/status");

    vi.mocked(axios.get).mockResolvedValueOnce({
      data: { newsletterEnabled: false },
    } as any);
    await expect(fetchServerStatus(true)).resolves.toEqual({
      newsletterEnabled: false,
    });
    expect(vi.mocked(axios.get)).toHaveBeenCalledTimes(2);
  });

  test("does not cache a failed status request", async () => {
    vi.mocked(axios.get).mockRejectedValueOnce(new Error("offline"));
    await expect(fetchServerStatus()).rejects.toThrow("offline");

    vi.mocked(axios.get).mockResolvedValueOnce({
      data: { started: true },
    } as any);
    await expect(fetchServerStatus()).resolves.toEqual({ started: true });
    expect(vi.mocked(axios.get)).toHaveBeenCalledTimes(2);
  });
});
