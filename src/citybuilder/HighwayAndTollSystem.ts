import { pointOnRoadAt, nearestT, tangentAt } from './geometry';
import { planId } from './PlanningGeometry';
import { roadDisplayName } from './RoadDirections';
import { roadSpecAt } from './RoadSpecifications';
import type {
  HighwayBranchEndpointRef,
  HighwayInterchangeAnchor,
  HighwayInterchangeConnectorKind,
  HighwayInterchangeConnectorSpec,
  InterchangePlan,
  InterchangePresetId,
} from './InterchangeTypes';
import type {
  CityProject, HighwayRouteRef, Point, RoadCrossing, RoadGradeTransition,
  RoadPath, RoadPresetId, RoadRouteNetworkKind, TollLaneProfile, TollPlaza,
} from './types';

export const ROUTE_KIND_LABELS: Record<RoadRouteNetworkKind, string> = {
  'national-expressway': '国家高速',
  'provincial-expressway': '省级高速',
  'national-highway': '普通国道',
  'provincial-highway': '普通省道',
  'county-other': '其他编号公路',
};

export const HIGHWAY_CONNECTOR_PRESETS: Record<Exclude<HighwayInterchangeConnectorKind, 'highway-highway'>, {
  presetId: InterchangePresetId;
  label: string;
  localEndpointKind: 't-junction' | 'trumpet' | 'roundabout' | 'branch-end';
  summary: string;
}> = {
  'double-trumpet': {
    presetId: 'double-trumpet',
    label: '双喇叭互通（自选高速/地方喇叭位置）',
    localEndpointKind: 'trumpet',
    summary: '高速侧与地方主干/快速路侧分别在用户选定位置设喇叭互通，中间经集中收费站全立体连接。',
  },
  'trumpet-to-branch-end': {
    presetId: 'trumpet-to-branch-end',
    label: '高速喇叭 + 接入城市支路末端',
    localEndpointKind: 'branch-end',
    summary: '高速侧在选定位置设喇叭互通，下拉匝道经集中收费站后统一接入用户自建的城市支路末端（自动兼容 T 字口或环岛）。',
  },
  'single-trumpet-t': {
    presetId: 'single-trumpet-t',
    label: '单喇叭 + 地方道路 T 字交汇（兼容旧版）',
    localEndpointKind: 't-junction',
    summary: '高速侧采用喇叭互通集散交通，经连接线与集中收费站后，在地方道路端以 T 字路口衔接普通道路。',
  },
  'single-trumpet-roundabout': {
    presetId: 'single-trumpet-roundabout',
    label: '单喇叭 + 地方道路环岛（兼容旧版）',
    localEndpointKind: 'roundabout',
    summary: '高速侧喇叭互通经连接线与集中收费站后，在地方道路端接入独立环形交叉口组织多路地方交通。',
  },
};

export const PRIMARY_HIGHWAY_CONNECTOR_KINDS: ReadonlyArray<'double-trumpet' | 'trumpet-to-branch-end'> = [
  'double-trumpet',
  'trumpet-to-branch-end',
];

export function normalizeRouteCode(raw?: string): string | undefined {
  const cleaned = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  return cleaned ? cleaned.slice(0, 16) : undefined;
}

export function inferRouteNetworkKind(code: string, presetId: RoadPresetId): RoadRouteNetworkKind {
  const normalized = normalizeRouteCode(code) ?? '';
  if (presetId === 'highway') {
    if (normalized.startsWith('S')) return 'provincial-expressway';
    return 'national-expressway';
  }
  if (/^G\d{3,}$/.test(normalized)) return 'national-highway';
  if (/^S\d{3,}$/.test(normalized)) return 'provincial-highway';
  if (normalized.startsWith('G')) return 'national-highway';
  if (normalized.startsWith('S')) return 'provincial-highway';
  return 'county-other';
}

export function isHighwayRoad(road: Pick<RoadPath, 'presetId' | 'sectionSpecs' | 'serviceRoad'>, t?: number): boolean {
  if (road.serviceRoad) return false;
  if (t !== undefined && road.sectionSpecs?.length) {
    return roadSpecAt(road as RoadPath, t).presetId === 'highway';
  }
  return road.presetId === 'highway' || Boolean(road.sectionSpecs?.some(s => s.presetId === 'highway'));
}

export function isClosedAccessRoad(road: RoadPath, t = 0.5): boolean {
  if (road.serviceRoad) return false;
  const spec = roadSpecAt(road, t);
  if (spec.presetId === 'highway') return spec.accessControlled !== false;
  if (spec.presetId === 'expressway') return spec.accessControlled ?? road.accessControlled ?? true;
  return false;
}

export function effectiveRouteCode(road: RoadPath, t = 0.5): string | undefined {
  if (road.sectionSpecs?.length) {
    const spec = roadSpecAt(road, t);
    if (spec.routeCode) return spec.routeCode;
  }
  return road.routeCode;
}

export function effectiveRoadTollMode(project: CityProject, road: RoadPath): 'toll' | 'free' {
  if (road.tollMode) return road.tollMode;
  const reg = road.routeId ? project.routeRegistries?.find(r => r.id === road.routeId) : undefined;
  if (reg?.tollMode) return reg.tollMode;
  return 'toll';
}

