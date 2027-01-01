// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SW_SOURCE = readFileSync(
  fileURLToPath(new URL("../public/sw.js", import.meta.url)),
  "utf8",
);

const ORIGIN = "https://app.example.com";
const MANIFEST_URL = `${ORIGIN}/_nuxt/builds/latest.json`;

function createHarness() {
  const listeners = new Map<string, any>();
  const stores = new Map<string, Map<string, any>>();

  const cacheFor = (name: string) => {
    if (!stores.has(name)) {
      stores.set(name, new Map());
    }
    return stores.get(name)!;
  };

  const cacheStorage = {
    open: vi.fn(async (name: string) => {
      const store = cacheFor(name);
      return {
        put: async (request: any, response: any) => {
          store.set(request.url, response);
        },
        match: async (request: any) => store.get(request.url),
        delete: async (request: any) => store.delete(request.url),
        keys: async () => Array.from(store.keys()).map((url) => new Request(url)),
        addAll: async () => {},
      };
    }),
    keys: async () => Array.from(stores.keys()),
    delete: async (name: string) => stores.delete(name),
    // Global lookup across all caches, like the Cache Storage API
    match: vi.fn(async (request: any) => {
      for (const store of stores.values()) {
        if (store.has(request.url)) return store.get(request.url);
      }
      return undefined;
    }),
  };

  const fetchMock = vi.fn();
  const sandbox: any = {
    self: {
      addEventListener: (type: string, handler: any) =>
        listeners.set(type, handler),
      skipWaiting: vi.fn(),
      clients: {
        claim: vi.fn(async () => {}),
        matchAll: vi.fn(async () => []),
        openWindow: vi.fn(async () => {}),
      },
      registration: { showNotification: vi.fn(async () => {}) },
    },
    location: { origin: ORIGIN },
    caches: cacheStorage,
    fetch: fetchMock,
    Response,
    Request,
    Headers,
    URL,
    console,
  };
  vm.runInNewContext(SW_SOURCE, sandbox);

  const invoke = (type: string, event: any) => {
    const handler = listeners.get(type);
    if (!handler) throw new Error(`No ${type} listener registered`);
    handler(event);
  };

  return {
    stores,
    cacheStorage,
    fetchMock,
    sandbox,
    dispatchFetch: (request: any) => {
      let responded: Promise<any> | undefined;
      invoke("fetch", { request, respondWith: (p: any) => (responded = p) });
      return responded;
    },
    dispatchEvent: (type: string, event: any) => {
      let pending: Promise<any> | undefined;
      invoke(type, {
        ...event,
        waitUntil: (p: Promise<any>) => (pending = p),
      });
      return pending;
    },
  };
}

describe("public/sw.js build manifest passthrough", () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it("answers the build manifest from the network, never from the cache", async () => {
    harness.stores.set(
      "fw-v4-static",
      new Map([[MANIFEST_URL, new Response('{"id":"stale-build"}')]]),
    );
    harness.fetchMock.mockResolvedValueOnce(
      new Response('{"id":"fresh-build"}', { status: 200 }),
    );

    const response = await harness.dispatchFetch(new Request(MANIFEST_URL));

    expect(await response.text()).toBe('{"id":"fresh-build"}');
    expect(harness.fetchMock).toHaveBeenCalledTimes(1);
    // The stale entry stays untouched
    expect(
      await harness.stores.get("fw-v4-static")!.get(MANIFEST_URL)?.text(),
    ).toBe('{"id":"stale-build"}');
  });

  it("never writes the build manifest to a cache", async () => {
    harness.fetchMock.mockResolvedValue(
      new Response('{"id":"fresh-build"}', { status: 200 }),
    );

    await harness.dispatchFetch(new Request(MANIFEST_URL));

    for (const store of harness.stores.values()) {
      expect(store.has(MANIFEST_URL)).toBe(false);
    }
  });

  it("still serves other /_nuxt/ assets cache-first", async () => {
    const assetUrl = `${ORIGIN}/_nuxt/entry.abc123.js`;
    harness.stores.set(
      "fw-v4-static",
      new Map([[assetUrl, new Response("cached entry", { status: 200 })]]),
    );
    harness.fetchMock.mockResolvedValue(
      new Response("network entry", { status: 200 }),
    );

    const response = await harness.dispatchFetch(new Request(assetUrl));

    expect(await response.text()).toBe("cached entry");
  });
});

