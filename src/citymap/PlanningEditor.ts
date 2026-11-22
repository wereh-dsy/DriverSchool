import type { CityPoint, LaneMovement, RoadEndpoint, RoadType, TravelDirection } from '../world/city/CityMapData';
import { nextPlanId, plannedRoadToCityRoad, polylineLength } from './PlanningLayer';
import { applyElevationGradient, normalizeModes, normalizeStrength, removeControl } from './PlanningGeometry';
import {
  EMPTY_EDITS, type Annotation, type CrossingIntent, type NamingPath, type NodeMode, type PlannedMarking, type PlannedRoad,
  type PlannedSign, type PlannedSignal, type PlannedStreetlight, type PlanningEdits, type RoadEdit, type RoadNameGroup, type Scenario,
  type SignalEdit, type SignEdit, type SnapRef,
} from './types';
import { pathRoadIds } from './NamingPath';
interface Snapshot {
  base: Scenario['base'];
  engineering?: Scenario['engineering'];
  edits: PlanningEdits;
  annotations: Annotation[];
  log: Scenario['log'];
  name: string;
  description: string;
  updatedAt: string;
}

function pruneNamePath(group: RoadNameGroup, removed: ReadonlySet<string>): void {
  if (!group.path) return;
  group.path.steps = group.path.steps.filter(step => !removed.has(step.roadId));
  group.path.anchors = group.path.anchors.filter(anchor => !removed.has(anchor.roadId));
  if (removed.has(group.path.start.roadId) || removed.has(group.path.end.roadId) || !group.path.steps.length) group.path = undefined;
}

function removeRoadsFromNames(scenario: Scenario, removed: Set<string>): void {
  const groups = scenario.edits.nameGroups ?? [];
  for (const group of groups) {
    group.roadIds = group.roadIds.filter(id => !removed.has(id));
    pruneNamePath(group, removed);
  }
  scenario.edits.nameGroups = groups.filter(group => group.roadIds.length > 0);
}

function snapshotOf(scenario: Scenario): Snapshot {
  return structuredClone({
    edits: scenario.edits, annotations: scenario.annotations, log: scenario.log,
    name: scenario.name, description: scenario.description, updatedAt: scenario.updatedAt,
    base: scenario.base, engineering: scenario.engineering,
  });
}

function restore(scenario: Scenario, snapshot: Snapshot): void {
  scenario.edits = snapshot.edits;
  scenario.annotations = snapshot.annotations;
  scenario.log = snapshot.log;
  scenario.name = snapshot.name;
  scenario.description = snapshot.description;
  scenario.updatedAt = snapshot.updatedAt;
  scenario.base = snapshot.base; scenario.engineering = snapshot.engineering;
}

/** All plan mutations live here. Every committed command snapshots the previous
 * plan state so undo/redo can never touch the authored base map. */
export class PlanningEditor {
  revision = 0;
  onChange?: () => void;
  private history: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private live?: Snapshot;

  constructor(public scenario: Scenario) { }

  get canUndo(): boolean { return this.history.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }

  replaceScenario(scenario: Scenario): void {
    this.scenario = scenario;
    this.history = [];
    this.redoStack = [];
    this.live = undefined;
    this.revision++;
    this.onChange?.();
  }

  private log(kind: string, summary: string, targetId?: string): void {
    this.scenario.log.push({ id: `log:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 5)}`, at: new Date().toISOString(), kind, targetId, summary });
    if (this.scenario.log.length > 500) this.scenario.log.splice(0, this.scenario.log.length - 500);
  }

  private changed(): void {
    this.scenario.updatedAt = new Date().toISOString();
    this.revision++;
    this.onChange?.();
  }

  private pushHistory(): void {
    this.history.push(snapshotOf(this.scenario));
    if (this.history.length > 80) this.history.shift();
    this.redoStack = [];
  }

  private commit(label: string, kind: string, targetId: string | undefined, mutate: (scenario: Scenario) => void): void {
    this.pushHistory();
    mutate(this.scenario);
    this.log(kind, label, targetId);
    this.changed();
  }

  /** Commit a fully validated candidate through the same undo and persistence path. */
  applyEngineeringScenario(candidate: Scenario, summary: string): void {
    if (candidate.id !== this.scenario.id) throw new Error('工程结果不能替换其他方案。');
    this.commit(summary, 'engineering-result', undefined, scenario => {
      const copy = structuredClone(candidate);
      scenario.edits = copy.edits; scenario.annotations = copy.annotations; scenario.engineering = copy.engineering;
    });
  }

