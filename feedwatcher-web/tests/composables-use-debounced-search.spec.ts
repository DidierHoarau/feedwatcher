import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  useDebouncedCallback,
  useDebouncedSearch,
} from "~~/composables/useDebouncedSearch";

describe("useDebouncedSearch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("cancels pending timers and marks older requests stale/aborted", async () => {
    const seen: any[] = [];
    const resolvers: (() => void)[] = [];
    const callback = vi.fn(async (args: any, context: any) => {
      seen.push({ args, context });
      await new Promise<void>((resolve) => resolvers.push(resolve));
    });
    const wrapper = mount({
      setup() {
        const search = useDebouncedSearch(callback, 400);
        return { search };
      },
      template: "<div/>",
    });

    const vm = wrapper.vm as any;
    vm.search.run("first");
    vi.advanceTimersByTime(200);
    vm.search.run("second");
    vi.advanceTimersByTime(200);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(seen[0].args).toEqual(["second"]);
    expect(seen[0].context.isCurrent()).toBe(true);

    const firstContext = seen[0].context;
    vm.search.run("third");
    expect(firstContext.signal.aborted).toBe(true);
    expect(firstContext.isCurrent()).toBe(false);
    vi.advanceTimersByTime(400);
    expect(callback).toHaveBeenCalledTimes(2);

    resolvers.forEach((resolve) => resolve());
    await flushPromises();
    wrapper.unmount();
    expect(seen[1].context.signal.aborted).toBe(true);
  });

  test("aborts an in-flight request on unmount", async () => {
    const contexts: any[] = [];
    const callback = vi.fn(async (_args: any, context: any) => {
      contexts.push(context);
      await new Promise<void>(() => {});
    });
    const wrapper = mount({
      setup() {
        const search = useDebouncedSearch(callback, 100);
        return { search };
      },
      template: "<div/>",
    });

    (wrapper.vm as any).search.run("query");
    vi.advanceTimersByTime(100);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(contexts[0].signal.aborted).toBe(false);

    wrapper.unmount();
    expect(contexts[0].signal.aborted).toBe(true);
    expect(contexts[0].isCurrent()).toBe(false);
  });
});

describe("useDebouncedCallback", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("debounces and cancels the pending callback on unmount", () => {
    const callback = vi.fn();
    const wrapper = mount({
      setup() {
        const debounced = useDebouncedCallback(callback, 300);
        return { debounced };
      },
      template: "<div/>",
    });

    const vm = wrapper.vm as any;
    vm.debounced.run("a");
    vi.advanceTimersByTime(300);
    expect(callback).toHaveBeenCalledWith("a");

    vm.debounced.run("b");
    wrapper.unmount();
    vi.advanceTimersByTime(300);
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
