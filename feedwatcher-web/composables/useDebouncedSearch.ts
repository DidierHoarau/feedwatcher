import { onBeforeUnmount } from "vue";

export interface DebouncedSearchContext {
  signal: AbortSignal;
  isCurrent: () => boolean;
}

export interface DebouncedCallback<TArgs extends any[]> {
  run: (...args: TArgs) => void;
  cancel: () => void;
}

/** Debounce with timer cancellation and a stale-call generation guard. */
export function useDebouncedCallback<TArgs extends any[]>(
  callback: (...args: TArgs) => unknown,
  delay = 300,
): DebouncedCallback<TArgs> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  let disposed = false;

  const cancel = (): void => {
    generation += 1;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const run = (...args: TArgs): void => {
    if (disposed) return;
    cancel();
    const current = generation;
    timer = setTimeout(() => {
      timer = null;
      if (disposed || current !== generation) return;
      Promise.resolve(callback(...args)).catch((error) => {
        console.error(error);
      });
    }, delay);
  };

  onBeforeUnmount(() => {
    disposed = true;
    cancel();
  });

  return { run, cancel };
}

/**
 * Debounced async search: cancels pending timers and in-flight requests,
 * ignores stale responses, and aborts on unmount.
 */
export function useDebouncedSearch<TArgs extends any[]>(
  callback: (
    args: TArgs,
    context: DebouncedSearchContext,
  ) => Promise<void> | void,
  delay = 400,
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let controller: AbortController | null = null;
  let generation = 0;
  let disposed = false;

  const clearTimer = (): void => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const abortInFlight = (): void => {
    if (controller) {
      controller.abort();
      controller = null;
    }
  };

  const cancel = (): void => {
    generation += 1;
    clearTimer();
    abortInFlight();
  };

  const run = (...args: TArgs): void => {
    if (disposed) return;
    cancel();
    const current = generation;
    timer = setTimeout(() => {
      timer = null;
      if (disposed || current !== generation) return;
      controller = new AbortController();
      const signal = controller.signal;
      const isCurrent = (): boolean => !disposed && current === generation;
      Promise.resolve(callback(args, { signal, isCurrent })).catch(() => {
        // Aborted or stale requests are ignored by the callback.
      });
    }, delay);
  };

  onBeforeUnmount(() => {
    disposed = true;
    cancel();
  });

  return { run, cancel };
}
