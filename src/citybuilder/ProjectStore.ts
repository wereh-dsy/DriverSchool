import type { CityProject } from './types';
import { reuseClonedRoadGeometry } from './geometry';
import { migrateRoadsideIntent } from './RoadsideIntent';
import { migrateSignalDefaults } from './SignalDefaults';
import { migrateSecondaryAndServiceRoads } from './RoadServiceSeparation';
import { migrateLegacyBuildingObjects } from './SpatialPlanning';
import { packBlockPlanning } from './BlockPlanningStorage';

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
  async migrateSpatialPlanningDefaults(): Promise<void> {
    return this.migrateStoredDefaults('drivergame.citybuilder.spatial-planning','1',migrateLegacyBuildingObjects);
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
    const next = { ...packBlockPlanning(project), updatedAt: new Date().toISOString() };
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
  // The independent block workspace replaces its state immutably. Road history
  // can borrow these layers without repeatedly copying accepted building data.
  const { blockPlanning, blockDetectionCache, ...core } = project;
  const copy: CityProject = { ...structuredClone(core), blockPlanning, blockDetectionCache };
  reuseClonedRoadGeometry(project.roads, copy.roads);
  return copy;
}

export type ScopedSnapshotKind = 'metadata' | 'section' | 'elevation' | 'geometry' | 'topology';

export interface ScopedFocusRegion {
  point: { x: number; z: number };
  radiusMeters?: number;
}

export function collectRelatedRoadIds(
  project: CityProject,
  seedRoadIds: ReadonlySet<string>,
  includeSpatialRadiusMeters = 0,
  focusRegion?: ScopedFocusRegion,
): {
  directRoadIds: Set<string>;
  relatedRoadIds: Set<string>;
  affectedJunctionIds: Set<string>;
} {
  const directRoadIds = new Set<string>(seedRoadIds);
  for (const assoc of project.roadAssociations ?? []) {
    if (directRoadIds.has(assoc.sourceRoadId) || directRoadIds.has(assoc.targetRoadId)) {
      directRoadIds.add(assoc.sourceRoadId);
      directRoadIds.add(assoc.targetRoadId);
    }
  }
  if (includeSpatialRadiusMeters > 0) {
    // Connected endpoint neighbors can adjust endpoint control coordinates during geometry drags
    for (const conn of project.connections) {
      if (directRoadIds.has(conn.fromRoadId) || directRoadIds.has(conn.toRoadId)) {
        directRoadIds.add(conn.fromRoadId);
        directRoadIds.add(conn.toRoadId);
      }
    }
  }
  const focusR2 = focusRegion ? Math.pow(focusRegion.radiusMeters ?? 90, 2) : Infinity;
  const inFocus = (p: { x: number; z: number }) =>
    !focusRegion || ((p.x - focusRegion.point.x) ** 2 + (p.z - focusRegion.point.z) ** 2 <= focusR2);

  const relatedRoadIds = new Set<string>(directRoadIds);
  for (const c of project.crossings) {
    if ((directRoadIds.has(c.roadA) || directRoadIds.has(c.roadB)) && inFocus(c.point)) {
      relatedRoadIds.add(c.roadA);
      relatedRoadIds.add(c.roadB);
    }
  }
  const affectedJunctionIds = new Set<string>();
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  if (includeSpatialRadiusMeters > 0) {
    for (const r of project.roads) {
      if (!directRoadIds.has(r.id)) continue;
      for (const c of r.controls) {
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.z < minZ) minZ = c.z;
        if (c.z > maxZ) maxZ = c.z;
      }
    }
  }
  for (const j of project.junctions) {
    const touchesDirect = j.roadIds.some(id => directRoadIds.has(id)) && inFocus(j.point);
    const nearby = includeSpatialRadiusMeters > 0
      && j.point.x >= minX - includeSpatialRadiusMeters && j.point.x <= maxX + includeSpatialRadiusMeters
      && j.point.z >= minZ - includeSpatialRadiusMeters && j.point.z <= maxZ + includeSpatialRadiusMeters;
    if (touchesDirect || nearby) {
      affectedJunctionIds.add(j.id);
      for (const id of j.roadIds) relatedRoadIds.add(id);
    }
  }
  return { directRoadIds, relatedRoadIds, affectedJunctionIds };
}

/**
 * Copy-on-Write scoped snapshot for interactive edits:
 * Returns an untouched `before` shell sharing unaffected collections read-only,
 * while detaching (deep-cloning) ONLY the items in `project` within `scope`
 * that the upcoming mutation will touch.
 */
