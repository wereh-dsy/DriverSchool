import './citymap.css';
import type { CityPoint, IntersectionPort } from '../world/city/CityMapData';
import { buildBaseModel, fetchMapCatalog, loadRawMap, loadRuntimeMap, type MapCatalogEntry } from './MapDataAdapter';
import { MapRenderer2D, type RenderInput } from './MapRenderer2D';
import { buildProjection, computeChanges, createScenario, probeAt, roadChain, validateProjection, type RoadChain } from './PlanningLayer';
import { buildCorridorModel, type CorridorModel, type CorridorSeam, type RoadCorridor } from './CorridorBuilder';
import { PlanningEditor } from './PlanningEditor';
import { ScenarioManager } from './ScenarioManager';
import { pickAt } from './Picking';
import {
  crossingDefaultMode, detectCrossings, insertControl, nearestControlSegment, nearestSnap,
  type CrossingHit, type SnapResult,
} from './PlanningGeometry';
import { addIntegrityHashes, buildExportPackage, detectExportRoot, writePackage } from './ExportManager';
import { EngineeringReview, verifyResultSnapshot } from '../cityengineering/EngineeringReview';
import { buildTaskPackage, emptyWorkspace, exactPoints } from '../cityengineering/Protocol';
import { bindStudioTask, stageStudioResult, studioSnapshot, verifyStudioMapArtifact } from './EngineeringProtocolAdapter';
import { buildInspectorHtml, escapeHtml, type InspectorView } from './Inspector';
import {
  buildNamingGraph, initialNamingPath, pathBranches, pathLength, pathRoadIds, pathThrough,
  rangeAtPoint, type NamingBranch, type NamingGraph,
} from './NamingPath';
import { ROAD_STYLES } from './theme';
import { CITY_MAIN_RUNTIME_URL, CITYMAP_MAIN_META } from 'virtual:citymap-config';
import {
  ROAD_FUNCTION_LABEL, type BaseMapModel, type CrossingIntent, type FacilityKind, type LayerId,
  type LayerState, type MapSourceMeta, type MarkingKind, type NamingPath, type NamingRangePoint, type NearbyEndpoint, type NodeMode, type PlannedRoad, type PlannedStreetlight,
  type PlannedSign, type Projection, type ProbeResult, type RoadEdit,  type RoadView, type Scenario, type Selection, type SignalEdit, type SignEdit, type SnapRef, type ToolId,
  type ValidationReport, type ViewMode,
} from './types';

const MAIN_META = CITYMAP_MAIN_META as MapSourceMeta;
const RUNTIME_URL = new URL(CITY_MAIN_RUNTIME_URL, document.baseURI).href;
const LAYER_STORAGE_KEY = 'drivergame.citymap.layers.v2';

const DEFAULT_LAYERS: LayerState = {
  expressway: true, arterial: true, collector: true, local: true, frontage: true, connector: true, ramp: true,
  names: true, junctions: true, signals: true, signs: true, markings: true, streetlights: true, landmarks: true,
};
const LAYER_ROWS: { id: LayerId; label: string; color?: string }[] = [
  { id: 'expressway', label: '快速路', color: ROAD_STYLES.expressway.color },
  { id: 'arterial', label: '主干路', color: ROAD_STYLES.arterial.color },
  { id: 'collector', label: '次干路', color: ROAD_STYLES.collector.color },
  { id: 'local', label: '支路', color: ROAD_STYLES.local.color },
  { id: 'frontage', label: '辅路', color: ROAD_STYLES.frontage.color },
  { id: 'connector', label: '连接线', color: ROAD_STYLES.connector.color },
  { id: 'ramp', label: '匝道', color: ROAD_STYLES.ramp.color },
  { id: 'names', label: '道路名称' }, { id: 'junctions', label: '路口节点' },
  { id: 'signals', label: '交通信号灯' }, { id: 'signs', label: '交通标志' },
  { id: 'markings', label: '道路标线' }, { id: 'streetlights', label: '路灯' }, { id: 'landmarks', label: '地标' },
];
const TOOLS: { id: ToolId; label: string; key: string; title: string }[] = [
  { id: 'select', label: '选择', key: 'V', title: '左键拖动框选，Shift 加选；右键/中键平移，滚轮缩放' },
  { id: 'road', label: '画路', key: 'R', title: '单击折点，拖动曲线点，双击完成' },
  { id: 'nodes', label: '节点', key: 'N', title: '拖动控制点，点击线段插入，Delete 删除' },
  { id: 'name', label: '命名', key: 'T', title: '调整道路命名范围：拖两端，点路径加锚点' },
  { id: 'facility', label: '设施', key: 'F', title: '新建信号灯/路灯/标志' },
  { id: 'marking', label: '标线', key: 'M', title: '放置车道线/停止线/箭头/人行横道' },
];
const VIEW_MODE_LABEL: Record<ViewMode, string> = { base: '原图', planned: '规划', compare: '对比', changes: '仅修改' };
const FACILITY_LABEL: Record<FacilityKind, string> = { signal: '信号灯', streetlight: '路灯', sign: '交通标志' };
const MARKING_LABEL: Record<MarkingKind, string> = { 'lane-line': '车道线', 'stop-line': '停止线', arrow: '导向箭头', crosswalk: '人行横道' };

interface DraftState { points: CityPoint[]; modes: NodeMode[]; strength: number[]; snaps: (SnapRef | null)[]; cursor?: CityPoint; cursorMode?: NodeMode }
interface PointerState {
  mode: 'click' | 'pan' | 'box' | 'draw' | 'node' | 'facility' | 'rotate' | 'naming';
  startX: number; startY: number; lastX: number; lastY: number; world: CityPoint; moved: boolean;
  nodeIndex?: number; roadId?: string; controls?: CityPoint[]; modes?: NodeMode[]; strength?: number[]; snaps?: (SnapRef | null)[];
  liveIndex?: number; liveSnaps?: (SnapRef | null)[];
  namingHandle?: 'start' | 'end'; namingAnchor?: number;
  facility?: { kind: 'signal' | 'sign' | 'streetlight' | 'marking'; id: string; position: CityPoint; heading: number };
  rotateCenter?: CityPoint;
}
interface LiveFacility { kind: 'signal' | 'sign' | 'streetlight' | 'marking'; id: string; position: CityPoint; heading: number }
interface NamingState {
  groupId?: string;
  name: string;
  originalName: string;
  path: NamingPath;
  graph: NamingGraph;
  branches: NamingBranch[];
  invalid?: boolean;
}
interface ModalField { name: string; label: string; type?: string; value?: string; placeholder?: string; rows?: number }

const emptyDraft = (): DraftState => ({ points: [], modes: [], strength: [], snaps: [] });

export class CityMapStudio {
  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly viewport: HTMLElement;
  private readonly renderer: MapRenderer2D;
  private readonly manager = new ScenarioManager();

  private base?: BaseMapModel;
  private projection?: Projection;
  private corridors?: CorridorModel;
  private corridor?: RoadCorridor;
  private selectedSeam?: CorridorSeam;
  private pendingCorridorRepair?: { seamId: string; moveEndpoint: boolean };
  private scenario?: Scenario;
  private editor?: PlanningEditor;
  private scenarios: Scenario[] = [];
  private mapCatalog: MapCatalogEntry[] = [];
  private mapKey = 'runtime-main';
  private revision = 1;
  private validation: ValidationReport = { issues: [], errorCount: 0, warningCount: 0 };

  private selection?: Selection;
  private multiSelection: Selection[] = [];
  private inspectorPinned = false;
  private controlIndices?: number[];
  private naming?: NamingState;
  private namingInspectorAt = 0;
  private selectedNode?: { roadId: string; index: number };
  private hover?: Selection;
  private probe?: ProbeResult;
  private chain?: RoadChain;
  private isolatedRoadIds?: Set<string>;
  private tool: ToolId = 'select';
  private facilityKind: FacilityKind = 'signal';
  private markingKind: MarkingKind = 'lane-line';
  private viewMode: ViewMode = 'planned';
  private layers: LayerState = { ...DEFAULT_LAYERS };
  private showRoadIds = false;
  private draft = emptyDraft();
  private drawNodeMode: NodeMode = 'corner';
  private snap?: SnapResult;
  private box?: { from: CityPoint; to: CityPoint };
  private boxPurpose?: 'zoom' | 'annotation' | 'marquee' | 'marquee-add';
  private pointer?: PointerState;
  private liveRoad?: { id: string; controls: CityPoint[]; modes: NodeMode[]; strength: number[]; snaps?: (SnapRef | null)[] };
  private liveFacility?: LiveFacility;
  private hoverFrame = 0;
  private hoverPoint?: CityPoint;
  private spaceDown = false;
  private relocate?: { kind: 'signal' | 'sign' | 'streetlight'; id: string };
  private lastExport?: { directory?: string; message: string };
  private dirty = false;
  private lastSavedAt?: string;
  private autosaveTimer?: number;
  private searchTimer?: number;
  private toastTimer?: number;
  private statusHint = '';
  private layersOpen = false;
  private searchOpen = false;
  private scenarioMenuOpen = false;
  private engineeringReview?: EngineeringReview;

  constructor(host: HTMLElement) {
    this.root = host;
    this.root.innerHTML = layout();
    this.canvas = this.q<HTMLCanvasElement>('#cms-canvas');
    this.viewport = this.q<HTMLElement>('#cms-viewport');
    this.renderer = new MapRenderer2D(this.canvas);
    this.renderer.onStats = stats => {
      const element = this.root.querySelector<HTMLElement>('#cms-status-stats');
      if (element) element.textContent = `${stats.visibleRoads} 路 · ${stats.labels} 标注 · ${stats.ms} ms`;
      this.updateReadout();
    };
    this.loadPreferences();
    this.populateLayers();
    this.populateTools();
    this.bindEvents();
    this.engineeringReview = new EngineeringReview(this.root, {
      workspace: () => this.scenario?.engineering,
      snapshot: async () => { if (!this.base || !this.scenario) throw new Error('请先载入真实地图。'); return studioSnapshot(this.base, this.scenario); },
      create: async options => { if (!this.base || !this.projection) throw new Error('请先载入地图。'); return bindStudioTask(this.base, this.projection, options); },
      store: (workspace, label) => { if (!this.scenario || !this.editor) return; const next = structuredClone(this.scenario); next.engineering = workspace; this.editor.applyEngineeringScenario(next, label); },
      apply: async (binding, result, selected) => { if (!this.base || !this.scenario || !this.editor) throw new Error('请先载入地图。'); const original = this.scenario, revision = this.editor.revision, next = await stageStudioResult(this.base, original, binding, result, selected); if (this.scenario !== original || this.editor.revision !== revision) throw new Error('方案在审查期间已变化，请重新核对。'); this.editor.applyEngineeringScenario(next, '接受统一工程成果'); this.viewMode = 'compare'; this.updateRender(); },
      verifyArtifacts: async (binding, result, pkg) => { await verifyResultSnapshot(binding, result); await verifyStudioMapArtifact(binding, result, pkg); },
      toast: (message, error) => this.toast(message, error),
    });
    new ResizeObserver(() => this.renderer.resize()).observe(this.viewport);
    (window as unknown as { __cityMapStudio?: CityMapStudio }).__cityMapStudio = this;
    void this.boot();
  }

  private q<T extends Element>(selector: string): T {
    const element = this.root.querySelector<T>(selector);
    if (!element) throw new Error(`Missing element ${selector}`);
    return element;
  }

  dispose(): void {
    if (this.autosaveTimer !== undefined) window.clearTimeout(this.autosaveTimer);
    if (this.searchTimer !== undefined) window.clearTimeout(this.searchTimer);
    if (this.toastTimer !== undefined) window.clearTimeout(this.toastTimer);
    if (this.dirty && this.scenario) void this.manager.save(this.scenario);
  }

  // ------------------------------------------------------------------ boot

  private async boot(): Promise<void> {
    try {
      this.setLoading('正在读取可用地图…');
      const catalog = await fetchMapCatalog();
      this.mapCatalog = catalog.entries;
      const session = await this.manager.readSession();
      const keys = new Set(['runtime-main', ...catalog.entries.map(entry => entry.key)]);
      this.mapKey = session.mapKey && keys.has(session.mapKey) ? session.mapKey : 'runtime-main';
      await this.loadMap(this.mapKey, session.scenarioId);
      this.hideLoading();
      this.toast('清江市路网已加载。R 画路，V 选择，拖动节点修改。');
    } catch (error) {
      console.error(error);
      this.showFatal(error);
    }
  }

  private async loadMap(key: string, scenarioId?: string): Promise<void> {
    this.setLoading(key === 'runtime-main' ? '正在下载清江市 CityMap…' : '正在下载原始地图…');
    const loaded = key === 'runtime-main'
      ? await loadRuntimeMap(RUNTIME_URL, MAIN_META, phase => this.setLoading(phase))
      : await loadRawMap((this.mapCatalog.find(item => item.key === key)?.key) ?? key, phase => this.setLoading(phase));
    this.setLoading('构建路网索引…');
    await new Promise(resolve => setTimeout(resolve, 16));
    const base = buildBaseModel(loaded.map, loaded.meta, 'network' in loaded ? loaded.network : undefined);
    this.base = base;
    this.mapKey = key;
    this.renderer.reset();
    this.snap = undefined; this.selection = undefined; this.selectedNode = undefined; this.probe = undefined;
    this.liveRoad = undefined; this.liveFacility = undefined; this.draft = emptyDraft();
    await this.manager.open();
    this.scenarios = await this.manager.list();
    const candidates = this.scenarios.filter(scenario => scenario.base.key === base.meta.key);
    let scenario = candidates.find(item => item.id === scenarioId) ?? candidates.find(item => item.base.sha256 === base.meta.sha256) ?? candidates[0];
    if (!scenario) {
      scenario = createScenario(base, base.meta.name.includes('清江') ? '清江市日常道路微调' : `${base.meta.name} 微调方案`,
        '在原始地图上进行道路与交通设施微调；复杂立交由 Agent 后续精调。');
      await this.manager.save(scenario);
      this.scenarios.unshift(scenario);
    }
    this.activateScenario(scenario, false);
    this.populateSelectors();
    this.renderer.fit(this.base.bounds, 70);
    await this.manager.writeSession({ mapKey: key, scenarioId: scenario.id });
    this.hideLoading();
    this.updateStatus();
  }

  private activateScenario(scenario: Scenario, persistSession = true): void {
    this.scenario = scenario;
    this.editor = new PlanningEditor(scenario);
    this.editor.onChange = () => this.onPlanChanged();
    this.revision++;
    this.selection = undefined; this.selectedNode = undefined; this.probe = undefined; this.chain = undefined;
    this.liveRoad = undefined; this.liveFacility = undefined; this.snap = undefined; this.draft = emptyDraft();
    this.rebuildProjection();
    this.populateSelectors();
    this.refreshInspector();
    this.updateStatus();
    if (persistSession) void this.manager.writeSession({ mapKey: this.mapKey, scenarioId: scenario.id });
    this.lastSavedAt = scenario.updatedAt;
    this.dirty = false;
    this.updateSaveState();
  }

  private onPlanChanged(): void {
    this.rebuildProjection();
    this.refreshInspector();
    this.updateSaveState();
    this.scheduleAutosave();
  }

  private rebuildProjection(): void {
    if (!this.base || !this.scenario) return;
    this.projection = buildProjection(this.base, this.scenario);
    this.corridors = buildCorridorModel(this.base, this.projection);
    this.revision++;
    this.validation = validateProjection(this.base, this.projection);
    this.renderer.setInput(this.renderInput());
    this.updateLayerCounts();
    if (this.selection) this.selection = this.selectionExists(this.selection) ? this.selection : undefined;
    this.multiSelection = this.multiSelection.filter(item => this.selectionExists(item));
    if (!this.selection && this.multiSelection.length) this.selection = this.multiSelection[0];
    if (this.selection && !this.multiSelection.some(item => item.kind === this.selection!.kind && item.id === this.selection!.id)) this.multiSelection = [this.selection];
    this.corridor = this.selection?.kind === 'road' ? this.corridors.byRoadId.get(this.selection.id) : undefined;
    if (this.selectedSeam && !this.corridors.seams.some(seam => seam.id === this.selectedSeam!.id)) this.selectedSeam = undefined;
    if (this.selectedNode && !this.projection.roadById.has(this.selectedNode.roadId)) this.selectedNode = undefined;
    if (this.naming) {
      const valid = this.naming.path.steps.every(step => this.projection!.roadById.has(step.roadId));
      if (valid) {
        this.naming.graph = buildNamingGraph(this.base, this.projection);
        this.naming.branches = pathBranches(this.naming.graph, this.naming.path);
      } else {
        const first = this.naming.path.steps.find(step => this.projection!.roadById.has(step.roadId))?.roadId;
        const path = first ? initialNamingPath(this.base, this.projection, first, this.naming.groupId ? (this.scenario.edits.nameGroups ?? []).find(group => group.id === this.naming!.groupId)?.path : undefined) : undefined;
        if (path) {
          this.naming.path = path;
          this.naming.graph = buildNamingGraph(this.base, this.projection);
          this.naming.branches = pathBranches(this.naming.graph, path);
          this.naming.invalid = false;
        } else {
          this.naming = undefined;
          this.toast('道路删除后当前命名路径已不可用。', true);
        }
      }
    }
    this.updateStatus();
  }

  private selectionExists(selection: Selection): boolean {
    if (!this.projection) return false;
    switch (selection.kind) {
      case 'road': return this.projection.roadById.has(selection.id) || this.projection.deletedRoads.some(road => road.id === selection.id);
      case 'junction': return this.projection.junctionById.has(selection.id);
      case 'signal': return this.projection.signalById.has(selection.id);
      case 'sign': return this.projection.signById.has(selection.id);
      case 'streetlight': return this.projection.streetlightById.has(selection.id);
      case 'marking': return this.projection.markingById.has(selection.id);
      case 'crossing': return this.projection.crossingById.has(selection.id);
      case 'annotation': return this.scenario!.annotations.some(annotation => annotation.id === selection.id);
      default: return false;
    }
  }

