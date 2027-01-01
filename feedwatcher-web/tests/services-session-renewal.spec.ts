import axios from "axios";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AuthService } from "~~/services/AuthService";

vi.mock("axios");

const AUTH_TOKEN_KEY = "auth_token";
const DAY_SECONDS = 24 * 60 * 60;

function makeToken(payload: any): string {
  const encode = (value: any) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(payload)}.signature`;
}

describe("AuthService.startSessionRenewal", () => {
  let stop: (() => void) | null = null;

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    stop?.();
    stop = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("is idempotent and removes its listeners on stop", () => {
    const addWindow = vi.spyOn(window, "addEventListener");
    const removeWindow = vi.spyOn(window, "removeEventListener");
    const addDocument = vi.spyOn(document, "addEventListener");
    const removeDocument = vi.spyOn(document, "removeEventListener");

    stop = AuthService.startSessionRenewal({ intervalMs: 1000 });
    const second = AuthService.startSessionRenewal({ intervalMs: 1000 });

    expect(second).toBe(stop);
    expect(
      addWindow.mock.calls.filter(([type]) => type === "focus"),
    ).toHaveLength(1);
    expect(
      addDocument.mock.calls.filter(([type]) => type === "visibilitychange"),
    ).toHaveLength(1);

    second();
    second();

    expect(
      removeWindow.mock.calls.filter(([type]) => type === "focus"),
    ).toHaveLength(1);
    expect(
      removeDocument.mock.calls.filter(
        ([type]) => type === "visibilitychange",
      ),
    ).toHaveLength(1);
  });

  test("renews near-expiry tokens through POST /users/session/refresh", async () => {
    vi.useRealTimers();
    const now = Math.floor(Date.now() / 1000);
    // 20% of a 3000s lifetime remains: renewal is due.
    const token = makeToken({ iat: now - 2400, exp: now + 600 });
    const renewed = makeToken({ iat: now, exp: now + 30 * DAY_SECONDS });
    localStorage.setItem(AUTH_TOKEN_KEY, token);
    const post = vi
      .spyOn(axios, "post")
      .mockResolvedValueOnce({ data: { token: renewed } });

    await expect(AuthService.getToken()).resolves.toBe(token);
    await vi.waitFor(() =>
      expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(renewed),
    );

    expect(post).toHaveBeenCalledWith(
      "/api/users/session/refresh",
      {},
      expect.objectContaining({
        headers: { Authorization: `Bearer ${token}` },
        timeout: 3000,
      }),
    );
    await expect(AuthService.getToken()).resolves.toBe(renewed);
  });
});
