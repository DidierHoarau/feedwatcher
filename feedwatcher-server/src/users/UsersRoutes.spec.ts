import Fastify, { FastifyInstance, FastifyServerOptions } from "fastify";
import { UsersRoutes } from "./UsersRoutes";
import { AuthGetSessionStartedAt, AuthGenerateJWT, AuthGetUserSession } from "./Auth";
import { loginRateLimiter } from "./LoginRateLimiter";
import { ProxyTrustParse } from "../ProxyTrust";
import {
  UserPasswordCheckPassword,
  UserPasswordSetPassword,
} from "./UserPassword";
import {
  UsersDataAdd,
  UsersDataGet,
  UsersDataGetByName,
  UsersDataList,
  UsersDataUpdate,
  UsersDataUpdateSettings,
} from "./UsersData";

jest.mock("../OTelContext", () => ({
  OTelRequestSpan: jest.fn(() => ({})),
}));

jest.mock("./Auth", () => ({
  AuthGetUserSession: jest.fn(),
  AuthGetSessionStartedAt: jest.fn(() => undefined),
  AuthGenerateJWT: jest.fn(async () => "jwt-token"),
}));

jest.mock("./UserPassword", () => ({
  UserPasswordCheckPassword: jest.fn(),
  UserPasswordSetPassword: jest.fn(async () => undefined),
}));

jest.mock("./UsersData", () => ({
  UsersDataAdd: jest.fn(async () => undefined),
  UsersDataGet: jest.fn(),
  UsersDataGetByName: jest.fn(),
  UsersDataList: jest.fn(async () => []),
  UsersDataUpdate: jest.fn(async () => undefined),
  UsersDataUpdateSettings: jest.fn(async () => undefined),
}));

jest.mock("@devopsplaybook.io/common-utils", () => ({
  DbUtilsWithLock: jest.fn((_lock: string, callback: () => any) => callback()),
}));

async function startApp(
  options: FastifyServerOptions = {},
): Promise<FastifyInstance> {
  const app = Fastify(options);
  await new UsersRoutes().getRoutes(app);
  await app.ready();
  return app;
}