  undo(): boolean {
    const snapshot = this.history.pop();
    if (!snapshot) return false;
    this.redoStack.push(snapshotOf(this.scenario));
    restore(this.scenario, snapshot);
    this.changed();
    return true;
  }

  redo(): boolean {
    const snapshot = this.redoStack.pop();
    if (!snapshot) return false;
    this.history.push(snapshotOf(this.scenario));
    restore(this.scenario, snapshot);
    this.changed();
    return true;
  }

  beginLive(): void {
    if (this.live) return;
    this.live = snapshotOf(this.scenario);
  }

  updateLive(mutate: (scenario: Scenario) => void): void {
    mutate(this.scenario);
    this.revision++;
    this.onChange?.();
  }

  endLive(label: string, kind: string, targetId?: string): void {
    if (!this.live) return;
    this.history.push(this.live);
    if (this.history.length > 80) this.history.shift();
    this.redoStack = [];
    this.live = undefined;
    this.log(kind, label, targetId);
    this.changed();
  }

  cancelLive(): void {
    if (!this.live) return;
    restore(this.scenario, this.live);
    this.live = undefined;
    this.changed();
  }

  setScenarioMeta(patch: { name?: string; description?: string }, label = '更新方案信息'): void {
    this.commit(label, 'scenario', undefined, scenario => {
      if (patch.name !== undefined) scenario.name = patch.name;
      if (patch.description !== undefined) scenario.description = patch.description;
    });
  }

  rebindBase(meta: Scenario['base']): void {
    this.commit('重新绑定当前底图版本', 'base', undefined, scenario => { scenario.base = meta; });
  }

  setRoadEdit(roadId: string, patch: Partial<RoadEdit>, label?: string): void {
    this.commit(label ?? `修改道路 ${roadId}`, 'road-edit', roadId, scenario => {
      const current = scenario.edits.roads[roadId] ?? {};
      const next: RoadEdit = { ...current };
      for (const [key, value] of Object.entries(patch) as [keyof RoadEdit, RoadEdit[keyof RoadEdit]][]) {
        if (value === undefined) continue;
        (next as Record<string, unknown>)[key] = value;
      }
      scenario.edits.roads[roadId] = next;
    });
  }

  clearRoadEdit(roadId: string): void {
    this.commit(`还原道路 ${roadId} 的规划修改`, 'road-edit', roadId, scenario => { delete scenario.edits.roads[roadId]; });
  }

  setRoadCenterlineLive(roadId: string, points: CityPoint[]): void {
    this.updateLive(scenario => {
      const current = scenario.edits.roads[roadId] ?? {};
      scenario.edits.roads[roadId] = { ...current, centerline: points.map(point => ({ ...point })) };
    });
  }

  endCenterlineDrag(roadId: string): void {
    this.endLive(`调整道路 ${roadId} 的几何`, 'road-geometry', roadId);
  }

  deleteRoad(roadId: string): void {
    this.commit(`规划删除道路 ${roadId}`, 'road-delete', roadId, scenario => {
      removeRoadsFromNames(scenario, new Set([roadId]));
      scenario.edits.crossings = scenario.edits.crossings.filter(crossing => crossing.roadId !== roadId && crossing.otherRoadId !== roadId);
      if (scenario.edits.addedRoads.some(road => road.id === roadId)) {
        scenario.edits.addedRoads = scenario.edits.addedRoads.filter(road => road.id !== roadId);
        scenario.edits.links = scenario.edits.links.filter(link => link.from.roadId !== roadId && link.to.roadId !== roadId);
        return;
      }
      if (!scenario.edits.deletedRoads.includes(roadId)) scenario.edits.deletedRoads.push(roadId);
      delete scenario.edits.roads[roadId];
    });
  }

  restoreRoad(roadId: string): void {
    this.commit(`恢复道路 ${roadId}`, 'road-restore', roadId, scenario => {
      scenario.edits.deletedRoads = scenario.edits.deletedRoads.filter(id => id !== roadId);
    });
  }

