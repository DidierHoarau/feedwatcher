import { SourceFetchErrorClassify } from "./SourceFetchError";

const { SsrfHttpError } = require("../../processors-system/lib/ssrf-http.js");

function httpError(
  status: number,
  headers: Record<string, string> = {},
): Error {
  return Object.assign(
    new Error(`Request failed with status code ${status}`),
    { response: { status, headers, data: "" } },
  );
}

describe("SourceFetchErrorClassify", () => {
  //
  describe("HTTP status classification", () => {
    //
    test("should classify 404 and 410 as permanent", () => {
      expect(SourceFetchErrorClassify(httpError(404))).toEqual({
        status: 404,
        errorClass: "permanent",
        retryAfterSeconds: null,
      });
      expect(SourceFetchErrorClassify(httpError(410)).errorClass).toBe(
        "permanent",
      );
    });

    test("should classify 429 and 503 as rate limited", () => {
      expect(SourceFetchErrorClassify(httpError(429))).toEqual({
        status: 429,
        errorClass: "rateLimited",
        retryAfterSeconds: null,
      });
      expect(SourceFetchErrorClassify(httpError(503)).errorClass).toBe(
        "rateLimited",
      );
    });

    test("should classify other 5xx as transient", () => {
      for (const status of [500, 502, 504]) {
        expect(SourceFetchErrorClassify(httpError(status))).toEqual({
          status,
          errorClass: "transient",
          retryAfterSeconds: null,
        });
      }
    });

    test("should classify unexpected statuses as unknown", () => {
      expect(SourceFetchErrorClassify(httpError(401))).toEqual({
        status: 401,
        errorClass: "unknown",
        retryAfterSeconds: null,
      });
      expect(SourceFetchErrorClassify(httpError(403)).errorClass).toBe(
        "unknown",
      );
    });
  });

  describe("Retry-After", () => {
    //
    test("should read a delay in seconds", () => {
      const info = SourceFetchErrorClassify(
        httpError(429, { "retry-after": "120" }),
      );
      expect(info.retryAfterSeconds).toBe(120);
    });

    test("should read an HTTP date", () => {
      const info = SourceFetchErrorClassify(
        httpError(503, {
          "retry-after": new Date(Date.now() + 90000).toUTCString(),
        }),
      );
      expect(info.retryAfterSeconds).toBeGreaterThan(85);
      expect(info.retryAfterSeconds).toBeLessThanOrEqual(90);
    });

    test("should ignore an unparsable header", () => {
      const info = SourceFetchErrorClassify(
        httpError(429, { "retry-after": "in a while" }),
      );
      expect(info.retryAfterSeconds).toBeNull();
    });

    test("should not read Retry-After for non rate limited statuses", () => {
      const info = SourceFetchErrorClassify(
        httpError(500, { "retry-after": "60" }),
      );
      expect(info.retryAfterSeconds).toBeNull();
    });

    test("should read Retry-After from a headers object with a get() method", () => {
      const headers = {
        get: (name: string) =>
          name.toLowerCase() === "retry-after" ? "90" : undefined,
      };
      const err = Object.assign(new Error("Too many requests"), {
        response: { status: 429, headers, data: "" },
      });
      expect(SourceFetchErrorClassify(err)).toEqual({
        status: 429,
        errorClass: "rateLimited",
        retryAfterSeconds: 90,
      });
    });
  });

  describe("SsrfHttpError classification", () => {
    //
    test("should classify a 503 SsrfHttpError with response headers", () => {
      const error = new SsrfHttpError("Failed to fetch URL (HTTP 503)", 502, {
        response: {
          status: 503,
          headers: { "retry-after": "60" },
        },
      });
      expect(SourceFetchErrorClassify(error)).toEqual({
        status: 503,
        errorClass: "rateLimited",
        retryAfterSeconds: 60,
      });
    });

    test("should classify a 404/410 SsrfHttpError as permanent", () => {
      for (const status of [404, 410]) {
        const error = new SsrfHttpError(
          `Failed to fetch URL (HTTP ${status})`,
          502,
          { response: { status, headers: {} } },
        );
        expect(SourceFetchErrorClassify(error)).toEqual({
          status,
          errorClass: "permanent",
          retryAfterSeconds: null,
        });
      }
    });

    test("should classify a 5xx SsrfHttpError as transient", () => {
      const error = new SsrfHttpError("Failed to fetch URL (HTTP 500)", 502, {
        response: { status: 500, headers: {} },
      });
      expect(SourceFetchErrorClassify(error)).toEqual({
        status: 500,
        errorClass: "transient",
        retryAfterSeconds: null,
      });
    });

    test("should classify a network SsrfHttpError by its copied code", () => {
      const error = new SsrfHttpError("Failed to fetch URL", 502, {
        cause: Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }),
        code: "ETIMEDOUT",
      });
      expect(SourceFetchErrorClassify(error)).toEqual({
        status: null,
        errorClass: "transient",
        retryAfterSeconds: null,
      });
    });

    test("should not use the local statusCode as the upstream status", () => {
      const error = new SsrfHttpError("URL not allowed", 400);
      expect(SourceFetchErrorClassify(error)).toEqual({
        status: null,
        errorClass: "unknown",
        retryAfterSeconds: null,
      });
    });
  });

  describe("errors without a response", () => {
    //
    test("should classify network error codes as transient", () => {
      for (const code of ["ECONNABORTED", "ECONNRESET", "ETIMEDOUT"]) {
        const err = Object.assign(new Error("socket hang up"), { code });
        expect(SourceFetchErrorClassify(err)).toEqual({
          status: null,
          errorClass: "transient",
          retryAfterSeconds: null,
        });
      }
    });

    test("should classify unknown errors as unknown", () => {
      expect(SourceFetchErrorClassify(new Error("Boom"))).toEqual({
        status: null,
        errorClass: "unknown",
        retryAfterSeconds: null,
      });
      expect(SourceFetchErrorClassify(null).errorClass).toBe("unknown");
      expect(SourceFetchErrorClassify(undefined).errorClass).toBe("unknown");
    });

    test("should read the status of a wrapped error via its cause", () => {
      const wrapped = new Error(
        "YouTube feed not reachable for channel UCRiskReversalMedia (404)",
      ) as Error & { cause?: unknown };
      wrapped.cause = httpError(404);
      expect(SourceFetchErrorClassify(wrapped)).toEqual({
        status: 404,
        errorClass: "permanent",
        retryAfterSeconds: null,
      });
    });
  });
});
