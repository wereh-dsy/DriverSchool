import type { CityRoad, IntersectionPort, RoadEndpoint } from '../world/city/CityMapData';
import { roadEdges, roadPoints } from '../world/city/geometry';
import { roadFunction } from '../world/city/RoadClassification';
import { resolveSignContent } from '../world/city/RoadSignData';
import { boundsOf, probePolyline, unionBounds } from './SpatialIndex';
import { describeSignContent, junctionContains, projectedJunction, roadNameOf } from './MapDataAdapter';
import { maxGrade, normalizeModes, normalizeStrength, sampleControls } from './PlanningGeometry';
import {
  EMPTY_EDITS, roadStructureLabel, SIGN_TEMPLATE_LABEL, SIGN_TYPE_LABEL,
  type BaseMapModel, type BaseRoad, type Bounds, type ChangeSet, type CityPoint,
  type FieldChange, type GeometryDiff, type ObjectChange,
  type PlannedRoad, type PlannedSign, type PlannedSignal, type PlanningEdits,
  type Projection, type ProjectionStats, type ProbeResult, type ProbeRoad, type RoadEdit, type RoadView,
  type Scenario, type SignalEdit, type SignalView, type SignEdit, type SignFeature, type SignView,
  type ValidationIssue, type ValidationReport, type LevelTag, type OverlapRelation,
} from './types';

const ROAD_EDIT_FIELDS: (keyof RoadEdit)[] = [
  'displayName', 'roadNameId', 'type', 'roadClass', 'laneCount', 'laneWidth',
  'speedLimit', 'travelDirection', 'elevationMode', 'elevation',
];

export function scenarioId(): string {
  return `scenario:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 7)}`;
}

export function createScenario(base: BaseMapModel, name: string, description = ''): Scenario {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1, id: scenarioId(), name, description,
    base: { ...base.meta, loadedAt: now },
    createdAt: now, updatedAt: now,
    edits: EMPTY_EDITS(), annotations: [], log: [],
  };
}

export function cloneEdits(edits: PlanningEdits): PlanningEdits {
  return structuredClone(edits);
}

export function nextPlanId(prefix: 'road' | 'signal' | 'sign' | 'link' | 'annotation' | 'streetlight' | 'marking' | 'crossing' | 'name', scenario: Scenario): string {
  const existing = new Set<string>();
  if (prefix === 'road') {
    for (const id of Object.keys(scenario.edits.roads)) existing.add(id);
    for (const road of scenario.edits.addedRoads) existing.add(road.id);
  } else if (prefix === 'signal') {
    for (const id of Object.keys(scenario.edits.signals)) existing.add(id);
    for (const signal of scenario.edits.addedSignals) existing.add(signal.id);
  } else if (prefix === 'sign') {
    for (const id of Object.keys(scenario.edits.signs)) existing.add(id);
    for (const sign of scenario.edits.addedSigns) existing.add(sign.id);
  } else if (prefix === 'link') {
    for (const link of scenario.edits.links) existing.add(link.id);
  } else if (prefix === 'streetlight') {
    for (const light of scenario.edits.streetlights) existing.add(light.id);
  } else if (prefix === 'marking') {
    for (const marking of scenario.edits.markings) existing.add(marking.id);
  } else if (prefix === 'crossing') {
    for (const crossing of scenario.edits.crossings) existing.add(crossing.id);
  } else if (prefix === 'name') {
    for (const group of scenario.edits.nameGroups ?? []) existing.add(group.id);
  } else {
    for (const annotation of scenario.annotations) existing.add(annotation.id);
  }
  let index = 1;
  while (existing.has(`plan:${prefix}:${index}`)) index++;
  return `plan:${prefix}:${index}`;
}

function roadViewFromBase(baseRoad: BaseRoad, edit: RoadEdit | undefined, map: BaseMapModel['map']): RoadView {
  const effective: CityRoad = { ...(edit?.native ?? baseRoad.road) };
  let geometryChanged = false;
  if (edit) {
    if (edit.displayName !== undefined) effective.displayName = edit.displayName;
    if (edit.roadNameId !== undefined) effective.roadNameId = edit.roadNameId || undefined;
    if (edit.type !== undefined) effective.type = edit.type;
    if (edit.roadClass !== undefined) effective.roadClass = edit.roadClass;
    if (edit.laneCount !== undefined) effective.laneCount = edit.laneCount;
    if (edit.laneWidth !== undefined) effective.laneWidth = edit.laneWidth;
    if (edit.speedLimit !== undefined) effective.speedLimit = edit.speedLimit;
    if (edit.travelDirection !== undefined) effective.travelDirection = edit.travelDirection;
    if (edit.elevationMode !== undefined) effective.elevationMode = edit.elevationMode;
    if (edit.elevation !== undefined) effective.elevation = edit.elevation;
    if (edit.centerline !== undefined) geometryChanged = true;
    if (edit.controls !== undefined) geometryChanged = true;
  }
  const controlSource = edit?.controls ?? edit?.centerline ?? effective.centerline;
  const controls = controlSource.map(point => ({ x: point.x, y: point.y ?? 0, z: point.z }));
  const nodeModes = normalizeModes(controls, edit?.nodeModes);
  const curveStrength = normalizeStrength(controls, edit?.curveStrength);
  const hasSmooth = nodeModes.some(mode => mode === 'smooth');
  const needsResample = !!edit?.native || geometryChanged || hasSmooth || edit?.elevationMode !== undefined || edit?.elevation !== undefined;
  let points = needsResample
    ? (geometryChanged || hasSmooth ? sampleControls(controls, nodeModes, curveStrength) : roadPoints(effective))
    : baseRoad.points;
  if (edit?.elevationMode !== undefined && edit.elevationMode !== 'custom') {
    points = points.map(point => ({ ...point, y: edit.elevation ?? (edit.elevationMode === 'elevated' ? 6 : 0) }));
  }
  if (needsResample) effective.centerline = points.map(point => ({ ...point }));
  const edges = roadEdges(effective);
  const naming = roadNameOf(effective, map);
  const changedFields = edit ? ROAD_EDIT_FIELDS.filter(field => edit[field] !== undefined) : [];
  if (edit?.centerline || edit?.controls) changedFields.push('centerline');
  if (edit?.nodeModes) changedFields.push('nodeModes');
  return {
    id: baseRoad.road.id, baseId: baseRoad.road.id, source: 'base', road: effective,
    points, controls, nodeModes, curveStrength, snaps: edit?.snaps,
    width: edges.width, half: Math.max(edges.left, edges.right, edges.width / 2),
    length: polylineLength(points), name: naming.name, routeNumber: naming.routeNumber, nameId: effective.roadNameId,
    named: naming.named, fn: roadFunction(effective), bounds: boundsOf(points),
    groupKey: effective.roadNameId ? `name:${effective.roadNameId}` : `road:${baseRoad.road.id}`,
    status: edit ? 'modified' : 'unchanged', changedFields, geometryChanged: !!edit?.native || geometryChanged || hasSmooth,
    intent: edit?.intent,
    startJunctionId: baseRoad.startJunctionId, endJunctionId: baseRoad.endJunctionId,
    endpointNodeStart: baseRoad.endpointNodeStart, endpointNodeEnd: baseRoad.endpointNodeEnd,
    structureLabel: roadStructureLabel(effective),
  };
}

