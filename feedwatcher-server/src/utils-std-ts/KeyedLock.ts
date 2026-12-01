// In-process per-key mutex: callbacks sharing a key run strictly one after the
// other, while unrelated keys run concurrently. Used to serialize
// check-then-act sequences (e.g. duplicate-source detection) on SQLite, where
// DbUtilsWithLock is a no-op because a single connection has a single writer.
const tails = new Map<string, Promise<void>>();

export async function KeyedLockRun<T>(
  key: string,
  callback: () => Promise<T>,
): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  // The stored tail always resolves (a failed callback is reported to its own
  // caller, never here), so a rejected callback cannot wedge the key.
  const tail = previous.then(() => gate);
  tails.set(key, tail);

  await previous;
  try {
    return await callback();
  } finally {
    release();
    if (tails.get(key) === tail) {
      tails.delete(key);
    }
  }
}