  /** One undo step for a marquee selection. Junctions are intentionally kept:
   * the authored junction and its connections are never deleted by the studio. */
  deleteMany(items: readonly { kind: string; id: string }[]): void {
    if (!items.length) return;
    this.commit(`批量删除 ${items.length} 个规划对象`, 'multi-delete', undefined, scenario => {
      for (const item of items) {
        if (item.kind === 'road') {
          const added = scenario.edits.addedRoads.some(road => road.id === item.id);
          scenario.edits.crossings = scenario.edits.crossings.filter(crossing => crossing.roadId !== item.id && crossing.otherRoadId !== item.id);
          scenario.edits.links = scenario.edits.links.filter(link => link.from.roadId !== item.id && link.to.roadId !== item.id);
          if (added) scenario.edits.addedRoads = scenario.edits.addedRoads.filter(road => road.id !== item.id);
          else {
            if (!scenario.edits.deletedRoads.includes(item.id)) scenario.edits.deletedRoads.push(item.id);
            delete scenario.edits.roads[item.id];
          }
        } else if (item.kind === 'signal') {
          if (scenario.edits.addedSignals.some(signal => signal.id === item.id)) scenario.edits.addedSignals = scenario.edits.addedSignals.filter(signal => signal.id !== item.id);
          else {
            delete scenario.edits.signals[item.id];
            if (!scenario.edits.deletedSignals.includes(item.id)) scenario.edits.deletedSignals.push(item.id);
          }
        } else if (item.kind === 'sign') {
          if (scenario.edits.addedSigns.some(sign => sign.id === item.id)) scenario.edits.addedSigns = scenario.edits.addedSigns.filter(sign => sign.id !== item.id);
          else {
            delete scenario.edits.signs[item.id];
            if (!scenario.edits.deletedSigns.includes(item.id)) scenario.edits.deletedSigns.push(item.id);
          }
        } else if (item.kind === 'streetlight') {
          scenario.edits.streetlights = scenario.edits.streetlights.filter(light => light.id !== item.id);
        } else if (item.kind === 'marking') {
          scenario.edits.markings = scenario.edits.markings.filter(marking => marking.id !== item.id);
        } else if (item.kind === 'crossing') {
          scenario.edits.crossings = scenario.edits.crossings.filter(crossing => crossing.id !== item.id);
        } else if (item.kind === 'junction') {
          if (!scenario.edits.deletedJunctions.includes(item.id)) scenario.edits.deletedJunctions.push(item.id);
        } else if (item.kind === 'annotation') {
          scenario.annotations = scenario.annotations.filter(annotation => annotation.id !== item.id);
        }
      }
      removeRoadsFromNames(scenario, new Set(items.filter(item => item.kind === 'road').map(item => item.id)));
    });
  }

  applyRoadProperties(patches: Record<string, Partial<RoadEdit>>): void {
    const ids = Object.keys(patches);
    if (!ids.length) return;
    this.commit(`批量修改 ${ids.length} 条道路属性`, 'road-batch', ids[0], scenario => {
      for (const id of ids) {
        const patch = patches[id]!;
        const planned = scenario.edits.addedRoads.find(road => road.id === id);
        if (planned) Object.assign(planned, patch);
        else scenario.edits.roads[id] = { ...(scenario.edits.roads[id] ?? {}), ...patch };
      }
    });
  }

  /** Road name is a macro property of the whole named corridor, independent of
   * any segment's lanes, width, speed or elevation. */
  setRoadNameGroup(roadIds: readonly string[], name: string, intent?: string): void {
    const ids = new Set(roadIds.filter(Boolean));
    if (!ids.size || !name.trim()) return;
    this.commit(`将 ${ids.size} 个路段命名为“${name.trim()}”`, 'road-name-group', undefined, scenario => {
      const groups = scenario.edits.nameGroups ?? (scenario.edits.nameGroups = []);
      const target = groups.find(group => group.roadIds.some(id => ids.has(id)));
      const kept = groups
        .filter(group => group !== target)
        .map(group => ({ ...group, roadIds: group.roadIds.filter(id => !ids.has(id)), path: group.path ? structuredClone(group.path) : undefined }))
        .filter(group => group.roadIds.length);
      for (const group of kept) pruneNamePath(group, ids);
      const next = target ?? { id: nextPlanId('name', scenario), name: name.trim(), roadIds: [] };
      next.name = name.trim();
      next.intent = intent;
      next.roadIds = [...new Set([...next.roadIds.filter(id => !ids.has(id)), ...ids])];
      scenario.edits.nameGroups = [...kept, next];
      for (const id of ids) {
        const planned = scenario.edits.addedRoads.find(road => road.id === id);
        if (planned) planned.displayName = name.trim();
      }
    });
  }

