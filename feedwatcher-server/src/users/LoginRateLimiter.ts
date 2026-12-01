const LOGIN_MAX_FAILURES = 10;
const LOGIN_WINDOW_MS = 60 * 1000;

interface FailureState {
  failures: number[];
}

// Brute-force protection per username: too many failures in the window lock
// the account name for the rest of the window. A lazy sweep on record keeps
// the map bounded against username spraying (unbounded distinct names).
export class LoginRateLimiter {
  private readonly failures = new Map<string, FailureState>();
  private lastSweepAt: number;

  constructor(private readonly now: () => number = Date.now) {
    this.lastSweepAt = this.now();
  }

  isRateLimited(name: string): boolean {
    const state = this.failures.get(name);
    if (!state) {
      return false;
    }
    const now = this.now();
    state.failures = state.failures.filter(
      (timestamp) => now - timestamp < LOGIN_WINDOW_MS,
    );
    if (state.failures.length === 0) {
      this.failures.delete(name);
      return false;
    }
    return state.failures.length >= LOGIN_MAX_FAILURES;
  }

  recordFailure(name: string): void {
    this.sweep();
    const state = this.failures.get(name) ?? { failures: [] };
    state.failures.push(this.now());
    this.failures.set(name, state);
  }

  clear(name: string): void {
    this.failures.delete(name);
  }

  get size(): number {
    return this.failures.size;
  }

  // Removes every username whose failures have all fallen out of the window.
  // Guarded so a burst of failures does not sweep on every call.
  private sweep(): void {
    const now = this.now();
    if (now - this.lastSweepAt < LOGIN_WINDOW_MS) {
      return;
    }
    this.lastSweepAt = now;
    for (const [name, state] of this.failures) {
      state.failures = state.failures.filter(
        (timestamp) => now - timestamp < LOGIN_WINDOW_MS,
      );
      if (state.failures.length === 0) {
        this.failures.delete(name);
      }
    }
  }
}

export const loginRateLimiter = new LoginRateLimiter();
