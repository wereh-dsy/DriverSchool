export type NodeMode = 'corner' | 'smooth';
export type ToolId = 'select' | 'draw' | 'extend' | 'nodes' | 'name' | 'elevation' | 'junction';
export interface Point {
  x: number;
  y: number;
  z: number;
}

export interface ControlPoint extends Point {
  mode: NodeMode;
  strength: number;
}

export type RoadPresetId = 'highway' | 'expressway' | 'arterial' | 'secondary' | 'local' | 'ramp' | 'special';
export type LaneMovement = 'left' | 'straight' | 'right' | 'uturn' | 'left-straight' | 'straight-right' | 'all';
export type MedianType = 'double-yellow' | 'single-yellow' | 'barrier' | 'none';

export interface RoadPreset {
  id: RoadPresetId;
  label: string;
  short: string;
  lanes: number;
  laneWidth: number;
  median: number;
  sidewalk: number;
  bike: number;
  shoulder: number;
  speed: number;
  color: string;
  marking: 'center-dashed' | 'double-yellow' | 'edge' | 'ramp';
  medianType: MedianType;
}

export interface NameRange {
  id: string;
  start: number;
  end: number;
  name: string;
}

export interface SpeedRange {
  id: string;
  start: number;
  end: number;
  speed: number;
}

export interface RoadConnection {
  id: string;
  fromRoadId: string;
  fromEnd: 'start' | 'end';
  toRoadId: string;
  toEnd: 'start' | 'end';
  explicit: boolean;
}

export type VerticalRelation = 'same' | 'a-over' | 'b-over' | 'a-under' | 'b-under' | 'agent';

export interface RoadCrossing {
  id: string;
  roadA: string;
  roadB: string;
  point: Point;
  tA: number;
  tB: number;
  relation: VerticalRelation;
  clearance: number;
  kind: 'same-level' | 'overpass' | 'underpass' | 'bridge' | 'tunnel' | 'culvert' | 'agent';
}

export type FacilitySource = 'auto' | 'manual' | 'agent';
export type JunctionType = 'cross' | 't-junction' | 'y-junction' | 'oblique' | 'multi' | 'complex';
export type Movement = 'straight' | 'left' | 'right' | 'uturn';

export interface JunctionApproach {
  roadId: string;
  /** Position along the road where the approach meets the junction. */
  t: number;
  incoming: boolean;
  point: Point;
  /** Direction pointing into the junction. */
  heading: number;
  width: number;
  laneCount: number;
  laneMovements?: LaneMovement[];
}

export interface LaneConnection {
  id: string;
  fromRoadId: string;
  toRoadId: string;
  fromT: number;
  toT: number;
  movement: Movement;
  fromLane?: number;
  toLane?: number;
  points: Point[];
  source: FacilitySource;
  unresolved?: string;
}

export interface Junction {
  id: string;
  crossingIds: string[];
  point: Point;
  type: JunctionType;
  roadIds: string[];
  radius: number;
  polygon: Point[];
  approaches: JunctionApproach[];
  laneConnections: LaneConnection[];
  signalized: boolean;
  source: FacilitySource;
  locked: boolean;
  agentTask: boolean;
  note?: string;
  constraints?: SpatialConstraint[];
}

export type MarkingKind = 'stop-line' | 'crosswalk' | 'arrow' | 'lane-line' | 'no-cross' | 'hatch';

export interface Marking {
  id: string;
  junctionId?: string;
  roadId?: string;
  kind: MarkingKind;
  position: Point;
  heading: number;
  length: number;
  width: number;
  source: FacilitySource;
  locked: boolean;
  movement?: Movement;
  laneMovement?: LaneMovement;
  laneIndex?: number;
}

export interface TrafficSignal {
  id: string;
  junctionId: string;
  roadId: string;
  approachT: number;
  position: Point;
  heading: number;
  group: string;
  source: FacilitySource;
  locked: boolean;
}

export interface Streetlight {
  id: string;
  roadId?: string;
  junctionId?: string;
  position: Point;
  heading: number;
  side: 'left' | 'right';
  source: FacilitySource;
  locked: boolean;
}

export type EngineeringKind = 'bridge' | 'overpass' | 'tunnel' | 'culvert';

export interface EngineeringWork {
  id: string;
  roadId: string;
  crossingId: string;
  kind: EngineeringKind;
  startT: number;
  endT: number;
  clearance: number;
  source: FacilitySource;
  locked: boolean;
  agentTask: boolean;
}

export type CityObjectType = 'river' | 'terrain' | 'building' | 'landmark' | 'public' | 'custom';
export type ObjectSource = 'user' | 'agent';
export type DesignStatus = 'draft' | 'confirmed' | 'agent-pending' | 'agent-result';

export interface SpatialConstraint {
  id: string;
  kind: 'must-keep' | 'no-intrusion' | 'avoid' | 'adjustable';
  targetId?: string;
  note: string;
}

export interface ObjectGeometry {
  kind: 'point' | 'polyline' | 'polygon';
  points: Point[];
}

