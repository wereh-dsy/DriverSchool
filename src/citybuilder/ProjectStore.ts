import type { CityProject } from './types';

const DB_NAME = 'drivergame.citybuilder';
const STORE = 'projects';
const FALLBACK_KEY = 'drivergame.citybuilder.projects';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
}

function memoryList(): CityProject[] {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    return raw ? JSON.parse(raw) as CityProject[] : [];
  } catch { return []; }
}

function memorySave(project: CityProject): void {
  const list = memoryList().filter(item => item.id !== project.id);
  list.push(project);
  localStorage.setItem(FALLBACK_KEY, JSON.stringify(list));
}

export class CityProjectStore {
  async list(): Promise<CityProject[]> {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const request = tx.objectStore(STORE).getAll();
        request.onsuccess = () => resolve((request.result as CityProject[]).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
        request.onerror = () => reject(request.error);
      });
    } catch {
      return memoryList().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
  }

  async get(id: string): Promise<CityProject | undefined> {
    const list = await this.list();
    return list.find(item => item.id === id);
  }

  async save(project: CityProject): Promise<void> {
    const next = { ...project, updatedAt: new Date().toISOString() };
    try {
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(next);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      memorySave(next);
    }
    localStorage.setItem('drivergame.citybuilder.last', next.id);
  }

  async delete(id: string): Promise<void> {
    try {
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      localStorage.setItem(FALLBACK_KEY, JSON.stringify(memoryList().filter(item => item.id !== id)));
    }
  }

  async lastId(): Promise<string | undefined> {
    return localStorage.getItem('drivergame.citybuilder.last') ?? undefined;
  }
}

export function cloneProject(project: CityProject): CityProject {
  return structuredClone(project);
}