export function plannedRoadPoints(planned: PlannedRoad): CityPoint[] {
  const controls = planned.centerline.map(point => ({ x: point.x, y: point.y ?? 0, z: point.z }));
  const modes = normalizeModes(controls, planned.nodeModes);
  const strength = normalizeStrength(controls, planned.curveStrength);
  let points = sampleControls(controls, modes, strength);
  if (planned.elevationMode !== 'custom') points = points.map(point => ({ ...point, y: planned.elevation ?? 0 }));
  return points;
}

export function plannedRoadToCityRoad(planned: PlannedRoad, sampled?: readonly CityPoint[]): CityRoad {
  const road: CityRoad = {
    ...planned.native,
    id: planned.id,
    type: planned.type,
    centerline: (sampled ?? plannedRoadPoints(planned)).map(p => ({ x: p.x, y: p.y ?? 0, z: p.z })),
    curve: 'polyline',
    laneCount: planned.laneCount,
    laneWidth: planned.laneWidth,
    travelDirection: planned.travelDirection,
    speedLimit: planned.speedLimit,
    roadClass: planned.roadClass,
    displayName: planned.displayName || undefined,
    roadNameId: planned.roadNameId,
    elevationMode: planned.elevationMode,
    shoulders: planned.shoulders ?? { left: 0, right: 0 },
    sidewalk: planned.sidewalk === undefined ? undefined : { enabled: planned.sidewalk, width: 2 },
    markings: planned.markings,
  };
  if (planned.elevationMode !== 'custom') road.elevation = planned.elevation ?? 0;
  return road;
}

function roadViewFromPlanned(planned: PlannedRoad, map: BaseMapModel['map']): RoadView {
  const controls = planned.centerline.map(point => ({ x: point.x, y: point.y ?? 0, z: point.z }));
  const nodeModes = normalizeModes(controls, planned.nodeModes);
  const curveStrength = normalizeStrength(controls, planned.curveStrength);
  const points = plannedRoadPoints(planned);
  const road = plannedRoadToCityRoad(planned, points);
  const edges = roadEdges(road);
  const naming = roadNameOf(road, map);
  return {
    id: planned.id, planId: planned.id, source: 'added', road, points, controls, nodeModes, curveStrength, snaps: planned.snaps,
    width: edges.width, half: Math.max(edges.left, edges.right, edges.width / 2),
    length: polylineLength(points), name: naming.name, routeNumber: naming.routeNumber, nameId: planned.roadNameId,
    named: naming.named, fn: roadFunction(road), bounds: boundsOf(points),
    groupKey: planned.roadNameId ? `name:${planned.roadNameId}` : `road:${planned.id}`,
    status: 'added', changedFields: [], geometryChanged: true,
    geometryStatus: planned.geometryStatus, intent: planned.intent,
    structureLabel: roadStructureLabel(road),
  };
}

export function polylineLength(points: readonly CityPoint[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.z - points[i - 1]!.z);
  return length;
}

function applySignalEdit(feature: SignalView, edit: SignalEdit | undefined): SignalView {
  if (!edit) return feature;
  return {
    ...feature,
    ...edit.native,
    position: edit.position ? { ...edit.position } : feature.position,
    heading: edit.heading ?? feature.heading,
    headHeight: edit.headHeight ?? feature.headHeight,
    laneCount: edit.laneCount ?? feature.laneCount,
    movements: edit.movements ? [...edit.movements] : feature.movements,
    status: 'modified', edit,
  };
}

function appliedSignEdit(feature: SignView, edit: SignEdit | undefined, map: BaseMapModel['map']): SignView {
  if (!edit) return feature;
  const sign = {
    ...feature.sign,
    ...edit.native,
    ...(edit.type !== undefined ? { type: edit.type } : {}),
    ...(edit.size !== undefined ? { size: edit.size } : {}),
    ...(edit.template !== undefined ? { template: edit.template } : {}),
    ...(edit.heading !== undefined ? { heading: edit.heading } : {}),
    ...(edit.position !== undefined ? { position: { ...edit.position } } : {}),
    ...(edit.speedLimitKmh !== undefined ? { speedLimitKmh: edit.speedLimitKmh } : {}),
  };
  return {
    ...feature, sign,
    position: edit.position ? { ...edit.position } : feature.position,
    heading: edit.heading ?? feature.heading,
    contentText: edit.text ?? (edit.native ? describeSignContent(resolveSignContent(sign, map.roadNames ?? {})) : feature.contentText),
    status: 'modified', edit,
  };
}

export function plannedSignalFeature(planned: PlannedSignal, base: BaseMapModel): SignalView {
  const junction = planned.junctionId ? base.junctionById.get(planned.junctionId) : undefined;
  const road = planned.roadId ? base.roadById.get(planned.roadId) : undefined;
  return {
    id: planned.id, junctionId: planned.junctionId ?? '', roadId: planned.roadId ?? '', port: planned.port ?? 'north',
    position: { ...planned.position }, heading: planned.heading, headHeight: planned.headHeight,
    derived: false, profile: planned.native?.profile ?? 'standard', controlAxis: planned.native?.controlAxis ?? (Math.abs(Math.sin(planned.heading)) >= Math.abs(Math.cos(planned.heading)) ? 'east-west' : 'north-south'),
    laneCount: planned.laneCount ?? 0, movements: planned.movements ?? [], junctionName: junction?.junction.id ?? '',
    roadName: road?.name || road?.road.id || '', status: 'added', source: 'added', planId: planned.id,
  };
}

export function plannedSignFeature(planned: PlannedSign, base: BaseMapModel): SignView {
  const road = base.roadById.get(planned.roadId);
  const sign: SignFeature['sign'] = {
    ...planned.native,
    id: planned.id, type: planned.type, template: planned.template, size: planned.size, roadId: planned.roadId,
    position: { ...planned.position }, heading: planned.heading, laneDirection: planned.native?.laneDirection ?? 'forward',
    destinations: planned.destinations ?? [], language: planned.native?.language ?? 'zh-CN',
    ...(planned.speedLimitKmh !== undefined ? { speedLimitKmh: planned.speedLimitKmh } : {}),
  };
  const text = planned.text?.trim();
  return {
    id: planned.id, sign, position: { ...planned.position }, heading: planned.heading, roadId: planned.roadId,
    roadName: road?.name || road?.road.id || '', contentText: text || `${SIGN_TEMPLATE_LABEL[planned.template]} · ${SIGN_TYPE_LABEL[planned.type]}`,
    status: 'added', source: 'added', planId: planned.id,
  };
}

