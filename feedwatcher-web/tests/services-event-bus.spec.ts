import { describe, expect, test, vi } from "vitest";
import {
  EventBus,
  EventTypes,
  extractErrorText,
  handleError,
} from "~~/services/EventBus";

describe("EventBus error text extraction", () => {
  test("prefers response.data.error then response.data.message then error.message", () => {
    expect(
      extractErrorText({
        response: { data: { error: "API error", message: "API message" } },
        message: "axios message",
      }),
    ).toBe("API error");
    expect(
      extractErrorText({
        response: { data: { message: "API message" } },
        message: "axios message",
      }),
    ).toBe("API message");
    expect(extractErrorText(new Error("network down"))).toBe("network down");
  });

  test("falls back to raw strings and then a readable default", () => {
    expect(extractErrorText("plain failure")).toBe("plain failure");
    expect(extractErrorText({ response: { data: "raw data" } })).toBe("raw data");
    expect(extractErrorText({ response: { data: { error: {} } } })).toBe(
      "Unexpected error",
    );
    expect(extractErrorText(undefined)).toBe("Unexpected error");
  });

  test("handleError always emits a string alert text", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const emitted: any[] = [];
    const listener = (payload: any) => emitted.push(payload);
    EventBus.on(EventTypes.ALERT_MESSAGE, listener);

    handleError({ response: { data: { error: "Forbidden" } } });

    EventBus.off(EventTypes.ALERT_MESSAGE, listener);
    errorSpy.mockRestore();
    expect(emitted).toEqual([{ type: "error", text: "Forbidden" }]);
  });
});