export function ensureRouteRegistrySync(project: CityProject): void {
  project.highwaySystemVersion = 1;
  project.routeRegistries ??= [];
  project.tollPlazas ??= [];
  project.roundabouts ??= [];

  const liveRoadIds = new Set(project.roads.map(r => r.id));
  for (const reg of project.routeRegistries) {
    reg.code = normalizeRouteCode(reg.code) ?? reg.code;
    reg.roadIds = [...new Set(reg.roadIds.filter(id => liveRoadIds.has(id)))];
    reg.corridorIds = [...new Set(
      reg.roadIds
        .map(id => project.expresswayCorridors?.find(c => c.roadIds.includes(id))?.id)
        .filter((v): v is string => Boolean(v)),
    )];
  }

  for (const road of project.roads) {
    const code = normalizeRouteCode(road.routeCode);
    if (!code) {
      if (road.routeId) {
        const prev = project.routeRegistries.find(r => r.id === road.routeId);
        if (prev) prev.roadIds = prev.roadIds.filter(id => id !== road.id);
        delete road.routeId;
      }
      continue;
    }
    road.routeCode = code;
    const kind = road.routeKind ?? inferRouteNetworkKind(code, road.presetId);
    road.routeKind = kind;
    let reg = project.routeRegistries.find(r => r.id === road.routeId)
      ?? project.routeRegistries.find(r => r.code === code && r.networkKind === kind);
    if (!reg) {
      reg = {
        id: planId('route'),
        code,
        networkKind: kind,
        name: road.name,
        roadIds: [road.id],
        corridorIds: [],
        tollMode: road.tollMode,
        tollNetwork: road.tollNetwork,
      };
      project.routeRegistries.push(reg);
    } else if (reg.code !== code || reg.networkKind !== kind) {
      const targetReg = project.routeRegistries.find(r => r.code === code && r.networkKind === kind);
      if (targetReg) {
        reg.roadIds = reg.roadIds.filter(id => id !== road.id);
        reg = targetReg;
      } else {
        reg.code = code;
        reg.networkKind = kind;
      }
    }
    if (!reg.roadIds.includes(road.id)) reg.roadIds.push(road.id);
    road.routeId = reg.id;
    const corridorId = project.expresswayCorridors?.find(c => c.roadIds.includes(road.id))?.id;
    if (corridorId && !reg.corridorIds?.includes(corridorId)) {
      reg.corridorIds = [...(reg.corridorIds ?? []), corridorId];
    }
  }

  project.routeRegistries = project.routeRegistries.filter(r => r.roadIds.length > 0);
}

export function setRoadRouteCode(
  project: CityProject,
  roadId: string,
  rawCode: string,
  options: {
    networkKind?: RoadRouteNetworkKind;
    tollMode?: 'toll' | 'free';
    tollNetwork?: string;
    shareAcrossCorridor?: boolean;
    extraRoadIds?: string[];
  } = {},
): HighwayRouteRef | undefined {
  const road = project.roads.find(r => r.id === roadId);
  if (!road) throw new Error('道路不存在。');
  if (road.locked) throw new Error(`道路「${road.name}」已锁定，无法修改路线编号。`);

  const code = normalizeRouteCode(rawCode);
  if (!code) {
    clearRoadRouteCode(project, roadId);
    return undefined;
  }

  const kind = options.networkKind ?? inferRouteNetworkKind(code, road.presetId);
  project.routeRegistries ??= [];

  const targetRoadIds = new Set<string>([roadId, ...(options.extraRoadIds ?? [])]);
  if (options.shareAcrossCorridor) {
    const corridor = project.expresswayCorridors?.find(c => c.roadIds.includes(roadId));
    for (const cid of corridor?.roadIds ?? []) {
      const r = project.roads.find(item => item.id === cid);
      if (r && !r.serviceRoad && !r.locked) targetRoadIds.add(cid);
    }
  }

  let registry = project.routeRegistries.find(r => r.code === code && r.networkKind === kind);
  if (!registry) {
    registry = {
      id: planId('route'),
      code,
      networkKind: kind,
      name: road.name,
      roadIds: [],
      corridorIds: [],
      tollMode: options.tollMode ?? road.tollMode,
      tollNetwork: options.tollNetwork ?? road.tollNetwork,
    };
    project.routeRegistries.push(registry);
  } else {
    if (options.tollMode) registry.tollMode = options.tollMode;
    if (options.tollNetwork !== undefined) registry.tollNetwork = options.tollNetwork.trim() || undefined;
  }

  for (const id of targetRoadIds) {
    const target = project.roads.find(r => r.id === id);
    if (!target || target.locked) continue;
    if (target.routeId && target.routeId !== registry.id) {
      const prev = project.routeRegistries.find(r => r.id === target.routeId);
      if (prev) prev.roadIds = prev.roadIds.filter(rid => rid !== target.id);
    }
    target.routeCode = code;
    target.routeId = registry.id;
    target.routeKind = kind;
    if (options.tollMode) target.tollMode = options.tollMode;
    if (options.tollNetwork !== undefined) target.tollNetwork = options.tollNetwork.trim() || undefined;
    if (!registry.roadIds.includes(target.id)) registry.roadIds.push(target.id);
  }

  // Keep already-linked toll plazas synchronized with updated routeCode
  for (const plaza of project.tollPlazas ?? []) {
    if (plaza.routeId === registry.id || (plaza.roadId && targetRoadIds.has(plaza.roadId))) {
      plaza.routeId = registry.id;
      plaza.routeCode = registry.code;
    }
  }

  ensureRouteRegistrySync(project);
  return registry;
}

