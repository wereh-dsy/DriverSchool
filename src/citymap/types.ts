import type {
  CityIntersection, CityMapData, CityPoint, CityRoad, CityRoadClass, IntersectionPort,
  LaneMovement, RoadEndpoint, RoadFunction, RoadType, TravelDirection,
} from '../world/city/CityMapData';
import type { RoadSignDestination, RoadSignSize, RoadSignTemplate, RoadSignType } from '../world/city/RoadSignData';
import type { CityRoadNetwork } from '../world/city/CityRoadNetwork';
import type { RoadSpatialIndex } from './SpatialIndex';

export type { CityPoint } from '../world/city/CityMapData';

/** Identity of the authored map a plan was built on. `sha256` is of the authors'
 * source file, so a plan built on an edited map is detectable after reload. */
export interface MapSourceMeta {
  key: string;
  path: string;
  name: string;
  version: number;
  schemaVersion: number;
  sha256: string;
  sizeBytes: number;
}

export interface ScenarioBase extends MapSourceMeta { loadedAt: string }

export type LevelTag = '上层' | '中层' | '地面' | '下层' | '待确认';
export type OverlapRelation =
  | 'at-grade-crossing' | 'linked-at-grade' | 'linked-separated'
  | 'grade-separated' | 'same-level-unconfirmed';

export const OVERLAP_RELATION_LABEL: Record<OverlapRelation, string> = {
  'at-grade-crossing': '平面交叉（同一路口）',
  'linked-at-grade': '端部连接（同层）',
  'linked-separated': '连接段衔接（不同层）',
  'grade-separated': '立体叠交（无直接连接）',
  'same-level-unconfirmed': '同层投影重叠（待确认）',
};

export const ROAD_FUNCTION_LABEL: Record<RoadFunction, string> = {
  expressway: '快速路', arterial: '主干路', collector: '次干路', local: '支路',
  frontage: '辅路', ramp: '匝道', connector: '连接线',
};

export const ROAD_TYPE_LABEL: Record<RoadType | 'unset', string> = {
  urban_2lane: '城市二车道', urban_4lane: '城市四车道', urban_6lane: '城市六车道',
  highway: '公路', ramp_1: '单车道匝道', unset: '未标注',
};

export const TRAVEL_DIRECTION_LABEL: Record<TravelDirection, string> = {
  'two-way': '双向', forward: '顺向单行（沿中心线）', reverse: '逆向单行（逆中心线）',
};

export const LANE_MOVEMENT_LABEL: Record<LaneMovement, string> = {
  straight: '直行', left: '左转', right: '右转',
  'straight-left': '直行+左转', 'straight-right': '直行+右转', 'left-right': '左转+右转',
};

export type NodeMode = 'corner' | 'smooth';

export interface SnapRef {
  nodeIndex: number;
  kind: 'endpoint' | 'node' | 'centerline' | 'junction';
  point: CityPoint;
  y: number;
  roadId?: string;
  end?: 'start' | 'end';
  node?: number;
}

export interface CrossingIntent {
  id: string;
  point: CityPoint;
  y: number;
  roadId: string;
  otherRoadId?: string;
  otherRoadName?: string;
  mode: 'at-grade' | 'grade-separated' | 'agent';
  intent?: string;
}

export interface PlannedMarking {
  id: string;
  kind: 'lane-line' | 'stop-line' | 'arrow' | 'crosswalk';
  position: CityPoint;
  heading: number;
  length: number;
  width?: number;
  roadId?: string;
  intent?: string;
}

export interface PlannedStreetlight {
  id: string;
  position: CityPoint;
  heading: number;
  height?: number;
  roadId?: string;
  intent?: string;
}

export interface BaseStreetlight {
  id: string;
  prefabId: string;
  position: CityPoint;
  rotation: number;
  label?: string;
}

export interface RoadEdit {
  /** Complete Agent-authored road; later manual fields override it. */
  native?: CityRoad;
  displayName?: string;
  roadNameId?: string;
  type?: RoadType;
  roadClass?: CityRoadClass;
  laneCount?: number;
  laneWidth?: number;
  speedLimit?: number;
  travelDirection?: TravelDirection;
  elevationMode?: 'ground' | 'elevated' | 'custom';
  elevation?: number;
  centerline?: CityPoint[];
  /** Authoritative control points when the user edits a smoothed road. */
  controls?: CityPoint[];
  nodeModes?: NodeMode[];
  curveStrength?: number[];
  snaps?: (SnapRef | null)[];
  intent?: string;
}