export function buildProjection(base: BaseMapModel, scenario: Scenario): Projection {
  const edits = scenario.edits;
  const namedMap = { ...base.map, roadNames: Object.fromEntries(Object.entries({ ...base.map.roadNames, ...edits.roadNames }).filter(([id]) => !edits.deletedRoadNames?.includes(id))) };
  const deleted = new Set(edits.deletedRoads);
  const deletedJunctionIds = new Set(edits.deletedJunctions ?? []);
  const roads: RoadView[] = [];
  const deletedRoads: RoadView[] = [];
  const roadById = new Map<string, RoadView>();
  for (const baseRoad of base.roads) {
    if (deleted.has(baseRoad.road.id)) {
      const ghost = roadViewFromBase(baseRoad, undefined, namedMap);
      ghost.status = 'deleted';
      deletedRoads.push(ghost);
      continue;
    }
    const view = roadViewFromBase(baseRoad, edits.roads[baseRoad.road.id], namedMap);
    roads.push(view);
    roadById.set(view.id, view);
  }
  for (const planned of edits.addedRoads) {
    if (roadById.has(planned.id)) continue;
    const view = roadViewFromPlanned(planned, namedMap);
    roads.push(view);
    roadById.set(view.id, view);
  }

  // Road names are macro data applied to every listed segment; segment
  // specifications (lanes, width, speed, elevation) remain independent.
  const nameByRoad = new Map<string, { groupId: string; name: string }>();
  for (const group of edits.nameGroups ?? []) {
    for (const roadId of group.roadIds) if (roadById.has(roadId)) nameByRoad.set(roadId, { groupId: group.id, name: group.name });
  }
  if (nameByRoad.size) for (const road of roads) {
    const named = nameByRoad.get(road.id);
    if (!named) continue;
    road.name = named.name;
    road.named = true;
    road.road = { ...road.road, displayName: named.name };
    if (road.source === 'base' && road.status === 'unchanged') {
      road.status = 'modified';
      road.changedFields = [...road.changedFields, 'roadNameGroup'];
    }
  }

  const deletedSignalIds = new Set(edits.deletedSignals);
  const signals: SignalView[] = [];
  const signalById = new Map<string, SignalView>();
  for (const baseSignal of base.signals) {
    if (deletedJunctionIds.has(baseSignal.junctionId)) continue;
    let view: SignalView = { ...baseSignal, status: 'unchanged', source: 'derived' };
    if (deletedSignalIds.has(baseSignal.id)) view = { ...view, status: 'deleted' };
    else view = applySignalEdit(view, edits.signals[baseSignal.id]);
    signals.push(view);
    signalById.set(view.id, view);
  }
  for (const planned of edits.addedSignals) {
    if (signalById.has(planned.id)) continue;
    if (planned.junctionId && deletedJunctionIds.has(planned.junctionId)) continue;
    const view = plannedSignalFeature(planned, base);
    signals.push(view);
    signalById.set(view.id, view);
  }

  const deletedSignIds = new Set(edits.deletedSigns);
  const signs: SignView[] = [];
  const signById = new Map<string, SignView>();
  for (const baseSign of base.signs) {
    let view: SignView = { ...baseSign, status: 'unchanged', source: 'base' };
    const edit = edits.signs[baseSign.id];
    if (deletedSignIds.has(baseSign.id)) view = { ...view, status: 'deleted' };
    else if (edit) view = appliedSignEdit(view, edit, namedMap);
    signs.push(view);
    signById.set(view.id, view);
  }
  for (const planned of edits.addedSigns) {
    if (signById.has(planned.id)) continue;
    const view = plannedSignFeature(planned, base);
    signs.push(view);
    signById.set(view.id, view);
  }

  const streetlights = edits.streetlights.map(light => ({ ...light, position: { ...light.position } }));
  const streetlightById = new Map(streetlights.map(light => [light.id, light]));
  const markings = edits.markings.map(marking => ({ ...marking, position: { ...marking.position } }));
  const markingById = new Map(markings.map(marking => [marking.id, marking]));
  const crossings = edits.crossings.map(crossing => ({ ...crossing, point: { ...crossing.point } }));
  const crossingById = new Map(crossings.map(crossing => [crossing.id, crossing]));

  const junctions = base.junctions.filter(junction => !deletedJunctionIds.has(junction.junction.id)).map(j => edits.junctions?.[j.junction.id] ? projectedJunction(edits.junctions[j.junction.id]!, id => roadById.get(id)?.name ?? id) : j);
  for (const [id, junction] of Object.entries(edits.junctions ?? {})) if (!base.junctionById.has(id) && !deletedJunctionIds.has(id)) junctions.push(projectedJunction(junction, roadId => roadById.get(roadId)?.name ?? roadId));
  const junctionById = new Map(junctions.map(junction => [junction.junction.id, junction]));
  if (nameByRoad.size) {
    for (const signal of signals) {
      const named = nameByRoad.get(signal.roadId);
      if (named) signal.roadName = named.name;
    }
    for (const sign of signs) {
      const named = nameByRoad.get(sign.roadId);
      if (named) sign.roadName = named.name;
    }
  }
  let bounds: Bounds | undefined;
  for (const road of roads) bounds = unionBounds(bounds, road.bounds);
  for (const light of streetlights) bounds = unionBounds(bounds, { minX: light.position.x, maxX: light.position.x, minZ: light.position.z, maxZ: light.position.z });
  const stats: ProjectionStats = {
    baseRoads: base.roads.length,
    plannedRoads: roads.length,
    roadsAdded: roads.filter(r => r.status === 'added').length,
    roadsModified: roads.filter(r => r.status === 'modified').length,
    roadsDeleted: deletedRoads.length,
    signals: signals.filter(s => s.status !== 'deleted').length,
    signalsAdded: signals.filter(s => s.status === 'added').length,
    signalsModified: signals.filter(s => s.status === 'modified').length,
    signalsDeleted: signals.filter(s => s.status === 'deleted').length,
    signs: signs.filter(s => s.status !== 'deleted').length,
    signsAdded: signs.filter(s => s.status === 'added').length,
    signsModified: signs.filter(s => s.status === 'modified').length,
    signsDeleted: signs.filter(s => s.status === 'deleted').length,
    crossings: crossings.length,
    markings: markings.length,
    streetlights: streetlights.length,
    annotations: scenario.annotations.length,
  };
  return {
    scenario, roads, roadById, deletedRoads, junctions, junctionById,
    signals, signalById, signs, signById, baseStreetlights: [...new Map([...base.streetlights.filter(l => !edits.deletedObjects?.includes(l.id)).map(l => { const o = edits.objects?.[l.id]; return o ? { ...l, position: o.position, rotation: o.rotation } : l; }), ...Object.values(edits.objects ?? {}).filter(o => o.prefabId.startsWith('streetlight') && !base.streetlightById.has(o.id)).map(o => ({ id: o.id, prefabId: o.prefabId, position: o.position, rotation: o.rotation, label: o.label }))].map(l => [l.id, l])).values()],
    streetlights, streetlightById, markings, markingById, crossings, crossingById,
    annotations: scenario.annotations,
    bounds: bounds ?? base.bounds, stats,
  };
}

interface JunctionLinkedRoad { road: { id: string }; startJunctionId?: string; endJunctionId?: string }

function sharedJunctions(a: JunctionLinkedRoad, b: JunctionLinkedRoad): string[] {
  const junctions: string[] = [];
  for (const id of [a.startJunctionId, a.endJunctionId]) if (id && (id === b.startJunctionId || id === b.endJunctionId)) junctions.push(id);
  return junctions;
}

function linked(base: BaseMapModel, a: JunctionLinkedRoad, b: JunctionLinkedRoad): boolean {
  return base.links.some(link =>
    (link.from.roadId === a.road.id && link.to.roadId === b.road.id) || (link.from.roadId === b.road.id && link.to.roadId === a.road.id));
}

