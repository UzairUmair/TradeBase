/** Event-driven coalescing. No polling, no network calls from local save callbacks. */
export class SyncScheduler {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private dirty = false;
  private active = true;
  private connected = true;
  private stopped = false;
  constructor(private pump: () => Promise<number | null>, private onError: () => void, private coalesceMs = 350) {}
  trigger() { this.dirty = true; this.schedule(this.coalesceMs); }
  conditions(active: boolean, connected: boolean) {
    this.active = active; this.connected = connected;
    if (!active || !connected) { if (this.timer !== undefined) clearTimeout(this.timer); this.timer = undefined; }
    else this.trigger();
  }
  stop() { this.stopped = true; if (this.timer !== undefined) clearTimeout(this.timer); this.timer = undefined; }
  private schedule(delay: number) {
    if (this.stopped || !this.active || !this.connected || this.running || this.timer !== undefined) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.run(); }, Math.min(2_147_483_647, Math.max(0, delay)));
  }
  private async run() {
    if (this.stopped || !this.active || !this.connected) return;
    this.running = true; this.dirty = false;
    let next: number | null = null;
    try { next = await this.pump(); } catch { this.onError(); }
    finally { this.running = false; }
    if (this.dirty) this.schedule(this.coalesceMs);
    else if (next !== null) this.schedule(Math.max(this.coalesceMs, next));
  }
}