export interface PlannedRoad {
  native?: CityRoad;
  id: string;
  displayName: string;
  roadNameId?: string;
  type: RoadType;
  roadClass: CityRoadClass;
  /** Control points. Rendering and export sample these using nodeModes. */
  centerline: CityPoint[];
  laneCount: number;
  laneWidth: number;
  travelDirection: TravelDirection;
  speedLimit: number;
  elevationMode: 'ground' | 'elevated' | 'custom';
  elevation?: number;
  shoulders?: { left: number; right: number };
  sidewalk?: boolean;
  markings?: boolean;
  /** draft = approximate corridor for an Agent to refine; authored = fixed. */
  geometryStatus: 'draft' | 'authored';
  nodeModes?: NodeMode[];
  curveStrength?: number[];
  snaps?: (SnapRef | null)[];
  intent?: string;
}

export interface SignalEdit {
  native?: PlannedSignal;
  position?: CityPoint;
  heading?: number;
  headHeight?: number;
  laneCount?: number;
  movements?: LaneMovement[];
  intent?: string;
}

export interface SignEdit {
  native?: import('../world/city/RoadSignData').RoadSignDefinition;
  position?: CityPoint;
  heading?: number;
  type?: RoadSignType;
  size?: RoadSignSize;
  template?: RoadSignTemplate;
  text?: string;
  speedLimitKmh?: number;
  intent?: string;
}

export interface PlannedSignal {
  native?: Partial<SignalFeature>;
  id: string;
  junctionId?: string;
  roadId?: string;
  port?: IntersectionPort;
  position: CityPoint;
  heading: number;
  headHeight?: number;
  laneCount?: number;
  movements?: LaneMovement[];
  intent?: string;
}

export interface PlannedSign {
  native?: import('../world/city/RoadSignData').RoadSignDefinition;
  id: string;
  type: RoadSignType;
  template: RoadSignTemplate;
  size: RoadSignSize;
  roadId: string;
  position: CityPoint;
  heading: number;
  destinations?: RoadSignDestination[];
  speedLimitKmh?: number;
  text?: string;
  intent?: string;
}

export interface PlannedLink {
  id: string;
  from: RoadEndpoint;
  to: RoadEndpoint;
  intent?: string;
}

/** A point along a road, used for naming-range endpoints and anchors. */
export interface NamingRangePoint {
  roadId: string;
  /** 0 = road start point, 1 = road end point. */
  offset: number;
  point: CityPoint;
}

export interface NamingPathStep {
  roadId: string;
  direction: 'forward' | 'reverse';
  /** Traversal offsets of this step: forward 0→1, reverse 1→0, ends may be partial. */
  startOffset: number;
  endOffset: number;
}

export interface NamingPath {
  steps: NamingPathStep[];
  start: NamingRangePoint;
  end: NamingRangePoint;
  anchors: NamingRangePoint[];
}

/** A road name is macro data separate from segment specifications. All listed
 * segments share the name even though their lane/speed geometry stays individual. */
export interface RoadNameGroup {
  id: string;
  name: string;
  roadIds: string[];
  baseNameId?: string;
  intent?: string;
  /** Ordered naming path; roadIds remains as a compatibility assignment list. */
  path?: NamingPath;
  originalName?: string;
}

export interface NearbyEndpoint {
  roadId: string;
  roadName: string;
  end: 'start' | 'end';
  sourceEnd: 'start' | 'end';
  point: CityPoint;
  distance: number;
  junctionOwned: boolean;
  sourceJunctionOwned: boolean;
  alreadyLinked: boolean;
}

export interface CorridorBreak {
  roadId: string;
  end: 'start' | 'end';
  otherRoadId: string;
  otherEnd: 'start' | 'end';
  reason?: string;
}