  private renderInput(): RenderInput {
    const selectedRoad = this.selection?.kind === 'road' ? this.projection?.roadById.get(this.selection.id) : undefined;
    this.controlIndices = selectedRoad ? this.visibleControlIndices(selectedRoad) : undefined;
    return {
      base: this.base!, projection: this.projection!, scenario: this.scenario!, revision: this.revision,
      viewMode: this.viewMode, layers: this.layers, showRoadIds: this.showRoadIds,
      tool: this.tool, controlIndices: this.controlIndices,
      selection: this.selection, multiSelection: this.multiSelection, hover: this.hover, isolatedRoadIds: this.isolatedRoadIds,
      corridor: this.corridor, corridorSeams: this.corridor?.seams, selectedSeamId: this.selectedSeam?.id,
      corridorPreview: this.pendingCorridorRepair && this.selectedSeam ? (() => {
        const seam = this.selectedSeam!;
        const fromRoad = this.projection?.roadById.get(seam.fromRoadId);
        const toRoad = this.projection?.roadById.get(seam.toRoadId);
        if (!fromRoad || !toRoad) return undefined;
        const from = seam.fromEnd === 'start' ? fromRoad.points[0]! : fromRoad.points[fromRoad.points.length - 1]!;
        let to = seam.toEnd === 'start' ? toRoad.points[0]! : toRoad.points[toRoad.points.length - 1]!;
        if (Math.hypot(from.x - to.x, from.z - to.z) < 0.05) {
          const near = seam.toEnd === 'start' ? toRoad.points[1] : toRoad.points[toRoad.points.length - 2];
          if (near) {
            const dx = near.x - to.x, dz = near.z - to.z, length = Math.hypot(dx, dz) || 1;
            to = { x: to.x + dx / length * 18, y: to.y, z: to.z + dz / length * 18 };
          }
        }
        return { from, to };
      })() : undefined,
      naming: this.naming ? {
        path: this.naming.path, invalid: this.naming.invalid,
        branchPoints: this.naming.branches.map(branch => branch.junctionId ? this.base?.junctionById.get(branch.junctionId)?.junction.position : undefined).filter((point): point is CityPoint => !!point),
      } : undefined,
      facilityKind: this.facilityKind, markingKind: this.markingKind, selectedNode: this.selectedNode,
      draft: this.draft.points.length || this.draft.cursor
        ? { points: this.draft.points, modes: this.draft.modes, strength: this.draft.strength, cursor: this.draft.cursor, cursorMode: this.draft.cursorMode }
        : undefined,
      liveRoad: this.liveRoad,
      liveFacility: this.liveFacility,
      snap: this.snap ? { point: this.snap.point, kind: this.snap.kind, label: this.snap.label, roadName: this.snap.roadName } : undefined,
      probe: this.probe && this.probe.roads.length ? { x: this.probe.x, z: this.probe.z, roadIds: this.probe.roads.map(road => road.roadId) } : undefined,
      box: this.box,
    };
  }

  private updateRender(): void {
    if (!this.base || !this.projection) return;
    this.renderer.setInput(this.renderInput());
  }

  private scheduleAutosave(): void {
    this.dirty = true;
    this.updateSaveState();
    if (this.autosaveTimer !== undefined) window.clearTimeout(this.autosaveTimer);
    this.autosaveTimer = window.setTimeout(() => { void this.persist(true); }, 800);
  }

  private async persist(silent = false): Promise<void> {
    if (!this.scenario) return;
    await this.manager.save(this.scenario);
    const index = this.scenarios.findIndex(item => item.id === this.scenario!.id);
    if (index >= 0) this.scenarios[index] = structuredClone(this.scenario); else this.scenarios.unshift(structuredClone(this.scenario));
    this.lastSavedAt = this.scenario.updatedAt;
    this.dirty = false;
    this.updateSaveState();
    if (!silent) this.toast('方案已保存。');
  }

  // ------------------------------------------------------------ selection

  private selectAt(world: CityPoint, options: { facilities?: boolean; junctions?: boolean; additive?: boolean } = {}): void {
    if (!this.base || !this.projection) return;
    const result = pickAt(this.base, this.projection, world.x, world.z, this.renderer.scaleValue, {
      facilities: options.facilities ?? (this.layers.signals || this.layers.signs || this.layers.markings || this.layers.streetlights),
      junctions: options.junctions ?? this.layers.junctions,
    });
    this.probe = result.probe;
    this.selectedNode = undefined;
    if (options.additive && result.selection) {
      const index = this.multiSelection.findIndex(item => item.kind === result.selection!.kind && item.id === result.selection!.id);
      if (index >= 0) this.multiSelection.splice(index, 1);
      else this.multiSelection.push(result.selection);
      this.selection = this.multiSelection[0];
    } else {
      this.multiSelection = result.selection ? [result.selection] : [];
      this.selection = result.selection;
    }
    this.chain = this.selection?.kind === 'road' ? roadChain(this.base, this.projection, this.selection.id) : undefined;
    this.corridor = this.selection?.kind === 'road' ? this.corridors?.byRoadId.get(this.selection.id) : undefined;
    this.selectedSeam = undefined;
    this.pendingCorridorRepair = undefined;
    this.refreshInspector();
    this.updateRender();
    this.updateStatus();
  }

  private select(selection: Selection | undefined, keepProbe = true): void {
    this.selection = selection;
    this.multiSelection = selection ? [selection] : [];
    this.selectedNode = undefined;
    if (!keepProbe) { this.probe = undefined; this.chain = undefined; }
    if (selection?.kind === 'road' && this.base && this.projection) this.chain = roadChain(this.base, this.projection, selection.id);
    this.corridor = selection?.kind === 'road' ? this.corridors?.byRoadId.get(selection.id) : undefined;
    this.selectedSeam = undefined;
    this.pendingCorridorRepair = undefined;
    this.refreshInspector();
    this.updateRender();
  }

  private applyMarquee(box: { from: CityPoint; to: CityPoint }, additive: boolean): void {
    if (!this.projection) return;
    const rect = {
      minX: Math.min(box.from.x, box.to.x), maxX: Math.max(box.from.x, box.to.x),
      minZ: Math.min(box.from.z, box.to.z), maxZ: Math.max(box.from.z, box.to.z),
    };
    const picked: Selection[] = additive ? [...this.multiSelection] : [];
    const seen = new Set(picked.map(item => `${item.kind}:${item.id}`));
    const add = (kind: Selection['kind'], id: string): boolean => {
      const key = `${kind}:${id}`;
      if (seen.has(key) || picked.length >= 800) return false;
      seen.add(key); picked.push({ kind, id }); return true;
    };
    for (const road of this.projection.roads) {
      if (road.status === 'deleted' || !this.layers[road.fn]) continue;
      if (polylineIntersectsRect(road.points, rect)) add('road', road.id);
    }
    if (this.layers.junctions) for (const junction of this.projection.junctions) {
      if (pointInRect(junction.junction.position, rect)) add('junction', junction.junction.id);
    }
    if (this.layers.signals) for (const signal of this.projection.signals) {
      if (signal.status !== 'deleted' && pointInRect(signal.position, rect)) add('signal', signal.id);
    }
    if (this.layers.signs) for (const sign of this.projection.signs) {
      if (sign.status !== 'deleted' && pointInRect(sign.position, rect)) add('sign', sign.id);
    }
    if (this.layers.streetlights) for (const light of this.projection.streetlights) {
      if (pointInRect(light.position, rect)) add('streetlight', light.id);
    }
    if (this.layers.markings) for (const marking of this.projection.markings) {
      if (pointInRect(marking.position, rect)) add('marking', marking.id);
    }
    for (const crossing of this.projection.crossings) {
      if (pointInRect(crossing.point, rect)) add('crossing', crossing.id);
    }
    for (const annotation of this.scenario?.annotations ?? []) {
      if (annotation.points.some(point => pointInRect(point, rect))) add('annotation', annotation.id);
    }
    this.multiSelection = picked;
    this.selection = picked.find(item => item.kind === 'road') ?? picked[0];
    this.selectedNode = undefined;
    this.probe = undefined;
    this.chain = this.selection?.kind === 'road' && this.base ? roadChain(this.base, this.projection, this.selection.id) : undefined;
    this.refreshInspector();
    this.updateRender();
    this.toast(picked.length ? `框选 ${picked.length} 个对象${picked.length >= 800 ? '（已达上限）' : ''}。Delete 可批量删除。` : '框选范围内没有对象。');
  }

  private selectAllVisible(): void {
    if (!this.base || !this.projection) return;
    const view = this.renderer.viewBounds();
    this.applyMarquee({ from: { x: view.minX, z: view.minZ }, to: { x: view.maxX, z: view.maxZ } }, false);
  }

  private focusSelection(selection: Selection): void {
    if (!this.projection) return;
    const fitPoint = (point: CityPoint, scale = 1.2) => this.renderer.focus(point, Math.max(this.renderer.scaleValue, scale));
    if (selection.kind === 'road') {
      const road = this.projection.roadById.get(selection.id);
      if (road) this.renderer.fit(road.bounds, 90);
    } else if (selection.kind === 'junction') {
      const junction = this.projection.junctionById.get(selection.id);
      if (junction) fitPoint(junction.junction.position, 1.1);
    } else {
      const target = this.facilityTarget(selection);
      if (target) fitPoint(target.position, 1.5);
      else if (selection.kind === 'crossing') {
        const crossing = this.projection.crossingById.get(selection.id);
        if (crossing) fitPoint(crossing.point, 1.5);
      }
    }
  }

  private focusMulti(): void {
    if (!this.projection || !this.multiSelection.length) return;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const addRect = (rect: { minX: number; maxX: number; minZ: number; maxZ: number }) => {
      minX = Math.min(minX, rect.minX); maxX = Math.max(maxX, rect.maxX);
      minZ = Math.min(minZ, rect.minZ); maxZ = Math.max(maxZ, rect.maxZ);
    };
    for (const item of this.multiSelection) {
      if (item.kind === 'road') {
        const road = this.projection.roadById.get(item.id);
        if (road) addRect(road.bounds);
      } else {
        const position = item.kind === 'junction' ? this.projection.junctionById.get(item.id)?.junction.position : this.facilityTarget(item)?.position;
        if (position) addRect({ minX: position.x, maxX: position.x, minZ: position.z, maxZ: position.z });
      }
    }
    if (Number.isFinite(minX)) this.renderer.fit({ minX, maxX, minZ, maxZ }, 70);
    this.updateReadout();
  }

  private nearbyEndpointsFor(roadId: string): NearbyEndpoint[] {
    if (!this.base || !this.projection) return [];
    const road = this.projection.roadById.get(roadId);
    if (!road || road.controls.length < 2) return [];
    const tolerance = Math.max(5, Math.min(12, 16 / Math.max(0.2, this.renderer.scaleValue)));
    const results = new Map<string, NearbyEndpoint>();
    const ends: Array<{ end: 'start' | 'end'; point: CityPoint }> = [
      { end: 'start', point: road.controls[0]! },
      { end: 'end', point: road.controls[road.controls.length - 1]! },
    ];
    for (const source of ends) {
      const sourceOwned = !!this.base.junctionByEndpoint.has(`${roadId}:${source.end}`);
      for (const other of this.projection.roads) {
        if (other.id === roadId || other.status === 'deleted' || other.controls.length < 2) continue;
        const targets: Array<{ end: 'start' | 'end'; point: CityPoint }> = [
          { end: 'start', point: other.controls[0]! },
          { end: 'end', point: other.controls[other.controls.length - 1]! },
        ];
        for (const target of targets) {
          const targetOwned = !!this.base.junctionByEndpoint.has(`${other.id}:${target.end}`);
          if (sourceOwned && targetOwned) continue;
          const distance = Math.hypot(source.point.x - target.point.x, source.point.z - target.point.z);
          if (distance > tolerance) continue;
          const key = `${other.id}:${target.end}`;
          const existing = results.get(key);
          if (existing && existing.distance <= distance) continue;
          const alreadyLinked = this.scenario?.edits.links.some(link =>
            (link.from.roadId === roadId && link.from.end === source.end && link.to.roadId === other.id && link.to.end === target.end)
            || (link.to.roadId === roadId && link.to.end === source.end && link.from.roadId === other.id && link.from.end === target.end))
            || (this.base.map.roadLinks ?? []).some(link =>
              (link.from.roadId === roadId && link.from.end === source.end && link.to.roadId === other.id && link.to.end === target.end)
              || (link.to.roadId === roadId && link.to.end === source.end && link.from.roadId === other.id && link.from.end === target.end));
          if (alreadyLinked) continue;
          results.set(key, {
            roadId: other.id, roadName: other.name || other.id, end: target.end, sourceEnd: source.end,
            point: { ...target.point }, distance, junctionOwned: targetOwned, sourceJunctionOwned: sourceOwned, alreadyLinked,
          });
        }
      }
    }
    return [...results.values()].sort((a, b) => a.distance - b.distance).slice(0, 4);
  }

  private connectNearbyEndpoint(targetRoadId: string, targetEnd: 'start' | 'end', sourceEnd: 'start' | 'end'): void {
    if (!this.projection || !this.editor || this.selection?.kind !== 'road') return;
    const source = this.projection.roadById.get(this.selection.id);
    const target = this.projection.roadById.get(targetRoadId);
    if (!source || !target || source.id === target.id) return;
    if (this.base?.junctionByEndpoint.has(`${source.id}:${sourceEnd}`)) { this.toast('本端已接入正式路口，不能直接拖走。', true); return; }
    if (this.base?.junctionByEndpoint.has(`${target.road.id}:${targetEnd}`)) { this.toast('目标端已接入正式路口，需由 Agent 处理。', true); return; }
    const targetPoint = targetEnd === 'start' ? target.controls[0]! : target.controls[target.controls.length - 1]!;
    this.editor.connectRoadEndpoints(
      { roadId: source.id, end: sourceEnd }, { roadId: target.road.id, end: targetEnd },
      source.controls, source.nodeModes, source.curveStrength, source.snaps ?? source.controls.map(() => null), targetPoint,
    );
    this.toast('已吸附端点并建立连接；Ctrl+Z 可撤销。');
  }

  private refreshInspector(): void {
    if (!this.base || !this.projection || !this.scenario) return;
    const container = this.q<HTMLElement>('#cms-inspector');
    const view: InspectorView = {
      base: this.base, projection: this.projection, scenario: this.scenario, selection: this.selection,
      multiSelection: this.multiSelection,
      naming: this.naming ? {
        name: this.naming.name, originalName: this.naming.originalName, path: this.naming.path,
        branches: this.naming.branches.length, invalid: this.naming.invalid,
        length: pathLength(this.naming.path, this.projection),
      } : undefined,
      nearbyEndpoints: this.selection?.kind === 'road' ? this.nearbyEndpointsFor(this.selection.id) : undefined,
      corridor: this.corridor, selectedSeam: this.selectedSeam, corridorRepairPending: !!this.pendingCorridorRepair,
      selectedNode: this.selectedNode, probe: this.probe, chain: this.chain, validation: this.validation,
      tool: this.tool, facilityKind: this.facilityKind, markingKind: this.markingKind, viewMode: this.viewMode,
      draft: { count: this.draft.points.length, snapLabel: this.snap ? `${this.snap.label} · ${this.snap.roadName}` : undefined },
      lastExport: this.lastExport,
    };
    container.innerHTML = buildInspectorHtml(view);
    container.scrollTop = 0;
    this.syncInspectorVisibility();
  }

  private syncInspectorVisibility(): void {
    const app = this.root.querySelector('.cms-app');
    if (!app) return;
    const hasSelection = !!this.selection || this.multiSelection.length > 0 || !!this.naming;
    if (hasSelection || this.inspectorPinned) app.classList.remove('inspector-collapsed');
    else app.classList.add('inspector-collapsed');
    const button = this.q<HTMLElement>('#cms-panel-toggle');
    button.textContent = app.classList.contains('inspector-collapsed') ? '‹' : '›';
  }

  // --------------------------------------------------------------- tools

  private populateTools(): void {
    this.q<HTMLElement>('#cms-tools').innerHTML = TOOLS.map(tool => `<button data-tool="${tool.id}" title="${escapeHtml(tool.title)}">${tool.label}<kbd>${tool.key}</kbd>${tool.id === 'facility' || tool.id === 'marking' ? '<span class="cms-caret">▾</span>' : ''}</button>`).join('');
    this.q<HTMLElement>('#cms-facility-menu').innerHTML = (Object.keys(FACILITY_LABEL) as FacilityKind[]).map(kind => `<button data-facility-kind="${kind}">${FACILITY_LABEL[kind]}</button>`).join('');
    this.q<HTMLElement>('#cms-marking-menu').innerHTML = (Object.keys(MARKING_LABEL) as MarkingKind[]).map(kind => `<button data-marking-kind="${kind}">${MARKING_LABEL[kind]}</button>`).join('');
  }

  private setTool(tool: ToolId): void {
    if (tool !== 'road' && this.draft.points.length) this.draft = emptyDraft();
    const wasNaming = this.tool === 'name';
    this.tool = tool;
    if (tool !== 'nodes') this.selectedNode = undefined;
    if (tool !== 'name' && this.naming) this.naming = undefined;
    this.snap = undefined;
    this.liveRoad = undefined;
    this.liveFacility = undefined;
    this.viewport.classList.toggle('tool-pan', tool === 'pan');
    if (tool === 'name' && !this.naming) {
      if (this.selection?.kind === 'road' && !wasNaming) this.beginNaming(this.selection.id);
      else this.toast('命名工具：点击道路名称或任意道路，再拖动两端调整命名范围。');
    }
    this.updateToolState();
    this.refreshInspector();
    this.updateRender();
  }

  private setFacilityKind(kind: FacilityKind): void {
    this.facilityKind = kind;
    this.tool = 'facility';
    this.q<HTMLElement>('#cms-facility-menu').hidden = true;
    this.updateToolState();
    this.refreshInspector();
    this.updateRender();
    this.toast(`点击地图新建${FACILITY_LABEL[kind]}。`);
  }

  private beginNaming(roadId: string, labelName?: string): void {
    if (!this.base || !this.projection) return;
    const road = this.projection.roadById.get(roadId);
    if (!road) return;
    const group = (this.scenario?.edits.nameGroups ?? []).find(item => item.roadIds.includes(roadId));
    const path = initialNamingPath(this.base, this.projection, roadId, group?.path);
    if (!path) { this.toast('无法从这条道路生成连续命名路径。', true); return; }
    const graph = buildNamingGraph(this.base, this.projection);
    const fallbackName = group?.name || labelName || road.name || this.base.roadById.get(roadId)?.name || '';
    this.naming = {
      groupId: group?.id,
      name: fallbackName,
      originalName: group?.originalName ?? fallbackName,
      path, graph, branches: pathBranches(graph, path),
    };
    this.selection = { kind: 'road', id: roadId };
    this.multiSelection = [{ kind: 'road', id: roadId }];
    this.selectedNode = undefined;
    this.refreshInspector();
    this.updateRender();
    this.toast('拖动绿色路径两端的圆形控制点调整命名范围；点击路径可加锚点。');
  }