export function clearRoadRouteCode(project: CityProject, roadId: string): void {
  const road = project.roads.find(r => r.id === roadId);
  if (!road) return;
  if (road.locked) throw new Error(`道路「${road.name}」已锁定，无法清除路线编号。`);
  const prevId = road.routeId;
  delete road.routeCode;
  delete road.routeId;
  delete road.routeKind;
  if (prevId && project.routeRegistries) {
    const reg = project.routeRegistries.find(r => r.id === prevId);
    if (reg) reg.roadIds = reg.roadIds.filter(id => id !== roadId);
  }
  ensureRouteRegistrySync(project);
}

export function remapRoutesOnRoadSplit(project: CityProject, sourceRoadId: string, partIds: string[]): void {
  if (!project.routeRegistries?.length) return;
  for (const reg of project.routeRegistries) {
    if (reg.roadIds.includes(sourceRoadId)) {
      reg.roadIds = [...new Set([...reg.roadIds.filter(id => id !== sourceRoadId), ...partIds])];
    }
  }
  ensureRouteRegistrySync(project);
}

export function setRoadTollMode(
  project: CityProject,
  roadId: string,
  options: { tollMode: 'toll' | 'free'; tollNetwork?: string; propagateToRoute?: boolean },
): void {
  const road = project.roads.find(r => r.id === roadId);
  if (!road) throw new Error('道路不存在。');
  if (road.locked) throw new Error(`道路「${road.name}」已锁定，无法修改收费属性。`);

  const targetIds = new Set<string>([roadId]);
  if (options.propagateToRoute && road.routeId) {
    const reg = project.routeRegistries?.find(r => r.id === road.routeId);
    if (reg) {
      reg.tollMode = options.tollMode;
      if (options.tollNetwork !== undefined) reg.tollNetwork = options.tollNetwork.trim() || undefined;
      for (const id of reg.roadIds) targetIds.add(id);
    }
  }

  for (const id of targetIds) {
    const target = project.roads.find(r => r.id === id);
    if (!target || target.locked) continue;
    target.tollMode = options.tollMode;
    if (options.tollNetwork !== undefined) target.tollNetwork = options.tollNetwork.trim() || undefined;
  }
}

export function shouldSuggestTollPlazaForCrossing(project: CityProject, crossing: RoadCrossing): boolean {
  const roadA = project.roads.find(r => r.id === crossing.roadA);
  const roadB = project.roads.find(r => r.id === crossing.roadB);
  if (!roadA || !roadB) return false;
  const hwA = isHighwayRoad(roadA, crossing.tA);
  const hwB = isHighwayRoad(roadB, crossing.tB);
  if (!hwA && !hwB) return false;
  if (hwA && hwB) {
    const netA = roadA.tollNetwork || 'default';
    const netB = roadB.tollNetwork || 'default';
    return netA !== netB;
  }
  const hw = hwA ? roadA : roadB;
  return effectiveRoadTollMode(project, hw) === 'toll';
}

export function validateTollLaneProfile(profile: TollLaneProfile, label: string): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(profile.totalLanes) || profile.totalLanes < 1 || profile.totalLanes > 32) {
    errors.push(`${label}总车道数必须为 1–32 的整数。`);
    return errors;
  }
  if (profile.advancedEnabled) {
    const etc = profile.etcOnlyLanes ?? 0;
    const mixed = profile.etcMtcMixedLanes ?? 0;
    const special = profile.specialLanes ?? 0;
    if ([etc, mixed, special].some(v => !Number.isInteger(v) || v < 0)) {
      errors.push(`${label}细分车道数不能为负数。`);
    }
    if (etc + mixed + special > profile.totalLanes) {
      errors.push(`${label} ETC专用 (${etc}) + 混合 (${mixed}) + 特殊 (${special}) 合计不可超过总车道数 (${profile.totalLanes})。`);
    }
  }
  return errors;
}

