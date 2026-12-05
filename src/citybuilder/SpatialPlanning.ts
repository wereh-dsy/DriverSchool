import { objectBounds, pointInPolygon } from './CityObjects';
import { boundsOf, planId, pointInRegion, segmentCut } from './PlanningGeometry';
import type {
  BuildingFormIntent,
  BuildingStyleIntent,
  CityFacility,
  CityFacilityCategory,
  CityObject,
  CityProject,
  DevelopmentDensity,
  InternalRoadPolicy,
  PlanningIntentSpec,
  Point,
  RoadNamingPolicy,
  RoadNamingStatus,
  RoadNamingTheme,
  RoadPath,
  UrbanDevelopmentArea,
  UrbanLandUseCategory,
} from './types';

export interface FacilityCategorySpec {
  id: CityFacilityCategory;
  label: string;
  color: string;
  types: string[];
}

export const FACILITY_CATEGORIES: FacilityCategorySpec[] = [
  {
    id: 'transport',
    label: '交通设施',
    color: '#38bdf8',
    types: ['火车站', '高铁站', '地铁站', '长途客运站', '机场', '港口及码头', '其他交通设施'],
  },
  {
    id: 'education',
    label: '教育科研',
    color: '#818cf8',
    types: ['大学', '中学', '小学', '职业院校', '科研院所', '其他教育科研设施'],
  },
  {
    id: 'civic-culture',
    label: '行政文化',
    color: '#fbbf24',
    types: ['市政府', '区政府', '文化宫', '博物馆', '图书馆', '展览馆', '会展中心', '其他行政文化设施'],
  },
  {
    id: 'sports',
    label: '体育设施',
    color: '#34d399',
    types: ['体育场', '体育馆', '体育中心', '游泳馆', '其他体育设施'],
  },
  {
    id: 'medical',
    label: '医疗设施',
    color: '#fb7185',
    types: ['综合医院', '专科医院', '医疗中心', '其他医疗设施'],
  },
  {
    id: 'commercial',
    label: '商业服务',
    color: '#fb923c',
    types: ['大型商业综合体', '商业中心', '购物中心', '其他商业服务设施'],
  },
  {
    id: 'custom',
    label: '自定义设施',
    color: '#a78bfa',
    types: ['自定义设施'],
  },
];

export interface LandUseCategorySpec {
  id: UrbanLandUseCategory;
  label: string;
  color: string;
  fill: string;
  types: string[];
}

export const LAND_USE_CATEGORIES: LandUseCategorySpec[] = [
  {
    id: 'residential',
    label: '居住用地',
    color: '#facc15',
    fill: 'rgba(250, 204, 21, 0.16)',
    types: ['普通居住区', '高密度居住区', '低密度居住区', '混合居住区'],
  },
  {
    id: 'commercial-office',
    label: '商业办公',
    color: '#fb7185',
    fill: 'rgba(251, 113, 133, 0.17)',
    types: ['商业区', '商务办公区', '商住混合区', '综合商业区'],
  },
  {
    id: 'industrial',
    label: '工业物流',
    color: '#94a3b8',
    fill: 'rgba(148, 163, 184, 0.18)',
    types: ['工业区', '工业园区', '物流仓储区', '产业园区'],
  },
  {
    id: 'public-mixed',
    label: '公共服务及其他',
    color: '#2dd4bf',
    fill: 'rgba(45, 212, 191, 0.16)',
    types: ['科教区', '医疗功能区', '综合公共服务区', '混合功能区', '自定义功能区'],
  },
];

export const DENSITY_LABELS: Record<DevelopmentDensity, string> = {
  low: '低密度',
  medium: '中密度',
  high: '高密度',
};

export const BUILDING_FORM_LABELS: Record<BuildingFormIntent, string> = {
  'low-rise': '低层为主',
  mixed: '高低混合',
  'high-rise': '高层为主',
  agent: '由 Agent 自行决定',
};

export const BUILDING_STYLE_LABELS: Record<BuildingStyleIntent, string> = {
  modern: '现代',
  traditional: '传统',
  mixed: '新旧混合',
  agent: '由 Agent 自行决定',
};

export const INTERNAL_ROAD_POLICY_LABELS: Record<InternalRoadPolicy, string> = {
  agent: 'Agent 自行判断（默认）',
  allow: '允许补充内部机动车道路',
  none: '不新增内部机动车道路',
};

export const ROAD_NAMING_THEME_LABELS: Record<RoadNamingTheme, string> = {
  agent: 'Agent 自行决定（默认）',
  history_culture: '历史文化',
  natural_geography: '自然地理',
  science_education: '科教文化',
  directional_place: '方位地名',
  traditional_place: '传统地名',
  custom: '自定义主题',
};

export const SCALE_HINT_LABELS: Record<'small' | 'medium' | 'large', string> = {
  small: '小型',
  medium: '中型',
  large: '大型/市级',
};

export const IMPORTANCE_LABELS: Record<'city' | 'district' | 'neighborhood', string> = {
  city: '市级核心',
  district: '片区级',
  neighborhood: '社区级',
};

