import { mount } from "@vue/test-utils";
import { ref } from "vue";
import { afterEach, describe, expect, test, vi } from "vitest";
import { useSourceItemsPage } from "~~/composables/useSourceItemsPage";
import { EventBus, EventTypes } from "~~/services/EventBus";

const storeMocks = vi.hoisted(() => ({
  sourceItems: [] as any[],
  processorStatus: "idle",
  fetch: vi.fn(),
}));

vi.mock("~~/stores/SourceItemsStore", () => ({
  SourceItemsStore: () => ({
    sourceItems: storeMocks.sourceItems,
    fetch: storeMocks.fetch,
  }),
}));
vi.mock("~~/stores/UserProcessorInfoStore", () => ({
  UserProcessorInfoStore: () => ({ status: storeMocks.processorStatus }),
}));
vi.mock("~~/stores/SourcesStore", () => ({
  SourcesStore: () => ({ setSelectedRoot: vi.fn() }),
}));

function mountHost() {
  const filterStatus = ref("unread");
  return mount({
    setup() {
      useSourceItemsPage({ filterStatus, filterSaved: false });
      return {};
    },
    template: "<div/>",
  });
}

afterEach(() => {
  EventBus.off(EventTypes.ITEMS_UPDATED);
  storeMocks.fetch.mockReset();
  storeMocks.sourceItems.length = 0;
  storeMocks.processorStatus = "idle";
  vi.restoreAllMocks();
});

describe("useSourceItemsPage EventBus lifecycle", () => {
  test("registers and unregisters the same ITEMS_UPDATED handler", () => {
    const onSpy = vi.spyOn(EventBus, "on");
    const offSpy = vi.spyOn(EventBus, "off");

    const wrapper = mountHost();

    const onCall = onSpy.mock.calls.find(
      ([type]) => type === EventTypes.ITEMS_UPDATED,
    );
    expect(onCall).toBeTruthy();
    const handler = onCall![1];
    expect(typeof handler).toBe("function");

    wrapper.unmount();

    expect(offSpy).toHaveBeenCalledWith(EventTypes.ITEMS_UPDATED, handler);
  });

  test("a listener does not survive unmount and listeners do not accumulate", () => {
    // Mount/unmount twice, then keep one live instance.
    mountHost().unmount();
    mountHost().unmount();
    const wrapper = mountHost();

    const beforeEmit = storeMocks.fetch.mock.calls.length;

    EventBus.emit(EventTypes.ITEMS_UPDATED, {});
    expect(storeMocks.fetch.mock.calls.length).toBe(beforeEmit + 1);

    wrapper.unmount();

    EventBus.emit(EventTypes.ITEMS_UPDATED, {});
    expect(storeMocks.fetch.mock.calls.length).toBe(beforeEmit + 1);
  });
});