export function overlapRelation(base: BaseMapModel, a: { roadId: string; y: number }, b: { roadId: string; y: number }): OverlapRelation {
  const roadA = base.roadById.get(a.roadId), roadB = base.roadById.get(b.roadId);
  if (!roadA || !roadB) return 'same-level-unconfirmed';
  const delta = Math.abs(a.y - b.y);
  const junction = sharedJunctions(roadA, roadB).length > 0;
  const linkedEnds = linked(base, roadA, roadB);
  if (junction) return delta <= 1 ? 'at-grade-crossing' : 'linked-separated';
  if (linkedEnds) return delta <= 1 ? 'linked-at-grade' : 'linked-separated';
  if (delta <= 0.75) return 'same-level-unconfirmed';
  return 'grade-separated';
}

function levelTag(road: RoadView | undefined, y: number, minY: number, maxY: number, count: number): LevelTag {
  const enclosure = road?.road.structure?.enclosure;
  if (enclosure) return '下层';
  if (count > 1) {
    if (y - minY >= 1.5 && maxY - y <= 0.75) return '上层';
    if (y - minY >= 1.5) return '中层';
    if (y - minY <= 0.75) return '地面';
    return '待确认';
  }
  if ((road?.road.elevationMode === 'elevated') && y >= 2) return '上层';
  if (Math.abs(y) <= 1.5) return '地面';
  return '待确认';
}

/** All roads (and the junction, if any) whose actual pavement covers a point. */
export function probeAt(base: BaseMapModel, projection: Projection, x: number, z: number): ProbeResult {
  const found = new Map<string, { y: number; lateral: number }>();
  const test = (road: RoadView) => {
    const probe = probePolyline(road.points, x, z);
    if (!probe || probe.distance > road.half + 0.25) return;
    if (!found.has(road.id)) found.set(road.id, { y: probe.y, lateral: probe.lateral });
  };
  for (const ordinal of base.index.candidates(x, z)) {
    const baseRoad = base.roads[ordinal];
    if (!baseRoad) continue;
    const view = projection.roadById.get(baseRoad.road.id);
    if (!view || view.status === 'deleted') continue;
    const probe = probePolyline(view.points, x, z);
    if (!probe || probe.distance > view.half + 0.25) continue;
    found.set(view.id, { y: probe.y, lateral: probe.lateral });
  }
  // Rewritten and new geometry is not part of the base index.
  for (const road of projection.roads) if (road.status === 'added' || road.geometryChanged) test(road);

  const roads: ProbeRoad[] = [];
  const entries = [...found.entries()].sort((a, b) => b[1].y - a[1].y);
  const minY = entries.length ? Math.min(...entries.map(entry => entry[1].y)) : 0;
  const maxY = entries.length ? Math.max(...entries.map(entry => entry[1].y)) : 0;
  for (const [roadId, entry] of entries) {
    const view = projection.roadById.get(roadId);
    roads.push({
      roadId, y: entry.y, lateral: entry.lateral, levelIndex: 0,
      levelTag: levelTag(view, entry.y, minY, maxY, entries.length),
      elevationDelta: entry.y - minY, relation: 'only',
    });
  }
  for (const road of roads) {
    let relation: OverlapRelation | 'only' = 'only';
    let bestPriority = -1;
    for (const other of roads) {
      if (other === road) continue;
      let candidate = overlapRelation(base, road, other);
      if (candidate === 'same-level-unconfirmed') {
        const viewA = projection.roadById.get(road.roadId), viewB = projection.roadById.get(other.roadId);
        if (viewA?.source === 'added' || viewB?.source === 'added') {
          const delta = Math.abs(road.y - other.y);
          const plannedLink = projection.scenario.edits.links.some(link =>
            (link.from.roadId === road.roadId && link.to.roadId === other.roadId) || (link.to.roadId === road.roadId && link.from.roadId === other.roadId));
          if (plannedLink) candidate = delta <= 1 ? 'linked-at-grade' : 'linked-separated';
          else if (delta > 0.75) candidate = 'grade-separated';
        }
      }
      const priority = candidate === 'at-grade-crossing' ? 5 : candidate === 'linked-at-grade' ? 4
        : candidate === 'linked-separated' ? 3 : candidate === 'grade-separated' ? 2 : 1;
      if (priority > bestPriority) { bestPriority = priority; relation = candidate; }
    }
    road.relation = relation;
    road.levelIndex = roads.length - 1 - roads.indexOf(road);
  }

  let junctionId: string | undefined, junctionY: number | undefined;
  for (const junction of projection.junctions) {
    if (x < junction.bounds.minX - 1 || x > junction.bounds.maxX + 1 || z < junction.bounds.minZ - 1 || z > junction.bounds.maxZ + 1) continue;
    if (!junctionContains(junction, x, z, 0.2)) continue;
    junctionId = junction.junction.id;
    junctionY = junction.junction.position.y ?? 0;
    break;
  }

  const warnings: string[] = [];
  if (roads.length > 1) {
    const unconfirmed = roads.filter(road => road.relation === 'same-level-unconfirmed');
    if (unconfirmed.length) warnings.push('同层投影重叠但未发现显式连接，层级关系待确认。');
    if (roads.some(road => road.relation === 'grade-separated')) warnings.push('存在立体叠交道路，二维投影交汇不代表连通。');
  }
  if (roads.some(road => road.levelTag === '待确认')) warnings.push('部分道路缺少明确的层级依据，已标记为待确认。');
  return { x, z, roads, junctionId, junctionY, warnings };
}

export interface RoadConnectionSummary {
  junctionId: string;
  port: IntersectionPort;
  end: 'start' | 'end';
  junctionType: string;
  position: CityPoint;
  roadIds: string[];
}

export function roadConnections(base: BaseMapModel, roadId: string): RoadConnectionSummary[] {
  const result: RoadConnectionSummary[] = [];
  for (const junction of base.junctions) {
    const connection = junction.junction.connections.find(item => item.roadId === roadId);
    if (!connection) continue;
    result.push({
      junctionId: junction.junction.id, port: connection.port, end: connection.end,
      junctionType: junction.junction.type, position: junction.junction.position,
      roadIds: junction.junction.connections.map(item => item.roadId),
    });
  }
  return result;
}

export interface RoadChain {
  groupKey: string;
  name: string;
  roadIds: string[];
  segments: RoadView[];
  totalLength: number;
  junctions: string[];
  connectedTo: string[];
}

/** Whole-road view: named corridors group by roadNameId; unnamed segments follow
 * only explicit links or merged endpoint nodes so a junction never absorbs an
 * entire unnamed street network. */
