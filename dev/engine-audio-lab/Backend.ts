import type { LabInputSink } from './Timeline';

/** Backend-neutral control contract. Does not import a concrete voice or renderer. */
export interface LabBackend extends LabInputSink {
  readonly currentTime: number;
  prepare(): void;
  start(): Promise<void>;
  pause(): Promise<void>;
  reset(): void;
  dispose(): Promise<void>;
}