export function normalizeTollLaneProfile(input: Partial<TollLaneProfile> | undefined, fallbackTotal = 3): TollLaneProfile {
  const totalLanes = Math.max(1, Math.min(32, Math.round(input?.totalLanes ?? fallbackTotal)));
  const advancedEnabled = Boolean(input?.advancedEnabled);
  const profile: TollLaneProfile = { totalLanes, ...(advancedEnabled ? { advancedEnabled: true } : {}) };
  if (input?.etcOnlyLanes !== undefined) profile.etcOnlyLanes = Math.max(0, Math.round(input.etcOnlyLanes));
  if (input?.etcMtcMixedLanes !== undefined) profile.etcMtcMixedLanes = Math.max(0, Math.round(input.etcMtcMixedLanes));
  if (input?.specialLanes !== undefined) profile.specialLanes = Math.max(0, Math.round(input.specialLanes));
  if (input?.specialNote?.trim()) profile.specialNote = input.specialNote.trim();
  if (advancedEnabled) {
    const etc = profile.etcOnlyLanes ?? 0;
    const mixed = profile.etcMtcMixedLanes ?? 0;
    const special = profile.specialLanes ?? 0;
    if (etc + mixed + special > totalLanes) {
      throw new Error(`细分车道合计 (${etc + mixed + special}) 超过了总车道数 (${totalLanes})。`);
    }
  }
  return profile;
}

export function createTollPlaza(
  project: CityProject,
  options: {
    name?: string;
    associationKind: TollPlaza['associationKind'];
    roadId?: string;
    interchangePlanId?: string;
    gradeTransitionId?: string;
    crossingId?: string;
    position?: Point;
    heading?: number;
    spatialRepresentation?: TollPlaza['spatialRepresentation'];
    tollMode?: 'toll' | 'free';
    entryLanes?: Partial<TollLaneProfile>;
    exitLanes?: Partial<TollLaneProfile>;
    note?: string;
    agentRequirement?: string;
  },
): TollPlaza {
  project.tollPlazas ??= [];
  ensureRouteRegistrySync(project);

  const plan = options.interchangePlanId
    ? project.interchangePlans?.find(p => p.id === options.interchangePlanId)
    : undefined;
  const road = options.roadId
    ? project.roads.find(r => r.id === options.roadId)
    : plan?.roadIds.map(id => project.roads.find(r => r.id === id)).find(r => r && isHighwayRoad(r))
      ?? (plan ? project.roads.find(r => plan.roadIds.includes(r.id)) : undefined);

  const transition: RoadGradeTransition | undefined = options.gradeTransitionId && road
    ? road.gradeTransitions?.find(gt => gt.id === options.gradeTransitionId)
    : undefined;

  let position = options.position ? { ...options.position } : undefined;
  let heading = options.heading;
  if (!position && transition && road) {
    const pt = pointOnRoadAt(road, transition.t);
    const tang = tangentAt(road, transition.t);
    position = { x: pt.x + tang.x * 45, y: pt.y, z: pt.z + tang.z * 45 };
    heading = tang.angle;
  } else if (!position && plan) {
    const cx = plan.region.boundary.reduce((s, p) => s + p.x, 0) / Math.max(1, plan.region.boundary.length);
    const cz = plan.region.boundary.reduce((s, p) => s + p.z, 0) / Math.max(1, plan.region.boundary.length);
    position = { x: cx + 65, y: 0, z: cz + 65 };
  } else if (!position && road) {
    const pt = pointOnRoadAt(road, 0.5);
    position = { ...pt };
    heading = tangentAt(road, 0.5).angle;
  } else if (!position) {
    position = { x: project.origin.x, y: 0, z: project.origin.z };
  }

  const routeCode = road?.routeCode;
  const routeId = road?.routeId;
  const tollMode = options.tollMode ?? (road ? effectiveRoadTollMode(project, road) : 'toll');
  const baseLabel = plan ? plan.name.replace(/立交.*$/, '').trim() : (road ? roadDisplayName(project, road) : '高速');
  const entryLanes = normalizeTollLaneProfile(options.entryLanes, 3);
  const exitLanes = normalizeTollLaneProfile(options.exitLanes, 4);

  const plaza: TollPlaza = {
    id: planId('toll'),
    name: options.name?.trim() || `${routeCode ? `${routeCode} ` : ''}${baseLabel}收费站`,
    associationKind: options.associationKind,
    routeId,
    routeCode,
    roadId: road?.id,
    interchangePlanId: plan?.id,
    gradeTransitionId: transition?.id,
    crossingId: options.crossingId ?? plan?.crossingId,
    position: { ...position, y: position.y ?? 0 },
    heading,
    spatialRepresentation: options.spatialRepresentation
      ?? (options.associationKind === 'grade-transition' ? 'mainline-barrier' : 'concentrated-plaza'),
    footprintMeters: {
      length: options.associationKind === 'grade-transition' ? 140 : 110,
      width: Math.max(entryLanes.totalLanes, exitLanes.totalLanes) * 4.5 + 12,
    },
    tollMode,
    entryLanes,
    exitLanes,
    note: options.note?.trim() || undefined,
    agentRequirement: options.agentRequirement?.trim()
      || '由 Agent 负责收费广场渐变段展开与收束、收费岛、收费亭、ETC 门架、雨棚及标线建设，保持关联连接线原有普通车道数。',
    source: 'manual',
    planningIntent: { mode: 'reference', source: 'user' },
  };

  project.tollPlazas.push(plaza);
  if (plan?.highwayConnector) {
    plan.highwayConnector.tollPlazaId = plaza.id;
  }
  return plaza;
}

