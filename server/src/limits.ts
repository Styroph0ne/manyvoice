/** Slows down floods. Addresses are held in memory for a minute or two and never written to disk. */
export class RateLimit {
  private buckets = new Map<string, { left: number; at: number }>();
  private perMinute: number;
  constructor(perMinute: number) { this.perMinute = perMinute; }

  allow(who: string): boolean {
    const t = Date.now();
    const b = this.buckets.get(who) ?? { left: this.perMinute, at: t };
    b.left = Math.min(this.perMinute, b.left + ((t - b.at) / 60000) * this.perMinute);
    b.at = t;
    this.buckets.set(who, b);
    if (b.left < 1) return false;
    b.left -= 1;
    return true;
  }

  forgetIdle() {
    for (const [who, b] of this.buckets) if (Date.now() - b.at > 120000) this.buckets.delete(who);
  }
}