describe("UsersRoutes", () => {
  let fastify: FastifyInstance;

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: false,
    });
    jest.mocked(UsersDataList).mockResolvedValue([]);
    jest.mocked(UsersDataGetByName).mockResolvedValue(null);
    jest.mocked(UsersDataGet).mockResolvedValue(null);
    jest.mocked(UserPasswordCheckPassword).mockResolvedValue(false);
    fastify = await startApp();
  });

  afterEach(async () => {
    await fastify.close();
  });

  test("returns 401 when refreshing a token of a deleted user (M1)", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "deleted-user",
    });
    jest.mocked(UsersDataGet).mockResolvedValue(null);

    const response = await fastify.inject({
      method: "POST",
      url: "/session",
      payload: {},
    });
    expect(response.statusCode).toBe(401);
  });

  test("returns a fresh token for an existing user (M1)", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest.mocked(UsersDataGet).mockResolvedValue({
      id: "user-1",
      name: "alice",
    } as any);

    const response = await fastify.inject({
      method: "POST",
      url: "/session",
      payload: {},
    });
    expect(response.statusCode).toBe(201);
    expect(JSON.parse(response.body).token).toBe("jwt-token");
  });

  test("refreshes an authenticated session through /session/refresh", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest.mocked(UsersDataGet).mockResolvedValue({
      id: "user-1",
      name: "alice",
    } as any);
    jest.mocked(AuthGetSessionStartedAt).mockReturnValue(1700000000);

    const response = await fastify.inject({
      method: "POST",
      url: "/session/refresh",
      payload: {},
    });
    expect(response.statusCode).toBe(201);
    expect(JSON.parse(response.body).token).toBe("jwt-token");
    expect(AuthGenerateJWT).toHaveBeenCalledWith(
      expect.objectContaining({ id: "user-1" }),
      1700000000,
    );
  });

  test("rejects /session/refresh without an authenticated session", async () => {
    const response = await fastify.inject({
      method: "POST",
      url: "/session/refresh",
      payload: {},
    });
    expect(response.statusCode).toBe(403);
    expect(AuthGenerateJWT).not.toHaveBeenCalled();
  });

  test("returns 401 when refreshing a deleted user's session (M1)", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "deleted-user",
    });
    jest.mocked(UsersDataGet).mockResolvedValue(null);

    const response = await fastify.inject({
      method: "POST",
      url: "/session/refresh",
      payload: {},
    });
    expect(response.statusCode).toBe(401);
    expect(AuthGenerateJWT).not.toHaveBeenCalled();
  });

  test("throttles repeated session attempts from one ip with 429 (M10)", async () => {
    jest.mocked(UsersDataGetByName).mockResolvedValue({
      id: "user-1",
      name: "alice",
      passwordEncrypted: "hash",
    } as any);

    let lastStatus = 0;
    for (let i = 0; i < 11; i++) {
      const response = await fastify.inject({
        method: "POST",
        url: "/session",
        payload: { name: "alice", password: "wrong" },
      });
      lastStatus = response.statusCode;
    }
    expect(lastStatus).toBe(429);
  });

  test("locks a username after repeated failures from different ips (M10)", async () => {
    jest.mocked(UsersDataGetByName).mockResolvedValue({
      id: "user-1",
      name: "alice",
      passwordEncrypted: "hash",
    } as any);

    let lastStatus = 0;
    for (let i = 0; i < 16; i++) {
      const response = await fastify.inject({
        method: "POST",
        url: "/session",
        payload: { name: "alice", password: "wrong" },
        remoteAddress: `10.0.0.${i + 1}`,
      });
      lastStatus = response.statusCode;
    }
    expect(lastStatus).toBe(429);
  });

  test("trusted proxy: distinct clients behind the proxy get independent buckets", async () => {
    jest.mocked(UsersDataGetByName).mockResolvedValue({
      id: "user-1",
      name: "alice",
      passwordEncrypted: "hash",
    } as any);

    const app = await startApp({
      trustProxy: ProxyTrustParse("true").trustProxy,
    });
    try {
      let lastStatus = 0;
      for (let i = 0; i < 11; i++) {
        const name = `trusted-client-a-${i}`;
        loginRateLimiter.clear(name);
        const response = await app.inject({
          method: "POST",
          url: "/session",
          payload: { name, password: "wrong" },
          remoteAddress: "127.0.0.1",
          headers: { "x-forwarded-for": "203.0.113.10" },
        });
        lastStatus = response.statusCode;
      }
      // The 11th attempt from client A exhausts its own 10/min bucket.
      expect(lastStatus).toBe(429);

      // Client B shares the socket with A but has a different forwarded
      // address, so it keeps its own untouched bucket.
      const other = await app.inject({
        method: "POST",
        url: "/session",
        payload: { name: "trusted-client-b", password: "wrong" },
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "203.0.113.20" },
      });
      expect(other.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  test("trust off: a spoofed X-Forwarded-For is ignored and shares one bucket", async () => {
    jest.mocked(UsersDataGetByName).mockResolvedValue({
      id: "user-1",
      name: "alice",
      passwordEncrypted: "hash",
    } as any);

    // Shared app created without trustProxy: forwarding headers are ignored.
    let lastStatus = 0;
    for (let i = 0; i < 11; i++) {
      const name = `spoofed-client-${i}`;
      loginRateLimiter.clear(name);
      const response = await fastify.inject({
        method: "POST",
        url: "/session",
        payload: { name, password: "wrong" },
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": `198.51.100.${i + 1}` },
      });
      lastStatus = response.statusCode;
    }
    // All requests share the socket address, so the rotated header changes
    // nothing and the 11th attempt hits the single bucket.
    expect(lastStatus).toBe(429);
  });

  test("per-username lockout still triggers after 10 failures", async () => {
    jest.mocked(UsersDataGetByName).mockResolvedValue({
      id: "user-1",
      name: "alice",
      passwordEncrypted: "hash",
    } as any);

    const username = "lockout-target";
    loginRateLimiter.clear(username);
    const app = await startApp({
      trustProxy: ProxyTrustParse("true").trustProxy,
    });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) {
        const response = await app.inject({
          method: "POST",
          url: "/session",
          payload: { name: username, password: "wrong" },
          remoteAddress: "127.0.0.1",
          // A distinct forwarded address per attempt keeps every request
          // under its own IP budget, so the lock must come from the username.
          headers: { "x-forwarded-for": `198.51.100.${i + 1}` },
        });
        statuses.push(response.statusCode);
      }
      expect(statuses.slice(0, 10)).toEqual(Array(10).fill(403));
      expect(statuses[10]).toBe(429);
    } finally {
      loginRateLimiter.clear(username);
      await app.close();
    }
  });

  test("refuses account creation once users exist with 403 (M14)", async () => {
    jest
      .mocked(UsersDataList)
      .mockResolvedValue([{ id: "user-1", name: "alice" }] as any);

    const response = await fastify.inject({
      method: "POST",
      url: "/",
      payload: { name: "bob", password: "secret1234" },
    });
    expect(response.statusCode).toBe(403);
    expect(UsersDataAdd).not.toHaveBeenCalled();
  });

  test("refuses account creation for an authenticated user once users exist (M14)", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest
      .mocked(UsersDataList)
      .mockResolvedValue([{ id: "user-1", name: "alice" }] as any);

    const response = await fastify.inject({
      method: "POST",
      url: "/",
      payload: { name: "bob", password: "secret1234" },
    });
    expect(response.statusCode).toBe(403);
    expect(UsersDataAdd).not.toHaveBeenCalled();
  });

  test("creates the first user while the user base is empty (M14)", async () => {
    jest.mocked(UsersDataList).mockResolvedValue([]);

    const response = await fastify.inject({
      method: "POST",
      url: "/",
      payload: { name: "alice", password: "secret1234" },
    });
    expect(response.statusCode).toBe(201);
    expect(UserPasswordSetPassword).toHaveBeenCalled();
    expect(UsersDataAdd).toHaveBeenCalledTimes(1);
  });

  test("rejects account creation without password with 400 (M14)", async () => {
    const response = await fastify.inject({
      method: "POST",
      url: "/",
      payload: { name: "alice" },
    });
    expect(response.statusCode).toBe(400);
  });

  test("returns 403 for GET /settings when unauthenticated (N1)", async () => {
    const response = await fastify.inject({
      method: "GET",
      url: "/settings",
    });
    expect(response.statusCode).toBe(403);
  });

  test("returns 403 for PUT /settings when unauthenticated (N1)", async () => {
    const response = await fastify.inject({
      method: "PUT",
      url: "/settings",
      payload: { settings: {} },
    });
    expect(response.statusCode).toBe(403);
  });

  test("returns the user settings (N1)", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest.mocked(UsersDataGet).mockResolvedValue({
      id: "user-1",
      name: "alice",
      settings: {
        notifications: { digest: true, newItems: "all", newItemsLabels: [] },
        summaryPrompt: "",
      },
    } as any);

    const response = await fastify.inject({
      method: "GET",
      url: "/settings",
    });
    expect(response.statusCode).toBe(201);
    expect(JSON.parse(response.body).settings.notifications.digest).toBe(true);
  });

  test("persists valid settings via UsersDataUpdateSettings (N1)", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest.mocked(UsersDataGet).mockResolvedValue({
      id: "user-1",
      name: "alice",
    } as any);

    const response = await fastify.inject({
      method: "PUT",
      url: "/settings",
      payload: {
        settings: {
          notifications: {
            digest: true,
            newItems: "labels",
            newItemsLabels: ["tech"],
          },
          summaryPrompt: "Custom prompt",
        },
      },
    });
    expect(response.statusCode).toBe(201);
    expect(UsersDataUpdateSettings).toHaveBeenCalledTimes(1);
    const [_calledSpan, calledUserId, settings] = jest.mocked(
      UsersDataUpdateSettings
    ).mock.calls[0];
    expect(calledUserId).toBe("user-1");
    expect(settings.notifications.digest).toBe(true);
    expect(settings.notifications.newItems).toBe("labels");
    expect(settings.notifications.newItemsLabels).toEqual(["tech"]);
    expect(settings.summaryPrompt).toBe("Custom prompt");
  });

  test("persists a valid newsletter ignore list", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest.mocked(UsersDataGet).mockResolvedValue({
      id: "user-1",
      name: "alice",
    } as any);

    const response = await fastify.inject({
      method: "PUT",
      url: "/settings",
      payload: {
        settings: {
          newsletter: { ignoredFeedIds: ["morningbrew", "morningbrew", "tech"] },
        },
      },
    });

    expect(response.statusCode).toBe(201);
    const [_span, _userId, settings] = jest.mocked(UsersDataUpdateSettings).mock
      .calls[0];
    expect(settings.newsletter.ignoredFeedIds).toEqual([
      "morningbrew",
      "tech",
    ]);
  });

  test.each([
    [{ newsletter: null }, "null newsletter"],
    [{ newsletter: "nope" }, "string newsletter"],
    [{ newsletter: [] }, "array newsletter"],
    [{ newsletter: { ignoredFeedIds: "nope" } }, "non-array ignore list"],
    [{ newsletter: { ignoredFeedIds: { a: 1 } } }, "object ignore list"],
  ])("rejects an invalid newsletter setting with 400 (%s)", async (settings, _description) => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest.mocked(UsersDataGet).mockResolvedValue({
      id: "user-1",
      name: "alice",
    } as any);

    const response = await fastify.inject({
      method: "PUT",
      url: "/settings",
      payload: { settings },
    });

    expect(response.statusCode).toBe(400);
    expect(UsersDataUpdateSettings).not.toHaveBeenCalled();
  });

  test("rejects an invalid newItems mode with 400 (N1)", async () => {    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest.mocked(UsersDataGet).mockResolvedValue({
      id: "user-1",
      name: "alice",
    } as any);

    const response = await fastify.inject({
      method: "PUT",
      url: "/settings",
      payload: {
        settings: {
          notifications: {
            digest: true,
            newItems: "sometimes",
            newItemsLabels: [],
          },
          summaryPrompt: "",
        },
      },
    });
    expect(response.statusCode).toBe(400);
    expect(UsersDataUpdateSettings).not.toHaveBeenCalled();
  });

  test("rejects a non-string summaryPrompt with 400 (N1)", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest.mocked(UsersDataGet).mockResolvedValue({
      id: "user-1",
      name: "alice",
    } as any);

    const response = await fastify.inject({
      method: "PUT",
      url: "/settings",
      payload: {
        settings: { notifications: {}, summaryPrompt: 42 },
      },
    });
    expect(response.statusCode).toBe(400);
    expect(UsersDataUpdateSettings).not.toHaveBeenCalled();
  });

  test("password change bumps the token version and returns a fresh token", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest.mocked(UsersDataGet).mockResolvedValue({
      id: "user-1",
      name: "alice",
      passwordEncrypted: "old-hash",
      tokenVersion: 2,
    } as any);
    jest.mocked(UserPasswordCheckPassword).mockResolvedValue(true);

    const response = await fastify.inject({
      method: "PUT",
      url: "/password",
      payload: { password: "new-password", passwordOld: "old-password" },
    });

    expect(response.statusCode).toBe(201);
    expect(JSON.parse(response.body).token).toBe("jwt-token");
    expect(UsersDataUpdate).toHaveBeenCalledTimes(1);
    const updatedUser = jest.mocked(UsersDataUpdate).mock.calls[0][1] as any;
    expect(updatedUser.tokenVersion).toBe(3);
  });

  test("a wrong old password does not update the user", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest.mocked(UsersDataGet).mockResolvedValue({
      id: "user-1",
      name: "alice",
      passwordEncrypted: "old-hash",
      tokenVersion: 2,
    } as any);
    jest.mocked(UserPasswordCheckPassword).mockResolvedValue(false);

    const response = await fastify.inject({
      method: "PUT",
      url: "/password",
      payload: { password: "new-password", passwordOld: "wrong" },
    });

    expect(response.statusCode).toBe(403);
    expect(UsersDataUpdate).not.toHaveBeenCalled();
  });

  test("rejects an empty body on POST /session with 400", async () => {
    const response = await fastify.inject({
      method: "POST",
      url: "/session",
    });
    expect(response.statusCode).toBe(400);
  });

  test("rejects an empty body on POST / with 400 (M7)", async () => {
    const response = await fastify.inject({
      method: "POST",
      url: "/",
    });
    expect(response.statusCode).toBe(400);
    expect(UsersDataAdd).not.toHaveBeenCalled();
  });

  test("rejects an empty body on PUT /password with 400 (M7)", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    const response = await fastify.inject({
      method: "PUT",
      url: "/password",
    });
    expect(response.statusCode).toBe(400);
    expect(UsersDataUpdate).not.toHaveBeenCalled();
  });

  test("returns 403 on PUT /password when the user no longer exists (M7)", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "deleted-user",
    });
    jest.mocked(UsersDataGet).mockResolvedValue(null);
    const response = await fastify.inject({
      method: "PUT",
      url: "/password",
      payload: { password: "new-password", passwordOld: "old-password" },
    });
    expect(response.statusCode).toBe(403);
    expect(UsersDataUpdate).not.toHaveBeenCalled();
  });

  test.each([
    [{ settings: null }, "null settings"],
    [{ settings: [] }, "array settings"],
    [{}, "missing settings"],
  ])("rejects invalid PUT /settings payload with 400 (%s)", async (payload, _description) => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest.mocked(UsersDataGet).mockResolvedValue({
      id: "user-1",
      name: "alice",
    } as any);
    const response = await fastify.inject({
      method: "PUT",
      url: "/settings",
      payload,
    });
    expect(response.statusCode).toBe(400);
    expect(UsersDataUpdateSettings).not.toHaveBeenCalled();
  });

  test("rejects a JSON null body on PUT /settings with 400 (M7)", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest.mocked(UsersDataGet).mockResolvedValue({
      id: "user-1",
      name: "alice",
    } as any);
    const response = await fastify.inject({
      method: "PUT",
      url: "/settings",
      payload: "null",
      headers: { "content-type": "application/json" },
    });
    expect(response.statusCode).toBe(400);
    expect(UsersDataUpdateSettings).not.toHaveBeenCalled();
  });

  test("concurrent bootstrap requests create at most one admin (M6)", async () => {
    const users: any[] = [];
    jest.mocked(UsersDataList).mockImplementation(async () => users.slice());
    jest
      .mocked(UsersDataGetByName)
      .mockImplementation(
        async (_span, name) => users.find((u) => u.name === name) || null,
      );
    jest.mocked(UsersDataAdd).mockImplementation(async (_span, user) => {
      users.push(user);
    });

    const [first, second] = await Promise.all([
      fastify.inject({
        method: "POST",
        url: "/",
        payload: { name: "alice", password: "secret1234" },
      }),
      fastify.inject({
        method: "POST",
        url: "/",
        payload: { name: "bob", password: "secret1234" },
      }),
    ]);

    expect([first.statusCode, second.statusCode].sort()).toEqual([201, 403]);
    expect(UsersDataAdd).toHaveBeenCalledTimes(1);
    expect(users).toHaveLength(1);
  });

  test("concurrent duplicate-name bootstrap requests only add once (M6)", async () => {
    const users: any[] = [];
    jest.mocked(UsersDataList).mockImplementation(async () => users.slice());
    jest
      .mocked(UsersDataGetByName)
      .mockImplementation(
        async (_span, name) => users.find((u) => u.name === name) || null,
      );
    jest.mocked(UsersDataAdd).mockImplementation(async (_span, user) => {
      users.push(user);
    });

    const [first, second] = await Promise.all([
      fastify.inject({
        method: "POST",
        url: "/",
        payload: { name: "alice", password: "secret1234" },
      }),
      fastify.inject({
        method: "POST",
        url: "/",
        payload: { name: "alice", password: "secret1234" },
      }),
    ]);

    expect([first.statusCode, second.statusCode].filter((s) => s === 201)).toHaveLength(1);
    expect(UsersDataAdd).toHaveBeenCalledTimes(1);
    expect(users).toHaveLength(1);
  });

  test("rejects a missing settings body with 400 (N1)", async () => {
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest.mocked(UsersDataGet).mockResolvedValue({
      id: "user-1",
      name: "alice",
    } as any);

    const response = await fastify.inject({
      method: "PUT",
      url: "/settings",
      payload: {},
    });
    expect(response.statusCode).toBe(400);
    expect(UsersDataUpdateSettings).not.toHaveBeenCalled();
  });
});