export function snapshotBeforeScoped(
  project: CityProject,
  seedRoadIds: ReadonlySet<string>,
  scope: ScopedSnapshotKind,
  focusRegion?: ScopedFocusRegion,
): { before: CityProject; directRoadIds: Set<string>; relatedRoadIds: Set<string>; affectedJunctionIds: Set<string> } {
  const before: CityProject = {
    ...project,
    origin: { ...project.origin },
    bounds: { ...project.bounds },
    layers: { ...project.layers },
  };

  if (scope === 'metadata') {
    const directRoadIds = new Set(seedRoadIds);
    const relatedRoadIds = new Set(seedRoadIds);
    const affectedJunctionIds = new Set<string>();
    const prevRoads = project.roads;
    project.roads = prevRoads.map(r => (directRoadIds.has(r.id) ? structuredClone(r) : r));
    reuseClonedRoadGeometry(prevRoads, project.roads);
    if (project.roadSections) {
      project.roadSections = project.roadSections.map(s => (directRoadIds.has(s.roadId) ? { ...s } : s));
    }
    if (project.roadNames) project.roadNames = structuredClone(project.roadNames);
    if (project.namingPaths) project.namingPaths = structuredClone(project.namingPaths);
    if (project.routeRegistries) project.routeRegistries = structuredClone(project.routeRegistries);
    if (project.tollPlazas) project.tollPlazas = structuredClone(project.tollPlazas);
    return { before, directRoadIds, relatedRoadIds, affectedJunctionIds };
  }

  const { directRoadIds, relatedRoadIds, affectedJunctionIds } = collectRelatedRoadIds(
    project,
    seedRoadIds,
    scope === 'geometry' ? 120 : 0,
    focusRegion,
  );
  const prevRoads = project.roads;
  project.roads = prevRoads.map(r => (directRoadIds.has(r.id) ? structuredClone(r) : r));
  reuseClonedRoadGeometry(prevRoads, project.roads);

  project.junctions = project.junctions.map(j =>
    affectedJunctionIds.has(j.id) ? structuredClone(j) : j,
  );
  project.markings = project.markings.map(m =>
    (m.junctionId ? affectedJunctionIds.has(m.junctionId) : (m.roadId && directRoadIds.has(m.roadId)))
      ? structuredClone(m)
      : m,
  );
  project.signals = project.signals.map(s =>
    affectedJunctionIds.has(s.junctionId) || (!s.junctionId && directRoadIds.has(s.roadId))
      ? structuredClone(s)
      : s,
  );
  if (project.roadSections) {
    project.roadSections = project.roadSections.map(s => (relatedRoadIds.has(s.roadId) ? { ...s } : s));
  }
  project.streetlights = project.streetlights.map(l =>
    (l.junctionId && affectedJunctionIds.has(l.junctionId)) || (l.roadId && directRoadIds.has(l.roadId))
      ? { ...l, position: { ...l.position } }
      : l,
  );
  if (project.connectionPorts) {
    project.connectionPorts = project.connectionPorts.map(p => (directRoadIds.has(p.roadId) ? { ...p, position: { ...p.position } } : p));
  }
  if (project.tollPlazas) {
    project.tollPlazas = project.tollPlazas.map(tp =>
      (tp.roadId && directRoadIds.has(tp.roadId)) ? structuredClone(tp) : tp,
    );
  }
  const focusR2 = focusRegion ? Math.pow((focusRegion.radiusMeters ?? 90) + 70, 2) : Infinity;
  const inExtendedFocus = (p: { x: number; z: number }) =>
    !focusRegion || ((p.x - focusRegion.point.x) ** 2 + (p.z - focusRegion.point.z) ** 2 <= focusR2);
  project.crossings = project.crossings.map(c =>
    (directRoadIds.has(c.roadA) || directRoadIds.has(c.roadB)) && inExtendedFocus(c.point) ? { ...c, point: { ...c.point } } : c,
  );
  project.connections = project.connections.map(c =>
    directRoadIds.has(c.fromRoadId) || directRoadIds.has(c.toRoadId) ? structuredClone(c) : c,
  );
  if (scope === 'elevation' || scope === 'geometry' || scope === 'topology') {
    project.engineering = project.engineering.map(e => (directRoadIds.has(e.roadId) ? structuredClone(e) : e));
    project.waterCrossings = project.waterCrossings.map(w => (directRoadIds.has(w.roadId) ? structuredClone(w) : w));
    if (project.roadStructures) {
      project.roadStructures = project.roadStructures.map(s => (directRoadIds.has(s.roadId) ? structuredClone(s) : s));
    }
  }
  if (project.roundabouts) {
    project.roundabouts = project.roundabouts.map(rb => (rb.roadIds.some(id => directRoadIds.has(id)) && (!rb.linkedJunctionId || affectedJunctionIds.has(rb.linkedJunctionId) || !focusRegion)) ? structuredClone(rb) : rb);
  }
  if (project.mainServiceConnections) {
    project.mainServiceConnections = project.mainServiceConnections.map(grp =>
      (grp.involvedRoadIds.some(id => relatedRoadIds.has(id)) || grp.generatedRoadIds.some(id => relatedRoadIds.has(id)))
        ? structuredClone(grp)
        : grp,
    );
  }
  if (project.interchangePlans) {
    project.interchangePlans = project.interchangePlans.map(p => (p.roadIds.some(id => directRoadIds.has(id)) ? structuredClone(p) : p));
  }
  if (project.detachedApproaches) {
    project.detachedApproaches = project.detachedApproaches.length > 0 ? structuredClone(project.detachedApproaches) : [];
  }
  if (project.serviceJunctionGroups) {
    project.serviceJunctionGroups = project.serviceJunctionGroups.length > 0 ? structuredClone(project.serviceJunctionGroups) : [];
  }
  if (project.orphanFacilities) {
    project.orphanFacilities = project.orphanFacilities.length > 0 ? [...project.orphanFacilities] : [];
  }
  return { before, directRoadIds, relatedRoadIds, affectedJunctionIds };
}

