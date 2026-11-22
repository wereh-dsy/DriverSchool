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

export type RoadPresetId = 'highway' | 'expressway' | 'arterial' | 'secondary' | 'service' | 'local' | 'ramp' | 'special';
export type LaneMovement = 'left' | 'straight' | 'right' | 'uturn' | 'left-straight' | 'straight-right' | 'left-right' | 'all';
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
  nameId?: string;
  pathId?: string;
  locked?: boolean;
  lockedStartPoint?: Point;
  lockedEndPoint?: Point;
}

export interface SpeedRange {
  id: string;
  start: number;
  end: number;
  speed: number;
  locked?: boolean;
  lockedStartPoint?: Point;
  lockedEndPoint?: Point;
}

export interface RoadConnection {
  id: string;
  fromRoadId: string;
  fromEnd: 'start' | 'end';
  toRoadId: string;
  toEnd: 'start' | 'end';
  explicit: boolean;
  kind?: 'connect' | 'diverge' | 'merge' | 'shared-entry' | 'shared-exit';
  laneMap?: Array<{ fromLane: number; toLane: number }>;
}

export type VerticalRelation = 'same' | 'a-over' | 'b-over' | 'a-under' | 'b-under' | 'agent';

export interface RoadCrossing {
  connectionIntent?: 'junction-endpoint';
  decision?: 'pending' | 'flat' | 'separate' | 'agent';
  /** Actual authored heights already express the separation; do not add a crossing bump. */
  elevationResolved?: boolean;
  id: string;
  roadA: string;
  roadB: string;
  point: Point;
  tA: number;
  tB: number;
  relation: VerticalRelation;
  clearance: number;
  kind: 'same-level' | 'overpass' | 'underpass' | 'bridge' | 'tunnel' | 'culvert' | 'agent';
  planningIntent?: PlanningIntentSpec;
}

export type FacilitySource = 'auto' | 'manual' | 'agent';
export type JunctionType = 'cross' | 't-junction' | 'y-junction' | 'oblique' | 'multi' | 'complex';
export type JunctionLayout = 'standard' | 'compact' | 'channelized' | 'roundabout';
export type JunctionPresetId = 'auto' | 'neighborhood' | 'urban' | 'arterial' | 'roundabout';
export type SignalHeadStyle = 'circular' | 'arrows';
export interface SignalGroupTiming {
  key: string;
  circularSeconds: number;
  throughSeconds: number;
  leftSeconds: number;
}
export interface SignalConfig {
  headStyle: SignalHeadStyle;
  countdown: boolean;
  timingScale: number;
  yellowSeconds: number;
  allRedSeconds: number;
  timings: SignalGroupTiming[];
}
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
  stationKey?: string;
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
  layout?: JunctionLayout;
  presetId?: JunctionPresetId;
  signalConfig?: SignalConfig;
  islands?: Point[][];
  geometryKey?: string;
  lanePlanSource?: 'auto' | 'manual';
  signalStyleSource?: 'auto' | 'manual';
  planningIntent?: PlanningIntentSpec;
}

export type MarkingKind = 'stop-line' | 'crosswalk' | 'arrow' | 'lane-line' | 'no-cross' | 'hatch';

export interface Marking {
  id: string;
  autoKey?: string;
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
  autoKey?: string;
  junctionId: string;
  roadId: string;
  approachT: number;
  position: Point;
  heading: number;
  group: string;
  source: FacilitySource;
  locked: boolean;
  headStyle?: SignalHeadStyle;
  countdown?: boolean;
}

export interface Streetlight {
  id: string;
  autoKey?: string;
  roadId?: string;
  junctionId?: string;
  position: Point;
  heading: number;
  side: 'left' | 'right';
  source: FacilitySource;
  locked: boolean;
}

export type UnifiedStructureKind = 'ground' | 'overpass' | 'underpass';
export type StructureCauseSource =
  | 'expressway'
  | 'road-crossing'
  | 'railway-crossing'
  | 'river-crossing'
  | 'section-spec'
  | 'elevation-manual'
  | 'legacy-migrated';

export interface RoadStructureCause {
  id: string;
  source: StructureCauseSource;
  sourceId?: string;
  stationT?: number;
  obstacleId?: string;
  obstacleType?: 'road' | 'railway' | 'river' | 'lake' | 'terrain';
  obstacleName?: string;
  desiredKind: 'overpass' | 'underpass';
  minClearance: number;
  note?: string;
}