export const SPATIAL_PRIORITY_RULES = [
  '1. 用户明确绘制的城市道路、立交与路口拓扑具有最高空间约束，任何开发区填充不得覆盖已有道路。',
  '2. 河流、湖泊、铁路和山体等自然地理与交通干线约束优先保留，建设用地需顺滑避让或做好滨水/护栏衔接。',
  '3. 城市设施（含点位与区域模式）作为专门功能节点与设施用地优先落实，附属广场、停车与出入口由 Agent 统筹。',
  '4. 广场、公园等公共空间不得被普通商业/住宅/工业建筑侵占填充。',
  '5. 城市开发区在不突破自身边界、前述硬约束及相邻过渡关系的前提下，由 Agent 自主组织内部建筑、内部道路与景观。',
];

export function facilityCategorySpec(category: string): FacilityCategorySpec {
  return FACILITY_CATEGORIES.find(c => c.id === category) ?? FACILITY_CATEGORIES[FACILITY_CATEGORIES.length - 1]!;
}

export function landUseCategorySpec(category: string): LandUseCategorySpec {
  return LAND_USE_CATEGORIES.find(c => c.id === category) ?? LAND_USE_CATEGORIES[LAND_USE_CATEGORIES.length - 1]!;
}

export function polygonAreaSqm(points: readonly Point[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a.x * b.z - b.x * a.z;
  }
  return Math.abs(sum) / 2;
}

export function polygonCentroid(points: readonly Point[]): Point {
  if (!points.length) return { x: 0, y: 0, z: 0 };
  if (points.length < 3) {
    return {
      x: points.reduce((s, p) => s + p.x, 0) / points.length,
      y: points.reduce((s, p) => s + (p.y ?? 0), 0) / points.length,
      z: points.reduce((s, p) => s + p.z, 0) / points.length,
    };
  }
  let signedArea = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const cross = a.x * b.z - b.x * a.z;
    signedArea += cross;
    cx += (a.x + b.x) * cross;
    cz += (a.z + b.z) * cross;
  }
  if (Math.abs(signedArea) < 1e-4) {
    return {
      x: points.reduce((s, p) => s + p.x, 0) / points.length,
      y: points.reduce((s, p) => s + (p.y ?? 0), 0) / points.length,
      z: points.reduce((s, p) => s + p.z, 0) / points.length,
    };
  }
  const factor = 1 / (3 * signedArea);
  return {
    x: cx * factor,
    y: points.reduce((s, p) => s + (p.y ?? 0), 0) / points.length,
    z: cz * factor,
  };
}

export function facilityCenter(facility: CityFacility): Point {
  return facility.geometry.kind === 'point'
    ? (facility.geometry.points[0] ?? { x: 0, y: 0, z: 0 })
    : polygonCentroid(facility.geometry.points);
}