export interface PlanningEdits {
  junctions?: Record<string, CityIntersection>;
  objects?: Record<string, import('../world/city/CityMapData').CityObject>;
  deletedObjects?: string[];
  deletedLinks?: string[];
  ports?: Record<string, NonNullable<import('../world/city/CityMapData').CityMapData['connectionPorts']>[number]>;
  deletedPorts?: string[];
  roadNames?: NonNullable<import('../world/city/CityMapData').CityMapData['roadNames']>;
  deletedRoadNames?: string[];
  roads: Record<string, RoadEdit>;
  addedRoads: PlannedRoad[];
  deletedRoads: string[];
  signals: Record<string, SignalEdit>;
  deletedSignals: string[];
  addedSignals: PlannedSignal[];
  signs: Record<string, SignEdit>;
  deletedSigns: string[];
  addedSigns: PlannedSign[];
  links: PlannedLink[];
  crossings: CrossingIntent[];
  markings: PlannedMarking[];
  streetlights: PlannedStreetlight[];
  deletedJunctions: string[];
  nameGroups: RoadNameGroup[];
  corridorBreaks: CorridorBreak[];
}

export type AnnotationKind = 'region' | 'point' | 'text';
export interface Annotation {
  id: string;
  kind: AnnotationKind;
  points: CityPoint[];
  text: string;
  intent: string;
  target?: { kind: 'road' | 'junction' | 'facility' | 'area'; id?: string };
  color?: string;
  createdAt: string;
}

export interface ChangeLogEntry {
  id: string;
  at: string;
  kind: string;
  targetId?: string;
  summary: string;
}

export interface Scenario {
  engineering?: import('../cityengineering/types').EngineeringWorkspace;
  schemaVersion: 1;
  id: string;
  name: string;
  description: string;
  base: ScenarioBase;
  createdAt: string;
  updatedAt: string;
  edits: PlanningEdits;
  annotations: Annotation[];
  log: ChangeLogEntry[];
}

export interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number }

/** A road in the base map with sampled geometry and derived display data. */
export interface BaseRoad {
  road: CityRoad;
  points: CityPoint[];
  width: number;
  half: number;
  length: number;
  name: string;
  routeNumber?: string;
  nameId?: string;
  named: boolean;
  fn: RoadFunction;
  bounds: Bounds;
  groupKey: string;
  startJunctionId?: string;
  endJunctionId?: string;
  endpointNodeStart?: string;
  endpointNodeEnd?: string;
  structureLabel: string;
}

export interface BaseJunction {
  junction: CityIntersection;
  outline: CityPoint[];
  bounds: Bounds;
  connections: { port: IntersectionPort; roadId: string; end: 'start' | 'end'; name: string }[];
}

export interface SignalFeature {
  id: string;
  junctionId: string;
  roadId: string;
  port: IntersectionPort;
  position: CityPoint;
  heading: number;
  headHeight?: number;
  derived: boolean;
  profile: 'standard' | 'lane-countdown';
  controlAxis: 'north-south' | 'east-west';
  laneCount: number;
  movements: LaneMovement[];
  junctionName: string;
  roadName: string;
  /** Authored/derived stop line for this approach, when the runtime paints one. */
  stopLine?: { position: CityPoint; width: number; depth: number; enabled: boolean };
}

export interface SignFeature {
  id: string;
  sign: import('../world/city/RoadSignData').RoadSignDefinition;
  position: CityPoint;
  heading: number;
  roadId: string;
  roadName: string;
  contentText: string;
  contentError?: string;
}

/** Read-only base map plus every index the studio derives from it. */
export interface BaseMapModel {
  meta: MapSourceMeta;
  map: CityMapData;
  network: CityRoadNetwork;
  roads: BaseRoad[];
  roadById: Map<string, BaseRoad>;
  roadOrdinal: Map<string, number>;
  index: RoadSpatialIndex;
  junctions: BaseJunction[];
  junctionById: Map<string, BaseJunction>;
  signals: SignalFeature[];
  signalById: Map<string, SignalFeature>;
  signs: SignFeature[];
  signById: Map<string, SignFeature>;
  streetlights: BaseStreetlight[];
  streetlightById: Map<string, BaseStreetlight>;
  links: NonNullable<CityMapData['roadLinks']>;
  junctionByEndpoint: Map<string, string>;
  endpointNodeByEndpoint: Map<string, string>;
  roadGroups: Map<string, BaseRoad[]>;
  bounds: Bounds;
  timing?: { loadMs: number; parseMs: number; indexMs: number };
}