export type RoadStructureDecision = 'auto' | 'user-merged' | 'user-independent' | 'user-edited';

export interface RoadStructureMergeRecord {
  mergedAtRevision: number;
  previousUnitIds: string[];
  previousUnits?: RoadStructureUnit[];
  note?: string;
}

export interface RoadStructureUnit {
  id: string;
  roadId: string;
  kind: 'overpass' | 'underpass';
  startT: number;
  endT: number;
  causes: RoadStructureCause[];
  decision: RoadStructureDecision;
  independentFromIds?: string[];
  mergeHistory?: RoadStructureMergeRecord[];
  computedRelativeHeight: number;
  computedAbsoluteY?: number;
  transitionStartT: number;
  transitionEndT: number;
  entrySlopePct: number;
  exitSlopePct: number;
  requiredClearance: number;
  actualClearance?: number;
  locked?: boolean;
  lockedStartPoint?: Point;
  lockedEndPoint?: Point;
  agentNote?: string;
}

export interface RoadStructureExclusion {
  id: string;
  roadId: string;
  causeKey: string;
  startT: number;
  endT: number;
}

export type EngineeringKind = 'bridge' | 'overpass' | 'tunnel' | 'culvert';

export interface EngineeringWork {
  mergedParts?: EngineeringWork[];
  mergedStructureRanges?: RoadStructureRange[];
  obstacleIds?: string[];
  crossingIds?: string[];
  mergedFromIds?: string[];
  obstacleId?: string;
  taskId?: string;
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

export type CityObjectType = 'river' | 'lake' | 'railway' | 'terrain' | 'building' | 'landmark' | 'public' | 'custom';
export type ObjectSource = 'user' | 'agent';
export type DesignStatus = 'draft' | 'confirmed' | 'agent-pending' | 'agent-result';

export type PlanningIntentMode = 'fixed' | 'reference' | 'agent_design';
export interface PlanningIntentSpec {
  mode: PlanningIntentMode;
  attributes?: Record<string, PlanningIntentMode>;
  note?: string;
  requirements?: string;
  source?: 'user' | 'default' | 'legacy-migrated';
}

export type DelegatedRegionCategory = 'mountain-terrain' | 'building-cluster' | 'interchange' | 'river-landscape' | 'special-engineering' | 'urban-district' | 'custom';
export interface DelegatedDesignRegion {
  id: string;
  name: string;
  category: DelegatedRegionCategory;
  intentMode: PlanningIntentMode;
  boundary: Point[];
  requirements: string;
  constraints: string[];
  relatedRoadIds: string[];
  relatedObjectIds: string[];
  relatedInterchangeIds: string[];
  note?: string;
}

export interface CityDesignPrinciples {
  overallLayoutStyle: string;
  centralDistrictOrganization: string;
  expresswaySystemPrinciple: string;
  mainServiceRoadPrinciple: string;
  natureCityRelationship: string;
  districtCharacteristics: string;
  realismRequirements: string;
  customPrinciples: string[];
  updatedAt?: string;
}

export interface BaseMapReference {
  mapId: string;
  mapVersion: string;
  mapHash: string;
  repoPath?: string;
  sourceKind: 'blank' | 'official-base';
}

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
  terrainElevation?: number;
  trackCount?: 1 | 2;
  trackSpacing?: number;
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
  planningIntent?: PlanningIntentSpec;
}

export interface WaterCrossing {
  obstacleType?: 'river' | 'lake' | 'railway';
  startT?: number;
  endT?: number;
  id: string;
  riverId: string;
  roadId: string;
  point: Point;
  tRiver: number;
  tRoad: number;
  need: 'bridge' | 'tunnel' | 'culvert';
  clearance: number;
  source: FacilitySource;
}

export type AgentTaskType = 'river' | 'lake' | 'railway' | 'terrain' | 'building' | 'landmark' | 'public-space' | 'road-corridor' | 'junction' | 'city' | 'custom';
export type AgentTaskStatus = 'draft' | 'exported' | 'result-imported' | 'review' | 'accepted' | 'rejected';

export interface AgentTask {
  interchangePlanId?: string;
  engineeringIntent?: { workId: string; roadId: string; obstacleId: string; form: 'bridge' | 'tunnel'; startT: number; endT: number; start: Point; end: Point; clearance: number };
  engineeringMergeIntent?: { roadId: string; workIds: string[]; obstacleIds: string[]; startT: number; endT: number; form: 'bridge' | 'tunnel' | 'mixed' };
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
  scope?: AgentEngineeringScope;
  appliedChangeIds?: string[];
  reviewRevision?: number;
  reviewDigest?: string;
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
  designPatch?: DesignPatch;
}