  private recomputeNamingPath(start: NamingRangePoint, end: NamingRangePoint, anchors: NamingRangePoint[]): boolean {
    const naming = this.naming;
    if (!naming) return false;
    const path = pathThrough(naming.graph, start, anchors, end);
    if (!path) { naming.invalid = true; this.updateRender(); return false; }
    naming.invalid = false;
    naming.path = path;
    naming.branches = pathBranches(naming.graph, path);
    this.updateRender();
    return true;
  }

  private nearestOnNamingPath(world: CityPoint): { range: NamingRangePoint; distance: number } | undefined {
    const naming = this.naming;
    if (!naming) return undefined;
    let best: { range: NamingRangePoint; distance: number } | undefined;
    let travelled = 0;
    for (const step of naming.path.steps) {
      const road = naming.graph.roadById.get(step.roadId);
      if (!road) continue;
      const from = Math.min(step.startOffset, step.endOffset), to = Math.max(step.startOffset, step.endOffset);
      const points = road.points;
      let along = 0;
      for (let index = 1; index < points.length; index++) {
        const a = points[index - 1]!, b = points[index]!;
        const segment = Math.hypot(b.x - a.x, b.z - a.z);
        if (segment < 1e-9) continue;
        const offsetA = road.length > 0 ? along / road.length : 0;
        const offsetB = road.length > 0 ? (along + segment) / road.length : 0;
        if (Math.max(offsetA, offsetB) < from - 1e-6 || Math.min(offsetA, offsetB) > to + 1e-6) { along += segment; continue; }
        const dx = b.x - a.x, dz = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((world.x - a.x) * dx + (world.z - a.z) * dz) / (segment * segment)));
        const px = a.x + dx * t, pz = a.z + dz * t;
        const distance = Math.hypot(world.x - px, world.z - pz);
        if (!best || distance < best.distance) {
          const offset = road.length > 0 ? (along + segment * t) / road.length : 0;
          best = {
            distance,
            range: { roadId: step.roadId, offset: Math.max(from, Math.min(to, offset)), point: { x: px, y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t, z: pz } },
          };
        }
        along += segment;
      }
      travelled += Math.abs(step.endOffset - step.startOffset) * road.length;
    }
    return best;
  }

  private addNamingAnchor(world: CityPoint): void {
    const naming = this.naming;
    if (!naming) return;
    const hit = this.nearestOnNamingPath(world);
    if (!hit || hit.distance > 30 / Math.max(0.2, this.renderer.scaleValue)) { this.toast('点击绿色命名路径以添加锚点。', true); return; }
    const anchors = [...naming.path.anchors, hit.range];
    if (this.recomputeNamingPath(naming.path.start, naming.path.end, anchors)) {
      this.refreshInspector();
      this.toast(`已加入锚点 ${naming.path.anchors.length}；拖动它可选择路口分支。`);
    }
  }

  private deleteNamingAnchor(index: number): void {
    const naming = this.naming;
    if (!naming) return;
    const anchors = naming.path.anchors.filter((_, item) => item !== index);
    if (this.recomputeNamingPath(naming.path.start, naming.path.end, anchors)) this.refreshInspector();
  }

  private applyNaming(): void {
    const naming = this.naming;
    if (!naming || !this.editor) return;
    const name = naming.name.trim();
    if (!name) { this.toast('道路名称不能为空。', true); return; }
    this.editor.setRoadNamePath(naming.groupId, name, naming.path, naming.originalName);
    const firstRoad = naming.path.steps[0]?.roadId;
    this.naming = undefined;
    this.setTool('select');
    if (firstRoad) this.select({ kind: 'road', id: firstRoad });
    this.toast(`已将“${name}”应用到 ${pathRoadIds(naming.path).length} 个路段。`);
  }

  private cancelNaming(): void {
    this.naming = undefined;
    this.setTool('select');
    this.toast('已取消命名范围调整。');
  }

  private namingHandleAt(point: { x: number; y: number }): { handle: 'start' | 'end' | 'anchor'; index?: number } | undefined {
    const naming = this.naming;
    if (!naming) return undefined;
    const near = (world: CityPoint) => {
      const screen = this.renderer.worldToScreen(world.x, world.z);
      return Math.hypot(screen.x - point.x, screen.y - point.y) <= 14;
    };
    if (near(naming.path.start.point)) return { handle: 'start' };
    if (near(naming.path.end.point)) return { handle: 'end' };
    for (let index = 0; index < naming.path.anchors.length; index++) {
      if (near(naming.path.anchors[index]!.point)) return { handle: 'anchor', index };
    }
    return undefined;
  }

  private setMarkingKind(kind: MarkingKind): void {
    this.markingKind = kind;
    this.tool = 'marking';
    this.q<HTMLElement>('#cms-marking-menu').hidden = true;
    this.updateToolState();
    this.refreshInspector();
    this.updateRender();
    this.toast(`点击地图放置${MARKING_LABEL[kind]}。`);
  }

  private updateToolState(): void {
    for (const button of this.root.querySelectorAll<HTMLElement>('[data-tool]')) button.classList.toggle('active', button.dataset.tool === this.tool);
    this.q<HTMLElement>('#cms-tool-status').textContent = this.tool === 'facility' ? `设施 · ${FACILITY_LABEL[this.facilityKind]}` : this.tool === 'marking' ? `标线 · ${MARKING_LABEL[this.markingKind]}` : this.tool === 'region' ? '区域批注' : this.tool === 'text' ? '文字批注' : TOOLS.find(tool => tool.id === this.tool)?.label ?? '';
    this.statusHint = this.tool === 'road' ? `单击${this.drawNodeMode === 'smooth' ? '平滑点' : '折点'} · 拖动曲线点 · C 切换 · 双击/Enter 完成` : this.tool === 'nodes' ? '拖动节点 · 点击线段插入 · Delete 删除' : this.tool === 'name' ? '点击道路名称开始 · 拖两端调整范围 · 点路径加锚点' : this.tool === 'facility' ? `点击新建${FACILITY_LABEL[this.facilityKind]}` : this.tool === 'marking' ? `点击放置${MARKING_LABEL[this.markingKind]}` : '左键拖动框选 · Shift 加选 · 右键/中键平移 · 滚轮缩放';
    this.updateStatus();
  }

  // --------------------------------------------------------------- events

  private bindEvents(): void {
    window.addEventListener('resize', () => this.renderer.resize());
    this.root.addEventListener('click', event => this.onClick(event));
    this.root.addEventListener('submit', event => this.onSubmit(event));
    this.root.addEventListener('change', event => this.onChange(event));
    this.q<HTMLElement>('#cms-tools').addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-tool]');
      if (!button) return;
      const tool = button.dataset.tool as ToolId;
      if (tool === 'facility') {
        const menu = this.q<HTMLElement>('#cms-facility-menu');
        menu.hidden = !menu.hidden;
        this.q<HTMLElement>('#cms-marking-menu').hidden = true;
      } else if (tool === 'marking') {
        const menu = this.q<HTMLElement>('#cms-marking-menu');
        menu.hidden = !menu.hidden;
        this.q<HTMLElement>('#cms-facility-menu').hidden = true;
      }
      this.setTool(tool);
    });
    this.q<HTMLElement>('#cms-facility-menu').addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-facility-kind]');
      if (button) this.setFacilityKind(button.dataset.facilityKind as FacilityKind);
    });
    this.q<HTMLElement>('#cms-marking-menu').addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-marking-kind]');
      if (button) this.setMarkingKind(button.dataset.markingKind as MarkingKind);
    });
    this.q<HTMLSelectElement>('#cms-map').addEventListener('change', event => void this.switchMap((event.target as HTMLSelectElement).value));
    this.q<HTMLSelectElement>('#cms-scenario').addEventListener('change', event => {
      const scenario = this.scenarios.find(item => item.id === (event.target as HTMLSelectElement).value);
      if (scenario) void this.activateFromSelector(scenario);
    });
    this.q<HTMLSelectElement>('#cms-view').addEventListener('change', event => {
      this.viewMode = (event.target as HTMLSelectElement).value as ViewMode;
      this.updateRender(); this.refreshInspector(); this.updateReadout();
    });
    this.q<HTMLElement>('#cms-search').addEventListener('input', () => this.queueSearch());
    this.q<HTMLElement>('#cms-layers').addEventListener('change', event => {
      const input = event.target as HTMLInputElement;
      const layer = input.dataset.layer as LayerId | undefined;
      if (!layer) return;
      this.layers = { ...this.layers, [layer]: input.checked };
      this.savePreferences(); this.updateRender();
    });
    this.q<HTMLInputElement>('#cms-show-ids').addEventListener('change', event => {
      this.showRoadIds = (event.target as HTMLInputElement).checked;
      this.savePreferences(); this.updateRender();
    });
    this.q<HTMLElement>('#cms-layer-toggle').addEventListener('click', () => this.togglePanel('layers'));
    this.q<HTMLElement>('#cms-search-toggle').addEventListener('click', () => this.togglePanel('search'));
    this.q<HTMLElement>('#cms-scenario-toggle').addEventListener('click', () => this.togglePanel('scenario'));
    this.q<HTMLElement>('#cms-panel-toggle').addEventListener('click', () => this.toggleInspector());
    this.q<HTMLElement>('#cms-import').addEventListener('change', event => void this.importScenario(event.target as HTMLInputElement));
    this.bindCanvas();
    window.addEventListener('keydown', event => this.onKeyDown(event));
    window.addEventListener('keyup', event => { if (event.code === 'Space') this.spaceDown = false; });
    window.addEventListener('beforeunload', () => { if (this.dirty && this.scenario) void this.manager.save(this.scenario); });
  }

  private bindCanvas(): void {
    this.canvas.addEventListener('pointerdown', event => this.onPointerDown(event));
    this.canvas.addEventListener('pointermove', event => this.onPointerMove(event));
    this.canvas.addEventListener('pointerup', event => this.onPointerUp(event));
    this.canvas.addEventListener('pointercancel', event => this.onPointerUp(event));
    this.canvas.addEventListener('pointerleave', () => { this.hover = undefined; if (!this.pointer) { this.snap = undefined; this.updateRender(); } });
    this.canvas.addEventListener('wheel', event => {
      event.preventDefault();
      const point = this.canvasPoint(event);
      this.renderer.zoomAt(point.x, point.y, Math.exp(-event.deltaY * 0.0014));
      this.updateReadout(); this.updateRender();
    }, { passive: false });
    this.canvas.addEventListener('dblclick', event => {
      if (this.tool === 'road') { this.finishDraft(); return; }
      if (this.tool === 'select' && this.selection?.kind === 'road') { this.focusSelection(this.selection); return; }
      const point = this.canvasPoint(event);
      this.renderer.zoomAt(point.x, point.y, 1.8);
      this.updateReadout();
    });
    this.canvas.addEventListener('contextmenu', event => event.preventDefault());
    window.addEventListener('pointerup', () => this.viewport.classList.remove('panning'));
  }

  private canvasPoint(event: MouseEvent | PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private onPointerDown(event: PointerEvent): void {
    const point = this.canvasPoint(event);
    const world = this.renderer.screenToWorld(point.x, point.y);
    if (event.button === 2) {
      try { this.canvas.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
      this.pointer = { mode: 'pan', startX: point.x, startY: point.y, lastX: point.x, lastY: point.y, world, moved: false };
      this.startPan();
      return;
    }
    if (event.button !== 0 && event.button !== 1) return;
    try { this.canvas.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
    this.pointer = { mode: 'click', startX: point.x, startY: point.y, lastX: point.x, lastY: point.y, world, moved: false };
    this.updateCursor(world);
    if (event.button === 1 || this.tool === 'select' && this.spaceDown) { this.startPan(); return; }
    if (this.tool === 'region') {
      this.pointer.mode = 'box';
      this.box = { from: world, to: world };
      this.boxPurpose = 'annotation';
      return;
    }
    if (this.tool === 'road') { this.pointer.mode = 'draw'; return; }
    if (this.tool === 'name') {
      const handle = this.namingHandleAt(point);
      this.pointer.mode = 'naming';
      if (handle?.handle === 'start' || handle?.handle === 'end') this.pointer.namingHandle = handle.handle;
      else if (handle?.handle === 'anchor') this.pointer.namingAnchor = handle.index;
      else if (!this.naming) {
        const label = this.renderer.roadLabelAt(point.x, point.y);
        if (label && this.projection?.roadById.has(label.roadId)) { this.beginNaming(label.roadId, label.text); this.pointer.moved = true; }
      }
      return;
    }
    if (this.tool === 'facility' || this.tool === 'marking') return;
    if (this.tool === 'select') {
      const seam = this.corridorSeamAt(point);
      if (seam) {
        this.selectedSeam = seam;
        this.selection = { kind: 'road', id: seam.fromRoadId };
        this.multiSelection = [this.selection];
        this.selectedNode = undefined;
        this.refreshInspector();
        this.updateRender();
        return;
      }
      const selectedFacility = this.facilityTarget(this.selection);
      if (selectedFacility) {
        const selectedHandle = this.handleScreen(selectedFacility);
        if (Math.hypot(point.x - selectedHandle.x, point.y - selectedHandle.y) <= 12) {
          this.pointer.mode = 'rotate';
          this.pointer.facility = { ...selectedFacility };
          this.pointer.rotateCenter = selectedFacility.position;
          this.toast('拖动旋转手柄调整朝向。');
          return;
        }
      }
      const target = this.facilityAt(world);
      if (target) {
        this.selection = { kind: target.kind, id: target.id };
        this.multiSelection = [{ kind: target.kind, id: target.id }];
        this.selectedNode = undefined;
        this.refreshInspector();
        this.pointer.mode = 'facility';
        this.pointer.facility = { ...target };
        this.updateRender();
        return;
      }
      if (this.selection?.kind === 'road') {
        const road = this.projection?.roadById.get(this.selection.id);
        const nodeIndex = road ? this.nodeAt(point, road) : undefined;
        if (road && nodeIndex !== undefined) {
          this.selectedNode = { roadId: road.id, index: nodeIndex };
          this.pointer.mode = 'node';
          this.pointer.nodeIndex = nodeIndex;
          this.pointer.roadId = road.id;
          this.pointer.controls = road.controls.map(item => ({ ...item }));
          this.pointer.modes = [...road.nodeModes];
          this.pointer.strength = [...road.curveStrength];
          this.pointer.snaps = road.snaps ? [...road.snaps] : road.controls.map(() => null);
          this.refreshInspector();
          this.updateRender();
          return;
        }
      }
      this.pointer.mode = 'box';
      this.box = { from: world, to: world };
      this.boxPurpose = event.shiftKey ? 'marquee-add' : 'marquee';
      return;
    }
    if (this.tool === 'nodes' && this.selection?.kind === 'road') {
      const road = this.projection!.roadById.get(this.selection.id);
      if (!road) return;
      const index = this.nodeAt(point, road);
      if (index !== undefined) {
        this.selectedNode = { roadId: road.id, index };
        this.pointer.mode = 'node';
        this.pointer.nodeIndex = index;
        this.pointer.roadId = road.id;
        this.pointer.controls = road.controls.map(item => ({ ...item }));
        this.pointer.modes = [...road.nodeModes];
        this.pointer.strength = [...road.curveStrength];
        this.pointer.snaps = road.snaps ? [...road.snaps] : road.controls.map(() => null);
        this.refreshInspector();
        this.updateRender();
      }
    }
  }

  private onPointerMove(event: PointerEvent): void {
    const point = this.canvasPoint(event);
    const world = this.renderer.screenToWorld(point.x, point.y);
    this.updateCursor(world);
    if (!this.pointer) {
      if (this.tool === 'road' && this.draft.points.length) {
        this.draft.cursor = world;
        this.draft.cursorMode = this.drawNodeMode;
        this.snap = this.snapAt(world, undefined);
        this.updateRender();
      }
      this.queueHover(world);
      return;
    }
    const pointer = this.pointer;
    const dx = point.x - pointer.lastX, dy = point.y - pointer.lastY;
    if (Math.hypot(point.x - pointer.startX, point.y - pointer.startY) > 4) pointer.moved = true;
    pointer.lastX = point.x; pointer.lastY = point.y;
    if (pointer.mode === 'pan') {
      this.renderer.panBy(dx, dy);
      this.updateReadout();
      return;
    }
    if (pointer.mode === 'box') { this.box = { from: pointer.world, to: world }; this.updateRender(); return; }
    if (pointer.mode === 'naming' && this.naming) {
      if (pointer.namingHandle || pointer.namingAnchor !== undefined) {
        const range = rangeAtPoint(this.naming.graph, world, 30 / Math.max(0.2, this.renderer.scaleValue));
        if (!range) return;
        const naming = this.naming;
        const start = pointer.namingHandle === 'start' ? range : naming.path.start;
        const end = pointer.namingHandle === 'end' ? range : naming.path.end;
        const anchors = naming.path.anchors.map((anchor, index) => pointer.namingAnchor === index ? range : anchor);
        if (this.recomputeNamingPath(start, end, anchors)) {
          if (performance.now() - this.namingInspectorAt > 140) {
            this.namingInspectorAt = performance.now();
            this.refreshInspector();
          }
        }
      }
      return;
    }
    if (pointer.mode === 'draw') {
      this.draft.cursor = world;
      this.draft.cursorMode = pointer.moved ? 'smooth' : this.drawNodeMode;
      this.snap = this.snapAt(world, undefined);
      this.updateRender();
      return;
    }
    if (pointer.mode === 'node' && pointer.controls && pointer.nodeIndex !== undefined) {
      const snap = this.snapAt(world, pointer.roadId);
      this.snap = snap;
      const target = snap?.point ?? world;
      const baseControls = pointer.controls;
      const index = pointer.nodeIndex;
      const next = baseControls.map(item => ({ ...item }));
      const modes = [...(pointer.modes ?? baseControls.map((): NodeMode => 'corner'))];
      const strength = [...(pointer.strength ?? baseControls.map(() => 0.65))];
      const snaps = [...(pointer.snaps ?? baseControls.map((): SnapRef | null => null))];
      while (snaps.length < baseControls.length) snaps.push(null);
      const snapRef: SnapRef | null = snap ? {
        nodeIndex: 0, kind: snap.kind, point: { ...snap.point }, y: snap.y,
        roadId: snap.roadId, end: snap.end, node: snap.node,
      } : null;
      let liveIndex = index;
      const endpoint = baseControls[index]!;
      const isEndpoint = index === 0 || index === baseControls.length - 1;
      let extended = false;
      if (isEndpoint && baseControls.length >= 2) {
        const neighbor = baseControls[index === 0 ? 1 : baseControls.length - 2]!;
        const outX = endpoint.x - neighbor.x, outZ = endpoint.z - neighbor.z;
        const outLength = Math.hypot(outX, outZ) || 1;
        const moveX = target.x - endpoint.x, moveZ = target.z - endpoint.z;
        const outward = (moveX * outX + moveZ * outZ) / outLength;
        if (outward > 2 && Math.hypot(moveX, moveZ) > 2) {
          // Pulling outward extends the road; the old endpoint stays as a node.
          const newPoint = { x: target.x, y: snap?.y ?? endpoint.y ?? 0, z: target.z };
          const newMode: NodeMode = 'corner';
          if (index === baseControls.length - 1) {
            next.push(newPoint); modes.push(newMode); strength.push(0.65); snaps.push(snapRef);
            liveIndex = next.length - 1;
          } else {
            next.unshift(newPoint); modes.unshift(newMode); strength.unshift(0.65); snaps.unshift(snapRef);
            liveIndex = 0;
          }
          extended = true;
        }
      }
      if (!extended) {
        next[index] = { ...next[index]!, x: target.x, z: target.z, y: snap?.y ?? next[index]!.y ?? 0 };
        snaps[index] = snapRef;
      }
      pointer.liveIndex = liveIndex;
      pointer.liveSnaps = snaps;
      this.liveRoad = { id: pointer.roadId!, controls: next, modes, strength, snaps };
      this.updateRender();
      return;
    }
    if (pointer.mode === 'facility' && pointer.facility) {
      const deltaX = world.x - pointer.world.x, deltaZ = world.z - pointer.world.z;
      this.liveFacility = {
        kind: pointer.facility.kind, id: pointer.facility.id,
        position: { x: pointer.facility.position.x + deltaX, y: pointer.facility.position.y, z: pointer.facility.position.z + deltaZ },
        heading: pointer.facility.heading,
      };
      this.updateRender();
      return;
    }
    if (pointer.mode === 'rotate' && pointer.facility && pointer.rotateCenter) {
      const heading = Math.atan2(world.x - pointer.rotateCenter.x, -(world.z - pointer.rotateCenter.z));
      this.liveFacility = { ...pointer.facility, heading };
      this.updateRender();
    }
  }

  private onPointerUp(event: PointerEvent): void {
    const pointer = this.pointer;
    if (!pointer) return;
    this.pointer = undefined;
    this.renderer.setDraggingCamera(false);
    this.viewport.classList.remove('panning');
    const point = this.canvasPoint(event);
    const world = this.renderer.screenToWorld(point.x, point.y);
    if (pointer.mode === 'pan') return;
    if (pointer.mode === 'naming') {
      if (pointer.namingHandle || pointer.namingAnchor !== undefined) {
        this.refreshInspector();
        this.updateRender();
        return;
      }
      if (pointer.moved) return;
      if (this.naming) {
        const hit = this.nearestOnNamingPath(world);
        if (hit && hit.distance <= 12 / Math.max(0.2, this.renderer.scaleValue)) { this.addNamingAnchor(world); return; }
      }
      const labelRoad = this.renderer.roadLabelAt(point.x, point.y);
      if (labelRoad && this.projection?.roadById.has(labelRoad.roadId)) { this.beginNaming(labelRoad.roadId, labelRoad.text); return; }
      const pick = this.base && this.projection ? pickAt(this.base, this.projection, world.x, world.z, this.renderer.scaleValue, { facilities: false, junctions: false }) : undefined;
      if (pick?.selection?.kind === 'road') this.beginNaming(pick.selection.id);
      else this.toast('没有选中道路。点击道路名称或道路本身开始命名。', true);
      return;
    }
    if (pointer.mode === 'box') {
      const box = this.box; const purpose = this.boxPurpose;
      this.box = undefined; this.boxPurpose = undefined;
      if (box && pointer.moved && (purpose === 'marquee' || purpose === 'marquee-add')) {
        this.applyMarquee(box, purpose === 'marquee-add');
      } else if (box && pointer.moved && purpose === 'zoom') {
        this.renderer.fit({ minX: Math.min(box.from.x, box.to.x), maxX: Math.max(box.from.x, box.to.x), minZ: Math.min(box.from.z, box.to.z), maxZ: Math.max(box.from.z, box.to.z) }, 40);
        this.updateReadout();
      } else if (box && pointer.moved && purpose === 'annotation') void this.createRegionAnnotation(box.from, box.to);
      else if (!pointer.moved && !this.relocate) this.selectAt(world, { additive: purpose === 'marquee-add' });
      else this.updateRender();
      return;
    }
    if (pointer.mode === 'draw') {
      const target = this.snap?.point ?? world;
      const mode: NodeMode = pointer.moved ? 'smooth' : this.drawNodeMode;
      const drag = Math.hypot(point.x - pointer.startX, point.y - pointer.startY);
      this.appendDraftNode(target, mode, drag);
      this.snap = undefined;
      this.draft.cursor = undefined;
      this.updateRender();
      return;
    }
    if (pointer.mode === 'node' && pointer.roadId && pointer.controls) {
      if (pointer.moved && this.liveRoad) {
        const roadId = pointer.roadId;
        const controls = this.liveRoad.controls;
        const modes = this.liveRoad.modes;
        const strength = this.liveRoad.strength;
        const index = pointer.liveIndex ?? pointer.nodeIndex!;
        const snap = this.snap;
        const snaps = (pointer.liveSnaps ?? pointer.snaps ?? controls.map(() => null)).map(item => item ? { ...item } : null);
        while (snaps.length < controls.length) snaps.push(null);
        snaps[index] = snap ? this.snapRef(index, snap) : null;
        this.liveRoad = undefined;
        this.editor?.updateRoadGeometry(roadId, controls, modes, strength, snaps, `拖动道路 ${roadId} 节点 ${index}`);
        this.snap = undefined;
        if (snap) this.applyEndpointSnap(roadId, index, snap);
        const isEndpoint = index === 0 || index === controls.length - 1;
        const manual = snap && (snap.kind === 'centerline' || snap.kind === 'node') && isEndpoint ? [{
          point: snap.point, y: snap.y, otherRoadId: snap.roadId, otherRoadName: this.base?.roadById.get(snap.roadId ?? '')?.name,
          otherY: snap.y, mode: 'agent' as const, intent: snap.kind === 'node' ? '端部吸附到既有道路控制节点，需要拆分道路或由 Agent 创建路口' : '端部吸附到既有道路中心线，需要拆分道路或由 Agent 创建路口',
        }] : snap?.kind === 'endpoint' && snap.roadId && snap.end && this.base?.junctionByEndpoint.has(`${snap.roadId}:${snap.end}`) ? [{
          point: snap.point, y: snap.y, otherRoadId: snap.roadId, otherRoadName: this.base?.roadById.get(snap.roadId)?.name,
          otherY: snap.y, mode: 'agent' as const, intent: '端部对准既有路口进口，需要由 Agent 添加路口连接',
        }] : [];
        this.refreshCrossings(roadId, manual);
        this.selectedNode = { roadId, index };
        this.refreshInspector();
      } else {
        this.liveRoad = undefined;
        this.snap = undefined;
        this.refreshInspector();
      }
      this.updateRender();
      return;
    }
    if ((pointer.mode === 'facility' || pointer.mode === 'rotate') && pointer.facility) {
      if (pointer.moved && this.liveFacility) {
        const live = this.liveFacility;
        this.commitFacility(live);
      }
      this.liveFacility = undefined;
      this.updateRender();
      return;
    }
    if (!pointer.moved) this.handleClick(world);
    else this.updateRender();
  }

  private startPan(): void {
    if (!this.pointer) return;
    this.pointer.mode = 'pan';
    this.renderer.setDraggingCamera(true);
    this.viewport.classList.add('panning');
  }

  private queueHover(world: CityPoint): void {
    this.hoverPoint = world;
    if (this.hoverFrame) return;
    this.hoverFrame = requestAnimationFrame(() => {
      this.hoverFrame = 0;
      if (!this.base || !this.projection || !this.hoverPoint) return;
      const result = pickAt(this.base, this.projection, this.hoverPoint.x, this.hoverPoint.z, this.renderer.scaleValue, {
        facilities: this.layers.signals || this.layers.signs || this.layers.markings || this.layers.streetlights,
        junctions: this.layers.junctions,
      });
      this.hover = result.selection;
      this.hoverPoint = undefined;
      this.updateRender();
      if (result.probe.roads.length) {
        const top = result.probe.roads[0]!;
        const road = this.projection.roadById.get(top.roadId);
        this.q<HTMLElement>('#cms-status-elev').textContent = `Y ${top.y >= 0 ? '+' : ''}${top.y.toFixed(1)} m · ${road?.name || top.roadId}`;
      } else {
        this.q<HTMLElement>('#cms-status-elev').textContent = 'Y —';
      }
    });
  }

  private updateCursor(world: CityPoint): void {
    this.q<HTMLElement>('#cms-status-coord').textContent = `X ${world.x.toFixed(1)} / Z ${world.z.toFixed(1)}`;
  }

  private handleClick(world: CityPoint): void {
    if (!this.base || !this.projection) return;
    if (this.relocate) {
      const target = this.relocate;
      const y = this.groundHeightAt(world.x, world.z);
      if (target.kind === 'signal') {
        if (this.projection.signalById.get(target.id)?.source === 'added') this.editor?.updatePlannedSignal(target.id, { position: { x: world.x, y, z: world.z } }, '移动规划信号灯');
        else this.editor?.setSignalEdit(target.id, { position: { x: world.x, y, z: world.z } }, '移动信号灯');
      } else if (target.kind === 'sign') {
        if (this.projection.signById.get(target.id)?.source === 'added') this.editor?.updatePlannedSign(target.id, { position: { x: world.x, y, z: world.z } }, '移动规划交通标志');
        else this.editor?.setSignEdit(target.id, { position: { x: world.x, y, z: world.z } }, '移动交通标志');
      } else {
        this.editor?.updateStreetlight(target.id, { position: { x: world.x, y, z: world.z } }, '移动规划路灯');
      }
      this.relocate = undefined;
      this.refreshInspector();
      return;
    }
    if (this.tool === 'nodes' && this.selection?.kind === 'road') {
      const road = this.projection.roadById.get(this.selection.id);
      if (!road) return;
      const near = nearestControlSegment(road.controls, world.x, world.z);
      if (near && near.distance <= 10 / this.renderer.scaleValue && near.distance > 0) {
        const insert = insertControl(road.controls, road.nodeModes, road.curveStrength, near.index, near.point);
        this.editor?.updateRoadGeometry(road.id, insert.controls, insert.modes, insert.strength, undefined, `在道路 ${road.id} 插入节点`);
        this.selectedNode = { roadId: road.id, index: near.index };
        this.refreshInspector();
        this.toast('已在线段上插入节点，拖动它调整局部走向。');
        return;
      }
    }
    if (this.tool === 'select' || this.tool === 'nodes') { this.selectAt(world); return; }
    if (this.tool === 'facility') { this.addFacilityAt(world); return; }
    if (this.tool === 'marking') { this.addMarkingAt(world); return; }
    if (this.tool === 'text') { void this.createTextAnnotation(world); }
  }

  // --------------------------------------------------------------- drawing

  private appendDraftNode(position: CityPoint, mode: NodeMode, dragDistance: number): void {
    const last = this.draft.points.at(-1);
    if (last && Math.hypot(last.x - position.x, last.z - position.z) < 1.2) return;
    const snap = this.snap ?? this.snapAt(position, undefined);
    const point = snap ? { ...snap.point } : { ...position };
    this.draft.points.push(point);
    this.draft.modes.push(mode);
    this.draft.strength.push(mode === 'smooth' ? Math.min(0.95, Math.max(0.35, 0.4 + dragDistance / 160)) : 0.65);
    this.draft.snaps.push(snap ? this.snapRef(this.draft.points.length - 1, snap) : null);
    if (snap) this.toast(`已吸附：${snap.label} · ${snap.roadName}`);
    this.updateStatus();
    this.refreshInspector();
  }

  private finishDraft(): void {
    if (!this.editor || !this.base || !this.projection) return;
    if (this.draft.points.length < 2) { this.toast('至少放置两个节点。', true); return; }
    const controls = this.draft.points.map((point, index) => ({
      ...point,
      y: this.draft.snaps[index]?.y ?? point.y ?? 0,
    }));
    // A new road inherits snapped endpoint elevations and interpolates interior
    // elevations instead of forcing the user to edit every node.
    const startY = controls[0]!.y ?? 0, endY = controls[controls.length - 1]!.y ?? 0;
    const distances = [0];
    for (let index = 1; index < controls.length; index++) distances.push(distances[index - 1]! + Math.hypot(controls[index]!.x - controls[index - 1]!.x, controls[index]!.z - controls[index - 1]!.z));
    const total = distances[distances.length - 1] || 1;
    for (let index = 1; index < controls.length - 1; index++) {
      if (this.draft.snaps[index]) continue;
      controls[index]!.y = startY + (endY - startY) * (distances[index]! / total);
    }
    const road = this.editor.createRoad(controls, {
      nodeModes: this.draft.modes, curveStrength: this.draft.strength, snaps: this.draft.snaps,
      displayName: `新道路 ${this.scenario?.edits.addedRoads.length ? this.scenario.edits.addedRoads.length + 1 : 1}`,
      roadClass: 'local', type: 'urban_2lane',
    });
    this.editor.addRoad(road);
    const manualCrossings: { point: CityPoint; y: number; otherRoadId?: string; otherRoadName?: string; otherY?: number; mode?: CrossingIntent['mode']; intent?: string }[] = [];
    for (const [index, snap] of this.draft.snaps.entries()) {
      if (!snap) continue;
      if (snap.kind === 'endpoint') {
        if (snap.roadId && snap.end && this.base.junctionByEndpoint.has(`${snap.roadId}:${snap.end}`)) {
          manualCrossings.push({ point: snap.point, y: snap.y, otherRoadId: snap.roadId, otherRoadName: this.base.roadById.get(snap.roadId)?.name, otherY: snap.y, mode: 'agent', intent: '端点对准既有路口进口，需要由 Agent 在正式地图中添加路口连接' });
        } else this.applyEndpointSnap(road.id, index, { ...snap, label: '端点', roadName: '', priority: 0, distance: 0 });
      }
      if (snap.kind === 'centerline' || snap.kind === 'node') manualCrossings.push({ point: snap.point, y: snap.y, otherRoadId: snap.roadId, otherRoadName: this.base.roadById.get(snap.roadId ?? '')?.name, otherY: snap.y, mode: 'agent', intent: snap.kind === 'node' ? '端部吸附到既有道路控制节点，需要拆分道路或由 Agent 创建路口' : '端部接入既有道路中心线，需要拆分道路或由 Agent 创建路口' });
    }
    this.draft = emptyDraft();
    this.snap = undefined;
    this.drawNodeMode = 'corner';
    this.setTool('select');
    this.selection = { kind: 'road', id: road.id };
    this.corridor = this.corridors?.byRoadId.get(road.id);
    this.selectedNode = { roadId: road.id, index: this.projection?.roadById.get(road.id)?.controls.length ? this.projection.roadById.get(road.id)!.controls.length - 1 : 0 };
    this.refreshCrossings(road.id, manualCrossings);
    this.refreshInspector();
    this.toast('道路已创建。拖动节点继续调整，或在右侧修改名称、限速和车道。');
  }

  private applyEndpointSnap(roadId: string, index: number, snap: SnapResult): void {
    if (!this.editor || !this.base || !snap.roadId || !snap.end || snap.roadId === roadId) return;
    if (this.base.junctionByEndpoint.has(`${snap.roadId}:${snap.end}`)) {
      this.toast('吸附端点是既有路口，已记录为连接意图，需由 Agent 在正式地图中接入。');
      return;
    }
    const end: 'start' | 'end' = index === 0 ? 'start' : index === this.projection!.roadById.get(roadId)!.controls.length - 1 ? 'end' : 'end';
    const existing = this.scenario?.edits.links.find(link =>
      (link.from.roadId === roadId && link.from.end === end && link.to.roadId === snap.roadId && link.to.end === snap.end)
      || (link.to.roadId === roadId && link.to.end === end && link.from.roadId === snap.roadId && link.from.end === snap.end));
    if (existing) return;
    this.editor.addLink({ roadId, end }, { roadId: snap.roadId, end: snap.end }, `吸附到 ${snap.roadName} ${snap.label}`);
    this.toast(`已建立端点连接：${snap.roadName} ${snap.label}。`);
  }

  private refreshCrossings(roadId: string, manual: readonly { point: CityPoint; y: number; otherRoadId?: string; otherRoadName?: string; otherY?: number; mode?: CrossingIntent['mode']; intent?: string }[] = []): void {
    if (!this.editor || !this.base || !this.projection) return;
    const view = this.projection.roadById.get(roadId);
    if (!view) return;
    const hits = detectCrossings(roadId, view.points, this.base, this.projection);
    const inputs = [...manual, ...hits.map((hit: CrossingHit) => ({
      point: hit.point, y: hit.newY, otherRoadId: hit.otherRoadId, otherRoadName: hit.otherRoadName, otherY: hit.otherY,
      mode: crossingDefaultMode(hit),
    }))];
    this.editor.syncCrossingsForRoad(roadId, inputs);
    const count = inputs.length;
    if (count) this.toast(`检测到 ${count} 处交叉，可在右侧选择“平面路口 / 不连接 / 交给 Agent”。`);
  }

  // ----------------------------------------------------------------- nodes

  private visibleControlIndices(road: RoadView): number[] {
    const all = road.controls.map((_, index) => index);
    const dense = this.tool === 'nodes';
    if (dense) {
      if (road.controls.length <= 40) return all;
      const keep = new Set<number>([0, road.controls.length - 1]);
      let last = this.renderer.worldToScreen(road.controls[0]!.x, road.controls[0]!.z);
      for (let index = 1; index < road.controls.length - 1; index++) {
        const point = road.controls[index]!;
        const screen = this.renderer.worldToScreen(point.x, point.z);
        const spacing = Math.hypot(screen.x - last.x, screen.y - last.y);
        if (road.nodeModes[index] === 'smooth' ? spacing >= 5 : spacing >= 7) {
          keep.add(index);
          last = screen;
        }
        if (keep.size >= 120) break;
      }
      keep.add(road.controls.length - 1);
      return [...keep].sort((a, b) => a - b);
    }
    const hidden = new Set<number>();
    if (this.corridor && this.corridor.segmentCount > 1) {
      for (const seam of this.corridor.seams) {
        if (seam.fromRoadId === road.id) hidden.add(seam.fromEnd === 'start' ? 0 : road.controls.length - 1);
        if (seam.toRoadId === road.id) hidden.add(seam.toEnd === 'start' ? 0 : road.controls.length - 1);
      }
    }
    if (road.controls.length <= 14) return all.filter(index => !hidden.has(index));
    const limit = 32;
    const keep = new Set<number>([0, road.controls.length - 1]);
    for (const index of hidden) keep.delete(index);
    if (this.selectedNode?.roadId === road.id) keep.add(this.selectedNode.index);
    let last = this.renderer.worldToScreen(road.controls[0]!.x, road.controls[0]!.z);
    const baseSpacing = 24;
    const smoothSpacing = 12;
    for (let index = 1; index < road.controls.length - 1; index++) {
      const point = road.controls[index]!;
      const screen = this.renderer.worldToScreen(point.x, point.z);
      const spacing = Math.hypot(screen.x - last.x, screen.y - last.y);
      const smooth = road.nodeModes[index] === 'smooth';
      if (smooth ? spacing >= smoothSpacing : spacing >= baseSpacing) {
        keep.add(index);
        last = screen;
      }
      if (keep.size >= limit) break;
    }
    keep.add(road.controls.length - 1);
    for (const index of hidden) keep.delete(index);
    return [...keep].sort((a, b) => a - b);
  }

  private applyCorridorSpec(roadId: string): void {
    const corridor = this.corridors?.byRoadId.get(roadId);
    const source = this.projection?.roadById.get(roadId);
    if (!corridor || !source || !this.editor) return;
    const patches: Record<string, Partial<RoadEdit>> = {};
    for (const id of corridor.roadIds) {
      const road = this.projection?.roadById.get(id);
      if (!road) continue;
      const config = normalizeLaneConfig(road.road.type, source.road.laneCount, road.road.roadClass, road.road.travelDirection, road.road.laneCount);
      patches[id] = {
        speedLimit: source.road.speedLimit, laneWidth: source.road.laneWidth,
        laneCount: config.laneCount, type: config.type, travelDirection: config.travelDirection,
      };
    }
    this.editor.applyRoadProperties(patches);
    this.refreshInspector();
    this.toast(`已将当前限速/车道/宽度同步到整条逻辑道路（${corridor.segmentCount} 段）。`);
  }

  private previewCorridorRepair(seamId: string, moveEndpoint: boolean): void {
    const seam = this.corridors?.seams.find(item => item.id === seamId);
    if (!seam) return;
    this.selectedSeam = seam;
    this.pendingCorridorRepair = { seamId, moveEndpoint };
    this.refreshInspector();
    this.updateRender();
    this.toast(moveEndpoint ? '已生成接缝平滑预览；确认后才会修改规划几何。' : '已生成连接预览；确认后才会写入规划层。');
  }

  private repairCorridorSeam(seamId: string, moveEndpoint: boolean): void {
    const seam = this.corridors?.seams.find(item => item.id === seamId);
    if (!seam || !this.editor || !this.projection) return;
    const fromOwned = this.base?.junctionByEndpoint.has(`${seam.fromRoadId}:${seam.fromEnd}`);
    const toOwned = this.base?.junctionByEndpoint.has(`${seam.toRoadId}:${seam.toEnd}`);
    if (toOwned) { this.toast('目标端已接入正式路口，需要由 Agent 处理。', true); return; }
    if (moveEndpoint) {
      const source = this.projection.roadById.get(seam.fromRoadId);
      const target = this.projection.roadById.get(seam.toRoadId);
      if (!source || !target) return;
      if (fromOwned) { this.toast('本端已接入正式路口，不能直接平滑接缝。', true); return; }
      const sourceEndIndex = seam.fromEnd === 'start' ? 0 : source.controls.length - 1;
      const targetEndIndex = seam.toEnd === 'start' ? 0 : target.controls.length - 1;
      const targetPoint = target.controls[targetEndIndex]!;
      const sourceNeighbor = sourceEndIndex === 0 ? 1 : source.controls.length - 2;
      const targetNeighbor = targetEndIndex === 0 ? 1 : target.controls.length - 2;
      if (!source.controls[sourceNeighbor] || !target.controls[targetNeighbor]) return;
      const approach = { x: targetPoint.x - source.controls[sourceNeighbor]!.x, z: targetPoint.z - source.controls[sourceNeighbor]!.z };
      const outgoing = { x: target.controls[targetNeighbor]!.x - targetPoint.x, z: target.controls[targetNeighbor]!.z - targetPoint.z };
      const al = Math.hypot(approach.x, approach.z) || 1, bl = Math.hypot(outgoing.x, outgoing.z) || 1;
      let dx = approach.x / al + outgoing.x / bl, dz = approach.z / al + outgoing.z / bl;
      let dl = Math.hypot(dx, dz);
      if (dl < 0.15) { dx = approach.x / al; dz = approach.z / al; dl = 1; }
      dx /= dl; dz /= dl;
      const sourceDistance = Math.max(3, Math.min(18, Math.hypot(approach.x, approach.z) * 0.65));
      const targetDistance = Math.max(3, Math.min(18, Math.hypot(outgoing.x, outgoing.z) * 0.65));
      const sourceControls = source.controls.map(point => ({ ...point }));
      const targetControls = target.controls.map(point => ({ ...point }));
      sourceControls[sourceEndIndex] = { ...targetPoint };
      sourceControls[sourceNeighbor] = { ...sourceControls[sourceNeighbor]!, x: targetPoint.x - dx * sourceDistance, z: targetPoint.z - dz * sourceDistance };
      targetControls[targetNeighbor] = { ...targetControls[targetNeighbor]!, x: targetPoint.x + dx * targetDistance, z: targetPoint.z + dz * targetDistance };
      const sourceModes = [...source.nodeModes]; sourceModes[sourceEndIndex] = 'smooth';
      const targetModes = [...target.nodeModes]; targetModes[targetEndIndex] = 'smooth';
      this.editor.updateRoadGeometries([
        { roadId: source.id, controls: sourceControls, modes: sourceModes, strength: source.curveStrength, snaps: source.snaps },
        { roadId: target.id, controls: targetControls, modes: targetModes, strength: target.curveStrength, snaps: target.snaps },
      ], `平滑逻辑道路接缝 ${seam.fromRoadId} ↔ ${seam.toRoadId}`, {
        from: { roadId: seam.fromRoadId, end: seam.fromEnd },
        to: { roadId: seam.toRoadId, end: seam.toEnd },
      });
      this.toast('已平滑相邻路段方向并建立连接；可撤销。');
    } else {
      const existing = this.scenario?.edits.links.some(link =>
        (link.from.roadId === seam.fromRoadId && link.from.end === seam.fromEnd && link.to.roadId === seam.toRoadId && link.to.end === seam.toEnd)
        || (link.to.roadId === seam.fromRoadId && link.to.end === seam.fromEnd && link.from.roadId === seam.toRoadId && link.from.end === seam.toEnd));
      if (!existing) this.editor.addLink({ roadId: seam.fromRoadId, end: seam.fromEnd }, { roadId: seam.toRoadId, end: seam.toEnd }, '修复逻辑道路内部接缝');
      this.toast('已建立内部连接；可撤销。');
    }
    this.selectedSeam = undefined;
    this.pendingCorridorRepair = undefined;
    this.refreshInspector();
  }

  private breakCorridorSeam(seamId: string): void {
    const seam = this.corridors?.seams.find(item => item.id === seamId);
    if (!seam || !this.editor) return;
    this.editor.breakCorridor(seam.fromRoadId, seam.fromEnd, seam.toRoadId, seam.toEnd);
    this.selectedSeam = undefined;
    this.pendingCorridorRepair = undefined;
    this.refreshInspector();
    this.toast('已在此接缝拆分逻辑道路；原始路段几何不变。');
  }

  private simplifyRoad(roadId: string): void {
    const road = this.projection?.roadById.get(roadId);
    if (!road || !this.editor) return;
    const keep = new Set<number>([0, road.controls.length - 1]);
    const fixed = [0, ...road.controls.map((_, index) => index).filter(index => index > 0 && index < road.controls.length - 1 && road.nodeModes[index] === 'smooth'), road.controls.length - 1];
    const rdp = (start: number, end: number) => {
      if (end - start <= 1) return;
      const a = road.controls[start]!, b = road.controls[end]!;
      const dx = b.x - a.x, dz = b.z - a.z;
      const length = Math.max(0.001, Math.hypot(dx, dz));
      let farthest = -1, farthestIndex = -1;
      for (let index = start + 1; index < end; index++) {
        const point = road.controls[index]!;
        const distance = Math.abs(dx * (point.z - a.z) - dz * (point.x - a.x)) / length;
        if (distance > farthest) { farthest = distance; farthestIndex = index; }
      }
      if (farthest > 1.5 && farthestIndex > 0) {
        keep.add(farthestIndex);
        rdp(start, farthestIndex);
        rdp(farthestIndex, end);
      }
    };
    for (let index = 1; index < fixed.length; index++) rdp(fixed[index - 1]!, fixed[index]!);
    const removed = road.controls.length - keep.size;
    if (removed <= 0) { this.toast('没有可安全清理的冗余节点。'); return; }
    const indices = [...keep].sort((a, b) => a - b);
    const controls = indices.map(index => ({ ...road.controls[index]! }));
    const modes = indices.map(index => road.nodeModes[index] ?? 'corner');
    const strength = indices.map(index => road.curveStrength[index] ?? 0.65);
    const snaps = indices.map(index => road.snaps?.[index] ?? null);
    this.editor.updateRoadGeometry(roadId, controls, modes, strength, snaps, `清理道路 ${roadId} 的 ${removed} 个冗余节点`);
    this.selectedNode = undefined;
    this.refreshInspector();
    this.toast(`已清理 ${removed} 个近似共线节点，保留明确折点和曲线点。`);
  }

  private nodeAt(point: { x: number; y: number }, road: RoadView): number | undefined {
    let best: { index: number; distance: number } | undefined;
    const indices = this.controlIndices ?? road.controls.map((_, index) => index);
    for (const index of indices) {
      const control = road.controls[index]!;
      const screen = this.renderer.worldToScreen(control.x, control.z);
      const distance = Math.hypot(screen.x - point.x, screen.y - point.y);
      if (distance <= 11 && (!best || distance < best.distance)) best = { index, distance };
    }
    return best?.index;
  }

  private corridorSeamAt(point: { x: number; y: number }): CorridorSeam | undefined {
    if (!this.corridor) return undefined;
    let best: { seam: CorridorSeam; distance: number } | undefined;
    for (const seam of this.corridor.seams) {
      const screen = this.renderer.worldToScreen(seam.point.x, seam.point.z);
      const distance = Math.hypot(screen.x - point.x, screen.y - point.y);
      if (distance <= 10 && (!best || distance < best.distance)) best = { seam, distance };
    }
    return best?.seam;
  }

  private snapAt(world: CityPoint, excludeRoadId?: string): SnapResult | undefined {
    if (!this.base || !this.projection) return undefined;
    const tolerance = Math.max(1.2, Math.min(30, 13 / this.renderer.scaleValue));
    return nearestSnap(this.base, this.projection, world.x, world.z, tolerance, excludeRoadId);
  }

  private snapRef(index: number, snap: SnapResult): SnapRef {
    return { nodeIndex: index, kind: snap.kind, point: { ...snap.point }, y: snap.y, roadId: snap.roadId, end: snap.end, node: snap.node };
  }

  // ------------------------------------------------------------- facilities

  private facilityTarget(selection: Selection | undefined): LiveFacility | undefined {
    if (!selection || !this.projection) return undefined;
    if (selection.kind === 'signal') {
      const signal = this.projection.signalById.get(selection.id);
      return signal ? { kind: 'signal', id: signal.id, position: signal.position, heading: signal.heading } : undefined;
    }
    if (selection.kind === 'sign') {
      const sign = this.projection.signById.get(selection.id);
      return sign ? { kind: 'sign', id: sign.id, position: sign.position, heading: sign.heading } : undefined;
    }
    if (selection.kind === 'streetlight') {
      const light = this.projection.streetlightById.get(selection.id);
      return light ? { kind: 'streetlight', id: light.id, position: light.position, heading: light.heading } : undefined;
    }
    if (selection.kind === 'marking') {
      const marking = this.projection.markingById.get(selection.id);
      return marking ? { kind: 'marking', id: marking.id, position: marking.position, heading: marking.heading } : undefined;
    }
    return undefined;
  }

  private facilityAt(world: CityPoint): LiveFacility | undefined {
    if (!this.base || !this.projection) return undefined;
    const pick = pickAt(this.base, this.projection, world.x, world.z, this.renderer.scaleValue, { facilities: true, junctions: false });
    if (!pick.selection) return undefined;
    return this.facilityTarget(pick.selection);
  }

  private handleScreen(target: LiveFacility): { x: number; y: number } {
    const screen = this.renderer.worldToScreen(target.position.x, target.position.z);
    return { x: screen.x + Math.sin(target.heading) * 30, y: screen.y - Math.cos(target.heading) * 30 };
  }

  private commitFacility(live: LiveFacility): void {
    if (!this.editor) return;
    if (live.kind === 'signal') {
      if (this.projection?.signalById.get(live.id)?.source === 'added') this.editor.updatePlannedSignal(live.id, { position: live.position, heading: live.heading }, '拖动调整规划信号灯');
      else this.editor.setSignalEdit(live.id, { position: live.position, heading: live.heading }, '拖动调整信号灯');
    } else if (live.kind === 'sign') {
      if (this.projection?.signById.get(live.id)?.source === 'added') this.editor.updatePlannedSign(live.id, { position: live.position, heading: live.heading }, '拖动调整规划交通标志');
      else this.editor.setSignEdit(live.id, { position: live.position, heading: live.heading }, '拖动调整交通标志');
    } else if (live.kind === 'streetlight') {
      this.editor.updateStreetlight(live.id, { position: live.position, heading: live.heading }, '拖动调整路灯');
    } else {
      this.editor.updateMarking(live.id, { position: live.position, heading: live.heading }, '拖动调整标线');
    }
    this.selection = { kind: live.kind, id: live.id };
    this.refreshInspector();
  }

  private async bulkStreetlights(roadId: string): Promise<void> {
    const road = this.projection?.roadById.get(roadId);
    if (!road || !this.editor) return;
    const values = await this.askFields('沿道路布设路灯', [
      { name: 'spacing', label: '间距（米）', value: '25' },
      { name: 'side', label: '布设侧（right / left / both）', value: 'right' },
    ]);
    if (!values) return;
    const spacing = Math.max(8, Number(values.spacing) || 25);
    const side = (values.side || 'right').toLowerCase();
    const sides: Array<'left' | 'right'> = side === 'both' ? ['left', 'right'] : side === 'left' ? ['left'] : ['right'];
    const lights: Array<Omit<PlannedStreetlight, 'id'>> = [];
    const points = road.points;
    if (points.length < 2) return;
    const cumulative = [0];
    for (let index = 1; index < points.length; index++) cumulative.push(cumulative[index - 1]! + Math.hypot(points[index]!.x - points[index - 1]!.x, points[index]!.z - points[index - 1]!.z));
    let cursor = spacing / 2;
    while (cursor < road.length) {
      let segment = 1;
      while (segment < cumulative.length - 1 && cumulative[segment]! < cursor) segment++;
      const a = points[segment - 1]!, b = points[segment]!;
      const span = Math.max(0.001, cumulative[segment]! - cumulative[segment - 1]!);
      const t = Math.max(0, Math.min(1, (cursor - cumulative[segment - 1]!) / span));
      const dx = (b.x - a.x) / span, dz = (b.z - a.z) / span;
      const nx = -dz, nz = dx;
      for (const sideKey of sides) {
        const sign = sideKey === 'right' ? 1 : -1;
        lights.push({
          position: {
            x: a.x + (b.x - a.x) * t + nx * sign * (road.width / 2 + 1.2),
            y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t,
            z: a.z + (b.z - a.z) * t + nz * sign * (road.width / 2 + 1.2),
          },
          heading: Math.atan2(nx * sign, -(nz * sign)),
          height: 8, roadId: road.id,
        });
      }
      cursor += spacing;
    }
    this.editor.addStreetlights(lights);
    this.refreshInspector();
    this.toast(`已沿 ${road.name || road.id} 布设 ${lights.length} 盏规划路灯。`);
  }

  private addFacilityAt(world: CityPoint): void {
    if (!this.base || !this.projection || !this.editor) return;
    if (this.facilityKind === 'signal') {
      const { junctionId, port, roadId, heading } = this.signalPlacement(world);
      const signal = this.editor.createSignal({
        junctionId, roadId, port, position: { x: world.x, y: this.groundHeightAt(world.x, world.z), z: world.z },
        heading, headHeight: undefined, laneCount: 2, movements: ['straight'],
      });
      this.editor.addSignal(signal);
      this.selection = { kind: 'signal', id: signal.id };
    } else if (this.facilityKind === 'streetlight') {
      const nearest = this.nearestRoad(world.x, world.z, 60);
      let position = { x: world.x, y: this.groundHeightAt(world.x, world.z), z: world.z };
      let heading = nearest?.heading ?? 0;
      if (nearest) {
        const rx = Math.cos(nearest.heading), rz = Math.sin(nearest.heading);
        const side = (world.x - nearest.point.x) * rx + (world.z - nearest.point.z) * rz >= 0 ? 1 : -1;
        position = {
          x: nearest.point.x + rx * side * (nearest.width / 2 + 1),
          y: this.groundHeightAt(nearest.point.x, nearest.point.z),
          z: nearest.point.z + rz * side * (nearest.width / 2 + 1),
        };
        heading = Math.atan2(rx * side, -(rz * side));
      }
      const light = this.editor.addStreetlight({ position, heading, height: 8, roadId: nearest?.id });
      this.selection = { kind: 'streetlight', id: light };
    } else {
      const nearest = this.nearestRoad(world.x, world.z, 80);
      if (!nearest) { this.toast('请靠近道路放置交通标志。', true); return; }
      const sign = this.editor.createSign({
        type: 'SPEED_LIMIT', template: 'speed-limit', size: 'small', roadId: nearest.id,
        position: { x: world.x, y: this.groundHeightAt(world.x, world.z), z: world.z },
        heading: nearest.heading, speedLimitKmh: 40, text: '限速 40',
      });
      this.editor.addSign(sign);
      this.selection = { kind: 'sign', id: sign.id };
    }
    this.setTool('select');
    this.refreshInspector();
    this.toast(`已新建${FACILITY_LABEL[this.facilityKind]}，拖动调整位置和朝向。`);
  }

  private signalPlacement(world: CityPoint): { junctionId?: string; port?: IntersectionPort; roadId?: string; heading: number } {
    let junctionId: string | undefined, port: IntersectionPort | undefined, roadId: string | undefined;
    let heading = 0;
    let bestDistance = Infinity;
    if (this.base) for (const junction of this.base.junctions) {
      const distance = Math.hypot(junction.junction.position.x - world.x, junction.junction.position.z - world.z);
      if (distance > 45 || distance >= bestDistance) continue;
      bestDistance = distance;
      junctionId = junction.junction.id;
      heading = Math.atan2(junction.junction.position.x - world.x, -(junction.junction.position.z - world.z));
      let best: { port: IntersectionPort; roadId: string; score: number } | undefined;
      for (const connection of junction.connections) {
        const bearing = portAngle(junction.junction, connection.port);
        const score = bearing.x * (world.x - junction.junction.position.x) + bearing.z * (world.z - junction.junction.position.z);
        if (!best || score > best.score) best = { port: connection.port, roadId: connection.roadId, score };
      }
      port = best?.port; roadId = best?.roadId;
    }
    if (!junctionId) {
      const nearest = this.nearestRoad(world.x, world.z, 80);
      if (nearest) { roadId = nearest.id; heading = nearest.heading; }
    }
    return { junctionId, port, roadId, heading };
  }

  private addMarkingAt(world: CityPoint): void {
    if (!this.editor) return;
    const nearest = this.nearestRoad(world.x, world.z, 40);
    const length = this.markingKind === 'lane-line' ? 8 : this.markingKind === 'stop-line' ? 7 : this.markingKind === 'arrow' ? 4 : 4;
    const id = this.editor.addMarking({
      kind: this.markingKind, position: { x: world.x, y: this.groundHeightAt(world.x, world.z), z: world.z },
      heading: nearest?.heading ?? 0, length, width: 0.2, roadId: nearest?.id,
    });
    this.selection = { kind: 'marking', id };
    this.setTool('select');
    this.refreshInspector();
    this.toast(`已放置${MARKING_LABEL[this.markingKind]}。右侧可修改类型、长度、朝向。`);
  }

  private nearestRoad(x: number, z: number, limit: number): { id: string; heading: number; distance: number; point: CityPoint; width: number } | undefined {
    if (!this.base || !this.projection) return undefined;
    let best: { id: string; heading: number; distance: number; point: CityPoint; width: number } | undefined;
    const scan = (view: RoadView) => {
      const near = nearestControlSegment(view.points, x, z);
      if (!near || near.distance > limit) return;
      const a = view.points[Math.max(0, near.index - 1)]!, b = view.points[Math.min(view.points.length - 1, near.index)]!;
      const heading = Math.atan2(b.x - a.x, -(b.z - a.z));
      if (!best || near.distance < best.distance) best = { id: view.id, heading, distance: near.distance, point: { ...near.point }, width: view.width };
    };
    for (const ordinal of this.base.index.candidates(x, z, 100)) {
      const baseRoad = this.base.roads[ordinal];
      const view = baseRoad ? this.projection.roadById.get(baseRoad.road.id) : undefined;
      if (view) scan(view);
    }
    for (const view of this.projection.roads) if (view.status === 'added' || view.geometryChanged) scan(view);
    return best;
  }

  private groundHeightAt(x: number, z: number): number {
    if (!this.base || !this.projection) return 0;
    const probe = probeAt(this.base, this.projection, x, z);
    if (probe.roads.length) return Math.min(...probe.roads.map(road => road.y));
    if (probe.junctionY !== undefined) return probe.junctionY;
    return 0;
  }

  // ------------------------------------------------------------- annotations

  private async createRegionAnnotation(from: CityPoint, to: CityPoint): Promise<void> {
    const values = await this.askFields('区域规划批注', [
      { name: 'text', label: '标题', value: '规划范围' },
      { name: 'intent', label: '设计意图', type: 'textarea', placeholder: '这个区域要解决什么问题？' },
    ]);
    this.box = undefined;
    if (!values || !this.editor) { this.updateRender(); return; }
    const annotation = this.editor.createAnnotation('region', [
      { x: from.x, y: Math.min(from.y ?? 0, to.y ?? 0), z: from.z }, { x: to.x, y: Math.min(from.y ?? 0, to.y ?? 0), z: from.z },
      { x: to.x, y: Math.min(from.y ?? 0, to.y ?? 0), z: to.z }, { x: from.x, y: Math.min(from.y ?? 0, to.y ?? 0), z: to.z },
    ], values.text || '规划范围', values.intent || '');
    this.editor.addAnnotation(annotation);
    this.selection = { kind: 'annotation', id: annotation.id };
    this.refreshInspector();
  }

  private async createTextAnnotation(point: CityPoint): Promise<void> {
    const values = await this.askFields('文字规划批注', [
      { name: 'text', label: '内容', value: '' },
      { name: 'intent', label: '设计意图', type: 'textarea' },
    ]);
    if (!values || !this.editor) return;
    const annotation = this.editor.createAnnotation('point', [{ x: point.x, y: point.y ?? 0, z: point.z }], values.text || '规划批注', values.intent || '');
    this.editor.addAnnotation(annotation);
    this.selection = { kind: 'annotation', id: annotation.id };
    this.refreshInspector();
  }

  // --------------------------------------------------------------- actions

  private onClick(event: MouseEvent): void {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    const id = target.dataset.id;
    const roadId = target.dataset.roadId;
    switch (action) {
      case 'naming-cancel': this.cancelNaming(); break;
      case 'naming-anchor-delete': this.deleteNamingAnchor(Number(target.dataset.index)); break;
      case 'undo': this.undo(); break;
      case 'redo': this.redo(); break;
      case 'save': void this.persist(); break;
      case 'export': void this.exportPackage(); break;
      case 'engineering-protocol': {
        const selected = this.multiSelection.length ? this.multiSelection : this.selection ? [this.selection] : [];
        const annotation = this.scenario?.annotations.find(a => selected.some(s => s.id === a.id) && a.kind === 'region');
        void this.engineeringReview?.open({ boundary: annotation ? exactPoints(annotation.points) : undefined, targetIds: annotation ? undefined : selected.length ? selected.map(s => s.id) : undefined }); break;
      }
      case 'fit': this.fitAll(); break;
      case 'zoom-in': this.renderer.zoomAt(this.viewport.clientWidth / 2, this.viewport.clientHeight / 2, 1.35); this.updateReadout(); break;
      case 'zoom-out': this.renderer.zoomAt(this.viewport.clientWidth / 2, this.viewport.clientHeight / 2, 0.74); this.updateReadout(); break;
      case 'core': this.renderer.focus({ x: 0, z: 0 }, 0.55); this.updateReadout(); break;
      case 'road-chain': if (roadId) this.highlightChain(roadId); break;
      case 'select-road': if (roadId) this.select({ kind: 'road', id: roadId }); break;
      case 'start-naming': if (roadId) { this.select({ kind: 'road', id: roadId }); this.setTool('name'); this.beginNaming(roadId); } break;
      case 'select-junction': if (id) this.select({ kind: 'junction', id }); break;
      case 'node-mode': this.setNodeMode(target.dataset.mode as NodeMode); break;
      case 'node-add-hint': this.toast('在节点工具下点击道路线段即可插入节点。'); break;
      case 'node-delete': this.deleteNode(); break;
      case 'corridor-apply-spec': if (roadId) this.applyCorridorSpec(roadId); break;
      case 'select-corridor-seam': {
        const seam = this.corridors?.seams.find(item => item.id === target.dataset.seam);
        if (seam) { this.selectedSeam = seam; this.selection = { kind: 'road', id: seam.fromRoadId }; this.refreshInspector(); this.updateRender(); }
        break;
      }
      case 'corridor-align': if (target.dataset.seam) this.previewCorridorRepair(target.dataset.seam, true); break;
      case 'corridor-link': if (target.dataset.seam) this.previewCorridorRepair(target.dataset.seam, false); break;
      case 'corridor-confirm': if (target.dataset.seam) this.repairCorridorSeam(target.dataset.seam, this.pendingCorridorRepair?.moveEndpoint ?? true); break;
      case 'corridor-preview-cancel': this.pendingCorridorRepair = undefined; this.refreshInspector(); this.updateRender(); break;
      case 'corridor-break': if (target.dataset.seam) this.breakCorridorSeam(target.dataset.seam); break;
      case 'simplify-road': if (roadId) this.simplifyRoad(roadId); break;
      case 'multi-delete': this.deleteSelection(); break;
      case 'junction-delete': if (id) { this.editor?.deleteJunction(id); this.selection = undefined; this.multiSelection = []; this.refreshInspector(); this.toast('已规划删除路口；Ctrl+Z 可撤销。'); } break;
      case 'connect-endpoint': {
        const sourceEnd = (target.dataset.sourceEnd as 'start' | 'end') ?? 'end';
        const targetEnd = (target.dataset.targetEnd as 'start' | 'end') ?? 'end';
        const targetRoad = target.dataset.targetRoad;
        if (targetRoad) this.connectNearbyEndpoint(targetRoad, targetEnd, sourceEnd);
        break;
      }
      case 'multi-clear': this.selection = undefined; this.multiSelection = []; this.refreshInspector(); this.updateRender(); break;
      case 'focus-multi': this.focusMulti(); break;
      case 'crossing-mode': if (id && target.dataset.mode) this.setCrossingMode(id, target.dataset.mode as CrossingIntent['mode']); break;
      case 'crossing-delete': if (id) { this.editor?.removeCrossing(id); this.selection = undefined; this.refreshInspector(); } break;
      case 'road-delete': if (roadId) { this.editor?.deleteRoad(roadId); this.selection = undefined; this.refreshInspector(); } break;
      case 'road-restore': if (roadId) { this.editor?.restoreRoad(roadId); this.refreshInspector(); } break;
      case 'signal-delete': if (id) { this.editor?.deleteSignal(id); this.refreshInspector(); } break;
      case 'signal-restore': if (id) { this.editor?.restoreSignal(id); this.refreshInspector(); } break;
      case 'signal-relocate': if (id) { this.relocate = { kind: 'signal', id }; this.toast('点击地图放置信号灯。'); } break;
      case 'sign-delete': if (id) { this.editor?.deleteSign(id); this.refreshInspector(); } break;
      case 'sign-restore': if (id) { this.editor?.restoreSign(id); this.refreshInspector(); } break;
      case 'sign-relocate': if (id) { this.relocate = { kind: 'sign', id }; this.toast('点击地图放置交通标志。'); } break;
      case 'streetlight-delete': if (id) { this.editor?.deleteStreetlight(id); this.selection = undefined; this.refreshInspector(); } break;
      case 'bulk-streetlights': if (roadId) void this.bulkStreetlights(roadId); break;
      case 'marking-delete': if (id) { this.editor?.deleteMarking(id); this.selection = undefined; this.refreshInspector(); } break;
      case 'annotation-delete': if (id) { this.editor?.deleteAnnotation(id); this.selection = undefined; this.refreshInspector(); } break;
      case 'delete-link': if (id) { this.editor?.deleteLink(id); this.refreshInspector(); } break;
      case 'rebind-base': void this.rebindBase(); break;
      case 'scenario-new': void this.createScenario(); break;
      case 'scenario-copy': void this.copyScenario(); break;
      case 'scenario-rename': void this.renameScenario(); break;
      case 'scenario-delete': void this.deleteScenario(); break;
      case 'scenario-json': this.downloadScenario(); break;
      case 'close-float': this.closeFloats(); break;
      case 'tool-region': this.setTool('region'); this.closeFloats(); break;
      case 'tool-text': this.setTool('text'); this.closeFloats(); break;
      default: break;
    }
  }

  private closeFloats(): void {
    this.layersOpen = false; this.searchOpen = false; this.scenarioMenuOpen = false;
    this.q<HTMLElement>('#cms-float-layers').hidden = true;
    this.q<HTMLElement>('#cms-float-search').hidden = true;
    this.q<HTMLElement>('#cms-float-scenario').hidden = true;
    this.q<HTMLElement>('#cms-layer-toggle').classList.remove('active');
    this.q<HTMLElement>('#cms-search-toggle').classList.remove('active');
  }

  private onChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.id === 'cms-import' && input.files?.[0]) { void this.importScenario(input); return; }
    const layer = input.dataset.layer as LayerId | undefined;
    if (layer) {
      this.layers = { ...this.layers, [layer]: input.checked };
      this.savePreferences(); this.updateRender(); return;
    }
    if (input.id === 'cms-show-ids') {
      this.showRoadIds = input.checked; this.savePreferences(); this.updateRender();
    }
  }

  private onSubmit(event: SubmitEvent): void {
    const form = event.target as HTMLFormElement;
    event.preventDefault();
    const data = new FormData(form);
    const text = (name: string): string => String(data.get(name) ?? '').trim();
    const number = (name: string): number | undefined => {
      const raw = String(data.get(name) ?? '').trim();
      if (!raw) return undefined;
      const value = Number(raw);
      return Number.isFinite(value) ? value : undefined;
    };
    const kind = form.dataset.form;
    if (kind === 'naming-apply') {
      if (!this.naming) return;
      this.naming.name = text('name');
      this.applyNaming();
      return;
    }
    if (kind === 'multi-road') {
      const roads = this.multiSelection.filter(item => item.kind === 'road').map(item => this.projection?.roadById.get(item.id)).filter((road): road is RoadView => !!road);
      if (!roads.length) { this.toast('没有选中的道路。', true); return; }
      const speedLimit = number('speedLimit');
      const laneWidth = number('laneWidth');
      const requestedLanes = number('laneCount');
      const patches: Record<string, Partial<RoadEdit>> = {};
      for (const road of roads) {
        const patch: Partial<RoadEdit> = {};
        if (speedLimit !== undefined) patch.speedLimit = speedLimit;
        if (laneWidth !== undefined) patch.laneWidth = laneWidth;
        if (requestedLanes !== undefined) {
          const config = normalizeLaneConfig(road.road.type, requestedLanes, road.road.roadClass, road.road.travelDirection, road.road.laneCount);
          patch.laneCount = config.laneCount; patch.type = config.type; patch.travelDirection = config.travelDirection;
        }
        patches[road.id] = patch;
      }
      this.editor?.applyRoadProperties(patches);
      this.refreshInspector();
      this.toast(`已批量更新 ${roads.length} 条道路。`);
      return;
    }
    if (kind === 'road-name') {
      const roadId = form.dataset.roadId!;
      const road = this.projection?.roadById.get(roadId);
      if (!road) return;
      const name = text('displayName');
      if (!name) { this.toast('路名不能为空。', true); return; }
      const group = (this.scenario?.edits.nameGroups ?? []).find(item => item.roadIds.includes(roadId));
      const groupIds = group?.roadIds.filter(id => this.projection?.roadById.has(id)) ?? [];
      const chainIds = this.chain?.roadIds.filter(id => this.projection?.roadById.has(id)) ?? [];
      const roadIds = groupIds.length ? groupIds : chainIds.length ? chainIds : [roadId];
      this.editor?.setRoadNameGroup(roadIds, name);
      this.refreshInspector();
      this.toast(`“${name}”已应用到整条路（${roadIds.length} 段）。`);
      return;
    }
    if (kind === 'road-spec') {
      const roadId = form.dataset.roadId!;
      const road = this.projection?.roadById.get(roadId);
      if (!road) return;
      const requestedLanes = number('laneCount');
      const requestedType = (text('type') || road.road.type) as RoadEdit['type'];
      const config = normalizeLaneConfig(requestedType, requestedLanes ?? road.road.laneCount, road.road.roadClass, road.road.travelDirection, road.road.laneCount);
      const patch: Partial<RoadEdit> = {
        speedLimit: number('speedLimit'), laneCount: config.laneCount, laneWidth: number('laneWidth'),
        type: config.type, roadClass: (text('roadClass') || undefined) as RoadEdit['roadClass'],
        travelDirection: config.travelDirection,
      };
      if (this.scenario?.edits.addedRoads.some(item => item.id === roadId)) this.editor?.updatePlannedRoad(roadId, patch as Partial<PlannedRoad>);
      else this.editor?.setRoadEdit(roadId, patch, `修改道路 ${roadId} 规格`);
      this.refreshInspector();
      this.toast(config.adjusted ? `已按道路类型校正车道数为 ${config.laneCount}。` : '路段规格已应用，路名保持不变。');
      return;
    }
    if (kind === 'node-edit') {
      const roadId = form.dataset.roadId!;
      const index = Number(form.dataset.index);
      const road = this.projection?.roadById.get(roadId);
      if (!road) return;
      const controls = road.controls.map(item => ({ ...item }));
      controls[index] = { x: number('x') ?? controls[index]!.x, y: number('y') ?? controls[index]!.y ?? 0, z: number('z') ?? controls[index]!.z };
      this.editor?.updateRoadGeometry(roadId, controls, road.nodeModes, road.curveStrength, road.snaps, `修改道路 ${roadId} 节点 ${index}`);
      this.selectedNode = { roadId, index };
      this.refreshInspector();
      return;
    }
    if (kind === 'road-elevation') {
      const roadId = form.dataset.roadId!;
      const road = this.projection?.roadById.get(roadId);
      if (!road) return;
      this.editor?.applyRoadElevation(roadId, road.controls, road.nodeModes, road.curveStrength, number('startY') ?? 0, number('endY') ?? 0);
      this.refreshInspector();
      this.toast('已按累计距离平滑高程。');
      return;
    }
    if (kind === 'signal-quick') {
      const id = form.dataset.id!;
      const source = form.dataset.source;
      const patch = {
        position: { x: number('x') ?? 0, y: number('y') ?? 0, z: number('z') ?? 0 },
        heading: (number('heading') ?? 0) * Math.PI / 180,
        headHeight: number('headHeight'), laneCount: number('laneCount'),
      };
      if (source === 'added') {
        this.editor?.updatePlannedSignal(id, {
          ...patch, junctionId: text('junctionId') || undefined, port: (text('port') || undefined) as IntersectionPort | undefined,
          movements: data.getAll('movements').map(String) as SignalEdit['movements'],
        });
      } else this.editor?.setSignalEdit(id, patch as Partial<SignalEdit>);
      this.refreshInspector();
      return;
    }
    if (kind === 'sign-quick') {
      const id = form.dataset.id!;
      const source = form.dataset.source;
      const patch = {
        position: { x: number('x') ?? 0, y: this.projection?.signById.get(id)?.position.y ?? 0, z: number('z') ?? 0 },
        heading: (number('heading') ?? 0) * Math.PI / 180,
        type: (text('type') || undefined) as SignEdit['type'], template: (text('template') || undefined) as SignEdit['template'],
        text: text('text') || undefined, speedLimitKmh: number('speedLimitKmh'),
      };
      if (source === 'added') this.editor?.updatePlannedSign(id, patch as Partial<PlannedSign>);
      else this.editor?.setSignEdit(id, patch as Partial<SignEdit>);
      this.refreshInspector();
      return;
    }
    if (kind === 'streetlight-quick') {
      const id = form.dataset.id!;
      this.editor?.updateStreetlight(id, {
        position: { x: number('x') ?? 0, y: number('y') ?? 0, z: number('z') ?? 0 },
        heading: (number('heading') ?? 0) * Math.PI / 180,
        height: number('height'), roadId: text('roadId') || undefined,
      }, '修改规划路灯');
      this.refreshInspector();
      return;
    }
    if (kind === 'marking-quick') {
      const id = form.dataset.id!;
      this.editor?.updateMarking(id, {
        kind: (text('kind') || 'lane-line') as MarkingKind,
        position: { x: number('x') ?? 0, y: number('y') ?? 0, z: number('z') ?? 0 },
        heading: (number('heading') ?? 0) * Math.PI / 180,
        length: number('length') ?? 4, width: number('width') ?? 0.2, roadId: text('roadId') || undefined,
      }, '修改规划标线');
      this.refreshInspector();
      return;
    }
    if (kind === 'annotation-edit') {
      const id = form.dataset.id!;
      this.editor?.updateAnnotation(id, { text: text('text'), intent: text('intent') });
      this.refreshInspector();
      return;
    }
    if (kind === 'scenario-meta') {
      this.editor?.setScenarioMeta({ name: text('name') || this.scenario?.name, description: text('description') });
      this.refreshInspector();
      return;
    }
  }

  private setNodeMode(mode: NodeMode): void {
    if (!this.selectedNode || !this.editor || !this.projection) return;
    const road = this.projection.roadById.get(this.selectedNode.roadId);
    if (!road) return;
    const modes = [...road.nodeModes];
    modes[this.selectedNode.index] = mode;
    const strength = [...road.curveStrength];
    if (mode === 'smooth' && strength[this.selectedNode.index] === 0) strength[this.selectedNode.index] = 0.65;
    this.editor.updateRoadGeometry(road.id, road.controls, modes, strength, road.snaps, `节点 ${this.selectedNode.index} 转为${mode === 'smooth' ? '曲线点' : '折点'}`);
    this.refreshInspector();
  }

  private deleteNode(): void {
    if (!this.selectedNode || !this.editor || !this.projection) return;
    const road = this.projection.roadById.get(this.selectedNode.roadId);
    if (!road) return;
    if (!this.editor.deleteRoadNode(road.id, road.controls, road.nodeModes, road.curveStrength, this.selectedNode.index, road.snaps)) {
      this.toast('道路至少需要保留两个节点。', true);
      return;
    }
    this.selectedNode = undefined;
    this.refreshInspector();
  }

  private deleteSelection(): void {
    if (!this.editor) return;
    if (this.selectedNode) { this.deleteNode(); return; }
    if (this.multiSelection.length > 1) {
      const deletable = this.multiSelection;
      if (!deletable.length) return;
      const count = deletable.length;
      const deletedIds = new Set(deletable.filter(item => item.kind === 'road').map(item => item.id));
      const affectedNames = (this.scenario?.edits.nameGroups ?? []).filter(group => group.roadIds.some(id => deletedIds.has(id))).length;
      this.editor.deleteMany(deletable);
      this.multiSelection = [];
      this.selection = undefined;
      this.selectedNode = undefined;
      this.refreshInspector();
      this.toast(`已删除选中的 ${count} 个规划对象${affectedNames ? `；${affectedNames} 条命名路径已同步缩短` : ''}；Ctrl+Z 可撤销。`);
      return;
    }
    const selection = this.selection;
    if (!selection) { this.toast('请先选中要删除的道路或规划对象。'); return; }
    if (selection.kind === 'road') {
      const road = this.projection?.roadById.get(selection.id);
      const deleted = this.projection?.deletedRoads.some(item => item.id === selection.id);
      if (deleted) { this.toast('该道路已在规划中删除，可按 Ctrl+Z 撤销。'); return; }
      const wasAdded = road?.status === 'added';
      const affectedNames = (this.scenario?.edits.nameGroups ?? []).filter(group => group.roadIds.includes(selection.id)).length;
      this.editor.deleteRoad(selection.id);
      this.selection = undefined;
      this.multiSelection = [];
      this.selectedNode = undefined;
      this.refreshInspector();
      this.toast(`${wasAdded ? '已删除新增道路。' : '已规划删除该道路，原始地图未修改。'}${affectedNames ? ` ${affectedNames} 条命名路径已同步缩短。` : ''} Ctrl+Z 可撤销。`);
      return;
    }
    if (selection.kind === 'crossing') { this.editor.removeCrossing(selection.id); this.selection = undefined; }
    else if (selection.kind === 'marking') { this.editor.deleteMarking(selection.id); this.selection = undefined; }
    else if (selection.kind === 'streetlight') { this.editor.deleteStreetlight(selection.id); this.selection = undefined; }
    else if (selection.kind === 'signal') this.editor.deleteSignal(selection.id);
    else if (selection.kind === 'sign') this.editor.deleteSign(selection.id);
    else if (selection.kind === 'annotation') { this.editor.deleteAnnotation(selection.id); this.selection = undefined; }
    else if (selection.kind === 'junction') { this.editor.deleteJunction(selection.id); this.selection = undefined; this.multiSelection = []; this.refreshInspector(); this.toast('已规划删除路口；Ctrl+Z 可撤销。'); return; }
    this.refreshInspector();
  }

  private setCrossingMode(crossingId: string, mode: CrossingIntent['mode']): void {
    this.editor?.updateCrossing(crossingId, {
      mode,
      intent: mode === 'at-grade' ? '需要建立平面路口节点（可能需拆分既有道路）' : mode === 'grade-separated' ? '保持空间交叉，不建立道路连接' : '交叉形式交由 Agent 结合交通组织判断',
    }, '设置交叉关系');
    this.selection = { kind: 'crossing', id: crossingId };
    this.refreshInspector();
  }

  private undo(): void {
    if (!this.editor?.undo()) { this.toast('没有可撤销的操作。'); return; }
    this.selection = undefined; this.selectedNode = undefined;
    this.rebuildProjection(); this.refreshInspector();
  }

  private redo(): void {
    if (!this.editor?.redo()) { this.toast('没有可重做的操作。'); return; }
    this.selection = undefined; this.selectedNode = undefined;
    this.rebuildProjection(); this.refreshInspector();
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (this.engineeringReview?.isOpen) return;
    const target = event.target as HTMLElement | null;
    if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
    if (event.ctrlKey || event.metaKey) {
      if (event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) this.redo(); else this.undo(); return; }
      if (event.key.toLowerCase() === 'y') { event.preventDefault(); this.redo(); return; }
      if (event.key.toLowerCase() === 's') { event.preventDefault(); void this.persist(); return; }
      if (event.key.toLowerCase() === 'a') { event.preventDefault(); this.selectAllVisible(); return; }
      return;
    }
    switch (event.key.toLowerCase()) {
      case 'v': this.setTool('select'); break;
      case 'r': this.setTool('road'); break;
      case 'n': this.setTool('nodes'); break;
      case 'c': if (this.tool === 'road') { this.drawNodeMode = this.drawNodeMode === 'corner' ? 'smooth' : 'corner'; this.updateStatus(); this.refreshInspector(); this.toast(this.drawNodeMode === 'smooth' ? '接下来的单击节点默认为平滑曲线点。' : '接下来的单击节点默认为折点。'); } break;
      case 't': this.setTool('name'); break;
      case 'f': this.setTool('facility'); break;
      case 'm': this.setTool('marking'); break;
      case 'escape':
        if (this.draft.points.length) { this.draft = emptyDraft(); this.drawNodeMode = 'corner'; this.snap = undefined; this.updateRender(); this.refreshInspector(); }
        else if (this.relocate) { this.relocate = undefined; this.refreshInspector(); }
        else if (this.liveFacility || this.liveRoad) { this.liveFacility = undefined; this.liveRoad = undefined; this.updateRender(); }
        else this.select(undefined, false);
        break;
      case 'enter': if (this.tool === 'road' && this.draft.points.length) { event.preventDefault(); this.finishDraft(); } break;
      case 'delete': case 'backspace':
        event.preventDefault();
        this.deleteSelection();
        break;
      case ' ': this.spaceDown = true; break;
      default: break;
    }
  }

  // ------------------------------------------------------------- map / scenario

  private async switchMap(key: string): Promise<void> {
    if (key === this.mapKey) return;
    try { await this.loadMap(key); this.fitAll(); this.toast(`已切换到 ${this.base?.meta.name ?? key}`); }
    catch (error) { this.toast(`地图切换失败：${error instanceof Error ? error.message : String(error)}`, true); this.populateSelectors(); }
  }

  private async activateFromSelector(scenario: Scenario): Promise<void> {
    if (this.base && scenario.base.key !== this.base.meta.key) {
      const key = scenario.base.key === 'regional-main' ? 'runtime-main' : scenario.base.key;
      if (key === 'runtime-main' || this.mapCatalog.some(entry => entry.key === key)) { await this.loadMap(key, scenario.id); return; }
    }
    this.activateScenario(scenario);
  }

  private populateSelectors(): void {
    const mapSelect = this.q<HTMLSelectElement>('#cms-map');
    mapSelect.innerHTML = [`<option value="runtime-main" ${this.mapKey === 'runtime-main' ? 'selected' : ''}>清江市 City Main</option>`,
      ...this.mapCatalog.map(entry => `<option value="${escapeHtml(entry.key)}" ${this.mapKey === entry.key ? 'selected' : ''}>${escapeHtml(entry.name)}</option>`)].join('');
    const scenarioSelect = this.q<HTMLSelectElement>('#cms-scenario');
    const relevant = this.scenarios.filter(scenario => scenario.base.key === this.base?.meta.key);
    scenarioSelect.innerHTML = relevant.length
      ? relevant.map(scenario => `<option value="${escapeHtml(scenario.id)}" ${scenario.id === this.scenario?.id ? 'selected' : ''}>${escapeHtml(scenario.name)}${this.dirty && scenario.id === this.scenario?.id ? ' *' : ''}</option>`).join('')
      : '<option>无方案</option>';
    this.q<HTMLSelectElement>('#cms-view').value = this.viewMode;
  }

  private async createScenario(): Promise<void> {
    if (!this.base) return;
    const result = await this.askFields('新建方案', [{ name: 'name', label: '方案名称', value: `清江市道路微调 ${this.scenarios.length + 1}` }]);
    if (!result?.name) return;
    const scenario = createScenario(this.base, result.name, '');
    await this.manager.save(scenario);
    this.scenarios.unshift(scenario);
    this.activateScenario(scenario);
    this.toast('方案已新建。');
  }

  private async copyScenario(): Promise<void> {
    if (!this.scenario) return;
    const result = await this.askFields('复制方案', [{ name: 'name', label: '新方案名称', value: `${this.scenario.name} 副本` }]);
    if (!result?.name) return;
    const copy = PlanningEditor.cloneScenario(this.scenario, result.name, `scenario:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`);
    await this.manager.save(copy);
    this.scenarios.unshift(copy);
    this.activateScenario(copy);
    this.toast('方案已复制。');
  }

  private async renameScenario(): Promise<void> {
    if (!this.scenario) return;
    const result = await this.askFields('重命名方案', [{ name: 'name', label: '方案名称', value: this.scenario.name }]);
    if (!result?.name) return;
    this.editor?.setScenarioMeta({ name: result.name });
    await this.persist(true);
    this.populateSelectors(); this.refreshInspector();
  }

  private async deleteScenario(): Promise<void> {
    if (!this.scenario) return;
    if (!await this.confirmDialog('删除方案', `删除“${this.scenario.name}”？只删除浏览器规划数据，原始地图不受影响。`)) return;
    await this.manager.remove(this.scenario.id);
    this.scenarios = this.scenarios.filter(item => item.id !== this.scenario!.id);
    const next = this.scenarios.find(item => item.base.key === this.base?.meta.key);
    if (next) this.activateScenario(next);
    else if (this.base) {
      const scenario = createScenario(this.base, `${this.base.meta.name} 微调方案`, '');
      await this.manager.save(scenario); this.scenarios.unshift(scenario); this.activateScenario(scenario);
    }
    this.toast('方案已删除。');
  }

  private downloadScenario(): void {
    if (!this.scenario) return;
    const blob = new Blob([this.manager.exportScenario(this.scenario)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `${this.scenario.name.replace(/[^\p{Script=Han}\p{Letter}\p{Number}_-]+/gu, '-')}.scenario.json`;
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    this.toast('方案 JSON 已下载。');
  }

  private async importScenario(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const scenario = await this.manager.importScenario(await file.text());
      this.scenarios = await this.manager.list();
      await this.activateFromSelector(scenario);
      this.toast(`已导入“${scenario.name}”。`);
    } catch (error) { this.toast(`导入失败：${error instanceof Error ? error.message : String(error)}`, true); }
  }

  private async rebindBase(): Promise<void> {
    if (!this.base || !this.scenario) return;
    if (!await this.confirmDialog('重新绑定底图', '保留规划编辑，将方案底图版本更新为当前载入版本？')) return;
    this.editor?.rebindBase({ ...this.base.meta, loadedAt: new Date().toISOString() });
    this.refreshInspector();
  }

  // ---------------------------------------------------------------- export

  private async exportPackage(): Promise<void> {
    if (!this.base || !this.projection || !this.scenario) return;
    this.validation = validateProjection(this.base, this.projection);
    if (this.validation.errorCount) {
      this.selection = undefined; this.refreshInspector();
      this.showPanel('inspector');
      this.toast(`完整性检查有 ${this.validation.errorCount} 个错误，已阻止导出。展开“方案与完整性”查看。`, true);
      return;
    }
    try {
      this.setLoading('正在生成规划包…');
      await new Promise(resolve => setTimeout(resolve, 30));
      const changes = computeChanges(this.base, this.projection);
      const pkg = buildExportPackage(this.base, this.projection, changes, { validation: this.validation });
      await addIntegrityHashes(pkg);
      const binding = await bindStudioTask(this.base, this.projection);
      const unified = await buildTaskPackage(binding, { ...pkg.files, 'studio-instructions.legacy.md': pkg.files['instructions.md']!, 'studio-preview.legacy.svg': pkg.files['preview.svg']! });
      pkg.files = unified.files; pkg.manifest = JSON.parse(unified.files['manifest.json']!);
      const target = await detectExportRoot();
      const result = await writePackage(pkg, target.available);
      const next = structuredClone(this.scenario); next.engineering ??= emptyWorkspace(); next.engineering.bindings.push(binding); this.editor?.applyEngineeringScenario(next, '导出统一工程任务');
      this.lastExport = { directory: result.directory, message: result.message };
      this.hideLoading();
      this.selection = undefined; this.refreshInspector();
      this.toast(`导出完成：${result.message}`, result.mode === 'download');
    } catch (error) {
      console.error(error); this.hideLoading();
      this.toast(`导出失败：${error instanceof Error ? error.message : String(error)}`, true);
    }
  }

  private fitAll(): void {
    if (this.base) this.renderer.fit(this.base.bounds, 70);
    this.updateReadout();
  }

  private highlightChain(roadId: string): void {
    if (!this.base || !this.projection) return;
    const chain = roadChain(this.base, this.projection, roadId);
    if (!chain) return;
    this.isolatedRoadIds = new Set(chain.roadIds);
    this.renderer.fit({ minX: Math.min(...chain.segments.map(road => road.bounds.minX)), maxX: Math.max(...chain.segments.map(road => road.bounds.maxX)), minZ: Math.min(...chain.segments.map(road => road.bounds.minZ)), maxZ: Math.max(...chain.segments.map(road => road.bounds.maxZ)) }, 80);
    this.updateRender(); this.refreshInspector();
    this.toast(`已高亮整条道路（${chain.roadIds.length} 段）。`);
  }

  // --------------------------------------------------------------- layers / UI

  private populateLayers(): void {
    this.q<HTMLElement>('#cms-layers').innerHTML = LAYER_ROWS.map(row => `<label class="cms-layer"><input type="checkbox" data-layer="${row.id}" ${this.layers[row.id] ? 'checked' : ''}><span class="cms-swatch" style="background:${row.color ?? '#33414d'}"></span><span>${row.label}</span><em data-count="${row.id}">0</em></label>`).join('');
    this.q<HTMLInputElement>('#cms-show-ids').checked = this.showRoadIds;
  }

  private updateLayerCounts(): void {
    if (!this.projection) return;
    const count = (id: LayerId): number => {
      if (id === 'junctions') return this.projection!.junctions.length;
      if (id === 'names') return this.projection!.roads.filter(road => road.named).length;
      if (id === 'signals') return this.projection!.stats.signals;
      if (id === 'signs') return this.projection!.stats.signs;
      if (id === 'markings') return this.projection!.stats.markings;
      if (id === 'streetlights') return this.projection!.streetlights.length + this.projection!.baseStreetlights.length;
      if (id === 'landmarks') return this.base?.map.environment.landmarks?.length ?? 0;
      return this.projection!.roads.filter(road => road.fn === id).length;
    };
    for (const element of this.root.querySelectorAll<HTMLElement>('[data-count]')) element.textContent = String(count(element.dataset.count as LayerId));
  }

  private togglePanel(panel: 'layers' | 'search' | 'scenario'): void {
    if (panel === 'layers') { this.layersOpen = !this.layersOpen; this.searchOpen = false; this.scenarioMenuOpen = false; }
    if (panel === 'search') { this.searchOpen = !this.searchOpen; this.layersOpen = false; this.scenarioMenuOpen = false; }
    if (panel === 'scenario') { this.scenarioMenuOpen = !this.scenarioMenuOpen; this.layersOpen = false; this.searchOpen = false; }
    this.q<HTMLElement>('#cms-float-layers').hidden = !this.layersOpen;
    this.q<HTMLElement>('#cms-float-search').hidden = !this.searchOpen;
    this.q<HTMLElement>('#cms-float-scenario').hidden = !this.scenarioMenuOpen;
    this.q<HTMLElement>('#cms-layer-toggle').classList.toggle('active', this.layersOpen);
    this.q<HTMLElement>('#cms-search-toggle').classList.toggle('active', this.searchOpen);
    if (this.searchOpen) setTimeout(() => this.q<HTMLInputElement>('#cms-search').focus(), 30);
  }

  private toggleInspector(): void {
    const app = this.root.querySelector('.cms-app');
    if (!app) return;
    const collapsed = app.classList.toggle('inspector-collapsed');
    this.inspectorPinned = !collapsed;
    this.q<HTMLElement>('#cms-panel-toggle').textContent = collapsed ? '‹' : '›';
  }

  private showPanel(panel: 'inspector'): void {
    if (panel === 'inspector') this.root.querySelector('.cms-app')?.classList.remove('inspector-collapsed');
  }

  private queueSearch(): void {
    if (this.searchTimer !== undefined) window.clearTimeout(this.searchTimer);
    this.searchTimer = window.setTimeout(() => this.runSearch(), 100);
  }

  private runSearch(): void {
    const query = this.q<HTMLInputElement>('#cms-search').value.trim().toLowerCase();
    const results = this.q<HTMLElement>('#cms-search-results');
    if (!query || !this.projection) { results.innerHTML = ''; return; }
    const matches: { kind: string; title: string; sub: string; selection: Selection }[] = [];
    for (const road of this.projection.roads) {
      if (matches.length > 40) break;
      if (!`${road.name} ${road.id} ${road.routeNumber ?? ''} ${ROAD_FUNCTION_LABEL[road.fn]}`.toLowerCase().includes(query)) continue;
      matches.push({ kind: '道', title: road.name || '(未命名)', sub: `${road.id} · ${ROAD_FUNCTION_LABEL[road.fn]} · ${road.road.speedLimit} km/h`, selection: { kind: 'road', id: road.id } });
    }
    for (const junction of this.projection.junctions) {
      if (matches.length > 55) break;
      if (!`${junction.junction.id} ${junction.junction.type}`.toLowerCase().includes(query)) continue;
      matches.push({ kind: '口', title: junction.junction.id, sub: `${junction.connections.length} 进口`, selection: { kind: 'junction', id: junction.junction.id } });
    }
    for (const signal of this.projection.signals) {
      if (signal.status === 'deleted') continue;
      if (!`${signal.id} ${signal.junctionId} ${signal.roadName} 信号灯`.toLowerCase().includes(query)) continue;
      matches.push({ kind: '灯', title: signal.roadName, sub: signal.id, selection: { kind: 'signal', id: signal.id } });
    }
    for (const light of this.projection.streetlights) {
      if (!`${light.id} ${light.roadId ?? ''} 路灯`.toLowerCase().includes(query)) continue;
      matches.push({ kind: '灯', title: '规划路灯', sub: light.id, selection: { kind: 'streetlight', id: light.id } });
    }
    for (const marking of this.projection.markings) {
      if (!`${marking.id} ${marking.kind} ${marking.roadId ?? ''}`.toLowerCase().includes(query)) continue;
      matches.push({ kind: '线', title: MARKING_LABEL[marking.kind], sub: marking.id, selection: { kind: 'marking', id: marking.id } });
    }
    results.innerHTML = matches.length ? matches.map(match => `<div class="cms-result" data-pick-kind="${match.selection.kind}" data-id="${escapeHtml(match.selection.id)}"><span>${match.kind}</span><div><strong>${escapeHtml(match.title)}</strong><small>${escapeHtml(match.sub)}</small></div></div>`).join('') : '<p class="cm-hint">没有匹配项。</p>';
    for (const element of results.querySelectorAll<HTMLElement>('[data-pick-kind]')) {
      element.addEventListener('click', () => {
        const selection: Selection = { kind: element.dataset.pickKind as Selection['kind'], id: element.dataset.id! };
        this.select(selection, false);
        this.focusSelection(selection);
        this.togglePanel('search');
      }, { once: true });
    }
  }

  private updateReadout(): void {
    if (!this.base) return;
    const badge = this.root.querySelector<HTMLElement>('#cms-view-badge');
    if (badge) badge.innerHTML = `<strong>${escapeHtml(this.base.meta.name)}</strong><small>${VIEW_MODE_LABEL[this.viewMode]} · ${this.renderer.scaleValue.toFixed(3)} px/m</small>`;
    const scale = this.root.querySelector<HTMLElement>('#cms-status-scale');
    if (scale) {
      const mpp = 1 / this.renderer.scaleValue;
      scale.textContent = `${mpp < 10 ? mpp.toFixed(2) : mpp.toFixed(0)} m/px · 1:${Math.round(mpp / 0.000264583).toLocaleString()}`;
    }
    const bar = this.root.querySelector<HTMLElement>('#cms-scalebar');
    if (bar) {
      const raw = 100 / this.renderer.scaleValue;
      const magnitude = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-6))));
      const norm = raw / magnitude;
      const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * magnitude;
      bar.innerHTML = `<span style="width:${(step * this.renderer.scaleValue).toFixed(0)}px"></span>${step >= 1000 ? `${(step / 1000).toFixed(1)} km` : `${step} m`}`;
    }
  }

  private updateStatus(): void {
    this.q<HTMLElement>('#cms-status-tool').textContent = this.tool === 'facility' ? `设施 · ${FACILITY_LABEL[this.facilityKind]}` : this.tool === 'marking' ? `标线 · ${MARKING_LABEL[this.markingKind]}` : this.tool === 'region' ? '区域批注' : this.tool === 'text' ? '文字批注' : TOOLS.find(tool => tool.id === this.tool)?.label ?? '';
    this.q<HTMLElement>('#cms-status-hint').textContent = this.statusHint;
    this.updateReadout();
  }

  private updateSaveState(): void {
    const element = this.q<HTMLElement>('#cms-status-save');
    element.innerHTML = this.dirty ? '<span class="cm-dirty">未保存…</span>' : this.lastSavedAt ? `<span class="cm-saved">已保存 ${new Date(this.lastSavedAt).toLocaleTimeString()}</span>` : '<span class="cm-faint">未保存</span>';
  }

  // --------------------------------------------------------------- helpers

  private loadPreferences(): void {
    try {
      const stored = localStorage.getItem(LAYER_STORAGE_KEY);
      if (stored) this.layers = { ...DEFAULT_LAYERS, ...JSON.parse(stored) as Partial<LayerState> };
      this.showRoadIds = localStorage.getItem(`${LAYER_STORAGE_KEY}.ids`) === '1';
    } catch { /* optional */ }
  }

  private savePreferences(): void {
    try {
      localStorage.setItem(LAYER_STORAGE_KEY, JSON.stringify(this.layers));
      localStorage.setItem(`${LAYER_STORAGE_KEY}.ids`, this.showRoadIds ? '1' : '0');
    } catch { /* optional */ }
  }

  private setLoading(text?: string, error?: string): void {
    const overlay = this.q<HTMLElement>('#cms-loading');
    if (!text && !error) { overlay.hidden = true; return; }
    overlay.hidden = false;
    const title = overlay.querySelector<HTMLElement>('#cms-loading-text');
    if (title) title.textContent = text ?? '';
    const detail = overlay.querySelector<HTMLElement>('#cms-loading-detail');
    if (detail) detail.textContent = error ?? '';
  }

  private hideLoading(): void { this.q<HTMLElement>('#cms-loading').hidden = true; }

  private showFatal(error: unknown): void {
    this.setLoading('CityMap Studio 无法启动', error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error));
  }

  private toast(message: string, error = false): void {
    const element = this.q<HTMLElement>('#cms-toast');
    element.textContent = message;
    element.classList.toggle('error', error);
    element.classList.add('show');
    if (this.toastTimer !== undefined) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => element.classList.remove('show'), error ? 6000 : 3400);
  }

  private askFields(title: string, fields: ModalField[]): Promise<Record<string, string> | undefined> {
    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.className = 'cm-modal';
      overlay.innerHTML = `<div class="cm-modal-card"><h2>${escapeHtml(title)}</h2><form>${fields.map(field => `<label>${escapeHtml(field.label)}</label>${field.type === 'textarea' ? `<textarea name="${field.name}" rows="${field.rows ?? 3}">${escapeHtml(field.value ?? '')}</textarea>` : `<input name="${field.name}" type="${field.type ?? 'text'}" value="${escapeHtml(field.value ?? '')}">`}`).join('')}<div class="cm-modal-actions"><button type="button" data-cancel>取消</button><button type="submit" class="primary">确定</button></div></form></div>`;
      const close = (result?: Record<string, string>) => { overlay.remove(); resolve(result); };
      overlay.querySelector('[data-cancel]')?.addEventListener('click', () => close());
      overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
      overlay.querySelector('form')?.addEventListener('submit', event => {
        event.preventDefault();
        close(Object.fromEntries([...new FormData(event.target as HTMLFormElement).entries()].map(([key, value]) => [key, String(value)])));
      });
      this.root.appendChild(overlay);
      (overlay.querySelector('input,textarea') as HTMLElement | null)?.focus();
    });
  }

  private confirmDialog(title: string, message: string): Promise<boolean> {
    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.className = 'cm-modal';
      overlay.innerHTML = `<div class="cm-modal-card"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(message)}</p><div class="cm-modal-actions"><button data-cancel>取消</button><button class="danger" data-ok>确定</button></div></div>`;
      const close = (value: boolean) => { overlay.remove(); resolve(value); };
      overlay.querySelector('[data-cancel]')?.addEventListener('click', () => close(false));
      overlay.querySelector('[data-ok]')?.addEventListener('click', () => close(true));
      overlay.addEventListener('click', event => { if (event.target === overlay) close(false); });
      this.root.appendChild(overlay);
    });
  }
}