export function moveTollPlaza(project: CityProject, plazaId: string, position: Point, heading?: number): void {
  const plaza = project.tollPlazas?.find(t => t.id === plazaId);
  if (!plaza) throw new Error('收费站不存在。');
  if (plaza.locked) throw new Error(`收费站「${plaza.name}」已锁定。`);
  plaza.position = { x: position.x, y: position.y ?? plaza.position.y ?? 0, z: position.z };
  if (heading !== undefined && Number.isFinite(heading)) {
    plaza.heading = heading;
  } else if (plaza.roadId) {
    const road = project.roads.find(r => r.id === plaza.roadId);
    if (road) {
      const near = nearestT(road, position);
      plaza.heading = tangentAt(road, near.t).angle;
    }
  }
}

export function updateTollPlaza(
  project: CityProject,
  plazaId: string,
  patch: {
    name?: string;
    tollMode?: 'toll' | 'free';
    spatialRepresentation?: TollPlaza['spatialRepresentation'];
    entryLanes?: Partial<TollLaneProfile>;
    exitLanes?: Partial<TollLaneProfile>;
    note?: string;
    agentRequirement?: string;
    locked?: boolean;
  },
): TollPlaza {
  const plaza = project.tollPlazas?.find(t => t.id === plazaId);
  if (!plaza) throw new Error('收费站不存在。');
  if (plaza.locked && patch.locked === undefined) throw new Error(`收费站「${plaza.name}」已锁定。`);
  if (patch.name !== undefined) plaza.name = patch.name.trim() || plaza.name;
  if (patch.tollMode !== undefined) plaza.tollMode = patch.tollMode;
  if (patch.spatialRepresentation !== undefined) plaza.spatialRepresentation = patch.spatialRepresentation;
  if (patch.entryLanes) {
    plaza.entryLanes = normalizeTollLaneProfile({ ...plaza.entryLanes, ...patch.entryLanes }, plaza.entryLanes.totalLanes);
  }
  if (patch.exitLanes) {
    plaza.exitLanes = normalizeTollLaneProfile({ ...plaza.exitLanes, ...patch.exitLanes }, plaza.exitLanes.totalLanes);
  }
  if (plaza.footprintMeters) {
    plaza.footprintMeters.width = Math.max(plaza.entryLanes.totalLanes, plaza.exitLanes.totalLanes) * 4.5 + 12;
  }
  if (patch.note !== undefined) plaza.note = patch.note.trim() || undefined;
  if (patch.agentRequirement !== undefined) plaza.agentRequirement = patch.agentRequirement.trim() || undefined;
  if (patch.locked !== undefined) plaza.locked = patch.locked;
  return plaza;
}

export function deleteTollPlaza(project: CityProject, plazaId: string): boolean {
  const before = project.tollPlazas?.length ?? 0;
  if (!before) return false;
  project.tollPlazas = project.tollPlazas!.filter(p => p.id !== plazaId);
  for (const plan of project.interchangePlans ?? []) {
    if (plan.highwayConnector?.tollPlazaId === plazaId) {
      delete plan.highwayConnector.tollPlazaId;
    }
  }
  return project.tollPlazas.length < before;
}

export function hitTollPlaza(project: CityProject, world: Point, tolerance = 24): TollPlaza | undefined {
  let best: { plaza: TollPlaza; dist: number } | undefined;
  for (const plaza of project.tollPlazas ?? []) {
    const dist = Math.hypot(plaza.position.x - world.x, plaza.position.z - world.z);
    if (dist <= tolerance && (!best || dist < best.dist)) {
      best = { plaza, dist };
    }
  }
  return best?.plaza;
}

export interface BranchEndpointCandidate {
  roadId: string;
  roadName: string;
  presetId: RoadPresetId;
  end: 'start' | 'end';
  point: Point;
  distance: number;
  connectedKind: 'roundabout' | 't-junction' | 'junction' | 'standalone';
  isFreeEnd: boolean;
}

export function detectBranchEndpointConnectionKind(
  project: CityProject,
  roadId: string,
  chosenEnd: 'start' | 'end',
): 'roundabout' | 't-junction' | 'junction' | 'standalone' {
  const road = project.roads.find(r => r.id === roadId);
  if (!road) return 'standalone';
  if ((project.roundabouts ?? []).some(rb => rb.roadIds.includes(roadId))) return 'roundabout';
  const otherT = chosenEnd === 'start' ? 1 : 0;
  const otherPt = pointOnRoadAt(road, otherT);
  const linkedJunction = project.junctions.find(j => j.roadIds.includes(roadId) && Math.hypot(j.point.x - otherPt.x, j.point.z - otherPt.z) < j.radius + 40);
  if (linkedJunction) return linkedJunction.type === 't-junction' ? 't-junction' : linkedJunction.layout === 'roundabout' ? 'roundabout' : 'junction';
  const anyJunction = project.junctions.find(j => j.roadIds.includes(roadId));
  if (anyJunction) return anyJunction.type === 't-junction' ? 't-junction' : 'junction';
  const hasConnection = project.connections.some(c => c.fromRoadId === roadId || c.toRoadId === roadId);
  return hasConnection ? 'junction' : 'standalone';
}

