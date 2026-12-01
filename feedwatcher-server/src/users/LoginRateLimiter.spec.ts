import { LoginRateLimiter } from "./LoginRateLimiter";

function makeLimiter(start = 0) {
  const clock = { now: start };
  const limiter = new LoginRateLimiter(() => clock.now);
  return { limiter, clock };
}

describe("LoginRateLimiter", () => {
  test("is not limited before the failure budget is reached", () => {
    const { limiter } = makeLimiter();
    for (let i = 0; i < 9; i++) {
      limiter.recordFailure("alice");
    }
    expect(limiter.isRateLimited("alice")).toBe(false);
  });

  test("locks a name after 10 failures inside the window", () => {
    const { limiter } = makeLimiter();
    for (let i = 0; i < 10; i++) {
      limiter.recordFailure("alice");
    }
    expect(limiter.isRateLimited("alice")).toBe(true);
  });

  test("ignores failures older than the window", () => {
    const { limiter, clock } = makeLimiter();
    for (let i = 0; i < 10; i++) {
      limiter.recordFailure("alice");
    }
    clock.now += 60 * 1000 + 1;
    expect(limiter.isRateLimited("alice")).toBe(false);
    expect(limiter.size).toBe(0);
  });

  test("clear resets the failures of a name", () => {
    const { limiter } = makeLimiter();
    for (let i = 0; i < 10; i++) {
      limiter.recordFailure("alice");
    }
    limiter.clear("alice");
    expect(limiter.isRateLimited("alice")).toBe(false);
    expect(limiter.size).toBe(0);
  });

  test("prunes expired names so the map stays bounded", () => {
    const { limiter, clock } = makeLimiter();
    for (let i = 0; i < 1000; i++) {
      limiter.recordFailure(`user-${i}`);
    }
    expect(limiter.size).toBe(1000);

    clock.now += 60 * 1000 + 1;
    limiter.recordFailure("fresh");

    expect(limiter.size).toBe(1);
    expect(limiter.isRateLimited("fresh")).toBe(false);
  });
});