// ------------------------------------------------------------------ module helpers

function portAngle(junction: { rotation: number; portAngles?: Partial<Record<IntersectionPort, number>> }, port: IntersectionPort): { x: number; z: number } {
  const angle = junction.portAngles?.[port];
  const local = angle === undefined
    ? ({ north: { x: 0, z: -1 }, east: { x: 1, z: 0 }, south: { x: 0, z: 1 }, west: { x: -1, z: 0 }, extra: { x: Math.SQRT1_2, z: -Math.SQRT1_2 }, extra2: { x: -Math.SQRT1_2, z: Math.SQRT1_2 } } as Record<IntersectionPort, { x: number; z: number }>)[port]
    : { x: Math.sin(angle), z: -Math.cos(angle) };
  const c = Math.cos(junction.rotation), s = Math.sin(junction.rotation);
  return { x: local.x * c + local.z * s, z: -local.x * s + local.z * c };
}

function pointInRect(point: CityPoint, rect: { minX: number; maxX: number; minZ: number; maxZ: number }): boolean {
  return point.x >= rect.minX && point.x <= rect.maxX && point.z >= rect.minZ && point.z <= rect.maxZ;
}

function segmentIntersectsRect(a: CityPoint, b: CityPoint, rect: { minX: number; maxX: number; minZ: number; maxZ: number }): boolean {
  if (pointInRect(a, rect) || pointInRect(b, rect)) return true;
  const corners = [
    { x: rect.minX, z: rect.minZ }, { x: rect.maxX, z: rect.minZ },
    { x: rect.maxX, z: rect.maxZ }, { x: rect.minX, z: rect.maxZ },
  ];
  for (let index = 0; index < corners.length; index++) {
    const c = corners[index]!, d = corners[(index + 1) % corners.length]!;
    const rX = b.x - a.x, rZ = b.z - a.z, sX = d.x - c.x, sZ = d.z - c.z;
    const denominator = rX * sZ - rZ * sX;
    if (Math.abs(denominator) < 1e-9) continue;
    const qpx = c.x - a.x, qpz = c.z - a.z;
    const t = (qpx * sZ - qpz * sX) / denominator, u = (qpx * rZ - qpz * rX) / denominator;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return true;
  }
  return false;
}