export function findBranchEndpointCandidates(
  project: CityProject,
  referencePoint: Point,
  maxDistance = 900,
): BranchEndpointCandidate[] {
  const candidates: BranchEndpointCandidate[] = [];
  const roundaboutRoads = new Set<string>();
  for (const rb of project.roundabouts ?? []) for (const id of rb.roadIds) roundaboutRoads.add(id);
  const junctionsByRoad = new Map<string, CityProject['junctions'][number][]>();
  for (const j of project.junctions) {
    for (const id of j.roadIds) {
      const list = junctionsByRoad.get(id) ?? [];
      list.push(j);
      junctionsByRoad.set(id, list);
    }
  }
  const connectedEnds = new Set<string>();
  const connectedAny = new Set<string>();
  for (const c of project.connections) {
    connectedEnds.add(`${c.fromRoadId}:${c.fromEnd}`);
    connectedEnds.add(`${c.toRoadId}:${c.toEnd}`);
    connectedAny.add(c.fromRoadId);
    connectedAny.add(c.toRoadId);
  }

  for (const road of project.roads) {
    if (isClosedAccessRoad(road, 0.5) || road.presetId === 'highway' || road.presetId === 'ramp') continue;
    const roadJunctions = junctionsByRoad.get(road.id) ?? [];
    for (const end of ['start', 'end'] as const) {
      const t = end === 'start' ? 0 : 1;
      const pt = pointOnRoadAt(road, t);
      const dist = Math.hypot(pt.x - referencePoint.x, pt.z - referencePoint.z);
      if (dist > maxDistance) continue;
      const connectedAtThisEnd = connectedEnds.has(`${road.id}:${end}`)
        || roadJunctions.some(j => Math.hypot(j.point.x - pt.x, j.point.z - pt.z) <= j.radius + 8);
      let connectedKind: BranchEndpointCandidate['connectedKind'] = 'standalone';
      if (roundaboutRoads.has(road.id)) {
        connectedKind = 'roundabout';
      } else if (roadJunctions.length) {
        const otherPt = pointOnRoadAt(road, end === 'start' ? 1 : 0);
        const j = roadJunctions.find(item => Math.hypot(item.point.x - otherPt.x, item.point.z - otherPt.z) < item.radius + 40) ?? roadJunctions[0]!;
        connectedKind = j.type === 't-junction' ? 't-junction' : j.layout === 'roundabout' ? 'roundabout' : 'junction';
      } else if (connectedAny.has(road.id)) {
        connectedKind = 'junction';
      }
      candidates.push({
        roadId: road.id,
        roadName: roadDisplayName(project, road, t),
        presetId: road.presetId,
        end,
        point: pt,
        distance: dist,
        connectedKind,
        isFreeEnd: !connectedAtThisEnd,
      });
    }
  }
  candidates.sort((a, b) => {
    // Prefer free endpoints of local/branch/secondary roads closest to referencePoint
    const freeDiff = Number(b.isFreeEnd) - Number(a.isFreeEnd);
    if (freeDiff !== 0) return freeDiff;
    const branchRank = (p: RoadPresetId) => (p === 'local' ? 0 : p === 'service' ? 1 : p === 'secondary' ? 2 : 3);
    const rankDiff = branchRank(a.presetId) - branchRank(b.presetId);
    if (rankDiff !== 0 && Math.abs(a.distance - b.distance) < 120) return rankDiff;
    return a.distance - b.distance;
  });
  return candidates;
}

function expandPlanRegionToInclude(plan: InterchangePlan, points: Point[], pad = 90): void {
  if (!points.length) return;
  const all = [...plan.region.boundary, ...points.flatMap(p => [
    { x: p.x - pad, y: 0, z: p.z - pad },
    { x: p.x + pad, y: 0, z: p.z + pad },
  ])];
  const minX = Math.min(...all.map(p => p.x));
  const maxX = Math.max(...all.map(p => p.x));
  const minZ = Math.min(...all.map(p => p.z));
  const maxZ = Math.max(...all.map(p => p.z));
  plan.region.boundary = [
    { x: minX, y: 0, z: minZ },
    { x: maxX, y: 0, z: minZ },
    { x: maxX, y: 0, z: maxZ },
    { x: minX, y: 0, z: maxZ },
  ];
}