export interface ElevationKey {
  id: string;
  t: number;
  y: number;
  locked?: boolean;
  anchorPoint?: Point;
}

export interface RoadPath {
  elevationModel?: import('./RoadElevation').RoadElevationModel;
  serviceRoad?: { corridorId: string; mainRoadId: string; side: 'left' | 'right' };
  id: string;
  name: string;
  roadNameId?: string;
  structureRanges?: RoadStructureRange[];
  accessControlled?: boolean;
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
  lightingEnabled?: boolean;
  lightingCustomized?: boolean;
  roadsideTrees?: { enabled: boolean; side: 'left' | 'right' | 'both'; spacing: number };
  greenBelt?: { enabled: boolean; side: 'left' | 'right' | 'both'; width: number };
  nameRanges: NameRange[];
  speedRanges: SpeedRange[];
  elevationKeys: ElevationKey[];
  intent?: string;
  locked?: boolean;
  constraints?: SpatialConstraint[];
  role?: RoadRole;
  environmentStyle?: string;
  status?: DesignStatus;
  parentRoadId?: string;
  carriagewayUse?: 'motor' | 'cycle';
  bikeWidth?: number;
  sidewalkWidth?: number;
  shoulderWidth?: number;
  sectionCuts?: number[];
  sectionSpecs?: RoadSectionSpec[];
  gradeTransitions?: RoadGradeTransition[];
  planningIntent?: PlanningIntentSpec;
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
  engineeringExclusions?: Array<{id:string;roadId:string;start:number;end:number;obstacleIds?:string[];crossingIds?:string[]}>;
  planningVersion?: 1;
  terrainBaseElevation?: number;
  interchangePlans?: import('./InterchangeTypes').InterchangePlan[];
  serviceJunctionGroups?: import('./InterchangeTypes').ServiceJunctionGroup[];
  roadsideIntentVersion?: 1 | 2;
  signalTimingVersion?: 1;
  signalStyleVersion?: 1;
  roadNames?: import('../world/city/RoadSignData').RoadNameRegistry;
  namingPaths?: BuilderNamingPath[];
  expresswayCorridors?: ExpresswayCorridor[];
  engineeringWorkspace?: import('../cityengineering/types').EngineeringWorkspace;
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
  junctionPresetId?: JunctionPresetId;
  /** Version of generated junctions/facilities already stored with this plan. */
  infrastructureVersion?: number;
  roadSections?: RoadSection[];
  roadAssociations?: RoadAssociation[];
  connectionPorts?: ConnectionPort[];
  guideSigns?: RoadGuideSign[];
  detachedApproaches?: Array<{ roadId: string; otherRoadId: string; t: number }>;
  orphanFacilities?: Array<{ id: string; kind: string; previousRoadId: string; reason: string }>;
  dismissedIssues?: string[];
  planningIntentVersion?: 1;
  designPrinciples?: CityDesignPrinciples;
  delegatedRegions?: DelegatedDesignRegion[];
  intentMigrationNotes?: string[];
  baseMapReference?: BaseMapReference;
  roadStructureVersion?: 1;
  serviceRoadSeparationVersion?: 1;
  roadStructures?: RoadStructureUnit[];
  roadStructureExclusions?: RoadStructureExclusion[];
}