function polylineIntersectsRect(points: readonly CityPoint[], rect: { minX: number; maxX: number; minZ: number; maxZ: number }): boolean {
  for (let index = 1; index < points.length; index++) {
    if (segmentIntersectsRect(points[index - 1]!, points[index]!, rect)) return true;
  }
  return false;
}

function normalizeLaneConfig(type: RoadEdit['type'], requestedLanes: number, roadClass: RoadEdit['roadClass'], direction: RoadEdit['travelDirection'], previousLanes: number): { type: RoadEdit['type']; laneCount: number; travelDirection: RoadEdit['travelDirection']; adjusted: boolean } {  let laneCount = Math.max(1, Math.min(6, Math.round(requestedLanes)));
  let nextType = type;
  let nextDirection = direction;
  let adjusted = laneCount !== requestedLanes;
  if (nextType === 'ramp_1' || roadClass === 'ramp') {
    nextType = 'ramp_1';
    if (laneCount !== 1) { laneCount = 1; adjusted = true; }
    if (nextDirection === 'two-way') { nextDirection = 'forward'; adjusted = true; }
  } else if (laneCount !== previousLanes) {
    nextType = laneCount === 2 ? 'urban_2lane' : laneCount === 4 ? 'urban_4lane' : laneCount === 6 ? 'urban_6lane' : 'highway';
    adjusted = true;
  } else if (nextType === 'urban_2lane' && laneCount !== 2) { laneCount = 2; adjusted = true; }
  else if (nextType === 'urban_4lane' && laneCount !== 4) { laneCount = 4; adjusted = true; }
  else if (nextType === 'urban_6lane' && laneCount !== 6) { laneCount = 6; adjusted = true; }
  if (nextDirection === 'two-way' && laneCount % 2 === 1) {
    if (nextType === 'ramp_1') nextDirection = 'forward';
    else if (laneCount < 6) laneCount += 1;
    else laneCount = 6;
    adjusted = true;
  }
  return { type: nextType, laneCount, travelDirection: nextDirection, adjusted };
}