export function roadChain(base: BaseMapModel, projection: Projection, roadId: string): RoadChain | undefined {
  const start = projection.roadById.get(roadId);
  if (!start) return undefined;
  const named = !!start.road.roadNameId;
  const group = named ? (base.roadGroups.get(start.groupKey) ?? []) : base.roads.filter(road => !road.road.roadNameId);
  const allowed = new Set(group.map(road => road.road.id));
  const adjacency = new Map<string, Set<string>>();
  for (const road of group) {
    const id = road.road.id;
    const set = adjacency.get(id) ?? new Set<string>();
    adjacency.set(id, set);
    for (const other of group) {
      if (other.road.id === id) continue;
      const sharedJunction = road.startJunctionId && (road.startJunctionId === other.startJunctionId || road.startJunctionId === other.endJunctionId)
        || road.endJunctionId && (road.endJunctionId === other.startJunctionId || road.endJunctionId === other.endJunctionId);
      const sharedNode = road.endpointNodeStart && (road.endpointNodeStart === other.endpointNodeStart || road.endpointNodeStart === other.endpointNodeEnd)
        || road.endpointNodeEnd && (road.endpointNodeEnd === other.endpointNodeStart || road.endpointNodeEnd === other.endpointNodeEnd);
      const linked = base.links.some(link => (link.from.roadId === id && link.to.roadId === other.road.id) || (link.to.roadId === id && link.from.roadId === other.road.id));
      if (linked || sharedNode || (named && sharedJunction)) {
        set.add(other.road.id);
        const otherSet = adjacency.get(other.road.id) ?? new Set<string>();
        otherSet.add(id);
        adjacency.set(other.road.id, otherSet);
      }
    }
  }
  const order: string[] = [];
  const seen = new Set<string>();
  const queue = [roadId];
  while (queue.length) {
    const current = queue.shift()!;
    if (seen.has(current) || !allowed.has(current)) continue;
    seen.add(current); order.push(current);
    for (const next of adjacency.get(current) ?? []) if (!seen.has(next)) queue.push(next);
  }
  const segments = order.map(id => projection.roadById.get(id)).filter((road): road is RoadView => !!road);
  const junctions = new Set<string>();
  for (const segment of segments) {
    if (segment.startJunctionId) junctions.add(segment.startJunctionId);
    if (segment.endJunctionId) junctions.add(segment.endJunctionId);
  }
  const connectedTo = new Set<string>();
  for (const segment of segments) {
    for (const link of base.links) {
      if (link.from.roadId === segment.id) connectedTo.add(link.to.roadId);
      if (link.to.roadId === segment.id) connectedTo.add(link.from.roadId);
    }
  }
  return {
    groupKey: start.groupKey, name: start.name || start.id, roadIds: order, segments,
    totalLength: segments.reduce((sum, segment) => sum + segment.length, 0),
    junctions: [...junctions], connectedTo: [...connectedTo],
  };
}

export function geometryDiff(original: readonly CityPoint[], planned: readonly CityPoint[]): GeometryDiff {
  const movedNodes: { index: number; from: CityPoint; to: CityPoint }[] = [];
  const common = Math.min(original.length, planned.length);
  for (let i = 0; i < common; i++) {
    const a = original[i]!, b = planned[i]!;
    if (Math.hypot(a.x - b.x, a.z - b.z, (a.y ?? 0) - (b.y ?? 0)) > 0.01) movedNodes.push({ index: i, from: { ...a }, to: { ...b } });
  }
  return {
    changed: movedNodes.length > 0 || original.length !== planned.length,
    originalPointCount: original.length, plannedPointCount: planned.length,
    movedNodes, addedNodes: Math.max(0, planned.length - original.length),
    removedNodes: Math.max(0, original.length - planned.length),
    original: original.map(p => ({ ...p })), planned: planned.map(p => ({ ...p })),
  };
}

function changedFieldList(original: Record<string, unknown>, planned: Record<string, unknown>, fields: string[]): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const field of fields) {
    const before = original[field], after = planned[field];
    if (JSON.stringify(before) !== JSON.stringify(after)) changes.push({ field, from: before, to: after });
  }
  return changes;
}

function roadRelated(base: BaseMapModel, roadId: string): ObjectChange['related'] {
  const junctionIds = new Set<string>();
  const signIds = base.signs.filter(sign => sign.roadId === roadId).map(sign => sign.id);
  const signalIds = base.signals.filter(signal => signal.roadId === roadId).map(signal => signal.id);
  for (const junction of base.junctions) if (junction.junction.connections.some(connection => connection.roadId === roadId)) junctionIds.add(junction.junction.id);
  return { roadIds: [roadId], junctionIds: [...junctionIds], signIds, signalIds };
}