  /** Commit an ordered naming path. Geometry, speed and lanes are untouched. */
  setRoadNamePath(groupId: string | undefined, name: string, path: NamingPath, originalName?: string): void {
    const roadIds = pathRoadIds(path);
    if (!roadIds.length || !name.trim()) return;
    this.commit(`调整道路命名范围“${name.trim()}”（${roadIds.length} 段）`, 'road-name-path', undefined, scenario => {
      const groups = scenario.edits.nameGroups ?? (scenario.edits.nameGroups = []);
      let group = groupId ? groups.find(item => item.id === groupId) : undefined;
      if (!group) group = groups.find(item => item.roadIds.some(id => roadIds.includes(id)));
      if (!group) {
        group = { id: nextPlanId('name', scenario), name: name.trim(), roadIds: [] };
        groups.push(group);
      }
      for (const other of groups) {
        if (other === group) continue;
        other.roadIds = other.roadIds.filter(id => !roadIds.includes(id));
        pruneNamePath(other, new Set(roadIds));
      }
      scenario.edits.nameGroups = groups.filter(item => item === group || item.roadIds.length);
      group.name = name.trim();
      group.originalName = originalName ?? group.originalName;
      group.path = structuredClone(path);
      group.roadIds = roadIds;
      for (const id of roadIds) {
        const planned = scenario.edits.addedRoads.find(road => road.id === id);
        if (planned) planned.displayName = name.trim();
      }
    });
  }

  breakCorridor(roadId: string, end: 'start' | 'end', otherRoadId: string, otherEnd: 'start' | 'end', reason = '用户拆分的逻辑道路接缝'): void {
    this.commit(`拆分逻辑道路 ${roadId} ↔ ${otherRoadId}`, 'corridor-break', roadId, scenario => {
      const exists = scenario.edits.corridorBreaks.some(item =>
        (item.roadId === roadId && item.end === end && item.otherRoadId === otherRoadId && item.otherEnd === otherEnd)
        || (item.roadId === otherRoadId && item.end === otherEnd && item.otherRoadId === roadId && item.otherEnd === end));
      if (!exists) scenario.edits.corridorBreaks.push({ roadId, end, otherRoadId, otherEnd, reason });
    });
  }

  deleteJunction(junctionId: string): void {    this.commit(`规划删除路口 ${junctionId}`, 'junction-delete', junctionId, scenario => {
      if (!scenario.edits.deletedJunctions.includes(junctionId)) scenario.edits.deletedJunctions.push(junctionId);
    });
  }

  restoreJunction(junctionId: string): void {
    this.commit(`恢复路口 ${junctionId}`, 'junction-restore', junctionId, scenario => {
      scenario.edits.deletedJunctions = scenario.edits.deletedJunctions.filter(id => id !== junctionId);
    });
  }

  /** Moves one road endpoint onto another and records the explicit link in the
   * same undo step. The authored map is not touched. */
  connectRoadEndpoints(from: RoadEndpoint, to: RoadEndpoint, controls: CityPoint[], nodeModes: NodeMode[], curveStrength: number[], snaps: (SnapRef | null)[], targetPoint: CityPoint): void {
    if (from.roadId === to.roadId) return;
    this.commit(`连接 ${from.roadId}:${from.end} ↔ ${to.roadId}:${to.end}`, 'road-connect', from.roadId, scenario => {
      const index = from.end === 'start' ? 0 : controls.length - 1;
      const nextControls = controls.map(point => ({ ...point }));
      nextControls[index] = { x: targetPoint.x, y: targetPoint.y ?? 0, z: targetPoint.z };
      const nextSnaps = snaps.map(snap => snap ? { ...snap } : null);
      while (nextSnaps.length < nextControls.length) nextSnaps.push(null);
      const planned = scenario.edits.addedRoads.find(road => road.id === from.roadId);
      if (planned) {
        planned.centerline = nextControls;
        planned.nodeModes = nodeModes;
        planned.curveStrength = curveStrength;
        planned.snaps = nextSnaps;
      } else {
        scenario.edits.roads[from.roadId] = {
          ...(scenario.edits.roads[from.roadId] ?? {}),
          controls: nextControls, nodeModes, curveStrength, snaps: nextSnaps,
        };
      }
      if (!scenario.edits.links.some(link =>
        (link.from.roadId === from.roadId && link.from.end === from.end && link.to.roadId === to.roadId && link.to.end === to.end)
        || (link.to.roadId === from.roadId && link.to.end === from.end && link.from.roadId === to.roadId && link.from.end === to.end))) {
        scenario.edits.links.push({ id: nextPlanId('link', scenario), from: { ...from }, to: { ...to }, intent: '端点吸附连接' });
      }
    });
  }

  addRoad(road: PlannedRoad): string {
    this.commit(`新建道路 ${road.displayName || road.id}`, 'road-add', road.id, scenario => { scenario.edits.addedRoads.push(road); });
    return road.id;
  }