function layout(): string {
  return `<div class="cms-app">
    <header class="cms-header">
      <div class="cms-brand"><span class="cms-logo">CM</span><div><strong>CityMap Studio</strong><small>清江市道路微调</small></div></div>
      <div class="cms-tools" id="cms-tools"></div>
      <div class="cms-tool-menus">
        <div class="cms-menu" id="cms-facility-menu" hidden></div>
        <div class="cms-menu" id="cms-marking-menu" hidden></div>
      </div>
      <div class="cms-header-grow"></div>
      <label class="cms-select">地图<select id="cms-map"></select></label>
      <label class="cms-select">方案<select id="cms-scenario"></select></label>
      <label class="cms-select">视图<select id="cms-view"><option value="planned">规划</option><option value="base">原图</option><option value="compare">对比</option><option value="changes">仅修改</option></select></label>
      <div class="cms-actions">
        <button id="cms-panel-toggle" class="cms-panel-toggle" title="收起/展开属性栏">›</button>
        <button id="cms-search-toggle" title="搜索道路/路口/设施">搜索</button>
        <button id="cms-layer-toggle" title="图层">图层</button>
        <button id="cms-scenario-toggle" title="方案管理">方案⋯</button>
        <button data-action="undo" title="撤销 Ctrl+Z">撤销</button>
        <button data-action="redo" title="重做 Ctrl+Shift+Z">重做</button>
        <button data-action="save" class="primary">保存</button>
        <button data-action="engineering-protocol">工程协作</button><button data-action="export" class="accent">导出</button>
      </div>
    </header>
    <main class="cms-viewport" id="cms-viewport">
      <canvas id="cms-canvas"></canvas>
      <div class="cms-badge" id="cms-view-badge"></div>
      <div class="cms-zoom"><button data-action="zoom-in">＋</button><button data-action="zoom-out">－</button><button data-action="fit">全图</button><button data-action="core">市区</button></div>
      <div class="cms-scalebar" id="cms-scalebar"></div>
      <section class="cms-float" id="cms-float-search" hidden><div class="cms-float-head"><strong>搜索</strong><button data-action="close-float" data-close="search">×</button></div><input id="cms-search" placeholder="道路名称、ID、路口、信号灯…"><div id="cms-search-results" class="cms-results"></div></section>
      <section class="cms-float" id="cms-float-layers" hidden><div class="cms-float-head"><strong>图层</strong><button data-action="close-float" data-close="layers">×</button></div><div id="cms-layers" class="cms-layers"></div><label class="cms-check"><input type="checkbox" id="cms-show-ids"> 显示道路 ID</label></section>
      <section class="cms-float" id="cms-float-scenario" hidden><div class="cms-float-head"><strong>方案</strong><button data-action="close-float" data-close="scenario">×</button></div><div class="cms-menu-list"><button data-action="scenario-new">新建方案</button><button data-action="scenario-copy">复制当前方案</button><button data-action="scenario-rename">重命名</button><button class="danger" data-action="scenario-delete">删除方案</button><button data-action="scenario-json">导出方案 JSON</button><button data-action="tool-region">区域批注</button><button data-action="tool-text">文字批注</button><label class="cm-file">导入方案<input type="file" id="cms-import" accept=".json,application/json"></label></div></section>
      <div class="cms-toolbar-status" id="cms-tool-status"></div>
      <div class="cms-loading" id="cms-loading"><div class="cms-spinner"></div><p id="cms-loading-text">正在加载…</p><pre id="cms-loading-detail"></pre></div>
      <div class="cms-toast" id="cms-toast"></div>
    </main>
    <aside class="cms-inspector" id="cms-inspector"></aside>
    <footer class="cms-statusbar">
      <span id="cms-status-coord">X — / Z —</span><span id="cms-status-elev">Y —</span><span id="cms-status-scale">—</span><span id="cms-status-stats">—</span><span id="cms-status-tool"></span><span id="cms-status-save">—</span><span id="cms-status-hint" class="grow"></span>
    </footer>
  </div>`;
}