/**
 * Lightweight clone for 10 Hz live drag previews: deep-clones only the roads
 * directly affected (plus 1-hop connected/crossing neighbors) and shares
 * untouched heavy collections read-only for the ephemeral preview frame.
 */
export function cloneProjectForDragPreview(project: CityProject, seedRoadIds: ReadonlySet<string>): CityProject {
  const related = new Set<string>(seedRoadIds);
  for (const assoc of project.roadAssociations ?? []) {
    if (related.has(assoc.sourceRoadId) || related.has(assoc.targetRoadId)) {
      related.add(assoc.sourceRoadId);
      related.add(assoc.targetRoadId);
    }
  }
  for (const c of project.crossings) {
    if (seedRoadIds.has(c.roadA) || seedRoadIds.has(c.roadB)) {
      related.add(c.roadA);
      related.add(c.roadB);
    }
  }
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const r of project.roads) {
    if (!related.has(r.id)) continue;
    for (const c of r.controls) {
      if (c.x < minX) minX = c.x;
      if (c.x > maxX) maxX = c.x;
      if (c.z < minZ) minZ = c.z;
      if (c.z > maxZ) maxZ = c.z;
    }
  }
  const pad = 120;
  for (const j of project.junctions) {
    if (j.roadIds.some(id => related.has(id)) || (j.point.x >= minX - pad && j.point.x <= maxX + pad && j.point.z >= minZ - pad && j.point.z <= maxZ + pad)) {
      for (const id of j.roadIds) related.add(id);
    }
  }

  const affectedJunctionIds = new Set<string>();
  const junctions = project.junctions.map(j => {
    if (j.roadIds.some(id => related.has(id))) {
      affectedJunctionIds.add(j.id);
      return structuredClone(j);
    }
    return j;
  });

  const roads = project.roads.map(r => (related.has(r.id) ? structuredClone(r) : r));
  reuseClonedRoadGeometry(project.roads, roads);

  const crossings = project.crossings.map(c =>
    related.has(c.roadA) || related.has(c.roadB) ? { ...c, point: { ...c.point } } : c,
  );
  const connections = project.connections.map(c =>
    related.has(c.fromRoadId) || related.has(c.toRoadId) ? structuredClone(c) : c,
  );

  return {
    ...project,
    roads,
    crossings,
    connections,
    junctions,
    markings: project.markings.filter(m => !(m.roadId && related.has(m.roadId)) && !(m.junctionId && affectedJunctionIds.has(m.junctionId)))
      .concat(project.markings.filter(m => (m.roadId && related.has(m.roadId)) || (m.junctionId && affectedJunctionIds.has(m.junctionId))).map(m => structuredClone(m))),
    signals: project.signals.filter(s => !related.has(s.roadId) && !(s.junctionId && affectedJunctionIds.has(s.junctionId)))
      .concat(project.signals.filter(s => related.has(s.roadId) || (s.junctionId && affectedJunctionIds.has(s.junctionId))).map(s => structuredClone(s))),
    streetlights: project.streetlights.length ? [...project.streetlights] : [],
    engineering: project.engineering.map(e => (related.has(e.roadId) ? structuredClone(e) : e)),
    waterCrossings: project.waterCrossings.map(w => (related.has(w.roadId) ? structuredClone(w) : w)),
    roadStructures: (project.roadStructures ?? []).map(s => (related.has(s.roadId) ? structuredClone(s) : s)),
    roundabouts: (project.roundabouts ?? []).map(rb => (rb.roadIds.some(id => related.has(id)) ? structuredClone(rb) : rb)),
    mainServiceConnections: (project.mainServiceConnections ?? []).map(grp =>
      grp.involvedRoadIds.some(id => related.has(id)) ? structuredClone(grp) : grp,
    ),
    detachedApproaches: project.detachedApproaches ? structuredClone(project.detachedApproaches) : [],
    orphanFacilities: project.orphanFacilities ? [...project.orphanFacilities] : [],
  };
}
