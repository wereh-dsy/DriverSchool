import { bankChecksum } from './EngineSoundBank';

export interface SoundBankAsset {
  file: string;
  bytes: number;
  checksum?: string;
  sha256?: string;
}
interface CachedBuffer { buffer: AudioBuffer; bytes: number }
interface PendingAsset { controller: AbortController; scopes: Map<AbortSignal, () => void>; encodedBytes: number }

/** One context owns the cache, decode queue and leases shared by all bank players. */
export class SoundBankResources {
  private readonly cache = new Map<string, CachedBuffer>();
  private readonly pending = new Map<string, PendingAsset>();
  private readonly failures = new Set<string>();
  private readonly sizes = new WeakMap<AudioBuffer, number>();
  private readonly active = new Map<AudioBuffer, number>();
  private decodeTail: Promise<unknown> = Promise.resolve();
  private reservedBytes = 0;
  private peakResident = 0;
  private peakActive = 0;
  private peakDecode = 0;
  private peakEncoded = 0;
  private disposed = false;

  public constructor(private readonly context: AudioContext, public readonly budget = 8 * 1024 * 1024,
    private readonly fetchAsset: typeof fetch = (input, init) => fetch(input, init)) {}

  public key(base: string, asset: SoundBankAsset): string { return new URL(asset.file, base).href; }

  public get(key: string): AudioBuffer | undefined {
    const cached = this.cache.get(key);
    if (cached) { this.cache.delete(key); this.cache.set(key, cached); }
    return cached?.buffer;
  }

  public failed(key: string): boolean { return this.failures.has(key); }
  public owns(buffer: AudioBuffer): boolean { return this.sizes.has(buffer); }
  public pendingFor(signal: AbortSignal): number {
    return [...this.pending.values()].filter(job => job.scopes.has(signal)).length;
  }

  public retain(buffer: AudioBuffer): () => void {
    if (!this.sizes.has(buffer)) return () => {};
    this.active.set(buffer, (this.active.get(buffer) ?? 0) + 1);
    this.measure();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const count = this.active.get(buffer) ?? 0;
      if (count <= 1) this.active.delete(buffer);
      else this.active.set(buffer, count - 1);
    };
  }

  public load(base: string, asset: SoundBankAsset, seconds: number, signal: AbortSignal): void {
    if (this.disposed || signal.aborted) return;
    const key = this.key(base, asset);
    if (this.cache.has(key) || this.failures.has(key)) return;
    const existing = this.pending.get(key);
    if (existing) { this.subscribe(existing, signal); return; }
    if (this.pending.size >= 2) return;
    const job: PendingAsset = { controller: new AbortController(), scopes: new Map(), encodedBytes: 0 };
    this.subscribe(job, signal);
    this.pending.set(key, job);
    const live = () => !this.disposed && !job.controller.signal.aborted;
    void (async () => {
      const response = await this.fetchAsset(key, { signal: job.controller.signal });
      if (!response.ok) throw new Error('Sound bank fetch failed');
      const data = await response.arrayBuffer();
      if (!live()) return;
      job.encodedBytes = data.byteLength;
      this.measure();
      if (data.byteLength !== asset.bytes) throw new Error('Sound bank length mismatch');
      if (asset.checksum && bankChecksum(new Uint8Array(data)) !== asset.checksum) throw new Error('Sound bank checksum mismatch');
      if (asset.sha256) {
        const digest = await crypto.subtle.digest('SHA-256', data);
        const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
        if (hex !== asset.sha256) throw new Error('Sound bank SHA-256 mismatch');
      }
      const decode = this.decodeTail.then(async () => {
        if (!live()) return;
        const estimate = Math.ceil(seconds * this.context.sampleRate + 2) * 4;
        if (!this.makeRoom(estimate)) return;
        this.reservedBytes = estimate;
        this.measure();
        try {
          const buffer = await this.context.decodeAudioData(data);
          job.encodedBytes = 0;
          if (!live()) return;
          if (buffer.numberOfChannels !== 1 || Math.abs(buffer.duration - seconds) > 2 / buffer.sampleRate) {
            throw new Error('Sound bank audio format mismatch');
          }
          const bytes = buffer.length * 4;
          this.reservedBytes = 0;
          if (!this.makeRoom(bytes)) return;
          this.sizes.set(buffer, bytes);
          this.cache.set(key, { buffer, bytes });
          this.measure();
        } finally { this.reservedBytes = 0; }
      });
      this.decodeTail = decode.catch(() => {});
      await decode;
    })().catch(() => { if (live()) this.failures.add(key); })
      .finally(() => {
        for (const [scope, handler] of job.scopes) scope.removeEventListener('abort', handler);
        job.scopes.clear();
        if (this.pending.get(key) === job) this.pending.delete(key);
      });
  }

  private subscribe(job: PendingAsset, signal: AbortSignal): void {
    if (job.scopes.has(signal)) return;
    const handler = () => {
      job.scopes.delete(signal);
      if (!job.scopes.size) job.controller.abort();
    };
    job.scopes.set(signal, handler);
    signal.addEventListener('abort', handler, { once: true });
  }

  private makeRoom(bytes: number): boolean {
    if (bytes > this.budget) return false;
    for (const [key, value] of this.cache) {
      if (this.residentBytes() + bytes <= this.budget) break;
      if (!this.active.has(value.buffer)) this.cache.delete(key);
    }
    return this.residentBytes() + bytes <= this.budget;
  }

  private residentBytes(): number {
    const buffers = new Set(this.active.keys());
    for (const value of this.cache.values()) buffers.add(value.buffer);
    let bytes = 0;
    for (const buffer of buffers) bytes += this.sizes.get(buffer) ?? 0;
    return bytes;
  }

  private measure(): void {
    const active = [...this.active.keys()].reduce((sum, buffer) => sum + (this.sizes.get(buffer) ?? 0), 0);
    const encoded = [...this.pending.values()].reduce((sum, job) => sum + job.encodedBytes, 0);
    this.peakResident = Math.max(this.peakResident, this.residentBytes() + this.reservedBytes);
    this.peakActive = Math.max(this.peakActive, active);
    this.peakDecode = Math.max(this.peakDecode, this.reservedBytes);
    this.peakEncoded = Math.max(this.peakEncoded, encoded);
  }

  public get diagnostics() {
    this.measure();
    const cached = new Set([...this.cache.values()].map(value => value.buffer));
    const cacheBytes = [...this.cache.values()].reduce((sum, value) => sum + value.bytes, 0);
    const activeBytes = [...this.active.keys()].reduce((sum, buffer) => sum + (this.sizes.get(buffer) ?? 0), 0);
    const retiredActiveBytes = [...this.active.keys()].filter(buffer => !cached.has(buffer))
      .reduce((sum, buffer) => sum + (this.sizes.get(buffer) ?? 0), 0);
    return { cacheBytes, activeBytes, retiredActiveBytes, residentBytes: this.residentBytes(),
      decodingReservedBytes: this.reservedBytes, pending: this.pending.size, failed: this.failures.size,
      peakWithDecodeReservation: this.peakResident, peakActiveBytes: this.peakActive,
      peakDecodeReservationBytes: this.peakDecode, peakEncodedPendingBytes: this.peakEncoded, budget: this.budget };
  }

  public dispose(): void {
    this.disposed = true;
    for (const job of this.pending.values()) job.controller.abort();
    this.cache.clear(); this.failures.clear();
  }
}