export function computeChanges(base: BaseMapModel, projection: Projection): ChangeSet {
  const scenario = projection.scenario;
  const edits = scenario.edits;
  const roads: ObjectChange[] = [], signals: ObjectChange[] = [], signs: ObjectChange[] = [], links: ObjectChange[] = [];
  const crossings: ObjectChange[] = [], markings: ObjectChange[] = [], streetlights: ObjectChange[] = [];
  const junctions: ObjectChange[] = [], roadNames: ObjectChange[] = [];
  for (const junctionId of edits.deletedJunctions ?? []) {
    const junction = base.junctionById.get(junctionId);
    if (!junction) continue;
    junctions.push({
      kind: 'junction', op: 'delete', id: junctionId, label: `路口 ${junctionId}`,
      original: junction.junction, fields: [], related: { roadIds: junction.junction.connections.map(connection => connection.roadId) },
    });
  }
  for (const group of edits.nameGroups ?? []) {
    const relatedRoads = group.roadIds.filter(id => projection.roadById.has(id));
    if (!relatedRoads.length) continue;
    roadNames.push({
      kind: 'roadName', op: 'modify', id: group.id, label: group.name,
      intent: group.intent ?? '将整条连续道路统一命名；各路段限速、车道和宽度保持独立。',
      planned: group, fields: [], related: { roadIds: relatedRoads },
    });
  }
  for (const baseRoad of base.roads) {
    const view = projection.roadById.get(baseRoad.road.id);
    const edit = edits.roads[baseRoad.road.id];
    if (!view) {
      roads.push({
        kind: 'road', op: 'delete', id: baseRoad.road.id, label: baseRoad.name || baseRoad.road.id,
        original: baseRoad.road, fields: [], related: roadRelated(base, baseRoad.road.id),
      });
      continue;
    }
    if (!edit) continue;
    const original = baseRoad.road;
    const planned = view.road;
    const fields = changedFieldList(original as unknown as Record<string, unknown>, planned as unknown as Record<string, unknown>, ROAD_EDIT_FIELDS as string[]);
    const diff = (edit.native || edit.centerline || edit.controls) ? geometryDiff(baseRoad.road.centerline, view.controls) : undefined;
    if (edit.native) fields.push(...changedFieldList(original as unknown as Record<string, unknown>, planned as unknown as Record<string, unknown>, Object.keys(edit.native).filter(key => !ROAD_EDIT_FIELDS.includes(key as keyof RoadEdit))));
    if (edit.nodeModes?.some(mode => mode === 'smooth')) fields.push({ field: 'curve', from: 'polyline', to: 'smooth' });
    roads.push({
      kind: 'road', op: 'modify', id: original.id, label: view.name || original.id, intent: edit.intent,
      original, planned, fields, geometry: diff, related: roadRelated(base, original.id),
    });
  }
  for (const planned of edits.addedRoads) {
    const view = projection.roadById.get(planned.id);
    if (!view) continue;
    roads.push({
      kind: 'road', op: 'add', id: planned.id, label: planned.displayName || planned.id, intent: planned.intent,
      planned: view.road, fields: [], related: { roadIds: [planned.id] },
      geometry: geometryDiff([], view.points),
    });
  }

  const deletedSignals = new Set(edits.deletedSignals);
  for (const baseSignal of base.signals) {
    const view = projection.signalById.get(baseSignal.id);
    if (!view) continue;
    if (deletedSignals.has(baseSignal.id)) {
      signals.push({
        kind: 'signal', op: 'delete', id: baseSignal.id, label: `${baseSignal.junctionId}/${baseSignal.port}`,
        original: baseSignal, fields: [], related: { junctionIds: [baseSignal.junctionId], roadIds: [baseSignal.roadId] },
      });
    } else if (view.status === 'modified' && view.edit) {
      signals.push({
        kind: 'signal', op: 'modify', id: baseSignal.id, label: `${baseSignal.junctionId}/${baseSignal.port}`, intent: view.edit.intent,
        original: baseSignal, planned: view,
        fields: changedFieldList(baseSignal as unknown as Record<string, unknown>, view as unknown as Record<string, unknown>, ['position', 'heading', 'headHeight', 'laneCount', 'movements']),
        related: { junctionIds: [baseSignal.junctionId], roadIds: [baseSignal.roadId] },
      });
    }
  }
  for (const planned of edits.addedSignals) {
    const view = projection.signalById.get(planned.id);
    if (!view) continue;
    signals.push({
      kind: 'signal', op: 'add', id: planned.id, label: `${planned.junctionId ?? '独立'} / ${planned.roadId ?? '未关联'}`,
      intent: planned.intent, planned: view, fields: [],
      related: { junctionIds: planned.junctionId ? [planned.junctionId] : [], roadIds: planned.roadId ? [planned.roadId] : [] },
    });
  }

  const deletedSigns = new Set(edits.deletedSigns);
  for (const baseSign of base.signs) {
    const view = projection.signById.get(baseSign.id);
    if (!view) continue;
    if (deletedSigns.has(baseSign.id)) {
      signs.push({
        kind: 'sign', op: 'delete', id: baseSign.id, label: baseSign.contentText, original: baseSign,
        fields: [], related: { roadIds: [baseSign.roadId] },
      });
    } else if (view.status === 'modified' && view.edit) {
      signs.push({
        kind: 'sign', op: 'modify', id: baseSign.id, label: baseSign.contentText, intent: view.edit.intent,
        original: baseSign, planned: view,
        fields: changedFieldList(baseSign as unknown as Record<string, unknown>, view as unknown as Record<string, unknown>, ['position', 'heading', 'contentText', 'sign']),
        related: { roadIds: [baseSign.roadId] },
      });
    }
  }
  for (const planned of edits.addedSigns) {
    const view = projection.signById.get(planned.id);
    if (!view) continue;
    signs.push({
      kind: 'sign', op: 'add', id: planned.id, label: view.contentText, intent: planned.intent,
      planned: view, fields: [], related: { roadIds: planned.roadId ? [planned.roadId] : [] },
    });
  }

  for (const planned of edits.links) {
    links.push({
      kind: 'link', op: 'add', id: planned.id, label: `${planned.from.roadId}:${planned.from.end} ↔ ${planned.to.roadId}:${planned.to.end}`,
      intent: planned.intent, planned, fields: [], related: { linkFrom: planned.from, linkTo: planned.to },
    });
  }
  for (const crossing of edits.crossings) {
    crossings.push({
      kind: 'crossing', op: 'add', id: crossing.id,
      label: crossing.mode === 'at-grade' ? '平面交叉意图' : crossing.mode === 'grade-separated' ? '空间交叉（不连接）' : '交叉形式待 Agent 判断',
      intent: crossing.intent ?? (crossing.mode === 'at-grade' ? '需要建立平面路口节点（可能需拆分既有道路）' : crossing.mode === 'grade-separated' ? '保持立交，不建立道路连接' : '交叉形式交由 Agent 判断'),
      planned: crossing, fields: [],
      related: { roadIds: [crossing.roadId, crossing.otherRoadId].filter((id): id is string => !!id) },
    });
  }
  for (const marking of edits.markings) {
    markings.push({
      kind: 'marking', op: 'add', id: marking.id, label: `${marking.kind} @ ${marking.roadId ?? '独立位置'}`,
      intent: marking.intent, planned: marking, fields: [], related: marking.roadId ? { roadIds: [marking.roadId] } : {},
    });
  }
  for (const light of edits.streetlights) {
    streetlights.push({
      kind: 'streetlight', op: 'add', id: light.id, label: `路灯 @ ${light.roadId ?? '独立位置'}`,
      intent: light.intent, planned: light, fields: [], related: light.roadId ? { roadIds: [light.roadId] } : {},
    });
  }

  return {
    roads, signals, signs, links, crossings, markings, streetlights, junctions, roadNames, annotations: scenario.annotations,
    summary: {
      roadsAdded: roads.filter(change => change.op === 'add').length,
      roadsModified: roads.filter(change => change.op === 'modify').length,
      roadsDeleted: roads.filter(change => change.op === 'delete').length,
      signalsAdded: signals.filter(change => change.op === 'add').length,
      signalsModified: signals.filter(change => change.op === 'modify').length,
      signalsDeleted: signals.filter(change => change.op === 'delete').length,
      signsAdded: signs.filter(change => change.op === 'add').length,
      signsModified: signs.filter(change => change.op === 'modify').length,
      signsDeleted: signs.filter(change => change.op === 'delete').length,
      linksAdded: links.length,
      crossingsAdded: crossings.length,
      markingsAdded: markings.length,
      streetlightsAdded: streetlights.length,
      junctionsDeleted: junctions.filter(change => change.op === 'delete').length,
      roadNamesModified: roadNames.length,
      annotations: scenario.annotations.length,
    },
  };
}

function issue(list: ValidationIssue[], severity: ValidationIssue['severity'], code: string, message: string, targetId?: string): void {
  list.push({ severity, code, message, targetId });
}

function laneConfigurationIssue(road: CityRoad): string | undefined {
  const lanes = road.laneCount;
  if (!Number.isInteger(lanes) || lanes < 1 || lanes > 8) return `车道数 ${lanes} 超出 1–8`;
  if (road.type === 'ramp_1' && lanes !== 1) return `单车道匝道类型要求 1 车道，当前 ${lanes}`;
  if (road.type === 'urban_2lane' && lanes !== 2) return `城市二车道类型要求 2 车道，当前 ${lanes}`;
  if (road.type === 'urban_4lane' && lanes !== 4) return `城市四车道类型要求 4 车道，当前 ${lanes}`;
  if (road.type === 'urban_6lane' && lanes !== 6) return `城市六车道类型要求 6 车道，当前 ${lanes}`;
  if (road.type === 'highway' && lanes > 6) return `公路类型最多 6 车道，当前 ${lanes}`;
  if (road.travelDirection === 'two-way' && lanes % 2 !== 0) return `双向道路要求偶数车道，当前 ${lanes}`;
  return undefined;
}