  createRoad(points: CityPoint[], options: Partial<PlannedRoad> = {}): PlannedRoad {
    const id = options.id ?? nextPlanId('road', this.scenario);
    const type = options.type ?? 'urban_2lane';
    const laneCount = options.laneCount ?? 2;
    const travelDirection = options.travelDirection ?? (type === 'ramp_1' || laneCount % 2 === 1 ? 'forward' : 'two-way');
    const road: PlannedRoad = {
      id, displayName: options.displayName ?? `规划道路 ${id.split(':').at(-1)}`,
      type, roadClass: options.roadClass ?? 'collector',
      centerline: points.map(point => ({ ...point })), laneCount,
      laneWidth: options.laneWidth ?? 3.5, travelDirection,
      speedLimit: options.speedLimit ?? 40, elevationMode: options.elevationMode ?? 'custom',
      elevation: options.elevation, shoulders: options.shoulders ?? { left: 0.5, right: 0.5 },
      sidewalk: options.sidewalk ?? false, markings: options.markings ?? true,
      geometryStatus: options.geometryStatus ?? 'draft', intent: options.intent,
      nodeModes: normalizeModes(points, options.nodeModes),
      curveStrength: normalizeStrength(points, options.curveStrength),
      snaps: options.snaps,
    };
    return road;
  }

  updatePlannedRoad(roadId: string, patch: Partial<PlannedRoad>, label?: string): void {
    this.commit(label ?? `更新规划道路 ${roadId}`, 'road-plan', roadId, scenario => {
      const index = scenario.edits.addedRoads.findIndex(road => road.id === roadId);
      if (index < 0) return;
      scenario.edits.addedRoads[index] = { ...scenario.edits.addedRoads[index]!, ...patch, id: roadId };
    });
  }

  updateRoadGeometry(roadId: string, controls: CityPoint[], nodeModes: NodeMode[], curveStrength: number[], snaps?: (SnapRef | null)[], label?: string): void {
    const points = controls.map(point => ({ x: point.x, y: point.y ?? 0, z: point.z }));
    this.commit(label ?? `调整道路 ${roadId} 几何`, 'road-geometry', roadId, scenario => {
      const planned = scenario.edits.addedRoads.find(road => road.id === roadId);
      if (planned) {
        planned.centerline = points;
        planned.nodeModes = nodeModes;
        planned.curveStrength = curveStrength;
        planned.snaps = snaps;
        return;
      }
      const current = scenario.edits.roads[roadId] ?? {};
      scenario.edits.roads[roadId] = {
        ...current, controls: points, nodeModes, curveStrength, snaps,
        intent: current.intent,
      };
    });
  }

  updateRoadGeometries(entries: ReadonlyArray<{ roadId: string; controls: CityPoint[]; modes: NodeMode[]; strength: number[]; snaps?: (SnapRef | null)[] }>, label: string, connect?: { from: RoadEndpoint; to: RoadEndpoint }): void {
    if (!entries.length) return;
    this.commit(label, 'road-geometry-batch', entries[0]!.roadId, scenario => {
      for (const entry of entries) {
        const points = entry.controls.map(point => ({ x: point.x, y: point.y ?? 0, z: point.z }));
        const planned = scenario.edits.addedRoads.find(road => road.id === entry.roadId);
        if (planned) {
          planned.centerline = points;
          planned.nodeModes = entry.modes;
          planned.curveStrength = entry.strength;
          planned.snaps = entry.snaps;
        } else {
          const current = scenario.edits.roads[entry.roadId] ?? {};
          scenario.edits.roads[entry.roadId] = { ...current, controls: points, nodeModes: entry.modes, curveStrength: entry.strength, snaps: entry.snaps };
        }
      }
      if (connect && !scenario.edits.links.some(link =>
        (link.from.roadId === connect.from.roadId && link.from.end === connect.from.end && link.to.roadId === connect.to.roadId && link.to.end === connect.to.end)
        || (link.to.roadId === connect.from.roadId && link.to.end === connect.from.end && link.from.roadId === connect.to.roadId && link.from.end === connect.to.end))) {
        scenario.edits.links.push({ id: nextPlanId('link', scenario), from: { ...connect.from }, to: { ...connect.to }, intent: '逻辑道路接缝平滑修复' });
      }
    });
  }

  setNodeElevation(roadId: string, controls: CityPoint[], nodeModes: NodeMode[], curveStrength: number[], index: number, y: number, snaps?: (SnapRef | null)[]): void {
    const next = controls.map(point => ({ ...point }));
    if (!next[index]) return;
    next[index] = { ...next[index]!, y };
    this.updateRoadGeometry(roadId, next, nodeModes, curveStrength, snaps, `调整道路 ${roadId} 节点 ${index} 高程`);
  }

  deleteRoadNode(roadId: string, controls: CityPoint[], nodeModes: NodeMode[], curveStrength: number[], index: number, snaps?: (SnapRef | null)[]): boolean {
    const result = removeControl(controls, nodeModes, curveStrength, index);
    if (!result) return false;
    const nextSnaps = snaps?.filter((_, snapIndex) => snapIndex !== index);
    this.updateRoadGeometry(roadId, result.controls, result.modes, result.strength, nextSnaps, `删除道路 ${roadId} 节点 ${index}`);
    return true;
  }