export interface WidthPoint {
  t: number;
  width: number;
}

export interface CityObject {
  id: string;
  type: CityObjectType;
  name: string;
  geometry: ObjectGeometry;
  region: { minX: number; maxX: number; minZ: number; maxZ: number };
  note: string;
  status: DesignStatus;
  source: ObjectSource;
  locked: boolean;
  constraints: SpatialConstraint[];
  agentTaskIds: string[];
  createdAt: string;
  updatedAt: string;
  width?: number;
  widthProfile?: WidthPoint[];
  smooth?: boolean;
  parentId?: string;
  terrainType?: 'hill' | 'mountain' | 'ridge' | 'valley' | 'special';
  scaleHint?: 'small' | 'medium' | 'large';
  heightHint?: 'low' | 'medium' | 'high';
  buildingMode?: 'point' | 'area';
  buildingType?: string;
  style?: string;
  requirements?: string;
}

export interface WaterCrossing {
  id: string;
  riverId: string;
  roadId: string;
  point: Point;
  tRiver: number;
  tRoad: number;
  need: 'bridge' | 'culvert';
  clearance: number;
  source: FacilitySource;
}

export type AgentTaskType = 'river' | 'terrain' | 'building' | 'landmark' | 'public-space' | 'road-corridor' | 'junction' | 'city' | 'custom';
export type AgentTaskStatus = 'draft' | 'exported' | 'result-imported' | 'review' | 'accepted' | 'rejected';

export interface AgentTask {
  id: string;
  title: string;
  type: AgentTaskType;
  targetIds: string[];
  targetKinds: Array<'cityObject' | 'road' | 'junction' | 'city'>;
  region: { minX: number; maxX: number; minZ: number; maxZ: number };
  status: AgentTaskStatus;
  createdAt: string;
  updatedAt: string;
  planRevision: number;
  note: string;
  includeContext: boolean;
}

export interface AgentPatchChange {
  id: string;
  action: 'add' | 'update' | 'delete';
  objectId: string;
  object?: CityObject;
  geometry?: ObjectGeometry;
  note: string;
}

export interface AgentResult {
  id: string;
  taskId: string;
  planRevision: number;
  createdAt: string;
  summary: string;
  changes: AgentPatchChange[];
  resources: string[];
  issues: string[];
  validation?: { passed: boolean; errors: string[]; warnings: string[] };
}

export interface ElevationKey {
  id: string;
  t: number;
  y: number;
}

export interface RoadPath {
  id: string;
  name: string;
  presetId: RoadPresetId;
  controls: ControlPoint[];
  speedLimit: number;
  travelDirection?: 'two-way' | 'forward' | 'reverse';
  lanes?: number;
  laneWidth?: number;
  medianType?: MedianType;
  medianWidth?: number;
  lightSpacing?: number;
  lightSide?: 'left' | 'right' | 'both';
  nameRanges: NameRange[];
  speedRanges: SpeedRange[];
  elevationKeys: ElevationKey[];
  intent?: string;
  locked?: boolean;
  constraints?: SpatialConstraint[];
}

export interface LayerState {
  roads: boolean;
  names: boolean;
  crossings: boolean;
  elevation: boolean;
  grid: boolean;
  controls: boolean;
  junctions: boolean;
  facilities: boolean;
  objects: boolean;
}

export interface CityProject {
  schemaVersion: 1;
  id: string;
  name: string;
  origin: { x: number; z: number };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  scale: number;
  createdAt: string;
  updatedAt: string;
  roads: RoadPath[];
  connections: RoadConnection[];
  crossings: RoadCrossing[];
  junctions: Junction[];
  markings: Marking[];
  signals: TrafficSignal[];
  streetlights: Streetlight[];
  engineering: EngineeringWork[];
  cityObjects: CityObject[];
  waterCrossings: WaterCrossing[];
  agentTasks: AgentTask[];
  agentResults: AgentResult[];
  revision: number;
  layers: LayerState;
}

export interface SnapTarget {
  roadId: string;
  kind: 'endpoint' | 'centerline' | 'junction';
  point: Point;
  t: number;
  end?: 'start' | 'end';
  roadName: string;
  distance: number;
}

export interface RoadSample {
  points: Point[];
  ys: number[];
  t: number[];
  length: number;
}

export const DEFAULT_LAYERS: LayerState = {
  roads: true, names: true, crossings: true, elevation: true, grid: true, controls: true, junctions: true, facilities: true, objects: true,
};

export function createProject(name = '新城市'): CityProject {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id: `city:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 7)}`,
    name,
    origin: { x: 0, z: 0 },
    bounds: { minX: -1200, maxX: 1200, minZ: -900, maxZ: 900 },
    scale: 1,
    createdAt: now,
    updatedAt: now,
    roads: [], connections: [], crossings: [],
    junctions: [], markings: [], signals: [], streetlights: [], engineering: [],
    cityObjects: [], waterCrossings: [], agentTasks: [], agentResults: [], revision: 1,
    layers: { ...DEFAULT_LAYERS },
  };
}