describe("public/sw.js navigation and API routing", () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it("serves SPA navigations network-first even when a stale copy is cached", async () => {
    const url = `${ORIGIN}/sources/source-1`;
    harness.stores.set(
      "fw-v4-dynamic",
      new Map([[url, new Response("stale page", { status: 200 })]]),
    );
    harness.fetchMock.mockResolvedValueOnce(
      new Response("fresh page", { status: 200 }),
    );

    // A navigation request cannot be built with `new Request(url, { mode:
    // "navigate" })` in Node, so pass a fetch-event-shaped plain object.
    const request = {
      url,
      method: "GET",
      mode: "navigate",
      headers: new Headers(),
    };
    const response = await harness.dispatchFetch(request);

    expect(await response.text()).toBe("fresh page");
    expect(harness.fetchMock).toHaveBeenCalledTimes(1);
  });

  it("serves /api/status from the network and never caches it", async () => {
    const statusUrl = `${ORIGIN}/api/status`;
    harness.stores.set(
      "fw-v4-dynamic",
      new Map([[statusUrl, new Response("stale status", { status: 200 })]]),
    );
    harness.fetchMock.mockResolvedValueOnce(
      new Response('{"newsletterEnabled":true}', { status: 200 }),
    );

    const response = await harness.dispatchFetch(new Request(statusUrl));

    expect(await response.text()).toBe('{"newsletterEnabled":true}');
    expect(
      await harness.stores.get("fw-v4-dynamic")!.get(statusUrl)?.text(),
    ).toBe("stale status");
  });

  it("returns a Response when /api/status is offline", async () => {
    harness.fetchMock.mockRejectedValueOnce(new Error("offline"));

    const response = await harness.dispatchFetch(
      new Request(`${ORIGIN}/api/status`),
    );

    expect(response).toBeInstanceOf(Response);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("Offline");
  });

  it("returns a Response for stale-while-revalidate API GETs offline without cache", async () => {
    const apiUrl = `${ORIGIN}/api/sources/unavailable`;
    harness.fetchMock.mockRejectedValueOnce(new Error("offline"));

    const response = await harness.dispatchFetch(new Request(apiUrl));

    expect(response).toBeInstanceOf(Response);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("Offline");
  });

  it("still serves API GETs stale-while-revalidate", async () => {
    const apiUrl = `${ORIGIN}/api/sources`;
    harness.stores.set(
      "fw-v4-dynamic",
      new Map([[apiUrl, new Response("cached api", { status: 200 })]]),
    );
    harness.fetchMock.mockResolvedValue(
      new Response("fresh api", { status: 200 }),
    );

    const response = await harness.dispatchFetch(new Request(apiUrl));

    expect(await response.text()).toBe("cached api");
    expect(harness.fetchMock).toHaveBeenCalled();
  });
});

describe("public/sw.js notificationclick", () => {
  let harness: ReturnType<typeof createHarness>;

  beforeEach(() => {
    harness = createHarness();
  });

  it("navigates a focused window to the notification payload url", async () => {
    const order: string[] = [];
    const client = {
      focus: vi.fn(async () => {
        order.push("focus");
      }),
      navigate: vi.fn(async () => {
        order.push("navigate");
        return null;
      }),
    };
    harness.sandbox.self.clients.matchAll.mockResolvedValue([client]);
    const close = vi.fn();

    const pending = harness.dispatchEvent("notificationclick", {
      notification: { close, data: { url: "/sources" } },
    });
    await pending;

    expect(client.navigate).toHaveBeenCalledWith("/sources");
    expect(client.focus).toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
    expect(order).toEqual(["navigate", "focus"]);
  });

  it("opens the payload url when no window is open", async () => {
    harness.sandbox.self.clients.matchAll.mockResolvedValue([]);

    const pending = harness.dispatchEvent("notificationclick", {
      notification: { close: vi.fn(), data: { url: "/sources" } },
    });
    await pending;

    expect(harness.sandbox.self.clients.openWindow).toHaveBeenCalledWith(
      "/sources",
    );
  });
});