  applyRoadElevation(roadId: string, controls: CityPoint[], nodeModes: NodeMode[], curveStrength: number[], startY: number, endY: number): void {
    this.updateRoadGeometry(roadId, applyElevationGradient(controls, startY, endY), nodeModes, curveStrength, undefined, `设置道路 ${roadId} 高程过渡`);
  }

  renameRoadChain(roadIds: readonly string[], name: string): void {
    this.commit(`重命名整条道路为“${name}”`, 'road-rename-chain', roadIds[0], scenario => {
      for (const roadId of roadIds) {
        const planned = scenario.edits.addedRoads.find(road => road.id === roadId);
        if (planned) { planned.displayName = name; continue; }
        scenario.edits.roads[roadId] = { ...(scenario.edits.roads[roadId] ?? {}), displayName: name };
      }
    });
  }

  addCrossing(crossing: Omit<CrossingIntent, 'id'>, label = '记录道路交叉关系'): string {
    const id = nextPlanId('crossing', this.scenario);
    this.commit(`${label} ${id}`, 'crossing-add', id, scenario => { scenario.edits.crossings.push({ ...crossing, id }); });
    return id;
  }

  syncCrossingsForRoad(roadId: string, inputs: readonly { point: CityPoint; y: number; otherRoadId?: string; otherRoadName?: string; otherY?: number; mode?: CrossingIntent['mode']; intent?: string }[]): void {
    this.commit(inputs.length ? `更新道路 ${roadId} 的交叉关系` : `清除道路 ${roadId} 的失效交叉关系`, 'crossing-sync', roadId, scenario => {
      const existing = scenario.edits.crossings.filter(crossing => crossing.roadId === roadId);
      const usedIds = new Set(scenario.edits.crossings.map(crossing => crossing.id));
      let nextId = 1;
      const allocateId = (): string => {
        while (usedIds.has(`plan:crossing:${nextId}`)) nextId++;
        const id = `plan:crossing:${nextId++}`;
        usedIds.add(id);
        return id;
      };
      const kept: CrossingIntent[] = [];
      for (const input of inputs) {
        const match = existing.find(crossing => crossing.otherRoadId === input.otherRoadId && Math.hypot(crossing.point.x - input.point.x, crossing.point.z - input.point.z) < 12);
        const mode = input.mode ?? match?.mode ?? (Math.abs(input.y - (input.otherY ?? input.y)) <= 1.2 ? 'at-grade' : 'grade-separated');
        kept.push({
          id: match?.id ?? allocateId(),
          point: { ...input.point }, y: input.y, roadId,
          otherRoadId: input.otherRoadId, otherRoadName: input.otherRoadName,
          mode, intent: input.intent ?? match?.intent,
        });
      }
      scenario.edits.crossings = scenario.edits.crossings.filter(crossing => crossing.roadId !== roadId).concat(kept);
    });
  }

  updateCrossing(crossingId: string, patch: Partial<CrossingIntent>, label = '更新交叉关系'): void {
    this.commit(label, 'crossing-edit', crossingId, scenario => {
      const index = scenario.edits.crossings.findIndex(crossing => crossing.id === crossingId);
      if (index >= 0) scenario.edits.crossings[index] = { ...scenario.edits.crossings[index]!, ...patch, id: crossingId };
    });
  }

  removeCrossing(crossingId: string): void {
    this.commit(`删除交叉意图 ${crossingId}`, 'crossing-delete', crossingId, scenario => {
      scenario.edits.crossings = scenario.edits.crossings.filter(crossing => crossing.id !== crossingId);
    });
  }

  addStreetlight(light: Omit<PlannedStreetlight, 'id'>, label = '新增规划路灯'): string {
    const id = nextPlanId('streetlight', this.scenario);
    this.commit(`${label} ${id}`, 'streetlight-add', id, scenario => { scenario.edits.streetlights.push({ ...light, id }); });
    return id;
  }

  addStreetlights(lights: readonly Omit<PlannedStreetlight, 'id'>[], label = '沿道路批量布设路灯'): string[] {
    if (!lights.length) return [];
    const ids: string[] = [];
    this.commit(`${label}（${lights.length} 盏）`, 'streetlight-batch', undefined, scenario => {
      for (const light of lights) {
        const id = nextPlanId('streetlight', scenario);
        scenario.edits.streetlights.push({ ...light, id });
        ids.push(id);
      }
    });
    return ids;
  }

