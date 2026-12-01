import { KeyedLockRun } from "./KeyedLock";

describe("KeyedLockRun", () => {
  test("runs callbacks on the same key strictly one after the other", async () => {
    const order: number[] = [];
    let active = 0;
    const run = (n: number, delay: number) =>
      KeyedLockRun("same", async () => {
        active++;
        expect(active).toBe(1);
        await new Promise((resolve) => setTimeout(resolve, delay));
        order.push(n);
        active--;
        return n;
      });

    const results = await Promise.all([run(1, 20), run(2, 5), run(3, 1)]);

    expect(order).toEqual([1, 2, 3]);
    expect(results).toEqual([1, 2, 3]);
  });

  test("runs callbacks on different keys concurrently", async () => {
    const events: string[] = [];
    const run = (key: string) =>
      KeyedLockRun(key, async () => {
        events.push(`start:${key}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
        events.push(`end:${key}`);
      });

    await Promise.all([run("a"), run("b")]);

    // Both start before either ends: the keys do not serialize each other.
    expect(events.slice(0, 2).sort()).toEqual(["start:a", "start:b"]);
  });

  test("a rejected callback releases the key for the next caller", async () => {
    await expect(
      KeyedLockRun("reject", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");

    await expect(KeyedLockRun("reject", async () => "ok")).resolves.toBe("ok");
  });

  test("repeated sequential calls all run", async () => {
    const results: number[] = [];
    for (let i = 0; i < 5; i++) {
      results.push(await KeyedLockRun("seq", async () => i));
    }
    expect(results).toEqual([0, 1, 2, 3, 4]);
  });
});
