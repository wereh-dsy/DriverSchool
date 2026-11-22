import type { CityProject } from './types';
import { migrateRoadsideIntent } from './RoadsideIntent';
import { migrateSignalDefaults } from './SignalDefaults';
import { migrateSecondaryAndServiceRoads } from './RoadServiceSeparation';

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
  /** One-time upgrade of every stored plan, not just whichever project is currently open. */
  async migrateRoadsideDefaults(): Promise<void> {
    return this.migrateStoredDefaults('drivergame.citybuilder.roadside-intent','2',migrateRoadsideIntent);
  }
  async migrateSignalDefaults(): Promise<void> {
    return this.migrateStoredDefaults('drivergame.citybuilder.signal-defaults','1',migrateSignalDefaults);
  }
  async migrateSecondaryServiceDefaults(): Promise<void> {
    return this.migrateStoredDefaults('drivergame.citybuilder.secondary-service-separation','1',migrateSecondaryAndServiceRoads);
  }
  private async migrateStoredDefaults(marker: string, version: string, migrate: (project: CityProject) => boolean): Promise<void> {
    try { if(localStorage.getItem(marker)===version)return; } catch { /* Optional browser storage. */ }
    let db:IDBDatabase|undefined;
    try {
      db=await openDb();const connection=db;
      await new Promise<void>((resolve,reject)=>{
        const tx=connection.transaction(STORE,'readwrite'),request=tx.objectStore(STORE).openCursor();
        request.onsuccess=()=>{const cursor=request.result;if(!cursor)return;const project=cursor.value as CityProject;if(migrate(project)){project.updatedAt=new Date().toISOString();cursor.update(project);}cursor.continue();};
        request.onerror=()=>reject(request.error);tx.onabort=()=>reject(tx.error);tx.oncomplete=()=>resolve();
      });
      // Projects saved while IndexedDB was unavailable can still exist in the fallback store.
      try { const list=memoryList(); let changed=false; for(const project of list) changed=migrate(project)||changed;
        if(changed)localStorage.setItem(FALLBACK_KEY,JSON.stringify(list));
      } catch { /* An individual fallback project will migrate when opened. */ }
      try{localStorage.setItem(marker,version);}catch{/* The per-project version still prevents repeat changes. */}
    } catch {
      try{const list=memoryList();let changed=false;for(const project of list)changed=migrate(project)||changed;if(changed)localStorage.setItem(FALLBACK_KEY,JSON.stringify(list));if(list.length)localStorage.setItem(marker,version);}catch{/* Loading an individual plan will still migrate it. */}
    } finally {db?.close();}
  }
  async list(): Promise<CityProject[]> {
    let db: IDBDatabase | undefined;
    try {
      db = await openDb();
      const connection = db;
      return await new Promise((resolve, reject) => {
        const tx = connection.transaction(STORE, 'readonly');
        const request = tx.objectStore(STORE).getAll();
        request.onsuccess = () => resolve((request.result as CityProject[]).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
        request.onerror = () => reject(request.error);
        tx.onabort = () => reject(tx.error ?? new Error('Project read aborted'));
      });
    } catch {
      return memoryList().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    } finally { db?.close(); }
  }

  async get(id: string): Promise<CityProject | undefined> {
    let db: IDBDatabase | undefined;
    try {
      db = await openDb();
      const connection = db;
      const project = await new Promise<CityProject | undefined>((resolve, reject) => {
        const tx = connection.transaction(STORE, 'readonly');
        const request = tx.objectStore(STORE).get(id);
        request.onsuccess = () => resolve(request.result as CityProject | undefined);
        request.onerror = () => reject(request.error);
        tx.onabort = () => reject(tx.error ?? new Error('Project read aborted'));
      });
      return project ?? memoryList().find(item => item.id === id);
    } catch {
      return memoryList().find(item => item.id === id);
    } finally { db?.close(); }
  }

  async save(project: CityProject): Promise<void> {
    const next = { ...project, updatedAt: new Date().toISOString() };
    let db: IDBDatabase | undefined;
    try {
      db = await openDb();
      const connection = db;
      await new Promise<void>((resolve, reject) => {
        const tx = connection.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(next);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('Project save aborted'));
      });
    } catch {
      memorySave(next);
    } finally { db?.close(); }
    localStorage.setItem('drivergame.citybuilder.last', next.id);
  }

  async delete(id: string): Promise<void> {
    let db: IDBDatabase | undefined;
    try {
      db = await openDb();
      const connection = db;
      await new Promise<void>((resolve, reject) => {
        const tx = connection.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('Project delete aborted'));
      });
    } catch {
      localStorage.setItem(FALLBACK_KEY, JSON.stringify(memoryList().filter(item => item.id !== id)));
    } finally { db?.close(); }
  }

  async lastId(): Promise<string | undefined> {
    return localStorage.getItem('drivergame.citybuilder.last') ?? undefined;
  }
}

export function cloneProject(project: CityProject): CityProject {
  return structuredClone(project);
}