export type RoadStatus = 'unchanged' | 'modified' | 'added' | 'deleted';export type FacilityStatus = 'unchanged' | 'modified' | 'added' | 'deleted';

export interface RoadView {
  id: string;
  baseId?: string;
  planId?: string;
  source: 'base' | 'added';
  road: CityRoad;
  points: CityPoint[];
  /** Authoritative control points before smoothing. */
  controls: CityPoint[];
  nodeModes: NodeMode[];
  curveStrength: number[];
  snaps?: (SnapRef | null)[];
  width: number;
  half: number;
  length: number;
  name: string;
  routeNumber?: string;
  nameId?: string;
  named: boolean;
  fn: RoadFunction;
  bounds: Bounds;
  groupKey: string;
  status: RoadStatus;
  changedFields: string[];
  geometryChanged: boolean;
  geometryStatus?: 'draft' | 'authored';
  intent?: string;
  startJunctionId?: string;
  endJunctionId?: string;
  endpointNodeStart?: string;
  endpointNodeEnd?: string;
  structureLabel: string;
}

export interface SignalView extends SignalFeature {
  status: FacilityStatus;
  source: 'derived' | 'added';
  edit?: SignalEdit;
  planId?: string;
}

export interface SignView extends SignFeature {
  status: FacilityStatus;
  source: 'base' | 'added';
  edit?: SignEdit;
  planId?: string;
}

export interface ProjectionStats {
  baseRoads: number;
  plannedRoads: number;
  roadsAdded: number;
  roadsModified: number;
  roadsDeleted: number;
  signals: number;
  signalsAdded: number;
  signalsModified: number;
  signalsDeleted: number;
  signs: number;
  signsAdded: number;
  signsModified: number;
  signsDeleted: number;
  crossings: number;
  markings: number;
  streetlights: number;
  annotations: number;
}

export interface Projection {
  scenario: Scenario;
  roads: RoadView[];
  roadById: Map<string, RoadView>;
  deletedRoads: RoadView[];
  junctions: BaseJunction[];
  junctionById: Map<string, BaseJunction>;
  signals: SignalView[];
  signalById: Map<string, SignalView>;
  signs: SignView[];
  signById: Map<string, SignView>;
  baseStreetlights: BaseStreetlight[];
  streetlights: PlannedStreetlight[];
  streetlightById: Map<string, PlannedStreetlight>;
  markings: PlannedMarking[];
  markingById: Map<string, PlannedMarking>;
  crossings: CrossingIntent[];
  crossingById: Map<string, CrossingIntent>;
  annotations: Annotation[];
  bounds: Bounds;
  stats: ProjectionStats;
}

export type ToolId = 'select' | 'road' | 'nodes' | 'name' | 'facility' | 'marking' | 'region' | 'text' | 'pan';
export type FacilityKind = 'signal' | 'streetlight' | 'sign';
export type MarkingKind = PlannedMarking['kind'];
export type ViewMode = 'base' | 'planned' | 'compare' | 'changes';
export type LayerId =
  | 'expressway' | 'arterial' | 'collector' | 'local' | 'frontage' | 'connector' | 'ramp'
  | 'names' | 'junctions' | 'signals' | 'signs' | 'markings' | 'streetlights' | 'landmarks';

export interface LayerState extends Record<LayerId, boolean> { }

export interface CameraState { centerX: number; centerZ: number; scale: number }

export interface Selection {
  kind: 'road' | 'junction' | 'signal' | 'sign' | 'annotation' | 'streetlight' | 'marking' | 'crossing';
  id: string;
}

export interface ProbeRoad {
  roadId: string;
  y: number;
  lateral: number;
  levelIndex: number;
  levelTag: LevelTag;
  elevationDelta: number;
  relation: OverlapRelation | 'only';
}

export interface ProbeResult {
  x: number; z: number;
  roads: ProbeRoad[];
  junctionId?: string;
  junctionY?: number;
  junctionName?: string;
  warnings: string[];
}

