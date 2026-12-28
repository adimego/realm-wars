/** Sliding-window rate limiter per WebSocket connection. */
export class CommandRateLimiter {
  private timestamps: number[] = [];
  private maxCommands: number;
  private windowMs: number;
  private now: () => number;

  constructor(maxCommands = 15, windowMs = 10_000, now: () => number = () => Date.now()) {
    this.maxCommands = maxCommands;
    this.windowMs = windowMs;
    this.now = now;
  }

  allow(): boolean {
    const t = this.now();
    const cutoff = t - this.windowMs;
    while (this.timestamps.length > 0 && this.timestamps[0] <= cutoff) {
      this.timestamps.shift();
    }
    if (this.timestamps.length >= this.maxCommands) return false;
    this.timestamps.push(t);
    return true;
  }
}