export function validateProjection(base: BaseMapModel, projection: Projection): ValidationReport {
  const issues: ValidationIssue[] = [];
  const scenario = projection.scenario;
  if (scenario.base.sha256 && base.meta.sha256 && scenario.base.sha256 !== base.meta.sha256) {
    issue(issues, 'error', 'base.stale',
      `方案基于 ${scenario.base.name} v${scenario.base.version}（${scenario.base.sha256.slice(0, 12)}），当前载入版本为 v${base.meta.version}（${base.meta.sha256.slice(0, 12)}）。请重新绑定底图或新建方案。`);
  }
  const ids = new Set(base.roadById.keys());
  for (const id of Object.keys(scenario.edits.roads)) if (!ids.has(id)) issue(issues, 'warning', 'road.missing', `修改记录指向不存在的原始道路 ${id}`, id);
  for (const id of scenario.edits.deletedRoads) if (!ids.has(id)) issue(issues, 'warning', 'road.missing', `规划删除指向不存在的原始道路 ${id}`, id);
  for (const planned of scenario.edits.addedRoads) {
    const view = projection.roadById.get(planned.id);
    if (!view) { issue(issues, 'error', 'road.added.missing', `新增道路 ${planned.id} 未进入投影`, planned.id); continue; }
    if (planned.centerline.length < 2) issue(issues, 'error', 'road.nodes', `新增道路 ${planned.displayName || planned.id} 少于 2 个节点`, planned.id);
    for (const [index, point] of planned.centerline.entries()) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.z) || !Number.isFinite(point.y ?? 0))
        issue(issues, 'error', 'road.finite', `新增道路 ${planned.id} 第 ${index} 个节点坐标非有限值`, planned.id);
    }
    if (view.length < 2) issue(issues, 'warning', 'road.length', `新增道路 ${planned.displayName || planned.id} 长度仅 ${view.length.toFixed(1)} m`, planned.id);
    if (planned.laneCount < 1 || planned.laneCount > 12) issue(issues, 'error', 'road.lanes', `新增道路 ${planned.id} 车道数 ${planned.laneCount} 超出 1–12`, planned.id);
    const addedLaneIssue = laneConfigurationIssue(view.road);
    if (addedLaneIssue) issue(issues, 'error', 'road.lanes', `新增道路 ${planned.id}：${addedLaneIssue}`, planned.id);
    if (planned.laneWidth < 1.5 || planned.laneWidth > 6) issue(issues, 'warning', 'road.laneWidth', `新增道路 ${planned.id} 车道宽 ${planned.laneWidth} m 超出常规范围`, planned.id);
    if (planned.speedLimit < 5 || planned.speedLimit > 200) issue(issues, 'error', 'road.speed', `新增道路 ${planned.id} 限速 ${planned.speedLimit} km/h 超出 5–200`, planned.id);
    if ((planned.elevation ?? 0) < -50 || (planned.elevation ?? 0) > 100) issue(issues, 'error', 'road.elevation', `新增道路 ${planned.id} 高程 ${planned.elevation ?? 0} m 超出 −50–100`, planned.id);
    if (!planned.displayName.trim()) issue(issues, 'warning', 'road.name', `新增道路 ${planned.id} 未命名`, planned.id);
    if (planned.geometryStatus === 'draft') issue(issues, 'info', 'road.draft', `新增道路 ${planned.displayName || planned.id} 为草案几何，允许 Agent 精调`, planned.id);
    if (planned.elevationMode === 'custom') {
      const grade = maxGrade(planned.centerline);
      if (grade.grade > 25) issue(issues, 'error', 'road.grade', `新增道路 ${planned.displayName || planned.id} 纵坡 ${grade.grade.toFixed(1)}% 超过硬上限 25%`, planned.id);
      else if (grade.grade > 12) issue(issues, 'warning', 'road.grade', `新增道路 ${planned.displayName || planned.id} 纵坡 ${grade.grade.toFixed(1)}% 超过建议值 12%`, planned.id);
    }
    for (let index = 1; index < planned.centerline.length; index++) {
      const drop = Math.abs((planned.centerline[index]!.y ?? 0) - (planned.centerline[index - 1]!.y ?? 0));
      if (drop > 4) issue(issues, 'warning', 'road.elevation-jump', `新增道路 ${planned.displayName || planned.id} 节点 ${index} 前后高程突变 ${drop.toFixed(1)} m`, planned.id);
    }
  }
  for (const [id, edit] of Object.entries(scenario.edits.roads)) {
    if (edit.laneCount !== undefined && (edit.laneCount < 1 || edit.laneCount > 12)) issue(issues, 'error', 'road.lanes', `道路 ${id} 车道数 ${edit.laneCount} 超出 1–12`, id);
    if (edit.speedLimit !== undefined && (edit.speedLimit < 5 || edit.speedLimit > 200)) issue(issues, 'error', 'road.speed', `道路 ${id} 限速 ${edit.speedLimit} 超出 5–200`, id);
    if (edit.elevation !== undefined && (edit.elevation < -50 || edit.elevation > 100)) issue(issues, 'error', 'road.elevation', `道路 ${id} 高程 ${edit.elevation} 超出 −50–100`, id);
    if (edit.centerline) {
      if (edit.centerline.length < 2) issue(issues, 'error', 'road.nodes', `道路 ${id} 几何少于 2 个节点`, id);
      for (let i = 1; i < edit.centerline.length; i++) {
        const a = edit.centerline[i - 1]!, b = edit.centerline[i]!;
        if (Math.hypot(a.x - b.x, a.z - b.z) < 0.05) issue(issues, 'warning', 'road.degenerate', `道路 ${id} 第 ${i} 段长度接近 0`, id);
      }
    }
    const editControls = edit.controls ?? edit.centerline;
    if (editControls && editControls.length >= 2) {
      const grade = maxGrade(editControls);
      if (grade.grade > 25) issue(issues, 'error', 'road.grade', `道路 ${id} 纵坡 ${grade.grade.toFixed(1)}% 超过硬上限 25%`, id);
      else if (grade.grade > 12) issue(issues, 'warning', 'road.grade', `道路 ${id} 纵坡 ${grade.grade.toFixed(1)}% 超过建议值 12%`, id);
      for (let index = 1; index < editControls.length; index++) {
        const drop = Math.abs((editControls[index]!.y ?? 0) - (editControls[index - 1]!.y ?? 0));
        if (drop > 4) issue(issues, 'warning', 'road.elevation-jump', `道路 ${id} 节点 ${index} 前后高程突变 ${drop.toFixed(1)} m`, id);
      }
    }
    const editedView = projection.roadById.get(id);
    if (editedView) {
      const laneIssue = laneConfigurationIssue(editedView.road);
      if (laneIssue) issue(issues, 'error', 'road.lanes', `道路 ${id}：${laneIssue}`, id);
    }
  }

  const linkKeys = new Set<string>();
  for (const link of scenario.edits.links) {
    for (const endpoint of [link.from, link.to]) {
      const view = projection.roadById.get(endpoint.roadId);
      if (!view) { issue(issues, 'error', 'link.endpoint', `连接 ${link.id} 指向不存在的道路 ${endpoint.roadId}`, link.id); continue; }
      if (view.status === 'deleted') issue(issues, 'error', 'link.deleted', `连接 ${link.id} 指向已删除道路 ${endpoint.roadId}`, link.id);
    }
    const a = endpointPoint(projection, link.from), b = endpointPoint(projection, link.to);
    if (a && b) {
      const gap = Math.hypot(a.x - b.x, a.z - b.z);
      if (gap > 2) issue(issues, 'error', 'link.gap', `连接 ${link.id} 两端相距 ${gap.toFixed(1)} m，无法连通`, link.id);
      else if (gap > 0.5) issue(issues, 'warning', 'link.gap', `连接 ${link.id} 两端相距 ${gap.toFixed(1)} m，建议吸附`, link.id);
    }
    const key = [link.from.roadId, link.from.end, link.to.roadId, link.to.end].sort().join('|');
    if (linkKeys.has(key)) issue(issues, 'warning', 'link.duplicate', `连接 ${link.id} 与已有连接重复`, link.id);
    linkKeys.add(key);
  }

  for (const signal of scenario.edits.addedSignals) {
    if (!Number.isFinite(signal.position.x) || !Number.isFinite(signal.position.z)) issue(issues, 'error', 'signal.position', `信号灯 ${signal.id} 位置无效`, signal.id);
    if (signal.roadId && !projection.roadById.has(signal.roadId)) issue(issues, 'error', 'signal.road', `信号灯 ${signal.id} 关联道路不存在`, signal.id);
    if (signal.junctionId && !base.junctionById.has(signal.junctionId)) issue(issues, 'error', 'signal.junction', `信号灯 ${signal.id} 关联路口不存在`, signal.id);
  }
  for (const sign of scenario.edits.addedSigns) {
    if (!Number.isFinite(sign.position.x) || !Number.isFinite(sign.position.z)) issue(issues, 'error', 'sign.position', `交通标志 ${sign.id} 位置无效`, sign.id);
    if (!projection.roadById.has(sign.roadId)) issue(issues, 'error', 'sign.road', `交通标志 ${sign.id} 关联道路不存在`, sign.id);
  }
  for (const crossing of scenario.edits.crossings) {
    if (!projection.roadById.has(crossing.roadId)) issue(issues, 'error', 'crossing.road', `交叉意图 ${crossing.id} 的新增道路不存在`, crossing.id);
    if (crossing.otherRoadId && !projection.roadById.has(crossing.otherRoadId)) issue(issues, 'warning', 'crossing.other', `交叉意图 ${crossing.id} 的既有道路不存在`, crossing.id);
    if (!Number.isFinite(crossing.point.x) || !Number.isFinite(crossing.point.z)) issue(issues, 'error', 'crossing.position', `交叉意图 ${crossing.id} 位置无效`, crossing.id);
    if (crossing.mode === 'at-grade') issue(issues, 'info', 'crossing.at-grade', `交叉意图 ${crossing.id} 需要建立平面路口，导出后由 Agent 拆分道路/创建路口。`, crossing.id);
  }
  for (const marking of scenario.edits.markings) {
    if (!Number.isFinite(marking.position.x) || !Number.isFinite(marking.position.z) || !Number.isFinite(marking.heading)) issue(issues, 'error', 'marking.position', `标线 ${marking.id} 位置或朝向无效`, marking.id);
    if (marking.length <= 0 || marking.length > 100) issue(issues, 'error', 'marking.length', `标线 ${marking.id} 长度 ${marking.length} m 超出 0–100`, marking.id);
    if (marking.roadId && !projection.roadById.has(marking.roadId)) issue(issues, 'warning', 'marking.road', `标线 ${marking.id} 关联道路不存在`, marking.id);
  }
  for (const light of scenario.edits.streetlights) {
    if (!Number.isFinite(light.position.x) || !Number.isFinite(light.position.z) || !Number.isFinite(light.heading)) issue(issues, 'error', 'streetlight.position', `路灯 ${light.id} 位置或朝向无效`, light.id);
    if (light.roadId && !projection.roadById.has(light.roadId)) issue(issues, 'warning', 'streetlight.road', `路灯 ${light.id} 关联道路不存在`, light.id);
  }
  for (const annotation of scenario.annotations) {
    if (annotation.kind === 'region' && annotation.points.length < 3) issue(issues, 'warning', 'annotation.region', `区域批注 ${annotation.id} 少于 3 个点`, annotation.id);
    if (!annotation.text.trim() && !annotation.intent.trim()) issue(issues, 'warning', 'annotation.text', `批注 ${annotation.id} 没有文字说明`, annotation.id);
  }
  for (const junctionId of scenario.edits.deletedJunctions ?? []) {
    if (!base.junctionById.has(junctionId)) issue(issues, 'warning', 'junction.delete', `规划删除的路口 ${junctionId} 不存在于原始地图`, junctionId);
    else issue(issues, 'info', 'junction.delete', `路口 ${junctionId} 将在规划中删除；原始地图路口保留用于对照。`, junctionId);
  }
  const namedRoads = new Set<string>();
  for (const group of scenario.edits.nameGroups ?? []) {
    if (!group.name.trim()) issue(issues, 'error', 'road-name.empty', `道路命名组 ${group.id} 名称为空`, group.id);
    if (!group.roadIds.length) issue(issues, 'warning', 'road-name.empty', `道路命名组 ${group.id} 没有关联路段`, group.id);
    for (const roadId of group.roadIds) {
      if (!projection.roadById.has(roadId)) issue(issues, 'warning', 'road-name.road', `道路命名组 ${group.id} 引用了不存在的路段 ${roadId}`, group.id);
      if (namedRoads.has(roadId)) issue(issues, 'warning', 'road-name.overlap', `路段 ${roadId} 同时属于多个命名组`, roadId);
      namedRoads.add(roadId);
    }
    if (group.path) {
      if (!group.path.steps.length) issue(issues, 'warning', 'road-name.path', `命名路径 ${group.id} 没有路段`, group.id);
      for (const step of group.path.steps) {
        if (!projection.roadById.has(step.roadId)) issue(issues, 'warning', 'road-name.path', `命名路径 ${group.id} 包含不存在的路段 ${step.roadId}`, group.id);
        if (!Number.isFinite(step.startOffset) || !Number.isFinite(step.endOffset)) issue(issues, 'error', 'road-name.offset', `命名路径 ${group.id} 的区段偏移无效`, group.id);
      }
      for (const anchor of group.path.anchors) {
        if (!projection.roadById.has(anchor.roadId)) issue(issues, 'warning', 'road-name.anchor', `命名路径 ${group.id} 的锚点道路 ${anchor.roadId} 不存在`, group.id);
      }
    }
  }
  if (!scenario.name.trim()) issue(issues, 'error', 'scenario.name', '方案名称为空');
  if (!scenario.description.trim()) issue(issues, 'warning', 'scenario.description', '方案缺少总体目标说明，导出指令将不完整');
  const unknown = findUnrecognizedFields(base);
  for (const message of unknown) issue(issues, 'info', 'data.unrecognized', message);
  return { issues, errorCount: issues.filter(item => item.severity === 'error').length, warningCount: issues.filter(item => item.severity === 'warning').length };
}