export type RoadRole = 'commercial' | 'residential' | 'industrial' | 'waterfront' | 'transport';
export interface RoadGradeTransition {
  id: string;
  t: number;
  anchorPoint: Point;
  nodeIndex?: number;
  beforePresetId: RoadPresetId;
  afterPresetId: RoadPresetId;
  upgradedSide: 'after' | 'before';
  note?: string;
  autoTransitionLength?: number;
  needsRelocation?: boolean;
}
export interface RoadSectionSpec {
  id: string;
  start: number;
  end: number;
  presetId: RoadPresetId;
  lanes?: number;
  laneWidth?: number;
  medianType?: MedianType;
  medianWidth?: number;
  bikeWidth?: number;
  sidewalkWidth?: number;
  shoulderWidth?: number;
  speedLimit?: number;
  name?: string;
  nameId?: string;
  structure?: RoadStructure;
  relativeHeight?: number;
  travelDirection?: RoadPath['travelDirection'];
  accessControlled?: boolean;
  transitionLength?: number;
  locked?: boolean;
  lockedStartPoint?: Point;
  lockedEndPoint?: Point;
}
export interface RoadSection {
  id: string;
  roadId: string;
  start: number;
  end: number;
  visibleStart: number;
  visibleEnd: number;
  startJunctionId?: string;
  endJunctionId?: string;
  startCrossingId?: string;
  endCrossingId?: string;
  presetId: RoadPresetId;
  specId?: string;
  name?: string;
  speedLimit?: number;
  lanes?: number;
  laneWidth?: number;
  structure?: RoadStructure;
  relativeHeight?: number;
}
export interface RoadAssociation {
  id: string;
  sourceRoadId: string;
  targetRoadId: string;
  kind: 'parallel' | 'divided' | 'service' | 'cycle';
  offset: number;
  start: number;
  end: number;
  follow: boolean;
  taperEnds?: boolean;
  targetGeometry: string;
  elevationOffset?: number;
  fixedHeight?: number;
  presetId?: RoadPresetId;
}

export type RoadStructure = 'elevated' | 'ground' | 'sunken' | 'tunnel';
export interface RoadStructureRange { id: string; start: number; end: number; structure: RoadStructure; relativeHeight: number; locked?: boolean; lockedStartPoint?: Point; lockedEndPoint?: Point }
export interface NamingStep { roadId: string; start: number; end: number }
export interface BuilderNamingPath { id: string; nameId: string; steps: NamingStep[]; anchors: Array<{ roadId: string; t: number }> }
export interface ExpresswayRoute { id: string; kind: 'main' | 'service' | 'ramp'; roadIds: string[] }
export interface ExpresswayCorridor {
  id: string; name: string; roadIds: string[]; routes: ExpresswayRoute[];
  sharedSections: Array<{ id: string; roadId: string; routeIds: string[] }>;
}
export interface RegionSelection {
  id: string;
  kind: 'rectangle' | 'polygon' | 'lasso';
  boundary: Point[];
}
export interface ConnectionPort {
  id: string;
  regionId?: string;
  roadId: string;
  t: number;
  position: Point;
  heading: number;
  width: number;
  presetId: RoadPresetId;
  preserveRoad: boolean;
  adjustmentRadius: number;
}
export interface RoadGuideSign {
  id: string;
  roadId: string;
  targetRoadId: string;
  position: Point;
  source: FacilitySource;
}
export type DesignEntity = 'road' | 'junction' | 'connection' | 'crossing' | 'engineering' | 'marking' | 'signal' | 'streetlight' | 'cityObject' | 'sign' | 'port';
export type DesignEntityValue = RoadPath | Junction | RoadConnection | RoadCrossing | EngineeringWork | Marking | TrafficSignal | Streetlight | CityObject | RoadGuideSign | ConnectionPort;
export interface DesignPatchChange {
  id: string;
  entity: DesignEntity;
  action: 'add' | 'update' | 'delete';
  objectId: string;
  value?: DesignEntityValue;
  dependencies?: string[];
  note: string;
}
export interface DesignPatch {
  id: string;
  taskId: string;
  baseRevision: number;
  summary: string;
  changes: DesignPatchChange[];
  issues: string[];
}
export interface AgentEngineeringScope {
  region: RegionSelection;
  purpose: 'interchange' | 'junction' | 'bridge' | 'tunnel' | 'road-network' | 'environment' | 'buildings' | 'terrain' | 'connection';
  permission: 'add-only' | 'replace-selection' | 'connect-only' | 'modify-local';
  authorizedIds: string[];
  ports: ConnectionPort[];
  baseDigest?: string;
}

export interface SnapTarget {
  junctionId?: string;
  roadId: string;
  kind: 'endpoint' | 'centerline' | 'junction' | 'station';
  point: Point;
  t: number;
  end?: 'start' | 'end';
  roadName: string;
  distance: number;
  stationDistance?: number;
  midpoint?: boolean;
}

export interface RoadSample {
  points: Point[];
  ys: number[];
  t: number[];
  length: number;
}

export const DEFAULT_LAYERS: LayerState = {
  roads: true, names: true, crossings: true, elevation: false, grid: true, controls: true, junctions: true, facilities: true, objects: true,
};

export function createProject(name = '新城市'): CityProject {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1, roadsideIntentVersion: 2, signalTimingVersion: 1, signalStyleVersion: 1,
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