export interface ValidationIssue { severity: 'error' | 'warning' | 'info'; code: string; message: string; targetId?: string }
export interface ValidationReport { issues: ValidationIssue[]; errorCount: number; warningCount: number }

export interface FieldChange { field: string; from: unknown; to: unknown }

export interface GeometryDiff {
  changed: boolean;
  originalPointCount: number;
  plannedPointCount: number;
  movedNodes: { index: number; from: CityPoint; to: CityPoint }[];
  addedNodes: number;
  removedNodes: number;
  original?: CityPoint[];
  planned?: CityPoint[];
}

export interface ObjectChange {
  kind: 'road' | 'signal' | 'sign' | 'link' | 'crossing' | 'marking' | 'streetlight' | 'junction' | 'roadName';
  op: 'add' | 'modify' | 'delete';
  id: string;
  label: string;
  intent?: string;
  original?: unknown;
  planned?: unknown;
  fields: FieldChange[];
  geometry?: GeometryDiff;
  related: {
    roadIds?: string[];
    junctionIds?: string[];
    linkFrom?: RoadEndpoint;
    linkTo?: RoadEndpoint;
    signIds?: string[];
    signalIds?: string[];
  };
}

export interface ChangeSummary {
  roadsAdded: number;
  roadsModified: number;
  roadsDeleted: number;
  signalsAdded: number;
  signalsModified: number;
  signalsDeleted: number;
  signsAdded: number;
  signsModified: number;
  signsDeleted: number;
  linksAdded: number;
  crossingsAdded: number;
  markingsAdded: number;
  streetlightsAdded: number;
  junctionsDeleted: number;
  roadNamesModified: number;
  annotations: number;
}

export interface ChangeSet {
  roads: ObjectChange[];
  signals: ObjectChange[];
  signs: ObjectChange[];
  links: ObjectChange[];
  crossings: ObjectChange[];
  markings: ObjectChange[];
  streetlights: ObjectChange[];
  junctions: ObjectChange[];
  roadNames: ObjectChange[];
  annotations: Annotation[];
  summary: ChangeSummary;
}

export const SIGN_TYPE_LABEL: Record<RoadSignType, string> = {
  EXPRESSWAY_ADVANCE: '高速预告', EXPRESSWAY_DIVERGE: '高速出口', EXPRESSWAY_ENTRY: '高速入口',
  EXPRESSWAY_DISTANCE: '高速距离', EXPRESSWAY_SERVICE: '高速服务区', RAMP_CONFIRMATION: '匝道确认',
  URBAN_DIRECTION: '城市指路', ROAD_NAME: '道路名称', INTERCHANGE_NAME: '立交名称',
  SPEED_LIMIT: '限速', CHEVRON: '线形诱导', NO_OVERTAKING: '禁止超车', CURVES_WARNING: '连续弯道',
};

export const SIGN_TEMPLATE_LABEL: Record<RoadSignTemplate, string> = {
  'single-post': '单柱', 'dual-post': '双柱', gantry: '龙门架', 'highway-gantry': '高速龙门架',
  'ramp-confirmation': '匝道确认架', 'urban-name': '城市路名牌', ceiling: '隧道悬挂',
  'speed-limit': '圆形禁令牌', chevron: '诱导标', warning: '三角警告牌',
};

export const EMPTY_EDITS = (): PlanningEdits => ({
  roads: {}, addedRoads: [], deletedRoads: [],
  signals: {}, deletedSignals: [], addedSignals: [],
  signs: {}, deletedSigns: [], addedSigns: [], links: [],
  crossings: [], markings: [], streetlights: [],
  deletedJunctions: [], nameGroups: [], corridorBreaks: [],
});

export function roadStructureLabel(road: CityRoad): string {
  const parts: string[] = [];
  if (road.structure?.enclosure) parts.push({ tunnel: '隧道', underpass: '下穿', cutting: '路堑' }[road.structure.enclosure.kind]);
  if (road.elevationMode === 'elevated') parts.push('高架');
  if (road.structure?.barrierEnabled) parts.push('护栏');
  if (road.shoulders) parts.push('路肩');
  return parts.join(' · ') || '—';
}
