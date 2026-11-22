import { EMPTY_EDITS, type Scenario } from './types';

const DB_NAME = 'driverschool.citymap-studio';
const DB_VERSION = 1;
const SCENARIO_STORE = 'scenarios';
const SESSION_STORE = 'session';
const SESSION_KEY = 'active';
const LOCAL_KEY = 'drivergame.citymap.scenarios.v1';

export interface StudioSession { scenarioId?: string; mapKey?: string }

interface StoredSession extends StudioSession { id: string }

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function normalizeScenario(value: unknown): Scenario | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const candidate = value as Partial<Scenario>;
  if (!candidate.id || !candidate.name || !candidate.base) return undefined;
  const edits = candidate.edits ?? EMPTY_EDITS();
  return {
    schemaVersion: 1,
    id: String(candidate.id), name: String(candidate.name), description: String(candidate.description ?? ''),
    base: candidate.base,
    createdAt: candidate.createdAt ?? new Date().toISOString(),
    updatedAt: candidate.updatedAt ?? new Date().toISOString(),
    edits: {
      roads: edits.roads ?? {}, addedRoads: edits.addedRoads ?? [], deletedRoads: edits.deletedRoads ?? [],
      signals: edits.signals ?? {}, deletedSignals: edits.deletedSignals ?? [], addedSignals: edits.addedSignals ?? [],
      signs: edits.signs ?? {}, deletedSigns: edits.deletedSigns ?? [], addedSigns: edits.addedSigns ?? [],
      links: edits.links ?? [],
      crossings: edits.crossings ?? [], markings: edits.markings ?? [], streetlights: edits.streetlights ?? [],
      deletedJunctions: edits.deletedJunctions ?? [], nameGroups: edits.nameGroups ?? [], corridorBreaks: edits.corridorBreaks ?? [],
      junctions: edits.junctions, objects: edits.objects, deletedObjects: edits.deletedObjects, deletedLinks: edits.deletedLinks,
      ports: edits.ports, deletedPorts: edits.deletedPorts, roadNames: edits.roadNames,
      deletedRoadNames: edits.deletedRoadNames,
    },
    annotations: candidate.annotations ?? [],
    log: candidate.log ?? [],
    engineering: candidate.engineering,
  };
}

/** Scenario persistence. Plans live in browser storage, never in the authored
 * map JSON; the authored map is only ever read. */
export class ScenarioManager {
  private db?: IDBDatabase;
  private memory = new Map<string, Scenario>();
  private session: StudioSession = {};
  private useLocalStorage = false;

  async open(): Promise<void> {
    if (this.db) return;
    if (typeof indexedDB === 'undefined') { this.useLocalStorage = true; this.loadLocal(); return; }
    try {
      this.db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(SCENARIO_STORE)) db.createObjectStore(SCENARIO_STORE, { keyPath: 'id' });
          if (!db.objectStoreNames.contains(SESSION_STORE)) db.createObjectStore(SESSION_STORE, { keyPath: 'id' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
      });
    } catch {
      this.useLocalStorage = true;
      this.loadLocal();
    }
  }

  private loadLocal(): void {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      const parsed = raw ? JSON.parse(raw) as { scenarios?: unknown[]; session?: StudioSession } : undefined;
      for (const value of parsed?.scenarios ?? []) {
        const scenario = normalizeScenario(value);
        if (scenario) this.memory.set(scenario.id, scenario);
      }
      this.session = parsed?.session ?? {};
    } catch { /* storage is optional */ }
  }

  private persistLocal(): void {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify({ scenarios: [...this.memory.values()], session: this.session }));
    } catch { /* quota or privacy mode */ }
  }

  async list(): Promise<Scenario[]> {
    await this.open();
    if (this.useLocalStorage || !this.db) return [...this.memory.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const store = this.db.transaction(SCENARIO_STORE, 'readonly').objectStore(SCENARIO_STORE);
    const values = await requestToPromise(store.getAll() as IDBRequest<unknown[]>);
    return values.map(normalizeScenario).filter((value): value is Scenario => !!value).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async get(id: string): Promise<Scenario | undefined> {
    await this.open();
    if (this.useLocalStorage || !this.db) return this.memory.get(id);
    const store = this.db.transaction(SCENARIO_STORE, 'readonly').objectStore(SCENARIO_STORE);
    const value = await requestToPromise(store.get(id) as IDBRequest<unknown>);
    return normalizeScenario(value);
  }

  async save(scenario: Scenario): Promise<void> {
    await this.open();
    const copy = structuredClone(scenario);
    if (this.useLocalStorage || !this.db) {
      this.memory.set(copy.id, copy);
      this.persistLocal();
      return;
    }
    const transaction = this.db.transaction(SCENARIO_STORE, 'readwrite');
    transaction.objectStore(SCENARIO_STORE).put(copy);
    await transactionDone(transaction);
  }

  async remove(id: string): Promise<void> {
    await this.open();
    if (this.useLocalStorage || !this.db) {
      this.memory.delete(id);
      this.persistLocal();
      return;
    }
    const transaction = this.db.transaction(SCENARIO_STORE, 'readwrite');
    transaction.objectStore(SCENARIO_STORE).delete(id);
    await transactionDone(transaction);
  }

  async readSession(): Promise<StudioSession> {
    await this.open();
    if (this.useLocalStorage || !this.db) return { ...this.session };
    const store = this.db.transaction(SESSION_STORE, 'readonly').objectStore(SESSION_STORE);
    const value = await requestToPromise(store.get(SESSION_KEY) as IDBRequest<StoredSession | undefined>);
    this.session = value ? { scenarioId: value.scenarioId, mapKey: value.mapKey } : {};
    return { ...this.session };
  }

  async writeSession(session: StudioSession): Promise<void> {
    this.session = { ...session };
    await this.open();
    if (this.useLocalStorage || !this.db) { this.persistLocal(); return; }
    const transaction = this.db.transaction(SESSION_STORE, 'readwrite');
    transaction.objectStore(SESSION_STORE).put({ id: SESSION_KEY, ...session });
    await transactionDone(transaction);
  }

  async importScenario(json: string): Promise<Scenario> {
    const scenario = normalizeScenario(JSON.parse(json));
    if (!scenario) throw new Error('方案 JSON 格式不正确。');
    await this.save(scenario);
    return scenario;
  }

  exportScenario(scenario: Scenario): string {
    return JSON.stringify({ format: 'driverschool.citymap.scenario', formatVersion: 1, scenario }, null, 2);
  }
}