export function endpointPoint(projection: Projection, endpoint: RoadEndpoint): CityPoint | undefined {
  const road = projection.roadById.get(endpoint.roadId);
  if (!road) return undefined;
  return endpoint.end === 'start' ? road.points[0] : road.points.at(-1);
}

/** Reports authored fields the studio does not project, instead of dropping them silently. */
export function findUnrecognizedFields(base: BaseMapModel): string[] {
  let roadsWithEnclosure = 0, roadsWithShoulders = 0, roadsWithCurve = 0;
  const elevationModes = new Set<string>();
  for (const road of base.roads) {
    if (road.road.structure?.enclosure) roadsWithEnclosure++;
    if (road.road.shoulders) roadsWithShoulders++;
    if (road.road.curve === 'smooth') roadsWithCurve++;
    elevationModes.add(road.road.elevationMode ?? 'unset');
  }
  return [
    ...(roadsWithEnclosure ? [`${roadsWithEnclosure} 条道路含隧道/下穿结构，工作室按实际高程展示，未重建结构几何。`] : []),
    ...(roadsWithShoulders ? [`${roadsWithShoulders} 条道路含路肩，路宽已计入路肩宽度。`] : []),
    ...(roadsWithCurve ? [`${roadsWithCurve} 条道路使用平滑曲线，展示按现有采样点渲染。`] : []),
    ...(elevationModes.size > 1 ? [`道路高程模式共 ${elevationModes.size} 种：${[...elevationModes].join(' / ')}。`] : []),
  ];
}