export function facilityBounds(facility: CityFacility): CityFacility['region'] {
  const pts = facility.geometry.points;
  if (!pts.length) return { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  if (facility.geometry.kind === 'point') {
    const p = pts[0]!;
    const r = facility.scaleHint === 'large' ? 40 : facility.scaleHint === 'small' ? 16 : 26;
    return { minX: p.x - r, maxX: p.x + r, minZ: p.z - r, maxZ: p.z + r };
  }
  return boundsOf(pts);
}

export function createCityFacility(
  options: {
    id?: string;
    name?: string;
    category: CityFacilityCategory | (string & {});
    facilityType: string;
    geometryMode: 'point' | 'area';
    points: Point[];
    scaleHint?: 'small' | 'medium' | 'large';
    importance?: 'city' | 'district' | 'neighborhood';
    note?: string;
    requirements?: string;
  },
): CityFacility {
  const now = new Date().toISOString();
  const cleanPoints = options.points.map(p => ({ x: p.x, y: p.y ?? 0, z: p.z }));
  const mode = options.geometryMode;
  const facility: CityFacility = {
    id: options.id ?? planId('facility'),
    name: options.name?.trim() || options.facilityType || '新城市设施',
    category: options.category || 'custom',
    facilityType: options.facilityType || '自定义设施',
    geometryMode: mode,
    geometry: { kind: mode === 'area' ? 'polygon' : 'point', points: mode === 'point' ? [cleanPoints[0]!] : cleanPoints },
    savedPoint: mode === 'point' ? { ...cleanPoints[0]! } : undefined,
    savedPolygon: mode === 'area' ? cleanPoints.map(p => ({ ...p })) : undefined,
    region: { minX: 0, maxX: 0, minZ: 0, maxZ: 0 },
    scaleHint: options.scaleHint ?? (['机场', '大学', '火车站', '高铁站', '体育中心', '会展中心'].includes(options.facilityType) ? 'large' : 'medium'),
    importance: options.importance ?? (['市政府', '机场', '火车站', '高铁站', '体育中心', '大型商业综合体'].includes(options.facilityType) ? 'city' : 'district'),
    note: options.note ?? '',
    requirements: options.requirements ?? '',
    constraints: [],
    source: 'user',
    sourceVersion: 1,
    status: 'confirmed',
    locked: false,
    createdAt: now,
    updatedAt: now,
  };
  facility.region = facilityBounds(facility);
  return facility;
}

/**
 * Lossless point <-> area conversion: keeps savedPoint / savedPolygon so
 * converting never destroys previously authored facility coordinates or bounds.
 */
export function convertFacilityGeometryMode(facility: CityFacility, targetMode: 'point' | 'area', defaultRadius = 60): boolean {
  if (facility.locked) throw new Error('设施已锁定，无法切换几何表达。');
  if (facility.geometryMode === targetMode) return false;
  if (targetMode === 'area') {
    const center = facility.geometry.points[0] ?? facility.savedPoint ?? { x: 0, y: 0, z: 0 };
    facility.savedPoint = { ...center };
    const r = facility.scaleHint === 'large' ? Math.max(defaultRadius, 120) : facility.scaleHint === 'small' ? Math.min(defaultRadius, 35) : defaultRadius;
    const polygon = facility.savedPolygon && facility.savedPolygon.length >= 3
      ? facility.savedPolygon.map(p => ({ ...p }))
      : [
          { x: center.x - r, y: center.y ?? 0, z: center.z - r * 0.75 },
          { x: center.x + r, y: center.y ?? 0, z: center.z - r * 0.75 },
          { x: center.x + r, y: center.y ?? 0, z: center.z + r * 0.75 },
          { x: center.x - r, y: center.y ?? 0, z: center.z + r * 0.75 },
        ];
    facility.geometryMode = 'area';
    facility.geometry = { kind: 'polygon', points: polygon };
  } else {
    if (facility.geometry.points.length >= 3) {
      facility.savedPolygon = facility.geometry.points.map(p => ({ ...p }));
    }
    const center = facility.savedPoint ? { ...facility.savedPoint } : polygonCentroid(facility.geometry.points);
    facility.geometryMode = 'point';
    facility.geometry = { kind: 'point', points: [center] };
  }
  facility.region = facilityBounds(facility);
  facility.updatedAt = new Date().toISOString();
  return true;
}

export function hitCityFacility(project: CityProject, world: Point, tolerance: number): CityFacility | undefined {
  let best: { facility: CityFacility; dist: number } | undefined;
  for (const facility of project.cityFacilities ?? []) {
    let dist = Infinity;
    if (facility.geometryMode === 'area' && facility.geometry.points.length >= 3) {
      if (pointInPolygon(world, facility.geometry.points)) dist = 0;
      else dist = Math.min(...facility.geometry.points.map(p => Math.hypot(p.x - world.x, p.z - world.z)));
    } else {
      const p = facility.geometry.points[0];
      if (p) dist = Math.hypot(p.x - world.x, p.z - world.z);
    }
    if (dist <= tolerance && (!best || dist < best.dist)) best = { facility, dist };
  }
  return best?.facility;
}

export function createDevelopmentArea(options: {
  id?: string;
  name?: string;
  landUseCategory: UrbanLandUseCategory | (string & {});
  landUseType: string;
  boundary: Point[];
  density?: DevelopmentDensity;
  buildingForm?: BuildingFormIntent;
  buildingStyle?: BuildingStyleIntent;
  internalRoadPolicy?: InternalRoadPolicy;
  namingTheme?: RoadNamingTheme;
  customNamingTheme?: string;
  blockIds?: string[];
  note?: string;
  requirements?: string;
}): UrbanDevelopmentArea {
  const now = new Date().toISOString();
  const boundary = options.boundary.map(p => ({ x: p.x, y: p.y ?? 0, z: p.z }));
  if (boundary.length > 2 && Math.hypot(boundary[0]!.x - boundary.at(-1)!.x, boundary[0]!.z - boundary.at(-1)!.z) < 0.05) {
    boundary.pop();
  }
  const defaultDensity: DevelopmentDensity =
    options.landUseType.includes('高密度') || options.landUseType.includes('商务') || options.landUseType.includes('综合') ? 'high'
      : options.landUseType.includes('低密度') ? 'low' : 'medium';
  return {
    id: options.id ?? planId('devarea'),
    name: options.name?.trim() || options.landUseType || '新城市开发区',
    landUseCategory: options.landUseCategory,
    landUseType: options.landUseType || '混合功能区',
    density: options.density ?? defaultDensity,
    buildingForm: options.buildingForm ?? 'agent',
    buildingStyle: options.buildingStyle ?? 'agent',
    internalRoadPolicy: options.internalRoadPolicy ?? 'agent',
    namingTheme: options.namingTheme ?? 'agent',
    customNamingTheme: options.customNamingTheme,
    boundary,
    region: boundsOf(boundary),
    blockIds: options.blockIds ? [...options.blockIds] : undefined,
    note: options.note ?? '',
    requirements: options.requirements ?? '',
    constraints: [],
    source: 'user',
    sourceVersion: 1,
    locked: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function hitDevelopmentArea(project: CityProject, world: Point, tolerance: number): UrbanDevelopmentArea | undefined {
  let best: { area: UrbanDevelopmentArea; score: number } | undefined;
  for (const area of project.developmentAreas ?? []) {
    if (area.boundary.length < 3) continue;
    const inside = pointInPolygon(world, area.boundary);
    const vertexDist = Math.min(...area.boundary.map(p => Math.hypot(p.x - world.x, p.z - world.z)));
    if (!inside && vertexDist > tolerance) continue;
    // Prefer smaller/tighter areas when nested
    const areaScore = inside ? polygonAreaSqm(area.boundary) : 1e12 + vertexDist;
    if (!best || areaScore < best.score) best = { area, score: areaScore };
  }
  return best?.area;
}

export function facilityPlanningIntent(facility: CityFacility): PlanningIntentSpec {
  if (facility.locked) {
    return {
      mode: 'fixed',
      attributes: {
        locationAndBounds: 'fixed',
        facilityType: 'fixed',
        name: 'fixed',
        internalLayoutAndAncillary: 'agent_design',
      },
      note: facility.note,
      requirements: facility.requirements,
      source: 'user',
    };
  }
  return facility.planningIntent ?? {
    mode: 'fixed',
    attributes: {
      locationAndBounds: 'fixed',
      facilityType: 'fixed',
      name: 'fixed',
      internalLayoutAndAncillary: 'agent_design',
    },
    note: facility.note,
    requirements: facility.requirements,
    source: 'default',
  };
}

export function developmentAreaPlanningIntent(area: UrbanDevelopmentArea): PlanningIntentSpec {
  if (area.locked) {
    return {
      mode: 'fixed',
      attributes: {
        boundary: 'fixed',
        landUseType: 'fixed',
        buildingDetails: 'agent_design',
      },
      note: area.note,
      requirements: area.requirements,
      source: 'user',
    };
  }
  return area.planningIntent ?? {
    mode: 'reference',
    attributes: {
      boundary: 'fixed',
      landUseType: 'fixed',
      density: 'fixed',
      buildingForm: area.buildingForm === 'agent' ? 'agent_design' : 'reference',
      buildingStyle: area.buildingStyle === 'agent' ? 'agent_design' : 'reference',
      internalRoads: area.internalRoadPolicy === 'none' ? 'fixed' : area.internalRoadPolicy === 'allow' ? 'reference' : 'agent_design',
      buildingDetails: 'agent_design',
    },
    note: area.note,
    requirements: area.requirements,
    source: 'default',
  };
}

function polygonsOverlapOrContain(polyA: readonly Point[], polyB: readonly Point[]): 'contains-b' | 'contains-a' | 'overlap' | 'none' {
  if (polyA.length < 3 || polyB.length < 3) return 'none';
  const aInB = polyA.filter(p => pointInRegion(p, polyB, 0.5)).length;
  const bInA = polyB.filter(p => pointInRegion(p, polyA, 0.5)).length;
  if (bInA === polyB.length) return 'contains-b';
  if (aInB === polyA.length) return 'contains-a';
  if (bInA > 0 || aInB > 0) return 'overlap';
  for (let i = 0; i < polyA.length; i++) {
    const a1 = polyA[i]!, a2 = polyA[(i + 1) % polyA.length]!;
    for (let j = 0; j < polyB.length; j++) {
      if (segmentCut(a1, a2, polyB[j]!, polyB[(j + 1) % polyB.length]!) !== undefined) return 'overlap';
    }
  }
  return 'none';
}

function boundsTouchOrOverlap(
  a: { minX: number; maxX: number; minZ: number; maxZ: number },
  b: { minX: number; maxX: number; minZ: number; maxZ: number },
  pad = 0,
): boolean {
  return a.minX - pad <= b.maxX && a.maxX + pad >= b.minX && a.minZ - pad <= b.maxZ && a.maxZ + pad >= b.minZ;
}

export interface SpatialRelationSummary {
  developmentAreaRelations: Array<{
    areaId: string;
    areaName: string;
    containedFacilityIds: string[];
    overlappingFacilityIds: string[];
    adjacentAreaIds: string[];
    overlappingAreaIds: string[];
    overlappingPublicSpaceIds: string[];
    overlappingNaturalIds: string[];
  }>;
  conflicts: Array<{
    kind: 'area-overlap' | 'facility-area-overlap' | 'area-public-overlap' | 'area-nature-overlap';
    idA: string;
    idB: string;
    relation: 'contains' | 'contained-by' | 'overlap';
    priorityWinnerId: string;
    detail: string;
  }>;
}

export function analyzeSpatialRelations(project: CityProject): SpatialRelationSummary {
  const areas = project.developmentAreas ?? [];
  const facilities = project.cityFacilities ?? [];
  const publicSpaces = project.cityObjects.filter(o => o.type === 'public');
  const natureObjects = project.cityObjects.filter(o => ['river', 'lake', 'railway', 'terrain'].includes(o.type));

  const conflicts: SpatialRelationSummary['conflicts'] = [];
  const developmentAreaRelations: SpatialRelationSummary['developmentAreaRelations'] = [];

  for (let i = 0; i < areas.length; i++) {
    const area = areas[i]!;
    const containedFacilityIds: string[] = [];
    const overlappingFacilityIds: string[] = [];
    const adjacentAreaIds: string[] = [];
    const overlappingAreaIds: string[] = [];
    const overlappingPublicSpaceIds: string[] = [];
    const overlappingNaturalIds: string[] = [];

    for (const f of facilities) {
      if (!boundsTouchOrOverlap(area.region, f.region, 2)) continue;
      if (f.geometryMode === 'point') {
        const pt = facilityCenter(f);
        if (pointInRegion(pt, area.boundary, 0.5)) {
          containedFacilityIds.push(f.id);
          conflicts.push({
            kind: 'facility-area-overlap',
            idA: f.id,
            idB: area.id,
            relation: 'contained-by',
            priorityWinnerId: f.id,
            detail: `城市设施「${f.name}」位于开发区「${area.name}」内部；保留双方规划，设施节点及附属空间优先落实。`,
          });
        }
      } else {
        const rel = polygonsOverlapOrContain(area.boundary, f.geometry.points);
        if (rel === 'contains-b') {
          containedFacilityIds.push(f.id);
          conflicts.push({
            kind: 'facility-area-overlap',
            idA: f.id,
            idB: area.id,
            relation: 'contained-by',
            priorityWinnerId: f.id,
            detail: `城市设施用地「${f.name}」位于开发区「${area.name}」内部；优先划定设施专有范围，周围用地按开发区建设。`,
          });
        } else if (rel === 'overlap' || rel === 'contains-a') {
          overlappingFacilityIds.push(f.id);
          conflicts.push({
            kind: 'facility-area-overlap',
            idA: f.id,
            idB: area.id,
            relation: 'overlap',
            priorityWinnerId: f.id,
            detail: `城市设施用地「${f.name}」与开发区「${area.name}」边界重叠；设施用地优先，边界协调交给 Agent 或用户确认。`,
          });
        }
      }
    }

    for (let j = 0; j < areas.length; j++) {
      if (i === j) continue;
      const other = areas[j]!;
      if (!boundsTouchOrOverlap(area.region, other.region, 25)) continue;
      const rel = boundsTouchOrOverlap(area.region, other.region, 0)
        ? polygonsOverlapOrContain(area.boundary, other.boundary)
        : 'none';
      if (rel === 'none') {
        adjacentAreaIds.push(other.id);
      } else {
        overlappingAreaIds.push(other.id);
        if (i < j) {
          conflicts.push({
            kind: 'area-overlap',
            idA: area.id,
            idB: other.id,
            relation: rel === 'contains-b' ? 'contains' : rel === 'contains-a' ? 'contained-by' : 'overlap',
            priorityWinnerId: area.id,
            detail: `开发区「${area.name}」与「${other.name}」范围存在交叉/包含，保留双份意图供用户确认或由 Agent 协调过渡。`,
          });
        }
      }
    }

    for (const pub of publicSpaces) {
      if (!boundsTouchOrOverlap(area.region, pub.region, 0)) continue;
      if (pub.geometry.kind === 'polygon' && polygonsOverlapOrContain(area.boundary, pub.geometry.points) !== 'none') {
        overlappingPublicSpaceIds.push(pub.id);
        conflicts.push({
          kind: 'area-public-overlap',
          idA: pub.id,
          idB: area.id,
          relation: 'overlap',
          priorityWinnerId: pub.id,
          detail: `公共空间「${pub.name}」与开发区「${area.name}」重叠；广场/公园范围优先保留，禁止填充普通建筑。`,
        });
      }
    }

    for (const nat of natureObjects) {
      if (!boundsTouchOrOverlap(area.region, nat.region, 0)) continue;
      const hit = nat.geometry.kind === 'polygon'
        ? polygonsOverlapOrContain(area.boundary, nat.geometry.points) !== 'none'
        : nat.geometry.points.some(p => pointInRegion(p, area.boundary, 2));
      if (hit) {
        overlappingNaturalIds.push(nat.id);
        conflicts.push({
          kind: 'area-nature-overlap',
          idA: nat.id,
          idB: area.id,
          relation: 'overlap',
          priorityWinnerId: nat.id,
          detail: `自然地理/铁路对象「${nat.name}」与开发区「${area.name}」交叠；自然水系、地形和铁路优先保留，不得填占。`,
        });
      }
    }

    developmentAreaRelations.push({
      areaId: area.id,
      areaName: area.name,
      containedFacilityIds,
      overlappingFacilityIds,
      adjacentAreaIds,
      overlappingAreaIds,
      overlappingPublicSpaceIds,
      overlappingNaturalIds,
    });
  }

  return { developmentAreaRelations, conflicts };
}

const FACILITY_MATCH_RULES: Array<{
  keywords: string[];
  category: CityFacilityCategory;
  facilityType: string;
}> = [
  { keywords: ['高铁站'], category: 'transport', facilityType: '高铁站' },
  { keywords: ['火车站', '铁路客运站', '站前'], category: 'transport', facilityType: '火车站' },
  { keywords: ['地铁站', '轨道站'], category: 'transport', facilityType: '地铁站' },
  { keywords: ['客运站', '汽车站', '枢纽站'], category: 'transport', facilityType: '长途客运站' },
  { keywords: ['机场', '航站楼'], category: 'transport', facilityType: '机场' },
  { keywords: ['港口', '码头', '港区'], category: 'transport', facilityType: '港口及码头' },
  { keywords: ['大学', '学院', '高校', '校园'], category: 'education', facilityType: '大学' },
  { keywords: ['中学', '高中', '初中'], category: 'education', facilityType: '中学' },
  { keywords: ['小学'], category: 'education', facilityType: '小学' },
  { keywords: ['职业', '技校', '职院'], category: 'education', facilityType: '职业院校' },
  { keywords: ['科研', '研究院', '研究所', '实验室'], category: 'education', facilityType: '科研院所' },
  { keywords: ['市政府', '政务中心', '市政厅'], category: 'civic-culture', facilityType: '市政府' },
  { keywords: ['区政府'], category: 'civic-culture', facilityType: '区政府' },
  { keywords: ['文化宫', '文化中心', '大剧院'], category: 'civic-culture', facilityType: '文化宫' },
  { keywords: ['博物馆'], category: 'civic-culture', facilityType: '博物馆' },
  { keywords: ['图书馆'], category: 'civic-culture', facilityType: '图书馆' },
  { keywords: ['展览馆'], category: 'civic-culture', facilityType: '展览馆' },
  { keywords: ['会展', '博览中心'], category: 'civic-culture', facilityType: '会展中心' },
  { keywords: ['体育中心', '奥体'], category: 'sports', facilityType: '体育中心' },
  { keywords: ['体育场'], category: 'sports', facilityType: '体育场' },
  { keywords: ['体育馆'], category: 'sports', facilityType: '体育馆' },
  { keywords: ['游泳馆'], category: 'sports', facilityType: '游泳馆' },
  { keywords: ['综合医院', '人民医院', '第一医院', '中心医院', '医院'], category: 'medical', facilityType: '综合医院' },
  { keywords: ['专科医院', '中医院', '妇幼'], category: 'medical', facilityType: '专科医院' },
  { keywords: ['医疗中心', '疾控'], category: 'medical', facilityType: '医疗中心' },
  { keywords: ['综合体', '万达', '吾悦', '天街'], category: 'commercial', facilityType: '大型商业综合体' },
  { keywords: ['购物中心', 'mall', '商场'], category: 'commercial', facilityType: '购物中心' },
  { keywords: ['商业中心'], category: 'commercial', facilityType: '商业中心' },
];

const LAND_USE_MATCH_RULES: Array<{
  keywords: string[];
  category: UrbanLandUseCategory;
  landUseType: string;
}> = [
  { keywords: ['高密度居住', '高层住宅', '高密度住宅'], category: 'residential', landUseType: '高密度居住区' },
  { keywords: ['低密度居住', '别墅', '低层住宅'], category: 'residential', landUseType: '低密度居住区' },
  { keywords: ['混合居住'], category: 'residential', landUseType: '混合居住区' },
  { keywords: ['居住区', '住宅区', '居住用地', '小区'], category: 'residential', landUseType: '普通居住区' },
  { keywords: ['商务办公', '办公区', 'cbd', '金融区', '写字楼'], category: 'commercial-office', landUseType: '商务办公区' },
  { keywords: ['商住混合', '商住'], category: 'commercial-office', landUseType: '商住混合区' },
  { keywords: ['综合商业'], category: 'commercial-office', landUseType: '综合商业区' },
  { keywords: ['商业区', '商业街'], category: 'commercial-office', landUseType: '商业区' },
  { keywords: ['物流', '仓储'], category: 'industrial', landUseType: '物流仓储区' },
  { keywords: ['产业园', '高新区', '经开区', '软件园'], category: 'industrial', landUseType: '产业园区' },
  { keywords: ['工业园'], category: 'industrial', landUseType: '工业园区' },
  { keywords: ['工业区', '厂房'], category: 'industrial', landUseType: '工业区' },
  { keywords: ['科教区', '大学城', '高教区'], category: 'public-mixed', landUseType: '科教区' },
  { keywords: ['医疗功能'], category: 'public-mixed', landUseType: '医疗功能区' },
  { keywords: ['公共服务区'], category: 'public-mixed', landUseType: '综合公共服务区' },
  { keywords: ['混合功能'], category: 'public-mixed', landUseType: '混合功能区' },
];

function matchFacilityFromText(text: string): { category: CityFacilityCategory; facilityType: string } | undefined {
  const lower = text.toLowerCase();
  for (const rule of FACILITY_MATCH_RULES) {
    if (rule.keywords.some(k => lower.includes(k))) {
      return { category: rule.category, facilityType: rule.facilityType };
    }
  }
  return undefined;
}

function matchLandUseFromText(text: string): { category: UrbanLandUseCategory; landUseType: string } | undefined {
  const lower = text.toLowerCase();
  for (const rule of LAND_USE_MATCH_RULES) {
    if (rule.keywords.some(k => lower.includes(k))) {
      return { category: rule.category, landUseType: rule.landUseType };
    }
  }
  return undefined;
}

function legacyRequirementText(obj: CityObject): string {
  return [obj.requirements, obj.style ? `原风格提示:${obj.style}` : '', obj.heightHint ? `原高度提示:${obj.heightHint}` : '']
    .filter(Boolean)
    .join('；');
}

function toLegacySource(obj: CityObject): CityFacility['legacySource'] {
  return {
    objectId: obj.id,
    type: obj.type,
    buildingMode: obj.buildingMode,
    buildingType: obj.buildingType,
    style: obj.style,
    heightHint: obj.heightHint,
  };
}

function convertObjectToFacility(obj: CityObject, mode: 'point' | 'area', category: CityFacilityCategory | (string & {}), facilityType: string): CityFacility {
  const pts = obj.geometry.points.map(p => ({ ...p }));
  const facility: CityFacility = {
    id: obj.id,
    name: obj.name,
    category,
    facilityType,
    geometryMode: mode,
    geometry: { kind: mode === 'area' ? 'polygon' : 'point', points: mode === 'point' ? [pts[0] ?? { x: 0, y: 0, z: 0 }] : pts },
    savedPoint: mode === 'point' ? { ...(pts[0] ?? { x: 0, y: 0, z: 0 }) } : polygonCentroid(pts),
    savedPolygon: mode === 'area' ? pts.map(p => ({ ...p })) : undefined,
    region: objectBounds(obj),
    scaleHint: obj.scaleHint ?? (obj.type === 'landmark' ? 'large' : 'medium'),
    importance: obj.type === 'landmark' ? 'city' : 'district',
    note: obj.note,
    requirements: legacyRequirementText(obj),
    planningIntent: obj.planningIntent ? structuredClone(obj.planningIntent) : undefined,
    constraints: structuredClone(obj.constraints ?? []),
    source: obj.source,
    sourceVersion: 1,
    status: obj.status,
    locked: obj.locked,
    legacySource: toLegacySource(obj),
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt || obj.createdAt,
  };
  facility.region = facilityBounds(facility);
  return facility;
}

function convertObjectToDevelopmentArea(
  obj: CityObject,
  category: UrbanLandUseCategory | (string & {}),
  landUseType: string,
): UrbanDevelopmentArea {
  const boundary = obj.geometry.points.map(p => ({ ...p }));
  if (boundary.length > 2 && Math.hypot(boundary[0]!.x - boundary.at(-1)!.x, boundary[0]!.z - boundary.at(-1)!.z) < 0.05) {
    boundary.pop();
  }
  const styleText = `${obj.style ?? ''}${obj.note ?? ''}`;
  const buildingStyle: BuildingStyleIntent = styleText.includes('传统') || styleText.includes('中式') ? 'traditional'
    : styleText.includes('现代') ? 'modern'
      : styleText.includes('混合') ? 'mixed' : 'agent';
  const buildingForm: BuildingFormIntent = obj.heightHint === 'high' ? 'high-rise'
    : obj.heightHint === 'low' ? 'low-rise'
      : obj.heightHint === 'medium' ? 'mixed' : 'agent';
  const density: DevelopmentDensity = obj.heightHint === 'high' || landUseType.includes('高密度') ? 'high'
    : obj.heightHint === 'low' || landUseType.includes('低密度') ? 'low' : 'medium';

  return {
    id: obj.id,
    name: obj.name,
    landUseCategory: category,
    landUseType,
    density,
    buildingForm,
    buildingStyle,
    internalRoadPolicy: 'agent',
    namingTheme: 'agent',
    boundary,
    region: boundsOf(boundary.length ? boundary : [{ x: 0, y: 0, z: 0 }]),
    note: obj.note,
    requirements: legacyRequirementText(obj),
    planningIntent: obj.planningIntent ? structuredClone(obj.planningIntent) : undefined,
    constraints: structuredClone(obj.constraints ?? []),
    legacySource: toLegacySource(obj),
    source: obj.source,
    sourceVersion: 1,
    locked: obj.locked,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt || obj.createdAt,
  };
}

/**
 * Migrates legacy 'building' and 'landmark' CityObjects cleanly into unified
 * CityFacility and UrbanDevelopmentArea models while keeping backups & leaving
 * ambiguous building polygons untouched for explicit user confirmation.
 */
export function migrateLegacyBuildingObjects(project: CityProject): boolean {
  project.cityFacilities ??= [];
  project.developmentAreas ??= [];
  project.cityBlocks ??= [];
  project.blockAssignments ??= [];
  project.legacySpatialBackups ??= [];
  project.pendingLegacyObjectIds ??= [];

  if (project.spatialMigrationVersion === 1) return false;
  project.spatialMigrationVersion = 1;
  project.spatialPlanningVersion = 1;

  const remainingObjects: CityObject[] = [];
  const pendingIds = new Set(project.pendingLegacyObjectIds);
  let changed = false;

  for (const obj of project.cityObjects) {
    if (obj.type !== 'building' && obj.type !== 'landmark') {
      remainingObjects.push(obj);
      continue;
    }

    const searchText = `${obj.name} ${obj.buildingType ?? ''} ${obj.note} ${obj.requirements ?? ''}`;
    const matchedFacility = matchFacilityFromText(searchText);
    const matchedLandUse = matchLandUseFromText(searchText);

    // Backup original untouched snapshot for zero-loss rollback
    if (!project.legacySpatialBackups.some(b => b.id === obj.id)) {
      project.legacySpatialBackups.push(structuredClone(obj));
    }

    if (obj.type === 'landmark') {
      if (!project.cityFacilities.some(f => f.id === obj.id)) {
        const mode = obj.geometry.kind === 'polygon' && obj.geometry.points.length >= 3 ? 'area' : 'point';
        const cat = matchedFacility?.category ?? 'civic-culture';
        const fType = matchedFacility?.facilityType ?? (obj.buildingType?.trim() || '地标建筑');
        project.cityFacilities.push(convertObjectToFacility(obj, mode, cat, fType));
      }
      pendingIds.delete(obj.id);
      changed = true;
      continue;
    }

    // Legacy building point -> CityFacility point
    if (obj.geometry.kind !== 'polygon' || obj.buildingMode === 'point' || obj.geometry.points.length < 3) {
      if (!project.cityFacilities.some(f => f.id === obj.id)) {
        const cat = matchedFacility?.category ?? 'custom';
        const fType = matchedFacility?.facilityType ?? (obj.buildingType?.trim() || '城市建筑设施');
        project.cityFacilities.push(convertObjectToFacility(obj, 'point', cat, fType));
      }
      pendingIds.delete(obj.id);
      changed = true;
      continue;
    }

    // Legacy building area -> unambiguous facility OR unambiguous land-use OR hold for user confirmation!
    if (matchedFacility) {
      if (!project.cityFacilities.some(f => f.id === obj.id)) {
        project.cityFacilities.push(convertObjectToFacility(obj, 'area', matchedFacility.category, matchedFacility.facilityType));
      }
      pendingIds.delete(obj.id);
      changed = true;
      continue;
    }

    if (matchedLandUse) {
      if (!project.developmentAreas.some(a => a.id === obj.id)) {
        project.developmentAreas.push(convertObjectToDevelopmentArea(obj, matchedLandUse.category, matchedLandUse.landUseType));
      }
      pendingIds.delete(obj.id);
      changed = true;
      continue;
    }

    // Ambiguous legacy building area: do NOT guess! Retain original CityObject & enqueue explicit confirmation.
    remainingObjects.push(obj);
    pendingIds.add(obj.id);
    changed = true;
  }

  project.cityObjects = remainingObjects;
  project.pendingLegacyObjectIds = [...pendingIds].filter(id => remainingObjects.some(o => o.id === id));
  return changed;
}

export function confirmLegacyObjectAsFacility(
  project: CityProject,
  objectId: string,
  category: CityFacilityCategory | (string & {}),
  facilityType: string,
): CityFacility {
  const obj = project.cityObjects.find(o => o.id === objectId);
  if (!obj) throw new Error('待确认的旧对象不存在。');
  project.legacySpatialBackups ??= [];
  if (!project.legacySpatialBackups.some(b => b.id === obj.id)) {
    project.legacySpatialBackups.push(structuredClone(obj));
  }
  const mode = obj.geometry.kind === 'polygon' && obj.geometry.points.length >= 3 ? 'area' : 'point';
  const facility = convertObjectToFacility(obj, mode, category, facilityType);
  project.cityFacilities ??= [];
  project.cityFacilities.push(facility);
  project.cityObjects = project.cityObjects.filter(o => o.id !== objectId);
  project.pendingLegacyObjectIds = (project.pendingLegacyObjectIds ?? []).filter(id => id !== objectId);
  return facility;
}

export function confirmLegacyObjectAsDevelopmentArea(
  project: CityProject,
  objectId: string,
  landUseCategory: UrbanLandUseCategory | (string & {}),
  landUseType: string,
): UrbanDevelopmentArea {
  const obj = project.cityObjects.find(o => o.id === objectId);
  if (!obj || obj.geometry.points.length < 3) throw new Error('待确认的旧区域对象不存在或边界点不足。');
  project.legacySpatialBackups ??= [];
  if (!project.legacySpatialBackups.some(b => b.id === obj.id)) {
    project.legacySpatialBackups.push(structuredClone(obj));
  }
  const area = convertObjectToDevelopmentArea(obj, landUseCategory, landUseType);
  project.developmentAreas ??= [];
  project.developmentAreas.push(area);
  project.cityObjects = project.cityObjects.filter(o => o.id !== objectId);
  project.pendingLegacyObjectIds = (project.pendingLegacyObjectIds ?? []).filter(id => id !== objectId);
  return area;
}

/**
 * Restores legacy building/landmark objects from backups for rollback compatibility.
 */
export function rollbackSpatialPlanningMigration(project: CityProject): number {
  const backups = project.legacySpatialBackups ?? [];
  if (!backups.length) return 0;
  let restored = 0;
  const existingObjIds = new Set(project.cityObjects.map(o => o.id));
  const backupIds = new Set(backups.map(b => b.id));
  for (const snap of backups) {
    if (!existingObjIds.has(snap.id)) {
      project.cityObjects.push(structuredClone(snap));
      restored++;
    }
  }
  project.cityFacilities = (project.cityFacilities ?? []).filter(f => !backupIds.has(f.id));
  project.developmentAreas = (project.developmentAreas ?? []).filter(a => !backupIds.has(a.id));
  project.pendingLegacyObjectIds = [];
  project.legacySpatialBackups = [];
  delete project.spatialMigrationVersion;
  return restored;
}

export function effectiveRoadNamingStatus(road: RoadPath): RoadNamingStatus {
  const trimmed = road.name?.trim() ?? '';
  if (road.namingStatus) {
    if (road.namingStatus === 'user_confirmed' && (!trimmed || trimmed.startsWith('未命名道路'))) return 'unnamed';
    return road.namingStatus;
  }
  if (!trimmed || trimmed.startsWith('未命名道路')) return 'unnamed';
  return 'user_confirmed';
}

export function defaultRoadNamingPolicy(project: CityProject): RoadNamingPolicy {
  return project.roadNamingPolicy ?? {
    defaultTheme: 'agent',
    keepConfirmedNames: true,
    internalRoadRule: 'functional-id-only',
    note: '已确定道路名称必须严格保留；Agent 仅对新增城市道路按分区主题批量提出命名建议，园区/校园/小区内部通道仅使用功能标识或内部名称，不占用正式城市道路命名体系。',
  };
}