  updateStreetlight(lightId: string, patch: Partial<PlannedStreetlight>, label = '调整规划路灯'): void {
    this.commit(label, 'streetlight-edit', lightId, scenario => {
      const index = scenario.edits.streetlights.findIndex(light => light.id === lightId);
      if (index >= 0) scenario.edits.streetlights[index] = { ...scenario.edits.streetlights[index]!, ...patch, id: lightId };
    });
  }

  deleteStreetlight(lightId: string): void {
    this.commit(`删除规划路灯 ${lightId}`, 'streetlight-delete', lightId, scenario => {
      scenario.edits.streetlights = scenario.edits.streetlights.filter(light => light.id !== lightId);
    });
  }

  addMarking(marking: Omit<PlannedMarking, 'id'>, label = '新增规划标线'): string {
    const id = nextPlanId('marking', this.scenario);
    this.commit(`${label} ${id}`, 'marking-add', id, scenario => { scenario.edits.markings.push({ ...marking, id }); });
    return id;
  }

  updateMarking(markingId: string, patch: Partial<PlannedMarking>, label = '调整规划标线'): void {
    this.commit(label, 'marking-edit', markingId, scenario => {
      const index = scenario.edits.markings.findIndex(marking => marking.id === markingId);
      if (index >= 0) scenario.edits.markings[index] = { ...scenario.edits.markings[index]!, ...patch, id: markingId };
    });
  }

  deleteMarking(markingId: string): void {
    this.commit(`删除规划标线 ${markingId}`, 'marking-delete', markingId, scenario => {
      scenario.edits.markings = scenario.edits.markings.filter(marking => marking.id !== markingId);
    });
  }

  setSignalEdit(signalId: string, patch: Partial<SignalEdit>, label?: string): void {
    this.commit(label ?? `调整信号灯 ${signalId}`, 'signal-edit', signalId, scenario => {
      scenario.edits.signals[signalId] = { ...(scenario.edits.signals[signalId] ?? {}), ...patch };
    });
  }

  deleteSignal(signalId: string): void {
    this.commit(`规划移除信号灯 ${signalId}`, 'signal-delete', signalId, scenario => {
      if (scenario.edits.addedSignals.some(signal => signal.id === signalId)) {
        scenario.edits.addedSignals = scenario.edits.addedSignals.filter(signal => signal.id !== signalId);
        return;
      }
      delete scenario.edits.signals[signalId];
      if (!scenario.edits.deletedSignals.includes(signalId)) scenario.edits.deletedSignals.push(signalId);
    });
  }

  restoreSignal(signalId: string): void {
    this.commit(`恢复信号灯 ${signalId}`, 'signal-restore', signalId, scenario => {
      scenario.edits.deletedSignals = scenario.edits.deletedSignals.filter(id => id !== signalId);
      delete scenario.edits.signals[signalId];
    });
  }

  createSignal(input: Omit<PlannedSignal, 'id'>): PlannedSignal {
    const id = nextPlanId('signal', this.scenario);
    return { ...input, id };
  }

  addSignal(signal: PlannedSignal): string {
    this.commit(`新增信号灯 ${signal.id}`, 'signal-add', signal.id, scenario => { scenario.edits.addedSignals.push(signal); });
    return signal.id;
  }

  updatePlannedSignal(signalId: string, patch: Partial<PlannedSignal>, label = '调整规划信号灯'): void {
    this.commit(label, 'signal-plan', signalId, scenario => {
      const index = scenario.edits.addedSignals.findIndex(signal => signal.id === signalId);
      if (index >= 0) scenario.edits.addedSignals[index] = { ...scenario.edits.addedSignals[index]!, ...patch, id: signalId };
    });
  }

  setSignEdit(signId: string, patch: Partial<SignEdit>, label?: string): void {
    this.commit(label ?? `调整交通标志 ${signId}`, 'sign-edit', signId, scenario => {
      scenario.edits.signs[signId] = { ...(scenario.edits.signs[signId] ?? {}), ...patch };
    });
  }

  deleteSign(signId: string): void {
    this.commit(`规划移除交通标志 ${signId}`, 'sign-delete', signId, scenario => {
      if (scenario.edits.addedSigns.some(sign => sign.id === signId)) {
        scenario.edits.addedSigns = scenario.edits.addedSigns.filter(sign => sign.id !== signId);
        return;
      }
      delete scenario.edits.signs[signId];
      if (!scenario.edits.deletedSigns.includes(signId)) scenario.edits.deletedSigns.push(signId);
    });
  }

