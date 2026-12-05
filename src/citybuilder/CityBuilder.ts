import { buildBuilderTaskPackage } from './InterchangeReferences';
import { removeBuilderTask } from './AgentTaskManagement';
import { InterchangeWorkbench } from './InterchangeWorkbench';
import { pruneEmptyInterchangePlans, refreshInterchange, validateInterchanges } from './InterchangePlanning';
import { isRoundaboutControlledCrossing, setRoadStructure, terrainHeightAt } from './RoadElevation';
import './citybuilder.css';
import { migrateRoadsideIntent, roadsideIntent } from './RoadsideIntent';
import { migrateSignalDefaults } from './SignalDefaults';
import { ensureRoadNames, refreshNamingPaths, renameRoadBase, mergeSameNamePaths, removeNamingPath, splitNamingPath, namingAnchorPoint, namingSteps, roadNameAt, writeNamingPath, type NameAnchor } from './RoadNaming';
import { CityBuilderRenderer, type RenderState } from './CityBuilderRenderer';
import { CityProjectStore, cloneProject, cloneProjectForDragPreview, collectRelatedRoadIds, snapshotBeforeScoped, type ScopedFocusRegion, type ScopedSnapshotKind } from './ProjectStore';
import { packBlockPlanning, unpackBlockPlanning } from './BlockPlanningStorage';
import { effectiveBikeWidth, effectiveSidewalkWidth, isExpresswayMainline, MEDIAN_LABELS, PRESET_ORDER, ROAD_PRESETS, laneCountOf, laneWidthOf, medianTypeOf, medianWidthOf, presetOf, presetSummary, roadWidth } from './presets';
import {
  detectCrossings, heightAt, hitRoad, maxGrade, nearestSnap, nearestT,
  planarRoadSample, pointOnRoadAt, roadSample, speedAt,
} from './geometry';
import { applyJunctionLanePlans, applyJunctionPreset, CITYBUILDER_INFRASTRUCTURE_VERSION, constrainJunctionMarkings, refreshCompoundJunctions, junctionLaneIssues, rebuildEngineering, rebuildJunctions, refreshJunctionFacilities, regenerateRoadLights, resetJunctionLanePlans, resizeJunction, syncJunctionSignals } from './JunctionBuilder';
import { JUNCTION_LAYOUT_LABELS, JUNCTION_PRESETS, SIGNAL_HEAD_LABELS, signalConfigOf } from './JunctionPresets';
import { buildJunctionSignalPlan, signalHeadStateAt } from './SignalTiming';
import { resolveRoadDrawingSnap, type DrawingAngleGuide } from './RoadDrawingSnap';
import { PlanningWorkbench } from './PlanningWorkbench';
import { applyRoadEdit, deleteRoadPaths, ensurePlanningCollections, refreshPlanningAnchors, replaceRoadPresetInPlace, syncAssociatedRoads } from './RoadEditing';
import { buildExpressway, STRUCTURE_LABELS } from './ExpresswayBuilder';
import { reconcileMainServiceConnectionStates } from './MainServiceConnectionSystem';
import {
  applyLocalCrossingSeparation, deleteEngineeringRange, mergeEngineeringRanges,
  resizeEngineeringRange, restoreAutomaticEngineering, restoreMergedEngineeringParts, splitEngineeringRange,
  type LocalCrossingSeparationStrategy,
} from './CrossingEngineering';
import { rebuildRoadSections, syncRoadSectionsMetadata } from './RoadSections';
import { roadSpecAt } from './RoadSpecifications';
import {
  addSectionServiceRoads, applyExpresswaySectionPreset, convertSectionToDivided,
  findExplicitDividedCounterparts, flipGradeTransitionSide, migrateExpresswayCrossSectionRules, moveGradeTransition,
  placeGradeTransition, reconcileRoadGradeTransitions, removeGradeTransition,
  roadSectionStructureAt, sectionSnapshotAt, unifyWholeRoad, updateGradeTransitionNote, updateRoadSectionSpec,
} from './RoadGradeTransitions';
import {
  compassBearingFromVector, crossingLocationLabel, planMatchesCrossing,
  roadCompassBearingAt, roadDirectionSummary, roadDisplayName, resolveCrossingLayers,
} from './RoadDirections';
import { projectDesignDigest } from './EngineeringTasks';
import { rectangleRegion } from './PlanningGeometry';
import { regionSelection } from './PlanningGeometry';
import { createEngineeringTask } from './EngineeringTasks';
import { EngineeringReview, verifyResultSnapshot } from '../cityengineering/EngineeringReview';
import { bindingFromTaskFiles, emptyWorkspace, pointInside } from '../cityengineering/Protocol';
import { adoptBuilderBinding, bindBuilderTask, builderSnapshot, stageBuilderResult } from './EngineeringProtocolAdapter';
import {
  cityObjectTypeLabel, createCityObject, hitCityObject, objectBounds, objectCenter, objectPolyline, rebuildWaterCrossings,
  widthProfileAdd,
} from './CityObjects';
import {
  applyAgentResult, buildTaskFiles, changeSummary, createAgentTask, makeZip,
  taskStatusLabel, taskTypeLabel, validateAgentResult,
} from './AgentTasks';
import { buildCityExportPackage, buildCompressedCityExportZipBytes, validateCityExportPackage } from './CityPackageExport';
import { auditCityPlanning } from './CityPlanningAudit';
import {
  addManualRoadStructure, adjustRoadStructureHandle, auditRoadElevationAndStructures, deleteRoadStructure,
  detectStructureConflicts, formatStructureTitle, insertElevationInterventionAnchor,
  inspectRoadElevationDiagnostics, isFullSpanBaseUnit, keepRoadStructuresIndependent, mergeRoadStructures,
  migrateRoadStructures, recalculateRoadElevations, reconcileRoadElevationAndSectionsAfterExtend, resetRoadBaselineToGround,
  resizeRoadStructure, restoreMergedRoadStructure, roadElevationAtT, type RoadStructureHandleKind,
  setRoadStructureElevation, splitRoadStructure, STRUCTURE_CAUSE_LABELS, structureBaseBreakdown,
  structureRampMarkers, syncRoadBaselineFromElevationModel, syncRoadStructures, UNIFIED_STRUCTURE_LABELS,
  updateRoadStructureNote,
} from './RoadStructures';
import {
  reconcileLockedRoadStations, toggleElevationPointLock, toggleRangeStationLock, toggleStructureStationLock,
} from './RoadStationLocks';
import { convertServiceRoadToIndependent, migrateSecondaryAndServiceRoads } from './RoadServiceSeparation';
import {
  analyzeSpatialRelations, BUILDING_FORM_LABELS, BUILDING_STYLE_LABELS, confirmLegacyObjectAsDevelopmentArea,
  confirmLegacyObjectAsFacility, convertFacilityGeometryMode, createCityFacility, createDevelopmentArea,
  DENSITY_LABELS, developmentAreaPlanningIntent, effectiveRoadNamingStatus, FACILITY_CATEGORIES, facilityBounds,
  facilityCategorySpec, facilityCenter, facilityPlanningIntent, hitCityFacility, hitDevelopmentArea,
  IMPORTANCE_LABELS, INTERNAL_ROAD_POLICY_LABELS, LAND_USE_CATEGORIES, landUseCategorySpec,
  migrateLegacyBuildingObjects, polygonAreaSqm, ROAD_NAMING_THEME_LABELS, rollbackSpatialPlanningMigration,
  SCALE_HINT_LABELS,
} from './SpatialPlanning';
import {
  cityObjectPlanningIntent, DELEGATED_CATEGORY_LABELS, effectiveDesignPrinciples,
  migratePlanningIntents, PLANNING_INTENT_LABELS, roadPlanningIntent,
} from './PlanningIntent';
import {
  applyHighwayConnectorPreset, clearRoadRouteCode, createTollPlaza, deleteTollPlaza,
  effectiveRoadTollMode, ensureRouteRegistrySync, findBranchEndpointCandidates, HIGHWAY_CONNECTOR_PRESETS,
  hitTollPlaza, isHighwayRoad, moveTollPlaza, PRIMARY_HIGHWAY_CONNECTOR_KINDS, ROUTE_KIND_LABELS,
  setHighwayConnectorAnchor, setRoadRouteCode, setRoadTollMode,
  shouldSuggestTollPlazaForCrossing, updateTollPlaza,
} from './HighwayAndTollSystem';
import {
  convertJunctionToRoundabout, createRoundaboutAtPosition, deleteRoundabout,
  harmonizeRoundaboutElevation, isLegacyDefaultRoundaboutMovements, ROUNDABOUT_CONTROL_LABELS, ROUNDABOUT_ISLAND_LABELS,
  roundaboutElevationAnalysis, roundaboutForJunction,
  setRoundaboutApproachLaneMovement, suggestedRingLanes, syncRoundaboutJunction, toggleRoundaboutMovement, updateRoundabout,
} from './RoundaboutSystem';
import type { HighwayInterchangeConnectorKind, InterchangePlan } from './InterchangeTypes';
import type {
  AgentResult, AgentTask, AgentTaskType, BuildingFormIntent, BuildingStyleIntent, CityFacility,
  CityObject, CityObjectType, CityProject, ControlPoint, DelegatedRegionCategory, DevelopmentDensity,
  InternalRoadPolicy, Junction, JunctionLayout, JunctionPresetId, Marking, Movement, PlanningIntentMode, Point,
  RoadCrossing, RoadNamingStatus, RoadNamingTheme, RoadPath, RoadPresetId, RoadRouteNetworkKind,
  Roundabout, RoundaboutCentralIslandPurpose, RoundaboutControlMode, SignalHeadStyle, SnapTarget, TollPlaza,
  SpatialConstraint, LaneMovement, MedianType, RoadStructure, Streetlight, ToolId, TrafficSignal,
  UrbanDevelopmentArea, VerticalRelation,
} from './types';
import { DEFAULT_LAYERS } from './types';

const TOOLS: Array<{ id: ToolId; label: string; key: string; title: string }> = [
  { id: 'select', label: '选择', key: 'V', title: '选择整条道路、拖动节点；Alt+拖动移动整路' },
  { id: 'draw', label: '画路', key: 'R', title: '单击折点，拖动曲线，双击/Enter 完成' },
  { id: 'extend', label: '延伸', key: 'E', title: '点击道路端点，再点击延伸点' },
  { id: 'nodes', label: '节点', key: 'N', title: '拖动节点、点击线段加点、Delete 删除' },
  { id: 'name', label: '命名', key: 'T', title: '调整道路命名范围' },
  { id: 'elevation', label: '高程', key: 'G', title: '点击交叉点设置同层/上跨/下穿' },
  { id: 'junction', label: '路口', key: 'J', title: '选择路口，拖动标线和信号灯' },
];

interface DraftState {
  closing?: boolean;
  controls: ControlPoint[];
  cursor?: Point;
  cursorMode: 'corner' | 'smooth';
  snaps: Array<SnapTarget | undefined>;
  guide?: DrawingAngleGuide;
  rawCursor?: Point;
}
interface ExtendState { roadId: string; end: 'start' | 'end'; base: ControlPoint[] }
interface PendingConnection {
  from: { roadId: string; end: 'start' | 'end' };
  to: { roadId: string; end: 'start' | 'end' };
  point: Point;
  target: Point;
}
type PointerMode = 'pan' | 'draw' | 'node' | 'road' | 'naming' | 'grade-transition' | 'structure-handle' | 'elevation-anchor' | 'click' | 'marking' | 'signal' | 'light' | 'radius' | 'object' | 'object-node' | 'facility' | 'facility-node' | 'dev-area' | 'dev-area-node' | 'toll-plaza' | 'box';
interface PointerState {
  mode: PointerMode;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  world: Point;
  moved: boolean;
  nodeIndex?: number;
  roadId?: string;
  transitionId?: string;
  structureUnitId?: string;
  structureHandleKind?: RoadStructureHandleKind;
  anchorId?: string;
  startControls?: ControlPoint[];
  facilityId?: string;
  facilityStart?: Point;
  facilityHeading?: number;
  junctionId?: string;
  objectId?: string;
  objectNodeIndex?: number;
  startPoints?: Point[];
  before?: CityProject;
}
interface NamingState { roadId: string; start: number; end: number; name: string; anchors: NameAnchor[]; steps: import('./types').NamingStep[]; pathId?: string; nameId?: string }

const emptyDraft = (): DraftState => ({ controls: [], cursorMode: 'corner', snaps: [] });
const esc = (value: string): string => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmt = (value: number, digits = 1) => Number(value).toFixed(digits);
const sourceLabel = (source: string) => source === 'manual' ? '人工调整' : source === 'agent' ? 'Agent 生成' : source === 'user' ? '用户设计' : '自动生成';
const constraintKindLabel = (kind: SpatialConstraint['kind']) => kind === 'must-keep' ? '必须保留' : kind === 'no-intrusion' ? '不允许侵入' : kind === 'avoid' ? '尽量避开' : '可以调整';
const junctionTypeLabel = (type: string) => type === 'cross' ? '十字路口' : type === 't-junction' ? '丁字路口' : type === 'y-junction' ? 'Y 型路口' : type === 'oblique' ? '斜交路口' : type === 'multi' ? '多进口路口' : '复杂路口';
const movementLabel = (movement: Movement) => movement === 'straight' ? '直行' : movement === 'left' ? '左转' : movement === 'right' ? '右转' : '掉头';
const markingKindLabel = (kind: string) => kind === 'stop-line' ? '停止线' : kind === 'crosswalk' ? '人行横道' : kind === 'arrow' ? '导向箭头' : kind === 'no-cross' ? '禁止跨越线' : kind === 'hatch' ? '导流线' : '车道线';
const LANE_MOVEMENTS: LaneMovement[] = ['straight', 'left', 'left-straight', 'right', 'straight-right', 'left-right', 'uturn', 'all'];
const laneMovementLabel = (movement: LaneMovement) => movement === 'left' ? '左转' : movement === 'straight' ? '直行' : movement === 'right' ? '右转' : movement === 'uturn' ? '掉头' : movement === 'left-straight' ? '直左' : movement === 'straight-right' ? '直右' : movement === 'left-right' ? '左右转' : '全功能';
const laneMovementGlyph = (movement: LaneMovement) => movement === 'left' ? '↰' : movement === 'straight' ? '↑' : movement === 'right' ? '↱' : movement === 'uturn' ? '⤺' : movement === 'left-straight' ? '↰↑' : movement === 'straight-right' ? '↑↱' : movement === 'left-right' ? '↰↱' : '↰↑↱';
const medianGlyph = (type: MedianType) => type === 'double-yellow' ? '‖' : type === 'single-yellow' ? '│' : type === 'barrier' ? '▮' : '—';

export class CityBuilder {
  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly viewport: HTMLElement;
  private readonly renderer: CityBuilderRenderer;
  private readonly store = new CityProjectStore();
  private project: CityProject;
  private tool: ToolId = 'select';
  private presetId: RoadPresetId = 'arterial';
  private selectedRoadId?: string;
  private selectedRoadIds = new Set<string>();
  private selectedNode?: number;
  private selectedNodeKeys: Array<{ roadId: string; index: number }> = [];
  private selectionBox?: { start: Point; current: Point };
  private selectedCrossingId?: string;
  private selectedJunctionId?: string;
  private selectedMarkingId?: string;
  private selectedSignalId?: string;
  private selectedLightId?: string;
  private selectedObjectId?: string;
  private selectedObjectIds = new Set<string>();
  private selectedFacilityId?: string;
  private selectedFacilityIds = new Set<string>();
  private selectedDevelopmentAreaId?: string;
  private selectedBlockIds = new Set<string>();
  private selectedTollPlazaId?: string;
  private selectedRoundaboutId?: string;
  private roundaboutCreatePick = false;
  private highwayConnectorPick?: { crossingId?: string; planId: string; role: 'highway' | 'local' | 'branch-end' };
  private objectMode?: CityObjectType;
  private objectBuildingMode: 'point' | 'area' = 'point';
  private objectDraft?: { type: CityObjectType; points: Point[]; cursor?: Point; buildingMode?: 'point' | 'area'; parentId?: string };
  private spatialMode?: {
    kind: 'facility' | 'developmentArea';
    category: string;
    subType: string;
    geometryMode: 'point' | 'area';
    density?: DevelopmentDensity;
    buildingForm?: BuildingFormIntent;
    buildingStyle?: BuildingStyleIntent;
    internalRoadPolicy?: InternalRoadPolicy;
    namingTheme?: RoadNamingTheme;
  };
  private spatialDraft?: { kind: 'facility' | 'developmentArea'; points: Point[]; cursor?: Point; label?: string; color?: string };
  private objectGuide?: DrawingAngleGuide;
  private objectPanelOpen = false;
  private objectParentId?: string;
  private objectExtendId?: string;
  private agentPreview?: { taskId: string; result: AgentResult; selected: Set<string> };
  private pendingResultTaskId?: string;
  private hoverRoadId?: string;
  private hoverSample?: { roadId: string; t: number; world: Point };
  private structureAdjust?: { roadId: string; unitId?: string; activeKind?: RoadStructureHandleKind | 'anchor'; activeId?: string };
  private draft = emptyDraft();
  private extend?: ExtendState;
  private naming?: NamingState;
  private namingDrag?: 'start' | 'end';
  private snap?: SnapTarget;
  private pendingConnection?: PendingConnection;
  private pointer?: PointerState;
  private pendingPointerMove?: PointerEvent;
  private geometryPreviewRoadIds = new Set<string>();
  private geometryPreviewObjectId?: string;
  private geometryPreviewAt = 0;
  private geometryPreview?: CityProject;
  private spaceDown = false;
  private drawMode: 'corner' | 'smooth' = 'corner';
  private drawingAngleStep = 45;
  private drawingStructure: RoadStructure = 'ground';
  private drawingHeight = 0;
  private drawingDivided = false;
  private history: CityProject[] = [];
  private future: CityProject[] = [];
  private compactedSnapshots = new WeakSet<CityProject>();
  private snapshotDigestCache = new WeakMap<object, string>();
  private signalPreviewCache?: { project: CityProject; revision: number; junction: Junction;
    sourceConfig: Junction['signalConfig']; serviceGroups: CityProject['serviceJunctionGroups'];
    plan: ReturnType<typeof buildJunctionSignalPlan>; config: ReturnType<typeof signalConfigOf> };
  private projectHasSharedRefs = false;
  private lastHoverScreen?: { x: number; y: number };
  private dirty = false;
  private saveInFlight?: Promise<boolean>;
  private changeVersion = 0;
  private toastTimer?: number;
  private projectPanelOpen = false;
  private planning?: PlanningWorkbench;
  private blockWorkspace?: import('./BlockWorkspace').BlockWorkspace;
  private blockWorkspaceLoading = false;
  private interchange?: InterchangeWorkbench;
  private elevationAnchorPick = false;
  private engineeringSplitWorkId?:string;
  private gradeTransitionPickRoadId?: string;
  private gradeTransitionHover?: { roadId: string; t: number; nodeIndex?: number };
  private gradeTransitionPreview?: { roadId: string; t: number; nodeIndex?: number; upgradedSide: 'after' | 'before'; targetPresetId: RoadPresetId; note: string; syncDivided: boolean };
  private selectedTransitionId?: string;
  private selectedSectionSpecId?: string;
  private renderPending = false;
  private engineeringReview?: EngineeringReview;

  constructor(host: HTMLElement) {
    this.root = host;
    this.project = this.blankProject();
    this.root.innerHTML = this.layout();
    this.canvas = this.q<HTMLCanvasElement>('#cb-canvas');
    this.viewport = this.q<HTMLElement>('#cb-viewport');
    this.renderer = new CityBuilderRenderer(this.canvas);
    this.bind();
    this.planning = new PlanningWorkbench(this.root, this.canvas, {
      project: () => this.project,
      startDrawing: () => this.startRoadDrawing('expressway'),
      startInterchange: () => this.interchange?.open(),
      removeTask: id => this.deleteTask(id),
      roadIds: () => this.selectedRoadIds.size ? [...this.selectedRoadIds] : this.selectedRoadId ? [this.selectedRoadId] : this.junctionById(this.selectedJunctionId)?.roadIds ?? [],
      selectionPoints: () => [...this.project.roads.filter(road => this.selectedRoadIds.has(road.id) || road.id === this.selectedRoadId).flatMap(road => road.controls),
        ...this.project.cityObjects.filter(object => this.selectedObjectIds.has(object.id) || object.id === this.selectedObjectId).flatMap(object => object.geometry.points), ...(this.junctionById(this.selectedJunctionId)?.polygon ?? [])],
      selectionRegion: () => {
        const junction = this.junctionById(this.selectedJunctionId), crossing = this.crossingById(this.selectedCrossingId), point = junction?.point ?? crossing?.point;
        const radius = junction ? junction.radius + 35 : 80;
        return point ? rectangleRegion({ x: point.x - radius, y: 0, z: point.z - radius }, { x: point.x + radius, y: 0, z: point.z + radius }) : undefined;
      },
      toWorld: event => { const point = this.canvasPoint(event); return this.renderer.screenToWorld(point.x, point.y); },
      scale: () => this.renderer.scale, bounds: () => this.renderer.viewBounds(),
      clearSelection: () => {
        this.cancelPointer(); this.tool = 'select'; this.draft = emptyDraft(); this.extend = undefined;
        this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedObjectId = undefined; this.selectedObjectIds.clear();
        this.selectedNode = undefined; this.selectedNodeKeys = []; this.selectedCrossingId = undefined; this.selectedJunctionId = undefined;
        this.selectedMarkingId = undefined; this.selectedSignalId = undefined; this.selectedLightId = undefined; this.objectMode = undefined; this.objectDraft = undefined;
      },
      selectRoad: id => { this.selectedRoadId = id; this.selectedRoadIds = new Set([id]); this.updateAll(); },
      changed: (before, revised) => { this.record(before, revised); this.updateAll(); }, metadataChanged: () => this.persistOnly(),
      repaint: canvasOnly => { if (!canvasOnly) this.renderInspector(); this.updateRender(); }, toast: (text, error) => this.toast(text, error),
    });
    this.interchange = new InterchangeWorkbench(this.root,this.canvas,{
      removeTask:id=>this.deleteTask(id),project:()=>this.project,region:()=>{const boundary=this.planning?.engineeringSelection().boundary;return boundary?regionSelection('polygon',boundary):undefined;},roadIds:()=>[...this.selectedRoadIds],
      clearSelection:()=>{this.cancelPointer();this.tool='select';this.draft=emptyDraft();this.extend=undefined;this.objectMode=undefined;this.selectedRoadId=undefined;this.selectedRoadIds.clear();this.selectedJunctionId=undefined;this.selectedCrossingId=undefined;this.planning?.reset();},
      changed:(before,revised)=>{this.record(before,revised);this.updateAll();},repaint:()=>{this.renderInspector();this.updateRender();},toast:(message,error)=>this.toast(message,error),
      world:event=>{const p=this.canvasPoint(event);return this.renderer.screenToWorld(p.x,p.y);},scale:()=>this.renderer.scale,
      focus:point=>{this.renderer.focus(point);this.updateStatus();},bounds:()=>this.renderer.viewBounds(),
    });

    this.engineeringReview = new EngineeringReview(this.root, {
      workspace: () => this.project.engineeringWorkspace,
      snapshot: () => builderSnapshot(this.project),
      create: async options => {
        const candidate = cloneProject(this.project), bounds = this.renderer.viewBounds();
        const selected = options.targetIds ?? (this.selectedRoadIds.size ? [...this.selectedRoadIds] : this.selectedRoadId ? [this.selectedRoadId] : this.selectedObjectId ? [this.selectedObjectId] : this.junctionById(this.selectedJunctionId)?.roadIds ?? []);
        const points: Point[] = [...candidate.roads.filter(r => selected.includes(r.id)).flatMap(r => r.controls), ...candidate.cityObjects.filter(o => selected.includes(o.id)).flatMap(o => o.geometry.points)];
        const area = options.boundary ? regionSelection('polygon', options.boundary) : points.length ? rectangleRegion({ x: Math.min(...points.map(p => p.x)) - 40, y: 0, z: Math.min(...points.map(p => p.z)) - 40 }, { x: Math.max(...points.map(p => p.x)) + 40, y: 0, z: Math.max(...points.map(p => p.z)) + 40 }) : rectangleRegion({ x: bounds.minX, y: 0, z: bounds.minZ }, { x: bounds.maxX, y: 0, z: bounds.maxZ });
        const ports = candidate.connectionPorts?.filter(p => pointInside(p.position, area.boundary)).map(p => p.id) ?? [];
        const task = createEngineeringTask(candidate, area, 'connection', selected.length ? 'modify-local' : 'add-only', options.description, selected.length ? selected : undefined, ports); task.title = options.name;
        return bindBuilderTask(candidate, task);
      },
      store: (workspace, label) => { const before = cloneProject(this.project); for (const binding of workspace.bindings) adoptBuilderBinding(this.project, binding); this.project.engineeringWorkspace = workspace; this.record(before, true); this.updateAll(); this.toast(label); },
      apply: async (binding, result, selected) => { const original = this.project, revision = original.revision, before = cloneProject(original), next = await stageBuilderResult(original, binding, result, selected); if (this.project !== original || original.revision !== revision) throw new Error('设计在审查期间已变化，请重新核对。'); Object.assign(original, next); this.record(before, true); this.updateAll(); },
      exportPackage: binding=>buildBuilderTaskPackage(binding),
      removeTask: id=>this.deleteTask(id),
      verifyArtifacts: verifyResultSnapshot,
      toast: (text, error) => this.toast(text, error),
    });
    this.renderer.fit(this.project.bounds, 110);
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => this.resize()).observe(this.viewport);
    this.updateAll();
    void this.loadInitial();
  }

  private q<T extends HTMLElement>(selector: string): T {
    const element = this.root.querySelector<T>(selector);
    if (!element) throw new Error(`Missing element ${selector}`);
    return element;
  }

  private blankProject(): CityProject {
    const now = new Date().toISOString();
    return {
      schemaVersion: 1, roadsideIntentVersion: 2, signalTimingVersion: 1,
      id: `city:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 7)}`,
      name: '新城市', origin: { x: 0, z: 0 },
      bounds: { minX: -1200, maxX: 1200, minZ: -900, maxZ: 900 },
      scale: 1, createdAt: now, updatedAt: now,
      roads: [], connections: [], crossings: [],
      junctions: [], markings: [], signals: [], streetlights: [], engineering: [],
      cityObjects: [], waterCrossings: [], agentTasks: [], agentResults: [], revision: 1,
      infrastructureVersion: CITYBUILDER_INFRASTRUCTURE_VERSION,
      layers: { ...DEFAULT_LAYERS },
    };
  }

  private layout(): string {
    return `<div class="cb-app">
  <header class="cb-header">
    <div class="cb-brand"><span class="cb-logo">CB</span><div><strong>City Builder</strong><small>空白城市道路工作台</small></div></div>
    <input id="cb-project-name" class="cb-title-input" value="新城市" maxlength="40" title="城市名称">
    <div class="cb-tools">${TOOLS.map(tool => `<button data-tool="${tool.id}" title="${esc(tool.title)}">${tool.label}<kbd>${tool.key}</kbd></button>`).join('')}<button data-action="delete-selected" class="danger" title="删除选中道路">删除</button></div>
    <label class="cb-preset">新建道路<select id="cb-preset" aria-label="新建道路等级">${PRESET_ORDER.map(id => `<option value="${id}">${ROAD_PRESETS[id].label}</option>`).join('')}</select></label>
    <div class="cb-grow"></div>
    <div class="cb-actions">
      <button data-action="undo" title="撤销 Ctrl+Z">撤销</button>
      <button data-action="redo" title="重做 Ctrl+Shift+Z">重做</button>
      <button data-action="objects" id="cb-object-toggle">空间规划</button>
      <button data-action="block-workspace">街区填充</button>
      <button data-action="tasks" id="cb-task-toggle">任务</button>
      <button data-action="engineering-protocol">工程协作</button>
      <button data-action="project" id="cb-project-toggle">项目⋯</button>
      <button data-action="save" class="primary">保存</button>
      <button data-action="export" class="accent">导出</button>
    </div>
    <span id="cb-save" class="cb-save">未保存</span>
  </header>
  <main class="cb-viewport" id="cb-viewport">
    <canvas id="cb-canvas"></canvas>
    <div class="cb-badge" id="cb-badge"></div>
    <div class="cb-draw-options" id="cb-draw-options" hidden><span id="cb-road-drawing-shortcuts"><button type="button" data-action="draw-highway">高速公路</button><button type="button" data-action="draw-expressway">快速路主线</button><button type="button" data-action="draw-ramp">匝道</button><button type="button" data-action="draw-secondary">次干路</button><button type="button" data-action="draw-service">辅路</button></span><label>角度吸附 <select id="cb-drawing-angle" aria-label="画路角度吸附">${[0, 15, 30, 45, 90].map(step => `<option value="${step}" ${step === this.drawingAngleStep ? 'selected' : ''}>${step ? `${step}° 倍数` : '关闭'}</option>`).join('')}</select></label><span id="cb-road-drawing-settings"><label id="cb-drawing-divided-label"><input id="cb-drawing-divided" type="checkbox">双幅分离</label><label>结构 <select id="cb-drawing-structure" aria-label="画路结构">${Object.entries(STRUCTURE_LABELS).filter(([id])=>id!=='sunken').map(([id,label]) => `<option value="${id}">${label}</option>`).join('')}</select></label><label>相对地形 m <input id="cb-drawing-height" aria-label="画路高程" type="number" min="-100" max="200" value="0" step="1"></label></span><small>Shift 锁角 · Alt 自由 · Enter 完成</small></div>
    <div class="cb-zoom"><button data-action="zoom-in">+</button><button data-action="zoom-out">−</button><button data-action="fit">适应</button><button data-action="blank">空白</button></div>
    <div class="cb-floating" id="cb-floating" hidden><strong id="cb-floating-text"></strong><button data-action="pending-connect" class="primary">建立连接</button><button data-action="pending-skip">仅吸附</button></div>
    <div class="cb-toast" id="cb-toast"></div>
    <div class="cb-panel" id="cb-project-panel" hidden>
      <h3>项目</h3>
      <button data-action="new-project">新建空白城市</button>
      <button data-action="save-project">保存当前项目</button>
      <button data-action="duplicate-project">复制当前项目</button>
      <button data-action="open-project">打开项目…</button>
      <button data-action="import-project">导入 JSON…</button>
      <button data-action="city-audit">全城规划检查与导出…</button>
      <button data-action="design-principles">全城设计原则…</button>
      <h3 style="margin-top:12px">路口生成预设</h3>
      <label class="cb-check">新路口默认 <select id="cb-junction-default" aria-label="新路口默认预设">${Object.entries(JUNCTION_PRESETS).map(([id, preset]) => `<option value="${id}">${preset.label}</option>`).join('')}</select></label>
      <button data-action="junction-preset-all">将此预设应用到全部未锁定路口</button>
      <p class="cb-hint">包含路口形式、信号灯样式与倒计时。已锁定或交给 Agent 的路口不参与批量应用；可撤销。</p>
      <h3 style="margin-top:12px">图层</h3>
      <label class="cb-check"><input type="checkbox" data-layer="roads"> 道路</label>
      <label class="cb-check"><input type="checkbox" data-layer="names"> 道路名称</label>
      <label class="cb-check"><input type="checkbox" data-layer="routeNumbers"> 路线编号</label>
      <label class="cb-check"><input type="checkbox" data-layer="tollPlazas"> 收费站</label>
      <label class="cb-check"><input type="checkbox" data-layer="crossings"> 高程交叉</label>
      <label class="cb-check"><input type="checkbox" data-layer="junctions"> 路口</label>
      <label class="cb-check"><input type="checkbox" data-layer="facilities"> 标线/信号</label>
      <label class="cb-check"><input type="checkbox" data-layer="objects"> 自然地理与公共空间</label>
      <label class="cb-check"><input type="checkbox" data-layer="cityFacilities"> 城市设施</label>
      <label class="cb-check"><input type="checkbox" data-layer="developmentAreas"> 城市开发区</label>
      <input type="checkbox" data-layer="blocks" hidden>
      <label class="cb-check"><input type="checkbox" data-layer="elevation"> 高程提示</label>
      <label class="cb-check"><input type="checkbox" data-layer="grid"> 网格</label>
      <label class="cb-check"><input type="checkbox" data-layer="controls"> 控制点</label>
      <h3 style="margin-top:12px">项目设置</h3>
      <label class="cb-check">原点 X <input data-project-field="originX" type="number" value="${this.project.origin.x}" style="width:82px"></label>
      <label class="cb-check">原点 Z <input data-project-field="originZ" type="number" value="${this.project.origin.z}" style="width:82px"></label>
      <label class="cb-check">比例尺 <input data-project-field="scale" type="number" min="0.1" max="10" step="0.1" value="${this.project.scale}" style="width:82px"></label>
      <label class="cb-check">范围 X <input data-project-field="minX" type="number" value="${this.project.bounds.minX}" style="width:70px"> ~ <input data-project-field="maxX" type="number" value="${this.project.bounds.maxX}" style="width:70px"></label>
      <label class="cb-check">范围 Z <input data-project-field="minZ" type="number" value="${this.project.bounds.minZ}" style="width:70px"> ~ <input data-project-field="maxZ" type="number" value="${this.project.bounds.maxZ}" style="width:70px"></label>
      <p class="cb-hint">项目只保存在本浏览器，不写入正式游戏地图。</p>
    </div>
    <div class="cb-object-panel" id="cb-object-panel" hidden>
      <h3>自然地理</h3>
      <div class="cb-object-grid">
        <button data-object-tool="river">河流</button>
        <button data-object-tool="lake">湖泊</button>
        <button data-object-tool="railway">铁路</button>
        <button data-object-tool="terrain">山体/地形</button>
      </div>
      <h3 style="margin-top:8px">城市设施（点位 / 区域）</h3>
      <div class="cb-actions-row">
        <button type="button" class="primary" data-action="facility-create-modal">新建城市设施…</button>
      </div>
      <h3 style="margin-top:8px">城市开发区与街区管理</h3>
      <div class="cb-actions-row">
        <button type="button" data-action="devarea-create-modal">绘制城市开发区…</button>
        <button type="button" data-action="blocks-detect">识别/刷新街区</button>
      </div>
      <h3 style="margin-top:8px">公共空间与自定义</h3>
      <div class="cb-object-grid">
        <button data-object-tool="public">广场/公园</button>
        <button data-object-tool="custom">自定义</button>
      </div>
      <div class="cb-actions-row"><button data-action="object-list">空间规划清单</button><button data-action="delegated-region-modal">自主设计区</button><button data-action="object-cancel">退出绘制</button></div>
      <p class="cb-hint">城市设施支持点位或区域双模式且可无损互转；街区识别、片区分组和 Agent 填充请进入独立的「街区填充」工作空间。</p>
    </div>
    <input id="cb-import" type="file" accept=".json,application/json" hidden>
    <input id="cb-agent-import" type="file" accept=".json,application/json" hidden>
  </main>
  <aside class="cb-inspector" id="cb-inspector"></aside>
  <footer class="cb-status">
    <span id="cb-coords">X 0.0 / Z 0.0</span><span id="cb-zoom-status">比例 1.00</span>
    <span id="cb-counts">0 条道路</span><span id="cb-tool-status">选择</span><span class="grow" id="cb-hint">空白城市。选择预设开始绘制。</span>
  </footer>
  <div class="cb-modal" id="cb-modal" hidden></div>
</div>`;
  }

  private bind(): void {
    this.root.addEventListener('click', event => this.onClick(event));
    this.root.addEventListener('change', event => this.onChange(event));
    this.root.addEventListener('input', event => this.onInput(event));
    this.root.addEventListener('submit', event => this.onSubmit(event as SubmitEvent));
    this.canvas.addEventListener('pointerdown', event => { this.flushPendingPointerMove(); this.onPointerDown(event); });
    this.canvas.addEventListener('pointermove', event => {
      if (typeof window.requestAnimationFrame !== 'function') { this.onPointerMove(event); return; }
      this.pendingPointerMove = event; this.updateRender();
    });
    this.canvas.addEventListener('pointerup', event => { this.flushPendingPointerMove(); this.onPointerUp(event); });
    this.canvas.addEventListener('pointercancel', () => { this.pendingPointerMove = undefined; this.cancelPointer(); });
    this.canvas.addEventListener('pointerleave', () => { this.flushPendingPointerMove(); this.hoverRoadId = undefined; this.hoverSample = undefined; this.updateRender(); });
    this.canvas.addEventListener('wheel', event => {
      event.preventDefault();
      this.flushPendingPointerMove();
      const point = this.canvasPoint(event);
      this.renderer.zoomAt(point.x, point.y, Math.exp(-event.deltaY * 0.0014));
      this.updateStatus(); this.updateRender();
    }, { passive: false });
    this.canvas.addEventListener('contextmenu', event => event.preventDefault());
    this.canvas.addEventListener('dblclick', event => {
      if (this.objectDraft) { this.finishObjectDraft(); return; }
      if (this.tool === 'draw' || this.extend) { this.finishDraft(); return; }
      if (this.selectedRoad()) {
        const point = this.canvasPoint(event);
        const world = this.renderer.screenToWorld(point.x, point.y);
        this.renderer.focus(pointOnRoadAt(this.selectedRoad()!, nearestT(this.selectedRoad()!, world).t), Math.max(this.renderer.scale, 1.2));
        this.updateStatus(); this.updateRender();
      }
    });
    window.addEventListener('keydown', event => this.onKeyDown(event));
    window.addEventListener('keyup', event => {
      if (event.code === 'Space') this.spaceDown = false;
      if (event.key === 'Shift' || event.key === 'Alt') this.updateDrawingModifiers(event);
    });
    window.addEventListener('blur', () => { this.spaceDown = false; this.cancelPointer(); });
    window.addEventListener('beforeunload', event => {
      if (!this.dirty) return;
      event.preventDefault(); event.returnValue = '';
    });
    window.addEventListener('resize', () => this.resize());
    window.setInterval(() => {
      if (!this.blockWorkspace && !this.blockWorkspaceLoading && !document.hidden && !this.pointer && this.root.querySelector('#cb-signal-preview')) this.updateSignalPreview();
    }, 1000);
  }

  private resize(): void { this.renderer.resize(); this.updateStatus(); this.updateRender(); }
  private canvasPoint(event: MouseEvent | PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private async loadInitial(): Promise<void> {
    const initial = this.project;
    const version = this.changeVersion;
    try {
      await this.store.migrateRoadsideDefaults?.();
      await this.store.migrateSignalDefaults?.();
      await this.store.migrateSecondaryServiceDefaults?.();
      await this.store.migrateSpatialPlanningDefaults?.();
      const id = await this.store.lastId();
      const project = id ? await this.store.get(id) : undefined;
      if (this.project !== initial || this.changeVersion !== version) return;
      if (project) { this.applyProject(project); this.toast(`已恢复“${this.project.name}”`); return; }
      else this.renderer.fit(this.project.bounds, 110);
    } catch { this.renderer.fit(this.project.bounds, 110); }
    this.updateAll();
  }

  private normalizeProject(project: CityProject): CityProject {
    const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
    const point = (value: Point) => value && finite(value.x) && finite(value.z) && (value.y == null || finite(value.y));
    if (!project || project.schemaVersion !== 1 || typeof project.id !== 'string' || typeof project.name !== 'string'
      || !project.origin || !finite(project.origin.x) || !finite(project.origin.z) || !project.bounds
      || !Object.values(project.bounds).every(finite) || !(project.bounds.maxX > project.bounds.minX) || !(project.bounds.maxZ > project.bounds.minZ)
      || !finite(project.scale) || project.scale <= 0) throw new Error('项目基本信息或范围无效');
    for (const key of ['roads', 'connections', 'crossings', 'junctions', 'markings', 'signals', 'streetlights', 'engineering', 'cityObjects', 'waterCrossings', 'agentTasks', 'agentResults'] as const) {
      if (project[key] != null && !Array.isArray(project[key])) throw new Error(`项目 ${key} 必须是数组`);
    }
    project.roads ??= []; project.connections ??= []; project.crossings ??= [];
    project.junctions ??= []; project.markings ??= []; project.signals ??= []; project.streetlights ??= []; project.engineering ??= [];
    project.cityObjects ??= []; project.waterCrossings ??= []; project.agentTasks ??= []; project.agentResults ??= [];
    project.revision ??= 1;
    ensurePlanningCollections(project);
    if (!project.junctionPresetId || !Object.hasOwn(JUNCTION_PRESETS, project.junctionPresetId)) project.junctionPresetId = 'auto';
    for (const junction of project.junctions) {
      if (!junction.layout || !Object.hasOwn(JUNCTION_LAYOUT_LABELS, junction.layout)) junction.layout = 'standard';
      if (!junction.presetId || !Object.hasOwn(JUNCTION_PRESETS, junction.presetId)) junction.presetId = 'auto';
      junction.signalConfig = signalConfigOf(junction.signalConfig);
    }
    for (const object of project.cityObjects) {
      if (!object || typeof object.id !== 'string' || typeof object.name !== 'string' || !object.geometry
        || !Array.isArray(object.geometry.points) || !object.geometry.points.length || !object.geometry.points.every(point)) throw new Error('城市对象几何无效');
      object.constraints ??= []; object.agentTaskIds ??= []; object.region ??= objectBounds(object);
    }
    project.layers = { ...DEFAULT_LAYERS, ...project.layers };
    for (const road of project.roads) {
      if (!road || typeof road.id !== 'string' || typeof road.name !== 'string' || !ROAD_PRESETS[road.presetId]
        || !Array.isArray(road.controls) || road.controls.length < 2 || !road.controls.every(point)) throw new Error('道路预设或控制点无效');
      road.nameRanges ??= []; road.speedRanges ??= []; road.elevationKeys ??= []; road.constraints ??= [];
      road.controls = (road.controls ?? []).map(control => ({ x: control.x, y: control.y ?? 0, z: control.z, mode: control.mode ?? 'corner', strength: control.strength ?? 0.65 }));
    }
    ensureRoadNames(project);migrateRoadsideIntent(project);migrateSignalDefaults(project);migrateExpresswayCrossSectionRules(project);migratePlanningIntents(project);migrateRoadStructures(project);migrateSecondaryAndServiceRoads(project);migrateLegacyBuildingObjects(project);
    ensureRouteRegistrySync(project);
    project.interchangePlans??=[];project.planningVersion=1;
    pruneEmptyInterchangePlans(project);
    const planningErrors=validateInterchanges(project);if(planningErrors.length)throw new Error(planningErrors.slice(0,3).join('；'));
    for(const plan of project.interchangePlans)refreshInterchange(project,plan);
    return project;
  }

  private fitProject(update = true): void {
    if (!this.project.roads.length && !this.project.cityObjects.length) this.renderer.fit(this.project.bounds, 110);
    else {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const road of this.project.roads) for (const point of road.controls) {
        minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
        minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z);
      }
      for (const object of this.project.cityObjects) {
        const bounds = objectBounds(object);
        minX = Math.min(minX, bounds.minX); maxX = Math.max(maxX, bounds.maxX);
        minZ = Math.min(minZ, bounds.minZ); maxZ = Math.max(maxZ, bounds.maxZ);
      }
      this.renderer.fit({ minX, maxX, minZ, maxZ }, 110);
    }
    if (update) { this.updateStatus(); this.updateRender(); }
  }

  private renderState(): RenderState {
    const selectedRoad = this.selectedRoad();
    const selectedSpec = selectedRoad && this.selectedSectionSpecId ? selectedRoad.sectionSpecs?.find(s => s.id === this.selectedSectionSpecId) : undefined;
    return {
      liveEditing: !!this.pointer?.moved && ['node','road','grade-transition','structure-handle','elevation-anchor','object','object-node','facility','facility-node','dev-area','dev-area-node','toll-plaza','marking','signal','light','radius'].includes(this.pointer.mode),
      selectedRoadId: this.selectedRoadId, selectedNode: this.selectedNode, hoverRoadId: this.hoverRoadId, hoverSample: this.hoverSample,
      structureAdjust: this.structureAdjust && this.selectedRoadId === this.structureAdjust.roadId ? this.structureAdjust : undefined,
      selectedRoadIds: [...this.selectedRoadIds], selectedNodeKeys: this.selectedNodeKeys, selectionBox: this.selectionBox,
      tool: this.tool, presetId: this.presetId,
      draft: this.draft.controls.length || this.draft.cursor ? { controls: this.draft.controls, cursor: this.draft.cursor, cursorMode: this.draft.cursorMode, ...(!this.extend ? { height: this.drawingHeight, structure: this.drawingStructure, divided: ['expressway', 'highway'].includes(this.presetId) && this.drawingDivided } : {}) } : undefined,
      snap: this.snap, selectedCrossingId: this.selectedCrossingId, naming: this.naming,
      angleGuide: this.draft.guide,
      planning: this.planning?.active ? this.planning.overlay() : undefined,
      interchange: this.interchange?.overlay(),
      selectedJunctionId: this.selectedJunctionId,
      selectedTollPlazaId: this.selectedTollPlazaId,
      selectedRoundaboutId: this.selectedRoundaboutId,
      selectedMarkingId: this.selectedMarkingId,
      selectedSignalId: this.selectedSignalId, selectedLightId: this.selectedLightId,
      selectedObjectId: this.selectedObjectId, selectedObjectIds: [...this.selectedObjectIds],
      selectedFacilityId: this.selectedFacilityId, selectedFacilityIds: [...(this.selectedFacilityIds ?? [])],
      selectedDevelopmentAreaId: this.selectedDevelopmentAreaId,
      selectedBlockIds: [...(this.selectedBlockIds ?? [])],
      objectDraft: this.objectDraft,
      spatialDraft: this.spatialDraft,
      objectGuide: this.objectGuide,
      agentPreview: this.agentPreview ? { result: this.agentPreview.result, selected: [...this.agentPreview.selected] } : undefined,
      pendingConnection: this.pendingConnection ? { from: this.pendingConnection.point, to: this.pendingConnection.target } : undefined,
      selectedTransitionId: this.selectedTransitionId,
      selectedSectionRange: selectedSpec ? { roadId: selectedRoad!.id, start: selectedSpec.start, end: selectedSpec.end } : undefined,
      gradeTransitionPick: this.gradeTransitionHover,
      gradeTransitionPreview: this.gradeTransitionPreview ? { roadId: this.gradeTransitionPreview.roadId, t: this.gradeTransitionPreview.t, nodeIndex: this.gradeTransitionPreview.nodeIndex, upgradedSide: this.gradeTransitionPreview.upgradedSide, targetPresetId: this.gradeTransitionPreview.targetPresetId } : undefined,
    };
  }
  private async openBlockWorkspace(): Promise<void> {
    if (this.blockWorkspace || this.blockWorkspaceLoading) return;
    this.blockWorkspaceLoading = true;
    this.cancelPointer(); this.pendingPointerMove = undefined;
    this.planning?.reset(); this.interchange?.suspendCanvas();
    // Isolate metadata writes from earlier road-history roots without cloning the city.
    this.project = { ...this.project };
    const wasCollapsed = this.root.classList.contains('inspector-collapsed');
    this.root.classList.remove('inspector-collapsed');
    this.closeModal(); this.selectedBlockIds.clear();
    try {
      const { BlockWorkspace } = await import('./BlockWorkspace');
      this.project = unpackBlockPlanning(this.project);
      this.blockWorkspace = new BlockWorkspace(this.root, {
        project: () => this.project, camera: this.renderer,
        changed: () => { this.project.revision++; this.persistOnly(); },
        save: () => this.save(), toast: (text, error) => this.toast(text, error),
        close: () => { this.blockWorkspace?.dispose(); this.blockWorkspace = undefined; this.project = packBlockPlanning(this.project); this.root.classList.toggle('inspector-collapsed', wasCollapsed); this.resize(); this.updateAll(); },
      });
    } catch (error) {
      this.root.querySelector('.cb-block-workspace')?.remove(); this.root.classList.remove('cb-block-mode');
      this.root.classList.toggle('inspector-collapsed', wasCollapsed);
      this.toast(`街区工作空间打开失败：${String(error)}`, true);
    }
    finally { this.blockWorkspaceLoading = false; if (!this.blockWorkspace) this.updateRender(); }
  }

  private updateRender(): void {
    if (this.blockWorkspace || this.blockWorkspaceLoading) return;
    if (typeof window.requestAnimationFrame !== 'function') { this.renderer.render(this.project, this.renderState()); this.updateSignalPreview(); return; }
    if (this.renderPending) return;
    this.renderPending = true;
    window.requestAnimationFrame(() => {
      if (this.blockWorkspace || this.blockWorkspaceLoading) { this.renderPending = false; return; }
      // Hit testing, snapping and hover updates run once for the latest pointer
      // position in this frame. Updates requested by that handler join this draw.
      try { this.flushPendingPointerMove(); } finally { this.renderPending = false; }
      // Coalesce drag events and refresh dependent geometry at most ten times a second.
      if (this.pointer?.moved && performance.now() - this.geometryPreviewAt >= 100) {
        this.geometryPreviewAt = performance.now();
        if (this.geometryPreviewRoadIds.size || this.geometryPreviewObjectId) {
          const editing = this.project;
          try {
            if (this.geometryPreviewRoadIds.size && !this.geometryPreviewObjectId) {
              this.project = cloneProjectForDragPreview(editing, this.geometryPreviewRoadIds);
              this.refreshRoadGeometry(new Set(this.geometryPreviewRoadIds), undefined, undefined, true);
            } else {
              this.project = cloneProject(editing);
              if (this.geometryPreviewRoadIds.size) this.refreshRoadGeometry(new Set(this.geometryPreviewRoadIds), undefined, undefined, true);
              if (this.geometryPreviewObjectId) this.refreshMovedObject(this.geometryPreviewObjectId);
            }
            this.geometryPreview = this.project;
          } finally { this.project = editing; }
          this.geometryPreviewRoadIds.clear(); this.geometryPreviewObjectId = undefined;
        }
      }
      this.renderer.render(this.geometryPreview ?? this.project, this.renderState()); this.updateSignalPreview();
    });
  }

  private updateSignalPreview(): void {
    const element = this.root.querySelector<HTMLElement>('#cb-signal-preview');
    if (!element) { this.signalPreviewCache = undefined; return; }
    const id = this.selectedJunctionId ?? this.project.signals.find(signal => signal.id === this.selectedSignalId)?.junctionId;
    const junction = this.junctionById(id);
    if (!junction || !junction.signalized) { this.signalPreviewCache = undefined; if (element.textContent !== '信号控制已关闭。') element.textContent = '信号控制已关闭。'; return; }
    let cached = this.signalPreviewCache;
    if (!cached || cached.project !== this.project || cached.revision !== this.project.revision || cached.junction !== junction
      || cached.sourceConfig !== junction.signalConfig || cached.serviceGroups !== this.project.serviceJunctionGroups) {
      cached = { project: this.project, revision: this.project.revision, junction, sourceConfig: junction.signalConfig,
        serviceGroups: this.project.serviceJunctionGroups, plan: buildJunctionSignalPlan(this.project, junction), config: signalConfigOf(junction.signalConfig) };
      this.signalPreviewCache = cached;
    }
    const { plan, config } = cached, time = performance.now() / 1000;
    const colorNames = { red: '红', yellow: '黄', green: '绿' };
    const html = plan.groups.map(group => {
      const heads = config.headStyle === 'circular' ? ['circular'] as const : ['through', 'left'] as const;
      return `<div>${esc(group.id)}：${heads.map(movement => {
        const state = signalHeadStateAt(plan, group.id, movement, time);
        return `<span class="cb-signal-state ${state.color}">${movement === 'circular' ? '圆饼' : movement === 'through' ? '直行' : '左转'} ${colorNames[state.color]}${config.countdown ? ` ${state.seconds}s` : ''}</span>`;
      }).join(' ')}</div>`;
    }).join('');
    if (element.innerHTML !== html) element.innerHTML = html;
  }

  private updateAll(): void {
    this.q<HTMLInputElement>('#cb-project-name').value = this.project.name;
    this.q<HTMLSelectElement>('#cb-preset').value = this.presetId;
    this.q<HTMLSelectElement>('#cb-junction-default').value = this.project.junctionPresetId ?? 'auto';
    const fields: Record<string, number> = {
      originX: this.project.origin.x, originZ: this.project.origin.z, scale: this.project.scale,
      minX: this.project.bounds.minX, maxX: this.project.bounds.maxX, minZ: this.project.bounds.minZ, maxZ: this.project.bounds.maxZ,
    };
    for (const input of this.root.querySelectorAll<HTMLInputElement>('[data-project-field]')) input.value = String(fields[input.dataset.projectField!] ?? '');
    this.updateToolState(); this.updateSaveState(); this.updateStatus(); this.updateLayers(); this.renderInspector(); this.updateRender();
  }
  private isLinearObject(type: CityObjectType): boolean { return type === 'river' || type === 'railway'; }
  private isAreaObject(type: CityObjectType): boolean { return type === 'lake' || type === 'terrain' || type === 'public' || type === 'custom'; }
  private updateToolState(): void {
    this.q<HTMLElement>('#cb-draw-options').hidden = this.tool !== 'draw' && this.tool !== 'extend' && this.objectMode !== 'railway';
    this.q<HTMLSelectElement>('#cb-drawing-angle').value = String(this.drawingAngleStep);
    this.q<HTMLElement>('#cb-road-drawing-settings').hidden = this.tool !== 'draw' || !!this.objectMode;
    this.q<HTMLElement>('#cb-road-drawing-shortcuts').hidden = this.tool !== 'draw' || !!this.objectMode;
    this.q<HTMLElement>('#cb-drawing-divided-label').hidden = !['expressway', 'highway'].includes(this.presetId);
    this.q<HTMLInputElement>('#cb-drawing-divided').checked = this.drawingDivided;
    for (const [action,preset] of [['draw-highway','highway'],['draw-expressway','expressway'],['draw-ramp','ramp'],['draw-secondary','secondary'],['draw-service','service']]) this.root.querySelector<HTMLElement>(`#cb-road-drawing-shortcuts [data-action="${action}"]`)?.classList.toggle('active',this.presetId===preset);

    this.q<HTMLSelectElement>('#cb-drawing-structure').value = this.drawingStructure;
    this.q<HTMLInputElement>('#cb-drawing-height').value = String(this.drawingHeight);

    for (const button of this.root.querySelectorAll<HTMLElement>('[data-tool]')) button.classList.toggle('active', button.dataset.tool === this.tool);
    this.q<HTMLElement>('#cb-tool-status').textContent = TOOLS.find(tool => tool.id === this.tool)!.label;
    const hints: Record<ToolId, string> = {
      select: '点击道路选择整条；空白拖动框选道路/对象；Alt+拖动移动整路。',
      draw: this.presetId === 'ramp' ? '匝道：依次点主线与目标路，可加中间走廊点 · Enter 自动接入与过渡高程' : '直接点击画路 · 拖动成曲线 · Shift 锁角 · Alt 自由 · Enter 完成',
      extend: '点击端点后延伸；角度自动吸附 · Shift 锁角 · Alt 自由 · Enter 完成',
      nodes: '拖动节点 · 空白拖动框选节点 · C 切换折/曲 · Delete 删除',
      name: '点击道路，拖动绿色范围端点，修改名称后应用。',
      elevation: '点击道路交叉点，设置同层/上跨/下穿。',
      junction: '点击路口进入编辑；拖动标线、信号灯或路灯可手动调整。',
    };
    this.q<HTMLElement>('#cb-hint').textContent = hints[this.tool];
    if (this.objectMode) this.q<HTMLElement>('#cb-hint').textContent = this.objectMode === 'river' ? '连续点击绘制河流中心线，Enter 完成。'
      : this.objectMode === 'railway' ? '连续点击铺设铁路中心线，Enter 完成；Shift 锁角，Alt 自由。'
        : this.isAreaObject(this.objectMode) || this.objectBuildingMode === 'area' ? '点击边界点，Enter 闭合区域。' : '单击地图放置对象。';
    if (this.spatialMode) {
      this.q<HTMLElement>('#cb-hint').textContent = this.spatialMode.kind === 'facility'
        ? (this.spatialMode.geometryMode === 'point'
          ? `单击地图放置城市设施「${this.spatialMode.subType}」（点位模式），Esc 取消。`
          : `依次点击圈定城市设施「${this.spatialMode.subType}」边界，Enter 闭合，Esc 取消。`)
        : `依次点击圈定城市开发区「${this.spatialMode.subType}」边界，Enter 闭合，Esc 取消。`;
    }
    this.viewport.classList.remove('panning');
  }
  private updateSaveState(): void {
    const element = this.q<HTMLElement>('#cb-save');
    element.textContent = this.dirty ? '未保存' : '已保存';
    element.classList.toggle('dirty', this.dirty); element.classList.toggle('saved', !this.dirty);
  }
  private updateStatus(): void {
    const center = this.renderer.screenToWorld(this.canvas.clientWidth / 2, this.canvas.clientHeight / 2);
    this.q<HTMLElement>('#cb-coords').textContent = `X ${center.x.toFixed(1)} / Z ${center.z.toFixed(1)}`;
    this.q<HTMLElement>('#cb-zoom-status').textContent = `比例 ${this.renderer.scale.toFixed(2)}`;
    const total = this.project.roads.reduce((sum, road) => sum + planarRoadSample(road).length, 0);
    this.q<HTMLElement>('#cb-counts').textContent = `${this.project.roads.length} 条道路 · ${(total / 1000).toFixed(2)} km`;
    this.q<HTMLElement>('#cb-badge').innerHTML = `<strong>${esc(this.project.name)}</strong><small>${this.project.roads.length} 条道路 · ${(this.renderer.scale * 10).toFixed(0)} px / 10 m · 网格 50 m</small>`;
  }
  private updateLayers(): void {
    for (const input of this.root.querySelectorAll<HTMLInputElement>('[data-layer]')) {
      const key = input.dataset.layer as keyof typeof this.project.layers;
      const val = this.project.layers[key];
      input.checked = key === 'routeNumbers' || key === 'tollPlazas' ? val !== false : !!val;
    }
  }
  private toast(message: string, error = false): void {
    const element = this.q<HTMLElement>('#cb-toast');
    element.textContent = message; element.classList.toggle('error', error); element.classList.add('show');
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => element.classList.remove('show'), 2800);
  }
  private markDirty(): void {
    this.project.updatedAt = new Date().toISOString();
    this.project.revision = (this.project.revision ?? 1) + 1;
    this.persistOnly();
  }

  private persistOnly(): void {
    // Edits only mark the project dirty. Save explicitly with the toolbar/Ctrl+S;
    // serializing a large city after every brief pause stalls interactive editing.
    this.changeVersion++;
    this.project.updatedAt = new Date().toISOString();
    this.dirty = true; this.updateSaveState();
  }
  private captureBefore(seedRoadIds: ReadonlySet<string>, scope: ScopedSnapshotKind, focusRegion?: ScopedFocusRegion): CityProject {
    const { before } = snapshotBeforeScoped(this.project, seedRoadIds, scope, focusRegion);
    this.compactedSnapshots ??= new WeakSet();
    this.compactedSnapshots.add(before);
    this.projectHasSharedRefs = true;
    return before;
  }

  private ensureWritableProject(): void {
    if (!this.projectHasSharedRefs) return;
    this.project = cloneProject(this.project);
    this.projectHasSharedRefs = false;
  }

  private captureFullBefore(): CityProject {
    if (this.projectHasSharedRefs) {
      const before = this.project;
      this.compactedSnapshots ??= new WeakSet();
      this.compactedSnapshots.add(before);
      this.project = cloneProject(before);
      this.projectHasSharedRefs = false;
      return before;
    }
    return cloneProject(this.project);
  }

  private detachLocalProjectRefs(seedRoadIds: ReadonlySet<string>, scope: ScopedSnapshotKind = 'topology', focusRegion?: ScopedFocusRegion): void {
    if (!this.projectHasSharedRefs) return;
    snapshotBeforeScoped(this.project, seedRoadIds, scope, focusRegion);
  }

  private digestOf(obj: object): string {
    this.snapshotDigestCache ??= new WeakMap();
    let d = this.snapshotDigestCache.get(obj);
    if (!d) {
      d = JSON.stringify(obj);
      this.snapshotDigestCache.set(obj, d);
    }
    return d;
  }

  private compactSnapshot(snapshot: CityProject, prev?: CityProject): CityProject {
    if (!prev) return snapshot;
    this.compactedSnapshots ??= new WeakSet();
    const dedupeByDigest = <T extends { id: string }>(nextArr: T[] | undefined, prevArr: T[] | undefined): T[] | undefined => {
      if (!nextArr || !prevArr?.length) return nextArr;
      if (nextArr === prevArr) return prevArr;
      const byId = new Map<string, T>();
      for (const item of prevArr) byId.set(item.id, item);
      let reused = false;
      const out = nextArr.map(item => {
        const old = byId.get(item.id);
        if (!old) return item;
        if (item === old || this.digestOf(item) === this.digestOf(old)) { reused = true; return old; }
        return item;
      });
      return reused ? out : nextArr;
    };
    const sameMarking = (a: Marking, b: Marking) =>
      a === b || (a.id === b.id && a.autoKey === b.autoKey && a.kind === b.kind && a.roadId === b.roadId && a.junctionId === b.junctionId
      && a.heading === b.heading && a.length === b.length && a.width === b.width
      && a.source === b.source && a.locked === b.locked
      && a.movement === b.movement && a.laneMovement === b.laneMovement && a.laneIndex === b.laneIndex
      && a.position.x === b.position.x && a.position.y === b.position.y && a.position.z === b.position.z);
    const sameSignal = (a: CityProject['signals'][number], b: CityProject['signals'][number]) =>
      a === b || (a.id === b.id && a.autoKey === b.autoKey && a.roadId === b.roadId && a.junctionId === b.junctionId
      && a.heading === b.heading && a.approachT === b.approachT && a.group === b.group
      && a.source === b.source && a.locked === b.locked && a.headStyle === b.headStyle && a.countdown === b.countdown
      && a.position.x === b.position.x && a.position.y === b.position.y && a.position.z === b.position.z);
    const sameSection = (a: NonNullable<CityProject['roadSections']>[number], b: NonNullable<CityProject['roadSections']>[number]) =>
      a === b || (a.id === b.id && a.roadId === b.roadId && a.start === b.start && a.end === b.end
      && a.presetId === b.presetId && a.lanes === b.lanes && a.laneWidth === b.laneWidth
      && a.structure === b.structure && a.relativeHeight === b.relativeHeight
      && a.name === b.name && a.speedLimit === b.speedLimit);
    const dedupeFlat = <T extends { id: string }>(nextArr: T[] | undefined, prevArr: T[] | undefined, eq: (a: T, b: T) => boolean): T[] | undefined => {
      if (!nextArr || !prevArr?.length) return nextArr;
      if (nextArr === prevArr) return prevArr;
      const byId = new Map<string, T>();
      for (const item of prevArr) byId.set(item.id, item);
      let reused = false;
      const out = nextArr.map(item => {
        const old = byId.get(item.id);
        if (old && eq(item, old)) { reused = true; return old; }
        return item;
      });
      return reused ? out : nextArr;
    };

    if (snapshot.junctions !== prev.junctions) {
      const prevJuncMap = new Map(prev.junctions.map(j => [j.id, j]));
      snapshot.junctions = snapshot.junctions.map(j => {
        const old = prevJuncMap.get(j.id);
        if (!old) return j;
        if (j === old) return old;
        if (
          old.geometryKey === j.geometryKey && old.radius === j.radius && old.signalized === j.signalized
          && old.layout === j.layout && old.presetId === j.presetId && old.lanePlanSource === j.lanePlanSource
          && old.source === j.source && old.locked === j.locked && old.note === j.note
          && old.approaches.length === j.approaches.length && old.laneConnections.length === j.laneConnections.length
          && old.polygon.length === j.polygon.length
          && old.point.x === j.point.x && old.point.z === j.point.z
          && this.digestOf(j) === this.digestOf(old)
        ) {
          return old;
        }
        return j;
      });
    }
    snapshot.markings = dedupeFlat(snapshot.markings, prev.markings, sameMarking) ?? snapshot.markings;
    snapshot.signals = dedupeFlat(snapshot.signals, prev.signals, sameSignal) ?? snapshot.signals;
    snapshot.roadSections = dedupeFlat(snapshot.roadSections, prev.roadSections, sameSection);
    snapshot.roads = dedupeByDigest(snapshot.roads, prev.roads) ?? snapshot.roads;
    snapshot.cityObjects = dedupeByDigest(snapshot.cityObjects, prev.cityObjects) ?? snapshot.cityObjects;
    if (snapshot.engineeringWorkspace && prev.engineeringWorkspace && snapshot.engineeringWorkspace !== prev.engineeringWorkspace && this.digestOf(snapshot.engineeringWorkspace) === this.digestOf(prev.engineeringWorkspace)) {
      snapshot.engineeringWorkspace = prev.engineeringWorkspace;
    }
    this.compactedSnapshots.add(snapshot);
    return snapshot;
  }

  private historyEntryLimit(sample: CityProject): number {
    const itemLoad = sample.roads.length * 4 + sample.junctions.length * 16 + sample.markings.length * 2 + sample.signals.length * 2 + (sample.cityBlocks?.length ?? 0) * 6 + (sample.roadSections?.length ?? 0) * 2;
    if (itemLoad > 12000) return 15;
    if (itemLoad > 4000) return 24;
    return 35;
  }

  private record(before: CityProject, alreadyRevised = false): void {
    this.promptCrossingDecision(before);
    // Scoped snapshots already share untouched collections. Re-serializing the
    // entire city here provides no benefit for these interactive edits.
    const compacted = this.compactedSnapshots?.has(before) ? before : this.compactSnapshot(before, this.history.at(-1));
    this.history.push(compacted);
    const limit = this.historyEntryLimit(compacted);
    while (this.history.length > limit) this.history.shift();
    this.future = [];
    if (alreadyRevised) this.persistOnly(); else this.markDirty();
  }
  private undo(): void {
    if (!this.history.length) { this.toast('没有可撤销操作'); return; }
    const revision = this.project.revision;
    // History contains isolated, already-normalized editor states. Transfer ownership;
    // importing/migrating the entire city again here also destroys geometry caches.
    const prev = this.history.pop()!;
    const prevWasCompacted = Boolean(this.compactedSnapshots?.has(prev));
    const futureEntry = this.project;
    if (this.projectHasSharedRefs) { this.compactedSnapshots ??= new WeakSet(); this.compactedSnapshots.add(futureEntry); }
    this.future.push(futureEntry);
    const limit = this.historyEntryLimit(futureEntry);
    while (this.future.length > limit) this.future.shift();
    this.project = this.project.blockPlanning || this.project.blockPlanningArchive ? { ...prev, blockPlanningArchive: this.project.blockPlanningArchive, blockPlanning: this.project.blockPlanning, blockDetectionCache: this.project.blockDetectionCache, cityBlocks: this.project.cityBlocks } : prev;
    this.projectHasSharedRefs = prevWasCompacted;
    this.project.revision = revision;
    this.resetInteraction(); this.markDirty();
    this.updateAll(); this.toast('已撤销');
  }
  private redo(): void {
    if (!this.future.length) { this.toast('没有可重做操作'); return; }
    const revision = this.project.revision;
    const next = this.future.pop()!;
    const nextWasCompacted = Boolean(this.compactedSnapshots?.has(next));
    const historyEntry = this.project;
    if (this.projectHasSharedRefs) { this.compactedSnapshots ??= new WeakSet(); this.compactedSnapshots.add(historyEntry); }
    this.history.push(historyEntry);
    const limit = this.historyEntryLimit(historyEntry);
    while (this.history.length > limit) this.history.shift();
    this.project = this.project.blockPlanning || this.project.blockPlanningArchive ? { ...next, blockPlanningArchive: this.project.blockPlanningArchive, blockPlanning: this.project.blockPlanning, blockDetectionCache: this.project.blockDetectionCache, cityBlocks: this.project.cityBlocks } : next;
    this.projectHasSharedRefs = nextWasCompacted;
    this.project.revision = revision;
    this.resetInteraction(); this.markDirty();
    this.updateAll(); this.toast('已重做');
  }
  private async save(silent = false): Promise<boolean> {
    this.saveInFlight ??= this.flushSave().finally(() => { this.saveInFlight = undefined; });
    const saved = await this.saveInFlight;
    if (saved && !silent) this.toast('项目已保存到本浏览器');
    return saved;
  }

  private async flushSave(): Promise<boolean> {
    try {
      do {
        const project = this.project, version = this.changeVersion;
        await this.store.save(cloneProject(project));
        if (this.project === project && this.changeVersion === version) this.dirty = false;
      } while (this.dirty);
      this.updateSaveState(); return true;
    } catch (error) {
      this.dirty = true; this.updateSaveState();
      this.toast(`保存失败：${error instanceof Error ? error.message : String(error)}`, true); return false;
    }
  }

  private uid(prefix: string): string { return `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`; }
  private selectedRoad(): RoadPath | undefined { return this.selectedRoadId ? this.project.roads.find(road => road.id === this.selectedRoadId) : undefined; }
  private roadName(id: string): string { const road=this.project.roads.find(r=>r.id===id);return road?roadNameAt(this.project,road):id; }
  private crossingById(id?: string): RoadCrossing | undefined { return id ? this.project.crossings.find(c => c.id === id) : undefined; }
  private hitRoadAt(world: Point) { return hitRoad(this.project, world, 9 / Math.max(0.1, this.renderer.scale)); }
  private snapAt(world: Point, excludeRoadId?: string): SnapTarget | undefined { return nearestSnap(this.project, world, 14 / Math.max(0.2, this.renderer.scale), excludeRoadId, this.renderer.scale); }

  private updateDrawingCursor(world: Point, shiftKey = false, altKey = false): Point {
    const closeTarget=this.extend?this.extend.base[this.extend.end==='end'?0:this.extend.base.length-1]:this.draft.controls[0];
    const canClose=this.extend?this.draft.controls.length>=2:this.draft.controls.length>=3;
    if(!altKey&&canClose&&closeTarget&&Math.hypot(world.x-closeTarget.x,world.z-closeTarget.z)*this.renderer.scale<=14){
      const point={x:closeTarget.x,y:closeTarget.y,z:closeTarget.z};this.draft.rawCursor={...world};this.draft.cursor=point;this.draft.closing=true;this.draft.guide=undefined;this.snap=undefined;return point;
    }
    this.draft.closing=false;
    const result = resolveRoadDrawingSnap(this.project, this.draft.controls.at(-1), world, {
      scale: this.renderer.scale, angleStep: this.drawingAngleStep, lockAngle: shiftKey, free: altKey, excludeRoadId: this.extend?.roadId,
    });
    this.draft.rawCursor = { ...world }; this.draft.cursor = result.point;
    this.draft.guide = result.guide; this.snap = result.snap;
    return result.point;
  }

  private updateDrawingModifiers(event: KeyboardEvent): void {
    if (!this.draft.rawCursor || (this.tool !== 'draw' && !this.extend)) return;
    this.updateDrawingCursor(this.draft.rawCursor, event.shiftKey, event.altKey);
    this.draft.cursorMode = event.shiftKey ? 'corner' : this.pointer?.moved ? 'smooth' : this.drawMode;
    this.updateRender();
  }

  private crossingAt(world: Point): RoadCrossing | undefined {
    let best: { crossing: RoadCrossing; distance: number } | undefined;
    const target = this.renderer.worldToScreen(world.x, world.z);
    for (const crossing of this.project.crossings) {
      const screen = this.renderer.worldToScreen(crossing.point.x, crossing.point.z);
      const distance = Math.hypot(screen.x - target.x, screen.y - target.y);
      if (distance <= 12 && (!best || distance < best.distance)) best = { crossing, distance };
    }
    return best?.crossing;
  }

  private junctionById(id?: string): Junction | undefined {
    return id ? this.project.junctions.find(junction => junction.id === id) : undefined;
  }

  private junctionAt(world: Point): Junction | undefined {
    const target = this.renderer.worldToScreen(world.x, world.z);
    let best: { junction: Junction; distance: number } | undefined;
    for (const junction of this.project.junctions) {
      const center = this.renderer.worldToScreen(junction.point.x, junction.point.z);
      const distance = Math.hypot(center.x - target.x, center.y - target.y);
      if (distance > (junction.radius + 16) * this.renderer.scale + 24) continue;
      let inside = false;
      for (let i = 0, j = junction.polygon.length - 1; i < junction.polygon.length; j = i++) {
        const a = this.renderer.worldToScreen(junction.polygon[i]!.x, junction.polygon[i]!.z);
        const b = this.renderer.worldToScreen(junction.polygon[j]!.x, junction.polygon[j]!.z);
        if ((a.y > target.y) !== (b.y > target.y) && target.x < (b.x - a.x) * (target.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
      }
      if (inside && (!best || distance < best.distance)) best = { junction, distance };
    }
    return best?.junction;
  }

  private facilityAt(world: Point): { kind: 'signal' | 'light' | 'marking'; id: string } | undefined {
    const target = this.renderer.worldToScreen(world.x, world.z);
    let best: { kind: 'signal' | 'light' | 'marking'; id: string; distance: number } | undefined;
    const consider = (kind: 'signal' | 'light' | 'marking', id: string, position: Point, radius = 11) => {
      const screen = this.renderer.worldToScreen(position.x, position.z);
      const distance = Math.hypot(screen.x - target.x, screen.y - target.y);
      if (distance <= radius && (!best || distance < best.distance)) best = { kind, id, distance };
    };
    const signalJunctionId = this.selectedJunctionId ?? (this.selectedSignalId ? this.project.signals.find(signal => signal.id === this.selectedSignalId)?.junctionId : undefined);
    if (this.project.layers.facilities && signalJunctionId) {
      for (const signal of this.project.signals) if (signal.junctionId === signalJunctionId) consider('signal', signal.id, signal.position);
    }
    for (const marking of this.project.markings) {
      if (marking.kind === 'arrow') consider('marking', marking.id, marking.position, 9);
      else {
        const screen = this.renderer.worldToScreen(marking.position.x, marking.position.z);
        const half = Math.max(10, marking.length * this.renderer.scale / 2);
        const alongX = Math.cos(marking.heading - Math.PI / 2), alongY = Math.sin(marking.heading - Math.PI / 2);
        const dx = target.x - screen.x, dy = target.y - screen.y;
        const projection = Math.max(-half, Math.min(half, dx * alongX + dy * alongY));
        const distance = Math.hypot(dx - alongX * projection, dy - alongY * projection);
        if (distance <= 9 && (!best || distance < best.distance)) best = { kind: 'marking', id: marking.id, distance };
      }
    }
    return best ? { kind: best.kind, id: best.id } : undefined;
  }

  private markManual(kind: 'marking' | 'signal' | 'light', id: string): void {
    if (kind === 'marking') { const item = this.project.markings.find(value => value.id === id); if (item) item.source = 'manual'; }
    if (kind === 'signal') { const item = this.project.signals.find(value => value.id === id); if (item) item.source = 'manual'; }
    if (kind === 'light') { const item = this.project.streetlights.find(value => value.id === id); if (item) item.source = 'manual'; }
  }
  private endpointAt(world: Point): { road: RoadPath; end: 'start' | 'end' } | undefined {
    const target = this.renderer.worldToScreen(world.x, world.z);
    let best: { road: RoadPath; end: 'start' | 'end'; distance: number } | undefined;
    for (const road of this.project.roads) for (const end of ['start', 'end'] as const) {
      const control = end === 'start' ? road.controls[0] : road.controls[road.controls.length - 1];
      if (!control) continue;
      const screen = this.renderer.worldToScreen(control.x, control.z);
      const distance = Math.hypot(screen.x - target.x, screen.y - target.y);
      if (distance <= 14 && (!best || distance < best.distance)) best = { road, end, distance };
    }
    return best;
  }
  private controlIndices(road: RoadPath): number[] {
    if (road.controls.length <= 16) return road.controls.map((_, index) => index);
    const keep = new Set<number>([0, road.controls.length - 1]);
    if (this.selectedNode !== undefined) keep.add(this.selectedNode);
    let last = this.renderer.worldToScreen(road.controls[0]!.x, road.controls[0]!.z);
    for (let index = 1; index < road.controls.length - 1; index++) {
      const control = road.controls[index]!;
      const screen = this.renderer.worldToScreen(control.x, control.z);
      if ((control.mode === 'smooth' ? 12 : 24) <= Math.hypot(screen.x - last.x, screen.y - last.y) && keep.size < 32) { keep.add(index); last = screen; }
    }
    keep.add(road.controls.length - 1);
    return [...keep].sort((a, b) => a - b);
  }
  private controlAt(world: Point, road: RoadPath): number | undefined {
    const target = this.renderer.worldToScreen(world.x, world.z);
    let best: { index: number; distance: number } | undefined;
    for (const index of this.controlIndices(road)) {
      const control = road.controls[index]!;
      const screen = this.renderer.worldToScreen(control.x, control.z);
      const distance = Math.hypot(screen.x - target.x, screen.y - target.y);
      if (distance <= 11 && (!best || distance < best.distance)) best = { index, distance };
    }
    return best?.index;
  }

  private structureHandleAt(world: Point):
    | { kind: 'unit-handle'; unitId: string; handleKind: RoadStructureHandleKind; distance: number }
    | { kind: 'anchor'; anchorId: string; distance: number }
    | undefined {
    const adjust = this.structureAdjust;
    if (!adjust || this.selectedRoadId !== adjust.roadId) return undefined;
    const road = this.project.roads.find(r => r.id === adjust.roadId);
    if (!road) return undefined;
    const target = this.renderer.worldToScreen(world.x, world.z);
    const hitRadiusPx = 18;
    let best:
      | { kind: 'unit-handle'; unitId: string; handleKind: RoadStructureHandleKind; distance: number; priority: number }
      | { kind: 'anchor'; anchorId: string; distance: number; priority: number }
      | undefined;

    for (const u of (this.project.roadStructures ?? []).filter(s => s.roadId === road.id && !isFullSpanBaseUnit(s))) {
      const priority = adjust.unitId === u.id ? 2 : 1;
      for (const m of structureRampMarkers(this.project, road, u)) {
        const sc = this.renderer.worldToScreen(m.point.x, m.point.z);
        const dist = Math.hypot(sc.x - target.x, sc.y - target.y);
        if (dist <= hitRadiusPx && (!best || priority > best.priority || (priority === best.priority && dist < best.distance))) {
          best = { kind: 'unit-handle', unitId: u.id, handleKind: m.kind, distance: dist, priority };
        }
      }
    }
    for (const anchor of road.elevationModel?.anchors ?? []) {
      const p = pointOnRoadAt(road, anchor.t);
      const sc = this.renderer.worldToScreen(p.x, p.z);
      const dist = Math.hypot(sc.x - target.x, sc.y - target.y);
      if (dist <= hitRadiusPx && (!best || dist < best.distance)) {
        best = { kind: 'anchor', anchorId: anchor.id, distance: dist, priority: 1 };
      }
    }
    return best;
  }

  private gradeTransitionAt(world: Point): { road: RoadPath; gt: import('./types').RoadGradeTransition } | undefined {
    const target = this.renderer.worldToScreen(world.x, world.z);
    let best: { road: RoadPath; gt: import('./types').RoadGradeTransition; distance: number } | undefined;
    for (const road of this.project.roads) {
      for (const gt of road.gradeTransitions ?? []) {
        const p = pointOnRoadAt(road, gt.t);
        const s = this.renderer.worldToScreen(p.x, p.z);
        const d = Math.hypot(s.x - target.x, s.y - target.y);
        if (d <= 14 && (!best || d < best.distance)) best = { road, gt, distance: d };
      }
    }
    return best ? { road: best.road, gt: best.gt } : undefined;
  }

  private snapOnRoadForTransition(road: RoadPath, world: Point): { t: number; nodeIndex?: number } {
    const target = this.renderer.worldToScreen(world.x, world.z);
    let bestNode: { index: number; t: number; distance: number } | undefined;
    for (let i = 1; i < road.controls.length - 1; i++) {
      const c = road.controls[i]!;
      const s = this.renderer.worldToScreen(c.x, c.z);
      const d = Math.hypot(s.x - target.x, s.y - target.y);
      if (d <= 12) {
        const t = nearestT(road, c).t;
        if (t > 0.005 && t < 0.995 && (!bestNode || d < bestNode.distance)) bestNode = { index: i, t, distance: d };
      }
    }
    if (bestNode) return { t: bestNode.t, nodeIndex: bestNode.index };
    const t = Math.max(0.005, Math.min(0.995, nearestT(road, world).t));
    return { t };
  }

  private setTool(tool: ToolId): void {
    this.engineeringSplitWorkId=undefined;this.elevationAnchorPick=false;
    this.gradeTransitionPickRoadId = undefined; this.gradeTransitionHover = undefined; this.gradeTransitionPreview = undefined;
    this.structureAdjust = undefined;
    this.planning?.deactivateCanvas();
    this.interchange?.close();
    this.cancelPointer();
    this.draft = emptyDraft(); this.extend = undefined;
    this.objectMode = undefined; this.objectDraft = undefined; this.objectGuide = undefined;
    this.tool = tool; this.selectedCrossingId = undefined;
    this.selectedJunctionId = undefined; this.selectedMarkingId = undefined; this.selectedSignalId = undefined; this.selectedLightId = undefined;
    this.selectedObjectId = undefined; this.selectedObjectIds.clear(); this.selectedRoadIds.clear(); this.selectedNodeKeys = [];
    if (tool === 'draw') { this.selectedRoadId = undefined; this.selectedNode = undefined; }
    if (tool !== 'name') this.naming = undefined;
    if (tool === 'name' && this.selectedRoad()) this.beginNaming(this.selectedRoad()!.id);
    this.updateToolState(); this.renderInspector(); this.updateRender();
  }

  private startRoadDrawing(presetId: RoadPresetId): void {
    if (!ROAD_PRESETS[presetId]) return;
    if(presetId==='ramp'){this.interchange?.open(true);return;}
    this.planning?.reset();
    const wasExpressway = this.presetId === 'expressway' || this.presetId === 'highway';
    this.presetId = presetId;
    const expressway = presetId === 'expressway' || presetId === 'highway';
    if (expressway !== wasExpressway) {
      this.drawingStructure = expressway ? 'elevated' : 'ground'; this.drawingHeight = expressway ? 8 : 0;
    }
    if (presetId === 'highway') this.drawingDivided = true;
    // Switching the drawing preset keeps any points already placed.
    if (this.tool !== 'draw' || this.objectMode) this.setTool('draw');
    this.q<HTMLSelectElement>('#cb-preset').value = presetId;
    this.updateToolState(); this.renderInspector(); this.updateRender();
  }

  private changeRoadGrade(presetId: RoadPresetId): void {
    const road = this.selectedRoad(); if (!road || !ROAD_PRESETS[presetId] || road.presetId === presetId) return;
    const oldPreset = road.presetId;
    const before = this.captureBefore(new Set([road.id]), 'section');
    const hadSegments = Boolean(road.gradeTransitions?.length || road.sectionSpecs?.length);
    try {
      const changed = replaceRoadPresetInPlace(this.project, [road.id], presetId, 0, 1, undefined, true);
      const synced = syncAssociatedRoads(this.project, changed);
      this.syncAfterRoadMutation(synced, oldPreset === 'highway' || presetId === 'highway' ? 'topology-junctions' : 'section-geometry', true);
      this.project.revision++;
      this.record(before, true); this.updateAll();
      this.toast(hadSegments
        ? '道路基础等级已更新，已有等级转换点及分段设置（名称、限速、车道与断面）已保留。'
        : '道路等级已修改，相关路口已更新。');
    } catch (error) { Object.assign(this.project, before); this.toast(String(error), true); this.renderInspector(); }
  }

  private openUnifyRoadModal(roadId: string): void {
    const road = this.project.roads.find(r => r.id === roadId); if (!road) return;
    const transitions = road.gradeTransitions?.length ?? 0;
    const sections = road.sectionSpecs?.length ?? 0;
    const affectedList = (road.sectionSpecs ?? []).map((spec, idx) => {
      const label = ROAD_PRESETS[spec.presetId]?.label ?? spec.presetId;
      return `<li>区段 ${idx + 1}（${Math.round(spec.start * 100)}%–${Math.round(spec.end * 100)}%）：${esc(label)}${spec.name ? ` · 名称覆盖“${esc(spec.name)}”` : ''}${spec.speedLimit != null ? ` · 限速 ${spec.speedLimit}km/h` : ''}</li>`;
    }).join('');
    this.showModal('统一整条道路', `
      <p>确定要将<strong>${esc(roadDisplayName(this.project, road.id))}</strong>恢复为整条道路统一配置吗？此操作为显式清理，支持撤销（Ctrl+Z）。</p>
      <div class="cb-validation warn">
        <strong>影响范围</strong>
        <p>• 将清除 ${transitions} 个道路等级转换点</p>
        <p>• 将清除 ${sections} 个分段断面/高程/名称/限速覆盖</p>
        ${affectedList ? `<ul style="margin:6px 0 0 18px">${affectedList}</ul>` : ''}
      </div>
      <div class="cb-form" style="margin-top:8px">
        <label>统一为道路等级</label>
        <select id="cb-unify-preset">${PRESET_ORDER.map(id => `<option value="${id}" ${id === road.presetId ? 'selected' : ''}>${ROAD_PRESETS[id].label}</option>`).join('')}</select>
      </div>
      <label class="cb-check"><input id="cb-unify-reset-cross" type="checkbox">同时重置车道数与中央隔离宽为该等级预设（默认保留当前整体数值）</label>
      <div class="cb-actions-row">
        <button type="button" class="danger" data-action="confirm-unify-road" data-id="${esc(road.id)}">确认统一整条道路</button>
      </div>
    `);
  }

  private confirmUnifyWholeRoad(roadId: string): void {
    const road = this.project.roads.find(r => r.id === roadId); if (!road || road.locked) return;
    const presetSelect = this.root.querySelector<HTMLSelectElement>('#cb-unify-preset');
    const resetCheck = this.root.querySelector<HTMLInputElement>('#cb-unify-reset-cross');
    const targetPreset = (presetSelect?.value || road.presetId) as RoadPresetId;
    const resetCross = Boolean(resetCheck?.checked);
    const before = cloneProject(this.project);
    try {
      unifyWholeRoad(this.project, road.id, targetPreset, resetCross);
      this.selectedTransitionId = undefined;
      this.selectedSectionSpecId = undefined;
      this.closeModal();
      this.record(before, true);
      this.updateAll();
      this.toast(`已将“${roadDisplayName(this.project, road.id)}”统一为 ${ROAD_PRESETS[targetPreset].label}，可一次撤销恢复全部分段。`);
    } catch (error) { this.toast(String(error), true); }
  }

  private startObjectTool(type: CityObjectType, buildingMode: 'point' | 'area' = 'point'): void {
    this.cancelPointer(); this.draft = emptyDraft(); this.extend = undefined; this.naming = undefined;
    this.selectedRoadIds.clear(); this.selectedNodeKeys = []; this.selectedNode = undefined;
    this.tool = 'select'; this.objectMode = type; this.objectBuildingMode = buildingMode; this.objectDraft = undefined;
    this.objectGuide = undefined;
    this.objectParentId = undefined;
    this.objectExtendId = undefined;
    this.selectedObjectId = undefined; this.selectedObjectIds.clear();
    this.selectedRoadId = undefined; this.selectedJunctionId = undefined; this.selectedCrossingId = undefined;
    this.selectedMarkingId = undefined; this.selectedSignalId = undefined; this.selectedLightId = undefined;
    this.objectPanelOpen = false;
    this.q<HTMLElement>('#cb-object-panel').hidden = true;
    const pointMode = (type === 'building' && buildingMode === 'point') || type === 'landmark';
    this.toast(pointMode ? '单击地图放置对象。' : type === 'river' ? '连续点击绘制河流中心线，Enter 完成。'
      : type === 'railway' ? '连续点击铺设铁路中心线，Enter 完成；Shift 锁角，Alt 自由。' : '点击边界点，Enter 闭合区域。');
    this.updateToolState(); this.renderInspector(); this.updateRender();
  }

  private placePointObject(type: CityObjectType, world: Point): void {
    if (!(['building', 'landmark'] as string[]).includes(type)) return;
    const before = cloneProject(this.project);
    const object = createCityObject(type, [world]);
    object.buildingMode = 'point';
    if (type === 'landmark') object.scaleHint = 'large';
    this.project.cityObjects.push(object);
    this.selectedObjectId = object.id; this.selectedObjectIds = new Set([object.id]); this.objectMode = undefined;
    this.record(before); this.updateAll();
    this.toast('对象已放置，可填写设计意图。');
  }

  private objectDraftSnap(world: Point, shiftKey: boolean, altKey: boolean): { point: Point; snap?: SnapTarget; guide?: DrawingAngleGuide } {
    if (this.objectMode !== 'railway') return { point: world };
    return resolveRoadDrawingSnap(this.project, this.objectDraft?.points.at(-1), world, {
      scale: this.renderer.scale, angleStep: this.drawingAngleStep, lockAngle: shiftKey, free: altKey,
    });
  }

  private addObjectDraftPoint(world: Point, shiftKey = false, altKey = false): void {
    if (!this.objectMode) return;
    const pointMode = (this.objectMode === 'building' && this.objectBuildingMode === 'point') || this.objectMode === 'landmark';
    if (pointMode) { this.placePointObject(this.objectMode, world); return; }
    const target = this.objectDraftSnap(world, shiftKey, altKey).point;
    if (!this.objectDraft) this.objectDraft = { type: this.objectMode, points: [], buildingMode: this.objectMode === 'building' ? 'area' : undefined };
    const last = this.objectDraft.points[this.objectDraft.points.length - 1];
    if (last && Math.hypot(last.x - target.x, last.z - target.z) < 0.3) return;
    this.objectDraft.points.push({ x: target.x, y: 0, z: target.z });
    this.objectDraft.cursor = { ...target };
    this.snap = undefined; this.objectGuide = undefined;
    this.updateRender(); this.renderInspector();
  }

  private finishObjectDraft(): void {
    const draft = this.objectDraft;
    if (!draft) return;
    const linear = this.isLinearObject(draft.type);
    const minimum = linear ? 2 : 3;
    if (draft.points.length < minimum) {
      this.toast(draft.type === 'river' ? '河流至少需要两个中心点。' : draft.type === 'railway' ? '铁路至少需要两个中心点。' : '区域至少需要三个边界点。', true);
      return;
    }
    if (this.objectExtendId) {
      const target = this.project.cityObjects.find(item => item.id === this.objectExtendId);
      if (!target) return;
      const before = cloneProject(this.project);
      const startPoint = target.geometry.points[0]!, endPoint = target.geometry.points[target.geometry.points.length - 1]!;
      const first = draft.points[0]!;
      const prepend = Math.hypot(first.x - startPoint.x, first.z - startPoint.z) < Math.hypot(first.x - endPoint.x, first.z - endPoint.z);
      const added = draft.points.map(point => ({ ...point }));
      target.geometry.points = prepend ? [...added.slice().reverse(), ...target.geometry.points] : [...target.geometry.points, ...added];
      target.region = objectBounds(target); target.updatedAt = new Date().toISOString();
      if (target.type === 'river' || target.type === 'railway') rebuildWaterCrossings(this.project, new Set([target.id]));
      this.objectDraft = undefined; this.objectMode = undefined; this.objectExtendId = undefined; this.objectGuide = undefined; this.snap = undefined;
      this.selectedObjectId = target.id; this.selectedObjectIds = new Set([target.id]);
      this.record(before); this.updateAll(); this.toast(`${cityObjectTypeLabel(target.type)}已延伸。`); return;
    }
    const before = cloneProject(this.project);
    const object = createCityObject(draft.type, draft.points);
    if (draft.type === 'river') object.width = 18;
    if (draft.type === 'railway') { object.width = 10.5; object.smooth = true; object.trackCount=2;object.trackSpacing=4.5; }
    if (this.objectParentId) object.parentId = this.objectParentId;
    if (draft.type === 'building') object.buildingMode = 'area';
    if (draft.parentId) object.parentId = draft.parentId;
    if (!linear) { object.geometry.kind = 'polygon'; object.geometry.points.push({ ...draft.points[0]! }); }
    object.region = objectBounds(object);
    this.project.cityObjects.push(object);
    if (draft.type === 'river' || draft.type === 'lake' || draft.type === 'railway') rebuildWaterCrossings(this.project, new Set([object.id]));
    this.objectDraft = undefined; this.objectMode = undefined; this.objectParentId = undefined; this.objectGuide = undefined; this.snap = undefined;
    this.selectedObjectId = object.id; this.selectedObjectIds = new Set([object.id]);
    this.record(before); this.updateAll();
    this.toast('对象已创建，可填写名称、备注和设计约束。');
  }

  private cancelObjectTool(): void {
    this.objectDraft = undefined; this.objectMode = undefined; this.objectParentId = undefined; this.objectExtendId = undefined;
    this.spatialMode = undefined; this.spatialDraft = undefined;
    this.objectGuide = undefined; this.snap = undefined;
    this.q<HTMLElement>('#cb-object-panel').hidden = true;
    this.updateToolState(); this.renderInspector(); this.updateRender();
  }

  private clearSpatialSelections(): void {
    this.selectedFacilityId = undefined;
    (this.selectedFacilityIds ??= new Set()).clear();
    this.selectedDevelopmentAreaId = undefined;
    (this.selectedBlockIds ??= new Set()).clear();
    this.selectedTollPlazaId = undefined;
    this.selectedRoundaboutId = undefined;
  }

  private beginFacilityCreation(category: string, facilityType: string, geometryMode: 'point' | 'area', defaultName?: string): void {
    this.cancelPointer(); this.draft = emptyDraft(); this.extend = undefined; this.naming = undefined;
    this.objectMode = undefined; this.objectDraft = undefined;
    this.selectedRoadIds.clear(); this.selectedRoadId = undefined;
    this.selectedObjectId = undefined; this.selectedObjectIds.clear();
    this.clearSpatialSelections();
    this.tool = 'select';
    this.objectPanelOpen = false;
    this.q<HTMLElement>('#cb-object-panel').hidden = true;
    this.spatialMode = { kind: 'facility', category, subType: facilityType, geometryMode };
    if (geometryMode === 'area') {
      const spec = facilityCategorySpec(category);
      this.spatialDraft = { kind: 'facility', points: [], label: defaultName || facilityType, color: spec.color };
    } else {
      this.spatialDraft = undefined;
    }
    this.updateToolState(); this.renderInspector(); this.updateRender();
  }

  private beginDevAreaCreation(
    landUseCategory: string,
    landUseType: string,
    opts?: { density?: DevelopmentDensity; buildingForm?: BuildingFormIntent; buildingStyle?: BuildingStyleIntent; internalRoadPolicy?: InternalRoadPolicy; namingTheme?: RoadNamingTheme },
  ): void {
    this.cancelPointer(); this.draft = emptyDraft(); this.extend = undefined; this.naming = undefined;
    this.objectMode = undefined; this.objectDraft = undefined;
    this.selectedRoadIds.clear(); this.selectedRoadId = undefined;
    this.selectedObjectId = undefined; this.selectedObjectIds.clear();
    this.clearSpatialSelections();
    this.tool = 'select';
    this.objectPanelOpen = false;
    this.q<HTMLElement>('#cb-object-panel').hidden = true;
    const spec = landUseCategorySpec(landUseCategory);
    this.spatialMode = {
      kind: 'developmentArea',
      category: landUseCategory,
      subType: landUseType,
      geometryMode: 'area',
      ...opts,
    };
    this.spatialDraft = { kind: 'developmentArea', points: [], label: landUseType, color: spec.color };
    this.updateToolState(); this.renderInspector(); this.updateRender();
  }

  private addSpatialDraftPoint(world: Point): void {
    if (!this.spatialMode) return;
    if (this.spatialMode.kind === 'facility' && this.spatialMode.geometryMode === 'point') {
      const before = cloneProject(this.project);
      this.project.cityFacilities ??= [];
      const facility = createCityFacility({
        category: this.spatialMode.category,
        facilityType: this.spatialMode.subType,
        geometryMode: 'point',
        points: [world],
      });
      this.project.cityFacilities.push(facility);
      this.spatialMode = undefined;
      this.spatialDraft = undefined;
      this.selectedFacilityId = facility.id;
      this.selectedFacilityIds = new Set([facility.id]);
      this.record(before);
      this.updateAll();
      this.toast(`已放置「${facility.name}」点位，可在右侧完善名称、备注或一键切换为区域表达。`);
      return;
    }
    if (!this.spatialDraft) {
      const color = this.spatialMode.kind === 'facility'
        ? facilityCategorySpec(this.spatialMode.category).color
        : landUseCategorySpec(this.spatialMode.category).color;
      this.spatialDraft = { kind: this.spatialMode.kind, points: [], label: this.spatialMode.subType, color };
    }
    const last = this.spatialDraft.points.at(-1);
    if (last && Math.hypot(last.x - world.x, last.z - world.z) < 0.3) return;
    this.spatialDraft.points.push({ x: world.x, y: 0, z: world.z });
    this.spatialDraft.cursor = { ...world };
    this.updateRender(); this.renderInspector();
  }

  private finishSpatialDraft(): void {
    const mode = this.spatialMode;
    const draft = this.spatialDraft;
    if (!mode || !draft) return;
    if (draft.points.length < 3) {
      this.toast('区域边界至少需要三个顶点。', true);
      return;
    }
    const before = cloneProject(this.project);
    if (mode.kind === 'facility') {
      this.project.cityFacilities ??= [];
      const facility = createCityFacility({
        category: mode.category,
        facilityType: mode.subType,
        geometryMode: 'area',
        points: draft.points,
      });
      this.project.cityFacilities.push(facility);
      this.selectedFacilityId = facility.id;
      this.selectedFacilityIds = new Set([facility.id]);
      this.spatialMode = undefined;
      this.spatialDraft = undefined;
      this.record(before);
      this.updateAll();
      this.toast(`已划定「${facility.name}」设施用地范围，内部建筑与配套由 Agent 统筹。`);
    } else {
      this.project.developmentAreas ??= [];
      const area = createDevelopmentArea({
        landUseCategory: mode.category,
        landUseType: mode.subType,
        boundary: draft.points,
        density: mode.density,
        buildingForm: mode.buildingForm,
        buildingStyle: mode.buildingStyle,
        internalRoadPolicy: mode.internalRoadPolicy,
        namingTheme: mode.namingTheme,
      });
      this.project.developmentAreas.push(area);
      this.selectedDevelopmentAreaId = area.id;
      this.spatialMode = undefined;
      this.spatialDraft = undefined;
      this.record(before);
      this.updateAll();
      this.toast(`已创建城市开发区「${area.name}」，可设置密度、风貌、内部道路策略和命名主题。`);
    }
  }
  private beginNaming(roadId: string, t = .5): void {
    const road = this.project.roads.find(item => item.id === roadId); if (!road) return;
    ensureRoadNames(this.project);
    const path = this.project.namingPaths?.find(p => p.steps.some(s => s.roadId === roadId && t >= Math.min(s.start, s.end) && t <= Math.max(s.start, s.end)));
    const anchors = path?.anchors.length ? structuredClone(path.anchors) : [{ roadId, t: 0 }, { roadId, t: 1 }];
    this.naming = { roadId, start: 0, end: 1, name: roadNameAt(this.project, road, t), anchors, steps: path?.steps ?? [{ roadId, start: 0, end: 1 }], pathId: path?.id, nameId: path?.nameId };
    this.selectedRoadId = roadId; this.selectedNode = undefined; this.tool = 'name';
    this.updateToolState(); this.renderInspector(); this.updateRender();
  }

  private onPointerDown(event: PointerEvent): void {
    if(this.engineeringSplitWorkId&&event.button===0){const work=this.project.engineering.find(w=>w.id===this.engineeringSplitWorkId),road=this.project.roads.find(r=>r.id===work?.roadId);if(work&&road){const p=this.canvasPoint(event),near=nearestT(road,this.renderer.screenToWorld(p.x,p.y));if(near.distance>roadWidth(road)/2+12/this.renderer.scale){this.toast('请点击本段桥隧的道路。',true);return;}const before=cloneProject(this.project);try{splitEngineeringRange(this.project,work.id,near.t);this.engineeringSplitWorkId=undefined;this.record(before,true);this.updateAll();this.toast('已拆分桥隧区段，可分别调整或删除。');}catch(error){this.toast(String(error),true);}}else this.engineeringSplitWorkId=undefined;event.preventDefault();return;}

    if(this.elevationAnchorPick&&event.button===0){const existing=this.selectedRoad();if(existing&&!existing.locked){const p=this.canvasPoint(event),world=this.renderer.screenToWorld(p.x,p.y),near=nearestT(existing,world);if(near.distance>roadWidth(existing)/2+12/this.renderer.scale){this.toast('请点击所选道路上的位置。',true);return;}const before=this.captureBefore(new Set([existing.id]),'elevation');const road=this.selectedRoad()!;const initH=this.structureAdjust?.roadId===road.id?0:(road.elevationModel?.referenceHeight??0);insertElevationInterventionAnchor(this.project,road.id,near.t,initH);this.elevationAnchorPick=false;this.syncAfterRoadMutation(new Set([road.id]),'elevation-or-structure');this.record(before,true);this.updateAll();this.toast(`已在 ${(near.t*100).toFixed(1)}% 处添加高程介入点（默认 ${initH.toFixed(1)}m），可在结构调整模式拖动或改数值。`);}event.preventDefault();return;}

    if (this.gradeTransitionPickRoadId && event.button === 0) {
      const road = this.project.roads.find(r => r.id === this.gradeTransitionPickRoadId);
      if (road && !road.locked) {
        const p = this.canvasPoint(event), world = this.renderer.screenToWorld(p.x, p.y);
        const near = nearestT(road, world);
        if (near.distance > Math.max(18, roadWidth(road) / 2 + 14 / Math.max(0.1, this.renderer.scale))) {
          this.toast('请点击所选道路中心线或已有节点。', true); event.preventDefault(); return;
        }
        const snapped = this.snapOnRoadForTransition(road, world);
        const curPreset = roadSpecAt(road, snapped.t).presetId;
        const defaultTarget: RoadPresetId = curPreset === 'expressway' ? 'highway' : 'expressway';
        this.gradeTransitionPreview = { roadId: road.id, t: snapped.t, nodeIndex: snapped.nodeIndex, upgradedSide: 'after', targetPresetId: defaultTarget, note: '', syncDivided: false };
        this.gradeTransitionPickRoadId = undefined; this.gradeTransitionHover = undefined;
        this.selectedRoadId = road.id; this.selectedRoadIds = new Set([road.id]);
        this.toast('已放置预览转换点，请选择目标等级及转换侧并确认写入规划层。');
        this.renderInspector(); this.updateRender();
      } else {
        this.gradeTransitionPickRoadId = undefined; this.gradeTransitionHover = undefined;
      }
      event.preventDefault(); return;
    }

    const point = this.canvasPoint(event);
    const world = this.renderer.screenToWorld(point.x, point.y);
    if (event.button === 2 || event.button === 1 || (event.button === 0 && this.spaceDown)) {
      try { this.canvas.setPointerCapture(event.pointerId); } catch { /* synthetic */ }
      this.pointer = { mode: 'pan', startX: point.x, startY: point.y, lastX: point.x, lastY: point.y, world, moved: false };
      this.viewport.classList.add('panning'); return;
    }
    if (event.button !== 0) return;
    if (this.spatialMode) {
      this.addSpatialDraftPoint(world);
      return;
    }
    if (this.objectMode) {
      if (this.isLinearObject(this.objectMode) || this.isAreaObject(this.objectMode) || this.objectBuildingMode === 'area') this.addObjectDraftPoint(world, event.shiftKey, event.altKey);
      else this.placePointObject(this.objectMode, world);
      return;
    }
    try { this.canvas.setPointerCapture(event.pointerId); } catch { /* synthetic */ }
    this.pointer = { mode: 'click', startX: point.x, startY: point.y, lastX: point.x, lastY: point.y, world, moved: false };
    if (this.tool === 'draw') {
      this.pointer.mode = 'draw'; this.updateDrawingCursor(world, event.shiftKey, event.altKey);
      this.draft.cursorMode = event.shiftKey ? 'corner' : this.drawMode;
      this.updateRender(); return;
    }
    if (this.tool === 'extend') {
      if (!this.extend) {
        const endpoint = this.endpointAt(world);
        if (!endpoint) { this.toast('请点击已有道路的端点开始延伸。', true); return; }
        if (endpoint.road.locked) { this.toast('道路已锁定，请先解锁。', true); return; }
        this.extend = { roadId: endpoint.road.id, end: endpoint.end, base: endpoint.road.controls.map(item => ({ ...item })) };
        this.selectedRoadId = endpoint.road.id; this.draft = emptyDraft();
        this.draft.controls.push({ ...endpoint.road.controls[endpoint.end === 'start' ? 0 : endpoint.road.controls.length - 1]! });
        this.draft.snaps.push(undefined);
        this.toast('已选中端点，继续点击延伸路径，Enter 完成。'); this.renderInspector(); this.updateRender(); return;
      }
      this.pointer.mode = 'draw'; this.updateDrawingCursor(world, event.shiftKey, event.altKey);
      this.updateRender(); return;
    }
    if (this.tool === 'name') {
      if (this.naming) {
        const road = this.selectedRoad();
        if (road) {
          const target = this.renderer.worldToScreen(world.x, world.z);
          const a = namingAnchorPoint(this.project, this.naming.anchors[0]!), b = namingAnchorPoint(this.project, this.naming.anchors.at(-1)!);
          const start = this.renderer.worldToScreen(a.x, a.z), end = this.renderer.worldToScreen(b.x, b.z);
          if (Math.hypot(start.x - target.x, start.y - target.y) <= 13) { this.pointer.mode = 'naming'; this.namingDrag = 'start'; return; }
          if (Math.hypot(end.x - target.x, end.y - target.y) <= 13) { this.pointer.mode = 'naming'; this.namingDrag = 'end'; return; }
        }
      }
      const label = this.renderer.hitName?.(point.x,point.y), labelRoad = label ? this.project.roads.find(r=>r.id===label.roadId):undefined;
      const hit = (labelRoad && label ? {road:labelRoad,t:label.t}:undefined) ?? this.hitRoadAt(world);
      if (hit && event.shiftKey && this.naming) {
        const anchors = structuredClone(this.naming.anchors); anchors.splice(anchors.length - 1, 0, { roadId: hit.road.id, t: hit.t });
        try { this.naming.steps = namingSteps(this.project, anchors); this.naming.anchors = anchors; this.renderInspector(); this.updateRender(); } catch (error) { this.toast(String(error), true); }
      } else if (hit) this.beginNaming(hit.road.id, hit.t); return;
    }
    if (this.tool === 'elevation') {
      const crossing = this.crossingAt(world);
      if (crossing) { this.selectedCrossingId = crossing.id; this.selectedRoadId = undefined; this.renderInspector(); this.updateRender(); return; }
      const hit = this.hitRoadAt(world);
      if (hit) { this.selectedRoadId = hit.road.id; this.selectedCrossingId = undefined; this.renderInspector(); this.updateRender(); }
      return;
    }
    const nameHit=this.tool==='select'?this.renderer.hitName?.(point.x,point.y):undefined;
    if(nameHit){this.beginNaming(nameHit.roadId,nameHit.t);return;}
    if (this.tool === 'select' || this.tool === 'nodes' || this.tool === 'junction') {
      if (this.highwayConnectorPick && event.button === 0) {
        const pick = this.highwayConnectorPick;
        const plan = (this.project.interchangePlans ?? []).find(p => p.id === pick.planId);
        const before = cloneProject(this.project);
        try {
          if (!plan) throw new Error('立交规划不存在。');
          if (pick.role === 'branch-end') {
            const tol = 80 / Math.max(0.15, this.renderer.scale);
            const cand = findBranchEndpointCandidates(this.project, world, tol)[0];
            if (cand) {
              setHighwayConnectorAnchor(this.project, plan, 'branch-end', { roadId: cand.roadId, end: cand.end, point: cand.point });
              this.toast(`已设定接入城市支路末端：${cand.roadName}（${cand.end === 'start' ? '起点端' : '终点端'}）。`);
            } else {
              const hit = this.hitRoadAt(world);
              if (!hit) throw new Error('请点击城市支路（非高速）的末端附近位置。');
              const end: 'start' | 'end' = hit.t <= 0.5 ? 'start' : 'end';
              setHighwayConnectorAnchor(this.project, plan, 'branch-end', { roadId: hit.road.id, end, point: pointOnRoadAt(hit.road, end === 'start' ? 0 : 1) });
              this.toast(`已设定接入城市支路末端：${roadDisplayName(this.project, hit.road)}（${end === 'start' ? '起点端' : '终点端'}）。`);
            }
          } else {
            const hit = hitRoad(this.project, world, 24 / Math.max(0.15, this.renderer.scale));
            if (!hit) throw new Error(pick.role === 'highway' ? '请点击高速公路上的位置以放置高速侧喇叭。' : '请点击普通/快速路上的位置以放置地方侧喇叭。');
            setHighwayConnectorAnchor(this.project, plan, pick.role, { roadId: hit.road.id, t: hit.t, point: pointOnRoadAt(hit.road, hit.t) });
            this.toast(pick.role === 'highway'
              ? `已设定高速侧喇叭位置：${roadDisplayName(this.project, hit.road, hit.t)} @ ${(hit.t * 100).toFixed(0)}%。`
              : `已设定地方侧喇叭位置：${roadDisplayName(this.project, hit.road, hit.t)} @ ${(hit.t * 100).toFixed(0)}%。`);
          }
          refreshInterchange(this.project, plan);
          this.highwayConnectorPick = undefined;
          if (pick.crossingId) this.selectedCrossingId = pick.crossingId;
          this.record(before, true);
          this.updateAll();
        } catch (error) {
          Object.assign(this.project, before);
          this.highwayConnectorPick = undefined;
          this.toast(String(error), true);
        }
        return;
      }
      if (this.roundaboutCreatePick && event.button === 0) {
        const before = cloneProject(this.project);
        try {
          const rb = createRoundaboutAtPosition(this.project, world);
          this.roundaboutCreatePick = false;
          this.selectedRoundaboutId = rb.id;
          this.selectedJunctionId = rb.linkedJunctionId;
          this.selectedCrossingId = undefined;
          this.selectedRoadId = undefined;
          this.record(before); this.updateAll();
          this.toast(rb.status === 'ready'
            ? `已创建环形交叉口「${rb.name}」（${rb.approaches.length} 臂 · 逆时针通行）。`
            : `已创建环岛「${rb.name}」（${rb.statusReason ?? '待确认参与道路'}）。`);
        } catch (error) {
          this.roundaboutCreatePick = false;
          this.toast(String(error), true);
        }
        return;
      }
      const plazaTol = 26 / Math.max(0.15, this.renderer.scale);
      const hitPlaza = this.tool === 'select' && this.project.layers.tollPlazas !== false
        ? hitTollPlaza(this.project, world, plazaTol)
        : undefined;
      if (hitPlaza) {
        this.clearSpatialSelections();
        this.selectedTollPlazaId = hitPlaza.id;
        this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNodeKeys = [];
        this.selectedCrossingId = undefined; this.selectedJunctionId = undefined; this.selectedNode = undefined;
        this.selectedObjectId = undefined; this.selectedObjectIds.clear();
        this.selectedMarkingId = undefined; this.selectedSignalId = undefined; this.selectedLightId = undefined;
        if (!hitPlaza.locked) {
          this.pointer.mode = 'toll-plaza';
          this.pointer.objectId = hitPlaza.id;
          this.pointer.facilityStart = { ...hitPlaza.position };
        }
        this.renderInspector(); this.updateRender(); return;
      }
      if (this.tool === 'junction') {
        const selectedJunction = this.junctionById(this.selectedJunctionId);
        if (selectedJunction) {
          const handle = this.renderer.worldToScreen(selectedJunction.point.x + selectedJunction.radius, selectedJunction.point.z);
          const screen = this.renderer.worldToScreen(world.x, world.z);
          if (Math.hypot(handle.x - screen.x, handle.y - screen.y) <= 14) {
            this.pointer.mode = 'radius'; this.pointer.junctionId = selectedJunction.id; return;
          }
        }
      }
      const junction = this.junctionAt(world);
      const junctionCenter = junction ? this.renderer.worldToScreen(junction.point.x, junction.point.z) : undefined;
      const preferJunction = this.tool === 'junction' && junctionCenter && junction
        && Math.hypot(junctionCenter.x - point.x, junctionCenter.y - point.y) <= Math.max(4, Math.min(12, junction.radius * this.renderer.scale * 0.5));
      const facility = this.tool === 'nodes' || preferJunction ? undefined : this.facilityAt(world);
      if (facility) {
        this.selectedJunctionId = undefined; this.selectedObjectId = undefined; this.selectedObjectIds.clear(); this.selectedRoadIds.clear(); this.selectedNodeKeys = [];
        if (facility.kind === 'signal') { this.selectedSignalId = facility.id; this.selectedMarkingId = undefined; this.selectedLightId = undefined; }
        else if (facility.kind === 'light') { this.selectedLightId = facility.id; this.selectedSignalId = undefined; this.selectedMarkingId = undefined; }
        else { this.selectedMarkingId = facility.id; this.selectedSignalId = undefined; this.selectedLightId = undefined; }
        const item = facility.kind === 'marking' ? this.project.markings.find(value => value.id === facility.id)
          : facility.kind === 'signal' ? this.project.signals.find(value => value.id === facility.id)
            : this.project.streetlights.find(value => value.id === facility.id);
        if (item) {
          this.pointer.mode = item.locked ? 'click' : facility.kind;
          this.pointer.facilityId = facility.id;
          this.pointer.facilityStart = { ...item.position };
          this.pointer.facilityHeading = 'heading' in item ? item.heading : undefined;
          this.selectedRoadId = undefined; this.selectedCrossingId = undefined; this.selectedNode = undefined;
          this.renderInspector(); this.updateRender(); return;
        }
      }
      if (junction) {
        this.clearSpatialSelections();
        this.selectedJunctionId = junction.id; this.selectedRoundaboutId = roundaboutForJunction(this.project, junction.id)?.id;
        this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNodeKeys = []; this.selectedCrossingId = junction.crossingIds[0]; this.selectedNode = undefined;
        this.selectedObjectId = undefined; this.selectedObjectIds.clear();
        this.selectedMarkingId = undefined; this.selectedSignalId = undefined; this.selectedLightId = undefined;
        if (this.tool === 'junction') {
          const handle = this.renderer.worldToScreen(junction.point.x + junction.radius, junction.point.z);
          if (Math.hypot(handle.x - this.renderer.worldToScreen(world.x, world.z).x, handle.y - this.renderer.worldToScreen(world.x, world.z).y) <= 14) {
            this.pointer.mode = 'radius'; this.pointer.junctionId = junction.id;
          }
        }
        this.renderInspector(); this.updateRender(); return;
      }
      const selectedObject = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
      if (selectedObject && !selectedObject.locked) {
        const target = this.renderer.worldToScreen(world.x, world.z);
        let bestIndex: number | undefined;
        let bestDistance = 12;
        selectedObject.geometry.points.forEach((point, index) => {
          const screen = this.renderer.worldToScreen(point.x, point.z);
          const distance = Math.hypot(screen.x - target.x, screen.y - target.y);
          if (distance <= bestDistance) { bestDistance = distance; bestIndex = index; }
        });
        if (bestIndex !== undefined) {
          this.pointer.mode = 'object-node'; this.pointer.objectId = selectedObject.id; this.pointer.objectNodeIndex = bestIndex;
          this.selectedRoadId = undefined; this.selectedJunctionId = undefined; this.renderInspector(); this.updateRender(); return;
        }
      }
      const selectedFacility = (this.project.cityFacilities ?? []).find(f => f.id === this.selectedFacilityId);
      if (selectedFacility && !selectedFacility.locked && selectedFacility.geometryMode === 'area') {
        const target = this.renderer.worldToScreen(world.x, world.z);
        let bestIndex: number | undefined;
        let bestDist = 12;
        selectedFacility.geometry.points.forEach((pt, index) => {
          const s = this.renderer.worldToScreen(pt.x, pt.z);
          const d = Math.hypot(s.x - target.x, s.y - target.y);
          if (d <= bestDist) { bestDist = d; bestIndex = index; }
        });
        if (bestIndex !== undefined) {
          this.pointer.mode = 'facility-node'; this.pointer.objectId = selectedFacility.id; this.pointer.objectNodeIndex = bestIndex;
          this.selectedRoadId = undefined; this.selectedJunctionId = undefined; this.renderInspector(); this.updateRender(); return;
        }
      }
      const selectedArea = (this.project.developmentAreas ?? []).find(a => a.id === this.selectedDevelopmentAreaId);
      if (selectedArea && !selectedArea.locked) {
        const target = this.renderer.worldToScreen(world.x, world.z);
        let bestIndex: number | undefined;
        let bestDist = 12;
        selectedArea.boundary.forEach((pt, index) => {
          const s = this.renderer.worldToScreen(pt.x, pt.z);
          const d = Math.hypot(s.x - target.x, s.y - target.y);
          if (d <= bestDist) { bestDist = d; bestIndex = index; }
        });
        if (bestIndex !== undefined) {
          this.pointer.mode = 'dev-area-node'; this.pointer.objectId = selectedArea.id; this.pointer.objectNodeIndex = bestIndex;
          this.selectedRoadId = undefined; this.selectedJunctionId = undefined; this.renderInspector(); this.updateRender(); return;
        }
      }
      if (this.structureAdjust && this.selectedRoadId === this.structureAdjust.roadId && event.button === 0) {
        const handleHit = this.structureHandleAt(world);
        if (handleHit) {
          const road = this.project.roads.find(r => r.id === this.structureAdjust!.roadId);
          if (road && !road.locked) {
            if (handleHit.kind === 'unit-handle') {
              this.pointer.mode = 'structure-handle';
              this.pointer.roadId = road.id;
              this.pointer.structureUnitId = handleHit.unitId;
              this.pointer.structureHandleKind = handleHit.handleKind;
              this.structureAdjust = { roadId: road.id, unitId: handleHit.unitId, activeKind: handleHit.handleKind, activeId: handleHit.unitId };
            } else {
              this.pointer.mode = 'elevation-anchor';
              this.pointer.roadId = road.id;
              this.pointer.anchorId = handleHit.anchorId;
              this.structureAdjust = { ...this.structureAdjust, activeKind: 'anchor', activeId: handleHit.anchorId };
            }
            this.renderInspector(); this.updateRender(); return;
          }
        }
      }
      const gtHit = this.gradeTransitionAt(world);
      if (gtHit) {
        this.selectedRoadId = gtHit.road.id; this.selectedRoadIds = new Set([gtHit.road.id]);
        this.selectedTransitionId = gtHit.gt.id;
        this.selectedNode = undefined; this.selectedNodeKeys = []; this.selectedCrossingId = undefined; this.selectedJunctionId = undefined;
        this.selectedObjectId = undefined; this.selectedObjectIds.clear();
        if (!gtHit.road.locked) {
          this.pointer.mode = 'grade-transition';
          this.pointer.roadId = gtHit.road.id;
          this.pointer.transitionId = gtHit.gt.id;
        }
        this.renderInspector(); this.updateRender(); return;
      }
      const selected = this.selectedRoad();
      if (selected && !selected.locked) {
        const index = this.controlAt(world, selected);
        if (index !== undefined) {
          this.selectedNode = index; this.selectedNodeKeys = [{ roadId: selected.id, index }]; this.selectedRoadIds = new Set([selected.id]); this.pointer.mode = event.altKey ? 'road' : 'node';
          this.pointer.nodeIndex = index; this.pointer.roadId = selected.id;
          this.pointer.startControls = selected.controls.map(item => ({ ...item }));
          this.selectedCrossingId = undefined; this.selectedJunctionId = undefined; this.renderInspector(); this.updateRender(); return;
        }
      }
      const crossing = this.crossingAt(world);
      if (crossing) { this.selectedCrossingId = crossing.id; this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNodeKeys = []; this.selectedJunctionId = undefined; this.selectedNode = undefined; this.selectedObjectId = undefined; this.selectedObjectIds.clear(); this.renderInspector(); this.updateRender(); return; }
      const hit = this.hitRoadAt(world);
      if (hit) {
        if (this.selectedRoadId !== hit.road.id) { this.selectedTransitionId = undefined; this.selectedSectionSpecId = undefined; }
        this.selectedRoadId = hit.road.id; this.selectedRoadIds = new Set([hit.road.id]); this.selectedNodeKeys = []; this.selectedCrossingId = undefined; this.selectedJunctionId = undefined; this.selectedNode = undefined;
        this.selectedObjectId = undefined; this.selectedObjectIds.clear();
        if (event.altKey && !hit.road.locked) { this.pointer.mode = 'road'; this.pointer.roadId = hit.road.id; this.pointer.startControls = hit.road.controls.map(item => ({ ...item })); }
        else if (this.tool === 'nodes' && !hit.road.locked) { this.pointer.mode = 'click'; this.pointer.roadId = hit.road.id; }
        this.renderInspector(); this.updateRender();
      } else {
        const tol = 20 / Math.max(0.15, this.renderer.scale);
        const facilityHit = this.project.layers.cityFacilities ? hitCityFacility(this.project, world, tol) : undefined;
        if (facilityHit) {
          this.selectedObjectId = undefined; this.selectedObjectIds.clear(); this.selectedDevelopmentAreaId = undefined; this.selectedBlockIds.clear();
          this.selectedFacilityId = facilityHit.id;
          if (event.shiftKey) {
            if (this.selectedFacilityIds.has(facilityHit.id)) this.selectedFacilityIds.delete(facilityHit.id);
            else this.selectedFacilityIds.add(facilityHit.id);
          } else {
            this.selectedFacilityIds = new Set([facilityHit.id]);
            if (!facilityHit.locked) {
              this.pointer.mode = 'facility';
              this.pointer.objectId = facilityHit.id;
              this.pointer.startPoints = facilityHit.geometry.points.map(p => ({ ...p }));
            }
          }
          this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNode = undefined; this.selectedNodeKeys = []; this.selectedCrossingId = undefined; this.selectedJunctionId = undefined;
          this.selectedMarkingId = undefined; this.selectedSignalId = undefined; this.selectedLightId = undefined;
          this.renderInspector(); this.updateRender();
          return;
        }
        const cityObject = hitCityObject(this.project, world, tol);
        if (cityObject) {
          this.clearSpatialSelections();
          this.selectedObjectId = cityObject.id;
          if (event.shiftKey) {
            if (this.selectedObjectIds.has(cityObject.id)) this.selectedObjectIds.delete(cityObject.id);
            else this.selectedObjectIds.add(cityObject.id);
          } else {
            this.selectedObjectIds = new Set([cityObject.id]);
            if (!cityObject.locked) {
              this.pointer.mode = 'object';
              this.pointer.objectId = cityObject.id;
              this.pointer.startPoints = cityObject.geometry.points.map(point => ({ ...point }));
            }
          }
          this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNode = undefined; this.selectedNodeKeys = []; this.selectedCrossingId = undefined; this.selectedJunctionId = undefined;
          this.selectedMarkingId = undefined; this.selectedSignalId = undefined; this.selectedLightId = undefined;
          this.renderInspector(); this.updateRender();
          return;
        }
        const areaHit = this.project.layers.developmentAreas ? hitDevelopmentArea(this.project, world, tol) : undefined;
        if (areaHit) {
          this.selectedObjectId = undefined; this.selectedObjectIds.clear(); this.selectedFacilityId = undefined; this.selectedFacilityIds.clear(); this.selectedBlockIds.clear();
          this.selectedDevelopmentAreaId = areaHit.id;
          if (!areaHit.locked) {
            this.pointer.mode = 'dev-area';
            this.pointer.objectId = areaHit.id;
            this.pointer.startPoints = areaHit.boundary.map(p => ({ ...p }));
          }
          this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNode = undefined; this.selectedNodeKeys = []; this.selectedCrossingId = undefined; this.selectedJunctionId = undefined;
          this.selectedMarkingId = undefined; this.selectedSignalId = undefined; this.selectedLightId = undefined;
          this.renderInspector(); this.updateRender();
          return;
        }
        this.pointer.mode = 'box';
        this.selectionBox = { start: world, current: world };
        this.updateRender();
      }
    }
  }

  private flushPendingPointerMove(): void {
    const event = this.pendingPointerMove;
    this.pendingPointerMove = undefined;
    if (event) this.onPointerMove(event);
  }

  private onPointerMove(event: PointerEvent): void {
    const point = this.canvasPoint(event);
    const world = this.renderer.screenToWorld(point.x, point.y);
    this.q<HTMLElement>('#cb-coords').textContent = `X ${world.x.toFixed(1)} / Z ${world.z.toFixed(1)}`;
    if (this.spatialMode && this.spatialDraft) {
      this.spatialDraft.cursor = world;
      this.updateRender(); return;
    }
    if (this.objectMode && this.objectDraft) {
      if (this.objectMode === 'railway') {
        const result = this.objectDraftSnap(world, event.shiftKey, event.altKey);
        this.objectDraft.cursor = result.point; this.snap = result.snap; this.objectGuide = result.guide;
      } else {
        this.objectDraft.cursor = world;
      }
      this.updateRender(); return;
    }
    if (this.objectMode === 'railway') {
      const result = this.objectDraftSnap(world, event.shiftKey, event.altKey);
      this.snap = result.snap; this.objectGuide = result.guide;
      this.updateRender(); return;
    }
    if (this.gradeTransitionPickRoadId && !this.pointer) {
      const road = this.project.roads.find(r => r.id === this.gradeTransitionPickRoadId);
      if (road) {
        const near = nearestT(road, world);
        if (near.distance <= Math.max(24, roadWidth(road) / 2 + 18 / Math.max(0.1, this.renderer.scale))) {
          this.gradeTransitionHover = { roadId: road.id, ...this.snapOnRoadForTransition(road, world) };
        } else this.gradeTransitionHover = undefined;
        this.updateRender(); return;
      }
    }
    if (!this.pointer) {
      if (this.tool === 'draw' || (this.tool === 'extend' && this.extend)) {
        this.updateDrawingCursor(world, event.shiftKey, event.altKey); this.draft.cursorMode = event.shiftKey ? 'corner' : this.drawMode;
      } else this.snap = undefined;
      const hit = this.hitRoadAt(world); const next = hit?.road.id;
      const prevSample = this.hoverSample;
      this.hoverSample = hit ? { roadId: hit.road.id, t: hit.t, world } : undefined;
      if (this.structureAdjust && this.selectedRoadId === this.structureAdjust.roadId) {
        const handleHit = this.structureHandleAt(world);
        const nextActiveKind = handleHit ? (handleHit.kind === 'anchor' ? 'anchor' : handleHit.handleKind) : undefined;
        const nextActiveId = handleHit ? (handleHit.kind === 'anchor' ? handleHit.anchorId : handleHit.unitId) : undefined;
        if (nextActiveKind !== this.structureAdjust.activeKind || nextActiveId !== this.structureAdjust.activeId) {
          this.structureAdjust = { ...this.structureAdjust, activeKind: nextActiveKind, activeId: nextActiveId };
          this.updateRender();
        }
      }
      const sameHoverState = next === this.hoverRoadId && Boolean(this.hoverSample) === Boolean(prevSample);
      const smallCursorMove = Boolean(this.lastHoverScreen && Math.hypot(point.x - this.lastHoverScreen.x, point.y - this.lastHoverScreen.y) < 4);
      if (!sameHoverState || (this.hoverSample && !smallCursorMove)) {
        this.hoverRoadId = next;
        this.lastHoverScreen = this.hoverSample ? { x: point.x, y: point.y } : undefined;
        this.updateRender();
      } else if (this.snap || this.draft.cursor) {
        this.hoverRoadId = next;
        this.updateRender();
      } else {
        this.hoverRoadId = next;
      }
      return;
    }
    const pointer = this.pointer;
    const dx = point.x - pointer.lastX, dy = point.y - pointer.lastY;
    if (Math.hypot(point.x - pointer.startX, point.y - pointer.startY) > 4) pointer.moved = true;
    pointer.lastX = point.x; pointer.lastY = point.y;
    if (pointer.moved && !pointer.before && ['node', 'road', 'grade-transition', 'structure-handle', 'elevation-anchor', 'object', 'object-node', 'facility', 'facility-node', 'dev-area', 'dev-area-node', 'marking', 'signal', 'light', 'radius'].includes(pointer.mode)) {
      if (pointer.roadId && ['node', 'road', 'grade-transition', 'structure-handle', 'elevation-anchor'].includes(pointer.mode)) {
        pointer.before = this.captureBefore(new Set([pointer.roadId]), pointer.mode === 'node' || pointer.mode === 'road' ? 'geometry' : 'elevation');
      } else {
        pointer.before = this.captureFullBefore();
      }
    }
    if (pointer.mode === 'structure-handle' && pointer.roadId && pointer.structureUnitId && pointer.structureHandleKind) {
      if (!pointer.moved) return;
      const road = this.project.roads.find(item => item.id === pointer.roadId); if (!road) return;
      const t = nearestT(road, world).t;
      try {
        adjustRoadStructureHandle(this.project, road.id, pointer.structureUnitId, pointer.structureHandleKind, t, false);
      } catch { /* Ignore clamped boundaries during live drag */ }
      this.updateRender(); return;
    }
    if (pointer.mode === 'elevation-anchor' && pointer.roadId && pointer.anchorId) {
      if (!pointer.moved) return;
      const road = this.project.roads.find(item => item.id === pointer.roadId);
      const anchor = road?.elevationModel?.anchors.find(a => a.id === pointer.anchorId);
      if (!road || !anchor || anchor.locked) return;
      anchor.t = Number(Math.max(0, Math.min(1, nearestT(road, world).t)).toFixed(5));
      road.elevationModel!.anchors.sort((a, b) => a.t - b.t);
      recalculateRoadElevations(this.project, new Set([road.id]));
      this.updateRender(); return;
    }
    if (pointer.mode === 'grade-transition' && pointer.roadId && pointer.transitionId) {
      if (!pointer.moved) return;
      const road = this.project.roads.find(item => item.id === pointer.roadId); if (!road) return;
      const snapped = this.snapOnRoadForTransition(road, world);
      moveGradeTransition(this.project, road.id, pointer.transitionId, snapped.t, snapped.nodeIndex);
      this.updateRender(); return;
    }
    if (pointer.mode === 'box') {
      if (this.selectionBox) this.selectionBox.current = world;
      this.updateRender(); return;
    }
    if (pointer.mode === 'pan') { this.renderer.panBy(dx, dy); this.updateStatus(); this.updateRender(); return; }
    if (pointer.mode === 'draw') { this.updateDrawingCursor(world, event.shiftKey, event.altKey); this.draft.cursorMode = event.shiftKey ? 'corner' : pointer.moved ? 'smooth' : this.drawMode; this.updateRender(); return; }
    if (pointer.mode === 'node' && pointer.roadId && pointer.nodeIndex !== undefined && pointer.startControls) {
      const road = this.project.roads.find(item => item.id === pointer.roadId); if (!road) return;
      if (!pointer.moved) return;
      this.snap = this.snapAt(world, road.id); const target = this.snap?.point ?? world;
      const first=pointer.startControls[0]!,last=pointer.startControls.at(-1)!,closed=pointer.startControls.length>3&&Math.hypot(first.x-last.x,first.z-last.z)<.01;
      road.controls[pointer.nodeIndex] = { ...road.controls[pointer.nodeIndex]!, x: target.x, z: target.z };
      if(closed&&(pointer.nodeIndex===0||pointer.nodeIndex===road.controls.length-1))road.controls[pointer.nodeIndex===0?road.controls.length-1:0]={...road.controls[pointer.nodeIndex]!};
      (this.geometryPreviewRoadIds ??= new Set()).add(road.id); this.updateRender(); return;
    }
    if (pointer.mode === 'road' && pointer.roadId && pointer.startControls) {
      if (!pointer.moved) return;
      const road = this.project.roads.find(item => item.id === pointer.roadId); if (!road) return;
      const deltaX = world.x - pointer.world.x, deltaZ = world.z - pointer.world.z;
      road.controls = pointer.startControls.map(control => ({ ...control, x: control.x + deltaX, z: control.z + deltaZ })); (this.geometryPreviewRoadIds ??= new Set()).add(road.id); this.updateRender(); return;
    }
    if (pointer.mode === 'object-node' && pointer.objectId && pointer.objectNodeIndex !== undefined) {
      if (!pointer.moved) return;
      const object = this.project.cityObjects.find(item => item.id === pointer.objectId); if (!object) return;
      const points = object.geometry.points, index = pointer.objectNodeIndex;
      const first = points[0]!, last = points[points.length - 1]!;
      const closed = object.geometry.kind === 'polygon' && first.x === last.x && first.z === last.z;
      points[index] = { ...points[index]!, x: world.x, z: world.z };
      if (closed && (index === 0 || index === points.length - 1)) {
        points[index === 0 ? points.length - 1 : 0] = { ...points[index]! };
      }
      object.region = objectBounds(object); this.geometryPreviewObjectId = object.id; this.updateRender(); return;
    }
    if (pointer.mode === 'object' && pointer.objectId && pointer.startPoints) {
      if (!pointer.moved) return;
      const object = this.project.cityObjects.find(item => item.id === pointer.objectId); if (!object) return;
      const dx = world.x - pointer.world.x, dz = world.z - pointer.world.z;
      object.geometry.points = pointer.startPoints.map(point => ({ ...point, x: point.x + dx, z: point.z + dz }));
      object.region = objectBounds(object);
      this.geometryPreviewObjectId = object.id;
      this.updateRender(); return;
    }
    if (pointer.mode === 'facility-node' && pointer.objectId && pointer.objectNodeIndex !== undefined) {
      if (!pointer.moved) return;
      const facility = (this.project.cityFacilities ?? []).find(f => f.id === pointer.objectId);
      if (!facility || facility.locked || !facility.geometry.points[pointer.objectNodeIndex]) return;
      facility.geometry.points[pointer.objectNodeIndex] = { ...facility.geometry.points[pointer.objectNodeIndex]!, x: world.x, z: world.z };
      facility.region = facilityBounds(facility);
      this.updateRender(); return;
    }
    if (pointer.mode === 'facility' && pointer.objectId && pointer.startPoints) {
      if (!pointer.moved) return;
      const facility = (this.project.cityFacilities ?? []).find(f => f.id === pointer.objectId);
      if (!facility || facility.locked) return;
      const dx = world.x - pointer.world.x, dz = world.z - pointer.world.z;
      facility.geometry.points = pointer.startPoints.map(p => ({ ...p, x: p.x + dx, z: p.z + dz }));
      facility.region = facilityBounds(facility);
      this.updateRender(); return;
    }
    if (pointer.mode === 'dev-area-node' && pointer.objectId && pointer.objectNodeIndex !== undefined) {
      if (!pointer.moved) return;
      const area = (this.project.developmentAreas ?? []).find(a => a.id === pointer.objectId);
      if (!area || area.locked || !area.boundary[pointer.objectNodeIndex]) return;
      area.boundary[pointer.objectNodeIndex] = { ...area.boundary[pointer.objectNodeIndex]!, x: world.x, z: world.z };
      area.region = {
        minX: Math.min(...area.boundary.map(p => p.x)), maxX: Math.max(...area.boundary.map(p => p.x)),
        minZ: Math.min(...area.boundary.map(p => p.z)), maxZ: Math.max(...area.boundary.map(p => p.z)),
      };
      this.updateRender(); return;
    }
    if (pointer.mode === 'dev-area' && pointer.objectId && pointer.startPoints) {
      if (!pointer.moved) return;
      const area = (this.project.developmentAreas ?? []).find(a => a.id === pointer.objectId);
      if (!area || area.locked) return;
      const dx = world.x - pointer.world.x, dz = world.z - pointer.world.z;
      area.boundary = pointer.startPoints.map(p => ({ ...p, x: p.x + dx, z: p.z + dz }));
      area.region = {
        minX: Math.min(...area.boundary.map(p => p.x)), maxX: Math.max(...area.boundary.map(p => p.x)),
        minZ: Math.min(...area.boundary.map(p => p.z)), maxZ: Math.max(...area.boundary.map(p => p.z)),
      };
      this.updateRender(); return;
    }
    if ((pointer.mode === 'marking' || pointer.mode === 'signal' || pointer.mode === 'light') && pointer.facilityId && pointer.facilityStart) {
      if (!pointer.moved) return;
      const item = pointer.mode === 'marking' ? this.project.markings.find(value => value.id === pointer.facilityId)
        : pointer.mode === 'signal' ? this.project.signals.find(value => value.id === pointer.facilityId)
          : this.project.streetlights.find(value => value.id === pointer.facilityId);
      if (!item || item.locked) return;
      if (event.shiftKey) {
        item.heading = Math.atan2(world.x - item.position.x, -(world.z - item.position.z));
      } else {
        item.position = {
          x: pointer.facilityStart.x + (world.x - pointer.world.x),
          y: pointer.facilityStart.y,
          z: pointer.facilityStart.z + (world.z - pointer.world.z),
        };
      }
      this.markManual(pointer.mode, item.id);
      if (pointer.mode === 'marking') {
        const junction = this.junctionById((item as Marking).junctionId);
        if (junction) constrainJunctionMarkings(this.project, junction);
      }
      this.updateRender(); return;
    }
    if (pointer.mode === 'toll-plaza' && pointer.objectId && pointer.facilityStart) {
      if (!pointer.moved) return;
      const plaza = (this.project.tollPlazas ?? []).find(p => p.id === pointer.objectId);
      if (!plaza || plaza.locked) return;
      moveTollPlaza(this.project, plaza.id, {
        x: pointer.facilityStart.x + (world.x - pointer.world.x),
        y: pointer.facilityStart.y,
        z: pointer.facilityStart.z + (world.z - pointer.world.z),
      });
      this.updateRender(); return;
    }
    if (pointer.mode === 'radius' && pointer.junctionId) {
      if (!pointer.moved) return;
      const junction = this.junctionById(pointer.junctionId); if (!junction) return;
      if (junction.locked) return;
      resizeJunction(this.project, junction, Math.hypot(world.x - junction.point.x, world.z - junction.point.z));
      this.updateRender(); return;
    }
    if (pointer.mode === 'naming' && this.naming && this.namingDrag) {
      const hit = this.hitRoadAt(world); if (!hit) return;
      let t = hit.t;
      const targetScreen = this.renderer.worldToScreen(world.x, world.z);
      for (const gt of hit.road.gradeTransitions ?? []) {
        const s = this.renderer.worldToScreen(pointOnRoadAt(hit.road, gt.t).x, pointOnRoadAt(hit.road, gt.t).z);
        if (Math.hypot(s.x - targetScreen.x, s.y - targetScreen.y) <= 12) { t = gt.t; break; }
      }
      const anchors = structuredClone(this.naming.anchors), index = this.namingDrag === 'start' ? 0 : anchors.length - 1;
      anchors[index] = { roadId: hit.road.id, t };
      try { const steps = namingSteps(this.project, anchors); if (steps.length) { this.naming.steps = steps; this.naming.anchors = anchors; } } catch { /* Keep the last continuous preview until a valid branch is reached. */ }
      this.updateRender();
    }
  }

  private cancelPointer(): void {
    this.pendingPointerMove = undefined;
    this.geometryPreviewRoadIds?.clear(); this.geometryPreviewObjectId = undefined; this.geometryPreview = undefined;
    const pointer = this.pointer;
    if (pointer?.before && pointer.moved && ['node', 'road', 'grade-transition', 'structure-handle', 'elevation-anchor', 'object', 'object-node', 'facility', 'facility-node', 'dev-area', 'dev-area-node', 'toll-plaza', 'marking', 'signal', 'light', 'radius'].includes(pointer.mode)) {
      this.project = pointer.before;
    }
    this.pointer = undefined; this.snap = undefined; this.selectionBox = undefined; this.namingDrag = undefined;
    this.draft.guide = undefined;
    this.viewport.classList.remove('panning');
    this.updateRender();
  }

  private onPointerUp(event: PointerEvent): void {
    const pointer = this.pointer; if (!pointer) return;
    this.geometryPreviewRoadIds?.clear(); this.geometryPreviewObjectId = undefined; this.geometryPreview = undefined;
    this.pointer = undefined; this.viewport.classList.remove('panning');
    const point = this.canvasPoint(event); const world = this.renderer.screenToWorld(point.x, point.y);
    if (pointer.mode === 'pan') return;
    if (pointer.mode === 'box') {
      const box = this.selectionBox;
      this.selectionBox = undefined;
      if (box && pointer.moved) this.applyBoxSelection(box.start, world);
      else {
        this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNode = undefined; this.selectedNodeKeys = [];
        this.selectedCrossingId = undefined; this.selectedJunctionId = undefined; this.selectedMarkingId = undefined;
        this.selectedSignalId = undefined; this.selectedLightId = undefined; this.selectedObjectId = undefined; this.selectedObjectIds.clear();
        this.clearSpatialSelections();
        this.renderInspector();
      }
      this.updateRender(); return;
    }
    if (pointer.mode === 'draw') { this.addDraftPoint(world, event.shiftKey ? 'corner' : pointer.moved ? 'smooth' : this.drawMode, point.x - pointer.startX, event.shiftKey, event.altKey); this.snap = undefined; this.updateRender(); return; }
    if (pointer.mode === 'toll-plaza') {
      if (pointer.moved && pointer.before) this.record(pointer.before);
      this.updateAll(); return;
    }
    if (pointer.mode === 'object-node') {
      if (pointer.moved && pointer.objectId && pointer.before) {
        const object = this.project.cityObjects.find(item => item.id === pointer.objectId);
        if (object) { object.region = objectBounds(object); this.refreshMovedObject(object.id); }
        this.record(pointer.before); this.updateAll();
      } else { this.renderInspector(); this.updateRender(); }
      return;
    }
    if (pointer.mode === 'object') {
      if (pointer.moved && pointer.objectId && pointer.before) {
        const object = this.project.cityObjects.find(item => item.id === pointer.objectId);
        if (object) object.region = objectBounds(object);
        if (object) this.refreshMovedObject(object.id);
        this.record(pointer.before); this.updateAll();
      } else { this.renderInspector(); this.updateRender(); }
      return;
    }
    if (pointer.mode === 'facility' || pointer.mode === 'facility-node') {
      if (pointer.moved && pointer.objectId && pointer.before) {
        const facility = (this.project.cityFacilities ?? []).find(f => f.id === pointer.objectId);
        if (facility) {
          facility.region = facilityBounds(facility);
          facility.updatedAt = new Date().toISOString();
          if (facility.geometryMode === 'point' && facility.geometry.points[0]) facility.savedPoint = { ...facility.geometry.points[0] };
          if (facility.geometryMode === 'area' && facility.geometry.points.length >= 3) facility.savedPolygon = facility.geometry.points.map(p => ({ ...p }));
        }
        this.record(pointer.before); this.updateAll();
      } else { this.renderInspector(); this.updateRender(); }
      return;
    }
    if (pointer.mode === 'dev-area' || pointer.mode === 'dev-area-node') {
      if (pointer.moved && pointer.objectId && pointer.before) {
        const area = (this.project.developmentAreas ?? []).find(a => a.id === pointer.objectId);
        if (area) area.updatedAt = new Date().toISOString();
        this.record(pointer.before); this.updateAll();
      } else { this.renderInspector(); this.updateRender(); }
      return;
    }
    if (pointer.mode === 'marking' || pointer.mode === 'signal' || pointer.mode === 'light') {
      if (pointer.moved && pointer.facilityId) {
        this.markManual(pointer.mode, pointer.facilityId);
        if (pointer.before) this.record(pointer.before);
        this.updateAll();
      } else { this.renderInspector(); this.updateRender(); }
      return;
    }
    if (pointer.mode === 'radius') {
      if (pointer.moved && pointer.before) {
        const junction = this.junctionById(pointer.junctionId);
        if (junction) refreshJunctionFacilities(this.project, junction);
        this.record(pointer.before);
      }
      this.renderInspector(); this.updateRender(); return;
    }
    if (pointer.mode === 'structure-handle') {
      if (pointer.moved && pointer.before && pointer.roadId && pointer.structureUnitId && pointer.structureHandleKind) {
        try {
          adjustRoadStructureHandle(this.project, pointer.roadId, pointer.structureUnitId, pointer.structureHandleKind, nearestT(this.project.roads.find(r => r.id === pointer.roadId)!, world).t, true);
          this.refreshInfrastructure(new Set([pointer.roadId]));
          this.record(pointer.before, true); this.updateAll();
          this.toast('已更新结构关键变坡点位置，可撤销。');
        } catch (error) { Object.assign(this.project, pointer.before); this.toast(String(error), true); this.updateAll(); }
      } else { this.renderInspector(); this.updateRender(); }
      return;
    }
    if (pointer.mode === 'elevation-anchor') {
      if (pointer.moved && pointer.before && pointer.roadId) {
        this.refreshInfrastructure(new Set([pointer.roadId]));
        this.record(pointer.before, true); this.updateAll();
        this.toast('已更新高程介入点位置，可撤销。');
      } else { this.renderInspector(); this.updateRender(); }
      return;
    }
    if (pointer.mode === 'grade-transition') {
      if (pointer.moved && pointer.before) {
        this.record(pointer.before); this.updateAll(); this.toast('等级转换点位置已更新，可撤销。');
      } else { this.renderInspector(); this.updateRender(); }
      return;
    }
    if (pointer.mode === 'node' || pointer.mode === 'road') {
      if (pointer.moved && pointer.roadId && pointer.before) {
        const delta = pointer.mode === 'road' ? { dx: world.x - pointer.world.x, dz: world.z - pointer.world.z } : undefined;
        const draggedRoad = this.project.roads.find(r => r.id === pointer.roadId);
        const isEndpointDrag = pointer.mode === 'node' && draggedRoad && pointer.nodeIndex !== undefined
          && (pointer.nodeIndex === 0 || pointer.nodeIndex === draggedRoad.controls.length - 1);
        const draggedSnap = isEndpointDrag && this.snap && (this.snap.kind === 'centerline' || this.snap.kind === 'station' || this.snap.kind === 'junction')
          ? { roadId: pointer.roadId, isStart: pointer.nodeIndex === 0, snap: this.snap }
          : undefined;
        this.detachLocalProjectRefs(new Set([pointer.roadId]), 'geometry');
        this.refreshRoadGeometry(new Set([pointer.roadId]), delta ? new Map([[pointer.roadId, delta]]) : undefined, draggedSnap);
        this.record(pointer.before); this.updateAll();
      }
      else { this.selectedNode = pointer.mode === 'node' ? pointer.nodeIndex : undefined; this.renderInspector(); this.updateRender(); }
      this.snap = undefined; return;
    }
    if (pointer.mode === 'naming') { this.namingDrag = undefined; this.renderInspector(); this.updateRender(); return; }
    if (this.tool === 'nodes' && pointer.roadId && !pointer.moved) {
      const existing = this.selectedRoad();
      if (existing) {
        const near = nearestT(existing, world);
        if (near.distance < roadWidth(existing) / 2 + 6 / Math.max(0.1, this.renderer.scale)) {
          const before = this.captureBefore(new Set([existing.id]), 'geometry');
          const road = this.selectedRoad(); if (!road) return;
          const index = Math.max(1, Math.min(road.controls.length - 1, this.insertControlIndex(road, near.t)));
          road.controls.splice(index, 0, { x: near.point.x, y: 0, z: near.point.z, mode: 'smooth', strength: 0.65 });
          this.selectedNode = index; this.selectedNodeKeys = [{ roadId: road.id, index }];
          this.refreshRoadGeometry(new Set([road.id])); this.record(before); this.updateAll();
          this.toast('已在线段中插入节点，拖动它调整局部走向。');
        }
      }
    }
  }

  private insertControlIndex(road: RoadPath, t: number): number {
    for (let i = 1; i < road.controls.length; i++) {
      if (nearestT(road, road.controls[i]!).t >= t - 1e-6) return i;
    }
    return road.controls.length - 1;
  }
  private addDraftPoint(world: Point, mode: 'corner' | 'smooth', dragDistance = 0, shiftKey = false, altKey = false): void {
    const point = this.updateDrawingCursor(world, shiftKey, altKey), snap = this.snap;
    const last = this.draft.controls[this.draft.controls.length - 1];
    if (last && Math.hypot(last.x - point.x, last.z - point.z) < 1.2) return;
    if (last && shiftKey && !altKey && this.draft.guide) {
      last.mode = 'corner';
      if (this.extend && this.draft.controls.length === 1) {
        this.extend.base[this.extend.end === 'start' ? 0 : this.extend.base.length - 1]!.mode = 'corner';
      }
    }
    this.draft.controls.push({ x: point.x, y: 0, z: point.z, mode, strength: mode === 'smooth' ? Math.max(0.35, Math.min(0.95, 0.45 + Math.abs(dragDistance) / 180)) : 0.65 });
    this.draft.snaps.push(snap); this.draft.cursorMode = mode;
    this.draft.guide = undefined;
    if(this.draft.closing){this.finishDraft();return;}
    this.renderInspector(); this.updateRender();
  }

  private finishDraft(): void {
    if (this.draft.controls.length < 2) { this.toast('至少需要两个道路节点。', true); return; }
    if (this.extend) {
      const before = this.captureBefore(new Set([this.extend.roadId]), 'geometry');
      const extension = this.draft.controls.slice(1);
      if (!extension.length) { this.toast('还没有延伸节点。', true); return; }
      const road = this.project.roads.find(item => item.id === this.extend!.roadId); if (!road) return;
      const oldRoad = structuredClone(road);
      const base = this.extend.base;
      if (this.extend.end === 'start' && road.gradeTransitions?.length) {
        for (const gt of road.gradeTransitions) {
          if (gt.nodeIndex !== undefined) gt.nodeIndex += extension.length;
        }
      }
      road.controls = this.extend.end === 'end' ? [...base, ...extension] : [...extension.slice().reverse(), ...base];
      reconcileRoadElevationAndSectionsAfterExtend(this.project, road, oldRoad, this.extend.end);
      const transitionWarnings = reconcileRoadGradeTransitions(this.project, road);
      reconcileLockedRoadStations(this.project, road);
      this.ensureSnapCrossings(road);
      this.selectedRoadId = road.id; this.selectedRoadIds = new Set([road.id]); this.selectedNodeKeys = []; this.extend = undefined; this.draft = emptyDraft();
      this.refreshCrossings(road.id);
      const affected = new Set<string>([road.id]);
      for (const crossing of this.project.crossings) if (crossing.roadA === road.id) affected.add(crossing.roadB); else if (crossing.roadB === road.id) affected.add(crossing.roadA);
      this.detachLocalProjectRefs(affected, 'geometry');
      this.refreshInfrastructure(affected, false, true);
      this.record(before); this.tool = 'select'; this.updateAll();
      this.toast(transitionWarnings[0] ?? '道路已延伸。', !!transitionWarnings.length); return;
    }
    const before = this.captureBefore(new Set(), 'metadata');
    const preset = ROAD_PRESETS[this.presetId];
    const road: RoadPath = {
      id: this.uid('road'), name: `未命名道路 ${this.project.roads.length + 1}`, namingStatus: 'unnamed', presetId: this.presetId,
      controls: this.draft.controls.map(control => ({ ...control, y: this.drawingHeight ?? 0 })), speedLimit: preset.speed,
      nameRanges: [], speedRanges: [], elevationKeys: [], status: 'draft',
      accessControlled: ['highway', 'expressway', 'ramp'].includes(this.presetId),
      ...(this.presetId === 'highway' ? { tollMode: 'toll' as const } : {}),
      structureRanges: [{ id: this.uid('structure'), start: 0, end: 1, structure: this.drawingStructure ?? 'ground', relativeHeight: this.drawingHeight ?? 0 }],
    };
    setRoadStructure(road,this.drawingStructure === 'sunken' ? 'tunnel' : this.drawingStructure,this.drawingHeight);
    this.project.roads.push(road);
    if ((this.presetId === 'expressway' || this.presetId === 'highway') && this.drawingDivided) {
      try {
        this.ensureWritableProject();
        buildExpressway(this.project,{kind:'mainline',roadId:road.id,structure:this.drawingStructure,height:this.drawingHeight,divided:true,gap:22});
        this.selectedRoadId=road.id;this.selectedRoadIds=new Set([road.id]);this.draft=emptyDraft();this.snap=undefined;
        this.selectedNodeKeys=[];this.selectedNode=undefined;this.tool='select';this.pendingConnection=undefined;
        this.record(before,true);this.updateAll();this.updatePendingBar();this.toast(this.presetId === 'highway' ? '双幅高速公路已创建，可继续设置路线编号与收费属性。' : '双幅快速路已创建，两幅道路均可独立编辑。');
      } catch (error) { Object.assign(this.project,before); this.toast(String(error),true); }
      return;
    }
    const startSnap = this.draft.snaps[0], endSnap = this.draft.snaps[this.draft.snaps.length - 1];
    const alignEndpointToSnap = (ctrlIndex: number, snap: SnapTarget | undefined) => {
      if (!snap || (snap.kind !== 'centerline' && snap.kind !== 'station' && snap.kind !== 'junction' && snap.kind !== 'endpoint')) return;
      const targetRoad = this.project.roads.find(r => r.id === snap.roadId);
      if (!targetRoad) return;
      const ctrl = road.controls[ctrlIndex];
      const tEnd = ctrlIndex === 0 ? 0 : 1;
      if (!ctrl) return;
      const ry = pointOnRoadAt(road, tEnd).y + heightAt(this.project, road, tEnd);
      const ty = pointOnRoadAt(targetRoad, snap.t).y + heightAt(this.project, targetRoad, snap.t);
      if (Math.abs(ry - ty) < 1.2) {
        road.controls[ctrlIndex] = { ...ctrl, x: snap.point.x, z: snap.point.z };
      }
    };
    alignEndpointToSnap(0, startSnap);
    if (road.controls.length > 1) alignEndpointToSnap(road.controls.length - 1, endSnap);
    const detectedCrossings = detectCrossings(this.project, road);
    this.project.crossings = [...this.project.crossings, ...detectedCrossings];
    this.ensureSnapCrossings(road, startSnap, endSnap);
    const seedNew = new Set<string>([road.id]);
    const sectionPartners = new Set<string>([road.id]);
    for (const crossing of this.project.crossings) {
      if (crossing.roadA === road.id) sectionPartners.add(crossing.roadB);
      if (crossing.roadB === road.id) sectionPartners.add(crossing.roadA);
    }
    if (startSnap?.roadId) sectionPartners.add(startSnap.roadId);
    if (endSnap?.roadId) sectionPartners.add(endSnap.roadId);
    this.detachLocalProjectRefs(seedNew, 'geometry');
    rebuildJunctions(this.project, seedNew);
    rebuildEngineering(this.project, sectionPartners);
    rebuildWaterCrossings(this.project, undefined, seedNew);
    syncRoadStructures(this.project, sectionPartners);
    rebuildRoadSections(this.project, sectionPartners);
    this.pendingConnection = undefined;
    const canConnect = (snap: SnapTarget | undefined) => {
      const target = snap && this.project.roads.find(r => r.id === snap.roadId);
      return snap && target && Math.abs(pointOnRoadAt(road,snap===startSnap?0:1).y+heightAt(this.project,road,snap===startSnap?0:1) - pointOnRoadAt(target,snap.t).y - heightAt(this.project,target,snap.t)) < .2;
    };
    if (endSnap?.kind === 'endpoint' && endSnap.end && canConnect(endSnap)) {
      this.pendingConnection = { from: { roadId: road.id, end: 'end' }, to: { roadId: endSnap.roadId, end: endSnap.end }, point: road.controls.at(-1)!, target: endSnap.point };
    } else if (startSnap?.kind === 'endpoint' && startSnap.end && canConnect(startSnap)) {
      this.pendingConnection = { from: { roadId: road.id, end: 'start' }, to: { roadId: startSnap.roadId, end: startSnap.end }, point: road.controls[0]!, target: startSnap.point };
    }
    this.draft = emptyDraft(); this.selectedRoadId = road.id; this.selectedRoadIds = new Set([road.id]); this.selectedNodeKeys = []; this.selectedNode = undefined; this.tool = 'select';
    this.record(before); this.updateAll(); this.updatePendingBar();
    this.toast(this.pendingConnection ? '道路已创建。可确认建立端点连接。' : startSnap?.kind === 'centerline' || endSnap?.kind === 'centerline' ? '道路已创建，中心线吸附已生成相交路口。' : '道路已创建。');
  }

  private ensureSnapCrossings(road: RoadPath, startSnap?: SnapTarget, endSnap?: SnapTarget): void {
    const candidates: Array<{ snap: SnapTarget | undefined; tA: number }> = [
      ...(startSnap !== undefined || endSnap !== undefined
        ? [{ snap: startSnap, tA: 0 }, { snap: endSnap, tA: 1 }]
        : this.draft.snaps.map((snap, idx) => ({ snap, tA: idx === 0 ? 0 : idx === this.draft.snaps.length - 1 ? 1 : nearestT(road, snap?.point ?? road.controls[0]!).t }))),
    ];
    for (const entry of candidates) {
      const snap = entry.snap;
      if (!snap || (snap.kind !== 'centerline' && snap.kind !== 'station' && snap.kind !== 'junction') || snap.roadId === road.id) continue;
      const targetRoad = this.project.roads.find(r => r.id === snap.roadId);
      if (!targetRoad) continue;
      const ry = pointOnRoadAt(road, entry.tA).y + heightAt(this.project, road, entry.tA);
      const ty = pointOnRoadAt(targetRoad, snap.t).y + heightAt(this.project, targetRoad, snap.t);
      if (Math.abs(ry - ty) >= 1.2) continue;

      const partnerIds = new Set<string>([snap.roadId]);
      if (snap.kind === 'junction' && snap.junctionId) {
        const j = this.project.junctions.find(v => v.id === snap.junctionId);
        if (j) for (const rid of j.roadIds) if (rid !== road.id) partnerIds.add(rid);
        const rb = (this.project.roundabouts ?? []).find(v => v.linkedJunctionId === snap.junctionId && !v.locked);
        if (rb && !isHighwayRoad(road, entry.tA) && !rb.roadIds.includes(road.id)) {
          rb.roadIds.push(road.id);
        }
      }

      let matchedExisting = false;
      for (const c of this.project.crossings) {
        if (((c.roadA === road.id && partnerIds.has(c.roadB)) || (c.roadB === road.id && partnerIds.has(c.roadA)))
          && Math.hypot(c.point.x - snap.point.x, c.point.z - snap.point.z) < 8) {
          c.connectionIntent = 'junction-endpoint';
          if (c.relation === 'same') c.decision = 'flat';
          matchedExisting = true;
        }
      }
      if (!matchedExisting) {
        const tA = nearestT(road, snap.point).t;
        this.project.crossings.push({
          id: this.uid('crossing'), roadA: road.id, roadB: snap.roadId,
          point: { ...snap.point, y: pointOnRoadAt(road, tA).y + heightAt(this.project, road, tA) },
          tA, tB: snap.t, relation: 'same', decision: 'flat', clearance: 6, kind: 'same-level',
          connectionIntent: 'junction-endpoint',
        });
      }
    }
  }
  private refreshCrossings(roadId: string): void {
    const previous = this.project.crossings.filter(c => c.roadA === roadId || c.roadB === roadId);
    const others = this.project.crossings.filter(c => c.roadA !== roadId && c.roadB !== roadId);
    const road = this.project.roads.find(item => item.id === roadId);
    if (!road) { this.project.crossings = others; return; }
    const detected = detectCrossings(this.project, road);
    const used = new Set<string>();
    for (const crossing of detected) {
      const otherId = crossing.roadA === roadId ? crossing.roadB : crossing.roadA;
      const old = previous.filter(item => !used.has(item.id) && (item.roadA === otherId || item.roadB === otherId))
        .sort((a, b) => Math.hypot(a.point.x - crossing.point.x, a.point.z - crossing.point.z) - Math.hypot(b.point.x - crossing.point.x, b.point.z - crossing.point.z))[0];
      if (old) {
        used.add(old.id);
        if (old.roadA !== crossing.roadA) {
          [crossing.roadA, crossing.roadB] = [crossing.roadB, crossing.roadA];
          [crossing.tA, crossing.tB] = [crossing.tB, crossing.tA];
        }
        crossing.id = old.id;
        if (old.connectionIntent && !crossing.connectionIntent) crossing.connectionIntent = old.connectionIntent;
        if (old.preferredUpperRoadId) crossing.preferredUpperRoadId = old.preferredUpperRoadId;
        if (old.relation === 'agent') {
          crossing.relation = 'agent'; crossing.kind = 'agent'; crossing.decision = 'agent';
          crossing.clearance = Math.max(crossing.clearance, old.clearance);
          crossing.elevationResolved = crossing.elevationResolved || old.elevationResolved;
        } else if (!old.elevationResolved) {
          crossing.elevationResolved = old.elevationResolved; crossing.relation = old.relation; crossing.kind = old.kind; crossing.clearance = old.clearance; crossing.decision = old.decision;
        } else {
          crossing.decision = crossing.relation === 'same' ? 'flat' : 'separate';
        }
      }
      if (isRoundaboutControlledCrossing(this.project, crossing)) {
        crossing.relation = 'same';
        crossing.kind = 'same-level';
        crossing.decision = 'flat';
        crossing.elevationResolved = false;
        crossing.clearance = 6;
      }
    }
    this.project.crossings = [...others, ...detected];
  }

  private refreshRoadGeometry(roadIds: Set<string>, wholeRoadDeltas?: Map<string, { dx: number; dz: number }>, draggedEndpointSnap?: { roadId: string; isStart: boolean; snap: SnapTarget }, previewOnly = false): void {
    for (const id of syncAssociatedRoads(this.project, roadIds)) roadIds.add(id);
    const transitionWarnings: string[] = [];
    if (!previewOnly) {
      for (const id of roadIds) {
        const road = this.project.roads.find(r => r.id === id);
        if (road) {
          transitionWarnings.push(...reconcileRoadGradeTransitions(this.project, road, wholeRoadDeltas?.get(id)));
          reconcileLockedRoadStations(this.project, road, wholeRoadDeltas?.get(id));
        }
      }
    }
    const affected = new Set(roadIds);
    const collect = () => {
      for (const crossing of this.project.crossings) if (roadIds.has(crossing.roadA) || roadIds.has(crossing.roadB)) {
        affected.add(crossing.roadA); affected.add(crossing.roadB);
      }
      for (const j of this.project.junctions) if (j.roadIds.some(id => roadIds.has(id))) {
        for (const id of j.roadIds) affected.add(id);
      }
    };
    collect();
    this.project.connections = this.project.connections.filter(connection => {
      if (connection.locked || (connection.mainServiceGroupId && this.project.mainServiceConnections?.some(g => g.id === connection.mainServiceGroupId && g.frozen))) {
        return this.project.roads.some(r => r.id === connection.fromRoadId) && this.project.roads.some(r => r.id === connection.toRoadId);
      }
      const a = this.project.roads.find(road => road.id === connection.fromRoadId);
      const b = this.project.roads.find(road => road.id === connection.toRoadId);
      const p = a?.controls[connection.fromEnd === 'start' ? 0 : a.controls.length - 1];
      const q = b?.controls[connection.toEnd === 'start' ? 0 : b.controls.length - 1];
      return p && q && Math.hypot(p.x-q.x,p.y+heightAt(this.project,a!,connection.fromEnd==='start'?0:1)-q.y-heightAt(this.project,b!,connection.toEnd==='start'?0:1),p.z-q.z)<=.2;
    });
    for (const roadId of roadIds) this.refreshCrossings(roadId);
    if (draggedEndpointSnap) {
      const road = this.project.roads.find(r => r.id === draggedEndpointSnap.roadId);
      if (road) this.ensureSnapCrossings(road, draggedEndpointSnap.isStart ? draggedEndpointSnap.snap : undefined, draggedEndpointSnap.isStart ? undefined : draggedEndpointSnap.snap);
    }
    collect();
    this.refreshInfrastructure(affected, !previewOnly, !previewOnly);
    if (!previewOnly) {
      reconcileMainServiceConnectionStates(this.project, affected);
      refreshPlanningAnchors(this.project, affected);
    }
    if (transitionWarnings.length && !this.pointer) this.toast(transitionWarnings[0]!, true);
  }

  private refreshMovedObject(id: string): void {
    const object = this.project.cityObjects.find(o => o.id === id);
    if (object?.type === 'terrain') { this.project.revision++; this.refreshRoadGeometry(new Set(this.project.roads.map(r=>r.id))); }
    else if (object && ['river','lake','railway'].includes(object.type)) { rebuildWaterCrossings(this.project,new Set([id])); rebuildRoadSections(this.project); }
  }

  private syncAfterRoadMutation(
    seedRoadIds: Set<string>,
    kind: 'metadata' | 'speed' | 'median-style' | 'section-geometry' | 'elevation-or-structure' | 'topology-junctions' | 'geometry-or-topology',
    refreshAnchors = false,
    focusRegion?: ScopedFocusRegion,
  ): void {
    if (kind === 'metadata') {
      syncRoadSectionsMetadata(this.project, seedRoadIds);
      if (this.project.namingPaths?.length) refreshNamingPaths(this.project);
      return;
    }
    if (kind === 'speed') {
      syncRoadSectionsMetadata(this.project, seedRoadIds);
      return;
    }
    if (kind === 'median-style') {
      rebuildRoadSections(this.project, seedRoadIds);
      return;
    }
    const associated = syncAssociatedRoads(this.project, new Set(seedRoadIds));
    if (kind === 'section-geometry' || kind === 'topology-junctions') {
      const sectionTargets = kind === 'topology-junctions'
        ? collectRelatedRoadIds(this.project, associated, 0, focusRegion).relatedRoadIds
        : associated;
      rebuildJunctions(this.project, associated, false, undefined, focusRegion);
      rebuildRoadSections(this.project, sectionTargets);
      reconcileMainServiceConnectionStates(this.project, associated);
      if (refreshAnchors) refreshPlanningAnchors(this.project, associated);
      return;
    }
    if (kind === 'elevation-or-structure') {
      rebuildJunctions(this.project, associated, false, undefined, focusRegion);
      rebuildEngineering(this.project, associated);
      rebuildWaterCrossings(this.project, undefined, associated);
      syncRoadStructures(this.project, associated);
      rebuildRoadSections(this.project, associated);
      reconcileMainServiceConnectionStates(this.project, associated);
      if (refreshAnchors) refreshPlanningAnchors(this.project, associated);
      return;
    }
    const sectionTargets = collectRelatedRoadIds(this.project, associated, 0, focusRegion).relatedRoadIds;
    rebuildJunctions(this.project, associated, false, undefined, focusRegion);
    rebuildEngineering(this.project, associated);
    rebuildWaterCrossings(this.project, undefined, associated);
    syncRoadStructures(this.project, associated);
    rebuildRoadSections(this.project, sectionTargets);
    reconcileMainServiceConnectionStates(this.project, associated);
    if (refreshAnchors) refreshPlanningAnchors(this.project, associated);
  }

  private refreshInfrastructure(affected: Set<string>, regenerateLights = true, rebuildSections = true): void {
    rebuildJunctions(this.project, affected);
    rebuildEngineering(this.project, affected);
    rebuildWaterCrossings(this.project, undefined, affected);
    syncRoadStructures(this.project, affected);
    if (regenerateLights) {
      for (const roadId of affected) {
        const road = this.project.roads.find(item => item.id === roadId);
        if (road) regenerateRoadLights(this.project, road, road.lightSpacing ?? 45, road.lightSide ?? 'both');
      }
    }
    if (rebuildSections) rebuildRoadSections(this.project, affected);
  }

  private ensureInfrastructure(project = this.project): boolean {
    ensurePlanningCollections(project);
    const compoundRepaired=project.compoundJunctionVersion!==2;
    if(compoundRepaired){refreshCompoundJunctions(project);project.compoundJunctionVersion=2;}
    if (project.infrastructureVersion === CITYBUILDER_INFRASTRUCTURE_VERSION) {
      let repairedAny = compoundRepaired;
      if (!project.roadSections?.length && project.roads.length) rebuildRoadSections(project);
      // Auto-recover same-level flat crossings whose Junction entity is missing (e.g. from earlier partial rebuilds).
      if (project.crossings.length && project.roads.length) {
        const coveredCrossingIds = new Set<string>();
        for (const j of project.junctions) for (const cid of j.crossingIds) coveredCrossingIds.add(cid);
        const roadById = new Map(project.roads.map(r => [r.id, r]));
        const repairRoadIds = new Set<string>();
        for (const c of project.crossings) {
          if (c.relation !== 'same' || c.decision === 'pending' || coveredCrossingIds.has(c.id)) continue;
          const a = roadById.get(c.roadA), b = roadById.get(c.roadB);
          if (!a || !b) continue;
          const specA = roadSpecAt(a, c.tA), specB = roadSpecAt(b, c.tB);
          if ((!a.serviceRoad && specA.presetId === 'highway' && specA.accessControlled !== false)
            || (!b.serviceRoad && specB.presetId === 'highway' && specB.accessControlled !== false)) continue;
          const yA = pointOnRoadAt(a, c.tA).y + heightAt(project, a, c.tA);
          const yB = pointOnRoadAt(b, c.tB).y + heightAt(project, b, c.tB);
          if (Math.abs(yA - yB) < 1.2) {
            repairRoadIds.add(c.roadA);
            repairRoadIds.add(c.roadB);
          }
        }
        if (repairRoadIds.size) {
          rebuildJunctions(project, repairRoadIds);
          rebuildRoadSections(project, repairRoadIds);
          repairedAny = true;
        }
      }
      // Auto-upgrade saved roundabouts that still carry legacy left/straight entry lane defaults, stale crossroad arrows, or unreconciled crossings/elevation.
      if (project.roundabouts?.length) {
        let rbUpdated = false;
        for (const rb of project.roundabouts) {
          const hasLegacyMov = rb.approaches.some(a => a.incoming && isLegacyDefaultRoundaboutMovements(a.entryLaneMovements));
          const allRightArms = rb.approaches.some(a => a.incoming) && rb.approaches.filter(a => a.incoming).every(a => (a.entryLaneMovements ?? []).every(m => m === 'right'));
          const hasStaleArrow = Boolean(rb.linkedJunctionId) && allRightArms && project.markings.some(
            m => m.junctionId === rb.linkedJunctionId && m.kind === 'arrow' && m.source === 'auto' && m.laneMovement !== 'right',
          );
          const radiusCap = Math.max(42, rb.outerRadius * 1.45);
          const hasUnclaimedCrossing = project.crossings.some(c =>
            rb.roadIds.includes(c.roadA) && rb.roadIds.includes(c.roadB)
            && Math.hypot(c.point.x - rb.center.x, c.point.z - rb.center.z) <= radiusCap
            && (!rb.crossingIds.includes(c.id) || c.relation !== 'same' || c.decision !== 'flat'),
          );
          const elevReport = roundaboutElevationAnalysis(project, rb);
          const staleCenterY = Math.abs((rb.center.y ?? 0) - elevReport.targetY) > 0.15;
          if (hasLegacyMov || hasStaleArrow || hasUnclaimedCrossing || staleCenterY) {
            syncRoundaboutJunction(project, rb);
            rbUpdated = true;
          }
        }
        if (rbUpdated) repairedAny = true;
      }
      return repairedAny;
    }
    if (!project.roads.length) { project.infrastructureVersion = CITYBUILDER_INFRASTRUCTURE_VERSION; return true; }
    const missingJunctions = project.junctions.length === 0 && project.crossings.some(crossing => crossing.relation === 'same');
    rebuildJunctions(project);
    rebuildEngineering(project);
    for (const junction of project.junctions) {
      constrainJunctionMarkings(project, junction);
      syncJunctionSignals(project, junction);
    }
    if (missingJunctions) {
      for (const road of project.roads) regenerateRoadLights(project, road, road.lightSpacing ?? 45, road.lightSide ?? 'both');
    }
    rebuildWaterCrossings(project);
    project.infrastructureVersion = CITYBUILDER_INFRASTRUCTURE_VERSION;
    rebuildRoadSections(project);
    return true;
  }

  private updatePendingBar(): void {
    const bar = this.q<HTMLElement>('#cb-floating');
    if (!this.pendingConnection) { bar.hidden = true; return; }
    bar.hidden = false;
    this.q<HTMLElement>('#cb-floating-text').textContent = `端点已吸附：${this.roadName(this.pendingConnection.to.roadId)} · 是否建立连接？`;
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (this.blockWorkspace || this.blockWorkspaceLoading) return;
    if (this.engineeringReview?.isOpen) return;
    const target = event.target as HTMLElement;
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (!event.repeat) { target?.blur(); void this.save(); }
      return;
    }
    if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
    if (event.key === 'Shift' || event.key === 'Alt') {
      if (this.tool === 'draw' || this.extend) { event.preventDefault(); this.updateDrawingModifiers(event); }
      return;
    }
    if (event.code === 'Space') { this.spaceDown = true; event.preventDefault(); return; }
    if (ctrl && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (this.objectDraft) {
        if (!event.shiftKey) this.objectDraft.points.pop();
        this.objectGuide = undefined; this.snap = undefined;
        this.renderInspector(); this.updateRender(); return;
      }
      if (this.draft.controls.length) {
        if (!event.shiftKey && (!this.extend || this.draft.controls.length > 1)) { this.draft.controls.pop(); this.draft.snaps.pop(); }
        if (this.draft.rawCursor) this.updateDrawingCursor(this.draft.rawCursor, event.shiftKey, event.altKey);
        this.renderInspector(); this.updateRender(); return;
      }
      if (event.shiftKey) this.redo(); else this.undo();
      return;
    }
    if (ctrl && event.key.toLowerCase() === 'y') { event.preventDefault(); this.redo(); return; }
    if (ctrl && event.key.toLowerCase() === 'd') { event.preventDefault(); this.duplicateSelectedRoad(); return; }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      if (this.draft.controls.length && (this.tool === 'draw' || this.extend)) {
        if (!this.extend || this.draft.controls.length > 1) { this.draft.controls.pop(); this.draft.snaps.pop(); }
        if (this.draft.rawCursor) this.updateDrawingCursor(this.draft.rawCursor, event.shiftKey, event.altKey);
        this.renderInspector(); this.updateRender(); return;
      }
      this.deleteSelection(); return;
    }
    if (event.key === 'Enter') {
      if (this.spatialDraft) { event.preventDefault(); this.finishSpatialDraft(); return; }
      if (this.objectDraft) { event.preventDefault(); this.finishObjectDraft(); return; }
      if (this.tool === 'draw' || this.extend) { event.preventDefault(); this.finishDraft(); }
      return;
    }
    if(event.key==='Escape'&&this.engineeringSplitWorkId){this.engineeringSplitWorkId=undefined;event.preventDefault();this.toast('已取消桥隧拆分。');return;}
    if (event.key === 'Escape' && this.structureAdjust) {
      this.structureAdjust = undefined;
      event.preventDefault(); this.renderInspector(); this.updateRender(); this.toast('已退出道路结构拖动调整模式。'); return;
    }
    if (event.key === 'Escape' && (this.gradeTransitionPickRoadId || this.gradeTransitionPreview)) {
      this.gradeTransitionPickRoadId = undefined; this.gradeTransitionHover = undefined; this.gradeTransitionPreview = undefined;
    this.structureAdjust = undefined;
      event.preventDefault(); this.renderInspector(); this.updateRender(); this.toast('已取消等级转换点设置。'); return;
    }
    if (event.key === 'Escape') {
      if (this.pointer) { this.cancelPointer(); this.renderInspector(); return; }
      if (this.spatialDraft || this.spatialMode || this.objectDraft || this.objectMode) { this.cancelObjectTool(); return; }
      if (this.draft.controls.length || this.extend) { this.draft = emptyDraft(); this.extend = undefined; this.snap = undefined; this.renderInspector(); this.updateRender(); }
      else if (this.naming) this.cancelNaming();
      else if (this.pendingConnection) { this.pendingConnection = undefined; this.updatePendingBar(); this.updateRender(); }
      else { this.resetInteraction(); this.renderInspector(); this.updateRender(); }
      return;
    }
    if (event.key.toLowerCase() === 'c') {
      if (this.tool === 'draw' || this.extend) {
        this.drawMode = this.drawMode === 'corner' ? 'smooth' : 'corner'; this.draft.cursorMode = this.drawMode;
        this.toast(this.drawMode === 'smooth' ? '单击节点默认为平滑曲线。' : '单击节点默认为折点。'); this.updateRender();
      } else if (this.selectedNodeKeys.length) {
        const mode = this.project.roads.find(road => road.id === this.selectedNodeKeys[0]!.roadId)?.controls[this.selectedNodeKeys[0]!.index]?.mode === 'smooth' ? 'corner' : 'smooth';
        this.setSelectedNodeMode(mode);
      } else if (this.selectedNode !== undefined) {
        const road = this.selectedRoad();
        if (road?.controls[this.selectedNode]) {
          this.setSelectedNodeMode(road.controls[this.selectedNode]!.mode === 'smooth' ? 'corner' : 'smooth');
        }
      }
      return;
    }
    const keys: Record<string, ToolId> = { v: 'select', r: 'draw', e: 'extend', n: 'nodes', t: 'name', g: 'elevation', j: 'junction' };
    if (keys[event.key.toLowerCase()]) { event.preventDefault(); this.setTool(keys[event.key.toLowerCase()]!); }
  }

  private onClick(event: MouseEvent): void {
    if (this.blockWorkspace || this.blockWorkspaceLoading) return;
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-action],[data-tool],[data-object-tool],[data-road-adjust],[data-road-direction],[data-road-median],[data-junction-lane-cycle],[data-relation],[data-project-load],[data-project-delete]');
    if (!target) return;
    if (target.dataset.roadAdjust) { this.adjustRoadSetting(target.dataset.roadAdjust, Number(target.dataset.delta)); return; }
    if (target.dataset.roadDirection) { this.setRoadDirection(target.dataset.roadDirection as NonNullable<RoadPath['travelDirection']>); return; }
    if (target.dataset.roadMedian) { this.setRoadMedian(target.dataset.roadMedian as MedianType); return; }
    if (target.dataset.junctionLaneCycle) { this.cycleJunctionLane(target.dataset.junctionLaneCycle); return; }
    if (target.dataset.objectTool) { this.startObjectTool(target.dataset.objectTool as CityObjectType, target.dataset.buildingMode === 'area' ? 'area' : 'point'); return; }
    if (target.dataset.tool) { this.setTool(target.dataset.tool as ToolId); return; }
    if (target.dataset.relation) { this.setCrossingRelation(target.dataset.relation as VerticalRelation); return; }
    if (target.dataset.projectLoad) { void this.loadProject(target.dataset.projectLoad); return; }
    if (target.dataset.projectDelete) { void this.deleteProject(target.dataset.projectDelete); return; }
    switch (target.dataset.action) {
      case 'undo': this.undo(); break;
      case 'redo': this.redo(); break;
      case 'save': case 'save-project': void this.save(); break;
      case 'export': case 'city-audit': void this.openCityExportModal(); break;
      case 'export-city-package': void this.downloadCityPackageZip(); break;
      case 'export-raw-json': this.closeModal(); this.exportProject(); break;
      case 'design-principles': this.openDesignPrinciplesModal(); break;
      case 'delegated-region-modal': this.openDelegatedRegionModal(); break;
      case 'delegated-region-delete': {
        if (!target.dataset.id) break;
        const before = cloneProject(this.project);
        this.project.delegatedRegions = (this.project.delegatedRegions ?? []).filter(r => r.id !== target.dataset.id);
        this.record(before); this.updateAll();
        void this.openCityExportModal();
        break;
      }
      case 'road-intent': {
        const mode = target.dataset.mode as PlanningIntentMode | undefined;
        if (!this.selectedRoadId || !mode) break;
        const before = this.captureBefore(new Set([this.selectedRoadId]), 'metadata');
        const road = this.selectedRoad(); if (!road) break;
        road.planningIntent = { ...roadPlanningIntent(road), mode, source: 'user' };
        this.record(before); this.updateAll();
        this.toast(`已将「${roadDisplayName(this.project, road)}」设为${PLANNING_INTENT_LABELS[mode]}。`);
        break;
      }
      case 'object-intent': {
        const object = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
        const mode = target.dataset.mode as PlanningIntentMode | undefined;
        if (!object || !mode) break;
        const before = cloneProject(this.project);
        object.planningIntent = { ...cityObjectPlanningIntent(object), mode, source: 'user' };
        this.record(before); this.updateAll();
        this.toast(`已将「${object.name}」设为${PLANNING_INTENT_LABELS[mode]}。`);
        break;
      }
      case 'crossing-intent': {
        const crossing = this.crossingById(target.dataset.id);
        const mode = target.dataset.mode as PlanningIntentMode | undefined;
        if (!crossing || !mode) break;
        const before = cloneProject(this.project);
        crossing.planningIntent = { ...(crossing.planningIntent ?? {}), mode, source: 'user' };
        this.record(before); this.updateAll();
        break;
      }
      case 'elevation-anchor-add': this.elevationAnchorPick=true;this.toast('点击所选道路添加相对高程锚点。');break;
      case 'elevation-anchor-delete': {const existing=this.selectedRoad();if(!existing||existing.locked)break;const before=this.captureBefore(new Set([existing.id]),'elevation');const road=this.selectedRoad()!;if(road.elevationModel)road.elevationModel.anchors=road.elevationModel.anchors.filter(a=>a.id!==target.dataset.id);this.syncAfterRoadMutation(new Set([road.id]),'elevation-or-structure');this.record(before);this.updateAll();break;}
      case 'crossing-decide': {
        this.selectedCrossingId=target.dataset.id;this.closeModal();this.setCrossingRelation(target.dataset.choice as VerticalRelation);
        const c=this.crossingById(this.selectedCrossingId);
        if(c&&c.relation==='agent'){const region=rectangleRegion({x:c.point.x-150,y:0,z:c.point.z-150},{x:c.point.x+150,y:0,z:c.point.z+150});this.interchange?.open(false,region);}break;
      }
      case 'draw-highway': this.startRoadDrawing('highway'); break;
      case 'draw-expressway': this.startRoadDrawing('expressway'); break;
      case 'road-route-clear': {
        const road = this.selectedRoad(); if (!road) break;
        const before = this.captureBefore(new Set([road.id]), 'metadata');
        try {
          clearRoadRouteCode(this.project, road.id);
          this.syncAfterRoadMutation(new Set([road.id]), 'metadata');
          this.record(before); this.updateAll();
          this.toast('已清除该道路的路线编号。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'road-toll-mode': {
        const road = this.selectedRoad();
        const mode = target.dataset.mode === 'free' ? 'free' : 'toll';
        if (!road) break;
        const before = this.captureBefore(new Set([road.id]), 'metadata');
        try {
          setRoadTollMode(this.project, road.id, { tollMode: mode, propagateToRoute: true });
          this.record(before); this.updateAll();
          this.toast(`已将该高速设为${mode === 'free' ? '免费高速' : '收费高速'}（不影响既有路网与结构）。`);
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'gt-add-toll': {
        const road = this.selectedRoad();
        const gtId = target.dataset.id;
        if (!road || !gtId) break;
        const before = cloneProject(this.project);
        try {
          const plaza = createTollPlaza(this.project, {
            associationKind: 'grade-transition',
            roadId: road.id,
            gradeTransitionId: gtId,
          });
          this.clearSpatialSelections();
          this.selectedTollPlazaId = plaza.id;
          this.selectedRoadId = undefined;
          this.record(before); this.updateAll();
          this.toast(`已在等级转换点旁创建「${plaza.name}」，可拖动位置或调整收费车道数。`);
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'crossing-highway-preset': {
        const crossing = this.crossingById(target.dataset.id);
        const explicitPlanId = target.dataset.planId;
        const kind = target.dataset.kind as HighwayInterchangeConnectorKind | undefined;
        if ((!crossing && !explicitPlanId) || !kind) break;
        const before = cloneProject(this.project);
        try {
          if (crossing) {
            crossing.relation = 'agent'; crossing.decision = 'agent'; crossing.kind = 'agent';
            this.refreshInfrastructure(new Set([crossing.roadA, crossing.roadB]));
          }
          const plan = explicitPlanId
            ? (this.project.interchangePlans ?? []).find(p => p.id === explicitPlanId)
            : crossing ? this.interchange?.ensurePlanForCrossing(crossing) : undefined;
          if (!plan) throw new Error('未能创建立交规划。');
          let rbId: string | undefined;
          if (kind === 'single-trumpet-roundabout' && crossing) {
            const roadA = this.project.roads.find(r => r.id === crossing.roadA);
            const roadB = this.project.roads.find(r => r.id === crossing.roadB);
            const localRoad = roadA && !isHighwayRoad(roadA, crossing.tA) ? roadA : roadB && !isHighwayRoad(roadB, crossing.tB) ? roadB : undefined;
            if (localRoad) {
              const rbCenter = { x: crossing.point.x + 110, y: crossing.point.y, z: crossing.point.z + 90 };
              const rb = createRoundaboutAtPosition(this.project, rbCenter, [localRoad.id], {
                name: `${roadDisplayName(this.project, localRoad)} 衔接环岛`,
                linkedInterchangePlanId: plan.id,
                note: '高速出入口地方道路端环形交叉口（通过连接线接入高速喇叭互通，不直接连接封闭高速主线）',
              });
              rbId = rb.id;
            }
          }
          applyHighwayConnectorPreset(this.project, plan, kind, { crossing, createTollIfPaid: true, roundaboutId: rbId });
          refreshInterchange(this.project, plan);
          this.record(before, true); this.updateAll();
          this.toast(`已应用高速互通方案：${kind === 'highway-highway' ? '高速枢纽互通' : HIGHWAY_CONNECTOR_PRESETS[kind].label}。`);
        } catch (error) {
          Object.assign(this.project, before);
          this.toast(String(error), true);
        }
        break;
      }
      case 'hc-pick-anchor': {
        const planIdVal = target.dataset.planId;
        const role = target.dataset.role as 'highway' | 'local' | 'branch-end' | undefined;
        const crossingId = target.dataset.crossingId;
        if (!planIdVal || !role) break;
        this.highwayConnectorPick = { planId: planIdVal, role, crossingId };
        this.tool = 'select';
        this.updateToolState();
        this.toast(
          role === 'highway'
            ? '请在画布点击高速公路主线位置，设定高速侧喇叭互通位置。'
            : role === 'local'
              ? '请在画布点击普通道路或城市快速路位置，设定地方侧喇叭互通位置。'
              : '请在画布点击您铺设的城市支路末端附近，把高速下拉匝道接入该支路末端。',
        );
        break;
      }
      case 'road-create-highway-interchange': {
        const roadId = target.dataset.roadId ?? this.selectedRoadId;
        const kind = (target.dataset.kind as 'double-trumpet' | 'trumpet-to-branch-end' | undefined) ?? 'trumpet-to-branch-end';
        if (!roadId || !this.project.roads.some(r => r.id === roadId)) break;
        const before = this.captureFullBefore();
        const road = this.project.roads.find(r => r.id === roadId);
        if (!road) break;
        try {
          const midPt = pointOnRoadAt(road, 0.5);
          const reg = rectangleRegion({ x: midPt.x - 240, y: 0, z: midPt.z - 240 }, { x: midPt.x + 240, y: 0, z: midPt.z + 240 });
          const nearbyLocalIds = this.project.roads
            .filter(r => !isHighwayRoad(r) && nearestT(r, midPt).distance < 600)
            .slice(0, 4)
            .map(r => r.id);
          this.project.interchangePlans ??= [];
          let plan = this.project.interchangePlans.find(p => p.highwayConnector && p.roadIds.includes(road.id));
          if (!plan) {
            plan = {
              schemaVersion: 1,
              id: `interchange:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`,
              name: `${roadDisplayName(this.project, road)} 出入口互通`,
              region: reg,
              roadIds: [road.id, ...nearbyLocalIds],
              ports: [], movements: [], nodes: [], edges: [], references: [],
              completion: 'preset',
              note: '',
              taskIds: [],
            };
            this.project.interchangePlans.push(plan);
          }
          applyHighwayConnectorPreset(this.project, plan, kind, {
            highwayAnchor: { roadId: road.id, t: 0.5, point: midPt },
            createTollIfPaid: true,
          });
          refreshInterchange(this.project, plan);
          this.record(before, true); this.updateAll();
          this.toast(`已创建「${HIGHWAY_CONNECTOR_PRESETS[kind].label}」，可在下方点选高速喇叭及地方/支路末端位置。`);
        } catch (error) {
          Object.assign(this.project, before);
          this.toast(String(error), true);
        }
        break;
      }
      case 'roundabout-ring-lanes': {
        const rbId = target.dataset.rbId ?? this.selectedRoundaboutId;
        const lanes = Number(target.dataset.lanes);
        const existingRb = (this.project.roundabouts ?? []).find(r => r.id === rbId);
        if (!existingRb || !Number.isFinite(lanes)) break;
        const before = this.captureBefore(new Set(existingRb.roadIds), 'topology', { point: existingRb.center, radiusMeters: existingRb.outerRadius + 90 });
        const rb = (this.project.roundabouts ?? []).find(r => r.id === rbId);
        if (!rb) break;
        try {
          updateRoundabout(this.project, rb.id, { ringLanes: lanes });
          this.record(before); this.updateAll();
          this.toast(`环道已设为 ${rb.ringLanes} 车道（同步更新内圈/外圈环形轨迹与最小外半径）。`);
        } catch (error) { Object.assign(this.project, before); this.toast(String(error), true); }
        break;
      }
      case 'toll-create-for-crossing': {
        const crossingId = target.dataset.id;
        if (!crossingId || !this.crossingById(crossingId)) break;
        const before = this.captureFullBefore();
        const crossing = this.crossingById(crossingId); if (!crossing) break;
        try {
          const plan = this.interchange?.ensurePlanForCrossing(crossing);
          const roadA = this.project.roads.find(r => r.id === crossing.roadA);
          const roadB = this.project.roads.find(r => r.id === crossing.roadB);
          const hw = (roadA && isHighwayRoad(roadA, crossing.tA)) ? roadA : roadB;
          const plaza = createTollPlaza(this.project, {
            associationKind: 'interchange',
            interchangePlanId: plan?.id,
            roadId: hw?.id,
            crossingId: crossing.id,
            position: { x: crossing.point.x + 55, y: crossing.point.y, z: crossing.point.z + 55 },
          });
          this.record(before); this.updateAll();
          this.toast(`已为该立交规划关联收费站「${plaza.name}」。`);
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'toll-select': {
        const id = target.dataset.id;
        const plaza = (this.project.tollPlazas ?? []).find(p => p.id === id);
        if (!plaza) break;
        this.clearSpatialSelections();
        this.selectedTollPlazaId = plaza.id;
        this.selectedCrossingId = undefined; this.selectedJunctionId = undefined; this.selectedRoadId = undefined;
        this.interchange?.setEmbeddedPlan(undefined);
        this.renderer.focus(plaza.position, Math.max(this.renderer.scale, 1));
        this.updateAll();
        break;
      }
      case 'toll-lock': {
        const plaza = (this.project.tollPlazas ?? []).find(p => p.id === this.selectedTollPlazaId);
        if (!plaza) break;
        const before = cloneProject(this.project);
        updateTollPlaza(this.project, plaza.id, { locked: !plaza.locked });
        this.record(before); this.updateAll();
        break;
      }
      case 'toll-delete': {
        const id = target.dataset.id ?? this.selectedTollPlazaId;
        if (!id) break;
        const before = cloneProject(this.project);
        deleteTollPlaza(this.project, id);
        if (this.selectedTollPlazaId === id) this.selectedTollPlazaId = undefined;
        this.record(before); this.updateAll();
        this.toast('已删除收费站（已保留关联互通与道路转换点）。');
        break;
      }
      case 'roundabout-select': {
        const rb = (this.project.roundabouts ?? []).find(r => r.id === target.dataset.id);
        if (!rb) break;
        this.clearSpatialSelections();
        this.selectedRoundaboutId = rb.id;
        this.selectedJunctionId = rb.linkedJunctionId;
        this.selectedCrossingId = undefined; this.selectedRoadId = undefined;
        this.interchange?.setEmbeddedPlan(undefined);
        this.renderer.focus(rb.center, Math.max(this.renderer.scale, 1));
        this.updateAll();
        break;
      }
      case 'roundabout-create-pick': {
        this.roundaboutCreatePick = true;
        this.tool = 'select';
        this.updateToolState();
        this.toast('请在画布点击环岛中心位置（将自动识别附近非高速道路并创建复合环岛）。');
        break;
      }
      case 'junction-to-roundabout': {
        const junctionId = target.dataset.id ?? this.selectedJunctionId;
        if (!junctionId) break;
        const before = this.captureFullBefore();
        try {
          const rb = convertJunctionToRoundabout(this.project, junctionId);
          this.clearSpatialSelections();
          this.selectedRoundaboutId = rb.id;
          this.selectedJunctionId = rb.linkedJunctionId;
          this.record(before, true); this.updateAll();
          this.toast(`已转换为环形交叉口「${rb.name}」（逆时针通行，支持撤销恢复原路口）。`);
        } catch (error) {
          Object.assign(this.project, before);
          this.toast(String(error), true);
        }
        break;
      }
      case 'roundabout-toggle-movement': {
        const rbId = target.dataset.rbId ?? this.selectedRoundaboutId;
        const movId = target.dataset.movId;
        if (!rbId || !movId) break;
        const before = this.captureFullBefore();
        try {
          toggleRoundaboutMovement(this.project, rbId, movId);
          this.record(before); this.updateAll();
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'roundabout-lock': {
        const rbId = target.dataset.id ?? this.selectedRoundaboutId;
        if (!rbId || !(this.project.roundabouts ?? []).some(r => r.id === rbId)) break;
        const before = this.captureFullBefore();
        const rb = (this.project.roundabouts ?? []).find(r => r.id === rbId); if (!rb) break;
        updateRoundabout(this.project, rb.id, { locked: !rb.locked });
        this.record(before); this.updateAll();
        break;
      }
      case 'roundabout-harmonize-elevation': {
        const rbId = target.dataset.rbId ?? target.dataset.id ?? this.selectedRoundaboutId;
        if (!rbId) break;
        const before = this.captureFullBefore();
        try {
          const report = harmonizeRoundaboutElevation(this.project, rbId);
          this.record(before, true); this.updateAll();
          this.toast(`已统一环岛各接入路衔接高程至 ${report.targetY >= 0 ? '+' : ''}${report.targetY.toFixed(1)}m，并清除内部虚假桥隧冲突。`);
        } catch (error) {
          Object.assign(this.project, before);
          this.toast(String(error), true);
        }
        break;
      }
      case 'roundabout-delete': {
        const rbId = target.dataset.id ?? this.selectedRoundaboutId;
        if (!rbId) break;
        const restoreFlat = target.dataset.restore !== 'false';
        const rbRoadIds = new Set((this.project.roundabouts ?? []).find(r => r.id === rbId)?.roadIds ?? []);
        const before = this.captureFullBefore();
        deleteRoundabout(this.project, rbId, { restoreFlatJunction: restoreFlat });
        this.selectedRoundaboutId = undefined;
        if (!restoreFlat) { this.selectedJunctionId = undefined; this.selectedCrossingId = undefined; }
        else this.syncAfterRoadMutation(rbRoadIds.size ? rbRoadIds : new Set(this.project.roads.map(r => r.id)), 'topology-junctions');
        this.record(before, true); this.updateAll();
        this.toast(restoreFlat ? '已恢复为普通路口（保留全部道路、高程与属性）。' : '已删除环形交叉口（保留全部参与道路）。');
        break;
      }
      case 'draw-ramp': this.interchange?.open(true); break;
      case 'draw-secondary': this.startRoadDrawing('secondary'); break;
      case 'draw-service': this.startRoadDrawing('service'); break;
      case 'quick-service-roads':
      case 'quick-divided-road': {
        const road=this.selectedRoad();if(!road)break;
        const before=cloneProject(this.project), service=target.dataset.action==='quick-service-roads';
        try {
          applyRoadEdit(this.project,{kind:'parallel',roadId:road.id,mode:service?'service':'divided',side:'both',
            offset:service?Math.max(24,roadWidth(road)/2+12):Math.max(22,roadWidth(road)/2+3),presetId:service?'service':'secondary'});
          this.record(before,true);this.updateAll();this.toast(service?'已生成双侧关联辅路，可独立调整。':'已拆为两幅独立道路，原道路属性与高程已保留。');
        } catch(error) {this.toast(String(error),true);}
        break;
      }
      case 'road-convert-to-secondary': {
        const road=this.selectedRoad();if(!road||road.locked)break;
        const before=cloneProject(this.project);
        try {
          convertServiceRoadToIndependent(this.project,road.id,'secondary');
          this.record(before,true);this.updateAll();this.toast('已转为独立城市次干路（撤销可恢复）。');
        } catch(error) {this.toast(String(error),true);}
        break;
      }
      case 'engineering-delete':
      case 'engineering-restore-parts':
      case 'engineering-restore-auto': {
        const before=cloneProject(this.project);try{
          if(target.dataset.action==='engineering-delete')deleteEngineeringRange(this.project,target.dataset.id??'');
          else if(target.dataset.action==='engineering-restore-parts')restoreMergedEngineeringParts(this.project,target.dataset.id??'');
          else if(this.selectedRoadId)restoreAutomaticEngineering(this.project,this.selectedRoadId);
          this.record(before,true);this.updateAll();this.toast('桥隧范围已更新，可撤销。');
        }catch(error){this.toast(String(error),true);}break;
      }
      case 'engineering-split': this.engineeringSplitWorkId=target.dataset.id;this.toast('点击本段桥隧内的道路位置，将工程区段拆为两段。');break;
      case 'merge-engineering': {
        const roadId=this.selectedRoadId;if(!roadId||!target.dataset.id)break;const before=cloneProject(this.project);
        try{mergeEngineeringRanges(this.project,roadId,target.dataset.id,target.dataset.form as 'bridge'|'tunnel'|undefined);this.record(before,true);this.updateAll();this.toast('已合并为连续桥隧区段，可撤销；没有创建 Agent 合并任务。');}catch(error){this.toast(String(error),true);}break;
      }
      case 'struct-merge': {
        const road = this.selectedRoad(); if (!road || !target.dataset.a || !target.dataset.b) break;
        const before = cloneProject(this.project);
        try {
          const kind = target.dataset.kind as 'overpass' | 'underpass' | undefined;
          mergeRoadStructures(this.project, road.id, target.dataset.a, target.dataset.b, kind);
          this.record(before, true); this.updateAll();
          this.toast('已按用户决定合并道路结构并保留全部产生原因，可撤销。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'struct-keep-independent': {
        const road = this.selectedRoad(); if (!road || !target.dataset.a || !target.dataset.b) break;
        const before = cloneProject(this.project);
        try {
          keepRoadStructuresIndependent(this.project, road.id, target.dataset.a, target.dataset.b);
          this.record(before, true); this.updateAll();
          this.toast('已保持两个结构独立并重新协调纵向高程，可撤销。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'struct-delete': {
        const road = this.selectedRoad(); if (!road || !target.dataset.id) break;
        const before = cloneProject(this.project);
        try {
          deleteRoadStructure(this.project, road.id, target.dataset.id);
          this.record(before, true); this.updateAll();
          this.toast('已移除该道路结构并恢复地面高程，可撤销。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'struct-split': {
        const road = this.selectedRoad(); if (!road || !target.dataset.id) break;
        const before = cloneProject(this.project);
        try {
          splitRoadStructure(this.project, road.id, target.dataset.id);
          this.record(before, true); this.updateAll();
          this.toast('已将道路结构拆分为两段独立区段，可撤销。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'struct-restore-merge': {
        const road = this.selectedRoad(); if (!road || !target.dataset.id) break;
        const before = cloneProject(this.project);
        try {
          restoreMergedRoadStructure(this.project, road.id, target.dataset.id);
          this.record(before, true); this.updateAll();
          this.toast('已恢复合并前的两个独立道路结构。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'struct-adjust-toggle': {
        const road = this.selectedRoad(); if (!road) break;
        if (this.structureAdjust?.roadId === road.id) {
          this.structureAdjust = undefined;
          this.renderInspector(); this.updateRender();
          this.toast('已退出道路结构调整模式。');
        } else {
          const firstLocal = (this.project.roadStructures ?? []).find(u => u.roadId === road.id && !isFullSpanBaseUnit(u));
          this.structureAdjust = { roadId: road.id, unitId: firstLocal?.id };
          this.tool = 'select';
          this.updateToolState();
          this.renderInspector(); this.updateRender();
          this.toast('已进入【道路结构调整模式】：可直接拖动起坡点/达高点/降坡起点/落坡点或高程介入锚点。');
        }
        break;
      }
      case 'struct-adjust-unit': {
        const road = this.selectedRoad(); if (!road || !target.dataset.id) break;
        this.structureAdjust = { roadId: road.id, unitId: target.dataset.id };
        this.tool = 'select';
        this.updateToolState();
        this.renderInspector(); this.updateRender();
        this.toast('已选中该结构进入拖动调整模式：可直接在地图拖动其起坡点、达高起点、降坡起点、落坡点。');
        break;
      }
      case 'struct-reset-height': {
        const road = this.selectedRoad(); if (!road || !target.dataset.id) break;
        const before = this.captureBefore(new Set([road.id]), 'elevation');
        try {
          setRoadStructureElevation(this.project, road.id, target.dataset.id, {
            relativeHeight: null,
            transitionLengthMeters: null,
            transitionStartT: null,
            transitionEndT: null,
          });
          this.syncAfterRoadMutation(new Set([road.id]), 'elevation-or-structure');
          this.record(before, true); this.updateAll();
          this.toast('已恢复该道路结构的自动计算高程与顺滑过渡，可撤销。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'road-reset-ground':
      case 'road-reset-ground-full': {
        const road = this.selectedRoad(); if (!road) break;
        const before = this.captureBefore(new Set([road.id]), 'elevation');
        const clearLocalStructures = target.dataset.action === 'road-reset-ground-full';
        try {
          resetRoadBaselineToGround(this.project, road.id, { clearLocalStructures, clearAllAnchors: true });
          this.syncAfterRoadMutation(new Set([road.id]), 'elevation-or-structure');
          this.record(before, true); this.updateAll();
          this.toast(clearLocalStructures
            ? '已全线清除残留高程、锚点、所有结构与交叉隆起并恢复贴地 0m（可撤销）。'
            : '已清理整路基准、控制点 Y 与残留锚点，其余局部立交桥隧已剥离叠加基准（可撤销）。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'road-reset-ground-id': {
        const roadId = target.dataset.roadId;
        if (!roadId) break;
        const before = this.captureBefore(new Set([roadId]), 'elevation');
        try {
          resetRoadBaselineToGround(this.project, roadId, { clearLocalStructures: false, clearAllAnchors: true });
          this.syncAfterRoadMutation(new Set([roadId]), 'elevation-or-structure');
          this.record(before, true); this.updateAll();
          this.toast('已重置该道路底层基准与残留锚点为 0m（保留局部桥隧结构），可撤销。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'scroll-to-structures': {
        this.root.querySelector('[data-road-structure-panel]')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      }
      case 'struct-quick-abs': {
        const road = this.selectedRoad();
        const id = target.dataset.id;
        const absVal = Number(target.dataset.abs);
        if (!road || !id || !Number.isFinite(absVal)) break;
        const before = this.captureBefore(new Set([road.id]), 'elevation');
        try {
          setRoadStructureElevation(this.project, road.id, id, { absoluteY: absVal });
          this.syncAfterRoadMutation(new Set([road.id]), 'elevation-or-structure');
          this.record(before, true); this.updateAll();
          this.toast(`已将该结构绝对标高设为 ${absVal.toFixed(1)} m（可撤销）。`);
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'select-road-structure': {
        const roadId = target.dataset.roadId;
        if (!roadId || !this.project.roads.some(r => r.id === roadId)) break;
        this.planning?.reset();
        this.interchange?.setEmbeddedPlan(undefined);
        this.selectedRoadId = roadId;
        this.selectedRoadIds = new Set([roadId]);
        this.selectedCrossingId = undefined;
        this.selectedJunctionId = undefined;
        this.selectedMarkingId = undefined;
        this.selectedSignalId = undefined;
        this.selectedLightId = undefined;
        this.selectedObjectId = undefined;
        this.selectedFacilityId = undefined;
        this.selectedDevelopmentAreaId = undefined;
        this.selectedBlockIds = new Set();
        this.updateAll();
        this.toast('已切换到道路属性：可在「道路结构」卡片微调起终点、相对高程与过渡长度。');
        break;
      }
      case 'zoom-in': this.renderer.zoomAt(this.canvas.clientWidth / 2, this.canvas.clientHeight / 2, 1.35); this.updateStatus(); this.updateRender(); break;
      case 'zoom-out': this.renderer.zoomAt(this.canvas.clientWidth / 2, this.canvas.clientHeight / 2, 0.74); this.updateStatus(); this.updateRender(); break;
      case 'fit': this.fitProject(); break;
      case 'blank': this.renderer.focus({ x: this.project.origin.x, y: 0, z: this.project.origin.z }, Math.min(1.4, this.renderer.scale || 1)); this.updateStatus(); this.updateRender(); break;
      case 'project': this.projectPanelOpen = !this.projectPanelOpen; this.q<HTMLElement>('#cb-project-panel').hidden = !this.projectPanelOpen; this.updateLayers(); break;
      case 'objects': this.objectPanelOpen = !this.objectPanelOpen; this.q<HTMLElement>('#cb-object-panel').hidden = !this.objectPanelOpen; break;
      case 'object-cancel': this.cancelObjectTool(); break;
      case 'facility-create-modal': this.openFacilityCreateModal(); break;
      case 'devarea-create-modal': this.openDevAreaCreateModal(); break;
      case 'block-workspace':
      case 'blocks-detect':
      case 'blocks-select-contiguous':
      case 'blocks-clear-plan':
      case 'blocks-resolve-keep':
      case 'blocks-resolve-accept':
      case 'switch-to-block-batch': void this.openBlockWorkspace(); break;
      case 'facility-focus': {
        const f = (this.project.cityFacilities ?? []).find(item => item.id === target.dataset.id);
        if (!f) break;
        this.clearSpatialSelections(); this.selectedObjectId = undefined; this.selectedRoadId = undefined; this.selectedRoadIds.clear();
        this.selectedFacilityId = f.id; this.selectedFacilityIds = new Set([f.id]);
        this.renderer.fit(f.region, 110); this.closeModal(); this.renderInspector(); this.updateRender();
        break;
      }
      case 'facility-intent': {
        const f = (this.project.cityFacilities ?? []).find(item => item.id === this.selectedFacilityId);
        if (!f || f.locked) break;
        const before = cloneProject(this.project);
        f.planningIntent = { ...facilityPlanningIntent(f), mode: target.dataset.mode as PlanningIntentMode, source: 'user' };
        this.record(before); this.updateAll();
        break;
      }
      case 'facility-toggle-geometry': {
        const f = (this.project.cityFacilities ?? []).find(item => item.id === this.selectedFacilityId);
        if (!f) break;
        const before = cloneProject(this.project);
        try {
          const nextMode = f.geometryMode === 'point' ? 'area' : 'point';
          convertFacilityGeometryMode(f, nextMode);
          this.record(before); this.updateAll();
          this.toast(`已无损切换为「${nextMode === 'area' ? '区域表达' : '点位表达'}」（原始坐标与数据均保留，可随时切回）。`);
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'facility-duplicate': {
        const f = (this.project.cityFacilities ?? []).find(item => item.id === this.selectedFacilityId);
        if (!f) break;
        const before = cloneProject(this.project);
        const copy = structuredClone(f);
        copy.id = this.uid('facility');
        copy.name = `${f.name} 副本`;
        copy.locked = false;
        copy.geometry.points = copy.geometry.points.map(p => ({ x: p.x + 35, y: p.y ?? 0, z: p.z + 35 }));
        copy.region = facilityBounds(copy);
        copy.createdAt = copy.updatedAt = new Date().toISOString();
        this.project.cityFacilities ??= [];
        this.project.cityFacilities.push(copy);
        this.selectedFacilityId = copy.id; this.selectedFacilityIds = new Set([copy.id]);
        this.record(before); this.updateAll();
        this.toast(`已复制设施「${copy.name}」。`);
        break;
      }
      case 'facility-lock': {
        const f = (this.project.cityFacilities ?? []).find(item => item.id === this.selectedFacilityId);
        if (!f) break;
        const before = cloneProject(this.project);
        f.locked = !f.locked; f.updatedAt = new Date().toISOString();
        this.record(before); this.updateAll();
        break;
      }
      case 'facility-delete': this.deleteSelectedCityFacility(); break;
      case 'devarea-focus': {
        const a = (this.project.developmentAreas ?? []).find(item => item.id === target.dataset.id);
        if (!a) break;
        this.clearSpatialSelections(); this.selectedObjectId = undefined; this.selectedRoadId = undefined; this.selectedRoadIds.clear();
        this.selectedDevelopmentAreaId = a.id;
        this.renderer.fit(a.region, 110); this.closeModal(); this.renderInspector(); this.updateRender();
        break;
      }
      case 'devarea-intent': {
        const a = (this.project.developmentAreas ?? []).find(item => item.id === this.selectedDevelopmentAreaId);
        if (!a || a.locked) break;
        const before = cloneProject(this.project);
        a.planningIntent = { ...developmentAreaPlanningIntent(a), mode: target.dataset.mode as PlanningIntentMode, source: 'user' };
        this.record(before); this.updateAll();
        break;
      }
      case 'devarea-duplicate': {
        const a = (this.project.developmentAreas ?? []).find(item => item.id === this.selectedDevelopmentAreaId);
        if (!a) break;
        const before = cloneProject(this.project);
        const copy = structuredClone(a);
        copy.id = this.uid('devarea'); copy.name = `${a.name} 副本`; copy.locked = false; copy.blockIds = undefined;
        copy.boundary = copy.boundary.map(p => ({ x: p.x + 50, y: p.y ?? 0, z: p.z + 50 }));
        copy.region = { minX: a.region.minX + 50, maxX: a.region.maxX + 50, minZ: a.region.minZ + 50, maxZ: a.region.maxZ + 50 };
        copy.createdAt = copy.updatedAt = new Date().toISOString();
        this.project.developmentAreas ??= [];
        this.project.developmentAreas.push(copy);
        this.selectedDevelopmentAreaId = copy.id;
        this.record(before); this.updateAll();
        break;
      }
      case 'devarea-lock': {
        const a = (this.project.developmentAreas ?? []).find(item => item.id === this.selectedDevelopmentAreaId);
        if (!a) break;
        const before = cloneProject(this.project);
        a.locked = !a.locked; a.updatedAt = new Date().toISOString();
        this.record(before); this.updateAll();
        break;
      }
      case 'devarea-delete': this.deleteSelectedDevelopmentArea(); break;
      case 'legacy-confirm-facility': {
        const objId = target.dataset.id ?? '';
        const before = cloneProject(this.project);
        try {
          const f = confirmLegacyObjectAsFacility(this.project, objId, 'custom', '其他城市设施');
          this.selectedObjectId = undefined; this.selectedObjectIds.delete(objId);
          this.selectedFacilityId = f.id; this.selectedFacilityIds = new Set([f.id]);
          this.record(before); this.updateAll(); this.closeModal();
          this.toast(`已确认为城市设施「${f.name}」，可选择具体设施类别。`);
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'legacy-confirm-area': {
        const objId = target.dataset.id ?? '';
        const before = cloneProject(this.project);
        try {
          const area = confirmLegacyObjectAsDevelopmentArea(this.project, objId, 'public-mixed', '混合功能区');
          this.selectedObjectId = undefined; this.selectedObjectIds.delete(objId);
          this.selectedDevelopmentAreaId = area.id;
          this.record(before); this.updateAll(); this.closeModal();
          this.toast(`已确认为城市开发区「${area.name}」，可细化用地性质。`);
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'legacy-rollback-spatial': {
        const before = cloneProject(this.project);
        const restored = rollbackSpatialPlanningMigration(this.project);
        if (restored > 0) {
          this.clearSpatialSelections();
          this.record(before); this.updateAll(); this.closeModal();
          this.toast(`已回退并恢复 ${restored} 个旧版建筑/地标对象（撤销可返回新版）。`);
        } else {
          this.toast('当前没有可回退的旧版迁移备份。');
        }
        break;
      }
      case 'object-list': this.openObjectList(); break;
      case 'object-focus': this.focusObject(target.dataset.id ?? ''); break;
      case 'object-task': this.openTaskForSelection(); break;
      case 'object-lock': this.toggleObjectLock(); break;
      case 'object-delete': this.deleteSelectedObject(); break;
      case 'river-branch': this.startRiverBranch(); break;
      case 'river-extend': this.startRiverExtend(); break;
      case 'river-width-delete': this.deleteRiverWidth(Number(target.dataset.t)); break;
      case 'constraint-delete': this.deleteConstraint(target.dataset.id ?? ''); break;
      case 'tasks': this.openTaskPanel(); break;
      case 'task-create-selection': this.createTaskFromSelection(); break;
      case 'task-create-city': this.createTaskForCity(); break;
      case 'task-create-view': this.createTaskForView(); break;
      case 'task-export': void this.exportTaskPackage(target.dataset.taskId ?? ''); break;
      case 'task-import-result': this.pendingResultTaskId = target.dataset.taskId; this.q<HTMLInputElement>('#cb-agent-import').click(); break;
      case 'task-review': this.openTaskReview(target.dataset.taskId ?? ''); break;
      case 'task-locate': this.locateTask(target.dataset.taskId ?? ''); break;
      case 'task-delete': this.deleteTask(target.dataset.taskId ?? '',true); break;
      case 'task-refresh': this.refreshTaskVersion(target.dataset.taskId ?? ''); break;
      case 'agent-accept': this.acceptAgentChanges(); break;
      case 'agent-reject': this.rejectAgentChanges(); break;
      case 'agent-revise': this.requestAgentRevision(); break;
      case 'new-project': void this.newProject(); break;
      case 'duplicate-project': void this.duplicateProject(); break;
      case 'open-project': void this.openProjectDialog(); break;
      case 'import-project': this.q<HTMLInputElement>('#cb-import').click(); break;
      case 'delete-selected': this.deleteSelection(); break;
      case 'start-draw': this.setTool('draw'); break;
      case 'duplicate-road': this.duplicateSelectedRoad(); break;
      case 'delete-road': this.deleteSelectedRoad(); break;
      case 'engineering-protocol': void this.engineeringReview?.open(this.planning?.engineeringSelection()); break;
      case 'road-lock': this.toggleRoadLock(); break;
      case 'node-corner': this.setSelectedNodeMode('corner'); break;
      case 'node-smooth': this.setSelectedNodeMode('smooth'); break;
      case 'road-constraint-delete': this.deleteRoadConstraint(target.dataset.id ?? ''); break;
      case 'junction-lock': this.toggleJunctionLock(); break;
      case 'start-naming': if (this.selectedRoadId) this.beginNaming(this.selectedRoadId); break;
      case 'naming-remove': case 'naming-split': case 'naming-merge': {
        if (!this.naming?.pathId) { this.toast('请先应用命名范围，再调整其组织关系。', true); break; }
        const before=cloneProject(this.project), pathId=this.naming.pathId;
        try {
          if(target.dataset.action==='naming-remove') removeNamingPath(this.project,pathId);
          else if(target.dataset.action==='naming-merge') mergeSameNamePaths(this.project,pathId);
          else { const step=this.naming.steps[Math.floor(this.naming.steps.length/2)]!; splitNamingPath(this.project,pathId,{roadId:step.roadId,t:(step.start+step.end)/2}); }
          this.naming=undefined;this.tool='select';this.record(before);this.updateAll();
        } catch(error) { this.project=before;this.toast(String(error),true); } break;
      }
      case 'naming-anchor-remove': {
        if (this.naming) { const anchors = this.naming.anchors.filter((_, i) => i !== Number(target.dataset.index)); try { this.naming.steps = namingSteps(this.project, anchors); this.naming.anchors = anchors; this.renderInspector(); this.updateRender(); } catch (error) { this.toast(String(error), true); } } break;
      }
      case 'naming-cancel': this.cancelNaming(); break;
      case 'naming-apply-whole': this.applyNaming(true); break;
      case 'naming-apply-range': this.applyNaming(false); break;
      case 'name-range-delete': this.deleteNameRange(target.dataset.id ?? ''); break;
      case 'speed-range-delete': this.deleteSpeedRange(target.dataset.id ?? ''); break;
      case 'elevation-key-delete': this.deleteElevationKey(target.dataset.id ?? ''); break;
      case 'struct-toggle-lock': {
        const road = this.selectedRoad(); if (!road || !target.dataset.id) break;
        const before = cloneProject(this.project);
        try {
          const unit = toggleStructureStationLock(this.project, road.id, target.dataset.id);
          this.record(before, true); this.updateAll();
          this.toast(unit.locked ? '已锁定该结构在道路上的绝对位置，后续延长道路不会偏移。' : '已解锁该结构位置，可重新按比例调整。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'name-range-toggle-lock':
      case 'speed-range-toggle-lock':
      case 'spec-toggle-lock': {
        const road = this.selectedRoad(); if (!road || !target.dataset.id) break;
        const field = target.dataset.action === 'name-range-toggle-lock' ? 'nameRanges'
          : target.dataset.action === 'speed-range-toggle-lock' ? 'speedRanges' : 'sectionSpecs';
        const before = cloneProject(this.project);
        const locked = toggleRangeStationLock(this.project, road.id, field, target.dataset.id);
        this.record(before, true); this.updateAll();
        this.toast(locked ? '已锁定该区段的绝对道路位置。' : '已解锁该区段位置。');
        break;
      }
      case 'elevation-anchor-toggle-lock': {
        const road = this.selectedRoad(); if (!road || !target.dataset.id) break;
        const before = cloneProject(this.project);
        const locked = toggleElevationPointLock(this.project, road.id, 'anchor', target.dataset.id);
        this.record(before, true); this.updateAll();
        this.toast(locked ? '已锁定高程锚点在道路上的绝对位置。' : '已解锁高程锚点位置。');
        break;
      }
      case 'restore-pending-flat': {
        const before = this.captureFullBefore();
        const affected = new Set<string>();
        const roadById = new Map(this.project.roads.map(r => [r.id, r]));
        for (const c of this.project.crossings) {
          if (c.relation !== 'same' || c.decision !== 'pending') continue;
          const a = roadById.get(c.roadA), b = roadById.get(c.roadB);
          if (!a || !b || isHighwayRoad(a, c.tA) || isHighwayRoad(b, c.tB)) continue;
          const yA = pointOnRoadAt(a, c.tA).y + heightAt(this.project, a, c.tA);
          const yB = pointOnRoadAt(b, c.tB).y + heightAt(this.project, b, c.tB);
          if (Math.abs(yA - yB) >= 1.2) continue;
          c.decision = 'flat';
          c.kind = 'same-level';
          affected.add(c.roadA);
          affected.add(c.roadB);
        }
        if (affected.size) {
          this.syncAfterRoadMutation(affected, 'topology-junctions');
          this.record(before);
          this.updateAll();
          this.toast('已将同高程未建立交汇全部恢复为平交路口（可撤销）。');
        } else {
          this.toast('没有需要恢复的同高程待定交叉。');
        }
        break;
      }
      case 'focus-crossing': if (target.dataset.id) { const crossing = this.crossingById(target.dataset.id); if (crossing) { this.selectedCrossingId = crossing.id; this.selectedJunctionId = this.project.junctions.find(j => j.crossingIds.includes(crossing.id))?.id; this.selectedRoadId = undefined; this.renderer.focus(crossing.point, Math.max(this.renderer.scale, 1)); this.updateStatus(); this.renderInspector(); this.updateRender(); } } break;
      case 'pending-connect': this.confirmPendingConnection(); break;
      case 'pending-skip': this.pendingConnection = undefined; this.updatePendingBar(); this.updateRender(); break;
      case 'modal-close': this.closeModal(); break;
      case 'junction-regenerate': this.regenerateJunction(false); break;
      case 'junction-restore': this.regenerateJunction(true); break;
      case 'junction-agent': this.toggleJunctionAgent(); break;
      case 'junction-lanes-reset': this.resetJunctionLanes(); break;
      case 'junction-preset-all': this.applyPresetToAllJunctions(); break;
      case 'junction-timing-auto': {
        if (!this.selectedJunctionId) break;
        const before = this.captureFullBefore();
        const junction = this.junctionById(this.selectedJunctionId);
        if (!junction || junction.locked || junction.agentTask) break;
        const config = signalConfigOf(junction.signalConfig);
        config.timings = []; config.yellowSeconds = 3; config.timingScale = 1; config.allRedSeconds = 1; config.countdown = true; junction.signalConfig = config;
        syncJunctionSignals(this.project, junction); this.record(before); this.updateAll(); break;
      }
      case 'junction-add-marking': this.addMarking(); break;
      case 'engineering-agent': this.toggleEngineeringAgent(); break;
      case 'marking-rotate-left': this.rotateFacility('marking', -Math.PI / 12); break;
      case 'marking-rotate-right': this.rotateFacility('marking', Math.PI / 12); break;
      case 'marking-delete': this.deleteFacility('marking'); break;
      case 'signal-rotate-left': this.rotateFacility('signal', -Math.PI / 12); break;
      case 'signal-rotate-right': this.rotateFacility('signal', Math.PI / 12); break;
      case 'signal-toggle-group': this.toggleSignalGroup(); break;
      case 'signal-junction-settings': {
        const signal = this.project.signals.find(item => item.id === this.selectedSignalId);
        if (signal) { this.selectedJunctionId = signal.junctionId; this.selectedSignalId = undefined; this.renderInspector(); this.updateRender(); }
        break;
      }
      case 'signal-delete': this.deleteFacility('signal'); break;
      case 'light-rotate-left': this.rotateFacility('light', -Math.PI / 12); break;
      case 'light-rotate-right': this.rotateFacility('light', Math.PI / 12); break;
      case 'light-delete': this.deleteFacility('light'); break;
      case 'road-lights-left': this.setRoadLights('left'); break;
      case 'road-lights-right': this.setRoadLights('right'); break;
      case 'road-lights-both': this.setRoadLights('both'); break;
      case 'road-lights-regenerate': this.setRoadLights(this.selectedRoad()?.lightSide ?? 'both'); break;
      case 'road-lights-clear': this.clearRoadLights(); break;
      case 'start-grade-transition': {
        const road = this.selectedRoad(); if (!road || road.locked) break;
        this.gradeTransitionPreview = undefined; this.gradeTransitionPickRoadId = road.id; this.gradeTransitionHover = undefined;
        this.toast('请在道路中心线或已有节点上点击放置等级转换点（Esc 取消）。');
        this.renderInspector(); this.updateRender(); break;
      }
      case 'cancel-grade-transition': {
        this.gradeTransitionPickRoadId = undefined; this.gradeTransitionHover = undefined; this.gradeTransitionPreview = undefined;
    this.structureAdjust = undefined;
        this.renderInspector(); this.updateRender(); break;
      }
      case 'grade-transition-side': {
        if (this.gradeTransitionPreview && (target.dataset.side === 'after' || target.dataset.side === 'before')) {
          this.gradeTransitionPreview.upgradedSide = target.dataset.side;
          this.renderInspector(); this.updateRender();
        }
        break;
      }
      case 'confirm-grade-transition': {
        const preview = this.gradeTransitionPreview; if (!preview) break;
        const before = this.captureFullBefore();
        try {
          const { transition } = placeGradeTransition(this.project, preview);
          this.gradeTransitionPreview = undefined; this.gradeTransitionPickRoadId = undefined; this.gradeTransitionHover = undefined;
          this.selectedTransitionId = transition.id;
          const road = this.project.roads.find(r => r.id === preview.roadId);
          const upgradedSpec = road?.sectionSpecs?.find(s => preview.upgradedSide === 'after' ? Math.abs(s.start - transition.t) < 1e-6 : Math.abs(s.end - transition.t) < 1e-6);
          this.selectedSectionSpecId = upgradedSpec?.id;
          this.record(before, true); this.updateAll();
          this.toast('已写入规划层（已保留原道路名称、车道和限速，可在下方“道路属性区段”分别编辑前后区段）。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'flip-grade-transition': {
        if (!this.selectedRoadId || !target.dataset.id) break;
        const before = this.captureFullBefore();
        const road = this.selectedRoad(); if (!road) break;
        try {
          flipGradeTransitionSide(this.project, road.id, target.dataset.id);
          this.selectedTransitionId = target.dataset.id;
          this.record(before, true); this.updateAll(); this.toast('已切换转换点前后侧等级，可撤销。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'delete-grade-transition': {
        if (!this.selectedRoadId || !target.dataset.id) break;
        const before = this.captureFullBefore();
        const road = this.selectedRoad(); if (!road) break;
        try {
          removeGradeTransition(this.project, road.id, target.dataset.id);
          if (this.selectedTransitionId === target.dataset.id) this.selectedTransitionId = undefined;
          if (!road.sectionSpecs?.some(s => s.id === this.selectedSectionSpecId)) this.selectedSectionSpecId = undefined;
          this.record(before, true); this.updateAll(); this.toast('已删除等级转换点并恢复区段属性，可撤销。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'focus-grade-transition': {
        const road = this.selectedRoad(), gt = road?.gradeTransitions?.find(item => item.id === target.dataset.id);
        if (road && gt) {
          this.selectedTransitionId = gt.id;
          this.renderer.focus(pointOnRoadAt(road, gt.t), Math.max(this.renderer.scale, 1));
          this.updateStatus(); this.renderInspector(); this.updateRender();
        }
        break;
      }
      case 'select-section-spec': {
        const road = this.selectedRoad();
        if (road && target.dataset.id && road.sectionSpecs?.some(s => s.id === target.dataset.id)) {
          this.selectedSectionSpecId = this.selectedSectionSpecId === target.dataset.id ? undefined : target.dataset.id;
          this.renderInspector(); this.updateRender();
        }
        break;
      }
      case 'section-apply-expressway-preset': {
        if (!this.selectedRoadId || !target.dataset.id) break;
        const before = this.captureFullBefore();
        const road = this.selectedRoad(); if (!road) break;
        try {
          applyExpresswaySectionPreset(this.project, road.id, target.dataset.id, target.dataset.updateSpeed === 'yes');
          this.record(before, true); this.updateAll();
          this.toast(target.dataset.updateSpeed === 'yes' ? '已调整该区段为预设断面与限速。' : '已调整该区段为预设断面（原限速已保留）。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'section-make-divided': {
        if (!this.selectedRoadId || !target.dataset.id) break;
        const before = this.captureFullBefore();
        const road = this.selectedRoad(); if (!road) break;
        try {
          convertSectionToDivided(this.project, road.id, target.dataset.id);
          this.record(before, true); this.updateAll();
          this.toast('已将该区段改为双幅分离并保留原道路连续性。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'section-add-service': {
        if (!this.selectedRoadId || !target.dataset.id) break;
        const side = (target.dataset.side as 'left' | 'right' | 'both') ?? 'both';
        const before = this.captureFullBefore();
        const road = this.selectedRoad(); if (!road) break;
        try {
          addSectionServiceRoads(this.project, road.id, target.dataset.id, side);
          this.record(before, true); this.updateAll();
          this.toast('已为该区段生成辅路，可独立编辑。');
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'unify-whole-road': {
        const road = this.selectedRoad();
        if (road && !road.locked) this.openUnifyRoadModal(road.id);
        break;
      }
      case 'confirm-unify-road': {
        if (target.dataset.id) this.confirmUnifyWholeRoad(target.dataset.id);
        break;
      }
      case 'crossing-set-upper': {
        if (target.dataset.id && target.dataset.upper) this.setCrossingUpperRoad(target.dataset.id, target.dataset.upper);
        break;
      }
      case 'crossing-separation-style': {
        const crossing = this.crossingById(target.dataset.id);
        const style = target.dataset.style === 'under' ? 'under' : 'over';
        if (crossing) {
          const layers = resolveCrossingLayers(this.project, crossing);
          this.setCrossingUpperRoad(crossing.id, layers.upperRoad?.id ?? crossing.roadA, style);
        }
        break;
      }
      case 'crossing-mode': {
        if (target.dataset.id && target.dataset.mode) this.setCrossingUnifiedMode(target.dataset.id, target.dataset.mode as 'unconnected' | 'same' | 'separate' | 'agent');
        break;
      }
      case 'crossing-local-separate': {
        const existing = this.crossingById(target.dataset.id);
        const strategy = target.dataset.strategy as LocalCrossingSeparationStrategy | undefined;
        if (!existing || !strategy) break;
        const affected = new Set([existing.roadA, existing.roadB]);
        const focus: ScopedFocusRegion = { point: existing.point, radiusMeters: 90 };
        const before = this.captureBefore(affected, 'elevation', focus);
        const crossing = this.crossingById(existing.id); if (!crossing) break;
        try {
          const res = applyLocalCrossingSeparation(this.project, crossing, {
            strategy,
            upperRoadId: target.dataset.upper,
            clearance: Number(target.dataset.clearance) || Math.max(6, crossing.clearance || 6.5),
            preserveAgentMode: crossing.relation === 'agent',
          });
          this.syncAfterRoadMutation(affected, 'elevation-or-structure', false, focus);
          this.record(before);
          this.updateAll();
          this.toast(`已完成此处局部错层（净高差 ΔH ${res.delta.toFixed(1)} m，其余路段高程已保留）。`);
        } catch (error) { this.toast(String(error), true); }
        break;
      }
      case 'select-road-by-id': {
        const road = this.project.roads.find(r => r.id === target.dataset.id);
        if (road) {
          this.selectedRoadId = road.id; this.selectedCrossingId = undefined; this.selectedJunctionId = undefined;
          this.interchange?.setEmbeddedPlan(undefined);
          this.renderInspector(); this.updateRender();
        }
        break;
      }
      default: break;
    }
  }

  private onChange(event: Event): void {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    if (target.id === 'cb-drawing-angle') {
      const step = Number(target.value);
      if (![0, 15, 30, 45, 90].includes(step)) return;
      this.drawingAngleStep = step;
      if (this.draft.rawCursor) this.updateDrawingCursor(this.draft.rawCursor);
      this.updateRender(); return;
    }
    if (target.id === 'cb-agent-import') {
      const file = (target as HTMLInputElement).files?.[0];
      if (file) {
        const task = this.project.agentTasks.find(task => task.id === this.pendingResultTaskId);
        if (task?.scope && this.planning) { this.pendingResultTaskId = undefined; this.closeModal(); void this.planning.importPatch(file, task.id); } else void this.importAgentResult(file);
      }
      (target as HTMLInputElement).value = '';
      return;
    }
    if (target.dataset.changeId !== undefined && this.agentPreview) {
      if ((target as HTMLInputElement).checked) this.agentPreview.selected.add(target.dataset.changeId);
      else this.agentPreview.selected.delete(target.dataset.changeId);
      this.updateRender(); return;
    }
    if (target.id === 'cb-drawing-divided') { this.drawingDivided = (target as HTMLInputElement).checked; this.updateRender(); return; }
    if(target.dataset.roadStructure!==undefined||target.dataset.roadReferenceHeight!==undefined||target.dataset.elevationAnchor!==undefined){
      const existing=this.selectedRoad();if(!existing||existing.locked)return;
      const before=this.captureBefore(new Set([existing.id]),'elevation');
      const road=this.selectedRoad();if(!road)return;
      let resetGround = false;
      if(target.dataset.roadStructure!==undefined){
        const nextStructure = target.value as 'ground'|'elevated'|'tunnel';
        resetGround = nextStructure === 'ground';
        setRoadStructure(road, nextStructure, undefined, resetGround);
      }
      else if(target.dataset.roadReferenceHeight!==undefined){
        const value=Number(target.value);if(!Number.isFinite(value)||Math.abs(value)>200)return;
        const nextStructure = Math.abs(value) < 0.05 && (road.elevationModel?.structure ?? 'ground') === 'ground' ? 'ground' : (road.elevationModel?.structure ?? 'elevated');
        resetGround = nextStructure === 'ground' && Math.abs(value) < 0.05;
        setRoadStructure(road, nextStructure, value, resetGround);
      }
      else {const anchor=road.elevationModel?.anchors.find(a=>a.id===target.dataset.elevationAnchor);if(anchor)anchor.height=Number(target.value);}
      if (target.dataset.elevationAnchor === undefined) {
        syncRoadBaselineFromElevationModel(this.project, road.id, { resetUnlockedAnchorsWhenGround: resetGround });
      }
      this.syncAfterRoadMutation(new Set([road.id]),'elevation-or-structure',true);this.record(before);this.updateAll();return;
    }
    if(target.dataset.terrainElevation!==undefined){const object=this.project.cityObjects.find(o=>o.id===this.selectedObjectId),value=Number(target.value);if(!object||object.locked||!Number.isFinite(value))return;const before=cloneProject(this.project);object.terrainElevation=value;this.project.revision++;this.refreshRoadGeometry(new Set(this.project.roads.map(r=>r.id)));this.record(before,true);this.updateAll();return;}
    if(target.dataset.crossingChoice!==undefined){
      const id=target.dataset.crossingChoice;
      if(target.value==='unconnected')this.leaveCrossingUnconnected(id);
      else if(target.value==='separate'){
        const crossing=this.crossingById(id);
        if(crossing){const layers=resolveCrossingLayers(this.project,crossing);this.setCrossingUpperRoad(id,layers.upperRoad?.id??crossing.roadA);}
      }
      else this.setCrossingRelation(target.value as VerticalRelation,id);
      return;
    }
    if (target.dataset.crossingRoadHeight !== undefined) {
      const road = this.project.roads.find(r => r.id === target.dataset.crossingRoadHeight);
      const value = Number(target.value);
      if (!road || road.locked || !Number.isFinite(value) || Math.abs(value) > 200) return;
      const before = this.captureBefore(new Set([road.id]), 'elevation');
      const nextStructure = value > 0.2 ? 'elevated' : value < -0.2 ? 'tunnel' : 'ground';
      setRoadStructure(road, nextStructure, value, nextStructure === 'ground');
      syncRoadBaselineFromElevationModel(this.project, road.id, { resetUnlockedAnchorsWhenGround: nextStructure === 'ground' });
      this.syncAfterRoadMutation(new Set([road.id]), 'elevation-or-structure', true);
      this.record(before); this.updateAll();
      return;
    }
    if (target.id === 'cb-preset') { this.startRoadDrawing(target.value as RoadPresetId); return; }
    if (target.dataset.gradeTransitionTarget !== undefined && this.gradeTransitionPreview) {
      if (ROAD_PRESETS[target.value as RoadPresetId]) {
        this.gradeTransitionPreview.targetPresetId = target.value as RoadPresetId;
        this.renderInspector(); this.updateRender();
      }
      return;
    }
    if (target.dataset.gradeTransitionSyncDivided !== undefined && this.gradeTransitionPreview) {
      this.gradeTransitionPreview.syncDivided = (target as HTMLInputElement).checked;
      return;
    }
    if (target.dataset.roadGrade !== undefined) { this.changeRoadGrade(target.value as RoadPresetId); return; }
    if (target.id === 'cb-drawing-structure' || target.id === 'cb-drawing-height') {
      if (target.id === 'cb-drawing-structure') {
        if (!(target.value in STRUCTURE_LABELS)) return;
        this.drawingStructure = target.value as RoadStructure;
        this.drawingHeight = this.drawingStructure === 'ground' ? 0 : this.drawingStructure === 'elevated' ? 8 : -6;
      } else {
        const value = Number(target.value); if (!Number.isFinite(value) || value < -100 || value > 200) { this.updateToolState(); return; }
        this.drawingHeight = value;
      }
      this.updateToolState(); this.updateRender(); return;
    }
    if (target.id === 'cb-junction-default') {
      if (!(target.value in JUNCTION_PRESETS)) return;
      const before = cloneProject(this.project);
      this.project.junctionPresetId = target.value as JunctionPresetId;
      this.record(before); this.updateAll(); this.toast('后续新路口将使用此预设。'); return;
    }
    if (target.dataset.signalTime !== undefined) {
      if (!this.selectedJunctionId) return;
      const existing = this.junctionById(this.selectedJunctionId);
      if (!existing || existing.locked || existing.agentTask) return;
      const [indexText, field] = target.dataset.signalTime.split(':');
      const group = buildJunctionSignalPlan(this.project, existing).groups[Number(indexText)];
      const value = Number(target.value);
      if (!group || !['circularSeconds', 'throughSeconds', 'leftSeconds'].includes(field!) || !Number.isFinite(value) || value < (field === 'leftSeconds' ? 2 : 4) || value > 120) {
        this.toast('绿灯时间无效；直行/圆饼为 4–120 秒，左转为 2–119 秒。', true); this.renderInspector(); return;
      }
      const timing = { key: group.key, circularSeconds: group.circularSeconds, throughSeconds: group.throughSeconds, leftSeconds: group.leftSeconds, [field!]: Math.round(value) };
      if (timing.leftSeconds >= timing.throughSeconds) { this.toast('直行绿灯时间必须长于左转。', true); this.renderInspector(); return; }
      const before = this.captureFullBefore();
      const junction = this.junctionById(existing.id); if (!junction) return;
      const config = signalConfigOf(junction.signalConfig);
      config.timings = [...config.timings.filter(item => item.key !== group.key), timing];
      junction.signalConfig = config; junction.source = 'manual';
      syncJunctionSignals(this.project, junction); this.record(before); this.updateAll(); return;
    }
    if (target.dataset.junctionPreset !== undefined || target.dataset.junctionLayout !== undefined
      || target.dataset.junctionHead !== undefined || target.dataset.junctionCountdown !== undefined || target.dataset.junctionTiming !== undefined) {
      const existing = this.junctionById(this.selectedJunctionId);
      if (!existing) return;
      if (existing.locked || existing.agentTask) { this.toast('路口已锁定，请先解锁。', true); this.renderInspector(); return; }
      const before = this.captureFullBefore();
      const junction = this.junctionById(existing.id); if (!junction) return;
      if (target.dataset.junctionPreset !== undefined) {
        if (!(target.value in JUNCTION_PRESETS)) return;
        applyJunctionPreset(this.project, junction, target.value as JunctionPresetId);
      } else if (target.dataset.junctionLayout !== undefined) {
        if (!(target.value in JUNCTION_LAYOUT_LABELS)) return;
        if (target.value === 'roundabout') {
          try {
            const rb = convertJunctionToRoundabout(this.project, junction.id);
            this.selectedRoundaboutId = rb.id;
            this.selectedJunctionId = rb.linkedJunctionId;
            this.record(before, true); this.updateAll();
            this.toast(`已转换为环形交叉口「${rb.name}」（逆时针通行）。`);
          } catch (error) {
            Object.assign(this.project, before);
            this.toast(String(error), true);
            this.renderInspector();
          }
          return;
        }
        junction.layout = target.value as JunctionLayout;
        resizeJunction(this.project, junction, junction.radius);
        refreshJunctionFacilities(this.project, junction);
      } else {
        const config = signalConfigOf(junction.signalConfig);
        if (target.dataset.junctionHead !== undefined && target.value in SIGNAL_HEAD_LABELS) {config.headStyle = target.value as SignalHeadStyle;junction.signalStyleSource='manual';}
        if (target.dataset.junctionCountdown !== undefined) config.countdown = (target as HTMLInputElement).checked;
        if (target.dataset.junctionTiming !== undefined) {
          const field = target.dataset.junctionTiming, value = Number(target.value);
          if (field !== 'allRedSeconds' || !Number.isFinite(value) || value < 1 || value > 5) { this.toast('全红间隔为 1–5 秒；黄灯固定 3 秒。', true); this.renderInspector(); return; }
          config.allRedSeconds = Math.round(value);
        }
        junction.signalConfig = config; junction.source = 'manual';
        syncJunctionSignals(this.project, junction);
      }
      this.record(before); this.updateAll(); return;
    }
    if (target.dataset.layer) {
      const key = target.dataset.layer as keyof CityProject['layers'];
      this.project.layers[key] = (target as HTMLInputElement).checked; this.markDirty(); this.updateRender(); return;
    }
    if (target.dataset.projectField) {
      const value = Number(target.value);
      if (Number.isFinite(value)) {
        const field = target.dataset.projectField;
        if (field === 'originX') this.project.origin.x = value;
        else if (field === 'originZ') this.project.origin.z = value;
        else if (field === 'scale') this.project.scale = Math.max(0.1, Math.min(10, value));
        else if (field === 'minX') this.project.bounds.minX = Math.min(value, this.project.bounds.maxX - 50);
        else if (field === 'maxX') this.project.bounds.maxX = Math.max(value, this.project.bounds.minX + 50);
        else if (field === 'minZ') this.project.bounds.minZ = Math.min(value, this.project.bounds.maxZ - 50);
        else if (field === 'maxZ') this.project.bounds.maxZ = Math.max(value, this.project.bounds.minZ + 50);
        this.markDirty(); this.updateStatus(); this.updateRender();
      }
      return;
    }
    if (target.id === 'cb-import') {
      const file = (target as HTMLInputElement).files?.[0];
      if (file) void this.importProject(file);
      (target as HTMLInputElement).value = '';
      return;
    }
    if (target.dataset.roadSpacing !== undefined) {
      const road = this.selectedRoad(); if (!road) return;
      const before = cloneProject(this.project);
      road.lightSpacing = Math.max(15, Math.min(120, Number(target.value) || 45));
      regenerateRoadLights(this.project, road, road.lightSpacing, road.lightSide ?? 'both');
      this.record(before); this.updateAll(); return;
    }
    if (target.dataset.workStart !== undefined || target.dataset.workEnd !== undefined) {
      const workId=target.dataset.workStart??target.dataset.workEnd,work=this.project.engineering.find(w=>w.id===workId);if(!work)return;
      const value=Number(target.value)/100,before=cloneProject(this.project);
      try{resizeEngineeringRange(this.project,work.id,target.dataset.workStart!==undefined?value:work.startT,target.dataset.workEnd!==undefined?value:work.endT);this.record(before,true);this.updateAll();}catch(error){this.toast(String(error),true);this.renderInspector();}return;
    }
    if (target.dataset.structStart !== undefined || target.dataset.structEnd !== undefined) {
      const road = this.selectedRoad();
      const id = target.dataset.structStart ?? target.dataset.structEnd;
      const unit = this.project.roadStructures?.find(u => u.id === id && u.roadId === road?.id);
      if (!road || !unit) return;
      const value = Math.max(0, Math.min(1, Number(target.value) / 100));
      const before = cloneProject(this.project);
      try {
        resizeRoadStructure(this.project, road.id, unit.id, target.dataset.structStart !== undefined ? value : unit.startT, target.dataset.structEnd !== undefined ? value : unit.endT);
        this.record(before, true); this.updateAll();
      } catch (error) { this.toast(String(error), true); this.renderInspector(); }
      return;
    }
    if (target.dataset.rbField !== undefined) {
      const rbId = target.dataset.rbId ?? this.selectedRoundaboutId;
      const rb = (this.project.roundabouts ?? []).find(r => r.id === rbId);
      if (!rb) return;
      const before = cloneProject(this.project);
      try {
        const field = target.dataset.rbField;
        if (field === 'outerRadius') updateRoundabout(this.project, rb.id, { outerRadius: Number(target.value) });
        else if (field === 'ringLanes') updateRoundabout(this.project, rb.id, { ringLanes: Number(target.value) });
        else if (field === 'controlMode') updateRoundabout(this.project, rb.id, { controlMode: target.value as RoundaboutControlMode });
        else if (field === 'islandPurpose') updateRoundabout(this.project, rb.id, { centralIsland: { purpose: target.value as RoundaboutCentralIslandPurpose } });
        else if (field === 'linkedFacilityId') updateRoundabout(this.project, rb.id, { centralIsland: { linkedFacilityId: target.value || undefined } });
        this.record(before); this.updateAll();
      } catch (error) { this.toast(String(error), true); this.renderInspector(); }
      return;
    }
    if (target.dataset.rbRoad !== undefined) {
      const rbId = target.dataset.rbId ?? this.selectedRoundaboutId;
      const rb = (this.project.roundabouts ?? []).find(r => r.id === rbId);
      if (!rb) return;
      const roadId = target.dataset.rbRoad;
      const checked = (target as HTMLInputElement).checked;
      const nextRoads = checked ? [...new Set([...rb.roadIds, roadId])] : rb.roadIds.filter(id => id !== roadId);
      const before = cloneProject(this.project);
      try {
        updateRoundabout(this.project, rb.id, { roadIds: nextRoads });
        this.record(before); this.updateAll();
      } catch (error) { this.toast(String(error), true); this.renderInspector(); }
      return;
    }
    if (target.dataset.rbLane !== undefined) {
      const [rbId, approachId, laneText] = target.dataset.rbLane.split(':');
      const laneIndex = Number(laneText);
      if (!rbId || !approachId || !Number.isInteger(laneIndex)) return;
      const before = cloneProject(this.project);
      try {
        setRoundaboutApproachLaneMovement(this.project, rbId, approachId, laneIndex, target.value as LaneMovement);
        this.record(before); this.updateAll();
      } catch (error) { Object.assign(this.project, before); this.toast(String(error), true); this.renderInspector(); }
      return;
    }
    if (target.dataset.hcBranchEndpoint !== undefined) {
      const planIdVal = target.dataset.hcBranchEndpoint;
      const [roadId, end] = target.value.split(':');
      const plan = (this.project.interchangePlans ?? []).find(p => p.id === planIdVal);
      if (!plan || !roadId || (end !== 'start' && end !== 'end')) return;
      const road = this.project.roads.find(r => r.id === roadId);
      if (!road) return;
      const before = cloneProject(this.project);
      try {
        const pt = pointOnRoadAt(road, end === 'start' ? 0 : 1);
        setHighwayConnectorAnchor(this.project, plan, 'branch-end', { roadId, end, point: pt });
        refreshInterchange(this.project, plan);
        this.record(before, true); this.updateAll();
        this.toast(`已设定接入城市支路末端：${roadDisplayName(this.project, road)}（${end === 'start' ? '起点端' : '终点端'}）。`);
      } catch (error) { Object.assign(this.project, before); this.toast(String(error), true); }
      return;
    }
    if (target.dataset.tollField !== undefined) {
      const plaza = (this.project.tollPlazas ?? []).find(p => p.id === (target.dataset.id ?? this.selectedTollPlazaId));
      if (!plaza) return;
      const before = cloneProject(this.project);
      try {
        if (target.dataset.tollField === 'tollMode') updateTollPlaza(this.project, plaza.id, { tollMode: target.value === 'free' ? 'free' : 'toll' });
        else if (target.dataset.tollField === 'spatial') updateTollPlaza(this.project, plaza.id, { spatialRepresentation: target.value as TollPlaza['spatialRepresentation'] });
        else if (target.dataset.tollField === 'entryAdvanced') updateTollPlaza(this.project, plaza.id, { entryLanes: { advancedEnabled: (target as HTMLInputElement).checked } });
        else if (target.dataset.tollField === 'exitAdvanced') updateTollPlaza(this.project, plaza.id, { exitLanes: { advancedEnabled: (target as HTMLInputElement).checked } });
        this.record(before); this.updateAll();
      } catch (error) { Object.assign(this.project, before); this.toast(String(error), true); this.renderInspector(); }
      return;
    }
    if (
      target.dataset.structHeight !== undefined
      || target.dataset.structAbsHeight !== undefined
      || target.dataset.structTransition !== undefined
      || target.dataset.structTransStart !== undefined
      || target.dataset.structTransEnd !== undefined
    ) {
      const road = this.selectedRoad();
      const id = target.dataset.structHeight
        ?? target.dataset.structAbsHeight
        ?? target.dataset.structTransition
        ?? target.dataset.structTransStart
        ?? target.dataset.structTransEnd;
      if (!road || !id) return;
      const before = this.captureBefore(new Set([road.id]), 'elevation');
      try {
        if (target.dataset.structHeight !== undefined) {
          const val = Number(target.value);
          if (!Number.isFinite(val)) return;
          setRoadStructureElevation(this.project, road.id, id, { relativeHeight: val });
        } else if (target.dataset.structAbsHeight !== undefined) {
          const val = Number(target.value);
          if (!Number.isFinite(val)) return;
          setRoadStructureElevation(this.project, road.id, id, { absoluteY: val });
        } else if (target.dataset.structTransition !== undefined) {
          const raw = target.value.trim();
          setRoadStructureElevation(this.project, road.id, id, { transitionLengthMeters: raw ? Number(raw) : null });
        } else if (target.dataset.structTransStart !== undefined) {
          const raw = target.value.trim();
          setRoadStructureElevation(this.project, road.id, id, { transitionStartT: raw ? Math.max(0, Math.min(1, Number(raw) / 100)) : null });
        } else {
          const raw = target.value.trim();
          setRoadStructureElevation(this.project, road.id, id, { transitionEndT: raw ? Math.max(0, Math.min(1, Number(raw) / 100)) : null });
        }
        this.syncAfterRoadMutation(new Set([road.id]), 'elevation-or-structure');
        this.record(before, true); this.updateAll();
      } catch (error) { this.toast(String(error), true); this.renderInspector(); }
      return;
    }
    if (target.dataset.structNote !== undefined) {
      const road = this.selectedRoad();
      const id = target.dataset.structNote;
      if (!road || !id) return;
      const before = this.captureBefore(new Set([road.id]), 'elevation');
      updateRoadStructureNote(this.project, road.id, id, target.value);
      this.record(before); this.updateAll();
      return;
    }
    if (target.dataset.junctionLane !== undefined) {
      if (!this.selectedJunctionId) return;
      const [approachIndex, laneIndex] = target.dataset.junctionLane.split(':').map(Number);
      if (!Number.isInteger(approachIndex) || !Number.isInteger(laneIndex)) return;
      const before = this.captureFullBefore();
      const junction = this.junctionById(this.selectedJunctionId); if (!junction) return;
      const ai = approachIndex as number, li = laneIndex as number;
      const approach = junction.approaches[ai]!;
      if (!approach) return;
      const plans = junction.approaches.map(item => [...(item.laneMovements ?? Array.from({ length: item.laneCount }, () => 'all' as LaneMovement))]);
      plans[ai]![li] = target.value as LaneMovement;
      applyJunctionLanePlans(this.project, junction, plans);
      this.record(before); this.updateAll(); return;
    }
    if (target.dataset.junctionRadius !== undefined) {
      if (!this.selectedJunctionId) return;
      const before = this.captureFullBefore();
      const junction = this.junctionById(this.selectedJunctionId); if (!junction) return;
      resizeJunction(this.project, junction, Number(target.value));
      refreshJunctionFacilities(this.project, junction);
      this.record(before); this.updateAll(); return;
    }
    if (target.dataset.junctionSignal !== undefined) {
      if (!this.selectedJunctionId) return;
      const before = this.captureFullBefore();
      const junction = this.junctionById(this.selectedJunctionId); if (!junction) return;
      junction.signalized = (target as HTMLInputElement).checked;
      junction.source = 'manual';
      syncJunctionSignals(this.project, junction);
      this.record(before); this.updateAll(); return;
    }
    if (target.dataset.crossingKind !== undefined) {
      const existing = this.crossingById(this.selectedCrossingId); if (!existing) return;
      const affected = new Set([existing.roadA, existing.roadB]);
      const before = this.captureBefore(affected, 'elevation');
      const crossing = this.crossingById(existing.id); if (!crossing) return;
      crossing.kind = target.value as RoadCrossing['kind'];
      if (crossing.kind === 'bridge') { crossing.relation = 'a-over'; crossing.clearance = 8; }
      else if (crossing.kind === 'tunnel' || crossing.kind === 'culvert') { crossing.relation = 'a-under'; crossing.clearance = crossing.kind === 'tunnel' ? 6 : 3.5; }
      else if (crossing.kind === 'overpass' && !crossing.relation.endsWith('over')) crossing.relation = 'a-over';
      else if (crossing.kind === 'underpass' && !crossing.relation.endsWith('under')) crossing.relation = 'a-under';
      else if (crossing.kind === 'same-level') crossing.relation = 'same';
      else if (crossing.kind === 'agent') crossing.relation = 'agent';
      this.syncAfterRoadMutation(affected, 'elevation-or-structure');
      this.record(before); this.updateAll();
    }
  }

  private onInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    if (target.id === 'cb-project-name') { this.project.name = target.value.trim() || '未命名城市'; this.markDirty(); this.updateStatus(); }
    if (target.dataset.namingName !== undefined && this.naming) this.naming.name = target.value;
    if (target.dataset.gradeTransitionPreviewNote !== undefined && this.gradeTransitionPreview) this.gradeTransitionPreview.note = target.value;
  }

  private onSubmit(event: SubmitEvent): void {
    const form = event.target as HTMLFormElement;
    event.preventDefault();
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    const number = (name: string) => { const raw = String(data.get(name) ?? '').trim(); if (!raw) return undefined; const value = Number(raw); return Number.isFinite(value) ? value : undefined; };
    const road = this.selectedRoad();
    const kind = form.dataset.form;
    if (kind === 'road-route' && road) {
      const before = this.captureBefore(new Set([road.id]), 'metadata');
      try {
        const code = text('routeCode');
        const networkKind = (text('routeKind') || undefined) as RoadRouteNetworkKind | undefined;
        const shareAcrossCorridor = Boolean(data.get('shareAcrossCorridor'));
        const tollNetwork = text('tollNetwork');
        if (!code) {
          clearRoadRouteCode(this.project, road.id);
          if (isHighwayRoad(road)) setRoadTollMode(this.project, road.id, { tollMode: effectiveRoadTollMode(this.project, road), tollNetwork });
          this.toast('已清除路线编号。');
        } else {
          const reg = setRoadRouteCode(this.project, road.id, code, {
            networkKind,
            tollNetwork: tollNetwork || undefined,
            shareAcrossCorridor,
          });
          this.toast(`已设定路线编号「${reg?.code ?? code}」（${reg ? ROUTE_KIND_LABELS[reg.networkKind] : ''}），未更改道路工程等级。`);
        }
        this.record(before); this.updateAll();
      } catch (error) { Object.assign(this.project, before); this.toast(String(error), true); }
      return;
    }
    if (kind === 'toll-plaza-edit') {
      const plaza = (this.project.tollPlazas ?? []).find(p => p.id === (form.dataset.id ?? this.selectedTollPlazaId));
      if (!plaza) return;
      const before = cloneProject(this.project);
      try {
        const entryAdv = Boolean(data.get('entryAdvanced')) || Boolean(plaza.entryLanes.advancedEnabled);
        const exitAdv = Boolean(data.get('exitAdvanced')) || Boolean(plaza.exitLanes.advancedEnabled);
        updateTollPlaza(this.project, plaza.id, {
          name: text('name'),
          tollMode: text('tollMode') === 'free' ? 'free' : 'toll',
          spatialRepresentation: (text('spatial') as TollPlaza['spatialRepresentation']) || plaza.spatialRepresentation,
          entryLanes: {
            totalLanes: number('entryTotal') ?? plaza.entryLanes.totalLanes,
            advancedEnabled: entryAdv,
            ...(entryAdv ? {
              etcOnlyLanes: number('entryEtc') ?? plaza.entryLanes.etcOnlyLanes ?? 0,
              etcMtcMixedLanes: number('entryMixed') ?? plaza.entryLanes.etcMtcMixedLanes ?? 0,
              specialLanes: number('entrySpecial') ?? plaza.entryLanes.specialLanes ?? 0,
            } : {}),
          },
          exitLanes: {
            totalLanes: number('exitTotal') ?? plaza.exitLanes.totalLanes,
            advancedEnabled: exitAdv,
            ...(exitAdv ? {
              etcOnlyLanes: number('exitEtc') ?? plaza.exitLanes.etcOnlyLanes ?? 0,
              etcMtcMixedLanes: number('exitMixed') ?? plaza.exitLanes.etcMtcMixedLanes ?? 0,
              specialLanes: number('exitSpecial') ?? plaza.exitLanes.specialLanes ?? 0,
            } : {}),
          },
          note: text('note'),
          agentRequirement: text('agentRequirement'),
        });
        this.record(before); this.updateAll();
        this.toast('已更新收费站车道配置与 Agent 说明。');
      } catch (error) { Object.assign(this.project, before); this.toast(String(error), true); }
      return;
    }
    if (kind === 'roundabout-edit') {
      const rb = (this.project.roundabouts ?? []).find(r => r.id === (form.dataset.id ?? this.selectedRoundaboutId));
      if (!rb) return;
      const before = cloneProject(this.project);
      try {
        updateRoundabout(this.project, rb.id, {
          name: text('name'),
          outerRadius: number('outerRadius') ?? rb.outerRadius,
          ringLanes: number('ringLanes') ?? rb.ringLanes,
          controlMode: (text('controlMode') as RoundaboutControlMode) || rb.controlMode,
          centralIsland: {
            purpose: (text('islandPurpose') as RoundaboutCentralIslandPurpose) || rb.centralIsland.purpose,
            linkedFacilityId: text('linkedFacilityId') || undefined,
            note: text('islandNote') || undefined,
          },
          note: text('note'),
        });
        this.record(before); this.updateAll();
        this.toast('已更新环形交叉口规划与交通拓扑。');
      } catch (error) { Object.assign(this.project, before); this.toast(String(error), true); }
      return;
    }
    if (kind === 'struct-unit-edit' && road) {
      const id = form.dataset.id;
      const unit = (this.project.roadStructures ?? []).find(u => u.id === id && u.roadId === road.id);
      if (!id || !unit) return;
      const before = cloneProject(this.project);
      try {
        const transStartPct = number('transStart');
        const startPct = number('start');
        const endPct = number('end');
        const transEndPct = number('transEnd');
        const relHeight = number('relHeight');
        const absHeight = number('absHeight');
        const transitionM = number('transition');
        const bd = structureBaseBreakdown(this.project, road, unit);
        const absChanged = absHeight !== undefined && Math.abs(absHeight - bd.absoluteY) > 0.05;
        const currentRel = unit.manualRelativeHeight ?? unit.computedRelativeHeight;
        const relChanged = relHeight !== undefined && Math.abs(relHeight - currentRel) > 0.05;

        setRoadStructureElevation(this.project, road.id, id, {
          ...(startPct !== undefined && !unit.locked ? { startT: startPct / 100 } : {}),
          ...(endPct !== undefined && !unit.locked ? { endT: endPct / 100 } : {}),
          ...(transStartPct !== undefined && !unit.locked ? { transitionStartT: transStartPct / 100 } : {}),
          ...(transEndPct !== undefined && !unit.locked ? { transitionEndT: transEndPct / 100 } : {}),
          ...(absChanged ? { absoluteY: absHeight } : relChanged ? { relativeHeight: relHeight } : relHeight !== undefined ? { relativeHeight: relHeight } : {}),
          ...(transitionM !== undefined ? { transitionLengthMeters: transitionM } : {}),
        });
        updateRoadStructureNote(this.project, road.id, id, text('agentNote'));
        this.refreshInfrastructure(new Set([road.id]));
        this.record(before, true); this.updateAll();
        this.toast('已应用此道路结构的高程与起落坡设置（可撤销）。');
      } catch (error) { this.toast(String(error), true); }
      return;
    }
    if (kind === 'struct-add' && road) {
      const structKind = (text('kind') === 'underpass' ? 'underpass' : 'overpass') as 'overpass' | 'underpass';
      const sPct = Math.max(0, Math.min(99, number('start') ?? 30)) / 100;
      const ePct = Math.max(1, Math.min(100, number('end') ?? 70)) / 100;
      const before = cloneProject(this.project);
      try {
        addManualRoadStructure(this.project, road.id, structKind, sPct, ePct, text('note'));
        this.record(before, true); this.updateAll();
        this.toast(`已添加${UNIFIED_STRUCTURE_LABELS[structKind]}区段并自动计算纵向高程与过渡段。`);
      } catch (error) { this.toast(String(error), true); }
      return;
    }
    if (kind === 'design-principles') {
      const before = cloneProject(this.project);
      const customRaw = text('customPrinciples');
      this.project.designPrinciples = {
        overallLayoutStyle: text('overallLayoutStyle'),
        centralDistrictOrganization: text('centralDistrictOrganization'),
        expresswaySystemPrinciple: text('expresswaySystemPrinciple'),
        mainServiceRoadPrinciple: text('mainServiceRoadPrinciple'),
        natureCityRelationship: text('natureCityRelationship'),
        districtCharacteristics: text('districtCharacteristics'),
        realismRequirements: text('realismRequirements'),
        customPrinciples: customRaw ? customRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean) : [],
        updatedAt: new Date().toISOString(),
      };
      this.closeModal(); this.record(before); this.updateAll();
      this.toast('全局城市设计原则已更新，将导出至 design-principles.md。');
      return;
    }
    if (kind === 'delegated-region-create') {
      const name = text('name') || 'Agent 自主设计区';
      const requirements = text('requirements');
      if (!requirements) { this.toast('请填写该区域的总体设计要求。', true); return; }
      const minX = number('minX') ?? -150, maxX = number('maxX') ?? 150;
      const minZ = number('minZ') ?? -150, maxZ = number('maxZ') ?? 150;
      if (!(maxX > minX) || !(maxZ > minZ)) { this.toast('请填入有效矩形范围。', true); return; }
      const boundary: Point[] = [
        { x: minX, y: 0, z: minZ }, { x: maxX, y: 0, z: minZ },
        { x: maxX, y: 0, z: maxZ }, { x: minX, y: 0, z: maxZ },
      ];
      const relatedRoadIds = this.project.roads.filter(r => r.controls.some(p => p.x >= minX - 40 && p.x <= maxX + 40 && p.z >= minZ - 40 && p.z <= maxZ + 40)).map(r => r.id);
      const relatedObjectIds = this.project.cityObjects.filter(o => o.region.maxX >= minX - 40 && o.region.minX <= maxX + 40 && o.region.maxZ >= minZ - 40 && o.region.minZ <= maxZ + 40).map(o => o.id);
      const before = cloneProject(this.project);
      this.project.delegatedRegions ??= [];
      this.project.delegatedRegions.push({
        id: this.uid('region'),
        name,
        category: (text('category') || 'mountain-terrain') as DelegatedRegionCategory,
        intentMode: (text('intentMode') || 'agent_design') as PlanningIntentMode,
        boundary,
        requirements,
        constraints: text('constraints') ? text('constraints').split(/\r?\n/).map(s => s.trim()).filter(Boolean) : [],
        relatedRoadIds,
        relatedObjectIds,
        relatedInterchangeIds: (this.project.interchangePlans ?? []).filter(p => p.roadIds.some(id => relatedRoadIds.includes(id))).map(p => p.id),
        note: text('note') || undefined,
      });
      this.closeModal(); this.record(before); this.updateAll();
      this.toast(`已记录自主设计区域「${name}」，将在全城工程包中引导 Agent 实现。`);
      return;
    }
    if(kind==='roadside-intent'&&road){
      if(road.locked){this.toast('道路已锁定。',true);return;}
      const before=this.captureBefore(new Set([road.id]),'section');
      const targetRoad=this.selectedRoad();if(!targetRoad)return;
      const side=(name:string)=>(['left','right','both'].includes(text(name))?text(name):'both') as 'left'|'right'|'both';
      targetRoad.lightingEnabled=data.has('lighting');targetRoad.lightSide=side('lightSide');targetRoad.lightSpacing=Math.max(15,Math.min(120,number('lightSpacing')??45));targetRoad.lightingCustomized=true;
      targetRoad.roadsideTrees={enabled:data.has('trees'),side:side('treeSide'),spacing:Math.max(3,Math.min(60,number('treeSpacing')??12))};
      targetRoad.greenBelt={enabled:data.has('green'),side:side('greenSide'),width:Math.max(.5,Math.min(20,number('greenWidth')??2))};
      this.project.streetlights=this.project.streetlights.filter(l=>l.roadId!==targetRoad.id||l.source!=='auto'||l.locked);this.record(before);this.updateAll();this.toast('路侧配置已保存，将交给 Agent 实施；二维不生成设施实体。');return;
    }
    if (kind === 'crossing-settings') {
      const existing = this.crossingById(form.dataset.id); if (!existing) return;
      const affected = new Set([existing.roadA, existing.roadB]);
      const before = this.captureBefore(affected, 'elevation');
      const crossing = this.crossingById(existing.id); if (!crossing) return;
      crossing.clearance = Math.max(0, Math.min(30, number('clearance') ?? crossing.clearance));
      this.syncAfterRoadMutation(affected, 'elevation-or-structure');
      this.record(before); this.updateAll(); this.toast('交叉参数已更新。'); return;
    }
    if (kind === 'crossing-local-heights') {
      const existing = this.crossingById(form.dataset.id); if (!existing) return;
      const targetYA = number('localHeightA');
      const targetYB = number('localHeightB');
      const clearance = Math.max(4.5, Math.min(30, number('clearance') ?? Math.max(6, existing.clearance || 6.5)));
      const rampMeters = number('rampMeters');
      const affected = new Set([existing.roadA, existing.roadB]);
      const before = this.captureBefore(affected, 'elevation');
      const crossing = this.crossingById(existing.id); if (!crossing) return;
      try {
        const res = applyLocalCrossingSeparation(this.project, crossing, {
          strategy: 'custom',
          targetYA,
          targetYB,
          clearance,
          rampMeters,
          preserveAgentMode: crossing.relation === 'agent',
        });
        this.syncAfterRoadMutation(affected, 'elevation-or-structure');
        this.record(before); this.updateAll();
        this.toast(`已应用此交叉点局部高程（ΔH ${res.delta.toFixed(1)} m），其余路段未改动。`);
      } catch (error) { this.toast(String(error), true); }
      return;
    }
    const object = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
    if (kind === 'object-main' && object) {
      const before = cloneProject(this.project);
      object.name = text('name') || object.name;
      object.note = text('note');
      if (object.type === 'river') {
        object.width = Math.max(2, Math.min(2000, number('width') ?? object.width ?? 18));
        object.smooth = text('smooth') !== 'no';
      }
      if (object.type === 'railway') {
        object.trackCount=text('trackCount')==='1'?1:2;object.trackSpacing=Math.max(3,Math.min(12,number('trackSpacing')??4.5));
        object.width = Math.max(2, Math.min(100, number('width') ?? object.width ?? 6));
        object.smooth = text('smooth') !== 'no';
      }
      if (object.type === 'terrain') object.terrainType = text('terrainType') as CityObject['terrainType'];
      if (object.type === 'building') {
        object.buildingType = text('buildingType');
        object.scaleHint = text('scaleHint') as CityObject['scaleHint'];
        object.heightHint = text('heightHint') as CityObject['heightHint'];
        object.style = text('style');
      }
      object.requirements = text('requirements');
      object.updatedAt = new Date().toISOString();
      object.region = objectBounds(object);
      if (object.type === 'river' || object.type === 'lake' || object.type === 'railway') rebuildWaterCrossings(this.project, new Set([object.id]));
      this.record(before); this.updateAll(); this.toast('对象设计信息已更新。'); return;
    }
    if (kind === 'river-width' && object) {
      const t = Math.max(0, Math.min(100, number('t') ?? 50)) / 100;
      const width = Math.max(2, Math.min(2000, number('width') ?? object.width ?? 18));
      const before = cloneProject(this.project);
      widthProfileAdd(object, t, width); object.updatedAt = new Date().toISOString();
      rebuildWaterCrossings(this.project, new Set([object.id]));
      this.record(before); this.updateAll(); return;
    }
    if (kind === 'constraint' && object) {
      const note = text('note');
      if (!note) { this.toast('请填写约束说明。', true); return; }
      const before = cloneProject(this.project);
      object.constraints.push({ id: this.uid('constraint'), kind: text('kind') as SpatialConstraint['kind'], targetId: text('targetId') || undefined, note });
      this.record(before); this.updateAll(); return;
    }
    if (kind === 'facility-create-start') {
      const [category = 'custom', presetType = '自定义设施'] = text('typeSelection').split(':');
      const customType = text('customType');
      const facilityType = customType || presetType || '自定义设施';
      const geometryMode = text('geometryMode') === 'area' ? 'area' : 'point';
      this.closeModal();
      this.beginFacilityCreation(category, facilityType, geometryMode);
      this.toast(geometryMode === 'point' ? `请在地图上单击放置「${facilityType}」。` : `请依次点击圈定「${facilityType}」用地范围，Enter 闭合。`);
      return;
    }
    if (kind === 'devarea-create-start') {
      const [category = 'residential', presetType = '普通居住区'] = text('landUseSelection').split(':');
      const customType = text('customType');
      const landUseType = customType || presetType || '混合功能区';
      this.closeModal();
      this.beginDevAreaCreation(category, landUseType, {
        density: (text('density') || 'medium') as DevelopmentDensity,
        buildingForm: (text('buildingForm') || 'agent') as BuildingFormIntent,
        buildingStyle: (text('buildingStyle') || 'agent') as BuildingStyleIntent,
        internalRoadPolicy: (text('internalRoadPolicy') || 'agent') as InternalRoadPolicy,
        namingTheme: (text('namingTheme') || 'agent') as RoadNamingTheme,
      });
      this.toast(`请在地图上依次点击圈定「${landUseType}」边界，Enter 闭合。`);
      return;
    }
    if (kind === 'facility-main') {
      const facility = (this.project.cityFacilities ?? []).find(f => f.id === form.dataset.id);
      if (!facility || facility.locked) return;
      const before = cloneProject(this.project);
      const [category = facility.category, presetType = facility.facilityType] = text('typeSelection').split(':');
      const customType = text('customType');
      facility.name = text('name') || facility.name;
      facility.category = category;
      facility.facilityType = customType || presetType || facility.facilityType;
      facility.scaleHint = (text('scaleHint') || facility.scaleHint || 'medium') as CityFacility['scaleHint'];
      facility.importance = (text('importance') || facility.importance || 'district') as CityFacility['importance'];
      facility.note = text('note');
      facility.requirements = text('requirements');
      facility.region = facilityBounds(facility);
      facility.updatedAt = new Date().toISOString();
      this.record(before); this.updateAll();
      this.toast('城市设施属性已更新。');
      return;
    }
    if (kind === 'devarea-main') {
      const area = (this.project.developmentAreas ?? []).find(a => a.id === form.dataset.id);
      if (!area || area.locked) return;
      const before = cloneProject(this.project);
      const [category = area.landUseCategory, presetType = area.landUseType] = text('landUseSelection').split(':');
      const customType = text('customType');
      area.name = text('name') || area.name;
      area.landUseCategory = category;
      area.landUseType = customType || presetType || area.landUseType;
      area.density = (text('density') || area.density) as DevelopmentDensity;
      area.buildingForm = (text('buildingForm') || area.buildingForm) as BuildingFormIntent;
      area.buildingStyle = (text('buildingStyle') || area.buildingStyle) as BuildingStyleIntent;
      area.internalRoadPolicy = (text('internalRoadPolicy') || area.internalRoadPolicy) as InternalRoadPolicy;
      area.namingTheme = (text('namingTheme') || area.namingTheme || 'agent') as RoadNamingTheme;
      area.customNamingTheme = text('customNamingTheme') || undefined;
      area.note = text('note');
      area.requirements = text('requirements');
      area.updatedAt = new Date().toISOString();
      this.record(before); this.updateAll();
      this.toast('城市开发区规划属性已更新。');
      return;
    }
    if (kind === 'blocks-batch-assign') { void this.openBlockWorkspace(); return; }
    if (!road) return;
    if (kind === 'road-constraint') {
      const note = text('note');
      if (!note) { this.toast('请填写约束说明。', true); return; }
      const before = this.captureBefore(new Set([road.id]), 'metadata');
      const targetRoad = this.selectedRoad(); if (!targetRoad) return;
      targetRoad.constraints ??= [];
      targetRoad.constraints.push({ id: this.uid('constraint'), kind: text('kind') as SpatialConstraint['kind'], note });
      this.record(before); this.updateAll(); return;
    }
    if (kind === 'road-main') {
      const nextName = text('name') || road.name;
      const nextPreset = (text('preset') || road.presetId) as RoadPresetId;
      const nextSpeed = Math.max(5, Math.min(160, number('speed') ?? road.speedLimit));
      const nextLanes = Math.max(1, Math.min(12, Math.round(number('lanes') ?? laneCountOf(road))));
      const nextLaneWidth = Math.max(2.4, Math.min(5, number('laneWidth') ?? laneWidthOf(road)));
      const nextDirection = (text('travelDirection') || road.travelDirection) as RoadPath['travelDirection'];
      const nextMedianType = (text('medianType') || road.medianType) as MedianType | undefined;
      const nextMedianWidth = number('medianWidth') !== undefined ? Math.max(0, Math.min(12, number('medianWidth')!)) : road.medianWidth;
      const rawNamingStatus = text('namingStatus') as RoadNamingStatus | '';
      const nextNamingStatus = rawNamingStatus
        || (nextName && nextName.trim() && !nextName.startsWith('未命名道路') ? 'user_confirmed' : road.namingStatus);
      const nextNamingBasis = data.has('namingBasis') ? (text('namingBasis') || undefined) : road.namingBasis;

      const nameChanged = nextName !== road.name || nextNamingStatus !== road.namingStatus || nextNamingBasis !== road.namingBasis;
      const speedChanged = nextSpeed !== road.speedLimit;
      const presetChanged = nextPreset !== road.presetId && Boolean(ROAD_PRESETS[nextPreset]);
      const sectionGeomChanged = nextLanes !== laneCountOf(road)
        || nextLaneWidth !== laneWidthOf(road)
        || nextDirection !== road.travelDirection
        || (nextMedianWidth !== undefined && nextMedianWidth !== road.medianWidth);
      const medianStyleOnly = !sectionGeomChanged && !presetChanged && nextMedianType !== road.medianType;

      if (!nameChanged && !speedChanged && !presetChanged && !sectionGeomChanged && !medianStyleOnly) {
        this.toast('道路属性无变化。');
        return;
      }

      const snapshotScope: ScopedSnapshotKind = presetChanged || sectionGeomChanged || medianStyleOnly ? 'section' : 'metadata';
      const before = this.captureBefore(new Set([road.id]), snapshotScope);
      const targetRoad = this.selectedRoad(); if (!targetRoad) return;
      if (nameChanged) renameRoadBase(this.project, targetRoad, nextName);
      const oldPreset = targetRoad.presetId;
      if (presetChanged) {
        replaceRoadPresetInPlace(this.project, [targetRoad.id], nextPreset, 0, 1, undefined, true);
      } else {
        targetRoad.presetId = nextPreset;
      }
      targetRoad.speedLimit = nextSpeed;
      targetRoad.lanes = nextLanes;
      targetRoad.laneWidth = nextLaneWidth;
      if (nextDirection) targetRoad.travelDirection = nextDirection;
      if (nextMedianType) targetRoad.medianType = nextMedianType;
      if (nextMedianWidth !== undefined) targetRoad.medianWidth = nextMedianWidth;
      if (nextNamingStatus) targetRoad.namingStatus = nextNamingStatus;
      if (data.has('namingBasis')) targetRoad.namingBasis = nextNamingBasis;
      if (isExpresswayMainline(targetRoad)) { targetRoad.bikeWidth = 0; targetRoad.sidewalkWidth = 0; }

      const roadSet = new Set([targetRoad.id]);
      if (presetChanged) {
        this.syncAfterRoadMutation(roadSet, oldPreset === 'highway' || nextPreset === 'highway' ? 'topology-junctions' : 'section-geometry', true);
      } else if (sectionGeomChanged) {
        this.syncAfterRoadMutation(roadSet, 'section-geometry', nextDirection !== undefined);
      } else if (medianStyleOnly) {
        this.syncAfterRoadMutation(roadSet, 'median-style');
      } else if (nameChanged) {
        this.syncAfterRoadMutation(roadSet, 'metadata');
      } else if (speedChanged) {
        this.syncAfterRoadMutation(roadSet, 'speed');
      }
      this.record(before); this.updateAll(); this.toast('道路属性已更新。'); return;
    }
    if (kind === 'section-spec') {
      const specId = form.dataset.id; if (!specId) return;
      const before = this.captureFullBefore();
      const targetRoad = this.selectedRoad(); if (!targetRoad) return;
      try {
        updateRoadSectionSpec(this.project, targetRoad.id, specId, {
          presetId: (text('presetId') || undefined) as RoadPresetId | undefined,
          speedLimit: number('speedLimit'),
          name: data.has('name') ? String(data.get('name') ?? '') : undefined,
          lanes: number('lanes'),
          laneWidth: number('laneWidth'),
          medianType: (text('medianType') || undefined) as MedianType | undefined,
          medianWidth: number('medianWidth'),
          bikeWidth: number('bikeWidth'),
          sidewalkWidth: number('sidewalkWidth'),
          structure: (text('structure') || undefined) as RoadStructure | undefined,
          relativeHeight: number('relativeHeight'),
        });
        this.record(before, true); this.updateAll(); this.toast('区段属性已更新，可撤销。');
      } catch (error) { this.toast(String(error), true); }
      return;
    }
    if (kind === 'transition-note') {
      const transitionId = form.dataset.id; if (!transitionId) return;
      const before = this.captureFullBefore();
      const targetRoad = this.selectedRoad(); if (!targetRoad) return;
      try {
        updateGradeTransitionNote(this.project, targetRoad.id, transitionId, text('note'));
        this.record(before, true); this.updateAll(); this.toast('转换点工程备注已保存。');
      } catch (error) { this.toast(String(error), true); }
      return;
    }
    if (kind === 'name-range') {
      const start = Math.max(0, Math.min(100, number('start') ?? 0)) / 100, end = Math.max(0, Math.min(100, number('end') ?? 100)) / 100;
      const name = text('name');
      if (!name || end - start < 0.01) { this.toast('请输入有效范围与名称。', true); return; }
      const before = this.captureBefore(new Set([road.id]), 'metadata');
      const targetRoad = this.selectedRoad(); if (!targetRoad) return;
      targetRoad.nameRanges = targetRoad.nameRanges.filter(range => range.end <= Math.min(start, end) || range.start >= Math.max(start, end));
      try{writeNamingPath(this.project,name,[{roadId:targetRoad.id,t:Math.min(start,end)},{roadId:targetRoad.id,t:Math.max(start,end)}]);}catch(error){this.toast(String(error),true);return;}
      this.syncAfterRoadMutation(new Set([targetRoad.id]), 'metadata');
      this.record(before); this.updateAll(); this.toast('已添加命名区段。'); return;
    }
    if (kind === 'speed-range') {
      const start = Math.max(0, Math.min(100, number('start') ?? 0)) / 100, end = Math.max(0, Math.min(100, number('end') ?? 100)) / 100;
      const speed = Math.max(5, Math.min(160, number('speed') ?? road.speedLimit));
      if (end - start < 0.01) { this.toast('区段范围无效。', true); return; }
      const before = this.captureBefore(new Set([road.id]), 'metadata');
      const targetRoad = this.selectedRoad(); if (!targetRoad) return;
      targetRoad.speedRanges = targetRoad.speedRanges.filter(range => range.end <= Math.min(start, end) || range.start >= Math.max(start, end));
      targetRoad.speedRanges.push({ id: this.uid('speed'), start: Math.min(start, end), end: Math.max(start, end), speed });
      this.syncAfterRoadMutation(new Set([targetRoad.id]), 'speed');
      this.record(before); this.updateAll(); this.toast('已添加限速区段。'); return;
    }
    if (kind === 'elevation-key') {
      const t = Math.max(0, Math.min(100, number('t') ?? 50)) / 100, y = number('y') ?? 0;
      const before = this.captureBefore(new Set([road.id]), 'elevation');
      const targetRoad = this.selectedRoad(); if (!targetRoad) return;
      if(targetRoad.elevationModel){targetRoad.elevationModel.anchors=targetRoad.elevationModel.anchors.filter(a=>Math.abs(a.t-t)>.01);targetRoad.elevationModel.anchors.push({id:this.uid('anchor'),t,height:y});}
      else {      targetRoad.elevationKeys = targetRoad.elevationKeys.filter(key => Math.abs(key.t - t) > 0.01);
      targetRoad.elevationKeys.push({ id: this.uid('elev'), t, y });}
      this.syncAfterRoadMutation(new Set([targetRoad.id]), 'elevation-or-structure');
      this.record(before); this.updateAll(); this.toast('已添加高程控制点。');
    }
  }

  private setSelectedNodeMode(mode: 'corner' | 'smooth'): void {
    if (!this.selectedNodeKeys.length && this.selectedRoadId && this.selectedNode !== undefined) this.selectedNodeKeys = [{ roadId: this.selectedRoadId, index: this.selectedNode }];
    if (!this.selectedNodeKeys.length) { this.toast('请先选择节点。', true); return; }
    const roadIds = new Set(this.selectedNodeKeys.map(key => key.roadId));
    const before = this.captureBefore(roadIds, 'geometry');
    for (const key of this.selectedNodeKeys) {
      const control = this.project.roads.find(road => road.id === key.roadId)?.controls[key.index];
      if (control && !this.project.roads.find(road => road.id === key.roadId)?.locked) control.mode = mode;
    }
    this.refreshRoadGeometry(roadIds); this.record(before); this.updateAll();
    this.toast(mode === 'corner' ? '选中节点已设为折线控制点。' : '选中节点已设为曲线控制点。');
  }

  private applyBoxSelection(start: Point, end: Point): void {
    const minX = Math.min(start.x, end.x), maxX = Math.max(start.x, end.x);
    const minZ = Math.min(start.z, end.z), maxZ = Math.max(start.z, end.z);
    const inside = (point: Point) => point.x >= minX && point.x <= maxX && point.z >= minZ && point.z <= maxZ;
    const intersects = (minX2: number, maxX2: number, minZ2: number, maxZ2: number) => minX <= maxX2 && maxX >= minX2 && minZ <= maxZ2 && maxZ >= minZ2;
    this.selectedNodeKeys = [];
    this.selectedRoadIds.clear();
    if (this.tool === 'nodes') {
      for (const road of this.project.roads) {
        road.controls.forEach((control, index) => {
          if (inside(control)) this.selectedNodeKeys.push({ roadId: road.id, index });
        });
        if (this.selectedNodeKeys.some(key => key.roadId === road.id)) this.selectedRoadIds.add(road.id);
      }
      this.selectedRoadId = [...this.selectedRoadIds][0];
      const first = this.selectedNodeKeys[0];
      this.selectedNode = first?.index;
      this.selectedObjectId = undefined; this.selectedObjectIds.clear();
    } else {
      for (const road of this.project.roads) {
        const xs = road.controls.map(control => control.x), zs = road.controls.map(control => control.z);
        if (intersects(Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs))) this.selectedRoadIds.add(road.id);
      }
      this.selectedRoadId = [...this.selectedRoadIds][0];
      this.selectedObjectIds.clear();
      for (const object of this.project.cityObjects) {
        if (intersects(object.region.minX, object.region.maxX, object.region.minZ, object.region.maxZ)) this.selectedObjectIds.add(object.id);
      }
      this.selectedObjectId = [...this.selectedObjectIds][0];
      (this.selectedFacilityIds ??= new Set()).clear();
      for (const facility of this.project.cityFacilities ?? []) {
        if (intersects(facility.region.minX, facility.region.maxX, facility.region.minZ, facility.region.maxZ)) this.selectedFacilityIds.add(facility.id);
      }
      this.selectedFacilityId = [...this.selectedFacilityIds][0];
      this.selectedDevelopmentAreaId = undefined;
      (this.selectedBlockIds ??= new Set()).clear();

    }
    this.selectedCrossingId = undefined; this.selectedJunctionId = undefined; this.selectedMarkingId = undefined;
    this.selectedSignalId = undefined; this.selectedLightId = undefined;
    this.renderInspector(); this.updateRender();
    const count = this.selectedRoadIds.size + this.selectedObjectIds.size + this.selectedFacilityIds.size + this.selectedBlockIds.size + this.selectedNodeKeys.length;
    if (count) this.toast(`已框选 ${this.selectedRoadIds.size} 条道路、${this.selectedFacilityIds.size} 个设施、${this.selectedBlockIds.size} 个街区、${this.selectedObjectIds.size} 个其他对象${this.selectedNodeKeys.length ? `、${this.selectedNodeKeys.length} 个节点` : ''}。`);
  }

  private deleteSelection(): void {
    if (this.selectedFacilityId) { this.deleteSelectedCityFacility(); return; }
    if (this.selectedDevelopmentAreaId) { this.deleteSelectedDevelopmentArea(); return; }
    if (this.selectedObjectId) { this.deleteSelectedObject(); return; }
    if (this.selectedMarkingId) { this.deleteFacility('marking'); return; }
    if (this.selectedSignalId) { this.deleteFacility('signal'); return; }
    if (this.selectedLightId) { this.deleteFacility('light'); return; }
    if (this.selectedCrossingId) { this.toast('交叉关系不能删除；请改为同层或交给 Agent。'); return; }
    if (this.selectedNodeKeys.length && this.selectedRoadId) { this.deleteSelectedNodes(); return; }
    if (this.selectedRoadIds.size > 1) { this.deleteSelectedRoads(); return; }
    if (!this.selectedRoad()) return;
    if (this.selectedNode !== undefined) { this.deleteSelectedNode(); return; }
    this.deleteSelectedRoad();
  }

  private deleteSelectedNodes(): void {
    const roadIds = new Set(this.selectedNodeKeys.map(key => key.roadId));
    const before = this.captureBefore(roadIds, 'geometry');
    const keys = [...this.selectedNodeKeys].sort((a, b) => b.index - a.index);
    for (const key of keys) {
      const road = this.project.roads.find(item => item.id === key.roadId);
      if (road && !road.locked && road.controls.length > 2) road.controls.splice(key.index, 1);
    }
    this.selectedNodeKeys = []; this.selectedNode = undefined;
    this.refreshRoadGeometry(roadIds);
    this.record(before); this.updateAll(); this.toast('已删除选中节点。');
  }

  private deleteSelectedRoads(): void {
    // The transaction edits a deep copy and replaces its collections on commit.
    // Retain the old collections for undo without cloning the same city twice.
    const ids = new Set(this.selectedRoadIds), before = this.captureFullBefore();
    try { deleteRoadPaths(this.project, ids); }
    catch (error) { this.toast(String(error), true); return; }
    this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNode = undefined; this.selectedNodeKeys = [];
    this.record(before, true); this.updateAll(); this.toast(`已删除 ${ids.size} 条道路，可一次撤销。`);
  }
  private deleteSelectedNode(): void {
    const existing = this.selectedRoad(); if (!existing || this.selectedNode === undefined) return;
    if (existing.locked) { this.toast('道路已锁定，请先解锁。', true); return; }
    if (existing.controls.length <= 2) { this.toast('道路至少保留两个控制点。', true); return; }
    const before = this.captureBefore(new Set([existing.id]), 'geometry');
    const road = this.selectedRoad(); if (!road) return;
    road.controls.splice(this.selectedNode, 1); this.selectedNode = undefined;
    this.refreshRoadGeometry(new Set([road.id])); this.record(before); this.updateAll(); this.toast('已删除节点。');
  }
  private deleteSelectedRoad(): void {
    const road = this.selectedRoad(); if (!road) return;
    const before = this.captureFullBefore();
    try { deleteRoadPaths(this.project, new Set([road.id])); }
    catch (error) { this.toast(String(error), true); return; }
    this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNode = undefined; this.selectedNodeKeys = []; this.selectedCrossingId = undefined; this.naming = undefined;
    this.record(before, true); this.updateAll(); this.toast('道路已删除，可一次撤销；手动孤立设施已保留提示。');
  }
  private duplicateSelectedRoad(): void {
    const road = this.selectedRoad(); if (!road) return;
    const before = this.captureFullBefore();
    const copy: RoadPath = { ...structuredClone(road), id: this.uid('road'), name: `${road.name} 副本`, controls: road.controls.map(control => ({ ...control, x: control.x + 22, z: control.z + 18 })) };
    this.project.roads.push(copy);
    this.project.crossings.push(...detectCrossings(this.project, copy).map(crossing => ({ ...crossing, relation: 'same' as const, kind: 'same-level' as const })));
    const affected = new Set<string>([copy.id]);
    for (const crossing of this.project.crossings) if (crossing.roadA === copy.id) affected.add(crossing.roadB); else if (crossing.roadB === copy.id) affected.add(crossing.roadA);
    this.refreshInfrastructure(affected);
    this.selectedRoadId = copy.id; this.record(before); this.updateAll(); this.toast('道路已复制。');
  }
  private cancelNaming(): void { this.naming = undefined; this.tool = 'select'; this.updateToolState(); this.renderInspector(); this.updateRender(); }
  private applyNaming(whole: boolean): void {
    if (!this.naming) return;
    const road = this.project.roads.find(item => item.id === this.naming!.roadId); if (!road) return;
    const name = this.naming.name.trim(); if (!name) { this.toast('道路名称不能为空。', true); return; }
    const before = cloneProject(this.project);
    try {
      const anchors = whole ? [{ roadId: road.id, t: 0 }, { roadId: road.id, t: 1 }] : this.naming.anchors;
      writeNamingPath(this.project, name, anchors, this.naming.pathId, this.naming.nameId);
    } catch (error) { this.toast(String(error), true); return; }
    this.naming = undefined; this.tool = 'select'; this.record(before); this.updateAll();
    this.toast(whole ? '已更新整条道路名称。' : '已更新命名范围。');
  }
  private deleteNameRange(id: string): void {
    const existing=this.selectedRoad();if(!existing||existing.locked)return;
    const before=this.captureBefore(new Set([existing.id]),'metadata');
    const road=this.selectedRoad();if(!road)return;
    const removed=road.nameRanges.find(r=>r.id===id);
    road.nameRanges=road.nameRanges.filter(r=>r.id!==id);
    if(removed?.nameId&&road.roadNameId===removed.nameId){road.roadNameId=`name:uncovered:${road.id}`;road.name='未命名道路';this.project.roadNames??={};this.project.roadNames[road.roadNameId]={primaryText:road.name,kind:'urban'};}
    this.syncAfterRoadMutation(new Set([road.id]),'metadata');this.record(before);this.updateAll();
  }
  private deleteSpeedRange(id: string): void {
    const existing = this.selectedRoad(); if (!existing) return;
    const before = this.captureBefore(new Set([existing.id]), 'metadata');
    const road = this.selectedRoad(); if (!road) return;
    road.speedRanges = road.speedRanges.filter(range => range.id !== id);
    this.syncAfterRoadMutation(new Set([road.id]), 'speed');
    this.record(before); this.updateAll();
  }
  private deleteElevationKey(id: string): void {
    const existing = this.selectedRoad(); if (!existing) return;
    const before = this.captureBefore(new Set([existing.id]), 'elevation');
    const road = this.selectedRoad(); if (!road) return;
    road.elevationKeys = road.elevationKeys.filter(key => key.id !== id);
    this.syncAfterRoadMutation(new Set([road.id]), 'elevation-or-structure');
    this.record(before); this.updateAll();
  }
  private promptCrossingDecision(before:CityProject):void {
    const oldIds=new Set(before.crossings.map(c=>c.id));
    const added=this.project.crossings.filter(c=>c.relation==='same'&&!oldIds.has(c.id)&&c.decision!=='pending'&&c.connectionIntent!=='junction-endpoint');
    if(!added.length)return;
    const roadById = new Map(this.project.roads.map(r => [r.id, r]));
    const highwayAdded: RoadCrossing[] = [];
    for(const crossing of added) {
      const a = roadById.get(crossing.roadA), b = roadById.get(crossing.roadB);
      if ((a && isHighwayRoad(a, crossing.tA)) || (b && isHighwayRoad(b, crossing.tB))) {
        crossing.decision = 'pending';
        highwayAdded.push(crossing);
      } else {
        crossing.decision = 'flat';
        crossing.kind = 'same-level';
      }
    }
    if (highwayAdded.length) {
      this.refreshInfrastructure(new Set(highwayAdded.flatMap(c=>[c.roadA,c.roadB])));
    }
  }

  private crossingChoices(crossings:RoadCrossing[]):string {
    const pendingFlatCount = crossings.filter(c => {
      if (c.relation !== 'same' || c.decision !== 'pending') return false;
      const a = this.project.roads.find(r => r.id === c.roadA), b = this.project.roads.find(r => r.id === c.roadB);
      if (!a || !b || isHighwayRoad(a, c.tA) || isHighwayRoad(b, c.tB)) return false;
      return Math.abs((pointOnRoadAt(a, c.tA).y + heightAt(this.project, a, c.tA)) - (pointOnRoadAt(b, c.tB).y + heightAt(this.project, b, c.tB))) < 1.2;
    }).length;
    return `<section class="cb-card"><h3>交汇与立交管理 · ${crossings.length}</h3><p class="cb-hint">同高程普通道路相交默认设为平交（高速主线默认不平交）。可在下方切换连接模式，或点击“交汇与立交”可视化设置上下层关系与匝道。</p>${pendingFlatCount ? `<div class="cb-actions-row"><button type="button" data-action="restore-pending-flat">一键恢复全部同高程平交（${pendingFlatCount}）</button></div>` : ''}${crossings.map(c=>{
      const layers=resolveCrossingLayers(this.project,c);
      const infoA = layers.roadA ? roadElevationAtT(this.project, layers.roadA, c.tA) : undefined;
      const infoB = layers.roadB ? roadElevationAtT(this.project, layers.roadB, c.tB) : undefined;
      const fmtPoint = (name: string, info: ReturnType<typeof roadElevationAtT> | undefined) => {
        if (!info) return name;
        const ramp = info.zone === 'entry-ramp' || info.zone === 'exit-ramp' ? `·${info.zone === 'entry-ramp' ? '入坡缓和' : '出坡缓和'} ${info.gradePct.toFixed(1)}%` : '';
        return `${name}(${info.relativeY >= 0 ? '+' : ''}${info.relativeY.toFixed(1)}m${ramp})`;
      };
      const hasHighway = Boolean((layers.roadA && isHighwayRoad(layers.roadA, c.tA)) || (layers.roadB && isHighwayRoad(layers.roadB, c.tB)));
      const side=crossingLocationLabel(this.project,c);
      const value=c.decision==='pending'?'unconnected':layers.separated?'separate':c.relation;
      const sepLabel=layers.separated?`立体分离（${layers.upperName} 在上）`:`立体分离（设上层道路）`;
      const options: Array<[string, string]> = [
        ['unconnected', '不连接（待设置）'],
        ...(!hasHighway ? [['same', '普通平交'] as [string, string]] : []),
        ['separate', sepLabel],
        ['agent', 'Agent 立交'],
      ];
      return `<div class="cb-crossing-choice"><strong>${esc(fmtPoint(layers.nameA, infoA))} × ${esc(fmtPoint(layers.nameB, infoB))}${side ? `（${esc(side)}）` : ''}</strong><div class="cb-actions-row"><select data-crossing-choice="${esc(c.id)}" aria-label="交汇方式 ${esc(c.id)}">${options.map(([key,label])=>`<option value="${key}" ${value===key?'selected':''}>${esc(label)}</option>`).join('')}</select><button data-action="focus-crossing" data-id="${esc(c.id)}">交汇与立交</button></div></div>`;
    }).join('')}</section>`;
  }

  private setCrossingUpperRoad(crossingId: string, upperRoadId: string, separationStyle?: 'over' | 'under'): void {
    const crossing = this.crossingById(crossingId); if (!crossing) return;
    if (upperRoadId !== crossing.roadA && upperRoadId !== crossing.roadB) return;
    const layers = resolveCrossingLayers(this.project, crossing);
    const lowerIsRoadA = upperRoadId === crossing.roadB;
    const lowerRoad = lowerIsRoadA ? layers.roadA : layers.roadB;
    const lowerT = lowerIsRoadA ? crossing.tA : crossing.tB;
    const lowerY = lowerIsRoadA ? layers.yA : layers.yB;
    const upperRoad = lowerIsRoadA ? layers.roadB : layers.roadA;
    const upperT = lowerIsRoadA ? crossing.tB : crossing.tA;
    const terrainY = terrainHeightAt(this.project, crossing.point);
    const lowerStructure = lowerRoad ? roadSectionStructureAt(lowerRoad, lowerT).structure : 'ground';
    const upperStructure = upperRoad ? roadSectionStructureAt(upperRoad, upperT).structure : 'ground';
    const lowerIsSubterranean = lowerStructure === 'tunnel' || lowerStructure === 'sunken' || (lowerY <= terrainY - 1.2 && upperStructure !== 'elevated');
    const useUnder = separationStyle === 'under'
      || (!separationStyle && (lowerIsSubterranean || crossing.relation === (lowerIsRoadA ? 'a-under' : 'b-under')));

    // When editing an Agent Interchange, keep 'agent' mode intact while setting upper/lower order and separating co-planar heights!
    if (crossing.relation === 'agent') {
      const roadAId = crossing.roadA, roadBId = crossing.roadB;
      const before = this.captureBefore(new Set([roadAId, roadBId]), 'elevation');
      const activeCrossing = this.crossingById(crossingId); if (!activeCrossing) return;
      activeCrossing.preferredUpperRoadId = upperRoadId;
      for (const plan of this.project.interchangePlans ?? []) {
        if (planMatchesCrossing(plan, activeCrossing)) {
          plan.preferredUpperRoadId = upperRoadId;
        }
      }
      const needDelta = Math.max(4.5, activeCrossing.clearance || 6);
      const wrongOrder = upperRoadId === roadAId ? (layers.yA - layers.yB < needDelta - 0.5) : (layers.yB - layers.yA < needDelta - 0.5);
      if (wrongOrder) {
        const strategy: LocalCrossingSeparationStrategy = useUnder
          ? (upperRoadId === roadAId ? 'lower-B' : 'lower-A')
          : (upperRoadId === roadAId ? 'lift-A' : 'lift-B');
        try {
          applyLocalCrossingSeparation(this.project, activeCrossing, { strategy, upperRoadId, clearance: Math.max(6.5, activeCrossing.clearance || 6.5), preserveAgentMode: true });
          this.syncAfterRoadMutation(new Set([roadAId, roadBId]), 'elevation-or-structure');
        } catch (error) {
          this.toast(String(error), true);
        }
      }
      this.record(before); this.updateAll();
      this.toast(`已在立交规划中设定「${upperRoadId === roadAId ? layers.nameA : layers.nameB}」位于上层。`);
      return;
    }

    const relation: VerticalRelation = useUnder
      ? (lowerIsRoadA ? 'a-under' : 'b-under')
      : (upperRoadId === crossing.roadA ? 'a-over' : 'b-over');
    this.setCrossingRelation(relation, crossingId);
  }

  private setCrossingUnifiedMode(crossingId: string, mode: 'unconnected' | 'same' | 'separate' | 'agent'): void {
    const crossing = this.crossingById(crossingId); if (!crossing) return;
    if (mode === 'unconnected') {
      this.leaveCrossingUnconnected(crossingId);
      return;
    }
    if (mode === 'separate') {
      const layers = resolveCrossingLayers(this.project, crossing);
      this.setCrossingUpperRoad(crossingId, layers.upperRoad?.id ?? crossing.roadA);
      return;
    }
    this.setCrossingRelation(mode === 'agent' ? 'agent' : 'same', crossingId);
  }

  private leaveCrossingUnconnected(id:string):void {
    const existing=this.crossingById(id);if(!existing)return;
    const prevRelation = existing.relation;
    const affected = new Set([existing.roadA, existing.roadB]);
    const focus: ScopedFocusRegion = { point: existing.point, radiusMeters: 90 };
    const before=this.captureBefore(affected,'topology', focus);
    const crossing=this.crossingById(id);if(!crossing)return;
    crossing.decision='pending';crossing.relation='same';crossing.kind='same-level';crossing.elevationResolved=false;
    // An explicitly connected endpoint at this crossing must also be disconnected.
    this.project.connections=this.project.connections.filter(connection=>{
      if(![connection.fromRoadId,connection.toRoadId].includes(crossing.roadA)||![connection.fromRoadId,connection.toRoadId].includes(crossing.roadB))return true;
      const road=this.project.roads.find(r=>r.id===connection.fromRoadId);if(!road)return true;
      const p=pointOnRoadAt(road,connection.fromEnd==='start'?0:1);return Math.hypot(p.x-crossing.point.x,p.z-crossing.point.z)>.5;
    });
    if (prevRelation === 'same' || prevRelation === 'agent') {
      this.syncAfterRoadMutation(affected, 'topology-junctions', false, focus);
    } else {
      this.syncAfterRoadMutation(affected, 'elevation-or-structure', false, focus);
    }
    pruneEmptyInterchangePlans(this.project);
    this.selectedJunctionId = this.project.junctions.find(j => j.crossingIds.includes(crossing.id))?.id;
    this.record(before);this.updateAll();
  }

  private setCrossingRelation(relation: VerticalRelation, id=this.selectedCrossingId): void {
    const existing = this.crossingById(id); if (!existing) return;
    const existingRoadA = this.project.roads.find(r => r.id === existing.roadA);
    const existingRoadB = this.project.roads.find(r => r.id === existing.roadB);
    if (relation === 'same' && ((existingRoadA && isHighwayRoad(existingRoadA, existing.tA)) || (existingRoadB && isHighwayRoad(existingRoadB, existing.tB)))) {
      this.toast('高速公路主线为封闭通道，禁止设为普通平面交叉！请选择立体分离或高速出入口互通。', true);
      return;
    }
    const prevRelation = existing.relation;
    const affected = new Set<string>([existing.roadA, existing.roadB]);
    const focus: ScopedFocusRegion = { point: existing.point, radiusMeters: 90 };
    const before = this.captureBefore(affected, 'topology', focus);
    const crossing = this.crossingById(existing.id); if (!crossing) return;
    const roadA = this.project.roads.find(r => r.id === crossing.roadA);
    const roadB = this.project.roads.find(r => r.id === crossing.roadB);
    const alreadySeparatedInOrder = (() => {
      if (relation === 'same' || relation === 'agent' || !roadA || !roadB) return false;
      if (!roadA.elevationModel && !roadB.elevationModel) return false;
      const yA = pointOnRoadAt(roadA, crossing.tA).y + heightAt(this.project, roadA, crossing.tA);
      const yB = pointOnRoadAt(roadB, crossing.tB).y + heightAt(this.project, roadB, crossing.tB);
      const wantAOver = relation === 'a-over' || relation === 'b-under';
      return wantAOver ? (yA - yB >= 1.2) : (yB - yA >= 1.2);
    })();
    const wantAOver = relation === 'a-over' || relation === 'b-under';
    if (relation !== 'same' && relation !== 'agent') {
      crossing.preferredUpperRoadId = wantAOver ? crossing.roadA : crossing.roadB;
    }
    crossing.relation = relation;
    crossing.elevationResolved = alreadySeparatedInOrder;
    crossing.decision = relation === 'same' ? 'flat' : relation === 'agent' ? 'agent' : 'separate';
    crossing.kind = relation === 'same' ? 'same-level' : relation === 'agent' ? 'agent' : relation.endsWith('under') ? 'underpass' : 'overpass';
    const touchesGradeSep = (prevRelation !== 'same' && prevRelation !== 'agent') || (relation !== 'same' && relation !== 'agent');
    this.syncAfterRoadMutation(affected, touchesGradeSep ? 'elevation-or-structure' : 'topology-junctions', false, focus);
    const changed = relation.startsWith('a-') ? roadA : relation.startsWith('b-') ? roadB : undefined;
    const currentYA = roadA ? pointOnRoadAt(roadA, crossing.tA).y + heightAt(this.project, roadA, crossing.tA) : 0;
    const currentYB = roadB ? pointOnRoadAt(roadB, crossing.tB).y + heightAt(this.project, roadB, crossing.tB) : 0;
    const stillCoplanar = relation !== 'same' && relation !== 'agent' && (wantAOver ? currentYA - currentYB < 4.2 : currentYB - currentYA < 4.2);
    if (!alreadySeparatedInOrder && ((changed && maxGrade(this.project, changed) > 12) || (stillCoplanar && (roadA?.elevationModel || roadB?.elevationModel)))) {
      const upperRoadId = wantAOver ? crossing.roadA : crossing.roadB;
      const primaryStrategy: LocalCrossingSeparationStrategy = relation === 'a-under' ? 'lower-A'
        : relation === 'b-under' ? 'lower-B'
          : relation === 'a-over' ? 'lift-A' : 'lift-B';
      let separatedLocally = false;
      for (const strategy of [primaryStrategy, 'split'] as const) {
        try {
          applyLocalCrossingSeparation(this.project, crossing, {
            strategy,
            upperRoadId,
            clearance: Math.max(6, crossing.clearance || 6.5),
            preserveAgentMode: false,
          });
          this.syncAfterRoadMutation(affected, 'elevation-or-structure', false, focus);
          separatedLocally = true;
          break;
        } catch { /* Try split if one road is locked */ }
      }
      if (!separatedLocally) {
        crossing.relation = 'agent'; crossing.kind = 'agent'; crossing.decision = 'agent';
        this.syncAfterRoadMutation(affected, 'topology-junctions', false, focus);
        this.toast('局部过渡受锁定约束限制，已保留为 Agent 工程需求。', true);
      }
    }
    if (crossing.relation !== 'agent') pruneEmptyInterchangePlans(this.project);
    this.selectedJunctionId = this.project.junctions.find(j => j.crossingIds.includes(crossing.id))?.id;
    this.record(before); this.updateAll(); this.toast('交汇与高程关系已更新。');
  }
  private confirmPendingConnection(): void {
    const pending = this.pendingConnection; if (!pending) return;
    if (![pending.from.roadId, pending.to.roadId].every(id => this.project.roads.some(road => road.id === id))) { this.pendingConnection = undefined; this.updatePendingBar(); return; }
    const exists = this.project.connections.some(item =>
      (item.fromRoadId === pending.from.roadId && item.fromEnd === pending.from.end && item.toRoadId === pending.to.roadId && item.toEnd === pending.to.end)
      || (item.toRoadId === pending.from.roadId && item.toEnd === pending.from.end && item.fromRoadId === pending.to.roadId && item.fromEnd === pending.to.end));
    if (!exists) {
      const affected = new Set([pending.from.roadId, pending.to.roadId]);
      const before = this.captureBefore(affected, 'topology');
      this.project.connections.push({ id: this.uid('connection'), fromRoadId: pending.from.roadId, fromEnd: pending.from.end, toRoadId: pending.to.roadId, toEnd: pending.to.end, explicit: true });
      this.syncAfterRoadMutation(affected, 'geometry-or-topology');
      this.record(before);
    }
    this.pendingConnection = undefined; this.updatePendingBar(); this.updateAll(); this.toast('已建立道路连接。');
  }

  private resetJunctionLanes(): void {
    if (!this.selectedJunctionId) return;
    const before = this.captureFullBefore();
    const junction = this.junctionById(this.selectedJunctionId);
    if (!junction) return;
    resetJunctionLanePlans(this.project, junction);
    this.record(before); this.updateAll();
    this.toast('已恢复默认进口车道配置。');
  }

  private applyPresetToAllJunctions(): void {
    const presetId = this.project.junctionPresetId ?? 'auto';
    if (!this.project.junctions.some(junction => !junction.locked && !junction.agentTask)) { this.toast('没有可应用的未锁定路口。'); return; }
    const before = this.captureFullBefore();
    const targets = this.project.junctions.filter(junction => !junction.locked && !junction.agentTask);
    for (const junction of targets) applyJunctionPreset(this.project, junction, presetId);
    this.record(before); this.updateAll(); this.toast(`已将“${JUNCTION_PRESETS[presetId].label}”应用到 ${targets.length} 个路口。`);
  }

  private regenerateJunction(restore: boolean): void {
    const existing = this.junctionById(this.selectedJunctionId);
    if (!existing) return;
    if (existing.agentTask && !restore) { this.toast('该路口已交给 Agent；请先取消标记或恢复自动。', true); return; }
    const before = this.captureFullBefore();
    const junction = this.junctionById(existing.id);
    if (!junction) return;
    if (!restore && junction.source === 'manual') {
      refreshJunctionFacilities(this.project, junction);
      this.record(before); this.updateAll();
      this.toast('已重新生成自动设施，路口范围和人工标线保留。'); return;
    }
    if (restore) {
      this.project.markings = this.project.markings.filter(marking => marking.junctionId !== junction.id);
      this.project.signals = this.project.signals.filter(signal => signal.junctionId !== junction.id);
      this.project.streetlights = this.project.streetlights.filter(light => light.junctionId !== junction.id);
      junction.source = 'auto'; junction.locked = false; junction.agentTask = false;
    }
    rebuildJunctions(this.project, new Set(junction.roadIds), true, junction.id);
    rebuildEngineering(this.project, new Set(junction.roadIds));
    const replacement = this.project.junctions.find(item => item.roadIds.length === junction.roadIds.length && item.roadIds.every(id => junction.roadIds.includes(id)));
    this.selectedJunctionId = replacement?.id;
    this.record(before); this.updateAll();
    this.toast(restore ? '已恢复自动生成结果。' : '路口自动设施已重新生成，人工调整保留。');
  }

  private toggleEngineeringAgent(): void {
    const existing = this.crossingById(this.selectedCrossingId);
    if (!existing) return;
    if (!this.project.engineering.some(work => work.crossingId === existing.id)) { this.toast('这个交叉没有桥隧工程。'); return; }
    const before = this.captureFullBefore();
    const works = this.project.engineering.filter(work => work.crossingId === existing.id);
    const next = !works.every(work => work.agentTask);
    for (const work of works) { work.agentTask = next; work.source = next ? 'agent' : 'auto'; work.locked = next; }
    this.record(before); this.updateAll();
    this.toast(next ? '桥隧工程已整体交给 Agent。' : '已取消桥隧 Agent 标记。');
  }

  private toggleJunctionAgent(): void {
    if (!this.selectedJunctionId) return;
    const before = this.captureFullBefore();
    const junction = this.junctionById(this.selectedJunctionId);
    if (!junction) return;
    junction.agentTask = !junction.agentTask;
    junction.locked = junction.agentTask;
    junction.source = junction.agentTask ? 'agent' : 'auto';
    if (junction.agentTask) junction.note = `整体交给 Agent：${junction.roadIds.map(id => this.roadName(id)).join(' / ')}；保留当前 ${junction.laneConnections.length} 条车道连接。`;
    else junction.note = undefined;
    this.record(before); this.updateAll();
    this.toast(junction.agentTask ? '已整体标记为 Agent 工程。' : '已取消 Agent 标记。');
  }

  private addMarking(): void {
    if (!this.selectedJunctionId) return;
    const before = this.captureFullBefore();
    const junction = this.junctionById(this.selectedJunctionId);
    if (!junction) return;
    const marking: Marking = {
      id: this.uid('mark'), junctionId: junction.id, roadId: junction.roadIds[0], kind: 'hatch',
      position: { x: junction.point.x, y: junction.point.y, z: junction.point.z },
      heading: junction.approaches[0]?.heading ?? 0, length: 6, width: 3, source: 'manual', locked: false,
    };
    this.project.markings.push(marking);
    this.selectedMarkingId = marking.id; this.selectedJunctionId = undefined;
    this.record(before); this.updateAll();
  }

  private rotateFacility(kind: 'marking' | 'signal' | 'light', delta: number): void {
    const before = this.captureFullBefore();
    if (kind === 'marking') {
      const item = this.project.markings.find(value => value.id === this.selectedMarkingId); if (!item) return;
      item.heading += delta; item.source = 'manual';
      const junction = this.junctionById(item.junctionId);
      if (junction) constrainJunctionMarkings(this.project, junction);
    }
    if (kind === 'signal') { const item = this.project.signals.find(value => value.id === this.selectedSignalId); if (!item) return; item.heading += delta; item.source = 'manual'; }
    if (kind === 'light') { const item = this.project.streetlights.find(value => value.id === this.selectedLightId); if (!item) return; item.heading += delta; item.source = 'manual'; }
    this.record(before); this.updateAll();
  }

  private deleteFacility(kind: 'marking' | 'signal' | 'light'): void {
    const before = this.captureFullBefore();
    if (kind === 'marking') { this.project.markings = this.project.markings.filter(value => value.id !== this.selectedMarkingId); this.selectedMarkingId = undefined; }
    if (kind === 'signal') { this.project.signals = this.project.signals.filter(value => value.id !== this.selectedSignalId); this.selectedSignalId = undefined; }
    if (kind === 'light') { this.project.streetlights = this.project.streetlights.filter(value => value.id !== this.selectedLightId); this.selectedLightId = undefined; }
    this.record(before); this.updateAll();
  }

  private toggleSignalGroup(): void {
    const signal = this.project.signals.find(value => value.id === this.selectedSignalId);
    if (!signal) return;
    this.selectedJunctionId = signal.junctionId; this.selectedSignalId = undefined;
    this.renderInspector(); this.updateRender();
  }

  private setRoadLights(side: 'left' | 'right' | 'both'): void {
    const existing = this.selectedRoad();
    if (!existing) return;
    const before = this.captureBefore(new Set([existing.id]), 'section');
    const road = this.selectedRoad(); if (!road) return;
    road.lightingEnabled=true;road.lightingCustomized=true;
    regenerateRoadLights(this.project, road, road.lightSpacing ?? 45, side);
    this.record(before); this.updateAll();
    this.toast('路灯设计意图已保存，将随道路传给 Agent；二维不绘制单盏路灯。');
  }

  private clearRoadLights(): void {
    const existing = this.selectedRoad();
    if (!existing) return;
    const before = this.captureBefore(new Set([existing.id]), 'section');
    const road = this.selectedRoad(); if (!road) return;
    road.lightingEnabled=false;road.lightingCustomized=true;
    this.project.streetlights = this.project.streetlights.filter(light => !(light.roadId === road.id && light.source === 'auto' && !light.locked));
    this.record(before); this.updateAll();
  }

  private renderInspector(): void {
    const inspector = this.q<HTMLElement>('#cb-inspector');
    const open = this.interchange?.active || this.planning?.active || !!this.selectedRoadId || !!this.selectedCrossingId || !!this.selectedJunctionId || !!this.selectedTollPlazaId || !!this.selectedRoundaboutId || !!this.selectedMarkingId || !!this.selectedSignalId || !!this.selectedLightId || !!this.selectedObjectId || !!this.selectedFacilityId || !!this.selectedDevelopmentAreaId || (this.selectedBlockIds?.size ?? 0) > 0 || !!this.naming || this.tool === 'draw' || !!this.extend || !!this.objectMode || !!this.spatialMode;
    this.root.querySelector('.cb-app')?.classList.toggle('inspector-collapsed', !open);
    if (this.interchange?.renderInspector(inspector)) return;
    if (this.planning?.renderInspector(inspector)) { this.interchange?.setEmbeddedPlan(undefined); return; }
    const tollPlaza = (this.project.tollPlazas ?? []).find(p => p.id === this.selectedTollPlazaId);
    if (tollPlaza) { this.interchange?.setEmbeddedPlan(undefined); inspector.innerHTML = this.tollPlazaPanel(tollPlaza); return; }
    const facility = (this.project.cityFacilities ?? []).find(f => f.id === this.selectedFacilityId);
    if (facility) { this.interchange?.setEmbeddedPlan(undefined); inspector.innerHTML = this.facilityPanel(facility); return; }
    const area = (this.project.developmentAreas ?? []).find(a => a.id === this.selectedDevelopmentAreaId);
    if (area) { this.interchange?.setEmbeddedPlan(undefined); inspector.innerHTML = this.developmentAreaPanel(area); return; }
    if ((this.selectedBlockIds?.size ?? 0) > 0 && !this.selectedRoadId) {
      this.interchange?.setEmbeddedPlan(undefined);
      inspector.innerHTML = this.blocksBatchPanel();
      return;
    }
    const object = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
    if (object) { this.interchange?.setEmbeddedPlan(undefined); inspector.innerHTML = this.objectPanel(object); return; }
    if (this.selectedMarkingId) { const marking = this.project.markings.find(item => item.id === this.selectedMarkingId); if (marking) { this.interchange?.setEmbeddedPlan(undefined); inspector.innerHTML = this.markingPanel(marking); return; } }
    if (this.selectedSignalId) { const signal = this.project.signals.find(item => item.id === this.selectedSignalId); if (signal) { this.interchange?.setEmbeddedPlan(undefined); inspector.innerHTML = this.signalPanel(signal); return; } }
    if (this.selectedLightId) { const light = this.project.streetlights.find(item => item.id === this.selectedLightId); if (light) { this.interchange?.setEmbeddedPlan(undefined); inspector.innerHTML = this.streetlightPanel(light); return; } }
    if (this.naming) { this.interchange?.setEmbeddedPlan(undefined); inspector.innerHTML = this.namingPanel(); return; }
    const crossing = this.crossingById(this.selectedCrossingId);
    if (crossing) { inspector.innerHTML = this.crossingPanel(crossing); return; }
    this.interchange?.setEmbeddedPlan(undefined);
    const rbDirect = (this.project.roundabouts ?? []).find(rb => rb.id === this.selectedRoundaboutId);
    if (rbDirect) {
      const linked = rbDirect.linkedJunctionId ? this.junctionById(rbDirect.linkedJunctionId) : undefined;
      inspector.innerHTML = this.roundaboutPanel(rbDirect, linked);
      return;
    }
    const junction = this.junctionById(this.selectedJunctionId);
    if (junction) { inspector.innerHTML = this.junctionPanel(junction); return; }
    const road = this.selectedRoad();
    if (road) {
      if (this.updateRoadInspectorInPlace(inspector, road)) return;
      inspector.innerHTML = this.roadPanel(road);
      return;
    }
    inspector.innerHTML = this.defaultPanel();
  }

  private roadPanelStructSig(road: RoadPath): string {
    const crossings = this.project.crossings.filter(c => c.roadA === road.id || c.roadB === road.id).length;
    const structs = (this.project.roadStructures ?? []).filter(s => s.roadId === road.id).length;
    const gtSig = (road.gradeTransitions ?? []).map(gt =>
      `${gt.id}:${gt.t.toFixed(4)}:${gt.beforePresetId}:${gt.afterPresetId}:${gt.upgradedSide}:${gt.note ?? ''}`).join(',');
    const specSig = (road.sectionSpecs ?? []).map(s =>
      `${s.id}:${s.start.toFixed(4)}-${s.end.toFixed(4)}:${s.presetId}:${s.lanes ?? ''}:${s.speedLimit ?? ''}:${s.name ?? ''}:${s.structure ?? ''}:${s.relativeHeight ?? ''}:${s.locked ? 1 : 0}`).join(',');
    const gtPreviewSig = this.gradeTransitionPreview?.roadId === road.id
      ? `${this.gradeTransitionPreview.t.toFixed(4)}:${this.gradeTransitionPreview.upgradedSide}:${this.gradeTransitionPreview.targetPresetId}`
      : '';
    return [
      road.id,
      road.presetId,
      road.serviceRoad ? 1 : 0,
      crossings,
      structs,
      gtSig,
      specSig,
      this.selectedTransitionId ?? '',
      this.selectedSectionSpecId ?? '',
      this.gradeTransitionPickRoadId === road.id ? 1 : 0,
      gtPreviewSig,
      road.nameRanges.length,
      road.speedRanges.length,
      road.constraints?.length ?? 0,
      this.selectedNodeKeys.length,
      this.selectedBlockIds?.size ?? 0,
      this.structureAdjust?.roadId === road.id ? 1 : 0,
      road.locked ? 1 : 0,
      road.routeCode ?? '',
      road.routeId ?? '',
      effectiveRoadTollMode(this.project, road),
    ].join('|');
  }

  private updateRoadInspectorInPlace(inspector: HTMLElement, road: RoadPath): boolean {
    const form = inspector.querySelector<HTMLFormElement>('form[data-form="road-main"]');
    if (!form || form.dataset.id !== road.id) return false;
    if (form.dataset.roadStructSig !== this.roadPanelStructSig(road)) return false;

    const h1 = inspector.querySelector<HTMLElement>('h1');
    if (h1) h1.textContent = road.name;
    const presetSelect = form.querySelector<HTMLSelectElement>('[data-road-grade]');
    if (presetSelect) presetSelect.value = road.presetId;
    const nameInput = form.querySelector<HTMLInputElement>('input[name="name"]');
    if (nameInput && nameInput.value !== road.name) nameInput.value = road.name;
    const speedInput = form.querySelector<HTMLInputElement>('input[name="speed"]');
    if (speedInput && Number(speedInput.value) !== road.speedLimit) speedInput.value = String(road.speedLimit);
    const namingSelect = form.querySelector<HTMLSelectElement>('select[name="namingStatus"]');
    if (namingSelect) namingSelect.value = effectiveRoadNamingStatus(road);

    const previewWrap = form.querySelector<HTMLElement>('[data-cb-road-lane-preview]');
    if (previewWrap) previewWrap.innerHTML = this.roadLanePreview(road);

    const lanesStrong = form.querySelector<HTMLElement>('[data-road-adjust="lanes"]')?.parentElement?.querySelector('strong');
    if (lanesStrong) lanesStrong.textContent = String(laneCountOf(road));
    const widthSmall = form.querySelector<HTMLElement>('[data-road-adjust="lanes"]')?.parentElement?.parentElement?.querySelector('small');
    if (widthSmall) widthSmall.textContent = `总宽 ${roadWidth(road).toFixed(1)} m`;
    const medianStrong = form.querySelector<HTMLElement>('[data-road-adjust="medianWidth"]')?.parentElement?.querySelector('strong');
    if (medianStrong) medianStrong.textContent = `${medianWidthOf(road).toFixed(1)} m`;
    const laneWidthStrong = form.querySelector<HTMLElement>('[data-road-adjust="laneWidth"]')?.parentElement?.querySelector('strong');
    if (laneWidthStrong) laneWidthStrong.textContent = `${laneWidthOf(road).toFixed(1)} m`;

    const dir = road.travelDirection ?? 'two-way';
    for (const btn of form.querySelectorAll<HTMLElement>('[data-road-direction]')) {
      btn.classList.toggle('active', btn.dataset.roadDirection === dir);
    }
    const dirSummary = form.querySelector<HTMLElement>('.cb-direction-choice')?.parentElement?.querySelector('small');
    if (dirSummary) dirSummary.textContent = roadDirectionSummary(road);

    const median = medianTypeOf(road);
    for (const btn of form.querySelectorAll<HTMLElement>('[data-road-median]')) {
      btn.classList.toggle('active', btn.dataset.roadMedian === median);
    }
    return true;
  }

  private objectPanel(object: CityObject): string {
    const center = objectCenter(object);
    const line = objectPolyline(object);
    let length = 0;
    for (let i = 1; i < line.length; i++) length += Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.z - line[i - 1]!.z);
    const area = object.geometry.kind === 'polygon' ? Math.abs(object.geometry.points.reduce((sum, point, index) => {
      const next = object.geometry.points[(index + 1) % object.geometry.points.length]!;
      return sum + point.x * next.z - next.x * point.z;
    }, 0)) / 2 : 0;
    const typeLabel = cityObjectTypeLabel(object.type);
    const linear = this.isLinearObject(object.type);
    const width = object.type === 'railway' ? object.width ?? 10.5 : object.width ?? 18;
    const maxWidth = object.type === 'river' ? 2000 : 100;
    const widthField = linear ? `<div class="cb-form"><label>${object.type === 'river' ? '河流宽度 m' : '铁路宽度 m'}</label><input name="width" type="number" min="2" max="${maxWidth}" step="1" value="${width}"><label>曲线</label><select name="smooth"><option value="yes" ${object.smooth ? 'selected' : ''}>平滑曲线</option><option value="no" ${!object.smooth ? 'selected' : ''}>折线</option></select></div>` : '';
    const intent = cityObjectPlanningIntent(object);
    const isPendingLegacy = (this.project.pendingLegacyObjectIds ?? []).includes(object.id);
    return `<h1>${esc(object.name)}</h1>${isPendingLegacy ? `<section class="cb-card"><h3>旧版建筑区域待确认</h3><p class="cb-hint">该旧建筑区域用途尚未明确；未确认前保留原始数据，请明确选择分类：</p><div class="cb-actions-row"><button type="button" class="primary" data-action="legacy-confirm-facility" data-id="${esc(object.id)}">转为城市设施（区域）</button><button type="button" data-action="legacy-confirm-area" data-id="${esc(object.id)}">转为城市开发区</button></div></section>` : ''}${object.type==='terrain'?`<section class="cb-card"><label>地形面标高 m <input type="number" step=".5" data-terrain-elevation value="${object.terrainElevation??object.geometry.points[0]?.y??0}"></label><p class="cb-hint">用于规划道路贴地高程，不生成真实山体网格。</p></section>`:''}<p class="cb-subtitle">${typeLabel} · ${object.locked ? '已锁定' : '可调整'} · ${sourceLabel(object.source)}</p>
      <div class="cb-chips"><span class="cb-chip blue">${object.status === 'draft' ? '草稿' : object.status === 'agent-pending' ? '等待 Agent' : object.status === 'agent-result' ? 'Agent 结果' : '已确认'}</span><span class="cb-chip">${PLANNING_INTENT_LABELS[intent.mode]}</span><span class="cb-chip">${linear ? `${length.toFixed(0)} m` : area > 0 ? `${(area / 10000).toFixed(2)} ha` : '点对象'}</span><span class="cb-chip">${object.constraints.length} 约束</span><span class="cb-chip">${object.agentTaskIds.length} 任务</span></div>
      <section class="cb-card"><h3>规划意图（控制 Agent 自由度）</h3><div class="cb-seg">${(['fixed', 'reference', 'agent_design'] as const).map(m => `<button type="button" data-action="object-intent" data-mode="${m}" class="${intent.mode === m ? 'active' : ''}">${PLANNING_INTENT_LABELS[m]}</button>`).join('')}</div><p class="cb-hint">${intent.mode === 'agent_design' ? '已授权 Agent 在对象边界及周边道路约束内自主生成具体细节；无需手工填充单栋建筑或精确等高线。' : intent.mode === 'fixed' ? '已确定规划：Agent 严格保持边界、类型与核心设计，不得重塑。' : '参考性规划：Agent 以绘制范围与描述为主要依据并适度优化衔接。'}</p></section>
      <form class="cb-card" data-form="object-main" data-id="${esc(object.id)}">
        <h3>设计意图</h3>
        <div class="cb-form"><label>名称</label><input name="name" value="${esc(object.name)}"><label>备注</label><textarea name="note" rows="3" placeholder="例如：这里需要明显起伏的山体，边缘过渡到城市平原，保留山谷并允许道路穿越。">${esc(object.note)}</textarea></div>
        ${widthField}
        ${object.type==='railway'?`<div class="cb-form"><label>股道</label><select name="trackCount"><option value="2" ${(object.trackCount??2)===2?'selected':''}>双线并行（默认）</option><option value="1" ${object.trackCount===1?'selected':''}>单线</option></select><label>双线中心距 m</label><input name="trackSpacing" type="number" min="3" max="12" step=".1" value="${object.trackSpacing??4.5}"></div><p class="cb-hint">两条股道共享逻辑中心线，绘制、延伸和移动时保持并行，不增加真实编辑节点。</p>`:''}
        ${object.type === 'terrain' ? `<div class="cb-form"><label>地形类型</label><select name="terrainType"><option value="hill" ${object.terrainType === 'hill' ? 'selected' : ''}>丘陵</option><option value="mountain" ${object.terrainType === 'mountain' ? 'selected' : ''}>山体</option><option value="ridge" ${object.terrainType === 'ridge' ? 'selected' : ''}>山脊</option><option value="valley" ${object.terrainType === 'valley' ? 'selected' : ''}>山谷</option><option value="special" ${object.terrainType === 'special' ? 'selected' : ''}>特殊地形</option></select></div>` : ''}
        ${object.type === 'building' ? `<div class="cb-form"><label>建筑类型</label><input name="buildingType" value="${esc(object.buildingType ?? '')}" placeholder="住宅 / 商业 / 办公"><label>规模</label><select name="scaleHint"><option value="small" ${object.scaleHint === 'small' ? 'selected' : ''}>小</option><option value="medium" ${object.scaleHint === 'medium' ? 'selected' : ''}>中</option><option value="large" ${object.scaleHint === 'large' ? 'selected' : ''}>大</option></select><label>高度</label><select name="heightHint"><option value="low" ${object.heightHint === 'low' ? 'selected' : ''}>低层</option><option value="medium" ${object.heightHint === 'medium' ? 'selected' : ''}>多层</option><option value="high" ${object.heightHint === 'high' ? 'selected' : ''}>高层</option></select><label>风格</label><input name="style" value="${esc(object.style ?? '')}" placeholder="现代 / 传统 / 地标"></div>` : ''}
        <div class="cb-form"><label>特殊要求</label><textarea name="requirements" rows="2" placeholder="退界、沿街商业、广场、天际线等">${esc(object.requirements ?? '')}</textarea></div>
        <div class="cb-actions-row"><button class="primary" type="submit">应用</button><button type="button" data-action="object-task">生成 Agent 任务</button>${object.type === 'railway' ? '<button type="button" data-action="river-extend">延伸铁路</button>' : ''}<button type="button" data-action="object-lock">${object.locked ? '解锁' : '锁定'}</button><button type="button" class="danger" data-action="object-delete">删除</button></div>
        <p class="cb-hint">中心 X ${center.x.toFixed(1)} / Z ${center.z.toFixed(1)}。锁定后 Agent 任务不得修改该对象。</p>
      </form>
      ${object.type === 'river' ? `<section class="cb-card"><h3>局部宽度</h3>${(object.widthProfile ?? []).length ? `<div class="cb-list">${object.widthProfile!.map(point => `<div class="cb-row"><span class="cb-level">${Math.round(point.t * 100)}</span><div><strong>${point.width.toFixed(1)} m</strong><small>位置 ${Math.round(point.t * 100)}%</small></div><button class="danger" data-action="river-width-delete" data-t="${point.t}">删</button></div>`).join('')}</div>` : '<p class="cb-hint">未设置局部宽度时使用整体宽度。</p>'}<form data-form="river-width" data-id="${esc(object.id)}"><div class="cb-form"><label>位置%</label><input name="t" type="number" min="0" max="100" value="50"><label>宽度 m</label><input name="width" type="number" min="2" max="2000" value="${object.width ?? 18}"></div><div class="cb-actions-row"><button type="submit">添加宽度变化</button><button type="button" data-action="river-extend">延伸河流</button><button type="button" data-action="river-branch">创建分支</button></div></form></section>` : ''}
      <section class="cb-card"><h3>空间约束</h3>${object.constraints.length ? `<div class="cb-list">${object.constraints.map(constraint => `<div class="cb-row"><span class="cb-level">${constraint.kind === 'must-keep' ? '保' : constraint.kind === 'no-intrusion' ? '禁' : constraint.kind === 'avoid' ? '避' : '调'}</span><div><strong>${constraintKindLabel(constraint.kind)}</strong><small>${esc(constraint.note)}</small></div><button class="danger" data-action="constraint-delete" data-id="${esc(constraint.id)}">删</button></div>`).join('')}</div>` : '<p class="cb-hint">记录必须保留、不允许侵入、尽量避开或可以调整的关系。</p>'}<form data-form="constraint" data-id="${esc(object.id)}"><div class="cb-form"><label>类型</label><select name="kind"><option value="must-keep">必须保留</option><option value="no-intrusion">不允许侵入</option><option value="avoid">尽量避开</option><option value="adjustable">可以适当调整</option></select><label>关联对象 ID</label><input name="targetId" placeholder="可选"><label>说明</label><input name="note" placeholder="例如：不得侵入主干路红线"></div><div class="cb-actions-row"><button type="submit">添加约束</button></div></form></section>`;
  }

  private cycleJunctionLane(value: string): void {
    if (!this.selectedJunctionId) return;
    const [approachIndex, laneIndex] = value.split(':').map(Number);
    if (!Number.isInteger(approachIndex) || !Number.isInteger(laneIndex)) return;
    const before = this.captureFullBefore();
    const junction = this.junctionById(this.selectedJunctionId); if (!junction) return;
    const ai = approachIndex as number, li = laneIndex as number;
    const approach = junction.approaches[ai]!; if (!approach) return;
    const order = LANE_MOVEMENTS;
    const current = approach.laneMovements?.[li] ?? 'all';
    const next = order[(order.indexOf(current) + 1) % order.length]!;
    const plans = junction.approaches.map(item => [...(item.laneMovements ?? Array.from({ length: item.laneCount }, () => 'all' as LaneMovement))]);
    plans[ai]![li] = next;
    applyJunctionLanePlans(this.project, junction, plans);
    this.record(before); this.updateAll();
  }

  private adjustRoadSetting(field: string, delta: number): void {
    const existing = this.selectedRoad(); if (!existing) return;
    const before = this.captureBefore(new Set([existing.id]), 'section');
    const road = this.selectedRoad(); if (!road) return;
    if (field === 'lanes') road.lanes = Math.max(1, Math.min(12, laneCountOf(road) + delta));
    else if (field === 'laneWidth') road.laneWidth = Math.max(2.4, Math.min(5, Number((laneWidthOf(road) + delta).toFixed(1))));
    else if (field === 'medianWidth') road.medianWidth = Math.max(0, Math.min(12, Number((medianWidthOf(road) + delta).toFixed(1))));
    this.syncAfterRoadMutation(new Set([road.id]), 'section-geometry');
    this.record(before); this.updateAll();
  }

  private setRoadDirection(direction: NonNullable<RoadPath['travelDirection']>): void {
    const existing = this.selectedRoad(); if (!existing || (existing.travelDirection ?? 'two-way') === direction) return;
    const before = this.captureBefore(new Set([existing.id]), 'section');
    const road = this.selectedRoad(); if (!road) return;
    road.travelDirection = direction;
    this.syncAfterRoadMutation(new Set([road.id]), 'section-geometry', true);
    this.record(before); this.updateAll();
  }

  private setRoadMedian(medianType: MedianType): void {
    const existing = this.selectedRoad(); if (!existing) return;
    const oldWidth = medianWidthOf(existing);
    const before = this.captureBefore(new Set([existing.id]), 'section');
    const road = this.selectedRoad(); if (!road) return;
    road.medianType = medianType;
    if (medianType === 'none') road.medianWidth = 0;
    else if (medianWidthOf(road) <= 0) road.medianWidth = ROAD_PRESETS[road.presetId].median || 1;
    const widthChanged = medianWidthOf(road) !== oldWidth;
    this.syncAfterRoadMutation(new Set([road.id]), widthChanged ? 'section-geometry' : 'median-style');
    this.record(before); this.updateAll();
  }

  private toggleRoadLock(): void {
    const existing = this.selectedRoad(); if (!existing) return;
    const before = this.captureBefore(new Set([existing.id]), 'metadata');
    const road = this.selectedRoad(); if (!road) return;
    road.locked = !road.locked;
    this.record(before); this.updateAll();
    this.toast(road.locked ? '道路已锁定，Agent 任务不得修改。' : '道路已解锁。');
  }

  private deleteRoadConstraint(id: string): void {
    const existing = this.selectedRoad(); if (!existing) return;
    const before = this.captureBefore(new Set([existing.id]), 'metadata');
    const road = this.selectedRoad(); if (!road) return;
    road.constraints = (road.constraints ?? []).filter(constraint => constraint.id !== id);
    this.record(before); this.updateAll();
  }

  private toggleJunctionLock(): void {
    const junction = this.junctionById(this.selectedJunctionId); if (!junction) return;
    const before = cloneProject(this.project);
    junction.locked = !junction.locked;
    this.record(before); this.updateAll();
    this.toast(junction.locked ? '路口已锁定。' : '路口已解锁。');
  }

  private toggleObjectLock(): void {
    const object = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
    if (!object) return;
    const before = cloneProject(this.project);
    object.locked = !object.locked; object.updatedAt = new Date().toISOString();
    this.record(before); this.updateAll();
    this.toast(object.locked ? '对象已锁定。' : '对象已解锁。');
  }

  private deleteSelectedObject(): void {
    const object = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
    if (!object) return;
    const before = cloneProject(this.project);
    this.project.cityObjects = this.project.cityObjects.filter(item => item.id !== object.id);
    if (['river','lake','railway'].includes(object.type)) { rebuildWaterCrossings(this.project, new Set([object.id])); rebuildRoadSections(this.project); }
    if (object.type === 'terrain') { this.project.revision++; this.refreshRoadGeometry(new Set(this.project.roads.map(r=>r.id))); }
    this.selectedObjectId = undefined; this.selectedObjectIds.delete(object.id);
    this.record(before); this.updateAll();
    this.toast('对象已删除，可撤销。');
  }

  private startRiverExtend(): void {
    const object = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
    if (!object || !this.isLinearObject(object.type)) return;
    this.objectExtendId = object.id;
    this.startObjectTool(object.type);
    this.objectExtendId = object.id;
    this.toast(`从${cityObjectTypeLabel(object.type)}端点附近继续绘制中心线，Enter 合并到当前${cityObjectTypeLabel(object.type)}。`);
  }

  private startRiverBranch(): void {
    const object = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
    if (!object || object.type !== 'river') return;
    this.objectParentId = object.id;
    this.startObjectTool('river');
    this.objectParentId = object.id;
    this.toast('绘制河流分支，分叉处与主河保持父子关系。');
  }

  private deleteRiverWidth(t: number): void {
    const object = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
    if (!object) return;
    const before = cloneProject(this.project);
    object.widthProfile = (object.widthProfile ?? []).filter(point => Math.abs(point.t - t) > 0.02);
    rebuildWaterCrossings(this.project, new Set([object.id]));
    this.record(before); this.updateAll();
  }

  private deleteConstraint(id: string): void {
    const object = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
    if (!object) return;
    const before = cloneProject(this.project);
    object.constraints = object.constraints.filter(constraint => constraint.id !== id);
    this.record(before); this.updateAll();
  }

  private focusObject(id: string): void {
    const object = this.project.cityObjects.find(item => item.id === id);
    if (!object) return;
    this.selectedObjectId = id; this.selectedObjectIds = new Set([id]);
    this.renderer.fit(object.region, 100); this.closeModal();
    this.renderInspector(); this.updateStatus(); this.updateRender();
  }

  private deleteSelectedCityFacility(): void {
    const f = (this.project.cityFacilities ?? []).find(item => item.id === this.selectedFacilityId);
    if (!f) return;
    if (f.locked) { this.toast('设施已锁定，请先解锁。', true); return; }
    const before = cloneProject(this.project);
    this.project.cityFacilities = (this.project.cityFacilities ?? []).filter(item => item.id !== f.id);
    this.selectedFacilityId = undefined;
    this.selectedFacilityIds.delete(f.id);
    this.record(before); this.updateAll();
    this.toast('城市设施已删除，可撤销。');
  }

  private deleteSelectedDevelopmentArea(): void {
    const a = (this.project.developmentAreas ?? []).find(item => item.id === this.selectedDevelopmentAreaId);
    if (!a) return;
    if (a.locked) { this.toast('开发区已锁定，请先解锁。', true); return; }
    const before = cloneProject(this.project);
    this.project.developmentAreas = (this.project.developmentAreas ?? []).filter(item => item.id !== a.id);
    for (const assign of this.project.blockAssignments ?? []) {
      if (assign.developmentAreaId === a.id) assign.developmentAreaId = undefined;
    }
    this.selectedDevelopmentAreaId = undefined;
    this.record(before); this.updateAll();
    this.toast('城市开发区已删除，可撤销。');
  }

  private facilityTypeOptionsHtml(selectedCategory: string, selectedType: string): string {
    let matched = false;
    const groups = FACILITY_CATEGORIES.map(cat => {
      const opts = cat.types.map(t => {
        const isSel = cat.id === selectedCategory && t === selectedType;
        if (isSel) matched = true;
        return `<option value="${esc(cat.id)}:${esc(t)}" ${isSel ? 'selected' : ''}>${esc(t)}</option>`;
      }).join('');
      return `<optgroup label="${esc(cat.label)}">${opts}</optgroup>`;
    }).join('');
    if (!matched && selectedType) {
      return `${groups}<option value="${esc(selectedCategory)}:${esc(selectedType)}" selected>${esc(selectedType)}（当前自定义）</option>`;
    }
    return groups;
  }

  private landUseOptionsHtml(selectedCategory: string, selectedType: string): string {
    let matched = false;
    const groups = LAND_USE_CATEGORIES.map(cat => {
      const opts = cat.types.map(t => {
        const isSel = cat.id === selectedCategory && t === selectedType;
        if (isSel) matched = true;
        return `<option value="${esc(cat.id)}:${esc(t)}" ${isSel ? 'selected' : ''}>${esc(t)}</option>`;
      }).join('');
      return `<optgroup label="${esc(cat.label)}">${opts}</optgroup>`;
    }).join('');
    if (!matched && selectedType) {
      return `${groups}<option value="${esc(selectedCategory)}:${esc(selectedType)}" selected>${esc(selectedType)}（当前自定义）</option>`;
    }
    return groups;
  }

  private openFacilityCreateModal(): void {
    this.showModal('新建城市设施', `
      <form data-form="facility-create-start">
        <div class="cb-form">
          <label>设施类型</label><select name="typeSelection">${this.facilityTypeOptionsHtml('transport', '火车站')}</select>
          <label>自定义类型</label><input name="customType" placeholder="可选，例如：高铁物流港 / 市青少年宫">
          <label>几何表达</label><select name="geometryMode"><option value="point">点位（先定概略位置）</option><option value="area">区域（圈定设施用地范围）</option></select>
        </div>
        <p class="cb-hint">所有设施都支持点位与区域两种表达，且随时可无损互转。内部建筑、停车与出入口由 Agent 自主设计。</p>
        <div class="cb-actions-row"><button type="submit" class="primary">开始在地图上${''}放置/绘制</button></div>
      </form>
    `);
  }

  private openDevAreaCreateModal(): void {
    this.showModal('新建城市开发区', `
      <form data-form="devarea-create-start">
        <div class="cb-form">
          <label>功能用途</label><select name="landUseSelection">${this.landUseOptionsHtml('residential', '普通居住区')}</select>
          <label>自定义用途</label><input name="customType" placeholder="可选">
          <label>建设密度</label><select name="density">${(['low', 'medium', 'high'] as DevelopmentDensity[]).map(d => `<option value="${d}" ${d === 'medium' ? 'selected' : ''}>${DENSITY_LABELS[d]}</option>`).join('')}</select>
          <label>建筑形态</label><select name="buildingForm">${(['agent', 'low-rise', 'mixed', 'high-rise'] as BuildingFormIntent[]).map(f => `<option value="${f}">${BUILDING_FORM_LABELS[f]}</option>`).join('')}</select>
          <label>建筑风格</label><select name="buildingStyle">${(['agent', 'modern', 'traditional', 'mixed'] as BuildingStyleIntent[]).map(s => `<option value="${s}">${BUILDING_STYLE_LABELS[s]}</option>`).join('')}</select>
          <label>内部道路</label><select name="internalRoadPolicy">${(['agent', 'allow', 'none'] as InternalRoadPolicy[]).map(p => `<option value="${p}">${INTERNAL_ROAD_POLICY_LABELS[p]}</option>`).join('')}</select>
          <label>道路命名主题</label><select name="namingTheme">${(Object.keys(ROAD_NAMING_THEME_LABELS) as RoadNamingTheme[]).map(t => `<option value="${t}">${ROAD_NAMING_THEME_LABELS[t]}</option>`).join('')}</select>
        </div>
        <div class="cb-actions-row"><button type="submit" class="primary">开始在地图上圈定边界</button></div>
      </form>
    `);
  }

  private facilityPanel(facility: CityFacility): string {
    const cat = facilityCategorySpec(facility.category);
    const center = facilityCenter(facility);
    const areaSqm = facility.geometryMode === 'area' ? polygonAreaSqm(facility.geometry.points) : 0;
    const intent = facilityPlanningIntent(facility);
    const hasBackupOther = facility.geometryMode === 'point' ? Boolean(facility.savedPolygon?.length) : Boolean(facility.savedPoint);
    return `<h1>${esc(facility.name)}</h1>
      <p class="cb-subtitle">${esc(cat.label)} · ${esc(facility.facilityType)} · ${facility.locked ? '已锁定' : '可调整'}</p>
      <div class="cb-chips">
        <span class="cb-chip blue">${facility.geometryMode === 'area' ? '区域表达' : '点位表达'}</span>
        <span class="cb-chip">${PLANNING_INTENT_LABELS[intent.mode]}</span>
        <span class="cb-chip">${areaSqm > 0 ? `${(areaSqm / 10000).toFixed(2)} ha` : '概略点位'}</span>
        ${hasBackupOther ? '<span class="cb-chip green">已保留双态坐标</span>' : ''}
      </div>
      <section class="cb-card">
        <h3>规划意图与表达方式</h3>
        <div class="cb-seg">${(['fixed', 'reference', 'agent_design'] as const).map(m => `<button type="button" data-action="facility-intent" data-mode="${m}" class="${intent.mode === m ? 'active' : ''}" ${facility.locked ? 'disabled' : ''}>${PLANNING_INTENT_LABELS[m]}</button>`).join('')}</div>
        <div class="cb-actions-row" style="margin-top:8px"><button type="button" data-action="facility-toggle-geometry" ${facility.locked ? 'disabled' : ''}>${facility.geometryMode === 'point' ? '切换为区域表达（无损保留点位）' : '切换为点位表达（无损保留范围）'}</button></div>
        <p class="cb-hint">点位与区域均可由 Agent 统一建设主体建筑、附属广场、停车与出入口，不因形态限制能力。</p>
      </section>
      <form class="cb-card" data-form="facility-main" data-id="${esc(facility.id)}">
        <h3>设施属性</h3>
        <div class="cb-form">
          <label>名称</label><input name="name" value="${esc(facility.name)}">
          <label>类型</label><select name="typeSelection">${this.facilityTypeOptionsHtml(facility.category, facility.facilityType)}</select>
          <label>自定义类型</label><input name="customType" placeholder="如需覆盖上方预设请填写">
          <label>规模提示</label><select name="scaleHint">${(['small', 'medium', 'large'] as const).map(s => `<option value="${s}" ${(facility.scaleHint ?? 'medium') === s ? 'selected' : ''}>${SCALE_HINT_LABELS[s]}</option>`).join('')}</select>
          <label>重要程度</label><select name="importance">${(['city', 'district', 'neighborhood'] as const).map(s => `<option value="${s}" ${(facility.importance ?? 'district') === s ? 'selected' : ''}>${IMPORTANCE_LABELS[s]}</option>`).join('')}</select>
          <label>用户备注</label><textarea name="note" rows="2">${esc(facility.note)}</textarea>
          <label>Agent 建设要求</label><textarea name="requirements" rows="2" placeholder="站前广场、接驳通道、建筑退界等">${esc(facility.requirements)}</textarea>
        </div>
        <div class="cb-actions-row">
          <button class="primary" type="submit" ${facility.locked ? 'disabled' : ''}>应用</button>
          <button type="button" data-action="facility-duplicate">复制</button>
          <button type="button" data-action="facility-lock">${facility.locked ? '解锁' : '锁定'}</button>
          <button type="button" class="danger" data-action="facility-delete" ${facility.locked ? 'disabled' : ''}>删除</button>
        </div>
        <p class="cb-hint">中心 X ${center.x.toFixed(1)} / Z ${center.z.toFixed(1)}。</p>
      </form>`;
  }

  private developmentAreaPanel(area: UrbanDevelopmentArea): string {
    const cat = landUseCategorySpec(area.landUseCategory);
    const areaHa = polygonAreaSqm(area.boundary) / 10000;
    const intent = developmentAreaPlanningIntent(area);
    const rel = analyzeSpatialRelations(this.project).developmentAreaRelations.find(r => r.areaId === area.id);
    return `<h1>${esc(area.name)}</h1>
      <p class="cb-subtitle">${esc(cat.label)} · ${esc(area.landUseType)} · ${areaHa.toFixed(2)} ha</p>
      <div class="cb-chips">
        <span class="cb-chip blue">${DENSITY_LABELS[area.density]}</span>
        <span class="cb-chip">${PLANNING_INTENT_LABELS[intent.mode]}</span>
        ${area.blockIds?.length ? `<span class="cb-chip green">关联 ${area.blockIds.length} 个街区</span>` : ''}
      </div>
      <section class="cb-card">
        <h3>规划意图</h3>
        <div class="cb-seg">${(['fixed', 'reference', 'agent_design'] as const).map(m => `<button type="button" data-action="devarea-intent" data-mode="${m}" class="${intent.mode === m ? 'active' : ''}" ${area.locked ? 'disabled' : ''}>${PLANNING_INTENT_LABELS[m]}</button>`).join('')}</div>
      </section>
      <form class="cb-card" data-form="devarea-main" data-id="${esc(area.id)}">
        <h3>功能用地属性</h3>
        <div class="cb-form">
          <label>片区名称</label><input name="name" value="${esc(area.name)}">
          <label>功能用途</label><select name="landUseSelection">${this.landUseOptionsHtml(area.landUseCategory, area.landUseType)}</select>
          <label>自定义用途</label><input name="customType" placeholder="可选，填入即采用自定义用途">
          <label>建设密度</label><select name="density">${(['low', 'medium', 'high'] as DevelopmentDensity[]).map(d => `<option value="${d}" ${area.density === d ? 'selected' : ''}>${DENSITY_LABELS[d]}</option>`).join('')}</select>
          <label>建筑形态</label><select name="buildingForm">${(['agent', 'low-rise', 'mixed', 'high-rise'] as BuildingFormIntent[]).map(f => `<option value="${f}" ${area.buildingForm === f ? 'selected' : ''}>${BUILDING_FORM_LABELS[f]}</option>`).join('')}</select>
          <label>建筑风格</label><select name="buildingStyle">${(['agent', 'modern', 'traditional', 'mixed'] as BuildingStyleIntent[]).map(s => `<option value="${s}" ${area.buildingStyle === s ? 'selected' : ''}>${BUILDING_STYLE_LABELS[s]}</option>`).join('')}</select>
          <label>内部道路</label><select name="internalRoadPolicy">${(['agent', 'allow', 'none'] as InternalRoadPolicy[]).map(p => `<option value="${p}" ${area.internalRoadPolicy === p ? 'selected' : ''}>${INTERNAL_ROAD_POLICY_LABELS[p]}</option>`).join('')}</select>
          <label>道路命名主题</label><select name="namingTheme">${(Object.keys(ROAD_NAMING_THEME_LABELS) as RoadNamingTheme[]).map(t => `<option value="${t}" ${(area.namingTheme ?? 'agent') === t ? 'selected' : ''}>${ROAD_NAMING_THEME_LABELS[t]}</option>`).join('')}</select>
          <label>自定义命名主题</label><input name="customNamingTheme" value="${esc(area.customNamingTheme ?? '')}" placeholder="如：滨江诗文 / 高新科创系列">
          <label>备注</label><textarea name="note" rows="2">${esc(area.note)}</textarea>
          <label>空间/开发要求</label><textarea name="requirements" rows="2">${esc(area.requirements)}</textarea>
        </div>
        <div class="cb-actions-row">
          <button class="primary" type="submit" ${area.locked ? 'disabled' : ''}>应用</button>
          <button type="button" data-action="devarea-duplicate">复制</button>
          <button type="button" data-action="devarea-lock">${area.locked ? '解锁' : '锁定'}</button>
          <button type="button" class="danger" data-action="devarea-delete" ${area.locked ? 'disabled' : ''}>删除</button>
        </div>
      </form>
      ${rel && (rel.containedFacilityIds.length || rel.overlappingFacilityIds.length || rel.overlappingAreaIds.length || rel.overlappingPublicSpaceIds.length || rel.overlappingNaturalIds.length)
        ? `<section class="cb-card"><h3>空间关联与优先级</h3>
            ${rel.containedFacilityIds.length ? `<p class="cb-hint green">• 包含 ${rel.containedFacilityIds.length} 个城市设施：二者并存，设施范围优先。</p>` : ''}
            ${rel.overlappingFacilityIds.length ? `<p class="cb-hint hot">• 与 ${rel.overlappingFacilityIds.length} 个设施用地交叉，导出时共同保留并由 Agent 协调。</p>` : ''}
            ${rel.overlappingPublicSpaceIds.length || rel.overlappingNaturalIds.length ? `<p class="cb-hint hot">• 与水系/公园边界交叠，已标明不得填占公共或自然空间。</p>` : ''}
            ${rel.overlappingAreaIds.length ? `<p class="cb-hint hot">• 与 ${rel.overlappingAreaIds.length} 个开发区范围交叉，保留双方规划供协调。</p>` : ''}
          </section>` : ''}`;
  }

  private blocksBatchPanel(): string {
    const blocks = (this.project.cityBlocks ?? []).filter(b => this.selectedBlockIds.has(b.id));
    const totalHa = blocks.reduce((s, b) => s + b.areaSqm, 0) / 10000;
    const assignMap = new Map((this.project.blockAssignments ?? []).map(a => [a.blockId, a]));
    const assignedCount = blocks.filter(b => assignMap.has(b.id)).length;
    const sampleAssign = blocks.map(b => assignMap.get(b.id)).find(Boolean);
    const conflictBlocks = blocks.filter(b => b.conflictWithAuto);
    const single = blocks.length === 1 ? blocks[0] : undefined;
    return `<h1>已选中 ${blocks.length} 个街区</h1>
      <p class="cb-subtitle">总面积 ${totalHa.toFixed(2)} ha · ${assignedCount} 个已规划 / ${blocks.length - assignedCount} 个未规划</p>
      <div class="cb-actions-row">
        <button type="button" data-action="blocks-select-contiguous" data-unplanned="false">扩展选中连续街区</button>
        <button type="button" data-action="blocks-select-contiguous" data-unplanned="true">仅选连续未规划街区</button>
        ${assignedCount ? '<button type="button" data-action="blocks-clear-plan">恢复未规划</button>' : ''}
      </div>
      ${single?.confidenceReasons?.length ? `<section class="cb-card"><h3>识别置信度提示</h3><p class="cb-hint hot">${single.confidenceReasons.map(esc).join('；')}</p></section>` : ''}
      ${conflictBlocks.length ? `<section class="cb-card"><h3>人工边界与路网冲突 (${conflictBlocks.length})</h3>${conflictBlocks.slice(0, 3).map(b => `<div class="cb-row"><div><strong>${esc(b.name)}</strong><small>${esc(b.conflictDetail ?? '')}</small></div><div class="cb-actions-row" style="margin:0"><button type="button" data-action="blocks-resolve-keep" data-id="${esc(b.id)}">保留原边界</button><button type="button" data-action="blocks-resolve-accept" data-id="${esc(b.id)}">按新路网重算</button></div></div>`).join('')}</section>` : ''}
      <form class="cb-card" data-form="blocks-batch-assign">
        <h3>批量设置街区功能</h3>
        <div class="cb-form">
          <label>片区名称</label><input name="districtName" placeholder="例如：城西宜居居住片区">
          <label>功能用途</label><select name="landUseSelection">${this.landUseOptionsHtml(sampleAssign?.landUseCategory ?? 'residential', sampleAssign?.landUseType ?? '普通居住区')}</select>
          <label>自定义用途</label><input name="customType" placeholder="可选">
          <label>建设密度</label><select name="density">${(['low', 'medium', 'high'] as DevelopmentDensity[]).map(d => `<option value="${d}" ${(sampleAssign?.density ?? 'medium') === d ? 'selected' : ''}>${DENSITY_LABELS[d]}</option>`).join('')}</select>
          <label>建筑形态</label><select name="buildingForm">${(['agent', 'low-rise', 'mixed', 'high-rise'] as BuildingFormIntent[]).map(f => `<option value="${f}" ${(sampleAssign?.buildingForm ?? 'agent') === f ? 'selected' : ''}>${BUILDING_FORM_LABELS[f]}</option>`).join('')}</select>
          <label>建筑风格</label><select name="buildingStyle">${(['agent', 'modern', 'traditional', 'mixed'] as BuildingStyleIntent[]).map(s => `<option value="${s}" ${(sampleAssign?.buildingStyle ?? 'agent') === s ? 'selected' : ''}>${BUILDING_STYLE_LABELS[s]}</option>`).join('')}</select>
          <label>内部道路</label><select name="internalRoadPolicy">${(['agent', 'allow', 'none'] as InternalRoadPolicy[]).map(p => `<option value="${p}" ${(sampleAssign?.internalRoadPolicy ?? 'agent') === p ? 'selected' : ''}>${INTERNAL_ROAD_POLICY_LABELS[p]}</option>`).join('')}</select>
          <label>道路命名主题</label><select name="namingTheme">${(Object.keys(ROAD_NAMING_THEME_LABELS) as RoadNamingTheme[]).map(t => `<option value="${t}" ${(sampleAssign?.namingTheme ?? 'agent') === t ? 'selected' : ''}>${ROAD_NAMING_THEME_LABELS[t]}</option>`).join('')}</select>
          <label>自定义命名主题</label><input name="customNamingTheme" value="${esc(sampleAssign?.customNamingTheme ?? '')}" placeholder="可选">
          <label>备注</label><textarea name="note" rows="2">${esc(sampleAssign?.note ?? '')}</textarea>
        </div>
        <div class="cb-actions-row"><button class="primary" type="submit">批量应用到这 ${blocks.length} 个街区</button></div>
        <p class="cb-hint">应用后自动生成对应城市开发区并写入街区归属关系，原有道路骨架严格保留。</p>
      </form>`;
  }

  private openObjectList(): void {
    const facilities = this.project.cityFacilities ?? [];
    const areas = this.project.developmentAreas ?? [];
    const blocks = this.project.cityBlocks ?? [];
    const pendingIds = new Set(this.project.pendingLegacyObjectIds ?? []);
    const pendingObjs = this.project.cityObjects.filter(o => pendingIds.has(o.id));
    const hasBackup = (this.project.legacySpatialBackups?.length ?? 0) > 0;
    this.showModal('全城空间规划清单', `
      ${pendingObjs.length ? `<section class="cb-card"><h3>待确认旧版建筑区域 (${pendingObjs.length})</h3><p class="cb-hint">以下旧建筑区域用途不明确，未自动猜测，请明确归类：</p>${pendingObjs.map(o => `<div class="cb-project-row"><div><strong>${esc(o.name)}</strong><small>${esc(o.buildingType || '未注明用途')}</small></div><div class="cb-actions-row" style="margin:0"><button class="primary" data-action="legacy-confirm-facility" data-id="${esc(o.id)}">转为设施区</button><button data-action="legacy-confirm-area" data-id="${esc(o.id)}">转为开发区</button><button data-action="object-focus" data-id="${esc(o.id)}">定位</button></div></div>`).join('')}</section>` : ''}
      <section class="cb-card"><h3>城市设施 (${facilities.length})</h3>${facilities.length ? facilities.map(f => `<div class="cb-project-row"><div><strong>${esc(f.name)}</strong><small>${esc(facilityCategorySpec(f.category).label)}/${esc(f.facilityType)} · ${f.geometryMode === 'area' ? '区域' : '点位'}</small></div><button data-action="facility-focus" data-id="${esc(f.id)}">定位</button></div>`).join('') : '<p class="cb-hint">暂无城市设施。</p>'}</section>
      <section class="cb-card"><h3>城市开发区 (${areas.length})</h3>${areas.length ? areas.map(a => `<div class="cb-project-row"><div><strong>${esc(a.name)}</strong><small>${esc(a.landUseType)} · ${DENSITY_LABELS[a.density]} · ${(polygonAreaSqm(a.boundary) / 10000).toFixed(2)} ha</small></div><button data-action="devarea-focus" data-id="${esc(a.id)}">定位</button></div>`).join('') : '<p class="cb-hint">暂无城市开发区。</p>'}</section>
      <section class="cb-card"><h3>街区与自然/公共对象 (${blocks.length} 街区 / ${this.project.cityObjects.length} 对象)</h3>
        <div class="cb-actions-row"><button type="button" data-action="blocks-detect">刷新路网街区识别</button>${hasBackup ? '<button type="button" data-action="legacy-rollback-spatial">回退旧版迁移</button>' : ''}</div>
        ${this.project.cityObjects.length ? this.project.cityObjects.map(object => `<div class="cb-project-row"><div><strong>${esc(object.name)}</strong><small>${cityObjectTypeLabel(object.type)} · ${object.locked ? '锁定' : '可调整'}</small></div><button data-action="object-focus" data-id="${esc(object.id)}">定位</button></div>`).join('') : '<p class="cb-hint">暂无自然地理或公共空间对象。</p>'}
      </section>
    `);
  }

  private openTaskForSelection(): void {
    const object = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
    if (!object) { this.toast('请先选择一个城市对象。', true); return; }
    this.showModal('创建 Agent 任务', `<p class="cb-hint">目标：${esc(object.name)}</p><div class="cb-form"><label>任务备注</label><textarea id="cb-task-note" rows="3" placeholder="描述希望 Agent 完成的复杂设计内容">${esc(object.note)}</textarea><label class="cb-check"><input id="cb-task-context" type="checkbox" checked> 收集周边道路、路口和对象上下文</label></div><div class="cb-actions-row"><button class="primary" data-action="task-create-selection">生成任务包</button></div>`);
  }

  private taskTargets(): { ids: string[]; kinds: AgentTask['targetKinds']; type: AgentTaskType } {
    const ids = new Set<string>(this.selectedObjectIds);
    if (this.selectedObjectId) ids.add(this.selectedObjectId);
    const kinds: AgentTask['targetKinds'] = [];
    if (ids.size) kinds.push('cityObject');
    if (this.selectedRoadId) { ids.add(this.selectedRoadId); kinds.push('road'); }
    if (this.selectedJunctionId) { ids.add(this.selectedJunctionId); kinds.push('junction'); }
    const primary = [...ids].map(id => this.project.cityObjects.find(object => object.id === id)).find(Boolean);
    let type: AgentTaskType = 'custom';
    if (primary) type = primary.type === 'river' ? 'river' : primary.type === 'lake' ? 'lake' : primary.type === 'railway' ? 'railway' : primary.type === 'terrain' ? 'terrain' : primary.type === 'building' ? 'building' : primary.type === 'landmark' ? 'landmark' : primary.type === 'public' ? 'public-space' : 'custom';
    else if (this.selectedRoadId) type = 'road-corridor';
    else if (this.selectedJunctionId) type = 'junction';
    return { ids: [...ids], kinds, type };
  }

  private createTaskFromSelection(): void {
    const targets = this.taskTargets();
    if (!targets.ids.length) { this.toast('请选择对象、道路或路口。', true); return; }
    const note = (this.root.querySelector<HTMLTextAreaElement>('#cb-task-note')?.value ?? '').trim();
    const includeContext = this.root.querySelector<HTMLInputElement>('#cb-task-context')?.checked ?? true;
    const task = createAgentTask(this.project, targets.type, targets.ids, targets.kinds, note, includeContext);
    this.persistOnly(); this.closeModal(); this.openTaskPanel();
    this.toast(`任务已创建，基于 CityPlan revision ${task.planRevision}。`);
  }

  private createTaskForCity(): void {
    const task = createAgentTask(this.project, 'city', [], ['city'], '整体城市设计任务，请遵守所有锁定对象和空间约束。', true);
    this.persistOnly(); this.openTaskPanel();
    this.toast(`城市任务已创建，基于 revision ${task.planRevision}。`);
  }

  private createTaskForView(): void {
    const task = createAgentTask(this.project, 'custom', [], [], '当前视图范围的综合设计任务。', true);
    task.region = this.renderer.viewBounds();
    task.title = '当前视图区域任务';
    this.persistOnly(); this.openTaskPanel();
    this.toast(`区域任务已创建，基于 revision ${task.planRevision}。`);
  }

  private openTaskPanel(): void {
    this.agentPreview = undefined; this.updateRender();
    const tasks = [...this.project.agentTasks].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const rows = tasks.length ? tasks.map(task => `<div class="cb-task-row"><div><strong>${esc(task.title)}</strong><small>${taskTypeLabel(task.type)} · ${task.targetIds.length} 个目标 · revision ${task.planRevision} · ${new Date(task.updatedAt).toLocaleString()}</small></div><span class="cb-chip ${task.status === 'accepted' ? 'green' : task.status === 'rejected' ? 'hot' : task.status === 'review' ? 'blue' : ''}">${taskStatusLabel(task.status)}</span><div class="cb-actions-row"><button data-action="task-locate" data-task-id="${esc(task.id)}">定位</button><button data-action="task-export" data-task-id="${esc(task.id)}">导出</button>${task.planRevision !== this.project.revision ? `<button data-action="task-refresh" data-task-id="${esc(task.id)}">更新到当前版本</button>` : ''}<button data-action="task-import-result" data-task-id="${esc(task.id)}">导入结果</button>${task.status === 'review' ? `<button class="primary" data-action="task-review" data-task-id="${esc(task.id)}">审查</button>` : ''}<button class="danger" data-action="task-delete" data-task-id="${esc(task.id)}">删除</button></div></div>`).join('') : '<p class="cb-empty">还没有 Agent 任务。</p>';
    const stale = this.project.agentTasks.filter(task => task.planRevision !== this.project.revision && (task.status === 'draft' || task.status === 'exported')).length;
    this.showModal('Agent 工作台', `<div class="cb-chips"><span class="cb-chip">当前 revision ${this.project.revision}</span><span class="cb-chip">${this.project.agentTasks.filter(task => task.status === 'review').length} 待审查</span>${stale ? `<span class="cb-chip hot">${stale} 个任务版本过期</span>` : ''}</div><div class="cb-actions-row"><button class="primary" data-action="task-create-selection">从当前选择创建</button><button data-action="task-create-view">当前视图区域</button><button data-action="task-create-city">整个城市</button></div><p class="cb-hint">任务包包含 task.json、context.json、preview.svg、instructions.md 和 manifest.json。Agent 返回结果必须通过审查后才会写入 CityPlan。</p><div class="cb-task-list">${rows}</div>`);
  }

  private async exportTaskPackage(taskId: string): Promise<void> {
    const task = this.project.agentTasks.find(item => item.id === taskId);
    if (!task) return;
    if (task.planRevision !== this.project.revision) { this.toast('CityPlan 已变化，请重新创建任务包。', true); return; }
    try {
      const files = await buildTaskFiles(this.project, task);
      this.project.engineeringWorkspace ??= emptyWorkspace();
      this.project.engineeringWorkspace.bindings = [...this.project.engineeringWorkspace.bindings.filter(b => b.task.taskId !== task.id), bindingFromTaskFiles(files)];
      const zip = makeZip(files);
      const buffer = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
      const blob = new Blob([buffer], { type: 'application/zip' });
      const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
      anchor.href = url; anchor.download = `${task.id.replace(/[:/]/g, '_')}.agent-task.zip`; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      task.status = 'exported'; task.updatedAt = new Date().toISOString();
      this.persistOnly(); this.openTaskPanel();
      this.toast('Agent 任务包已导出。');
    } catch (error) { this.toast(`任务包导出失败：${error instanceof Error ? error.message : String(error)}`, true); }
  }

  private async importAgentResult(file: File): Promise<void> {
    const taskId = this.pendingResultTaskId;
    this.pendingResultTaskId = undefined;
    const task = this.project.agentTasks.find(item => item.id === taskId);
    if (!task) { this.toast('没有待接收结果的任务。', true); return; }
    try {
      const parsed = JSON.parse(await file.text()) as AgentResult;
      if (!parsed || parsed.taskId !== task.id || !Array.isArray(parsed.changes)) throw new Error('不是该任务的 Agent 结果文件');
      parsed.id ??= this.uid('result');
      parsed.createdAt ??= new Date().toISOString();
      parsed.resources ??= []; parsed.issues ??= []; parsed.summary ??= '';
      const validation = validateAgentResult(this.project, task, parsed);
      parsed.validation = validation;
      this.project.agentResults = this.project.agentResults.filter(result => result.id !== parsed.id);
      this.project.agentResults.push(parsed);
      task.status = 'review'; task.updatedAt = new Date().toISOString();
      this.persistOnly();
      this.openTaskReview(task.id);
      this.toast(validation.passed ? '结果已导入，请审查修改。' : '结果已导入，但校验存在错误。', !validation.passed);
    } catch (error) { this.toast(`结果导入失败：${error instanceof Error ? error.message : String(error)}`, true); }
  }

  private openTaskReview(taskId: string): void {
    if (this.project.agentTasks.find(task => task.id === taskId)?.scope && this.planning) { this.closeModal(); this.planning.reviewTask(taskId); return; }
    const task = this.project.agentTasks.find(item => item.id === taskId);
    const result = [...this.project.agentResults].reverse().find(item => item.taskId === taskId);
    if (!task || !result) { this.toast('该任务还没有可审查的结果。', true); return; }
    const validation = validateAgentResult(this.project, task, result);
    result.validation = validation;
    this.agentPreview = { taskId, result, selected: new Set(result.changes.map(change => change.id)) };
    this.updateRender();
    const changes = result.changes.map(change => `<label class="cb-change"><input type="checkbox" data-change-id="${esc(change.id)}" checked><span>${esc(changeSummary(change))}</span><small>${esc(change.note || change.object?.note || '')}</small></label>`).join('');
    const errors = validation.errors.length ? `<div class="cb-validation error"><strong>校验错误</strong>${validation.errors.map(error => `<p>${esc(error)}</p>`).join('')}</div>` : '';
    const warnings = validation.warnings.length ? `<div class="cb-validation warn"><strong>提示</strong>${validation.warnings.map(warning => `<p>${esc(warning)}</p>`).join('')}</div>` : '';
    const issues = result.issues.length ? `<div class="cb-validation warn"><strong>Agent 待解决问题</strong>${result.issues.map(issue => `<p>${esc(issue)}</p>`).join('')}</div>` : '';
    this.showModal('审查 Agent 修改', `<p class="cb-subtitle">${esc(task.title)} · 任务 revision ${result.planRevision} / 当前 ${this.project.revision}</p><p>${esc(result.summary || 'Agent 返回修改补丁。')}</p>${errors}${warnings}${issues}<div class="cb-change-list">${changes || '<p class="cb-empty">没有修改项。</p>'}</div><textarea id="cb-review-note" rows="2" placeholder="补充备注：说明需要 Agent 继续调整的内容"></textarea><div class="cb-actions-row"><button class="primary" data-action="agent-accept">接受选中修改</button><button data-action="agent-revise">补充备注重新处理</button><button class="danger" data-action="agent-reject">拒绝全部</button><button data-action="modal-close">关闭</button></div>`);
  }

  private acceptAgentChanges(): void {
    if (!this.agentPreview) return;
    const task = this.project.agentTasks.find(item => item.id === this.agentPreview!.taskId);
    if (!task) return;
    const selected = new Set([...this.root.querySelectorAll<HTMLInputElement>('[data-change-id]:checked')].map(input => input.dataset.changeId!));
    if (!selected.size) { this.toast('请至少选择一项修改。', true); return; }
    const selectedResult = { ...this.agentPreview.result, changes: this.agentPreview.result.changes.filter(change => selected.has(change.id)) };
    const validation = validateAgentResult(this.project, task, selectedResult);
    if (validation.errors.length) { this.toast(`选中修改存在校验错误：${validation.errors[0]}`, true); return; }
    const before = cloneProject(this.project);
    const affectedRivers = applyAgentResult(this.project, task, selectedResult, selected);
    rebuildWaterCrossings(this.project, affectedRivers);
    this.agentPreview = undefined; this.selectedObjectIds.clear(); this.selectedObjectId = undefined;
    this.record(before); this.updateAll(); this.closeModal();
    this.toast('已接受选中的 Agent 修改，可在撤销中恢复。');
  }

  private rejectAgentChanges(): void {
    if (!this.agentPreview) return;
    const task = this.project.agentTasks.find(item => item.id === this.agentPreview!.taskId);
    if (task) {
      task.status = 'rejected'; task.updatedAt = new Date().toISOString();
      for (const id of task.targetIds) {
        const object = this.project.cityObjects.find(item => item.id === id);
        if (object && !this.project.agentTasks.some(item => item.id !== task.id && ['draft', 'exported', 'result-imported', 'review'].includes(item.status) && item.targetIds.includes(id))) object.status = 'confirmed';
      }
    }
    this.agentPreview = undefined; this.persistOnly(); this.updateRender(); this.closeModal();
    this.toast('已拒绝该任务的全部修改。');
  }

  private requestAgentRevision(): void {
    if (!this.agentPreview) return;
    const task = this.project.agentTasks.find(item => item.id === this.agentPreview!.taskId);
    if (!task) return;
    const note = this.root.querySelector<HTMLTextAreaElement>('#cb-review-note')?.value.trim() ?? '';
    if (!note) { this.toast('请填写补充备注。', true); return; }
    task.note = `${task.note}\n\n审查补充：${note}`;
    task.status = 'draft'; task.planRevision = this.project.revision; task.updatedAt = new Date().toISOString();
    this.agentPreview = undefined; this.persistOnly(); this.updateRender(); this.openTaskPanel();
    this.toast('备注已加入任务，可重新导出任务包。');
  }

  private locateTask(taskId: string): void {
    const task = this.project.agentTasks.find(item => item.id === taskId);
    if (!task) return;
    this.renderer.fit(task.region, 100); this.updateStatus(); this.updateRender();
    this.selectedObjectIds = new Set(task.targetIds.filter(id => this.project.cityObjects.some(object => object.id === id)));
    this.selectedObjectId = [...this.selectedObjectIds][0];
    this.renderInspector();
  }

  private deleteTask(taskId:string,reopen=false):void {
    const before=cloneProject(this.project);if(!removeBuilderTask(this.project,taskId))return;
    if(this.agentPreview?.taskId===taskId)this.agentPreview=undefined;if(this.pendingResultTaskId===taskId)this.pendingResultTaskId=undefined;
    this.record(before);this.updateAll();if(reopen)this.openTaskPanel();this.toast('工程任务已删除，规划和已接受的道路保留，可撤销恢复任务。');
  }

  private refreshTaskVersion(taskId: string): void {
    const task = this.project.agentTasks.find(item => item.id === taskId);
    if (!task) return;
    task.planRevision = this.project.revision; task.status = 'draft'; task.updatedAt = new Date().toISOString();
    if (task.scope) {
      task.scope.ports = structuredClone((this.project.connectionPorts ?? []).filter(port => task.scope!.ports.some(old => old.id === port.id)));
      task.scope.baseDigest = projectDesignDigest(this.project); task.appliedChangeIds = []; task.reviewRevision = undefined; task.reviewDigest = undefined;
      this.project.agentResults = this.project.agentResults.filter(result => result.taskId !== task.id);
    }
    this.persistOnly(); this.openTaskPanel();
    this.toast('任务已更新到当前 CityPlan 版本。');
  }

  private signalSettingsPanel(junction: Junction): string {
    const config = signalConfigOf(junction.signalConfig), plan = buildJunctionSignalPlan(this.project, junction);
    const phaseSequence = plan.phases.filter(phase => phase.color === 'green').map(phase => `${phase.group}${phase.movement === 'circular' ? ' 圆饼' : phase.movement === 'through' ? ' 直行' : ' 左转'} ${phase.duration}s`).join(' → ');
    return `<section class="cb-card"><h3>信号控制与联动配时</h3>
      <label class="cb-check"><input type="checkbox" data-junction-signal ${junction.signalized ? 'checked' : ''}> 需要信号控制</label>
      <div class="cb-form"><label>灯型</label><select data-junction-head aria-label="红绿灯灯型">${Object.entries(SIGNAL_HEAD_LABELS).map(([id, label]) => `<option value="${id}" ${id === config.headStyle ? 'selected' : ''}>${label}</option>`).join('')}</select>
      <label>倒计时</label><label class="cb-check"><input type="checkbox" data-junction-countdown ${config.countdown ? 'checked' : ''}> 显示各灯秒数</label>
      <label>黄灯</label><span>统一 3 秒</span>
      <label>全红（秒）</label><input data-junction-timing="allRedSeconds" aria-label="全红间隔秒数" type="number" min="1" max="5" step="1" value="${config.allRedSeconds}"></div>
      <p class="cb-hint">默认：主干路直行 / 圆饼 30s、次干路 20s、支路 15s；左转 10s、黄灯固定 3s，倒计时默认开启。对向同轴进口共用方向组，交叉方向分阶段放行。</p>
      ${plan.groups.map((group, index) => {
        const grades = [...new Set(group.roadIds.map(id => ROAD_PRESETS[this.project.roads.find(road => road.id === id)?.presetId ?? 'local'].short))].join(' / ');
        const input = (field: 'circularSeconds' | 'throughSeconds' | 'leftSeconds', label: string) => `<label>${label}</label><input data-signal-time="${index}:${field}" aria-label="${group.id}组${label}" type="number" min="${field === 'leftSeconds' ? 2 : 4}" max="120" step="1" value="${group[field]}">`;
        return `<div class="cb-lane-approach"><strong>${esc(group.id)} 组 · ${esc(group.label)} · ${esc(grades)} · ${group.manual ? '手动' : '自动'}</strong><div class="cb-form">${config.headStyle === 'circular' ? input('circularSeconds', '圆饼绿灯秒数') : input('throughSeconds', '直行绿灯秒数') + input('leftSeconds', '左转绿灯秒数')}</div></div>`;
      }).join('')}
      <div class="cb-actions-row"><button data-action="junction-timing-auto">恢复按道路等级自动配时</button></div>
      <p class="cb-hint">${config.headStyle === 'circular' ? '每组只有一个圆饼灯与一个倒计时，统一控制直行和左转。' : '每组直行、左转箭头分别倒计时；直行时间必须长于左转。右转随直行相位。'} 红灯秒数表示距离本灯下次绿灯的时间；每次换相经过黄灯与全红间隔。</p>
      <p class="cb-hint">周期 ${plan.cycleSeconds}s${phaseSequence ? ` · ${esc(phaseSequence)}` : ''}</p>
      <div id="cb-signal-preview" class="cb-signal-preview"></div></section>`;
  }

  private tollPlazaPanel(plaza: TollPlaza): string {
    const assocLabel = plaza.associationKind === 'interchange' ? '关联高速出入口互通' : plaza.associationKind === 'grade-transition' ? '关联道路等级转换点' : '独立收费站';
    const linkedPlan = plaza.interchangePlanId ? this.project.interchangePlans?.find(p => p.id === plaza.interchangePlanId) : undefined;
    const entryUsed = (plaza.entryLanes.etcOnlyLanes ?? 0) + (plaza.entryLanes.etcMtcMixedLanes ?? 0) + (plaza.entryLanes.specialLanes ?? 0);
    const exitUsed = (plaza.exitLanes.etcOnlyLanes ?? 0) + (plaza.exitLanes.etcMtcMixedLanes ?? 0) + (plaza.exitLanes.specialLanes ?? 0);
    return `<h1>${esc(plaza.name)}</h1>
      <p class="cb-subtitle">${assocLabel}${plaza.routeCode ? ` · ${esc(plaza.routeCode)}` : ''}</p>
      <div class="cb-chips">
        <span class="cb-chip blue">${plaza.tollMode === 'free' ? '免费站' : '收费站'}</span>
        <span class="cb-chip">入口 ${plaza.entryLanes.totalLanes} 车道</span>
        <span class="cb-chip">出口 ${plaza.exitLanes.totalLanes} 车道</span>
        ${plaza.locked ? '<span class="cb-chip green">已锁定</span>' : ''}
      </div>
      <p class="cb-hint">Builder 仅规划收费站位置、关联与进出口收费车道需求；收费广场渐变展开、收费岛、收费亭、ETC 门架与雨棚由 Agent 实现。可在画布直接拖动本站点位置（不改变连接线普通车道数）。</p>
      <form class="cb-card" data-form="toll-plaza-edit" data-id="${esc(plaza.id)}">
        <h3>收费站规划</h3>
        <div class="cb-form">
          <label>名称</label><input name="name" value="${esc(plaza.name)}" ${plaza.locked ? 'disabled' : ''}>
          <label>收费模式</label><select name="tollMode" data-toll-field="tollMode" data-id="${esc(plaza.id)}" ${plaza.locked ? 'disabled' : ''}><option value="toll" ${plaza.tollMode === 'toll' ? 'selected' : ''}>收费通行</option><option value="free" ${plaza.tollMode === 'free' ? 'selected' : ''}>免费放行</option></select>
          <label>空间形式</label><select name="spatial" data-toll-field="spatial" data-id="${esc(plaza.id)}" ${plaza.locked ? 'disabled' : ''}>
            <option value="concentrated-plaza" ${plaza.spatialRepresentation === 'concentrated-plaza' ? 'selected' : ''}>集中收费广场</option>
            <option value="mainline-barrier" ${plaza.spatialRepresentation === 'mainline-barrier' ? 'selected' : ''}>主线屏障收费站</option>
            <option value="ramp-station" ${plaza.spatialRepresentation === 'ramp-station' ? 'selected' : ''}>匝道收费站</option>
          </select>
          <label>入口总车道</label><input name="entryTotal" type="number" min="1" max="32" value="${plaza.entryLanes.totalLanes}" ${plaza.locked ? 'disabled' : ''}>
          <label>出口总车道</label><input name="exitTotal" type="number" min="1" max="32" value="${plaza.exitLanes.totalLanes}" ${plaza.locked ? 'disabled' : ''}>
        </div>
        <details ${plaza.entryLanes.advancedEnabled || plaza.exitLanes.advancedEnabled ? 'open' : ''} style="margin-top:8px">
          <summary>高级收费车道分配（ETC / 混合，关闭保留总车道数）</summary>
          <div class="cb-card" style="margin-top:6px">
            <label class="cb-check"><input type="checkbox" name="entryAdvanced" data-toll-field="entryAdvanced" data-id="${esc(plaza.id)}" ${plaza.entryLanes.advancedEnabled ? 'checked' : ''} ${plaza.locked ? 'disabled' : ''}> 启用入口分类（已配 ${entryUsed}/${plaza.entryLanes.totalLanes}）</label>
            ${plaza.entryLanes.advancedEnabled ? `<div class="cb-form">
              <label>入口 ETC 专用</label><input name="entryEtc" type="number" min="0" max="32" value="${plaza.entryLanes.etcOnlyLanes ?? 0}" ${plaza.locked ? 'disabled' : ''}>
              <label>入口 ETC/MTC 混合</label><input name="entryMixed" type="number" min="0" max="32" value="${plaza.entryLanes.etcMtcMixedLanes ?? 0}" ${plaza.locked ? 'disabled' : ''}>
              <label>入口特殊/超宽</label><input name="entrySpecial" type="number" min="0" max="32" value="${plaza.entryLanes.specialLanes ?? 0}" ${plaza.locked ? 'disabled' : ''}>
            </div>` : ''}
            <label class="cb-check" style="margin-top:6px"><input type="checkbox" name="exitAdvanced" data-toll-field="exitAdvanced" data-id="${esc(plaza.id)}" ${plaza.exitLanes.advancedEnabled ? 'checked' : ''} ${plaza.locked ? 'disabled' : ''}> 启用出口分类（已配 ${exitUsed}/${plaza.exitLanes.totalLanes}）</label>
            ${plaza.exitLanes.advancedEnabled ? `<div class="cb-form">
              <label>出口 ETC 专用</label><input name="exitEtc" type="number" min="0" max="32" value="${plaza.exitLanes.etcOnlyLanes ?? 0}" ${plaza.locked ? 'disabled' : ''}>
              <label>出口 ETC/MTC 混合</label><input name="exitMixed" type="number" min="0" max="32" value="${plaza.exitLanes.etcMtcMixedLanes ?? 0}" ${plaza.locked ? 'disabled' : ''}>
              <label>出口特殊/治超</label><input name="exitSpecial" type="number" min="0" max="32" value="${plaza.exitLanes.specialLanes ?? 0}" ${plaza.locked ? 'disabled' : ''}>
            </div>` : ''}
          </div>
        </details>
        <div class="cb-form" style="margin-top:8px">
          <label>用户备注</label><input name="note" value="${esc(plaza.note ?? '')}" placeholder="如：连接线2车道展开为收费广场">
          <label>Agent 要求</label><input name="agentRequirement" value="${esc(plaza.agentRequirement ?? '')}">
        </div>
        <div class="cb-actions-row">
          <button type="submit" class="primary" ${plaza.locked ? 'disabled' : ''}>应用收费站设置</button>
          <button type="button" data-action="toll-lock">${plaza.locked ? '解锁' : '锁定'}</button>
          <button type="button" class="danger" data-action="toll-delete" data-id="${esc(plaza.id)}" ${plaza.locked ? 'disabled' : ''}>删除收费站</button>
        </div>
      </form>
      ${linkedPlan ? `<section class="cb-card"><h3>关联互通</h3><p class="cb-hint">${esc(linkedPlan.name)} (${esc(linkedPlan.id)})</p>${linkedPlan.crossingId ? `<button type="button" data-action="focus-crossing" data-id="${esc(linkedPlan.crossingId)}">返回所属立交 →</button>` : ''}</section>` : ''}`;
  }

  private roundaboutPanel(rb: Roundabout, junction?: Junction, embedded = false): string {
    const suggested = suggestedRingLanes(this.project, rb.roadIds);
    const elevReport = roundaboutElevationAnalysis(this.project, rb);
    const facilities = this.project.cityFacilities ?? [];
    const enabledCount = rb.movements.filter(m => m.enabled).length;
    const disabledCount = rb.movements.filter(m => !m.enabled).length;
    const header = embedded ? '' : `<h1>环形交叉口 · ${esc(rb.name)}</h1><p class="cb-subtitle">${rb.approaches.length} 臂 · 逆时针环行</p>`;
    return `${header}
      <div class="cb-chips">
        <span class="cb-chip blue">${rb.ringLanes} 车道环岛</span>
        <span class="cb-chip ${rb.status === 'ready' ? 'green' : 'hot'}">${rb.status === 'ready' ? '拓扑有效' : '待用户确认'}</span>
        <span class="cb-chip">中心标高 ${rb.center.y >= 0 ? '+' : ''}${rb.center.y.toFixed(1)}m</span>
        <span class="cb-chip">允许 ${enabledCount} / 禁用 ${disabledCount}</span>
        ${rb.linkedInterchangePlanId ? '<span class="cb-chip blue">高速出入口地方端</span>' : ''}
      </div>
      ${elevReport.hasMismatch ? `<div class="cb-validation warn" style="margin:6px 0"><strong>参与道路高程未对齐（最大高差 ${elevReport.spreadM.toFixed(1)} m）</strong><p>${esc(elevReport.armElevations.map(a => `${a.roadName}: ${a.y >= 0 ? '+' : ''}${a.y.toFixed(1)}m`).join(' · '))}</p><div class="cb-actions-row"><button type="button" class="primary" data-action="roundabout-harmonize-elevation" data-rb-id="${esc(rb.id)}" ${rb.locked ? 'disabled' : ''}>统一环岛各路衔接高程 (${elevReport.targetY >= 0 ? '+' : ''}${elevReport.targetY.toFixed(1)}m)</button></div></div>` : ''}
      ${rb.status === 'pending-confirm' ? `<div class="cb-validation warn" style="margin:6px 0"><strong>待确认状态</strong><p>${esc(rb.statusReason ?? '请检查参与环岛的道路连接。')}</p></div>` : ''}
      <form class="cb-card" data-form="roundabout-edit" data-id="${esc(rb.id)}">
        <h3>环岛基本规划</h3>
        <div class="cb-form">
          <label>名称</label><input name="name" value="${esc(rb.name)}" ${rb.locked ? 'disabled' : ''}>
          <label>外半径 m</label><input name="outerRadius" type="number" min="22" max="95" step="1" data-rb-field="outerRadius" data-rb-id="${esc(rb.id)}" value="${rb.outerRadius.toFixed(0)}" ${rb.locked ? 'disabled' : ''}>
          <label>环道车道数</label><input name="ringLanes" type="number" min="1" max="6" step="1" data-rb-field="ringLanes" data-rb-id="${esc(rb.id)}" value="${rb.ringLanes}" ${rb.locked ? 'disabled' : ''}>
          <label>交通控制</label><select name="controlMode" data-rb-field="controlMode" data-rb-id="${esc(rb.id)}" ${rb.locked ? 'disabled' : ''}>${(['unsignalized-yield', 'signalized'] as const).map(m => `<option value="${m}" ${rb.controlMode === m ? 'selected' : ''}>${ROUNDABOUT_CONTROL_LABELS[m]}</option>`).join('')}</select>
          <label>中心岛用途</label><select name="islandPurpose" data-rb-field="islandPurpose" data-rb-id="${esc(rb.id)}" ${rb.locked ? 'disabled' : ''}>${(['green', 'standard', 'landmark', 'custom'] as const).map(p => `<option value="${p}" ${rb.centralIsland.purpose === p ? 'selected' : ''}>${ROUNDABOUT_ISLAND_LABELS[p]}</option>`).join('')}</select>
          <label>关联设施/地标</label><select name="linkedFacilityId" data-rb-field="linkedFacilityId" data-rb-id="${esc(rb.id)}" ${rb.locked ? 'disabled' : ''}><option value="">无关联设施</option>${facilities.map(f => `<option value="${esc(f.id)}" ${rb.centralIsland.linkedFacilityId === f.id ? 'selected' : ''}>${esc(f.name)} (${esc(f.facilityType)})</option>`).join('')}</select>
          <label>中心岛说明</label><input name="islandNote" value="${esc(rb.centralIsland.note ?? '')}" placeholder="如：中心雕塑、下沉绿地或景观意图">
          <label>备注</label><input name="note" value="${esc(rb.note ?? '')}" placeholder="环岛工程要求">
        </div>
        <div class="cb-seg" style="margin-top:6px">
          ${([1, 2, 3, 4] as const).map(n => `<button type="button" data-action="roundabout-ring-lanes" data-rb-id="${esc(rb.id)}" data-lanes="${n}" class="${rb.ringLanes === n ? 'active' : ''}" ${rb.locked ? 'disabled' : ''}>${n === 4 ? '多车道(4)' : `${n} 车道`}</button>`).join('')}
        </div>
        <p class="cb-hint">系统建议环道 ${suggested} 车道 · 中心岛半径 ${rb.innerRadius.toFixed(1)} m · 环道总宽 ${(rb.outerRadius - rb.innerRadius).toFixed(1)} m（每车道 ≥3.75 m）。</p>
        <div class="cb-actions-row">
          <button type="submit" class="primary" ${rb.locked ? 'disabled' : ''}>保存环岛设置</button>
          <button type="button" data-action="roundabout-lock" data-id="${esc(rb.id)}">${rb.locked ? '解锁' : '锁定'}</button>
          ${rb.crossingIds.length ? `<button type="button" data-action="roundabout-delete" data-id="${esc(rb.id)}" data-restore="true" ${rb.locked ? 'disabled' : ''}>恢复为普通路口</button>` : ''}
          <button type="button" class="danger" data-action="roundabout-delete" data-id="${esc(rb.id)}" data-restore="false" ${rb.locked ? 'disabled' : ''}>删除环岛（保留道路）</button>
        </div>
      </form>
      <section class="cb-card"><h3>各进口车道详情与转向配置</h3>
        ${rb.approaches.filter(a => a.incoming).map(arm => {
          const laneMoves = arm.entryLaneMovements ?? [];
          return `<div class="cb-lane-approach">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
              <strong>${esc(arm.roadName)} · ${esc(arm.compassBearing)}进口（入${arm.entryLanes}/出${arm.exitLanes}车道）</strong>
              <button type="button" data-action="select-road-by-id" data-id="${esc(arm.roadId)}">改道路车道</button>
            </div>
            <div class="cb-lane-choices">${Array.from({ length: arm.entryLanes }, (_, laneIdx) => {
              const mov = laneMoves[laneIdx] ?? 'all';
              return `<label class="cb-lane-chip"><small>${laneIdx === 0 ? '内侧 ' : laneIdx === arm.entryLanes - 1 && arm.entryLanes > 1 ? '外侧 ' : ''}第 ${laneIdx + 1} 道</small><b>${laneMovementGlyph(mov)}</b><select data-rb-lane="${esc(rb.id)}:${esc(arm.id)}:${laneIdx}" ${rb.locked ? 'disabled' : ''}>${LANE_MOVEMENTS.map(opt => `<option value="${opt}" ${opt === mov ? 'selected' : ''}>${laneMovementLabel(opt)}</option>`).join('')}</select></label>`;
            }).join('')}</div>
          </div>`;
        }).join('') || '<p class="cb-hint">暂无进口车道，请在下方勾选参与道路。</p>'}
        <p class="cb-hint">默认所有环岛进口车道均为右转入环道（↱ 右转）；第 1 车道为靠近中心分隔带的内侧车道，逐道向外对应环岛内圈至外圈车道。</p>
      </section>
      <section class="cb-card"><h3>参与道路（不含封闭高速主线）</h3>
        ${this.project.roads.filter(r => !isHighwayRoad(r) && (rb.roadIds.includes(r.id) || nearestT(r, rb.center).distance <= rb.outerRadius * 3 + 80)).map(r => `<label class="cb-check"><input type="checkbox" data-rb-road="${esc(r.id)}" data-rb-id="${esc(rb.id)}" ${rb.roadIds.includes(r.id) ? 'checked' : ''} ${rb.locked ? 'disabled' : ''}> ${esc(roadDisplayName(this.project, r))}</label>`).join('') || '<p class="cb-hint">附近暂无可选地方道路</p>'}
      </section>
      <section class="cb-card"><h3>环岛交通拓扑（逆时针 · 进口→出口）</h3>
        <p class="cb-hint">默认环内优先、进口让行；车辆严格沿外环逆时针绕行，绝不穿越中心岛或逆行。可点击禁用不需要的转向。</p>
        <div class="cb-list">${rb.movements.map(m => `<div class="cb-row"><span class="cb-level">${m.enabled ? '通' : '禁'}</span><div><strong>${esc(roadDisplayName(this.project, m.fromRoadId))} (${esc(m.fromBearing)}) → ${esc(roadDisplayName(this.project, m.toRoadId))} (${esc(m.toBearing)})</strong><small>${m.isUturn ? '绕环掉头' : `逆时针弧 ${(m.ringSweepRad * 180 / Math.PI).toFixed(0)}°`}</small></div><button type="button" class="${m.enabled ? '' : 'danger'}" data-action="roundabout-toggle-movement" data-rb-id="${esc(rb.id)}" data-mov-id="${esc(m.id)}" ${rb.locked ? 'disabled' : ''}>${m.enabled ? '禁用' : '恢复'}</button></div>`).join('') || '<p class="cb-hint">暂无可用进口/出口方向</p>'}</div>
      </section>
      ${rb.controlMode === 'signalized' && junction ? this.signalSettingsPanel(junction) : ''}`;
  }

  private junctionPanel(junction: Junction, embedded = false): string {
    const linkedRb = roundaboutForJunction(this.project, junction.id);
    if (linkedRb) return this.roundaboutPanel(linkedRb, junction, embedded);
    const roads = junction.roadIds.map(id => roadDisplayName(this.project, id)).join(' / ');
    const lanes = junction.laneConnections.reduce((counts, connection) => { counts[connection.movement] = (counts[connection.movement] ?? 0) + 1; return counts; }, {} as Record<string, number>);
    const signals = this.project.signals.filter(signal => signal.junctionId === junction.id).length;
    const lights = this.project.streetlights.filter(light => light.junctionId === junction.id).length;
    const markings = this.project.markings.filter(marking => marking.junctionId === junction.id).length;
    const source = junction.agentTask ? '待 Agent' : junction.source === 'manual' ? '人工调整' : '自动生成';
    const issues = junctionLaneIssues(this.project, junction);
    const layout = junction.layout ?? 'standard';
    const header = embedded
      ? `<div class="cb-chips"><span class="cb-chip blue">${junctionTypeLabel(junction.type)}${layout !== 'standard' ? ` · ${JUNCTION_LAYOUT_LABELS[layout]}` : ''}</span><span class="cb-chip">${source}</span><span class="cb-chip">${junction.laneConnections.length} 车道连接</span><span class="cb-chip">${markings} 标线</span><span class="cb-chip ${signals ? 'green' : ''}">${signals ? `${signals} 信号灯` : '无信号灯'}</span><span class="cb-chip">${lights} 路灯</span></div>`
      : `<h1>路口 · ${junctionTypeLabel(junction.type)}${layout !== 'standard' ? ` · ${JUNCTION_LAYOUT_LABELS[layout]}` : ''}</h1><p class="cb-subtitle">${esc(roads)}</p>
      <div class="cb-chips"><span class="cb-chip blue">${source}</span><span class="cb-chip">${junction.laneConnections.length} 车道连接</span><span class="cb-chip">${markings} 标线</span><span class="cb-chip ${signals ? 'green' : ''}">${signals ? `${signals} 信号灯` : '无信号灯'}</span><span class="cb-chip">${lights} 路灯</span></div>`;
    return `${this.project.serviceJunctionGroups?.filter(g=>g.junctionIds.includes(junction.id)).map(g=>`<section class="cb-card"><h3>双侧辅路整体路口</h3><p>${g.junctionIds.length} 个独立子路口统一协调信号，中央间隔约 ${g.wideMedian.toFixed(1)}m；中间路段 ${g.laneContinuities?.length??0} 条车道连续连接，停止线按实际进口保留。</p>${(g.issues??[]).map(issue=>`<p class="cb-hint hot">${esc(issue)}</p>`).join('')}<p class="cb-mono">${esc(g.id)}</p></section>`).join('')??''}${header}
      <section class="cb-card"><h3>路口生成配置</h3><div class="cb-form"><label>套用预设</label><select data-junction-preset aria-label="当前路口预设">${Object.entries(JUNCTION_PRESETS).map(([id, preset]) => `<option value="${id}" ${id === (junction.presetId ?? 'auto') ? 'selected' : ''}>${preset.label}</option>`).join('')}</select><label>路口形式</label><select data-junction-layout aria-label="路口形式">${Object.entries(JUNCTION_LAYOUT_LABELS).map(([id, label]) => `<option value="${id}" ${id === layout ? 'selected' : ''}>${label}</option>`).join('')}</select></div><p class="cb-hint">十字、丁字、Y 型、斜交及多进口按实际道路识别；平交、渠化和环岛会生成不同的岛体与连接路径。</p><p class="cb-hint">${JUNCTION_PRESETS[junction.presetId ?? 'auto'].description} 可继续自定义各项；“项目…”中可设新路口默认或批量套用。</p></section>
      <section class="cb-card"><h3>路口范围</h3><input class="cb-range" data-junction-radius type="range" min="${layout === 'roundabout' ? 24 : 8}" max="70" step="1" value="${junction.radius.toFixed(0)}"><div class="cb-actions-row"><span class="cb-hint">半径 ${junction.radius.toFixed(1)} m · 拖动地图上的圆点也可调整</span></div><p class="cb-hint">车辆接近路口时依次经过停止线、斑马线；信号灯在路口对面朝向来车。拖动设施可移动，Shift+拖动旋转；人工位置在重新生成时保留。</p></section>
      ${this.signalSettingsPanel(junction)}
      <section class="cb-card"><h3>进口车道配置</h3>${junction.approaches.map((approach, approachIndex) => {
        const name = roadDisplayName(this.project, approach.roadId);
        const dir = compassBearingFromVector(Math.sin(approach.heading), -Math.cos(approach.heading));
        const movements = approach.laneMovements ?? [];
        return `<div class="cb-lane-approach"><strong>${esc(name)} · ${dir}进口 (${Math.round(approach.heading * 180 / Math.PI)}°) · ${approach.laneCount} 车道</strong><div class="cb-lane-choices">${Array.from({ length: approach.laneCount }, (_, laneIndex) => {
          const movement = movements[laneIndex] ?? 'all';
          return `<label class="cb-lane-chip"><small>第 ${laneIndex + 1} 车道</small><b>${laneMovementGlyph(movement)}</b><select data-junction-lane="${approachIndex}:${laneIndex}" aria-label="${esc(name)} ${dir}进口 第 ${laneIndex + 1} 车道">${LANE_MOVEMENTS.map(option => `<option value="${option}" ${option === movement ? 'selected' : ''}>${laneMovementLabel(option)}</option>`).join('')}</select></label>`;
        }).join('')}</div></div>`;
      }).join('')}<div class="cb-actions-row"><button data-action="junction-lanes-reset">恢复默认车道配置</button></div><p class="cb-hint">车道从内侧向外侧编号；单行道从左向右编号。选择用途后，箭头与连接线立即更新；默认配置遵守实际出口方向。</p>${issues.map(issue => {
        const app = junction.approaches[issue.approachIndex]!;
        const dir = compassBearingFromVector(Math.sin(app.heading), -Math.cos(app.heading));
        return `<p class="cb-hint hot">${esc(roadDisplayName(this.project, app.roadId))} · ${dir}进口 第 ${issue.laneIndex + 1} 车道：${issue.movements.map(movementLabel).join('、')}没有可用出口。</p>`;
      }).join('')}</section>
      <section class="cb-card"><h3>车道连接</h3><div class="cb-chips">${Object.entries(lanes).map(([movement, count]) => `<span class="cb-chip">${movementLabel(movement as Movement)} ${count}</span>`).join('') || '<span class="cb-hint">暂无连接</span>'}</div><p class="cb-hint">系统按进口道和道路方向自动生成基础直行、左转、右转关系；复杂进口道会标记为待 Agent。</p></section>
      <section class="cb-card"><h3>编辑</h3><div class="cb-actions-row"><button class="primary" data-action="junction-regenerate">重新生成</button><button data-action="junction-restore">恢复自动</button><button data-action="junction-to-roundabout" data-id="${esc(junction.id)}" ${junction.locked ? 'disabled' : ''}>转为环形交叉口（环岛）</button><button data-action="junction-add-marking">添加标线</button><button data-action="junction-lock">${junction.locked ? '解锁' : '锁定'}</button></div><div class="cb-actions-row"><button data-action="junction-agent" class="${junction.agentTask ? 'danger' : ''}">${junction.agentTask ? '取消 Agent 标记' : '整体交给 Agent'}</button></div>${junction.agentTask ? `<p class="cb-hint hot">${esc(junction.note ?? '已标记为 Agent 工程；重新生成不会覆盖人工调整。')}</p>` : ''}</section>`;
  }

  private markingPanel(marking: Marking): string {
    return `<h1>${markingKindLabel(marking.kind)}</h1><p class="cb-subtitle">${marking.junctionId ? '路口标线' : '道路标线'} · ${sourceLabel(marking.source)}</p>
      <div class="cb-chips"><span class="cb-chip">${marking.kind}</span><span class="cb-chip">${marking.length.toFixed(1)} × ${marking.width.toFixed(1)} m</span></div>
      <section class="cb-card"><h3>调整</h3><p class="cb-hint">拖动标线移动；Shift+拖动旋转。旋转按钮每次 15°。</p><div class="cb-actions-row"><button data-action="marking-rotate-left">↶ 旋转</button><button data-action="marking-rotate-right">↷ 旋转</button><button class="danger" data-action="marking-delete">删除</button></div></section>`;
  }

  private signalPanel(signal: TrafficSignal): string {
    const config = signalConfigOf(signal);
    return `<h1>信号灯</h1><p class="cb-subtitle">${esc(this.roadName(signal.roadId))} 进口 · ${sourceLabel(signal.source)}</p>
      <div class="cb-chips"><span class="cb-chip blue">联动方向组 ${esc(signal.group)}</span><span class="cb-chip">${fmt(signal.heading * 180 / Math.PI, 0)}°</span><span class="cb-chip">${SIGNAL_HEAD_LABELS[config.headStyle]}</span><span class="cb-chip">${config.countdown ? '独立倒计时' : '无倒计时显示'}</span></div>
      <section class="cb-card"><h3>调整</h3><p class="cb-hint">灯位于路口对面朝向来车；同路口共用相位表，信号组根据进口方向确定。拖动移动，Shift+拖动旋转。</p><div id="cb-signal-preview" class="cb-signal-preview"></div><div class="cb-actions-row"><button data-action="signal-junction-settings">设置灯型与倒计时</button><button data-action="signal-rotate-left">↶ 旋转</button><button data-action="signal-rotate-right">↷ 旋转</button><button data-action="signal-toggle-group">调整联动配时</button><button class="danger" data-action="signal-delete">删除</button></div></section>`;
  }

  private streetlightPanel(light: Streetlight): string {
    return `<h1>路灯</h1><p class="cb-subtitle">${light.junctionId ? '路口照明' : this.roadName(light.roadId ?? '')} · ${sourceLabel(light.source)}</p>
      <div class="cb-chips"><span class="cb-chip">${light.side === 'right' ? '右侧' : '左侧'}</span><span class="cb-chip">${fmt(light.heading * 180 / Math.PI, 0)}°</span></div>
      <section class="cb-card"><h3>调整</h3><p class="cb-hint">拖动移动；Shift+拖动旋转。</p><div class="cb-actions-row"><button data-action="light-rotate-left">↶ 旋转</button><button data-action="light-rotate-right">↷ 旋转</button><button class="danger" data-action="light-delete">删除</button></div></section>`;
  }

  private defaultPanel(): string {
    const total = this.project.roads.reduce((sum, road) => sum + planarRoadSample(road).length, 0);
    const facCount = this.project.cityFacilities?.length ?? 0;
    const areaCount = this.project.developmentAreas?.length ?? 0;
    const blockCount = this.project.cityBlocks?.length ?? 0;
    const assignedBlocks = this.project.blockAssignments?.length ?? 0;
    const pendingLegacy = this.project.pendingLegacyObjectIds?.length ?? 0;
    const tollCount = this.project.tollPlazas?.length ?? 0;
    const rbCount = this.project.roundabouts?.length ?? 0;
    const pendingFlatCount = this.project.crossings.filter(c => {
      if (c.relation !== 'same' || c.decision !== 'pending') return false;
      const a = this.project.roads.find(r => r.id === c.roadA), b = this.project.roads.find(r => r.id === c.roadB);
      if (!a || !b || isHighwayRoad(a, c.tA) || isHighwayRoad(b, c.tB)) return false;
      return Math.abs((pointOnRoadAt(a, c.tA).y + heightAt(this.project, a, c.tA)) - (pointOnRoadAt(b, c.tB).y + heightAt(this.project, b, c.tB))) < 1.2;
    }).length;
    return `<h1>${esc(this.project.name)}</h1>
      <p class="cb-subtitle">空白城市道路与空间规划工作台 · 不写入正式地图</p>
      <div class="cb-chips"><span class="cb-chip green">${this.project.roads.length} 条道路</span><span class="cb-chip blue">${(total / 1000).toFixed(2)} km</span><span class="cb-chip">${tollCount} 收费站</span><span class="cb-chip">${rbCount} 环岛</span><span class="cb-chip">${facCount} 设施</span><span class="cb-chip">${areaCount} 开发区</span><span class="cb-chip">${assignedBlocks}/${blockCount} 街区</span></div>
      ${pendingFlatCount ? `<section class="cb-card"><h3>同高程未建立交汇 (${pendingFlatCount})</h3><p class="cb-hint hot">检测到 ${pendingFlatCount} 处同高程普通道路交叉当前处于未连接状态，可一键全部恢复为平交路口（可撤销）。</p><div class="cb-actions-row"><button type="button" class="primary" data-action="restore-pending-flat">一键恢复全部同高程平交</button></div></section>` : ''}
      ${pendingLegacy ? `<section class="cb-card"><h3>待确认旧建筑区域 (${pendingLegacy})</h3><p class="cb-hint hot">请打开空间规划清单确认用途，未确认前保留原始数据。</p><div class="cb-actions-row"><button type="button" class="primary" data-action="object-list">查看并确认</button></div></section>` : ''}
      <section class="cb-card"><h3>当前道路预设</h3><p>${esc(ROAD_PRESETS[this.presetId].label)}</p><p class="cb-hint">${esc(presetSummary(ROAD_PRESETS[this.presetId]))}</p><div class="cb-actions-row"><button class="primary" data-action="start-draw">开始画路</button><button type="button" data-action="roundabout-create-pick">新建环形交叉口</button><button type="button" data-action="facility-create-modal">新建城市设施</button><button type="button" data-action="blocks-detect">识别街区</button></div></section>
      <section class="cb-card"><h3>操作</h3><p class="cb-hint">拖动空白框选路网或已识别街区；点击任意街区或 Shift 多选后可批量指定居住/商业/工业等功能。所有项目仅保存在本浏览器。</p></section>
      <section class="cb-card"><h3>项目范围</h3><dl class="cb-facts"><dt>范围</dt><dd>${this.project.bounds.minX} ~ ${this.project.bounds.maxX} m</dd><dt>原点</dt><dd>${this.project.origin.x}, ${this.project.origin.z}</dd><dt>预设</dt><dd>${PRESET_ORDER.map(id => ROAD_PRESETS[id].short).join(' / ')}</dd></dl></section>`;
  }

  private roadLanePreview(road: RoadPath): string {
    const lanes = laneCountOf(road);
    const twoWay = (road.travelDirection ?? 'two-way') === 'two-way';
    const left = twoWay ? Math.ceil(lanes / 2) : 0;
    const right = twoWay ? Math.floor(lanes / 2) : lanes;
    const fInfo = roadCompassBearingAt(road, 0.5, 'forward');
    const rInfo = roadCompassBearingAt(road, 0.5, 'reverse');
    const lane = (index: number, side: string) => `<span class="cb-lane-cell ${side}" title="${side === 'left' ? rInfo.bearing : fInfo.bearing}">${index + 1}</span>`;
    const medianType = medianTypeOf(road);
    const expresswayMain = isExpresswayMainline(road);
    const pedHint = expresswayMain
      ? `<p class="cb-hint">快速路主线断面：不设置人行道及非机动车道（0 m）。</p>`
      : `<p class="cb-hint">非机动车道 ${effectiveBikeWidth(road).toFixed(1)} m · 人行道 ${effectiveSidewalkWidth(road).toFixed(1)} m（两侧）</p>`;
    return `<div class="cb-lane-preview"><div class="cb-lane-side">${Array.from({ length: left }, (_, index) => lane(index, 'left')).join('') || '<span class="cb-lane-empty">无</span>'}</div><div class="cb-median-preview ${medianType}" title="${MEDIAN_LABELS[medianType]}"><span>${medianGlyph(medianType)}</span><small>${MEDIAN_LABELS[medianType]}</small></div><div class="cb-lane-side">${Array.from({ length: right }, (_, index) => lane(index, 'right')).join('') || '<span class="cb-lane-empty">无</span>'}</div></div>${pedHint}`;
  }

  private elevationPreview(road:RoadPath):string {
    const sample=roadSample(this.project,road),terrain=sample.points.map(p=>terrainHeightAt(this.project,p)),min=Math.min(...sample.ys,...terrain)-2,max=Math.max(...sample.ys,...terrain)+2;
    const plot=(ys:number[])=>ys.map((y,i)=>`${8+(sample.t[i]??0)*244},${74-(y-min)/Math.max(1,max-min)*60}`).join(' ');
    return `<details><summary>纵向高度示意</summary><svg viewBox="0 0 260 88" role="img" aria-label="道路与地形纵断面"><polyline points="${plot(terrain)}" fill="none" stroke="#7ea671" stroke-dasharray="4 3"/><polyline points="${plot(sample.ys)}" fill="none" stroke="#67dfef" stroke-width="2"/></svg><p class="cb-hint">青色为道路，绿色为地形 · ${min.toFixed(1)}–${max.toFixed(1)}m；可开启高程提示图层检查周边道路。</p></details>`;
  }

  private roadRouteAndTollPanel(road: RoadPath): string {
    const isHw = isHighwayRoad(road);
    const routeReg = road.routeId ? (this.project.routeRegistries ?? []).find(r => r.id === road.routeId) : undefined;
    const sharedRoads = routeReg ? routeReg.roadIds.map(id => roadDisplayName(this.project, id)).filter(Boolean) : [];
    const tollMode = effectiveRoadTollMode(this.project, road);
    const linkedPlazas = (this.project.tollPlazas ?? []).filter(p => p.roadId === road.id || (road.routeId && p.routeId === road.routeId));
    return `<section class="cb-card">
      <h3>路线编号与高速收费属性</h3>
      <form data-form="road-route" data-id="${esc(road.id)}">
        <div class="cb-form">
          <label>路线编号</label><input name="routeCode" value="${esc(road.routeCode ?? '')}" placeholder="${isHw ? '如 G1、G4、S20' : '如 G107（普通国道不改等级）'}" ${road.locked ? 'disabled' : ''}>
          <label>路线类别</label><select name="routeKind" ${road.locked ? 'disabled' : ''}>${Object.entries(ROUTE_KIND_LABELS).map(([k, label]) => `<option value="${k}" ${k === (road.routeKind ?? routeReg?.networkKind ?? (isHw ? 'national-expressway' : 'national-highway')) ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>
          ${isHw ? `<label>收费路网</label><input name="tollNetwork" value="${esc(road.tollNetwork ?? '')}" placeholder="如：同一省级高速收费网" ${road.locked ? 'disabled' : ''}>` : ''}
        </div>
        <label class="cb-check" style="margin-top:6px"><input name="shareAcrossCorridor" type="checkbox" checked ${road.locked ? 'disabled' : ''}> 同走廊 / 连续路段共享路线编号（不因分段重复建号）</label>
        <div class="cb-actions-row">
          <button type="submit" class="primary" ${road.locked ? 'disabled' : ''}>保存路线编号</button>
          ${road.routeCode ? `<button type="button" data-action="road-route-clear" ${road.locked ? 'disabled' : ''}>清除编号</button>` : ''}
        </div>
      </form>
      ${routeReg ? `<p class="cb-hint">当前编号「${esc(routeReg.code)}」已关联 ${routeReg.roadIds.length} 段道路：${esc(sharedRoads.join('、'))}</p>` : ''}
      ${!isHw ? `<p class="cb-hint">普通道路可带 G107 / Sxx 国省道编号，不会强制转为高速公路；封闭高速主线禁止设置人行道、非机动车道与平面路口。</p>` : `
        <div style="margin-top:8px">
          <span class="cb-hint">高速收费模式：</span>
          <div class="cb-seg" style="margin-top:4px">
            <button type="button" data-action="road-toll-mode" data-mode="toll" class="${tollMode === 'toll' ? 'active' : ''}" ${road.locked ? 'disabled' : ''}>收费高速</button>
            <button type="button" data-action="road-toll-mode" data-mode="free" class="${tollMode === 'free' ? 'active' : ''}" ${road.locked ? 'disabled' : ''}>免费高速</button>
          </div>
          <p class="cb-hint">收费/免费属性独立于几何与结构；${tollMode === 'free' ? '免费高速与地方道路连接时默认不强制规划收费站。' : '可通过出入口组合互通或在下方等级转换点独立规划收费站。'}</p>
        </div>
        ${linkedPlazas.length ? `<div class="cb-list" style="margin-top:6px">${linkedPlazas.map(p => `<div class="cb-row"><span class="cb-level">费</span><div><strong>${esc(p.name)}</strong><small>入 ${p.entryLanes.totalLanes} · 出 ${p.exitLanes.totalLanes} 车道</small></div><button type="button" data-action="toll-select" data-id="${esc(p.id)}">编辑收费站</button></div>`).join('')}</div>` : ''}
        <div style="margin-top:10px;border-top:1px solid rgba(148,163,184,0.2);padding-top:8px">
          <span class="cb-hint">高速出入口互通（即使未与地方道路直接相交，也可在此规划接入城市支路末端或双喇叭位置）：</span>
          <div class="cb-actions-row" style="margin-top:4px">
            <button type="button" data-action="road-create-highway-interchange" data-road-id="${esc(road.id)}" data-kind="trumpet-to-branch-end">高速喇叭 + 接支路末端</button>
            <button type="button" data-action="road-create-highway-interchange" data-road-id="${esc(road.id)}" data-kind="double-trumpet">双喇叭（自选两侧位置）</button>
          </div>
          ${(this.project.interchangePlans ?? []).filter(p => p.highwayConnector && p.roadIds.includes(road.id)).map(p => this.renderHighwayConnectorEditor(p, undefined)).join('')}
        </div>
      `}
    </section>`;
  }

  private roadPanel(road: RoadPath): string {
    const sample = roadSample(this.project, road);
    const grade = maxGrade(this.project, road);
    const preset = presetOf(road);
    const roadIntent = roadPlanningIntent(road);
    const crossings = this.project.crossings.filter(crossing => crossing.roadA === road.id || crossing.roadB === road.id);
    const roleLabel=road.serviceRoad?'快速路辅路':road.presetId==='service'?'独立辅路':road.presetId==='secondary'?'城市次干路（独立）':isHighwayRoad(road)?'封闭高速公路':'独立道路';
    const namingStatus = effectiveRoadNamingStatus(road);
    const roadDiag = inspectRoadElevationDiagnostics(this.project, road);
    const topElevOverview = `<section class="cb-card" style="border-color:${roadDiag.reasons.length || roadDiag.hasResidualEndpointHeight ? '#f59e0b' : 'rgba(56,189,248,0.35)'}">
      <h3>高程诊断与快速介入</h3>
      <p class="cb-hint">起点：相对 ${roadDiag.endpointStartRelY >= 0 ? '+' : ''}${roadDiag.endpointStartRelY.toFixed(1)}m / 绝对 ${roadDiag.endpointStartAbsY.toFixed(1)}m · 终点：相对 ${roadDiag.endpointEndRelY >= 0 ? '+' : ''}${roadDiag.endpointEndRelY.toFixed(1)}m / 绝对 ${roadDiag.endpointEndAbsY.toFixed(1)}m</p>
      <p class="cb-hint">全线范围：相对 ${roadDiag.minRelY.toFixed(1)}~${roadDiag.maxRelY.toFixed(1)}m · 绝对 ${roadDiag.minAbsY.toFixed(1)}~${roadDiag.maxAbsY.toFixed(1)}m（地形 ${roadDiag.minTerrainY.toFixed(1)}~${roadDiag.maxTerrainY.toFixed(1)}m）</p>
      ${roadDiag.reasons.length ? `<div class="cb-validation warn" style="margin:6px 0;padding:6px"><strong>检测到非零/叠加高程来源：</strong><div class="cb-hint" style="margin-top:3px">${roadDiag.reasons.map(r => `• ${esc(r)}`).join('<br>')}</div></div>` : '<p class="cb-hint">当前道路全线基准与端点处于贴地 0m 状态（若有局部桥隧，请在下方「道路结构」单独调整或进入拖动模式）。</p>'}
      <div class="cb-actions-row">
        <button type="button" class="${this.structureAdjust?.roadId === road.id ? 'primary' : ''}" data-action="struct-adjust-toggle" ${road.locked ? 'disabled' : ''}>${this.structureAdjust?.roadId === road.id ? '✅ 退出结构拖动模式' : '🎯 进入结构拖动调整模式'}</button>
        <button type="button" data-action="scroll-to-structures">定位到下方道路结构 ↓</button>
        <button type="button" data-action="road-reset-ground" ${road.locked ? 'disabled' : ''}>剥离基准叠加为 0m（保留桥隧）</button>
        <button type="button" class="danger" data-action="road-reset-ground-full" ${road.locked ? 'disabled' : ''}>全线强制归零 0m</button>
      </div>
    </section>`;
    return `${(this.selectedBlockIds?.size ?? 0) > 0 ? `<section class="cb-card"><button type="button" class="primary" data-action="switch-to-block-batch">同时框选了 ${this.selectedBlockIds.size} 个街区 · 进入批量街区规划 →</button></section>` : ''}<h1>${esc(road.name)}</h1><p class="cb-subtitle cb-mono">${esc(road.id)}</p>
      <div class="cb-chips"><span class="cb-chip blue">${esc(preset.label)}</span>${road.routeCode ? `<span class="cb-chip green">${esc(road.routeCode)}</span>` : ''}<span class="cb-chip">${PLANNING_INTENT_LABELS[roadIntent.mode]}</span><span class="cb-chip">${roleLabel}</span><span class="cb-chip">${sample.length.toFixed(1)} m</span><span class="cb-chip ${grade > 12 ? 'hot' : 'green'}">最大纵坡 ${grade.toFixed(1)}%</span>${crossings.length ? `<span class="cb-chip hot">${crossings.length} 交叉</span>` : ''}${this.selectedRoadIds.size > 1 ? `<span class="cb-chip hot">已框选 ${this.selectedRoadIds.size} 条道路 · Delete 批量删除</span>` : ''}</div>
      ${(road.serviceRoad||road.presetId==='service')?`<div class="cb-actions-row" style="margin-top:6px"><button type="button" data-action="road-convert-to-secondary" ${road.locked?'disabled':''}>转为独立城市次干路</button></div>`:''}
      ${topElevOverview}
      <section class="cb-card"><h3>规划意图</h3><div class="cb-seg">${(['fixed', 'reference', 'agent_design'] as const).map(m => `<button type="button" data-action="road-intent" data-mode="${m}" class="${roadIntent.mode === m ? 'active' : ''}" ${road.locked ? 'disabled' : ''}>${PLANNING_INTENT_LABELS[m]}</button>`).join('')}</div><p class="cb-hint">默认“已确定规划”：走向/名称/等级/限速严格遵守，具体路面铺装细节由 Agent 实现。</p></section>
      ${this.roadRouteAndTollPanel(road)}
      ${crossings.length?this.crossingChoices(crossings):''}
      ${['expressway','highway'].includes(road.presetId) ? `<section class="cb-card"><h3>${road.presetId === 'highway' ? '高速快捷建设' : '快速路快捷建设'}</h3><div class="cb-actions-row"><button data-action="draw-ramp">画匝道参考线</button>${road.presetId === 'expressway' ? `<button data-action="quick-service-roads" ${road.locked ? 'disabled' : ''}>一键双侧辅路</button><button class="primary" data-planning="main-service-connect" ${road.locked ? 'disabled' : ''}>主辅路连接</button>` : ''}${(road.travelDirection ?? 'two-way') === 'two-way' ? `<button data-action="quick-divided-road" ${road.locked ? 'disabled' : ''}>双幅分离</button>` : ''}<button data-planning="panel">更多工程设置</button></div><p class="cb-hint">${road.presetId === 'highway' ? '高速公路主线保持全封闭且无平面人非车道；出入口可通过交汇管理选喇叭互通与收费站，或在两端用等级转换接入普通道路。' : '点击“主辅路连接”后直接在主线点击位置，选「匝道」一次生成四条匝道，或选「同高」完成两侧汇合共用与分离；确认后自动冻结。'}</p></section>` : ''}
      ${(() => {
        const msGroups = (this.project.mainServiceConnections ?? []).filter(g => g.involvedRoadIds.includes(road.id) || g.generatedRoadIds.includes(road.id));
        if (!msGroups.length) return '';
        return `<section class="cb-card"><h3>关联主辅路连接工程 (${msGroups.length})</h3>${msGroups.map(g => {
          const badge = g.status === 'conflict' ? '⚠ 存在冲突' : g.frozen ? '已冻结' : g.agentDelegated ? '已委托 Agent' : '草案';
          return `<div class="cb-row"><div><strong>${esc(g.name)}</strong> <span class="cb-chip ${g.status === 'conflict' ? 'hot' : g.frozen ? 'green' : ''}">${badge}</span><small>${g.form === 'ramp' ? `4条匝道 · 最大纵坡 ${g.designMetrics.maxGradePct.toFixed(1)}%` : '双侧同高汇合-共用-分离'}${g.conflictReason ? ` · ${esc(g.conflictReason)}` : ''}</small></div><div class="cb-actions-row">${g.frozen ? `<button type="button" data-planning="msc-unfreeze" data-id="${esc(g.id)}">解冻</button>` : (!g.agentDelegated ? `<button type="button" data-planning="msc-freeze" data-id="${esc(g.id)}">冻结</button>` : '')}<button type="button" class="danger" data-planning="msc-delete" data-id="${esc(g.id)}">移除</button></div></div>`;
        }).join('')}</section>`;
      })()}
      <form class="cb-card" data-form="road-main" data-id="${esc(road.id)}" data-road-struct-sig="${esc(this.roadPanelStructSig(road))}">
        <h3>道路属性</h3>
        <div class="cb-form">
          <label>道路等级</label><select data-road-grade aria-label="所选道路等级" ${road.locked ? 'disabled' : ''}>${PRESET_ORDER.map(id => `<option value="${id}" ${id === road.presetId ? 'selected' : ''}>${ROAD_PRESETS[id].label}</option>`).join('')}</select>
          <label>名称</label><input name="name" value="${esc(road.name)}">
          <label>命名状态</label><select name="namingStatus"><option value="user_confirmed" ${namingStatus === 'user_confirmed' ? 'selected' : ''}>用户确定（保留）</option><option value="agent_suggested" ${namingStatus === 'agent_suggested' ? 'selected' : ''}>Agent 建议</option><option value="unnamed" ${namingStatus === 'unnamed' ? 'selected' : ''}>未命名</option></select>
          <label>限速</label><input name="speed" type="number" min="5" max="160" step="5" value="${road.speedLimit}">
        </div>
        ${(road.gradeTransitions?.length || road.sectionSpecs?.length) ? `<p class="cb-hint hot">已设置 ${road.gradeTransitions?.length ?? 0} 个等级转换点：修改基础等级会保留已规划分段（名称、限速、车道与断面）；如需恢复统一请用“统一整条道路”。</p>` : ''}
        <div data-cb-road-lane-preview>${this.roadLanePreview(road)}</div>
        <div class="cb-setting-row"><span>车道数</span><div class="cb-stepper"><button type="button" data-road-adjust="lanes" data-delta="-1">−</button><strong>${laneCountOf(road)}</strong><button type="button" data-road-adjust="lanes" data-delta="1">+</button></div><small>总宽 ${roadWidth(road).toFixed(1)} m</small></div>
        <div class="cb-setting-row"><span>行驶方向</span><div class="cb-seg cb-direction-choice">${(() => {
          const fBearing = roadCompassBearingAt(road, 0.5, 'forward').bearing;
          const rBearing = roadCompassBearingAt(road, 0.5, 'reverse').bearing;
          return (['two-way', 'forward', 'reverse'] as const).map(direction => {
            const label = direction === 'two-way'
              ? `双向 (${fBearing} / ${rBearing})`
              : direction === 'forward'
                ? `单向 · ${fBearing}`
                : `单向 · ${rBearing}`;
            return `<button type="button" data-road-direction="${direction}" class="${(road.travelDirection ?? 'two-way') === direction ? 'active' : ''}">${label}</button>`;
          }).join('');
        })()}</div><small>${esc(roadDirectionSummary(road))}</small></div>
        <div class="cb-setting-row"><span>中央分隔</span><div class="cb-median-choice">${(['double-yellow', 'single-yellow', 'barrier', 'none'] as MedianType[]).map(type => `<button type="button" data-road-median="${type}" class="${medianTypeOf(road) === type ? 'active' : ''}"><b>${medianGlyph(type)}</b><small>${MEDIAN_LABELS[type]}</small></button>`).join('')}</div></div>
        <div class="cb-setting-row"><span>分隔宽</span><div class="cb-stepper"><button type="button" data-road-adjust="medianWidth" data-delta="-0.2">−</button><strong>${medianWidthOf(road).toFixed(1)} m</strong><button type="button" data-road-adjust="medianWidth" data-delta="0.2">+</button></div></div>
        <div class="cb-setting-row"><span>车道宽</span><div class="cb-stepper"><button type="button" data-road-adjust="laneWidth" data-delta="-0.1">−</button><strong>${laneWidthOf(road).toFixed(1)} m</strong><button type="button" data-road-adjust="laneWidth" data-delta="0.1">+</button></div></div>
        <div class="cb-actions-row"><button class="primary" type="submit">应用</button><button type="button" data-action="start-grade-transition" ${road.locked ? 'disabled' : ''}>道路等级转换</button>${(road.gradeTransitions?.length || road.sectionSpecs?.length) ? `<button type="button" data-action="unify-whole-road" ${road.locked ? 'disabled' : ''}>统一整条道路</button>` : ''}<button type="button" data-action="start-naming">命名范围</button><button type="button" data-action="duplicate-road">复制</button><button type="button" data-action="road-lock">${road.locked ? '解锁' : '锁定'}</button><button type="button" class="danger" data-action="delete-road">删除</button></div>
        <p class="cb-hint">Alt+拖动道路可整体移动；拖动控制点只改局部。移动节点后会自动检查交叉关系。</p>
      </form>
      ${this.gradeTransitionPanel(road)}
      ${this.selectedNodeKeys.length ? `<section class="cb-card"><h3>节点类型 <span class="cb-hint">${this.selectedNodeKeys.length} 个节点</span></h3><div class="cb-actions-row"><button data-action="node-corner">折线控制点</button><button data-action="node-smooth">曲线控制点</button></div><p class="cb-hint">也可按 C 切换；框选多个节点后可统一设置。</p></section>` : ''}
      <section class="cb-card"><h3>名称区段 <span class="cb-hint">${road.nameRanges.length}</span></h3>
        ${road.nameRanges.length ? `<div class="cb-list">${road.nameRanges.map(range => { const len = planarRoadSample(road).length; return `<div class="cb-row"><span class="cb-level">${Math.round(range.start * 100)}</span><div><strong>${esc(range.name)}${range.locked ? ' <small class="cb-chip green">已锁位置</small>' : ''}</strong><small>${Math.round(range.start * 100)}% – ${Math.round(range.end * 100)}% (${Math.round(range.start * len)}m–${Math.round(range.end * len)}m)</small></div><div class="cb-actions-row" style="margin:0"><button type="button" data-action="name-range-toggle-lock" data-id="${esc(range.id)}" ${road.locked ? 'disabled' : ''}>${range.locked ? '解锁' : '锁位置'}</button><button class="danger" data-action="name-range-delete" data-id="${esc(range.id)}" ${road.locked || range.locked ? 'disabled' : ''}>删</button></div></div>`; }).join('')}</div>` : '<p class="cb-hint">整条路使用上方名称。添加区段可让一条道路出现多个名称。</p>'}
        <form data-form="name-range" data-id="${esc(road.id)}"><div class="cb-form"><label>起点%</label><input name="start" type="number" min="0" max="100" value="30"><label>终点%</label><input name="end" type="number" min="0" max="100" value="70"><label>名称</label><input name="name" placeholder="区段名称"></div><div class="cb-actions-row"><button type="submit">添加名称区段</button></div></form>
      </section>
      <section class="cb-card"><h3>限速区段 <span class="cb-hint">${road.speedRanges.length}</span></h3>
        ${road.speedRanges.length ? `<div class="cb-list">${road.speedRanges.map(range => { const len = planarRoadSample(road).length; return `<div class="cb-row"><span class="cb-level">${Math.round(range.start * 100)}</span><div><strong>${range.speed} km/h${range.locked ? ' <small class="cb-chip green">已锁位置</small>' : ''}</strong><small>${Math.round(range.start * 100)}% – ${Math.round(range.end * 100)}% (${Math.round(range.start * len)}m–${Math.round(range.end * len)}m)</small></div><div class="cb-actions-row" style="margin:0"><button type="button" data-action="speed-range-toggle-lock" data-id="${esc(range.id)}" ${road.locked ? 'disabled' : ''}>${range.locked ? '解锁' : '锁位置'}</button><button class="danger" data-action="speed-range-delete" data-id="${esc(range.id)}" ${road.locked || range.locked ? 'disabled' : ''}>删</button></div></div>`; }).join('')}</div>` : '<p class="cb-hint">未设置区段时使用整条路限速。</p>'}
        <form data-form="speed-range" data-id="${esc(road.id)}"><div class="cb-form"><label>起点%</label><input name="start" type="number" min="0" max="100" value="30"><label>终点%</label><input name="end" type="number" min="0" max="100" value="70"><label>限速</label><input name="speed" type="number" min="5" max="160" value="40"></div><div class="cb-actions-row"><button type="submit">添加限速区段</button></div></form>
      </section>
      <section class="cb-card"><h3>空间约束</h3>${(road.constraints ?? []).length ? `<div class="cb-list">${road.constraints!.map(constraint => `<div class="cb-row"><span class="cb-level">${constraint.kind === 'must-keep' ? '保' : constraint.kind === 'no-intrusion' ? '禁' : constraint.kind === 'avoid' ? '避' : '调'}</span><div><strong>${constraintKindLabel(constraint.kind)}</strong><small>${esc(constraint.note)}</small></div><button class="danger" data-action="road-constraint-delete" data-id="${esc(constraint.id)}">删</button></div>`).join('')}</div>` : '<p class="cb-hint">可记录必须保留、禁止侵入或尽量避开的道路关系。</p>'}<form data-form="road-constraint" data-id="${esc(road.id)}"><div class="cb-form"><label>类型</label><select name="kind"><option value="must-keep">必须保留</option><option value="no-intrusion">不允许侵入</option><option value="avoid">尽量避开</option><option value="adjustable">可以适当调整</option></select><label>说明</label><input name="note" placeholder="例如：周边建筑不得侵入道路红线"></div><div class="cb-actions-row"><button type="submit">添加道路约束</button></div></form></section>
      ${this.roadStructurePanel(road, grade)}
      ${this.roadsidePanel(road)}
      ${crossings.length ? `<section class="cb-card"><h3>交汇与立交</h3><div class="cb-list">${crossings.map(crossing => {
        const layers = resolveCrossingLayers(this.project, crossing);
        const side = crossingLocationLabel(this.project, crossing);
        const otherName = crossing.roadA === road.id ? layers.nameB : layers.nameA;
        const badge = crossing.relation === 'same' ? (crossing.decision === 'pending' ? '断' : '平') : crossing.relation === 'agent' ? '立' : layers.upperRoad?.id === road.id ? '上' : '下';
        const status = layers.separated
          ? `${layers.upperName} 在上 · ${fmt(layers.clearance, 1)} m`
          : crossing.relation === 'agent'
            ? 'Agent 立交'
            : crossing.decision === 'pending'
              ? '同层不连接'
              : '普通平交';
        return `<div class="cb-row"><span class="cb-level">${badge}</span><div><strong>× ${esc(otherName)}${side ? `（${esc(side)}）` : ''}</strong><small>${esc(status)}</small></div><button data-action="focus-crossing" data-id="${esc(crossing.id)}">管理交汇</button></div>`;
      }).join('')}</div></section>` : ''}`;
  }

  private roadStructurePanel(road: RoadPath, grade: number): string {
    const units = [...(this.project.roadStructures ?? [])].filter(u => u.roadId === road.id).sort((a, b) => a.startT - b.startT);
    const conflicts = detectStructureConflicts(this.project, road.id);
    const warnings = auditRoadElevationAndStructures(this.project, road.id, conflicts);
    const overlaps = conflicts.filter(c => c.relation === 'overlap');
    const adjacents = conflicts.filter(c => c.relation === 'adjacent');
    const overpassCount = units.filter(u => u.kind === 'overpass').length;
    const underpassCount = units.filter(u => u.kind === 'underpass').length;

    const conflictCards = conflicts.map(c => {
      if (c.relation === 'overlap') {
        const mergeButtons = c.kindConflict
          ? `<button type="button" data-action="struct-merge" data-a="${esc(c.unitA.id)}" data-b="${esc(c.unitB.id)}" data-kind="overpass" ${road.locked ? 'disabled' : ''}>合并为上跨</button>
             <button type="button" data-action="struct-merge" data-a="${esc(c.unitA.id)}" data-b="${esc(c.unitB.id)}" data-kind="underpass" ${road.locked ? 'disabled' : ''}>合并为下穿</button>`
          : `<button type="button" class="primary" data-action="struct-merge" data-a="${esc(c.unitA.id)}" data-b="${esc(c.unitB.id)}" ${road.locked ? 'disabled' : ''}>合并两个结构</button>`;
        return `<div class="cb-validation error" style="margin-bottom:8px">
          <strong>结构范围重叠（待用户决策）</strong>
          <p>${esc(c.message)}</p>
          <p class="cb-hint">A: ${esc(formatStructureTitle(c.unitA))} (${c.unitA.causes.map(x => STRUCTURE_CAUSE_LABELS[x.source]).join('、')})</p>
          <p class="cb-hint">B: ${esc(formatStructureTitle(c.unitB))} (${c.unitB.causes.map(x => STRUCTURE_CAUSE_LABELS[x.source]).join('、')})</p>
          <div class="cb-actions-row">${mergeButtons}
            <button type="button" class="danger" data-action="struct-delete" data-id="${esc(c.unitA.id)}" ${road.locked ? 'disabled' : ''}>删 A 留 B</button>
            <button type="button" class="danger" data-action="struct-delete" data-id="${esc(c.unitB.id)}" ${road.locked ? 'disabled' : ''}>删 B 留 A</button>
          </div>
        </div>`;
      }
      return `<div class="cb-validation warn" style="margin-bottom:8px">
        <strong>发现相邻道路结构（间距 ${c.gapMeters} m）</strong>
        <p>${esc(c.message)}</p>
        <div class="cb-actions-row">
          ${c.kindConflict
            ? `<button type="button" data-action="struct-merge" data-a="${esc(c.unitA.id)}" data-b="${esc(c.unitB.id)}" data-kind="overpass" ${road.locked ? 'disabled' : ''}>合并为上跨</button>
               <button type="button" data-action="struct-merge" data-a="${esc(c.unitA.id)}" data-b="${esc(c.unitB.id)}" data-kind="underpass" ${road.locked ? 'disabled' : ''}>合并为下穿</button>`
            : `<button type="button" class="primary" data-action="struct-merge" data-a="${esc(c.unitA.id)}" data-b="${esc(c.unitB.id)}" ${road.locked ? 'disabled' : ''}>合并为连续结构</button>`}
          <button type="button" data-action="struct-keep-independent" data-a="${esc(c.unitA.id)}" data-b="${esc(c.unitB.id)}" ${road.locked ? 'disabled' : ''}>保持两个独立结构</button>
        </div>
      </div>`;
    }).join('');

    const warningCards = warnings.filter(w => w.severity === 'elevation-warning' || w.severity === 'critical-conflict').map(w => `
      <div class="cb-validation ${w.severity === 'critical-conflict' ? 'error' : 'warn'}" style="margin-bottom:6px">
        <strong>[${w.severity === 'critical-conflict' ? '严重空间冲突' : '高程警告'}] ${esc(w.title)}</strong>
        <p>${esc(w.detail)} · ${esc(w.computedResult)}</p>
        <p class="cb-hint">建议：${esc(w.suggestion)}</p>
      </div>
    `).join('');

    const isAdjusting = this.structureAdjust?.roadId === road.id;
    const roadLengthMeters = planarRoadSample(road).length;
    const unitList = units.map(u => {
      const reasons = u.causes.map(c => `${STRUCTURE_CAUSE_LABELS[c.source]}${c.obstacleName ? `(${c.obstacleName})` : ''}`).join(' + ');
      const decisionLabel = u.decision === 'user-merged' ? '已合并' : u.decision === 'user-independent' ? '保持独立' : u.decision === 'user-edited' ? '用户编辑' : '自动识别';
      const startM = (u.startT * roadLengthMeters).toFixed(0);
      const endM = (u.endT * roadLengthMeters).toFixed(0);
      const lenM = ((u.endT - u.startT) * roadLengthMeters).toFixed(0);
      const fullBase = isFullSpanBaseUnit(u);
      const effectiveHeight = u.manualRelativeHeight ?? u.computedRelativeHeight;
      const entryRampM = Math.round(Math.max(0, u.startT - u.transitionStartT) * roadLengthMeters);
      const exitRampM = Math.round(Math.max(0, u.transitionEndT - u.endT) * roadLengthMeters);
      const markers = fullBase ? [] : structureRampMarkers(this.project, road, u);
      const bd = fullBase ? undefined : structureBaseBreakdown(this.project, road, u);
      const stationHtml = markers.length ? `<div class="cb-hint" style="margin:4px 0;padding:4px 6px;background:rgba(15,23,42,0.55);border-radius:4px">关键变坡桩号：${markers.map(m => `${esc(m.label)} ${(m.t * 100).toFixed(1)}%(${Math.round(m.distanceM)}m)→<strong>${m.relativeY >= 0 ? '+' : ''}${m.relativeY.toFixed(1)}m</strong>`).join(' · ')}</div>` : '';
      const stackingWarning = bd?.hasBaseStacking ? `<div class="cb-validation warn" style="margin:4px 0;padding:6px">
        <strong>叠加高程预警：</strong>结构设定净差 <strong>${bd.netStructureHeight >= 0 ? '+' : ''}${bd.netStructureHeight.toFixed(1)}m</strong>，叠加底层基准 <strong>${bd.underlyingBaseY >= 0 ? '+' : ''}${bd.underlyingBaseY.toFixed(1)}m</strong> → 实际绝对高程 <strong>${bd.absoluteY.toFixed(1)}m</strong>（起坡/落坡只能回到 ${bd.baselineEntryRelY.toFixed(1)}m）。
      </div>` : '';
      const hasCustomOverride = u.manualRelativeHeight !== undefined
        || u.transitionLengthMeters !== undefined
        || u.manualTransitionStartT !== undefined
        || u.manualTransitionEndT !== undefined;
      const activeAdjustUnit = isAdjusting && (!this.structureAdjust?.unitId || this.structureAdjust.unitId === u.id);
      return `<div class="cb-card" style="padding:8px;margin-bottom:6px;border-color:${activeAdjustUnit ? '#fbbf24' : u.kind === 'overpass' ? '#38bdf8' : '#f97316'}">
        <div class="cb-row" style="margin-bottom:4px">
          <span class="cb-level" style="border-color:${u.kind === 'overpass' ? '#38bdf8' : '#f97316'}">${u.kind === 'overpass' ? '上跨' : '下穿'}</span>
          <div>
            <strong>${esc(formatStructureTitle(u))} <small class="cb-chip">${decisionLabel}</small>${fullBase ? ' <small class="cb-chip blue">全线基准</small>' : ''}${u.manualRelativeHeight !== undefined ? ' <small class="cb-chip blue">手动高程</small>' : ''}${u.locked ? ' <small class="cb-chip green">绝对位置已锁定</small>' : ''}</strong>
            <small class="cb-mono">${esc(u.id)} · ${(u.startT * 100).toFixed(1)}%–${(u.endT * 100).toFixed(1)}% (${startM}m–${endM}m · 长 ${lenM}m)</small>
          </div>
        </div>
        <p class="cb-hint">产生原因：${esc(reasons || '手动设置')}</p>
        <p class="cb-hint">${u.manualRelativeHeight !== undefined ? '手动高程' : '自动高程'}：${effectiveHeight >= 0 ? '+' : ''}${effectiveHeight.toFixed(1)} m${bd ? `（绝对 ${bd.absoluteY.toFixed(1)}m）` : ''}${fullBase ? '' : ` · 入坡缓和 ${entryRampM}m (${u.entrySlopePct.toFixed(1)}%) / 出坡缓和 ${exitRampM}m (${u.exitSlopePct.toFixed(1)}%)`}${u.actualClearance !== undefined ? ` · 净空 ${u.actualClearance.toFixed(1)}m` : ''}</p>
        ${stackingWarning}${stationHtml}
        <form data-form="struct-unit-edit" data-id="${esc(u.id)}">
          <div class="cb-form">
            ${fullBase ? '' : `<label>起坡点 %</label><input name="transStart" type="number" min="0" max="99" step="0.5" data-struct-trans-start="${esc(u.id)}" value="${(u.transitionStartT * 100).toFixed(1)}" ${road.locked || u.locked ? 'disabled' : ''}>`}
            <label>达高起点 %</label><input name="start" type="number" min="0" max="99" step="0.5" data-struct-start="${esc(u.id)}" value="${(u.startT * 100).toFixed(1)}" ${road.locked || u.locked ? 'disabled' : ''}>
            <label>降坡起点 %</label><input name="end" type="number" min="1" max="100" step="0.5" data-struct-end="${esc(u.id)}" value="${(u.endT * 100).toFixed(1)}" ${road.locked || u.locked ? 'disabled' : ''}>
            ${fullBase ? '' : `<label>落坡终点 %</label><input name="transEnd" type="number" min="1" max="100" step="0.5" data-struct-trans-end="${esc(u.id)}" value="${(u.transitionEndT * 100).toFixed(1)}" ${road.locked || u.locked ? 'disabled' : ''}>`}
            <label>相对增量 m</label><input name="relHeight" type="number" min="-60" max="80" step="0.5" data-struct-height="${esc(u.id)}" value="${effectiveHeight.toFixed(1)}" ${road.locked ? 'disabled' : ''}>
            <label>目标绝对标高 m</label><input name="absHeight" type="number" min="-60" max="80" step="0.5" data-struct-abs-height="${esc(u.id)}" value="${(bd?.absoluteY ?? effectiveHeight).toFixed(1)}" ${road.locked ? 'disabled' : ''}>
            ${fullBase ? '' : `<label>统一过渡段 m</label><input name="transition" type="number" min="20" max="800" step="10" data-struct-transition="${esc(u.id)}" value="${u.transitionLengthMeters ?? ''}" placeholder="${Math.max(entryRampM, exitRampM) || 120}" ${road.locked ? 'disabled' : ''}>`}
            <label>Agent 备注</label><input name="agentNote" data-struct-note="${esc(u.id)}" value="${esc(u.agentNote ?? '')}" placeholder="结构构造与衔接说明（工程形式由 Agent 实现）">
          </div>
          <div class="cb-actions-row" style="margin-top:4px">
            <button type="submit" class="primary" ${road.locked ? 'disabled' : ''}>应用高程与起落坡</button>
            <button type="button" data-action="struct-quick-abs" data-id="${esc(u.id)}" data-abs="0" ${road.locked ? 'disabled' : ''}>设绝对 0m</button>
            <button type="button" data-action="struct-quick-abs" data-id="${esc(u.id)}" data-abs="6" ${road.locked ? 'disabled' : ''}>设绝对 6m</button>
            <button type="button" data-action="struct-quick-abs" data-id="${esc(u.id)}" data-abs="8" ${road.locked ? 'disabled' : ''}>设绝对 8m</button>
            <button type="button" data-action="struct-quick-abs" data-id="${esc(u.id)}" data-abs="12" ${road.locked ? 'disabled' : ''}>设绝对 12m</button>
          </div>
        </form>
        <div class="cb-actions-row">
          ${fullBase ? '' : `<button type="button" class="${activeAdjustUnit ? 'primary' : ''}" data-action="struct-adjust-unit" data-id="${esc(u.id)}" ${road.locked || u.locked ? 'disabled' : ''}>${activeAdjustUnit ? '正在拖动调整 4 点' : '在地图拖动起落坡/达高点'}</button>`}
          <button type="button" data-action="struct-toggle-lock" data-id="${esc(u.id)}" ${road.locked ? 'disabled' : ''}>${u.locked ? '解锁绝对位置' : '锁定绝对位置'}</button>
          ${hasCustomOverride ? `<button type="button" data-action="struct-reset-height" data-id="${esc(u.id)}" ${road.locked ? 'disabled' : ''}>恢复自动高程</button>` : ''}
          <button type="button" data-action="struct-split" data-id="${esc(u.id)}" ${road.locked || u.locked ? 'disabled' : ''}>拆分为两段</button>
          ${u.mergeHistory?.length ? `<button type="button" data-action="struct-restore-merge" data-id="${esc(u.id)}" ${road.locked ? 'disabled' : ''}>恢复合并前结构</button>` : ''}
          <button type="button" class="danger" data-action="struct-delete" data-id="${esc(u.id)}" ${road.locked || u.locked ? 'disabled' : ''}>改为地面（删除结构）</button>
        </div>
      </div>`;
    }).join('');

    const diag = inspectRoadElevationDiagnostics(this.project, road);
    const diagCard = `<div class="cb-note${diag.reasons.length || diag.hasResidualEndpointHeight ? ' warn' : ''}" style="margin:8px 0">
      <strong>高程状态诊断：</strong>起点 相对${diag.endpointStartRelY >= 0 ? '+' : ''}${diag.endpointStartRelY.toFixed(1)}m / 绝对${diag.endpointStartAbsY.toFixed(1)}m · 终点 相对${diag.endpointEndRelY >= 0 ? '+' : ''}${diag.endpointEndRelY.toFixed(1)}m / 绝对${diag.endpointEndAbsY.toFixed(1)}m · 全线绝对 ${diag.minAbsY.toFixed(1)}~${diag.maxAbsY.toFixed(1)}m
      ${diag.reasons.length ? `<div class="cb-hint" style="margin-top:4px">${diag.reasons.map(r => `• ${esc(r)}`).join('<br>')}</div>` : '<div class="cb-hint" style="margin-top:4px">• 未发现控制点 Y / 锚点偏移或异常基准叠加。</div>'}
      <div class="cb-actions-row" style="margin-top:6px">
        <button type="button" data-action="road-reset-ground" ${road.locked ? 'disabled' : ''}>重置基准/清除残留锚点为 0m（保留桥隧）</button>
        <button type="button" class="danger" data-action="road-reset-ground-full" ${road.locked ? 'disabled' : ''}>全线强制贴地 0m</button>
      </div>
    </div>`;

    const adjustModeBar = `<div class="cb-note${isAdjusting ? '' : ''}" style="margin:6px 0;border-color:${isAdjusting ? '#fbbf24' : 'rgba(148,163,184,0.25)'}">
      <div class="cb-actions-row" style="margin:0">
        <button type="button" class="${isAdjusting ? 'primary' : ''}" data-action="struct-adjust-toggle" ${road.locked ? 'disabled' : ''}>${isAdjusting ? '✅ 退出结构拖动调整模式 (Esc)' : '🎯 进入结构拖动调整模式（拖起坡/达高/降坡/落坡点）'}</button>
        <button type="button" data-action="elevation-anchor-add" ${road.locked ? 'disabled' : ''}>＋ 在道路点选添加高程介入点</button>
      </div>
      ${isAdjusting ? '<p class="cb-hint" style="margin-top:5px"><strong>调整模式已开启：</strong>直接在地图上拖动 <strong>◆ 起坡点 / ● 达高起点 / ● 降坡起点 / ◆ 落平终点</strong> 控制单个结构缓和区间；也可以拖动紫色 <strong>■ 介入点</strong> 强制钉死地面 0m 或指定基准高程。</p>' : ''}
    </div>`;

    const anchors = road.elevationModel?.anchors ?? [];
    const anchorRows = anchors.map(a => `<div class="cb-row"><label>${(a.t * 100).toFixed(1)}% (${Math.round(a.t * roadLengthMeters)}m) <input aria-label="锚点相对高度" type="range" min="-30" max="40" step=".5" value="${a.height}" data-elevation-anchor="${esc(a.id)}"></label><strong>${a.height.toFixed(1)}m</strong><div class="cb-actions-row" style="margin:0"><button type="button" data-action="elevation-anchor-toggle-lock" data-id="${esc(a.id)}" ${road.locked ? 'disabled' : ''}>${a.locked ? '解锁' : '锁位置'}</button><button type="button" data-action="elevation-anchor-delete" data-id="${esc(a.id)}" ${road.locked || a.locked ? 'disabled' : ''}>删除</button></div></div>`).join('');
    const anchorCard = (anchors.length || isAdjusting) ? `<div class="cb-card" style="padding:8px;margin-top:8px;border-color:rgba(192,132,252,0.45)">
      <strong>高程介入锚点（人为钉死局部基准高程）· ${anchors.length}</strong>
      <p class="cb-hint">若自动拟合高程坡度摊在整条路上，可在此添加或拖动「介入点」并在右侧调为 0.0m 以锁住地面基准。</p>
      ${anchorRows || '<p class="cb-hint">当前无介入锚点，可点击上方“＋ 在道路点选添加高程介入点”。</p>'}
    </div>` : '';

    return `<section class="cb-card" data-road-structure-panel>
      <h3>道路结构 · ${units.length}</h3>
      <div class="cb-chips">
        <span class="cb-chip blue">上跨 ${overpassCount}</span>
        <span class="cb-chip">下穿 ${underpassCount}</span>
        ${overlaps.length ? `<span class="cb-chip hot">重叠待决 ${overlaps.length}</span>` : ''}
        ${adjacents.length ? `<span class="cb-chip">相邻提示 ${adjacents.length}</span>` : ''}
        <span class="cb-chip ${grade > 10 ? 'hot' : 'green'}">全路最大纵坡 ${grade.toFixed(1)}%</span>
      </div>
      <p class="cb-hint">统一在二维界面决定上跨（高架/桥梁）或下穿（隧道/通道），也可进入结构拖动调整模式直接拖拽起落坡与达高点。</p>
      ${adjustModeBar}${diagCard}${conflictCards}${warningCards}${unitList || '<p class="cb-hint">当前整条道路按地面贴地规划。可通过下方添加上跨/下穿区段，或通过交叉路口自动关联。</p>'}${anchorCard}
      <form data-form="struct-add" style="margin-top:8px">
        <div class="cb-form">
          <label>新增结构</label><select name="kind"><option value="overpass">上跨（高架 / 桥梁）</option><option value="underpass">下穿（隧道 / 通道）</option></select>
          <label>起点 %</label><input name="start" type="number" min="0" max="99" value="30">
          <label>终点 %</label><input name="end" type="number" min="1" max="100" value="70">
          <label>备注</label><input name="note" placeholder="可选：如避让地铁或预留立交净空">
        </div>
        <div class="cb-actions-row"><button type="submit" ${road.locked ? 'disabled' : ''}>添加道路结构并自动计算高程</button></div>
      </form>
      <div style="margin-top:8px">${this.profileSvg(road)}${this.elevationPreview(road)}</div>
      <details style="margin-top:8px"><summary>高级：整路参考高程（${STRUCTURE_LABELS[road.elevationModel?.structure ?? 'ground']} ${(road.elevationModel?.referenceHeight ?? 0).toFixed(1)}m）</summary>
        <div class="cb-form"><label>结构</label><select data-road-structure aria-label="所选道路结构" ${road.locked ? 'disabled' : ''}>${(['ground', 'elevated', 'tunnel'] as const).map(id => `<option value="${id}" ${road.elevationModel?.structure === id ? 'selected' : ''}>${STRUCTURE_LABELS[id]}</option>`).join('')}</select><label>参考高度 / 深度 m</label><input type="number" step=".5" data-road-reference-height value="${road.elevationModel?.referenceHeight ?? 0}" ${road.locked ? 'disabled' : ''}></div>
      </details>
    </section>`;
  }

  private gradeTransitionPanel(road: RoadPath): string {
    const isPicking = this.gradeTransitionPickRoadId === road.id;
    const preview = this.gradeTransitionPreview?.roadId === road.id ? this.gradeTransitionPreview : undefined;
    const transitions = [...(road.gradeTransitions ?? [])].sort((a, b) => a.t - b.t);
    const specs = road.sectionSpecs ?? [];
    const sampleLength = planarRoadSample(road).length;
    const dividedLinks = findExplicitDividedCounterparts(this.project, road.id);
    const selectedGt = transitions.find(gt => gt.id === this.selectedTransitionId);
    const selectedSpec = specs.find(s => s.id === this.selectedSectionSpecId);

    const pickBlock = isPicking
      ? `<p class="cb-hint hot">转换点放置模式：请在地图上点击道路中心线或已有控制节点（自动吸附，Esc 取消）。</p><div class="cb-actions-row"><button type="button" data-action="cancel-grade-transition">退出放置模式</button></div>`
      : '';

    const previewBlock = preview ? (() => {
      const lenMeters = (preview.t * sampleLength).toFixed(0);
      const currentPreset = roadSpecAt(road, preview.t).presetId;
      const currentLabel = ROAD_PRESETS[currentPreset]?.label ?? currentPreset;
      const targetPreset = preview.targetPresetId !== currentPreset && ROAD_PRESETS[preview.targetPresetId]
        ? preview.targetPresetId
        : (currentPreset === 'expressway' ? 'highway' : currentPreset === 'highway' ? 'expressway' : 'expressway');
      const targetLabel = ROAD_PRESETS[targetPreset]?.label ?? targetPreset;
      const candidateTargets = PRESET_ORDER.filter(id => id !== currentPreset);
      return `<div class="cb-card" style="border-color:#fbbf24">
        <h3>预览等级转换 · ${(preview.t * 100).toFixed(1)}% (${lenMeters} m)${preview.nodeIndex !== undefined ? ` · 节点 #${preview.nodeIndex + 1}` : ''}</h3>
        <p class="cb-hint">当前段：${esc(currentLabel)}。转换点不是路口，不拆散逻辑道路，默认保留原名称、车道数与限速。</p>
        <div class="cb-form" style="margin-bottom:6px">
          <label>转换为目标等级</label>
          <select data-grade-transition-target>${candidateTargets.map(id => `<option value="${id}" ${id === targetPreset ? 'selected' : ''}>${esc(ROAD_PRESETS[id].label)}</option>`).join('')}</select>
        </div>
        <div class="cb-seg">
          <button type="button" data-action="grade-transition-side" data-side="before" class="${preview.upgradedSide === 'before' ? 'active' : ''}">起点侧设为「${esc(targetLabel)}」</button>
          <button type="button" data-action="grade-transition-side" data-side="after" class="${preview.upgradedSide === 'after' ? 'active' : ''}">终点侧设为「${esc(targetLabel)}」</button>
        </div>
        ${dividedLinks.length ? `<label class="cb-check"><input type="checkbox" data-grade-transition-sync-divided ${preview.syncDivided ? 'checked' : ''}>同步转换已关联的对向双幅道路（${dividedLinks.length} 条）</label>` : ''}
        <div class="cb-form" style="margin-top:6px"><label>工程备注</label><input data-grade-transition-preview-note value="${esc(preview.note)}" placeholder="可选：交给 Agent 的过渡意图说明"></div>
        <div class="cb-actions-row">
          <button type="button" class="primary" data-action="confirm-grade-transition">确认写入规划层</button>
          <button type="button" data-action="cancel-grade-transition">取消</button>
        </div>
      </div>`;
    })() : '';

    const transitionList = transitions.length ? `<div class="cb-list">${transitions.map((gt, idx) => {
      const active = gt.id === this.selectedTransitionId;
      const beforeLabel = ROAD_PRESETS[gt.beforePresetId]?.short ?? gt.beforePresetId;
      const afterLabel = ROAD_PRESETS[gt.afterPresetId]?.short ?? gt.afterPresetId;
      return `<div class="cb-row" style="${active ? 'background:rgba(251,191,36,0.08);border-radius:4px;padding:4px' : ''}">
        <span class="cb-level">T${idx + 1}</span>
        <div>
          <strong>${beforeLabel} → ${afterLabel} · ${(gt.t * 100).toFixed(1)}% (${(gt.t * sampleLength).toFixed(0)} m)</strong>
          <small>${gt.nodeIndex !== undefined ? `绑定节点 #${gt.nodeIndex + 1} · ` : ''}软过渡约 ${gt.autoTransitionLength ?? 60} m${gt.needsRelocation ? ' · ⚠几何变化需重定位' : ''}</small>
        </div>
        <div class="cb-actions-row" style="margin:0">
          <button type="button" data-action="focus-grade-transition" data-id="${esc(gt.id)}">定位</button>
          <button type="button" data-action="flip-grade-transition" data-id="${esc(gt.id)}" ${road.locked ? 'disabled' : ''}>切换侧</button>
          ${(gt.beforePresetId === 'highway' || gt.afterPresetId === 'highway') ? `<button type="button" data-action="gt-add-toll" data-id="${esc(gt.id)}" ${road.locked ? 'disabled' : ''}>在转换点规划收费站</button>` : ''}
          <button type="button" class="danger" data-action="delete-grade-transition" data-id="${esc(gt.id)}" ${road.locked ? 'disabled' : ''}>删</button>
        </div>
      </div>`;
    }).join('')}</div>` : '<p class="cb-hint">暂无等级转换点。点击“分段设置 / 道路等级转换”可在道路任意位置中途升级为快速路。</p>';

    const selectedGtDetail = selectedGt ? (() => {
      const b = sectionSnapshotAt(this.project, road, Math.max(0, selectedGt.t - 1e-4));
      const a = sectionSnapshotAt(this.project, road, Math.min(1, selectedGt.t + 1e-4));
      return `<div class="cb-card"><h3>选中转换点两侧属性</h3>
        <p class="cb-hint">起点侧：${esc(b.presetLabel)} · ${b.lanes} 车道 (${b.width.toFixed(1)}m) · ${b.speedLimit} km/h · ${STRUCTURE_LABELS[b.structure]}</p>
        <p class="cb-hint">终点侧：${esc(a.presetLabel)} · ${a.lanes} 车道 (${a.width.toFixed(1)}m) · ${a.speedLimit} km/h · ${STRUCTURE_LABELS[a.structure]}</p>
        <form data-form="transition-note" data-id="${esc(selectedGt.id)}"><div class="cb-form"><label>工程备注</label><input name="note" value="${esc(selectedGt.note ?? '')}" placeholder="例如：此处渐变拓宽并设隔离带"></div><div class="cb-actions-row"><button type="submit">保存备注</button></div></form>
      </div>`;
    })() : '';

    const sectionList = specs.length ? `<h3 style="margin-top:10px">道路属性区段 <span class="cb-hint">${specs.length}</span></h3>
      <div class="cb-list">${specs.map((spec, idx) => {
        const active = spec.id === this.selectedSectionSpecId;
        const preset = ROAD_PRESETS[spec.presetId] ?? ROAD_PRESETS.local;
        const mid = (spec.start + spec.end) / 2;
        const eff = roadSpecAt(road, mid);
        const struct = roadSectionStructureAt(road, mid);
        return `<div class="cb-row" style="${active ? 'background:rgba(94,234,212,0.08);border-radius:4px;padding:4px' : ''}">
          <span class="cb-level" style="border-color:${preset.color}">${idx + 1}</span>
          <div>
            <strong>${esc(preset.label)} · ${Math.round(spec.start * 100)}%–${Math.round(spec.end * 100)}%</strong>
            <small>${laneCountOf(eff)} 车道 · ${speedAt(road, mid)} km/h · ${STRUCTURE_LABELS[struct.structure]}${spec.name ? ` · ${esc(spec.name)}` : ''}</small>
          </div>
          <button type="button" data-action="select-section-spec" data-id="${esc(spec.id)}">${active ? '收起' : '编辑区段'}</button>
        </div>`;
      }).join('')}</div>` : '';

    const sectionEditor = selectedSpec ? (() => {
      const mid = (selectedSpec.start + selectedSpec.end) / 2;
      const eff = roadSpecAt(road, mid);
      const struct = roadSectionStructureAt(road, mid);
      const isExp = selectedSpec.presetId === 'expressway' || selectedSpec.presetId === 'highway';
      const isExpMainline = isExpresswayMainline({ presetId: selectedSpec.presetId, serviceRoad: road.serviceRoad });
      const defaultSpeed = ROAD_PRESETS[selectedSpec.presetId]?.speed ?? 100;
      const bikeAndSidewalkHtml = isExpMainline
        ? `<p class="cb-hint" style="grid-column:1/-1;margin:2px 0">快速路主线：不设置人行道及非机动车道（固定 0 m）。</p>`
        : `<label>非机动 m</label><input name="bikeWidth" type="number" min="0" max="5" step="0.5" value="${(eff.bikeWidth ?? ROAD_PRESETS[selectedSpec.presetId].bike).toFixed(1)}">
            <label>人行道 m</label><input name="sidewalkWidth" type="number" min="0" max="8" step="0.5" value="${(eff.sidewalkWidth ?? ROAD_PRESETS[selectedSpec.presetId].sidewalk).toFixed(1)}">`;
      return `<div class="cb-card" style="border-color:#5eead4">
        <h3>区段独立属性 · ${Math.round(selectedSpec.start * 100)}%–${Math.round(selectedSpec.end * 100)}%</h3>
        ${isExp && (selectedSpec.speedLimit ?? road.speedLimit) === road.speedLimit && road.speedLimit < 80
          ? `<p class="cb-hint hot">已保留原限速 ${road.speedLimit} km/h；快速路通常为 80–100 km/h，可按需调整。</p>` : ''}
        <form data-form="section-spec" data-id="${esc(selectedSpec.id)}">
          <div class="cb-form">
            <label>等级</label><select name="presetId" ${road.locked ? 'disabled' : ''}>${PRESET_ORDER.map(id => `<option value="${id}" ${id === selectedSpec.presetId ? 'selected' : ''}>${ROAD_PRESETS[id].label}</option>`).join('')}</select>
            <label>限速</label><input name="speedLimit" type="number" min="5" max="160" step="5" value="${selectedSpec.speedLimit ?? road.speedLimit}">
            <label>名称覆盖</label><input name="name" value="${esc(selectedSpec.name ?? '')}" placeholder="留空继承原路名">
            <label>车道数</label><input name="lanes" type="number" min="1" max="12" value="${laneCountOf(eff)}">
            <label>车道宽 m</label><input name="laneWidth" type="number" min="2.4" max="5" step="0.1" value="${laneWidthOf(eff).toFixed(2)}">
            <label>隔离方式</label><select name="medianType">${(['double-yellow', 'single-yellow', 'barrier', 'none'] as MedianType[]).map(m => `<option value="${m}" ${m === medianTypeOf(eff) ? 'selected' : ''}>${MEDIAN_LABELS[m]}</option>`).join('')}</select>
            <label>隔离宽 m</label><input name="medianWidth" type="number" min="0" max="12" step="0.2" value="${medianWidthOf(eff).toFixed(1)}">
            ${bikeAndSidewalkHtml}
            <label>结构</label><select name="structure">${(['ground', 'elevated', 'sunken', 'tunnel'] as RoadStructure[]).map(s => `<option value="${s}" ${s === struct.structure ? 'selected' : ''}>${STRUCTURE_LABELS[s]}</option>`).join('')}</select>
            <label>相对高程</label><input name="relativeHeight" type="number" step="0.5" value="${struct.relativeHeight.toFixed(1)}">
          </div>
          <div class="cb-actions-row"><button type="submit" class="primary" ${road.locked ? 'disabled' : ''}>应用区段属性</button><button type="button" data-action="spec-toggle-lock" data-id="${esc(selectedSpec.id)}" ${road.locked ? 'disabled' : ''}>${selectedSpec.locked ? '解锁绝对位置' : '锁定区段位置'}</button></div>
        </form>
        ${isExp ? `<div class="cb-actions-row" style="margin-top:8px">
          <button type="button" data-action="section-apply-expressway-preset" data-id="${esc(selectedSpec.id)}" ${road.locked ? 'disabled' : ''}>${selectedSpec.presetId === 'highway' ? '套用高速预设断面' : '套用快速路预设断面'}</button>
          <button type="button" data-action="section-apply-expressway-preset" data-id="${esc(selectedSpec.id)}" data-update-speed="yes" ${road.locked ? 'disabled' : ''}>预设断面+${defaultSpeed}km/h</button>
          <button type="button" data-action="section-make-divided" data-id="${esc(selectedSpec.id)}" ${road.locked ? 'disabled' : ''}>${selectedSpec.presetId === 'highway' ? '改为双幅高速' : '改为双幅快速路'}</button>
          <button type="button" data-action="section-add-service" data-id="${esc(selectedSpec.id)}" data-side="left" ${road.locked ? 'disabled' : ''}>左侧辅路</button>
          <button type="button" data-action="section-add-service" data-id="${esc(selectedSpec.id)}" data-side="right" ${road.locked ? 'disabled' : ''}>右侧辅路</button>
          <button type="button" data-action="section-add-service" data-id="${esc(selectedSpec.id)}" data-side="both" ${road.locked ? 'disabled' : ''}>双侧辅路</button>
        </div>` : ''}
      </div>`;
    })() : '';

    return `<section class="cb-card">
      <h3>分段设置 · 道路等级转换 <span class="cb-hint">${transitions.length}</span></h3>
      <div class="cb-actions-row" style="margin-top:0;margin-bottom:6px">
        <button type="button" data-action="start-grade-transition" ${road.locked ? 'disabled' : ''}>${isPicking ? '正在放置转换点…' : '设置道路等级转换点'}</button>
      </div>
      ${pickBlock}${previewBlock}${transitionList}${selectedGtDetail}${sectionList}${sectionEditor}
    </section>`;
  }

  private renderOverUnderSchematic(crossing: RoadCrossing, layers: ReturnType<typeof resolveCrossingLayers>): string {
    const upperId = layers.upperRoad?.id ?? crossing.roadA;
    const lowerId = layers.lowerRoad?.id ?? (upperId === crossing.roadA ? crossing.roadB : crossing.roadA);
    const upperT = upperId === crossing.roadA ? crossing.tA : crossing.tB;
    const lowerT = lowerId === crossing.roadA ? crossing.tA : crossing.tB;
    const upperStruct = layers.upperRoad ? STRUCTURE_LABELS[roadSectionStructureAt(layers.upperRoad, upperT).structure] : STRUCTURE_LABELS.ground;
    const lowerStruct = layers.lowerRoad ? STRUCTURE_LABELS[roadSectionStructureAt(layers.lowerRoad, lowerT).structure] : STRUCTURE_LABELS.ground;
    const underMode = crossing.relation.endsWith('under') || (layers.lowerRoad ? roadSectionStructureAt(layers.lowerRoad, lowerT).structure === 'tunnel' : false);
    const hasVerticalOrder = layers.separated || (crossing.relation === 'agent' && layers.upperSide !== 'same');
    const sameLevel = !hasVerticalOrder;
    const coplanarConflict = layers.actualDelta < Math.max(4.5, crossing.clearance - 0.5);
    const infoUpper = (layers.upperSide === 'B' ? layers.roadB : layers.roadA)
      ? roadElevationAtT(this.project, (layers.upperSide === 'B' ? layers.roadB : layers.roadA)!, upperT)
      : undefined;
    const infoLower = (layers.upperSide === 'B' ? layers.roadA : layers.roadB)
      ? roadElevationAtT(this.project, (layers.upperSide === 'B' ? layers.roadA : layers.roadB)!, lowerT)
      : undefined;
    const rampNote = (name: string, info: ReturnType<typeof roadElevationAtT> | undefined) => {
      if (!info) return '';
      const inRamp = info.zone === 'entry-ramp' || info.zone === 'exit-ramp';
      return `${name} @ ${(info.t * 100).toFixed(1)}% (${Math.round(info.distanceM)}m)：相对 <strong>${info.relativeY >= 0 ? '+' : ''}${info.relativeY.toFixed(1)}m</strong> · 绝对 ${info.absoluteY.toFixed(1)}m · ${esc(info.zoneLabel)}${inRamp || Math.abs(info.gradePct) > 0.2 ? `（瞬时纵坡 ${info.gradePct >= 0 ? '+' : ''}${info.gradePct.toFixed(1)}%）` : ''}`;
    };
    const schematicHeightDetails = [rampNote(layers.upperName, infoUpper), rampNote(layers.lowerName, infoLower)].filter(Boolean).join('<br>');
    return `<section class="cb-card"><h3>可视化上下层关系</h3>
      <svg viewBox="0 0 280 124" role="img" aria-label="交叉道路侧视上下层示意" style="width:100%;background:#06121b;border-radius:8px;border:1px solid #1e3a4c">
        <line x1="12" y1="108" x2="268" y2="108" stroke="#365314" stroke-dasharray="4 3" stroke-width="1"/>
        <text x="16" y="118" fill="#6b8f71" font-size="9">地面参考线 0.0 m</text>
        <g data-action="crossing-set-upper" data-id="${esc(crossing.id)}" data-upper="${esc(upperId)}" style="cursor:pointer">
          <rect x="20" y="20" width="240" height="24" rx="5" fill="${sameLevel ? '#1e293b' : '#0c4a6e'}" stroke="${sameLevel ? '#64748b' : '#38bdf8'}" stroke-width="1.5"/>
          <text x="28" y="36" fill="#e0f2fe" font-size="11" font-weight="600">${sameLevel ? '候选上层' : '上层'} · ${esc(layers.upperName)}（${esc(upperStruct)}）</text>
          <text x="252" y="36" fill="#7dd3fc" font-size="10" text-anchor="end">Y ${fmt(layers.upperY, 1)}m</text>
        </g>
        <line x1="140" y1="45" x2="140" y2="71" stroke="${coplanarConflict ? '#f87171' : '#fbbf24'}" stroke-width="1.4" stroke-dasharray="3 2"/>
        <rect x="90" y="50" width="100" height="16" rx="4" fill="#0f172a" stroke="${coplanarConflict ? '#f87171' : '#fbbf24'}" stroke-width="1"/>
        <text x="140" y="61" fill="${coplanarConflict ? '#fecaca' : '#fde68a'}" font-size="9.5" text-anchor="middle">${coplanarConflict ? `⚠️ 同高 ΔH ${fmt(layers.actualDelta, 1)}m` : `净空 ΔH ${fmt(layers.actualDelta, 1)}m`}</text>
        <g data-action="crossing-set-upper" data-id="${esc(crossing.id)}" data-upper="${esc(lowerId)}" style="cursor:pointer">
          <rect x="20" y="72" width="240" height="24" rx="5" fill="${sameLevel ? '#1e293b' : '#431407'}" stroke="${sameLevel ? '#64748b' : '#f97316'}" stroke-width="1.5"/>
          <text x="28" y="88" fill="#ffedd5" font-size="11" font-weight="600">${sameLevel ? '点此设为上层' : '下层'} · ${esc(layers.lowerName)}（${esc(lowerStruct)}）</text>
          <text x="252" y="88" fill="#fdba74" font-size="10" text-anchor="end">Y ${fmt(layers.lowerY, 1)}m</text>
        </g>
      </svg>
      ${schematicHeightDetails ? `<p class="cb-hint" style="margin-top:6px">${schematicHeightDetails}</p>` : ''}
      ${coplanarConflict ? `<p class="cb-hint hot">当前两条道路在此处高差仅 ${fmt(layers.actualDelta, 1)} m（同高/净空不足），点击下方任意「设上层」或使用「局部高程错层」即可在不改全线其余路段的前提下直接拉开高差。</p>` : `<p class="cb-hint">直接点击上方示意中的道路或下方按钮，可设定上层与下层道路。</p>`}
      <div class="cb-seg" style="margin-top:6px">
        <button type="button" data-action="crossing-set-upper" data-id="${esc(crossing.id)}" data-upper="${esc(crossing.roadA)}" class="${hasVerticalOrder && layers.upperSide === 'A' ? 'active' : ''}">${esc(layers.nameA)} 在上层</button>
        <button type="button" data-action="crossing-set-upper" data-id="${esc(crossing.id)}" data-upper="${esc(crossing.roadB)}" class="${hasVerticalOrder && layers.upperSide === 'B' ? 'active' : ''}">${esc(layers.nameB)} 在上层</button>
      </div>
      <div class="cb-seg" style="margin-top:6px">
        <button type="button" data-action="crossing-separation-style" data-id="${esc(crossing.id)}" data-style="over" class="${hasVerticalOrder && !underMode ? 'active' : ''}">上层上跨（高架）</button>
        <button type="button" data-action="crossing-separation-style" data-id="${esc(crossing.id)}" data-style="under" class="${hasVerticalOrder && underMode ? 'active' : ''}">下层隧道/下穿（上层保持地面）</button>
      </div>
      <div class="cb-actions-row" style="margin-top:6px">
        <button type="button" data-action="select-road-by-id" data-id="${esc(crossing.roadA)}">查看 ${esc(layers.nameA)}</button>
        <button type="button" data-action="select-road-by-id" data-id="${esc(crossing.roadB)}">查看 ${esc(layers.nameB)}</button>
      </div>
    </section>`;
  }

  private renderCrossingLocalElevationTools(crossing: RoadCrossing, layers: ReturnType<typeof resolveCrossingLayers>): string {
    const roadA = layers.roadA;
    const roadB = layers.roadB;
    const desiredClearance = Math.max(6, crossing.clearance || 6.5);
    const coplanar = layers.actualDelta < Math.max(4.5, crossing.clearance - 0.5);
    const preferredUpper = layers.upperRoad?.id ?? crossing.roadA;
    const structA = (this.project.roadStructures ?? []).find(u => u.roadId === crossing.roadA && !isFullSpanBaseUnit(u) && u.causes.some(c => c.sourceId === crossing.id));
    const structB = (this.project.roadStructures ?? []).find(u => u.roadId === crossing.roadB && !isFullSpanBaseUnit(u) && u.causes.some(c => c.sourceId === crossing.id));
    const structSummary = [
      structA ? `${layers.nameA}：${UNIFIED_STRUCTURE_LABELS[structA.kind]}（${(structA.startT * 100).toFixed(1)}%–${(structA.endT * 100).toFixed(1)}%，高程 ${structA.computedRelativeHeight >= 0 ? '+' : ''}${structA.computedRelativeHeight.toFixed(1)}m）` : '',
      structB ? `${layers.nameB}：${UNIFIED_STRUCTURE_LABELS[structB.kind]}（${(structB.startT * 100).toFixed(1)}%–${(structB.endT * 100).toFixed(1)}%，高程 ${structB.computedRelativeHeight >= 0 ? '+' : ''}${structB.computedRelativeHeight.toFixed(1)}m）` : '',
    ].filter(Boolean);
    return `<section class="cb-card">
      <h3>此交叉/立交局部高程处理 <span class="cb-chip ${coplanar ? 'hot' : 'green'}">${coplanar ? `ΔH ${fmt(layers.actualDelta, 1)}m 同高待错层` : `净空 ${fmt(layers.actualDelta, 1)}m 已达标`}</span></h3>
      <p class="cb-hint">将此次抬升/下穿直接生成为对应道路的<strong>「道路结构」区段</strong>并自动按 Hermite 顺滑过渡（不改变全线其他路段高程）；支持同处于 0m 地面或同处于 +8m 高架的两条路错层。</p>
      ${structSummary.length ? `<p class="cb-hint">已生成道路结构：${esc(structSummary.join('；'))}</p>` : ''}
      <div class="cb-actions-row">
        <button type="button" class="${coplanar ? 'primary' : ''}" data-action="crossing-local-separate" data-id="${esc(crossing.id)}" data-strategy="lift-A" data-clearance="${desiredClearance}" ${roadA?.locked ? 'disabled' : ''}>仅此处抬升 ${esc(layers.nameA)} (+${desiredClearance.toFixed(1)}m)</button>
        <button type="button" data-action="crossing-local-separate" data-id="${esc(crossing.id)}" data-strategy="lower-A" data-clearance="${desiredClearance}" ${roadA?.locked ? 'disabled' : ''}>仅此处下穿 ${esc(layers.nameA)}</button>
        <button type="button" class="${coplanar ? 'primary' : ''}" data-action="crossing-local-separate" data-id="${esc(crossing.id)}" data-strategy="lift-B" data-clearance="${desiredClearance}" ${roadB?.locked ? 'disabled' : ''}>仅此处抬升 ${esc(layers.nameB)} (+${desiredClearance.toFixed(1)}m)</button>
        <button type="button" data-action="crossing-local-separate" data-id="${esc(crossing.id)}" data-strategy="lower-B" data-clearance="${desiredClearance}" ${roadB?.locked ? 'disabled' : ''}>仅此处下穿 ${esc(layers.nameB)}</button>
        <button type="button" data-action="crossing-local-separate" data-id="${esc(crossing.id)}" data-strategy="split" data-upper="${esc(preferredUpper)}" data-clearance="${desiredClearance}" ${roadA?.locked || roadB?.locked ? 'disabled' : ''}>双向对向错层 (+${(desiredClearance / 2).toFixed(1)} / -${(desiredClearance / 2).toFixed(1)}m)</button>
      </div>
      <div class="cb-actions-row" style="margin-top:4px">
        ${roadA ? `<button type="button" data-action="select-road-structure" data-road-id="${esc(roadA.id)}">调整 ${esc(layers.nameA)} 道路结构 →</button>` : ''}
        ${roadA ? `<button type="button" data-action="road-reset-ground-id" data-road-id="${esc(roadA.id)}" ${roadA.locked ? 'disabled' : ''}>归零 ${esc(layers.nameA)} 基准(保留桥隧)</button>` : ''}
        ${roadB ? `<button type="button" data-action="select-road-structure" data-road-id="${esc(roadB.id)}">调整 ${esc(layers.nameB)} 道路结构 →</button>` : ''}
        ${roadB ? `<button type="button" data-action="road-reset-ground-id" data-road-id="${esc(roadB.id)}" ${roadB.locked ? 'disabled' : ''}>归零 ${esc(layers.nameB)} 基准(保留桥隧)</button>` : ''}
      </div>
      <form data-form="crossing-local-heights" data-id="${esc(crossing.id)}" style="margin-top:8px">
        <div class="cb-form">
          <label>${esc(layers.nameA)} 此处标高 m</label><input name="localHeightA" type="number" step="0.5" value="${fmt(layers.yA, 1)}" ${roadA?.locked ? 'disabled' : ''}>
          <label>${esc(layers.nameB)} 此处标高 m</label><input name="localHeightB" type="number" step="0.5" value="${fmt(layers.yB, 1)}" ${roadB?.locked ? 'disabled' : ''}>
          <label>要求净空 ΔH m</label><input name="clearance" type="number" min="4.5" max="30" step="0.5" value="${fmt(desiredClearance, 1)}">
          <label>过渡段长度 m</label><input name="rampMeters" type="number" min="30" max="600" step="10" value="${structA?.transitionLengthMeters ?? structB?.transitionLengthMeters ?? 160}">
        </div>
        <div class="cb-actions-row"><button type="submit" class="primary">应用此交叉局部高程</button></div>
      </form>
      <details style="margin-top:8px"><summary>整条道路全局基准高度（影响全线，慎用）</summary>
        <form data-form="crossing-settings" data-id="${esc(crossing.id)}" style="margin-top:6px">
          <div class="cb-form">
            <label>${esc(layers.nameA)} 全线基准 m</label><input type="number" step="0.5" data-crossing-road-height="${esc(crossing.roadA)}" value="${fmt(roadA?.elevationModel?.referenceHeight ?? layers.yA, 1)}" ${roadA?.locked ? 'disabled' : ''}>
            <label>${esc(layers.nameB)} 全线基准 m</label><input type="number" step="0.5" data-crossing-road-height="${esc(crossing.roadB)}" value="${fmt(roadB?.elevationModel?.referenceHeight ?? layers.yB, 1)}" ${roadB?.locked ? 'disabled' : ''}>
            <label>最小净空 ΔH m</label><input name="clearance" type="number" min="0" max="30" step="0.5" value="${fmt(crossing.clearance, 1)}">
          </div>
          <div class="cb-actions-row"><button type="submit">保存净空要求</button></div>
        </form>
      </details>
    </section>`;
  }

  private renderHighwayConnectorEditor(plan: InterchangePlan, crossing?: RoadCrossing): string {
    const hc = plan.highwayConnector;
    const currentKind = hc?.kind;
    const currentPresetInfo = currentKind && currentKind !== 'highway-highway' ? HIGHWAY_CONNECTOR_PRESETS[currentKind] : undefined;
    const refPoint = hc?.highwayAnchor?.point ?? crossing?.point ?? plan.region.boundary[0] ?? { x: 0, y: 0, z: 0 };
    const candidates = findBranchEndpointCandidates(this.project, refPoint, 900);
    const linkedPlazas = (this.project.tollPlazas ?? []).filter(p => p.interchangePlanId === plan.id || (crossing && p.crossingId === crossing.id));
    const hwAnchorText = hc?.highwayAnchor
      ? `${roadDisplayName(this.project, hc.highwayAnchor.roadId, hc.highwayAnchor.t)} @ ${(hc.highwayAnchor.t * 100).toFixed(0)}%`
      : '未选定（点击下方按钮在高速上点选）';
    const localAnchorText = hc?.localAnchor
      ? `${roadDisplayName(this.project, hc.localAnchor.roadId, hc.localAnchor.t)} @ ${(hc.localAnchor.t * 100).toFixed(0)}%`
      : '未选定（点击下方按钮在普通/快速路上点选）';
    const branchText = hc?.branchEndpoint
      ? `${roadDisplayName(this.project, hc.branchEndpoint.roadId)} · ${hc.branchEndpoint.end === 'start' ? '起点端' : '终点端'}${hc.branchEndpoint.connectedKind ? ` (${hc.branchEndpoint.connectedKind === 'roundabout' ? '另一端连环岛' : hc.branchEndpoint.connectedKind === 't-junction' ? '另一端连T字口' : hc.branchEndpoint.connectedKind === 'junction' ? '另一端连路口' : '独立支路'})` : ''}`
      : '尚未指定支路末端';
    const selectedBranchVal = hc?.branchEndpoint ? `${hc.branchEndpoint.roadId}:${hc.branchEndpoint.end}` : '';
    const isPickingHw = this.highwayConnectorPick?.planId === plan.id && this.highwayConnectorPick.role === 'highway';
    const isPickingLocal = this.highwayConnectorPick?.planId === plan.id && this.highwayConnectorPick.role === 'local';
    const isPickingBranch = this.highwayConnectorPick?.planId === plan.id && this.highwayConnectorPick.role === 'branch-end';

    return `<section class="cb-card">
      <h3>高速出入口互通规划 · ${esc(plan.name)}</h3>
      <p class="cb-hint">可选「双喇叭互通（分别在高速与地方道路指定喇叭位置）」或「高速喇叭 + 接入城市支路末端（将高速下拉匝道统一接入您铺设的支路末端，兼容 T 字口和环岛）」。</p>
      <div class="cb-actions-row">
        ${PRIMARY_HIGHWAY_CONNECTOR_KINDS.map(kind => `<button type="button" class="${currentKind === kind ? 'primary' : ''}" data-action="crossing-highway-preset" ${crossing ? `data-id="${esc(crossing.id)}"` : ''} data-plan-id="${esc(plan.id)}" data-kind="${kind}">${esc(HIGHWAY_CONNECTOR_PRESETS[kind].label)}</button>`).join('')}
      </div>
      ${hc ? `
        <p class="cb-hint">当前方案：<strong>${esc(currentPresetInfo?.label ?? '高速互通')}</strong></p>
        <div class="cb-list" style="margin-top:6px">
          <div class="cb-row">
            <span class="cb-level">高</span>
            <div><strong>高速侧喇叭位置</strong><small>${esc(hwAnchorText)}</small></div>
            <button type="button" class="${isPickingHw ? 'primary' : ''}" data-action="hc-pick-anchor" data-plan-id="${esc(plan.id)}" ${crossing ? `data-crossing-id="${esc(crossing.id)}"` : ''} data-role="highway">${isPickingHw ? '请在图上点击高速…' : '点选高速位置'}</button>
          </div>
          ${currentKind === 'double-trumpet' ? `
            <div class="cb-row">
              <span class="cb-level">地</span>
              <div><strong>地方道路侧喇叭位置</strong><small>${esc(localAnchorText)}</small></div>
              <button type="button" class="${isPickingLocal ? 'primary' : ''}" data-action="hc-pick-anchor" data-plan-id="${esc(plan.id)}" ${crossing ? `data-crossing-id="${esc(crossing.id)}"` : ''} data-role="local">${isPickingLocal ? '请在图上点击地方道路…' : '点选地方位置'}</button>
            </div>
          ` : `
            <div class="cb-row">
              <span class="cb-level">支</span>
              <div><strong>接入城市支路末端</strong><small>${esc(branchText)}</small></div>
              <button type="button" class="${isPickingBranch ? 'primary' : ''}" data-action="hc-pick-anchor" data-plan-id="${esc(plan.id)}" ${crossing ? `data-crossing-id="${esc(crossing.id)}"` : ''} data-role="branch-end">${isPickingBranch ? '请在图上点击支路末端…' : '图上点选支路末端'}</button>
            </div>
            ${candidates.length ? `<div class="cb-form" style="margin-top:6px"><label>快速选择支路末端</label><select data-hc-branch-endpoint="${esc(plan.id)}"><option value="">选择附近城市支路/道路末端…</option>${candidates.map(c => `<option value="${esc(`${c.roadId}:${c.end}`)}" ${selectedBranchVal === `${c.roadId}:${c.end}` ? 'selected' : ''}>${esc(c.roadName)} · ${c.end === 'start' ? '起点' : '终点'}${c.isFreeEnd ? ' [自由端]' : ''}${c.connectedKind !== 'standalone' ? ` (${c.connectedKind === 'roundabout' ? '连环岛' : c.connectedKind === 't-junction' ? '连T口' : '连路口'})` : ''} · ${c.distance.toFixed(0)}m</option>`).join('')}</select></div>` : ''}
          `}
        </div>
      ` : ''}
      <div class="cb-actions-row" style="margin-top:6px">
        ${crossing ? `<button type="button" data-action="toll-create-for-crossing" data-id="${esc(crossing.id)}">新增独立收费站</button>` : ''}
        ${linkedPlazas.map(p => `<button type="button" data-action="toll-select" data-id="${esc(p.id)}">编辑收费站：${esc(p.name)}</button>`).join('')}
      </div>
    </section>`;
  }

  private crossingPanel(crossing: RoadCrossing): string {
    const layers = resolveCrossingLayers(this.project, crossing);
    const roadA = layers.roadA;
    const roadB = layers.roadB;
    const hwA = Boolean(roadA && isHighwayRoad(roadA, crossing.tA));
    const hwB = Boolean(roadB && isHighwayRoad(roadB, crossing.tB));
    const hasHighway = hwA || hwB;
    const bothHighway = hwA && hwB;
    const mode: 'unconnected' | 'same' | 'separate' | 'agent' =
      crossing.relation === 'agent' ? 'agent'
        : layers.separated ? 'separate'
          : crossing.decision === 'pending' ? 'unconnected' : 'same';
    const modeLabel = mode === 'unconnected' ? '同层不连接' : mode === 'same' ? '普通平交路口' : mode === 'agent' ? 'Agent 立交规划' : `立体分离（${layers.upperName} 在上）`;
    const plan = mode === 'agent' && this.interchange ? this.interchange.ensurePlanForCrossing(crossing) : undefined;
    if (!plan) this.interchange?.setEmbeddedPlan(undefined);

    const linkedJunction = mode === 'same'
      ? (this.junctionById(this.selectedJunctionId) ?? this.project.junctions.find(j => j.crossingIds.includes(crossing.id)))
      : undefined;

    const modeSwitcher = `<section class="cb-card"><h3>交汇连接状态</h3>
      <div class="cb-seg">
        <button type="button" data-action="crossing-mode" data-id="${esc(crossing.id)}" data-mode="unconnected" class="${mode === 'unconnected' ? 'active' : ''}">不连接</button>
        ${!hasHighway ? `<button type="button" data-action="crossing-mode" data-id="${esc(crossing.id)}" data-mode="same" class="${mode === 'same' ? 'active' : ''}">普通平交</button>` : ''}
        <button type="button" data-action="crossing-mode" data-id="${esc(crossing.id)}" data-mode="separate" class="${mode === 'separate' ? 'active' : ''}">立体分离</button>
        <button type="button" data-action="crossing-mode" data-id="${esc(crossing.id)}" data-mode="agent" class="${mode === 'agent' ? 'active' : ''}">Agent 立交</button>
      </div>
      <p class="cb-hint">${hasHighway ? '高速公路主线禁止普通平面交叉，仅支持“不连接”、“立体分离”或“Agent 立交”。' : `当前位置：${esc(modeLabel)} · 净高差 ${fmt(layers.actualDelta, 1)} m。`}</p>
    </section>`;

    let highwayAgentCard = '';
    if (mode === 'agent' && plan && hasHighway) {
      const linkedPlazas = (this.project.tollPlazas ?? []).filter(p => p.interchangePlanId === plan.id || p.crossingId === crossing.id);
      const tollAdvice = shouldSuggestTollPlazaForCrossing(this.project, crossing);
      if (bothHighway) {
        highwayAgentCard = `<section class="cb-card">
          <h3>高速 × 高速枢纽互通</h3>
          <p class="cb-hint">${tollAdvice ? '当前两路属于不同收费路网，可按需规划枢纽收费边界：' : '同属一个高速收费路网（或均为免费高速），默认不自动设收费站；下方可直接沿用现有立交预设（苜蓿叶/涡轮/喇叭/自定义）。'}</p>
          <div class="cb-actions-row">
            <button type="button" data-action="toll-create-for-crossing" data-id="${esc(crossing.id)}">额外规划收费边界面站</button>
            ${linkedPlazas.map(p => `<button type="button" data-action="toll-select" data-id="${esc(p.id)}">编辑：${esc(p.name)}</button>`).join('')}
          </div>
        </section>`;
      } else {
        highwayAgentCard = this.renderHighwayConnectorEditor(plan, crossing);
      }
    }

    let dynamicBody = '';
    if (mode === 'separate') {
      dynamicBody = `${this.renderOverUnderSchematic(crossing, layers)}
      ${this.renderCrossingLocalElevationTools(crossing, layers)}
      <section class="cb-card"><div class="cb-actions-row"><button type="button" data-action="crossing-mode" data-id="${esc(crossing.id)}" data-mode="agent">展开立交匝道规划</button></div><p class="cb-hint">纯立体交叉主线互不交织；如两条快速路/主干路之间需设匝道转换，可点击“展开立交匝道规划”。</p></section>
      <section class="cb-card"><h3>自动生成的桥隧范围</h3>${this.project.engineering.filter(work => work.crossingId === crossing.id).map(work => `<div class="cb-row"><span class="cb-level">${work.kind === 'bridge' ? '桥' : work.kind === 'overpass' ? '高架' : work.kind === 'tunnel' ? '隧' : '涵'}</span><div><strong>${esc(roadDisplayName(this.project, work.roadId))}</strong><small>${esc(work.kind)} · 净空 ${fmt(work.clearance, 1)} m</small></div><button data-action="engineering-agent">${work.agentTask ? '取消 Agent' : '交给 Agent'}</button></div>`).join('') || '<p class="cb-hint">当前直接依托两条道路高程分离。</p>'}</section>
      <details class="cb-card"><summary>两路纵断面对比</summary><p class="cb-hint"><strong>${esc(layers.nameA)}</strong></p>${roadA ? this.profileSvg(roadA) : ''}<p class="cb-hint"><strong>${esc(layers.nameB)}</strong></p>${roadB ? this.profileSvg(roadB) : ''}</details>`;
    } else if (mode === 'unconnected') {
      dynamicBody = `${this.renderOverUnderSchematic(crossing, layers)}
      <section class="cb-card"><h3>未连接状态说明</h3><p class="cb-hint">${hasHighway ? '高速公路主线在此跨过但未设互通。可点击上方设上层转为立体分离，或设为「Agent 立交」配置互通与收费站。' : '两道路在此投影交叉但互不连通，适合尚未决定平面交叉还是立交的路段。点击上方任意道路设为上层即可转为立体分离，或切换为「普通平交」「Agent 立交」。'}</p></section>`;
    } else if (mode === 'same') {
      dynamicBody = linkedJunction
        ? this.junctionPanel(linkedJunction, true)
        : `<section class="cb-card"><h3>平面交叉</h3><p class="cb-hint hot">已设为平交但尚未生成路口实体（请检查端点连接或局部几何约束）。</p></section>`;
    } else if (mode === 'agent' && plan) {
      dynamicBody = `${this.renderOverUnderSchematic(crossing, layers)}
      ${this.renderCrossingLocalElevationTools(crossing, layers)}
      ${highwayAgentCard}
      <details class="cb-card"><summary>两路纵断面对比</summary><p class="cb-hint"><strong>${esc(layers.nameA)}</strong></p>${roadA ? this.profileSvg(roadA) : ''}<p class="cb-hint"><strong>${esc(layers.nameB)}</strong></p>${roadB ? this.profileSvg(roadB) : ''}</details>
      <section class="cb-card"><h3>立交方向、参考线与 Agent 任务</h3><p class="cb-hint">以下匝道参考线与方向控制直接绑定该交叉位置（已启用地理方位识别）。</p></section>
      ${this.interchange!.renderPlanContent(plan, { embedded: true })}`;
    }

    const side = crossingLocationLabel(this.project, crossing);
    return `<h1>交汇与立交</h1><p class="cb-subtitle">${esc(layers.nameA)} × ${esc(layers.nameB)}${side ? ` · ${esc(side)}` : ''}</p>
      <div class="cb-chips">
        <span class="cb-chip blue">${esc(modeLabel)}</span>
        <span class="cb-chip">${esc(layers.nameA)} ${fmt(layers.yA, 1)}m</span>
        <span class="cb-chip">${esc(layers.nameB)} ${fmt(layers.yB, 1)}m</span>
      </div>
      ${modeSwitcher}${dynamicBody}`;
  }

  private roadsidePanel(road:RoadPath):string {
    const intent=roadsideIntent(road),options=(side:string)=>['both','left','right'].map(v=>`<option value="${v}" ${v===side?'selected':''}>${v==='both'?'双侧':v==='left'?'左侧':'右侧'}</option>`).join('');
    return `<form class="cb-card" data-form="roadside-intent"><h3>路侧配置 · 交给 Agent</h3><label class="cb-check"><input name="lighting" type="checkbox" ${intent.lighting.enabled?'checked':''}>需要路灯（默认双侧）</label><div class="cb-form"><label>布置侧</label><select name="lightSide">${options(intent.lighting.side)}</select><label>参考间距 m</label><input name="lightSpacing" type="number" value="${intent.lighting.spacing}" min="15" max="120"></div><label class="cb-check"><input name="trees" type="checkbox" ${intent.trees.enabled?'checked':''}>行道树（默认不配）</label><div class="cb-form"><label>布置侧</label><select name="treeSide">${options(intent.trees.side)}</select><label>参考间距 m</label><input name="treeSpacing" type="number" value="${intent.trees.spacing}" min="3" max="60"></div><label class="cb-check"><input name="green" type="checkbox" ${intent.greenBelt.enabled?'checked':''}>绿化带（默认不配）</label><div class="cb-form"><label>布置侧</label><select name="greenSide">${options(intent.greenBelt.side)}</select><label>参考宽度 m</label><input name="greenWidth" type="number" value="${intent.greenBelt.width}" min=".5" max="20" step=".5"></div><button type="submit">保存路侧设计意图</button><p class="cb-hint">只保存道路配置，不在二维逐盏或逐棵渲染；Agent 按道路范围、角色和环境实现。特殊道路可关闭或单独调整。</p></form>`;
  }
  private namingPanel(): string {
    const naming = this.naming!;
    const road = this.project.roads.find(item => item.id === naming.roadId);
    if (!road) return this.defaultPanel();
    return `<h1>道路命名</h1><p class="cb-subtitle">${esc(road.name)}</p>
      <div class="cb-chips"><span class="cb-chip green">${Math.round(naming.anchors[0]!.t * 100)}%</span><span class="cb-chip green">${Math.round(naming.anchors.at(-1)!.t * 100)}%</span><span class="cb-chip">${road.nameRanges.length} 个区段</span></div>
      <section class="cb-card"><h3>名称</h3><input data-naming-name value="${esc(naming.name)}" placeholder="整条路或区段名称"><p class="cb-hint">拖动绿色起终点可跨过真实连接延伸；Shift+点击道路增加中间锚点，明确选择路口分支。只高亮实际经过的连续路径。</p><p>${naming.steps.length} 个连续道路范围 · ${naming.anchors.slice(1,-1).map((a,i) => `<button data-action="naming-anchor-remove" data-index="${i+1}">移除锚点 ${i+1} · ${esc(this.roadName(a.roadId))}</button>`).join('')}</p><div class="cb-actions-row"><button class="primary" data-action="naming-apply-whole">应用整条路</button><button data-action="naming-apply-range">应用当前范围</button><button data-action="naming-cancel">取消</button><button data-action="naming-merge">合并末端同名连续范围</button><button data-action="naming-split">拆分命名范围</button><button data-action="naming-remove">移除此命名范围</button></div></section>
      <section class="cb-card"><h3>已有名称区段</h3>${road.nameRanges.length ? `<div class="cb-list">${road.nameRanges.map(range => `<div class="cb-row"><span class="cb-level">${Math.round(range.start * 100)}</span><div><strong>${esc(range.name)}</strong><small>${Math.round(range.start * 100)}% – ${Math.round(range.end * 100)}%</small></div><button class="danger" data-action="name-range-delete" data-id="${esc(range.id)}">删</button></div>`).join('')}</div>` : '<p class="cb-hint">还没有区段名称。</p>'}</section>`;
  }

  private profileSvg(road: RoadPath): string {
    const width = 300, height = 108, pad = 10;
    const points = Array.from({ length: 160 }, (_, index) => { const t = index / 159; return { t, y: pointOnRoadAt(road, t).y + heightAt(this.project, road, t) }; });
    const ys = points.map(point => point.y);
    const min = Math.min(-0.5, ...ys), max = Math.max(0.5, ...ys);
    const toX = (t: number) => pad + t * (width - pad * 2);
    const scaleY = (height - pad * 2) / Math.max(0.5, max - min);
    const toY = (y: number) => height - pad - (y - min) * scaleY;
    const path = points.map((point, index) => `${index ? 'L' : 'M'}${toX(point.t).toFixed(1)} ${toY(point.y).toFixed(1)}`).join(' ');
    const zero = toY(0);

    const localUnits = (this.project.roadStructures ?? []).filter(u => u.roadId === road.id && !isFullSpanBaseUnit(u));
    const unitBands = localUnits.map(u => {
      const rampLeft = u.startT - u.transitionStartT > 1e-4
        ? `<rect x="${toX(u.transitionStartT).toFixed(1)}" y="${pad}" width="${Math.max(1, toX(u.startT) - toX(u.transitionStartT)).toFixed(1)}" height="${height - pad * 2}" fill="rgba(251,191,36,0.14)"/>`
        : '';
      const rampRight = u.transitionEndT - u.endT > 1e-4
        ? `<rect x="${toX(u.endT).toFixed(1)}" y="${pad}" width="${Math.max(1, toX(u.transitionEndT) - toX(u.endT)).toFixed(1)}" height="${height - pad * 2}" fill="rgba(251,191,36,0.14)"/>`
        : '';
      const coreFill = u.kind === 'overpass' ? 'rgba(56,189,248,0.12)' : 'rgba(249,115,22,0.12)';
      const coreRect = `<rect x="${toX(u.startT).toFixed(1)}" y="${pad}" width="${Math.max(1, toX(u.endT) - toX(u.startT)).toFixed(1)}" height="${height - pad * 2}" fill="${coreFill}"/>`;
      const markers = structureRampMarkers(this.project, road, u);
      const dots = markers.map(m => {
        if (m.kind === 'transitionStart' && u.startT - u.transitionStartT <= 1e-4) return '';
        if (m.kind === 'transitionEnd' && u.transitionEndT - u.endT <= 1e-4) return '';
        const edge = m.kind === 'transitionStart' || m.kind === 'transitionEnd';
        const c = edge ? '#fbbf24' : (u.kind === 'overpass' ? '#38bdf8' : '#f97316');
        return `<circle cx="${toX(m.t).toFixed(1)}" cy="${toY(m.absoluteY).toFixed(1)}" r="${edge ? 2.6 : 3}" fill="${c}" stroke="#061018" stroke-width="0.8"/>`;
      }).join('');
      return `${rampLeft}${coreRect}${rampRight}${dots}`;
    }).join('');

    const crossingDots = this.project.crossings
      .filter(c => c.roadA === road.id || c.roadB === road.id)
      .map(c => {
        const t = c.roadA === road.id ? c.tA : c.tB;
        const info = roadElevationAtT(this.project, road, t);
        const cx = toX(t).toFixed(1), cy = toY(info.absoluteY).toFixed(1);
        const onRamp = info.zone === 'entry-ramp' || info.zone === 'exit-ramp';
        return `<line x1="${cx}" y1="${pad}" x2="${cx}" y2="${height - pad}" stroke="${onRamp ? '#fbbf24' : '#64748b'}" stroke-dasharray="2 2" stroke-width="1"/><circle cx="${cx}" cy="${cy}" r="2.8" fill="${onRamp ? '#fbbf24' : '#e2e8f0'}"/><text x="${cx}" y="${Math.max(pad + 8, Number(cy) - 5)}" fill="${onRamp ? '#fde68a' : '#cbd5e1'}" font-size="8" text-anchor="middle">${info.relativeY >= 0 ? '+' : ''}${info.relativeY.toFixed(1)}m</text>`;
      }).join('');

    return `<svg class="cb-profile" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">${unitBands}<line x1="${pad}" y1="${zero}" x2="${width - pad}" y2="${zero}" stroke="#345063" stroke-width="1"/><path d="${path}" fill="none" stroke="#5eead4" stroke-width="2"/>${crossingDots}<text x="${pad}" y="11" fill="#8ba0b1" font-size="9">${fmt(max, 1)} m</text><text x="${pad}" y="${height - 4}" fill="#8ba0b1" font-size="9">${fmt(min, 1)} m</text></svg><p class="cb-hint">琥珀色带=缓和变坡段 · 圆点=起坡/达高/降坡/落平关键点 · 竖线=交叉路口及交汇标高</p>`;
  }

  private resetInteraction(): void {
    this.pendingPointerMove = undefined;
    this.geometryPreview = undefined; this.geometryPreviewObjectId = undefined;
    this.geometryPreviewRoadIds?.clear();
    this.elevationAnchorPick=false;
    this.gradeTransitionPickRoadId = undefined; this.gradeTransitionHover = undefined; this.gradeTransitionPreview = undefined;
    this.structureAdjust = undefined;
    this.selectedTransitionId = undefined; this.selectedSectionSpecId = undefined;
    this.planning?.reset();
    this.pointer = undefined; this.selectionBox = undefined; this.snap = undefined; this.pendingConnection = undefined;
    this.hoverRoadId = undefined; this.hoverSample = undefined; this.namingDrag = undefined;
    this.selectedJunctionId = undefined; this.selectedMarkingId = undefined; this.selectedSignalId = undefined; this.selectedLightId = undefined;
    this.objectMode = undefined; this.objectDraft = undefined; this.objectExtendId = undefined; this.objectParentId = undefined;
    this.spatialMode = undefined; this.spatialDraft = undefined;
    this.objectGuide = undefined;
    this.pendingResultTaskId = undefined;
    this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNodeKeys = []; this.selectedCrossingId = undefined; this.selectedNode = undefined; this.naming = undefined;
    this.selectedObjectId = undefined; this.selectedObjectIds.clear(); this.clearSpatialSelections(); this.agentPreview = undefined;
    this.draft = emptyDraft(); this.extend = undefined;
    this.updatePendingBar();
  }

  private applyProject(project: CityProject, fit = true): void {
    const candidate = packBlockPlanning(this.normalizeProject(cloneProject(project)));
    const upgraded = this.ensureInfrastructure(candidate) || project.roadsideIntentVersion !== 2 || project.signalTimingVersion !== 1;
    this.interchange?.close();this.project = candidate;
    this.changeVersion++;
    this.resetInteraction(); this.tool = 'select'; this.history = []; this.future = []; this.dirty = false;
    if (fit) this.fitProject(false);
    this.updateAll(); this.updatePendingBar();
    if (upgraded) this.persistOnly();
  }

  private async newProject(): Promise<void> {
    if (!await this.save(true)) return;
    const project = this.blankProject(); this.applyProject(project); this.persistOnly();
    if (await this.save(true)) this.toast('已新建空白城市。');
  }
  private async duplicateProject(): Promise<void> {
    if (!await this.save(true)) return;
    const project = cloneProject(this.project);
    project.id = this.uid('city'); project.name = `${this.project.name} 副本`; project.createdAt = new Date().toISOString();
    this.applyProject(project); this.persistOnly(); if (await this.save(true)) this.toast('项目已复制。');
  }
  private async loadProject(id: string): Promise<void> {
    const project = await this.store.get(id);
    if (!project) { this.toast('项目不存在。', true); return; }
    if (!await this.save(true)) return;
    this.applyProject(project); this.persistOnly(); this.closeModal(); if (await this.save(true)) this.toast(`已打开“${project.name}”`);
  }
  private async deleteProject(id: string): Promise<void> {
    if (!window.confirm('删除这个项目？此操作不可撤销。')) return;
    await this.store.delete(id); this.toast('项目已删除。'); await this.openProjectDialog();
  }
  private async openProjectDialog(): Promise<void> {
    const projects = await this.store.list();
    const rows = projects.length ? projects.map(project => `<div class="cb-project-row"><div><strong>${esc(project.name)}</strong><small>${project.roads.length} 条道路 · ${new Date(project.updatedAt).toLocaleString()}</small></div><button data-project-load="${esc(project.id)}">打开</button><button class="danger" data-project-delete="${esc(project.id)}">删除</button></div>`).join('') : '<p class="cb-empty">还没有保存的项目。</p>';
    this.showModal('打开项目', rows);
  }
  private async openCityExportModal(): Promise<void> {
    const audit = auditCityPlanning(this.project);
    const delegated = this.project.delegatedRegions ?? [];
    const renderGroup = (cat: string, label: string, cls: string) => {
      const items = audit.findings.filter(f => f.category === cat);
      if (!items.length) return '';
      return `<div class="cb-validation ${cls}"><strong>${label} (${items.length})</strong>${items.slice(0, 8).map(f => `<p>• [${esc(f.entityName)}] ${esc(f.title)}：${esc(f.detail)}</p>`).join('')}${items.length > 8 ? `<p class="cb-hint">…其余 ${items.length - 8} 项将在 completeness-audit.json 中完整列出</p>` : ''}</div>`;
    };
    this.showModal('全城规划检查与整体导出', `
      <p>Builder 负责完成全城整体规划；规划完成后一次性导出完整城市工程包，交给 Agent 整体理解与实现。</p>
      <div class="cb-chips">
        <span class="cb-chip ${audit.summary.dataErrors ? 'hot' : 'green'}">数据错误 ${audit.summary.dataErrors}</span>
        <span class="cb-chip ${audit.summary.planningConflicts ? 'hot' : ''}">规划冲突 ${audit.summary.planningConflicts}</span>
        <span class="cb-chip">待补充意图 ${audit.summary.missingIntents}</span>
        <span class="cb-chip blue">已授权 Agent 自主设计 ${audit.summary.delegatedToAgent}</span>
      </div>
      ${renderGroup('data-error', '1. 数据错误（需先修复后导出完整可信包）', 'error')}
      ${renderGroup('planning-conflict', '2. 规划冲突', 'warn')}
      ${renderGroup('missing-intent', '3. 缺少必要设计意图', 'warn')}
      ${renderGroup('delegated-agent', '4. 已明确交给 Agent 自主设计（合法授权，非未完成）', '')}
      ${delegated.length ? `<section class="cb-card"><h3>自主设计区域清单 · ${delegated.length}</h3>${delegated.map(r => `<div class="cb-row"><div><strong>${esc(r.name)}</strong><small>${DELEGATED_CATEGORY_LABELS[r.category]} · ${esc(r.requirements)}</small></div><button type="button" class="danger" data-action="delegated-region-delete" data-id="${esc(r.id)}">删除</button></div>`).join('')}</section>` : ''}
      <div class="cb-actions-row">
        <button type="button" class="primary" data-action="export-city-package">导出完整城市工程包 (.zip)</button>
        <button type="button" data-action="design-principles">编辑全城设计原则</button>
        <button type="button" data-action="delegated-region-modal">新建自主设计区</button>
        <button type="button" data-action="export-raw-json">导出项目文件 (.json)</button>
      </div>
      <p class="cb-hint">完整城市工程包包含 CITY_OVERVIEW.md、PLAN_INDEX.json、按需查询脚本、完整精确规划 JSON 及全城预览 SVG，使用 ZIP 压缩。</p>
    `);
  }

  private async downloadCityPackageZip(): Promise<void> {
    try {
      const pkg = await buildCityExportPackage(this.project);
      const check = await validateCityExportPackage(pkg);
      if (!check.passed) {
        this.toast(`全城包完整性校验未通过：${check.errors[0]}`, true);
        return;
      }
      const zip = await buildCompressedCityExportZipBytes(pkg);
      const buffer = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
      const blob = new Blob([buffer], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${pkg.directory}.city-package.zip`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.toast(`已导出完整城市工程包（${Object.keys(pkg.files).length} 个文件，已完成 SHA-256 与引用校验）。`);
    } catch (error) {
      this.toast(`全城工程包导出失败：${error instanceof Error ? error.message : String(error)}`, true);
    }
  }

  private openDesignPrinciplesModal(): void {
    const dp = effectiveDesignPrinciples(this.project);
    this.showModal('全城设计原则 (design-principles.md)', `
      <form data-form="design-principles">
        <div class="cb-form">
          <label>总体布局风格</label><textarea name="overallLayoutStyle" rows="2">${esc(dp.overallLayoutStyle)}</textarea>
          <label>中心区道路组织</label><textarea name="centralDistrictOrganization" rows="2">${esc(dp.centralDistrictOrganization)}</textarea>
          <label>快速路体系原则</label><textarea name="expresswaySystemPrinciple" rows="2">${esc(dp.expresswaySystemPrinciple)}</textarea>
          <label>主辅路设计原则</label><textarea name="mainServiceRoadPrinciple" rows="2">${esc(dp.mainServiceRoadPrinciple)}</textarea>
          <label>自然地理与城市关系</label><textarea name="natureCityRelationship" rows="2">${esc(dp.natureCityRelationship)}</textarea>
          <label>片区建设特色</label><textarea name="districtCharacteristics" rows="2">${esc(dp.districtCharacteristics)}</textarea>
          <label>真实感总体要求</label><textarea name="realismRequirements" rows="2">${esc(dp.realismRequirements)}</textarea>
          <label>补充原则（每行一条）</label><textarea name="customPrinciples" rows="3" placeholder="可选，每行一条全城原则">${esc(dp.customPrinciples.join('\n'))}</textarea>
        </div>
        <div class="cb-actions-row">
          <button type="submit" class="primary">保存全城设计原则</button>
        </div>
      </form>
    `);
  }

  private openDelegatedRegionModal(): void {
    const b = this.renderer.viewBounds();
    const minX = Math.round(b.minX + (b.maxX - b.minX) * 0.2);
    const maxX = Math.round(b.maxX - (b.maxX - b.minX) * 0.2);
    const minZ = Math.round(b.minZ + (b.maxZ - b.minZ) * 0.2);
    const maxZ = Math.round(b.maxZ - (b.maxZ - b.minZ) * 0.2);
    this.showModal('新建 Agent 自主设计区域', `
      <form data-form="delegated-region-create">
        <div class="cb-form">
          <label>区域名称</label><input name="name" value="城郊自然山体区" placeholder="例如：城北山体 / 滨水商务区">
          <label>设计类型</label><select name="category">${Object.entries(DELEGATED_CATEGORY_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
          <label>规划意图</label><select name="intentMode"><option value="agent_design" selected>Agent 自主设计</option><option value="reference">参考性规划</option></select>
          <label>X 范围 m</label><div><input name="minX" type="number" value="${minX}" style="width:90px"> ~ <input name="maxX" type="number" value="${maxX}" style="width:90px"></div>
          <label>Z 范围 m</label><div><input name="minZ" type="number" value="${minZ}" style="width:90px"> ~ <input name="maxZ" type="number" value="${maxZ}" style="width:90px"></div>
          <label>设计要求</label><textarea name="requirements" rows="3" placeholder="例如：形成具有连续起伏的自然山体，边缘与城市外环路和河谷地形顺滑衔接"></textarea>
          <label>边界/强制约束（每行一条）</label><textarea name="constraints" rows="2" placeholder="可选：不得侵入东侧主干路红线"></textarea>
          <label>补充备注</label><input name="note" placeholder="可选">
        </div>
        <div class="cb-actions-row">
          <button type="submit" class="primary">写入全城规划</button>
        </div>
      </form>
    `);
  }

  private exportProject(): void {
    // Preserve the complete v1 project; whitespace is unnecessary for backups.
    const blob = new Blob([JSON.stringify(unpackBlockPlanning(this.project))], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `${this.project.name.replace(/[\\/:*?"<>|]/g, '_') || 'city'}.citybuilder.json`;
    anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); this.toast('项目 JSON 已导出。');
  }
  private async importProject(file: File): Promise<void> {
    try {
      const text = await file.text(); const parsed = JSON.parse(text) as CityProject;
      if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.roads)) throw new Error('不是 City Builder 项目文件');
      parsed.id = this.uid('city'); parsed.name = parsed.name || '导入城市';
      const candidate = this.normalizeProject(parsed);
      if (!await this.save(true)) return;
      this.applyProject(candidate); this.persistOnly(); if (await this.save(true)) this.toast('项目已导入。');
    } catch (error) { this.toast(`导入失败：${error instanceof Error ? error.message : String(error)}`, true); }
  }
  private showModal(title: string, body: string): void {
    const modal = this.q<HTMLElement>('#cb-modal'); modal.hidden = false;
    modal.innerHTML = `<div class="cb-modal-card"><h2>${esc(title)}</h2>${body}<div class="actions"><button data-action="modal-close">关闭</button></div></div>`;
  }
  private closeModal(): void { const modal = this.q<HTMLElement>('#cb-modal'); modal.hidden = true; modal.innerHTML = ''; }
}