function syncUnlockedInterchangeTollPosition(project: CityProject, plan: InterchangePlan): void {
  const hc = plan.highwayConnector;
  if (!hc?.tollPlazaId) return;
  const plaza = project.tollPlazas?.find(t => t.id === hc.tollPlazaId);
  if (!plaza || plaza.locked) return;
  const a = hc.highwayAnchor?.point;
  const b = hc.localAnchor?.point ?? hc.branchEndpoint?.point;
  if (a && b) {
    moveTollPlaza(project, plaza.id, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
  }
}

export function setHighwayConnectorAnchor(
  project: CityProject,
  plan: InterchangePlan,
  role: 'highway' | 'local' | 'branch-end',
  target: { roadId: string; t?: number; end?: 'start' | 'end'; point: Point },
): HighwayInterchangeConnectorSpec {
  const road = project.roads.find(r => r.id === target.roadId);
  if (!road) throw new Error('目标道路不存在。');
  if (!plan.highwayConnector) {
    throw new Error('请先选择高速互通组织方案。');
  }
  const hc = plan.highwayConnector;
  if (!plan.roadIds.includes(road.id)) plan.roadIds.push(road.id);

  if (role === 'highway') {
    const t = target.t ?? nearestT(road, target.point).t;
    if (!isHighwayRoad(road, t)) {
      throw new Error(`「${roadDisplayName(project, road, t)}」此处不是高速公路主线，请点击高速公路路段设置高速侧喇叭。`);
    }
    const pt = pointOnRoadAt(road, t);
    hc.highwayAnchor = { roadId: road.id, t, point: { x: pt.x, y: pt.y, z: pt.z } };
    if (!hc.highwayRoadIds.includes(road.id)) hc.highwayRoadIds.push(road.id);
    expandPlanRegionToInclude(plan, [pt]);
  } else if (role === 'local') {
    const t = target.t ?? nearestT(road, target.point).t;
    if (isHighwayRoad(road, t)) {
      throw new Error('地方侧喇叭位置应选在普通道路或城市快速路上，不能选在封闭高速公路主线上。');
    }
    const pt = pointOnRoadAt(road, t);
    hc.localAnchor = { roadId: road.id, t, point: { x: pt.x, y: pt.y, z: pt.z } };
    if (!hc.localRoadIds.includes(road.id)) hc.localRoadIds.push(road.id);
    expandPlanRegionToInclude(plan, [pt]);
  } else {
    if (isClosedAccessRoad(road, 0.5) || road.presetId === 'highway') {
      throw new Error(`「${roadDisplayName(project, road)}」为封闭高速/快速路主线，请选择城市支路或普通地方道路的末端。`);
    }
    const end = target.end ?? (nearestT(road, target.point).t <= 0.5 ? 'start' : 'end');
    const t = end === 'start' ? 0 : 1;
    const pt = pointOnRoadAt(road, t);
    const connectedKind = detectBranchEndpointConnectionKind(project, road.id, end);
    hc.branchEndpoint = { roadId: road.id, end, point: { x: pt.x, y: pt.y, z: pt.z }, connectedKind };
    hc.localEndpointKind = 'branch-end';
    if (!hc.localRoadIds.includes(road.id)) hc.localRoadIds.push(road.id);
    expandPlanRegionToInclude(plan, [pt]);
  }

  syncUnlockedInterchangeTollPosition(project, plan);
  return hc;
}

export function applyHighwayConnectorPreset(
  project: CityProject,
  plan: InterchangePlan,
  kind: HighwayInterchangeConnectorKind,
  options: {
    crossing?: RoadCrossing;
    highwayAnchor?: HighwayInterchangeAnchor;
    localAnchor?: HighwayInterchangeAnchor;
    branchEndpoint?: HighwayBranchEndpointRef;
    createTollIfPaid?: boolean;
    crossTollBoundary?: boolean;
    roundaboutId?: string;
    note?: string;
  } = {},
): InterchangePlan {
  if (options.crossing) {
    if (!plan.roadIds.includes(options.crossing.roadA)) plan.roadIds.push(options.crossing.roadA);
    if (!plan.roadIds.includes(options.crossing.roadB)) plan.roadIds.push(options.crossing.roadB);
  }
  if (options.highwayAnchor && !plan.roadIds.includes(options.highwayAnchor.roadId)) {
    plan.roadIds.push(options.highwayAnchor.roadId);
  }
  if (options.localAnchor && !plan.roadIds.includes(options.localAnchor.roadId)) {
    plan.roadIds.push(options.localAnchor.roadId);
  }
  if (options.branchEndpoint && !plan.roadIds.includes(options.branchEndpoint.roadId)) {
    plan.roadIds.push(options.branchEndpoint.roadId);
  }

  const roads = plan.roadIds.map(id => project.roads.find(r => r.id === id)).filter((r): r is RoadPath => Boolean(r));
  const crossing = options.crossing ?? (plan.crossingId ? project.crossings.find(c => c.id === plan.crossingId) : undefined);
  const isRoadHw = (r: RoadPath) => {
    if (isHighwayRoad(r)) return true;
    if (crossing && crossing.roadA === r.id && isHighwayRoad(r, crossing.tA)) return true;
    if (crossing && crossing.roadB === r.id && isHighwayRoad(r, crossing.tB)) return true;
    return false;
  };
  const highwayRoads = roads.filter(isRoadHw);
  const localRoads = roads.filter(r => !isRoadHw(r));

  if (!highwayRoads.length) {
    throw new Error('当前立交范围不包含高速公路，无法应用高速互通方案。');
  }

  if (kind === 'highway-highway') {
    plan.highwayConnector = {
      kind: 'highway-highway',
      highwayRoadIds: highwayRoads.map(r => r.id),
      localRoadIds: localRoads.map(r => r.id),
      crossTollBoundary: Boolean(options.crossTollBoundary),
      connectorNotes: options.note?.trim() || undefined,
    };
    if (options.crossTollBoundary && options.createTollIfPaid !== false) {
      const existingToll = project.tollPlazas?.find(p => p.interchangePlanId === plan.id);
      if (!existingToll) {
        const toll = createTollPlaza(project, {
          associationKind: 'interchange',
          interchangePlanId: plan.id,
          roadId: highwayRoads[0]!.id,
          crossingId: options.crossing?.id ?? plan.crossingId,
          position: options.crossing?.point,
        });
        plan.highwayConnector.tollPlazaId = toll.id;
      }
    }
    return plan;
  }

  const presetMeta = HIGHWAY_CONNECTOR_PRESETS[kind];
  if (kind === 'single-trumpet-roundabout' && localRoads.some(r => isClosedAccessRoad(r))) {
    throw new Error('地方道路端为封闭快速路/高速主线，不得直接接入环岛；请改用双喇叭互通或选择城市支路末端。');
  }

  plan.presetId = presetMeta.presetId;
  plan.completion = 'preset';
  for (const m of plan.movements) m.unplanned = false;

  const existingPlaza = project.tollPlazas?.find(p => p.interchangePlanId === plan.id);
  const primaryHighway = highwayRoads[0]!;
  const primaryLocal = localRoads[0];
  const isPaid = effectiveRoadTollMode(project, primaryHighway) === 'toll';

  const defaultHwT = crossing
    ? (crossing.roadA === primaryHighway.id ? crossing.tA : crossing.roadB === primaryHighway.id ? crossing.tB : 0.5)
    : 0.5;
  const hwAnchor: HighwayInterchangeAnchor = options.highwayAnchor
    ?? plan.highwayConnector?.highwayAnchor
    ?? {
      roadId: primaryHighway.id,
      t: defaultHwT,
      point: { ...pointOnRoadAt(primaryHighway, defaultHwT) },
    };

  let localAnchor = options.localAnchor ?? plan.highwayConnector?.localAnchor;
  if (kind === 'double-trumpet' && !localAnchor && primaryLocal) {
    const defaultLocT = crossing
      ? (crossing.roadA === primaryLocal.id ? crossing.tA : crossing.roadB === primaryLocal.id ? crossing.tB : 0.5)
      : nearestT(primaryLocal, hwAnchor.point).t;
    localAnchor = {
      roadId: primaryLocal.id,
      t: defaultLocT,
      point: { ...pointOnRoadAt(primaryLocal, defaultLocT) },
    };
  }

  let branchEndpoint = options.branchEndpoint ?? plan.highwayConnector?.branchEndpoint;
  if (kind === 'trumpet-to-branch-end' && !branchEndpoint) {
    const autoCand = findBranchEndpointCandidates(project, hwAnchor.point, 700)[0];
    if (autoCand) {
      branchEndpoint = {
        roadId: autoCand.roadId,
        end: autoCand.end,
        point: autoCand.point,
        connectedKind: autoCand.connectedKind,
      };
      if (!localRoads.some(r => r.id === autoCand.roadId)) {
        localRoads.push(project.roads.find(r => r.id === autoCand.roadId)!);
      }
      if (!plan.roadIds.includes(autoCand.roadId)) plan.roadIds.push(autoCand.roadId);
    }
  }

  plan.highwayConnector = {
    kind,
    highwayRoadIds: highwayRoads.map(r => r.id),
    localRoadIds: [...new Set(localRoads.map(r => r.id))],
    highwayAnchor: hwAnchor,
    ...(kind === 'double-trumpet' && localAnchor ? { localAnchor } : {}),
    ...(kind === 'trumpet-to-branch-end' && branchEndpoint ? { branchEndpoint } : {}),
    localEndpointKind: presetMeta.localEndpointKind,
    roundaboutId: options.roundaboutId ?? plan.highwayConnector?.roundaboutId,
    tollPlazaId: existingPlaza?.id ?? plan.highwayConnector?.tollPlazaId,
    connectorNotes: options.note?.trim() || presetMeta.summary,
  };

  if (options.createTollIfPaid !== false && isPaid && !plan.highwayConnector.tollPlazaId) {
    const targetPt = localAnchor?.point ?? branchEndpoint?.point ?? crossing?.point ?? hwAnchor.point;
    const plaza = createTollPlaza(project, {
      associationKind: 'interchange',
      interchangePlanId: plan.id,
      roadId: primaryHighway.id,
      crossingId: options.crossing?.id ?? plan.crossingId,
      position: {
        x: (hwAnchor.point.x + targetPt.x) / 2 + (Math.hypot(hwAnchor.point.x - targetPt.x, hwAnchor.point.z - targetPt.z) < 5 ? 55 : 0),
        y: (hwAnchor.point.y + targetPt.y) / 2,
        z: (hwAnchor.point.z + targetPt.z) / 2 + (Math.hypot(hwAnchor.point.x - targetPt.x, hwAnchor.point.z - targetPt.z) < 5 ? 55 : 0),
      },
    });
    plan.highwayConnector.tollPlazaId = plaza.id;
  }

  return plan;
}