  restoreSign(signId: string): void {
    this.commit(`恢复交通标志 ${signId}`, 'sign-restore', signId, scenario => {
      scenario.edits.deletedSigns = scenario.edits.deletedSigns.filter(id => id !== signId);
      delete scenario.edits.signs[signId];
    });
  }

  createSign(input: Omit<PlannedSign, 'id'>): PlannedSign {
    return { ...input, id: nextPlanId('sign', this.scenario) };
  }

  addSign(sign: PlannedSign): string {
    this.commit(`新增交通标志 ${sign.id}`, 'sign-add', sign.id, scenario => { scenario.edits.addedSigns.push(sign); });
    return sign.id;
  }

  updatePlannedSign(signId: string, patch: Partial<PlannedSign>, label = '调整规划交通标志'): void {
    this.commit(label, 'sign-plan', signId, scenario => {
      const index = scenario.edits.addedSigns.findIndex(sign => sign.id === signId);
      if (index >= 0) scenario.edits.addedSigns[index] = { ...scenario.edits.addedSigns[index]!, ...patch, id: signId };
    });
  }

  addLink(from: RoadEndpoint, to: RoadEndpoint, label?: string): string {
    const id = nextPlanId('link', this.scenario);
    this.commit(label ?? `新增连接 ${from.roadId} ↔ ${to.roadId}`, 'link-add', id, scenario => {
      scenario.edits.links.push({ id, from: { ...from }, to: { ...to } });
    });
    return id;
  }

  deleteLink(linkId: string): void {
    this.commit(`移除规划连接 ${linkId}`, 'link-delete', linkId, scenario => {
      scenario.edits.links = scenario.edits.links.filter(link => link.id !== linkId);
    });
  }

  createAnnotation(kind: Annotation['kind'], points: CityPoint[], text: string, intent: string, target?: Annotation['target']): Annotation {
    return {
      id: nextPlanId('annotation', this.scenario), kind, points: points.map(point => ({ ...point })),
      text, intent, target, color: kind === 'region' ? '#68a9ff' : undefined,
      createdAt: new Date().toISOString(),
    };
  }

  addAnnotation(annotation: Annotation): string {
    this.commit(`新增${annotation.kind === 'region' ? '区域' : '文字'}批注`, 'annotation-add', annotation.id, scenario => { scenario.annotations.push(annotation); });
    return annotation.id;
  }

  updateAnnotation(annotationId: string, patch: Partial<Annotation>, label = '更新批注'): void {
    this.commit(label, 'annotation-edit', annotationId, scenario => {
      const index = scenario.annotations.findIndex(annotation => annotation.id === annotationId);
      if (index >= 0) scenario.annotations[index] = { ...scenario.annotations[index]!, ...patch, id: annotationId };
    });
  }

  deleteAnnotation(annotationId: string): void {
    this.commit(`删除批注 ${annotationId}`, 'annotation-delete', annotationId, scenario => {
      scenario.annotations = scenario.annotations.filter(annotation => annotation.id !== annotationId);
    });
  }

  /** Duplicate for "copy scenario" — caller assigns a new id. */
  static cloneScenario(scenario: Scenario, name: string, id: string): Scenario {
    const copy = structuredClone(scenario);
    copy.id = id; copy.name = name; copy.createdAt = new Date().toISOString(); copy.updatedAt = copy.createdAt;
    copy.log = [{ id: `log:${Date.now().toString(36)}`, at: copy.createdAt, kind: 'scenario-copy', summary: `从方案“${scenario.name}”复制` }];
    return copy;
  }
}

export function newPlannedRoadDraft(points: CityPoint[], editor: PlanningEditor, overrides: Partial<PlannedRoad> = {}): PlannedRoad {
  return editor.createRoad(points, overrides);
}

export function defaultRoadTypeForClass(roadClass: PlannedRoad['roadClass']): RoadType {
  switch (roadClass) {
    case 'expressway': return 'highway';
    case 'arterial': return 'urban_6lane';
    case 'collector': return 'urban_4lane';
    case 'ramp': return 'ramp_1';
    default: return 'urban_2lane';
  }
}

export function defaultPlannedRoadGeometry(points: CityPoint[]): { length: number } {
  return { length: polylineLength(points) };
}

export function emptyPlanningEdits(): PlanningEdits { return EMPTY_EDITS(); }

export function directionLabel(direction: TravelDirection): string {
  return direction === 'two-way' ? '双向' : direction === 'forward' ? '顺向单行' : '逆向单行';
}

export function movementsText(movements: readonly LaneMovement[]): string {
  return movements.length ? movements.join(' / ') : '未指定';
}

export function toCityRoadPreview(planned: PlannedRoad) {
  return plannedRoadToCityRoad(planned);
}
