import './citybuilder.css';
import { CityBuilderRenderer, type RenderState } from './CityBuilderRenderer';
import { CityProjectStore, cloneProject } from './ProjectStore';
import { MEDIAN_LABELS, PRESET_ORDER, ROAD_PRESETS, laneCountOf, laneWidthOf, medianTypeOf, medianWidthOf, presetOf, presetSummary, roadWidth } from './presets';
import {
  crossingKindLabel, detectCrossings, heightAt, hitRoad, maxGrade, nearestSnap, nearestT,
  pointOnRoadAt, roadSample,
} from './geometry';
import { applyJunctionLanePlans, rebuildEngineering, rebuildJunctions, refreshJunctionFacilities, regenerateRoadLights, removeRoadAutoFeatures, resetJunctionLanePlans, resizeJunction, syncJunctionSignals } from './JunctionBuilder';
import {
  createCityObject, hitCityObject, objectBounds, objectCenter, objectPolyline, rebuildWaterCrossings,
  widthProfileAdd,
} from './CityObjects';
import {
  applyAgentResult, buildTaskFiles, changeSummary, createAgentTask, makeZip,
  taskStatusLabel, taskTypeLabel, validateAgentResult,
} from './AgentTasks';
import type {
  AgentResult, AgentTask, AgentTaskType, CityObject, CityObjectType, CityProject, ControlPoint,
  Junction, Marking, Movement, Point, RoadCrossing, RoadPath, RoadPresetId, SnapTarget, SpatialConstraint,
  LaneMovement, MedianType, Streetlight, ToolId, TrafficSignal, VerticalRelation,
} from './types';
import { DEFAULT_LAYERS } from './types';

const TOOLS: Array<{ id: ToolId; label: string; key: string; title: string }> = [
  { id: 'select', label: '选择', key: 'V', title: '选择整条道路、拖动节点；Alt+拖动移动整路' },
  { id: 'draw', label: '画路', key: 'R', title: '单击折点，拖动曲线，双击/Enter 完成' },
  { id: 'extend', label: '延伸', key: 'E', title: '点击道路端点，再点击延伸点' },
  { id: 'nodes', label: '节点', key: 'N', title: '拖动节点、点击线段加点、Delete 删除' },
  { id: 'name', label: '命名', key: 'T', title: '调整道路命名范围' },
  { id: 'elevation', label: '高程', key: 'G', title: '点击交叉点设置同层/上跨/下穿' },
  { id: 'junction', label: '路口', key: 'J', title: '选择路口，拖动标线、信号灯、路灯' },
];

interface DraftState {
  controls: ControlPoint[];
  cursor?: Point;
  cursorMode: 'corner' | 'smooth';
  snaps: Array<SnapTarget | undefined>;
}
interface ExtendState { roadId: string; end: 'start' | 'end'; base: ControlPoint[] }
interface PendingConnection {
  from: { roadId: string; end: 'start' | 'end' };
  to: { roadId: string; end: 'start' | 'end' };
  point: Point;
  target: Point;
}
type PointerMode = 'pan' | 'draw' | 'node' | 'road' | 'naming' | 'click' | 'marking' | 'signal' | 'light' | 'radius' | 'object' | 'object-node' | 'box';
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
interface NamingState { roadId: string; start: number; end: number; name: string }

const emptyDraft = (): DraftState => ({ controls: [], cursorMode: 'corner', snaps: [] });
const esc = (value: string): string => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmt = (value: number, digits = 1) => Number(value).toFixed(digits);
const sourceLabel = (source: string) => source === 'manual' ? '人工调整' : source === 'agent' ? 'Agent 生成' : source === 'user' ? '用户设计' : '自动生成';
const constraintKindLabel = (kind: SpatialConstraint['kind']) => kind === 'must-keep' ? '必须保留' : kind === 'no-intrusion' ? '不允许侵入' : kind === 'avoid' ? '尽量避开' : '可以调整';
const junctionTypeLabel = (type: string) => type === 'cross' ? '十字路口' : type === 't-junction' ? '丁字路口' : type === 'y-junction' ? 'Y 型路口' : type === 'oblique' ? '斜交路口' : type === 'multi' ? '多进口路口' : '复杂路口';
const movementLabel = (movement: Movement) => movement === 'straight' ? '直行' : movement === 'left' ? '左转' : movement === 'right' ? '右转' : '掉头';
const markingKindLabel = (kind: string) => kind === 'stop-line' ? '停止线' : kind === 'crosswalk' ? '人行横道' : kind === 'arrow' ? '导向箭头' : kind === 'no-cross' ? '禁止跨越线' : kind === 'hatch' ? '导流线' : '车道线';
const laneMovementLabel = (movement: LaneMovement) => movement === 'left' ? '左转' : movement === 'straight' ? '直行' : movement === 'right' ? '右转' : movement === 'uturn' ? '掉头' : movement === 'left-straight' ? '直左' : movement === 'straight-right' ? '直右' : '全功能';
const laneMovementGlyph = (movement: LaneMovement) => movement === 'left' ? '↰' : movement === 'straight' ? '↑' : movement === 'right' ? '↱' : movement === 'uturn' ? '⤺' : movement === 'left-straight' ? '↰↑' : movement === 'straight-right' ? '↑↱' : '↰↑↱';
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
  private objectMode?: CityObjectType;
  private objectBuildingMode: 'point' | 'area' = 'point';
  private objectDraft?: { type: CityObjectType; points: Point[]; cursor?: Point; buildingMode?: 'point' | 'area'; parentId?: string };
  private objectPanelOpen = false;
  private objectParentId?: string;
  private objectExtendId?: string;
  private agentPreview?: { taskId: string; result: AgentResult; selected: Set<string> };
  private pendingResultTaskId?: string;
  private hoverRoadId?: string;
  private draft = emptyDraft();
  private extend?: ExtendState;
  private naming?: NamingState;
  private namingDrag?: 'start' | 'end';
  private snap?: SnapTarget;
  private pendingConnection?: PendingConnection;
  private pointer?: PointerState;
  private spaceDown = false;
  private drawMode: 'corner' | 'smooth' = 'corner';
  private history: CityProject[] = [];
  private future: CityProject[] = [];
  private dirty = false;
  private saving = false;
  private saveTimer?: number;
  private toastTimer?: number;
  private projectPanelOpen = false;

  constructor(host: HTMLElement) {
    this.root = host;
    this.project = this.blankProject();
    this.root.innerHTML = this.layout();
    this.canvas = this.q<HTMLCanvasElement>('#cb-canvas');
    this.viewport = this.q<HTMLElement>('#cb-viewport');
    this.renderer = new CityBuilderRenderer(this.canvas);
    this.bind();
    this.renderer.fit(this.project.bounds, 110);
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => this.resize()).observe(this.viewport);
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
      schemaVersion: 1,
      id: `city:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 7)}`,
      name: '新城市', origin: { x: 0, z: 0 },
      bounds: { minX: -1200, maxX: 1200, minZ: -900, maxZ: 900 },
      scale: 1, createdAt: now, updatedAt: now,
      roads: [], connections: [], crossings: [],
      junctions: [], markings: [], signals: [], streetlights: [], engineering: [],
      cityObjects: [], waterCrossings: [], agentTasks: [], agentResults: [], revision: 1,
      layers: { ...DEFAULT_LAYERS },
    };
  }

  private layout(): string {
    return `<div class="cb-app">
  <header class="cb-header">
    <div class="cb-brand"><span class="cb-logo">CB</span><div><strong>City Builder</strong><small>空白城市道路工作台</small></div></div>
    <input id="cb-project-name" class="cb-title-input" value="新城市" maxlength="40" title="城市名称">
    <div class="cb-tools">${TOOLS.map(tool => `<button data-tool="${tool.id}" title="${esc(tool.title)}">${tool.label}<kbd>${tool.key}</kbd></button>`).join('')}<button data-action="delete-selected" class="danger" title="删除选中道路">删除</button></div>
    <label class="cb-preset">预设<select id="cb-preset">${PRESET_ORDER.map(id => `<option value="${id}">${ROAD_PRESETS[id].label}</option>`).join('')}</select></label>
    <div class="cb-grow"></div>
    <div class="cb-actions">
      <button data-action="undo" title="撤销 Ctrl+Z">撤销</button>
      <button data-action="redo" title="重做 Ctrl+Shift+Z">重做</button>
      <button data-action="objects" id="cb-object-toggle">对象</button>
      <button data-action="tasks" id="cb-task-toggle">任务</button>
      <button data-action="project" id="cb-project-toggle">项目⋯</button>
      <button data-action="save" class="primary">保存</button>
      <button data-action="export" class="accent">导出</button>
    </div>
    <span id="cb-save" class="cb-save">未保存</span>
  </header>
  <main class="cb-viewport" id="cb-viewport">
    <canvas id="cb-canvas"></canvas>
    <div class="cb-badge" id="cb-badge"></div>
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
      <h3 style="margin-top:12px">图层</h3>
      <label class="cb-check"><input type="checkbox" data-layer="roads"> 道路</label>
      <label class="cb-check"><input type="checkbox" data-layer="names"> 道路名称</label>
      <label class="cb-check"><input type="checkbox" data-layer="crossings"> 高程交叉</label>
      <label class="cb-check"><input type="checkbox" data-layer="junctions"> 路口</label>
      <label class="cb-check"><input type="checkbox" data-layer="facilities"> 标线/信号/路灯</label>
      <label class="cb-check"><input type="checkbox" data-layer="objects"> 城市对象</label>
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
      <h3>城市对象</h3>
      <div class="cb-object-grid">
        <button data-object-tool="river">河流</button>
        <button data-object-tool="terrain">山体/地形</button>
        <button data-object-tool="building" data-building-mode="point">建筑点</button>
        <button data-object-tool="building" data-building-mode="area">建筑区域</button>
        <button data-object-tool="landmark">地标</button>
        <button data-object-tool="public">广场/公园</button>
        <button data-object-tool="custom">自定义</button>
      </div>
      <div class="cb-actions-row"><button data-action="object-list">对象列表</button><button data-action="object-cancel">退出对象工具</button></div>
      <p class="cb-hint">河流画中心线；区域对象点击边界后 Enter 闭合；建筑点单击放置。绘制完成后可填写设计意图。</p>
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
    this.canvas.addEventListener('pointerdown', event => this.onPointerDown(event));
    this.canvas.addEventListener('pointermove', event => this.onPointerMove(event));
    this.canvas.addEventListener('pointerup', event => this.onPointerUp(event));
    this.canvas.addEventListener('pointercancel', event => this.onPointerUp(event));
    this.canvas.addEventListener('pointerleave', () => { this.hoverRoadId = undefined; this.updateRender(); });
    this.canvas.addEventListener('wheel', event => {
      event.preventDefault();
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
    window.addEventListener('keyup', event => { if (event.code === 'Space') this.spaceDown = false; });
    window.addEventListener('resize', () => this.resize());
  }

  private resize(): void { this.renderer.resize(); this.updateStatus(); this.updateRender(); }
  private canvasPoint(event: MouseEvent | PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private async loadInitial(): Promise<void> {
    try {
      const id = await this.store.lastId();
      const project = id ? await this.store.get(id) : undefined;
      if (project) { this.project = this.normalizeProject(project); this.ensureInfrastructure(); this.fitProject(false); this.toast(`已恢复“${this.project.name}”`); }
      else this.renderer.fit(this.project.bounds, 110);
    } catch { this.renderer.fit(this.project.bounds, 110); }
    this.updateAll();
  }

  private normalizeProject(project: CityProject): CityProject {
    project.roads ??= []; project.connections ??= []; project.crossings ??= [];
    project.junctions ??= []; project.markings ??= []; project.signals ??= []; project.streetlights ??= []; project.engineering ??= [];
    project.cityObjects ??= []; project.waterCrossings ??= []; project.agentTasks ??= []; project.agentResults ??= [];
    project.revision ??= 1;
    for (const object of project.cityObjects) {
      object.constraints ??= []; object.agentTaskIds ??= []; object.region ??= objectBounds(object);
    }
    project.layers = { ...DEFAULT_LAYERS, ...project.layers };
    for (const road of project.roads) {
      road.nameRanges ??= []; road.speedRanges ??= []; road.elevationKeys ??= []; road.constraints ??= [];
      road.controls = (road.controls ?? []).map(control => ({ x: control.x, y: control.y ?? 0, z: control.z, mode: control.mode ?? 'corner', strength: control.strength ?? 0.65 }));
    }
    return project;
  }

  private fitProject(update = true): void {
    if (!this.project.roads.length) this.renderer.fit(this.project.bounds, 110);
    else {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const road of this.project.roads) for (const point of road.controls) {
        minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
        minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z);
      }
      this.renderer.fit({ minX, maxX, minZ, maxZ }, 110);
    }
    if (update) { this.updateStatus(); this.updateRender(); }
  }

  private renderState(): RenderState {
    return {
      selectedRoadId: this.selectedRoadId, selectedNode: this.selectedNode, hoverRoadId: this.hoverRoadId,
      selectedRoadIds: [...this.selectedRoadIds], selectedNodeKeys: this.selectedNodeKeys, selectionBox: this.selectionBox,
      tool: this.tool, presetId: this.presetId,
      draft: this.draft.controls.length || this.draft.cursor ? { controls: this.draft.controls, cursor: this.draft.cursor, cursorMode: this.draft.cursorMode } : undefined,
      snap: this.snap, selectedCrossingId: this.selectedCrossingId, naming: this.naming,
      selectedJunctionId: this.selectedJunctionId, selectedMarkingId: this.selectedMarkingId,
      selectedSignalId: this.selectedSignalId, selectedLightId: this.selectedLightId,
      selectedObjectId: this.selectedObjectId, selectedObjectIds: [...this.selectedObjectIds],
      objectDraft: this.objectDraft,
      agentPreview: this.agentPreview ? { result: this.agentPreview.result, selected: [...this.agentPreview.selected] } : undefined,
      pendingConnection: this.pendingConnection ? { from: this.pendingConnection.point, to: this.pendingConnection.target } : undefined,
    };
  }
  private updateRender(): void { this.renderer.render(this.project, this.renderState()); }

  private updateAll(): void {
    this.q<HTMLInputElement>('#cb-project-name').value = this.project.name;
    this.q<HTMLSelectElement>('#cb-preset').value = this.presetId;
    const fields: Record<string, number> = {
      originX: this.project.origin.x, originZ: this.project.origin.z, scale: this.project.scale,
      minX: this.project.bounds.minX, maxX: this.project.bounds.maxX, minZ: this.project.bounds.minZ, maxZ: this.project.bounds.maxZ,
    };
    for (const input of this.root.querySelectorAll<HTMLInputElement>('[data-project-field]')) input.value = String(fields[input.dataset.projectField!] ?? '');
    this.updateToolState(); this.updateSaveState(); this.updateStatus(); this.updateLayers(); this.renderInspector(); this.updateRender();
  }
  private updateToolState(): void {
    for (const button of this.root.querySelectorAll<HTMLElement>('[data-tool]')) button.classList.toggle('active', button.dataset.tool === this.tool);
    this.q<HTMLElement>('#cb-tool-status').textContent = this.tool === 'draw' ? '画路' : this.tool === 'extend' ? '延伸' : this.tool === 'nodes' ? '节点' : this.tool === 'name' ? '命名' : this.tool === 'elevation' ? '高程' : '选择';
    const hints: Record<ToolId, string> = {
      select: '点击道路选择整条；空白拖动框选道路/对象；Alt+拖动移动整路。',
      draw: '单击折点 · 拖动曲线 · C 切换 · Ctrl+Z 退点 · Enter 完成',
      extend: '点击道路端点，然后连续点击延伸；Enter 完成。',
      nodes: '拖动节点 · 空白拖动框选节点 · C 切换折/曲 · Delete 删除',
      name: '点击道路，拖动绿色范围端点，修改名称后应用。',
      elevation: '点击道路交叉点，设置同层/上跨/下穿。',
      junction: '点击路口进入编辑；拖动标线、信号灯或路灯可手动调整。',
    };
    this.q<HTMLElement>('#cb-hint').textContent = hints[this.tool];
    if (this.objectMode) this.q<HTMLElement>('#cb-hint').textContent = this.objectMode === 'river' ? '连续点击绘制河流中心线，Enter 完成。' : ['terrain', 'public', 'custom'].includes(this.objectMode) || this.objectBuildingMode === 'area' ? '点击边界点，Enter 闭合区域。' : '单击地图放置对象。';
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
    const total = this.project.roads.reduce((sum, road) => sum + roadSample(this.project, road).length, 0);
    this.q<HTMLElement>('#cb-counts').textContent = `${this.project.roads.length} 条道路 · ${(total / 1000).toFixed(2)} km`;
    this.q<HTMLElement>('#cb-badge').innerHTML = `<strong>${esc(this.project.name)}</strong><small>${this.project.roads.length} 条道路 · ${(this.renderer.scale * 10).toFixed(0)} px / 10 m · 网格 50 m</small>`;
  }
  private updateLayers(): void {
    for (const input of this.root.querySelectorAll<HTMLInputElement>('[data-layer]')) input.checked = !!this.project.layers[input.dataset.layer as keyof typeof this.project.layers];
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
    this.dirty = true; this.updateSaveState();
    if (this.saveTimer) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.save(true), 1000);
  }

  private persistOnly(): void {
    this.project.updatedAt = new Date().toISOString();
    this.dirty = true; this.updateSaveState();
    if (this.saveTimer) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.save(true), 1000);
  }
  private record(before: CityProject): void {
    this.history.push(before); if (this.history.length > 60) this.history.shift(); this.future = []; this.markDirty();
  }
  private undo(): void {
    if (!this.history.length) { this.toast('没有可撤销操作'); return; }
    this.future.push(cloneProject(this.project)); this.project = this.normalizeProject(this.history.pop()!); this.selectedNode = undefined;
    this.updateAll(); this.toast('已撤销');
  }
  private redo(): void {
    if (!this.future.length) { this.toast('没有可重做操作'); return; }
    this.history.push(cloneProject(this.project)); this.project = this.normalizeProject(this.future.pop()!); this.selectedNode = undefined;
    this.updateAll(); this.toast('已重做');
  }
  private async save(silent = false): Promise<void> {
    if (this.saving) return; this.saving = true;
    try {
      await this.store.save(this.project); this.dirty = false; this.updateSaveState();
      if (!silent) this.toast('项目已保存到本浏览器');
    } catch (error) { this.toast(`保存失败：${error instanceof Error ? error.message : String(error)}`, true); }
    finally { this.saving = false; }
  }

  private uid(prefix: string): string { return `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`; }
  private selectedRoad(): RoadPath | undefined { return this.selectedRoadId ? this.project.roads.find(road => road.id === this.selectedRoadId) : undefined; }
  private roadName(id: string): string { return this.project.roads.find(road => road.id === id)?.name || id; }
  private crossingById(id?: string): RoadCrossing | undefined { return id ? this.project.crossings.find(c => c.id === id) : undefined; }
  private hitRoadAt(world: Point) { return hitRoad(this.project, world, 9 / Math.max(0.1, this.renderer.scale)); }
  private snapAt(world: Point): SnapTarget | undefined { return nearestSnap(this.project, world, 14 / Math.max(0.2, this.renderer.scale)); }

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
    for (const signal of this.project.signals) consider('signal', signal.id, signal.position);
    for (const light of this.project.streetlights) consider('light', light.id, light.position);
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

  private setTool(tool: ToolId): void {
    if (this.draft.controls.length || this.extend) { this.draft = emptyDraft(); this.extend = undefined; }
    this.objectMode = undefined; this.objectDraft = undefined;
    this.tool = tool; this.selectedCrossingId = undefined;
    this.selectedJunctionId = undefined; this.selectedMarkingId = undefined; this.selectedSignalId = undefined; this.selectedLightId = undefined;
    this.selectedObjectId = undefined; this.selectedObjectIds.clear(); this.selectedRoadIds.clear(); this.selectedNodeKeys = [];
    if (tool !== 'name') this.naming = undefined;
    if (tool === 'name' && this.selectedRoad()) this.beginNaming(this.selectedRoad()!.id);
    this.updateToolState(); this.renderInspector(); this.updateRender();
  }

  private startObjectTool(type: CityObjectType, buildingMode: 'point' | 'area' = 'point'): void {
    this.tool = 'select'; this.objectMode = type; this.objectBuildingMode = buildingMode; this.objectDraft = undefined;
    this.objectParentId = undefined;
    this.objectExtendId = undefined;
    this.selectedObjectId = undefined; this.selectedObjectIds.clear();
    this.selectedRoadId = undefined; this.selectedJunctionId = undefined; this.selectedCrossingId = undefined;
    this.selectedMarkingId = undefined; this.selectedSignalId = undefined; this.selectedLightId = undefined;
    this.objectPanelOpen = false;
    this.q<HTMLElement>('#cb-object-panel').hidden = true;
    const pointMode = (type === 'building' && buildingMode === 'point') || type === 'landmark';
    this.toast(pointMode ? '单击地图放置对象。' : type === 'river' ? '连续点击绘制河流中心线，Enter 完成。' : '点击边界点，Enter 闭合区域。');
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

  private addObjectDraftPoint(world: Point): void {
    if (!this.objectMode) return;
    const pointMode = (this.objectMode === 'building' && this.objectBuildingMode === 'point') || this.objectMode === 'landmark';
    if (pointMode) { this.placePointObject(this.objectMode, world); return; }
    if (!this.objectDraft) this.objectDraft = { type: this.objectMode, points: [], buildingMode: this.objectMode === 'building' ? 'area' : undefined };
    this.objectDraft.points.push({ x: world.x, y: 0, z: world.z });
    this.objectDraft.cursor = world;
    this.updateRender(); this.renderInspector();
  }

  private finishObjectDraft(): void {
    const draft = this.objectDraft;
    if (!draft) return;
    const minimum = draft.type === 'river' ? 2 : 3;
    if (draft.points.length < minimum) { this.toast(draft.type === 'river' ? '河流至少需要两个中心点。' : '区域至少需要三个边界点。', true); return; }
    if (this.objectExtendId) {
      const river = this.project.cityObjects.find(item => item.id === this.objectExtendId);
      if (!river) return;
      const before = cloneProject(this.project);
      const startPoint = river.geometry.points[0]!, endPoint = river.geometry.points[river.geometry.points.length - 1]!;
      const first = draft.points[0]!;
      const prepend = Math.hypot(first.x - startPoint.x, first.z - startPoint.z) < Math.hypot(first.x - endPoint.x, first.z - endPoint.z);
      const added = draft.points.map(point => ({ ...point }));
      river.geometry.points = prepend ? [...added.slice().reverse(), ...river.geometry.points] : [...river.geometry.points, ...added];
      river.region = objectBounds(river); river.updatedAt = new Date().toISOString();
      rebuildWaterCrossings(this.project, new Set([river.id]));
      this.objectDraft = undefined; this.objectMode = undefined; this.objectExtendId = undefined;
      this.selectedObjectId = river.id; this.selectedObjectIds = new Set([river.id]);
      this.record(before); this.updateAll(); this.toast('河流已延伸。'); return;
    }
    const before = cloneProject(this.project);
    const object = createCityObject(draft.type, draft.points);
    if (draft.type === 'river') object.width = 18;
    if (this.objectParentId) object.parentId = this.objectParentId;
    if (draft.type === 'building') object.buildingMode = 'area';
    if (draft.parentId) object.parentId = draft.parentId;
    if (draft.type !== 'river') { object.geometry.kind = 'polygon'; object.geometry.points.push({ ...draft.points[0]! }); }
    object.region = objectBounds(object);
    this.project.cityObjects.push(object);
    if (draft.type === 'river') rebuildWaterCrossings(this.project, new Set([object.id]));
    this.objectDraft = undefined; this.objectMode = undefined; this.objectParentId = undefined;
    this.selectedObjectId = object.id; this.selectedObjectIds = new Set([object.id]);
    this.record(before); this.updateAll();
    this.toast('对象已创建，可填写名称、备注和设计约束。');
  }

  private cancelObjectTool(): void {
    this.objectDraft = undefined; this.objectMode = undefined; this.objectParentId = undefined; this.objectExtendId = undefined;
    this.q<HTMLElement>('#cb-object-panel').hidden = true;
    this.updateToolState(); this.renderInspector(); this.updateRender();
  }
  private beginNaming(roadId: string): void {
    const road = this.project.roads.find(item => item.id === roadId); if (!road) return;
    this.naming = { roadId, start: 0, end: 1, name: road.name };
    this.selectedRoadId = roadId; this.selectedNode = undefined; this.tool = 'name';
    this.updateToolState(); this.renderInspector(); this.updateRender();
  }

  private onPointerDown(event: PointerEvent): void {
    const point = this.canvasPoint(event);
    const world = this.renderer.screenToWorld(point.x, point.y);
    if (event.button === 2 || event.button === 1 || (event.button === 0 && this.spaceDown)) {
      try { this.canvas.setPointerCapture(event.pointerId); } catch { /* synthetic */ }
      this.pointer = { mode: 'pan', startX: point.x, startY: point.y, lastX: point.x, lastY: point.y, world, moved: false };
      this.viewport.classList.add('panning'); return;
    }
    if (event.button !== 0) return;
    if (this.objectMode) {
      if (this.objectMode === 'river' || this.objectBuildingMode === 'area' || this.objectMode === 'terrain' || this.objectMode === 'public' || this.objectMode === 'custom') this.addObjectDraftPoint(world);
      else this.placePointObject(this.objectMode, world);
      return;
    }
    try { this.canvas.setPointerCapture(event.pointerId); } catch { /* synthetic */ }
    const before = cloneProject(this.project);
    this.pointer = { mode: 'click', startX: point.x, startY: point.y, lastX: point.x, lastY: point.y, world, moved: false, before };
    if (this.tool === 'draw') {
      this.pointer.mode = 'draw'; this.snap = this.snapAt(world);
      this.draft.cursor = this.snap?.point ?? world; this.draft.cursorMode = this.drawMode;
      this.updateRender(); return;
    }
    if (this.tool === 'extend') {
      if (!this.extend) {
        const endpoint = this.endpointAt(world);
        if (!endpoint) { this.toast('请点击已有道路的端点开始延伸。', true); return; }
        this.extend = { roadId: endpoint.road.id, end: endpoint.end, base: endpoint.road.controls.map(item => ({ ...item })) };
        this.selectedRoadId = endpoint.road.id; this.draft = emptyDraft();
        this.draft.controls.push({ ...endpoint.road.controls[endpoint.end === 'start' ? 0 : endpoint.road.controls.length - 1]! });
        this.draft.snaps.push(undefined);
        this.toast('已选中端点，继续点击延伸路径，Enter 完成。'); this.renderInspector(); this.updateRender(); return;
      }
      this.pointer.mode = 'draw'; this.snap = this.snapAt(world);
      this.draft.cursor = this.snap?.point ?? world; this.updateRender(); return;
    }
    if (this.tool === 'name') {
      if (this.naming) {
        const road = this.selectedRoad();
        if (road) {
          const target = this.renderer.worldToScreen(world.x, world.z);
          const start = this.renderer.worldToScreen(pointOnRoadAt(road, this.naming.start).x, pointOnRoadAt(road, this.naming.start).z);
          const end = this.renderer.worldToScreen(pointOnRoadAt(road, this.naming.end).x, pointOnRoadAt(road, this.naming.end).z);
          if (Math.hypot(start.x - target.x, start.y - target.y) <= 13) { this.pointer.mode = 'naming'; this.namingDrag = 'start'; return; }
          if (Math.hypot(end.x - target.x, end.y - target.y) <= 13) { this.pointer.mode = 'naming'; this.namingDrag = 'end'; return; }
        }
      }
      const hit = this.hitRoadAt(world); if (hit) this.beginNaming(hit.road.id); return;
    }
    if (this.tool === 'elevation') {
      const crossing = this.crossingAt(world);
      if (crossing) { this.selectedCrossingId = crossing.id; this.selectedRoadId = undefined; this.renderInspector(); this.updateRender(); return; }
      const hit = this.hitRoadAt(world);
      if (hit) { this.selectedRoadId = hit.road.id; this.selectedCrossingId = undefined; this.renderInspector(); this.updateRender(); }
      return;
    }
    if (this.tool === 'select' || this.tool === 'nodes' || this.tool === 'junction') {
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
      const facility = this.facilityAt(world);
      if (facility) {
        this.selectedJunctionId = undefined; this.selectedObjectId = undefined; this.selectedObjectIds.clear(); this.selectedRoadIds.clear(); this.selectedNodeKeys = [];
        if (facility.kind === 'signal') { this.selectedSignalId = facility.id; this.selectedMarkingId = undefined; this.selectedLightId = undefined; }
        else if (facility.kind === 'light') { this.selectedLightId = facility.id; this.selectedSignalId = undefined; this.selectedMarkingId = undefined; }
        else { this.selectedMarkingId = facility.id; this.selectedSignalId = undefined; this.selectedLightId = undefined; }
        const item = facility.kind === 'marking' ? this.project.markings.find(value => value.id === facility.id)
          : facility.kind === 'signal' ? this.project.signals.find(value => value.id === facility.id)
            : this.project.streetlights.find(value => value.id === facility.id);
        if (item) {
          this.pointer.mode = facility.kind;
          this.pointer.facilityId = facility.id;
          this.pointer.facilityStart = { ...item.position };
          this.pointer.facilityHeading = 'heading' in item ? item.heading : undefined;
          this.selectedRoadId = undefined; this.selectedCrossingId = undefined; this.selectedNode = undefined;
          this.renderInspector(); this.updateRender(); return;
        }
      }
      const junction = this.junctionAt(world);
      if (junction) {
        this.selectedJunctionId = junction.id; this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNodeKeys = []; this.selectedCrossingId = undefined; this.selectedNode = undefined;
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
      const selected = this.selectedRoad();
      if (selected) {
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
        this.selectedRoadId = hit.road.id; this.selectedRoadIds = new Set([hit.road.id]); this.selectedNodeKeys = []; this.selectedCrossingId = undefined; this.selectedJunctionId = undefined; this.selectedNode = undefined;
        this.selectedObjectId = undefined; this.selectedObjectIds.clear();
        if (event.altKey) { this.pointer.mode = 'road'; this.pointer.roadId = hit.road.id; this.pointer.startControls = hit.road.controls.map(item => ({ ...item })); }
        else if (this.tool === 'nodes') { this.pointer.mode = 'click'; this.pointer.roadId = hit.road.id; }
        this.renderInspector(); this.updateRender();
      } else {
        const cityObject = hitCityObject(this.project, world, 20 / Math.max(0.15, this.renderer.scale));
        if (cityObject) {
          this.selectedObjectId = cityObject.id;
          if (event.shiftKey) {
            if (this.selectedObjectIds.has(cityObject.id)) this.selectedObjectIds.delete(cityObject.id);
            else this.selectedObjectIds.add(cityObject.id);
          } else {
            this.selectedObjectIds = new Set([cityObject.id]);
            this.pointer.mode = 'object';
            this.pointer.objectId = cityObject.id;
            this.pointer.startPoints = cityObject.geometry.points.map(point => ({ ...point }));
          }
          this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNode = undefined; this.selectedNodeKeys = []; this.selectedCrossingId = undefined; this.selectedJunctionId = undefined;
          this.selectedMarkingId = undefined; this.selectedSignalId = undefined; this.selectedLightId = undefined;
          this.renderInspector(); this.updateRender();
        } else {
          this.pointer.mode = 'box';
          this.selectionBox = { start: world, current: world };
          this.updateRender();
        }
      }
    }
  }

  private onPointerMove(event: PointerEvent): void {
    const point = this.canvasPoint(event);
    const world = this.renderer.screenToWorld(point.x, point.y);
    this.q<HTMLElement>('#cb-coords').textContent = `X ${world.x.toFixed(1)} / Z ${world.z.toFixed(1)}`;
    if (this.objectMode && this.objectDraft) { this.objectDraft.cursor = world; this.updateRender(); return; }
    if (!this.pointer) {
      this.snap = this.tool === 'draw' || (this.tool === 'extend' && this.extend) ? this.snapAt(world) : undefined;
      if (this.tool === 'draw' || (this.tool === 'extend' && this.extend)) { this.draft.cursor = this.snap?.point ?? world; this.draft.cursorMode = this.drawMode; }
      const hit = this.hitRoadAt(world); const next = hit?.road.id;
      if (next !== this.hoverRoadId) { this.hoverRoadId = next; this.updateRender(); }
      else if (this.snap || this.draft.cursor) this.updateRender();
      return;
    }
    const pointer = this.pointer;
    const dx = point.x - pointer.lastX, dy = point.y - pointer.lastY;
    if (Math.hypot(point.x - pointer.startX, point.y - pointer.startY) > 4) pointer.moved = true;
    pointer.lastX = point.x; pointer.lastY = point.y;
    if (pointer.mode === 'box') {
      if (this.selectionBox) this.selectionBox.current = world;
      this.updateRender(); return;
    }
    if (pointer.mode === 'pan') { this.renderer.panBy(dx, dy); this.updateStatus(); this.updateRender(); return; }
    if (pointer.mode === 'draw') { this.snap = this.snapAt(world); this.draft.cursor = this.snap?.point ?? world; this.draft.cursorMode = pointer.moved ? 'smooth' : this.drawMode; this.updateRender(); return; }
    if (pointer.mode === 'node' && pointer.roadId && pointer.nodeIndex !== undefined && pointer.startControls) {
      const road = this.project.roads.find(item => item.id === pointer.roadId); if (!road) return;
      this.snap = this.snapAt(world); const target = this.snap?.point ?? world;
      road.controls[pointer.nodeIndex] = { ...road.controls[pointer.nodeIndex]!, x: target.x, z: target.z }; this.updateRender(); return;
    }
    if (pointer.mode === 'road' && pointer.roadId && pointer.startControls) {
      const road = this.project.roads.find(item => item.id === pointer.roadId); if (!road) return;
      const deltaX = world.x - pointer.world.x, deltaZ = world.z - pointer.world.z;
      road.controls = pointer.startControls.map(control => ({ ...control, x: control.x + deltaX, z: control.z + deltaZ })); this.updateRender(); return;
    }
    if (pointer.mode === 'object-node' && pointer.objectId && pointer.objectNodeIndex !== undefined) {
      const object = this.project.cityObjects.find(item => item.id === pointer.objectId); if (!object) return;
      object.geometry.points[pointer.objectNodeIndex] = { ...object.geometry.points[pointer.objectNodeIndex]!, x: world.x, z: world.z };
      object.region = objectBounds(object); this.updateRender(); return;
    }
    if (pointer.mode === 'object' && pointer.objectId && pointer.startPoints) {
      const object = this.project.cityObjects.find(item => item.id === pointer.objectId); if (!object) return;
      const dx = world.x - pointer.world.x, dz = world.z - pointer.world.z;
      object.geometry.points = pointer.startPoints.map(point => ({ ...point, x: point.x + dx, z: point.z + dz }));
      object.region = objectBounds(object);
      this.updateRender(); return;
    }
    if ((pointer.mode === 'marking' || pointer.mode === 'signal' || pointer.mode === 'light') && pointer.facilityId && pointer.facilityStart) {
      const item = pointer.mode === 'marking' ? this.project.markings.find(value => value.id === pointer.facilityId)
        : pointer.mode === 'signal' ? this.project.signals.find(value => value.id === pointer.facilityId)
          : this.project.streetlights.find(value => value.id === pointer.facilityId);
      if (!item) return;
      if (event.shiftKey) {
        item.heading = Math.atan2(world.x - item.position.x, -(world.z - item.position.z));
      } else {
        item.position = {
          x: pointer.facilityStart.x + (world.x - pointer.world.x),
          y: pointer.facilityStart.y,
          z: pointer.facilityStart.z + (world.z - pointer.world.z),
        };
      }
      this.markManual(pointer.mode, item.id); this.updateRender(); return;
    }
    if (pointer.mode === 'radius' && pointer.junctionId) {
      const junction = this.junctionById(pointer.junctionId); if (!junction) return;
      resizeJunction(this.project, junction, Math.hypot(world.x - junction.point.x, world.z - junction.point.z));
      this.updateRender(); return;
    }
    if (pointer.mode === 'naming' && this.naming && this.namingDrag) {
      const road = this.selectedRoad(); if (!road) return;
      const t = nearestT(road, world).t;
      if (this.namingDrag === 'start') this.naming.start = Math.min(t, this.naming.end - 0.01);
      else this.naming.end = Math.max(t, this.naming.start + 0.01);
      this.updateRender();
    }
  }

  private onPointerUp(event: PointerEvent): void {
    const pointer = this.pointer; if (!pointer) return;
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
        this.renderInspector();
      }
      this.updateRender(); return;
    }
    if (pointer.mode === 'draw') { this.addDraftPoint(world, pointer.moved ? 'smooth' : this.drawMode, point.x - pointer.startX); this.snap = undefined; this.updateRender(); return; }
    if (pointer.mode === 'object-node') {
      if (pointer.moved && pointer.objectId && pointer.before) {
        const object = this.project.cityObjects.find(item => item.id === pointer.objectId);
        if (object) { object.region = objectBounds(object); if (object.type === 'river') rebuildWaterCrossings(this.project, new Set([object.id])); }
        this.record(pointer.before); this.updateAll();
      } else { this.renderInspector(); this.updateRender(); }
      return;
    }
    if (pointer.mode === 'object') {
      if (pointer.moved && pointer.objectId && pointer.before) {
        const object = this.project.cityObjects.find(item => item.id === pointer.objectId);
        if (object) object.region = objectBounds(object);
        if (object?.type === 'river') rebuildWaterCrossings(this.project, new Set([object.id]));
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
    if (pointer.mode === 'node' || pointer.mode === 'road') {
      if (pointer.moved && pointer.roadId && pointer.before) {
        this.refreshCrossings(pointer.roadId);
        const affected = new Set<string>([pointer.roadId]);
        for (const crossing of this.project.crossings) if (crossing.roadA === pointer.roadId) affected.add(crossing.roadB); else if (crossing.roadB === pointer.roadId) affected.add(crossing.roadA);
        this.refreshInfrastructure(affected);
        this.record(pointer.before); this.updateAll();
      }
      else { this.selectedNode = pointer.mode === 'node' ? pointer.nodeIndex : undefined; this.renderInspector(); this.updateRender(); }
      this.snap = undefined; return;
    }
    if (pointer.mode === 'naming') { this.namingDrag = undefined; this.renderInspector(); this.updateRender(); return; }
    if (this.tool === 'nodes' && pointer.roadId && !pointer.moved) {
      const road = this.selectedRoad();
      if (road) {
        const near = nearestT(road, world);
        if (near.distance < roadWidth(road) / 2 + 6 / Math.max(0.1, this.renderer.scale)) {
          const before = cloneProject(this.project);
          const index = Math.max(1, Math.min(road.controls.length - 1, this.insertControlIndex(road, near.t)));
          road.controls.splice(index, 0, { x: near.point.x, y: 0, z: near.point.z, mode: 'smooth', strength: 0.65 });
          this.selectedNode = index; this.record(before); this.refreshCrossings(road.id);
          const affected = new Set<string>([road.id]);
          for (const crossing of this.project.crossings) if (crossing.roadA === road.id) affected.add(crossing.roadB); else if (crossing.roadB === road.id) affected.add(crossing.roadA);
          this.refreshInfrastructure(affected); this.updateAll();
          this.toast('已在线段中插入节点，拖动它调整局部走向。');
        }
      }
    }
  }

  private insertControlIndex(road: RoadPath, t: number): number {
    let best = 1, bestDistance = Infinity;
    for (let i = 1; i < road.controls.length; i++) {
      const controlT = i / (road.controls.length - 1);
      const distance = Math.abs(controlT - t);
      if (distance < bestDistance) { bestDistance = distance; best = i; }
    }
    return best;
  }
  private addDraftPoint(world: Point, mode: 'corner' | 'smooth', dragDistance = 0): void {
    const snap = this.snap ?? this.snapAt(world); const point = snap?.point ?? world;
    const last = this.draft.controls[this.draft.controls.length - 1];
    if (last && Math.hypot(last.x - point.x, last.z - point.z) < 1.2) return;
    this.draft.controls.push({ x: point.x, y: 0, z: point.z, mode, strength: mode === 'smooth' ? Math.max(0.35, Math.min(0.95, 0.45 + Math.abs(dragDistance) / 180)) : 0.65 });
    this.draft.snaps.push(snap); this.draft.cursorMode = mode;
    this.renderInspector(); this.updateRender();
  }

  private finishDraft(): void {
    if (this.draft.controls.length < 2) { this.toast('至少需要两个道路节点。', true); return; }
    const before = cloneProject(this.project);
    if (this.extend) {
      const extension = this.draft.controls.slice(1);
      if (!extension.length) { this.toast('还没有延伸节点。', true); return; }
      const road = this.project.roads.find(item => item.id === this.extend!.roadId); if (!road) return;
      const base = this.extend.base;
      road.controls = this.extend.end === 'end' ? [...base, ...extension] : [...extension.slice().reverse(), ...base];
      this.ensureSnapCrossings(road);
      this.selectedRoadId = road.id; this.selectedRoadIds = new Set([road.id]); this.selectedNodeKeys = []; this.extend = undefined; this.draft = emptyDraft();
      this.refreshCrossings(road.id);
      const affected = new Set<string>([road.id]);
      for (const crossing of this.project.crossings) if (crossing.roadA === road.id) affected.add(crossing.roadB); else if (crossing.roadB === road.id) affected.add(crossing.roadA);
      this.refreshInfrastructure(affected);
      this.record(before); this.tool = 'select'; this.updateAll();
      this.toast('道路已延伸。'); return;
    }
    const preset = ROAD_PRESETS[this.presetId];
    const road: RoadPath = {
      id: this.uid('road'), name: `未命名道路 ${this.project.roads.length + 1}`, presetId: this.presetId,
      controls: this.draft.controls.map(control => ({ ...control })), speedLimit: preset.speed,
      nameRanges: [], speedRanges: [], elevationKeys: [],
    };
    this.project.roads.push(road);
    const startSnap = this.draft.snaps[0], endSnap = this.draft.snaps[this.draft.snaps.length - 1];
    this.project.crossings.push(...detectCrossings(this.project, road).map(crossing => ({ ...crossing, relation: 'same' as const, kind: 'same-level' as const })));
    this.ensureSnapCrossings(road);
    const affected = new Set<string>([road.id]);
    for (const crossing of this.project.crossings) {
      if (crossing.roadA === road.id) affected.add(crossing.roadB);
      if (crossing.roadB === road.id) affected.add(crossing.roadA);
    }
    this.refreshInfrastructure(affected);
    this.pendingConnection = undefined;
    if (endSnap?.kind === 'endpoint' && endSnap.end) {
      this.pendingConnection = { from: { roadId: road.id, end: 'end' }, to: { roadId: endSnap.roadId, end: endSnap.end }, point: road.controls.at(-1)!, target: endSnap.point };
    } else if (startSnap?.kind === 'endpoint' && startSnap.end) {
      this.pendingConnection = { from: { roadId: road.id, end: 'start' }, to: { roadId: startSnap.roadId, end: startSnap.end }, point: road.controls[0]!, target: startSnap.point };
    }
    this.draft = emptyDraft(); this.selectedRoadId = road.id; this.selectedRoadIds = new Set([road.id]); this.selectedNodeKeys = []; this.selectedNode = undefined; this.tool = 'select';
    this.record(before); this.updateAll(); this.updatePendingBar();
    this.toast(this.pendingConnection ? '道路已创建。可确认建立端点连接。' : startSnap?.kind === 'centerline' || endSnap?.kind === 'centerline' ? '道路已创建，中心线吸附已生成相交路口。' : '道路已创建。');
  }

  private ensureSnapCrossings(road: RoadPath): void {
    for (const snap of this.draft.snaps) {
      if (!snap || snap.kind !== 'centerline' || snap.roadId === road.id) continue;
      if (this.project.crossings.some(c => (c.roadA === road.id && c.roadB === snap.roadId) || (c.roadB === road.id && c.roadA === snap.roadId))) continue;
      const tA = nearestT(road, snap.point).t;
      this.project.crossings.push({
        id: this.uid('crossing'), roadA: road.id, roadB: snap.roadId, point: { ...snap.point },
        tA: Math.max(0.005, Math.min(0.995, tA)), tB: snap.t, relation: 'same', clearance: 6, kind: 'same-level',
      });
    }
  }
  private refreshCrossings(roadId: string): void {
    const previous = this.project.crossings.filter(c => c.roadA === roadId || c.roadB === roadId);
    const others = this.project.crossings.filter(c => c.roadA !== roadId && c.roadB !== roadId);
    const road = this.project.roads.find(item => item.id === roadId);
    if (!road) { this.project.crossings = others; return; }
    const detected = detectCrossings(this.project, road);
    for (const crossing of detected) {
      const otherId = crossing.roadA === roadId ? crossing.roadB : crossing.roadA;
      const old = previous.find(item => item.roadA === otherId || item.roadB === otherId);
      if (old) { crossing.id = old.id; crossing.relation = old.relation; crossing.kind = old.kind; crossing.clearance = old.clearance; }
    }
    this.project.crossings = [...others, ...detected];
  }

  private refreshInfrastructure(affected: Set<string>, regenerateLights = true): void {
    rebuildJunctions(this.project, affected);
    rebuildEngineering(this.project, affected);
    rebuildWaterCrossings(this.project);
    if (regenerateLights) {
      for (const roadId of affected) {
        const road = this.project.roads.find(item => item.id === roadId);
        if (road) regenerateRoadLights(this.project, road, road.lightSpacing ?? 45, road.lightSide ?? 'right');
      }
    }
  }

  private ensureInfrastructure(): void {
    if (!this.project.roads.length) return;
    const missingJunctions = this.project.junctions.length === 0 && this.project.crossings.some(crossing => crossing.relation === 'same');
    if (missingJunctions) {
      rebuildJunctions(this.project);
      rebuildEngineering(this.project);
      for (const road of this.project.roads) regenerateRoadLights(this.project, road, road.lightSpacing ?? 45, road.lightSide ?? 'right');
    } else {
      rebuildEngineering(this.project);
    }
    rebuildWaterCrossings(this.project);
  }

  private updatePendingBar(): void {
    const bar = this.q<HTMLElement>('#cb-floating');
    if (!this.pendingConnection) { bar.hidden = true; return; }
    bar.hidden = false;
    this.q<HTMLElement>('#cb-floating-text').textContent = `端点已吸附：${this.roadName(this.pendingConnection.to.roadId)} · 是否建立连接？`;
  }

  private onKeyDown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;
    if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
    const ctrl = event.ctrlKey || event.metaKey;
    if (event.code === 'Space') { this.spaceDown = true; event.preventDefault(); return; }
    if (ctrl && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (this.draft.controls.length && !this.extend) { this.draft.controls.pop(); this.draft.snaps.pop(); this.renderInspector(); this.updateRender(); return; }
      if (event.shiftKey) this.redo(); else this.undo();
      return;
    }
    if (ctrl && event.key.toLowerCase() === 'y') { event.preventDefault(); this.redo(); return; }
    if (ctrl && event.key.toLowerCase() === 'd') { event.preventDefault(); this.duplicateSelectedRoad(); return; }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      if (this.draft.controls.length && (this.tool === 'draw' || this.extend)) { this.draft.controls.pop(); this.draft.snaps.pop(); this.renderInspector(); this.updateRender(); return; }
      this.deleteSelection(); return;
    }
    if (event.key === 'Enter') {
      if (this.objectDraft) { event.preventDefault(); this.finishObjectDraft(); return; }
      if (this.tool === 'draw' || this.extend) { event.preventDefault(); this.finishDraft(); }
      return;
    }
    if (event.key === 'Escape') {
      if (this.objectDraft || this.objectMode) { this.cancelObjectTool(); return; }
      if (this.draft.controls.length || this.extend) { this.draft = emptyDraft(); this.extend = undefined; this.snap = undefined; this.renderInspector(); this.updateRender(); }
      else if (this.naming) this.cancelNaming();
      else if (this.pendingConnection) { this.pendingConnection = undefined; this.updatePendingBar(); this.updateRender(); }
      else { this.selectedRoadId = undefined; this.selectedCrossingId = undefined; this.selectedNode = undefined; this.selectedJunctionId = undefined; this.selectedMarkingId = undefined; this.selectedSignalId = undefined; this.selectedLightId = undefined; this.selectedObjectId = undefined; this.selectedObjectIds.clear(); this.renderInspector(); this.updateRender(); }
      return;
    }
    if (event.key.toLowerCase() === 'c') {
      if (this.tool === 'draw' || this.extend) {
        this.drawMode = this.drawMode === 'corner' ? 'smooth' : 'corner'; this.draft.cursorMode = this.drawMode;
        this.toast(this.drawMode === 'smooth' ? '单击节点默认为平滑曲线。' : '单击节点默认为折点。'); this.updateRender();
      } else if (this.selectedNodeKeys.length) {
        const before = cloneProject(this.project);
        const mode = this.project.roads.find(road => road.id === this.selectedNodeKeys[0]!.roadId)?.controls[this.selectedNodeKeys[0]!.index]?.mode === 'smooth' ? 'corner' : 'smooth';
        for (const key of this.selectedNodeKeys) {
          const control = this.project.roads.find(road => road.id === key.roadId)?.controls[key.index];
          if (control) control.mode = mode;
        }
        this.record(before); this.updateAll();
      } else if (this.selectedNode !== undefined) {
        const road = this.selectedRoad();
        if (road?.controls[this.selectedNode]) {
          const before = cloneProject(this.project);
          road.controls[this.selectedNode]!.mode = road.controls[this.selectedNode]!.mode === 'smooth' ? 'corner' : 'smooth';
          this.record(before); this.updateAll();
        }
      }
      return;
    }
    const keys: Record<string, ToolId> = { v: 'select', r: 'draw', e: 'extend', n: 'nodes', t: 'name', g: 'elevation', j: 'junction' };
    if (keys[event.key.toLowerCase()]) { event.preventDefault(); this.setTool(keys[event.key.toLowerCase()]!); }
  }

  private onClick(event: MouseEvent): void {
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
      case 'export': this.exportProject(); break;
      case 'zoom-in': this.renderer.zoomAt(this.canvas.clientWidth / 2, this.canvas.clientHeight / 2, 1.35); this.updateStatus(); this.updateRender(); break;
      case 'zoom-out': this.renderer.zoomAt(this.canvas.clientWidth / 2, this.canvas.clientHeight / 2, 0.74); this.updateStatus(); this.updateRender(); break;
      case 'fit': this.fitProject(); break;
      case 'blank': this.renderer.focus({ x: this.project.origin.x, y: 0, z: this.project.origin.z }, Math.min(1.4, this.renderer.scale || 1)); this.updateStatus(); this.updateRender(); break;
      case 'project': this.projectPanelOpen = !this.projectPanelOpen; this.q<HTMLElement>('#cb-project-panel').hidden = !this.projectPanelOpen; this.updateLayers(); break;
      case 'objects': this.objectPanelOpen = !this.objectPanelOpen; this.q<HTMLElement>('#cb-object-panel').hidden = !this.objectPanelOpen; break;
      case 'object-cancel': this.cancelObjectTool(); break;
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
      case 'task-delete': this.deleteTask(target.dataset.taskId ?? ''); break;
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
      case 'road-lock': this.toggleRoadLock(); break;
      case 'node-corner': this.setSelectedNodeMode('corner'); break;
      case 'node-smooth': this.setSelectedNodeMode('smooth'); break;
      case 'road-constraint-delete': this.deleteRoadConstraint(target.dataset.id ?? ''); break;
      case 'junction-lock': this.toggleJunctionLock(); break;
      case 'start-naming': if (this.selectedRoadId) this.beginNaming(this.selectedRoadId); break;
      case 'naming-cancel': this.cancelNaming(); break;
      case 'naming-apply-whole': this.applyNaming(true); break;
      case 'naming-apply-range': this.applyNaming(false); break;
      case 'name-range-delete': this.deleteNameRange(target.dataset.id ?? ''); break;
      case 'speed-range-delete': this.deleteSpeedRange(target.dataset.id ?? ''); break;
      case 'elevation-key-delete': this.deleteElevationKey(target.dataset.id ?? ''); break;
      case 'focus-crossing': if (target.dataset.id) { const crossing = this.crossingById(target.dataset.id); if (crossing) { this.selectedCrossingId = crossing.id; this.selectedRoadId = undefined; this.renderer.focus(crossing.point, Math.max(this.renderer.scale, 1)); this.updateStatus(); this.renderInspector(); this.updateRender(); } } break;
      case 'pending-connect': this.confirmPendingConnection(); break;
      case 'pending-skip': this.pendingConnection = undefined; this.updatePendingBar(); this.updateRender(); break;
      case 'modal-close': this.closeModal(); break;
      case 'junction-regenerate': this.regenerateJunction(false); break;
      case 'junction-restore': this.regenerateJunction(true); break;
      case 'junction-agent': this.toggleJunctionAgent(); break;
      case 'junction-lanes-reset': this.resetJunctionLanes(); break;
      case 'junction-add-marking': this.addMarking(); break;
      case 'engineering-agent': this.toggleEngineeringAgent(); break;
      case 'marking-rotate-left': this.rotateFacility('marking', -Math.PI / 12); break;
      case 'marking-rotate-right': this.rotateFacility('marking', Math.PI / 12); break;
      case 'marking-delete': this.deleteFacility('marking'); break;
      case 'signal-rotate-left': this.rotateFacility('signal', -Math.PI / 12); break;
      case 'signal-rotate-right': this.rotateFacility('signal', Math.PI / 12); break;
      case 'signal-toggle-group': this.toggleSignalGroup(); break;
      case 'signal-delete': this.deleteFacility('signal'); break;
      case 'light-rotate-left': this.rotateFacility('light', -Math.PI / 12); break;
      case 'light-rotate-right': this.rotateFacility('light', Math.PI / 12); break;
      case 'light-delete': this.deleteFacility('light'); break;
      case 'road-lights-left': this.setRoadLights('left'); break;
      case 'road-lights-right': this.setRoadLights('right'); break;
      case 'road-lights-both': this.setRoadLights('both'); break;
      case 'road-lights-regenerate': this.setRoadLights(this.selectedRoad()?.lightSide ?? 'right'); break;
      case 'road-lights-clear': this.clearRoadLights(); break;
      default: break;
    }
  }

  private onChange(event: Event): void {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    if (target.id === 'cb-agent-import') {
      const file = (target as HTMLInputElement).files?.[0];
      if (file) void this.importAgentResult(file);
      (target as HTMLInputElement).value = '';
      return;
    }
    if (target.dataset.changeId !== undefined && this.agentPreview) {
      if ((target as HTMLInputElement).checked) this.agentPreview.selected.add(target.dataset.changeId);
      else this.agentPreview.selected.delete(target.dataset.changeId);
      this.updateRender(); return;
    }
    if (target.id === 'cb-preset') {
      this.presetId = target.value as RoadPresetId;
      const road = this.selectedRoad();
      if (road) {
        const before = cloneProject(this.project);
        road.presetId = this.presetId; road.speedLimit = ROAD_PRESETS[this.presetId].speed;
        road.lanes = undefined; road.laneWidth = undefined; road.medianType = undefined; road.medianWidth = undefined;
        this.refreshInfrastructure(new Set([road.id]));
        this.record(before); this.updateAll();
      } else this.renderInspector();
      return;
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
      regenerateRoadLights(this.project, road, road.lightSpacing, road.lightSide ?? 'right');
      this.record(before); this.updateAll(); return;
    }
    if (target.dataset.workStart !== undefined || target.dataset.workEnd !== undefined) {
      const workId = target.dataset.workStart ?? target.dataset.workEnd;
      const work = this.project.engineering.find(item => item.id === workId);
      if (!work) return;
      const before = cloneProject(this.project);
      const value = Math.max(2, Math.min(98, Number(target.value))) / 100;
      if (target.dataset.workStart !== undefined) work.startT = Math.min(value, work.endT - 0.01);
      else work.endT = Math.max(value, work.startT + 0.01);
      work.source = 'manual';
      this.record(before); this.updateAll(); return;
    }
    if (target.dataset.junctionLane !== undefined) {
      const junction = this.junctionById(this.selectedJunctionId); if (!junction) return;
      const [approachIndex, laneIndex] = target.dataset.junctionLane.split(':').map(Number);
      if (!Number.isInteger(approachIndex) || !Number.isInteger(laneIndex)) return;
      const ai = approachIndex as number, li = laneIndex as number;
      const approach = junction.approaches[ai]!;
      if (!approach) return;
      const plans = junction.approaches.map(item => [...(item.laneMovements ?? Array.from({ length: item.laneCount }, () => 'all' as LaneMovement))]);
      plans[ai]![li] = target.value as LaneMovement;
      const before = cloneProject(this.project);
      applyJunctionLanePlans(this.project, junction, plans);
      this.record(before); this.updateAll(); return;
    }
    if (target.dataset.junctionRadius !== undefined) {
      const junction = this.junctionById(this.selectedJunctionId); if (!junction) return;
      const before = cloneProject(this.project);
      resizeJunction(this.project, junction, Number(target.value));
      refreshJunctionFacilities(this.project, junction);
      this.record(before); this.updateAll(); return;
    }
    if (target.dataset.junctionSignal !== undefined) {
      const junction = this.junctionById(this.selectedJunctionId); if (!junction) return;
      const before = cloneProject(this.project);
      junction.signalized = (target as HTMLInputElement).checked;
      syncJunctionSignals(this.project, junction);
      this.record(before); this.updateAll(); return;
    }
    if (target.dataset.crossingKind !== undefined) {
      const crossing = this.crossingById(this.selectedCrossingId); if (!crossing) return;
      const before = cloneProject(this.project);
      crossing.kind = target.value as RoadCrossing['kind'];
      if (crossing.kind === 'bridge') { crossing.relation = 'a-over'; crossing.clearance = 8; }
      else if (crossing.kind === 'tunnel' || crossing.kind === 'culvert') { crossing.relation = 'a-under'; crossing.clearance = crossing.kind === 'tunnel' ? 6 : 3.5; }
      else if (crossing.kind === 'same-level') crossing.relation = 'same';
      else if (crossing.kind === 'agent') crossing.relation = 'agent';
      this.refreshInfrastructure(new Set([crossing.roadA, crossing.roadB]));
      this.record(before); this.updateAll();
    }
  }

  private onInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    if (target.id === 'cb-project-name') { this.project.name = target.value.trim() || '未命名城市'; this.markDirty(); this.updateStatus(); }
    if (target.dataset.namingName !== undefined && this.naming) this.naming.name = target.value;
  }

  private onSubmit(event: SubmitEvent): void {
    const form = event.target as HTMLFormElement;
    event.preventDefault();
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    const number = (name: string) => { const raw = String(data.get(name) ?? '').trim(); if (!raw) return undefined; const value = Number(raw); return Number.isFinite(value) ? value : undefined; };
    const road = this.selectedRoad();
    const kind = form.dataset.form;
    if (kind === 'crossing-settings') {
      const crossing = this.crossingById(form.dataset.id); if (!crossing) return;
      const before = cloneProject(this.project);
      crossing.clearance = Math.max(0, Math.min(30, number('clearance') ?? crossing.clearance));
      this.record(before); this.updateAll(); this.toast('交叉参数已更新。'); return;
    }
    const object = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
    if (kind === 'object-main' && object) {
      const before = cloneProject(this.project);
      object.name = text('name') || object.name;
      object.note = text('note');
      if (object.type === 'river') {
        object.width = Math.max(2, Math.min(200, number('width') ?? object.width ?? 18));
        object.smooth = text('smooth') !== 'no';
        if (object.smooth === false && object.geometry.points.length > 2) { /* keep points; renderer switches to polyline */ }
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
      if (object.type === 'river') rebuildWaterCrossings(this.project, new Set([object.id]));
      this.record(before); this.updateAll(); this.toast('对象设计信息已更新。'); return;
    }
    if (kind === 'river-width' && object) {
      const t = Math.max(0, Math.min(100, number('t') ?? 50)) / 100;
      const width = Math.max(2, Math.min(200, number('width') ?? object.width ?? 18));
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
    if (!road) return;
    if (kind === 'road-constraint') {
      const note = text('note');
      if (!note) { this.toast('请填写约束说明。', true); return; }
      const before = cloneProject(this.project);
      road.constraints ??= [];
      road.constraints.push({ id: this.uid('constraint'), kind: text('kind') as SpatialConstraint['kind'], note });
      this.record(before); this.updateAll(); return;
    }
    if (kind === 'road-main') {
      const before = cloneProject(this.project);
      road.name = text('name') || road.name; road.presetId = (text('preset') || road.presetId) as RoadPresetId;
      road.speedLimit = Math.max(5, Math.min(160, number('speed') ?? road.speedLimit));
      road.lanes = Math.max(1, Math.min(12, Math.round(number('lanes') ?? laneCountOf(road))));
      road.laneWidth = Math.max(2.4, Math.min(5, number('laneWidth') ?? laneWidthOf(road)));
      if (text('travelDirection')) road.travelDirection = text('travelDirection') as RoadPath['travelDirection'];
      if (text('medianType')) road.medianType = text('medianType') as MedianType;
      if (number('medianWidth') !== undefined) road.medianWidth = Math.max(0, Math.min(12, number('medianWidth')!));
      this.refreshInfrastructure(new Set([road.id]));
      this.record(before); this.updateAll(); this.toast('道路属性已更新。'); return;
    }
    if (kind === 'name-range') {
      const start = Math.max(0, Math.min(100, number('start') ?? 0)) / 100, end = Math.max(0, Math.min(100, number('end') ?? 100)) / 100;
      const name = text('name');
      if (!name || end - start < 0.01) { this.toast('请输入有效范围与名称。', true); return; }
      const before = cloneProject(this.project);
      road.nameRanges = road.nameRanges.filter(range => range.end <= Math.min(start, end) || range.start >= Math.max(start, end));
      road.nameRanges.push({ id: this.uid('name'), start: Math.min(start, end), end: Math.max(start, end), name });
      this.record(before); this.updateAll(); this.toast('已添加命名区段。'); return;
    }
    if (kind === 'speed-range') {
      const start = Math.max(0, Math.min(100, number('start') ?? 0)) / 100, end = Math.max(0, Math.min(100, number('end') ?? 100)) / 100;
      const speed = Math.max(5, Math.min(160, number('speed') ?? road.speedLimit));
      if (end - start < 0.01) { this.toast('区段范围无效。', true); return; }
      const before = cloneProject(this.project);
      road.speedRanges = road.speedRanges.filter(range => range.end <= Math.min(start, end) || range.start >= Math.max(start, end));
      road.speedRanges.push({ id: this.uid('speed'), start: Math.min(start, end), end: Math.max(start, end), speed });
      this.record(before); this.updateAll(); this.toast('已添加限速区段。'); return;
    }
    if (kind === 'elevation-key') {
      const t = Math.max(0, Math.min(100, number('t') ?? 50)) / 100, y = number('y') ?? 0;
      const before = cloneProject(this.project);
      road.elevationKeys = road.elevationKeys.filter(key => Math.abs(key.t - t) > 0.01);
      road.elevationKeys.push({ id: this.uid('elev'), t, y });
      this.record(before); this.updateAll(); this.toast('已添加高程控制点。');
    }
  }

  private setSelectedNodeMode(mode: 'corner' | 'smooth'): void {
    if (!this.selectedNodeKeys.length && this.selectedRoadId && this.selectedNode !== undefined) this.selectedNodeKeys = [{ roadId: this.selectedRoadId, index: this.selectedNode }];
    if (!this.selectedNodeKeys.length) { this.toast('请先选择节点。', true); return; }
    const before = cloneProject(this.project);
    for (const key of this.selectedNodeKeys) {
      const control = this.project.roads.find(road => road.id === key.roadId)?.controls[key.index];
      if (control) control.mode = mode;
    }
    this.record(before); this.refreshInfrastructure(new Set(this.selectedNodeKeys.map(key => key.roadId))); this.updateAll();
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
    }
    this.selectedCrossingId = undefined; this.selectedJunctionId = undefined; this.selectedMarkingId = undefined;
    this.selectedSignalId = undefined; this.selectedLightId = undefined;
    this.renderInspector(); this.updateRender();
    const count = this.selectedRoadIds.size + this.selectedObjectIds.size + this.selectedNodeKeys.length;
    if (count) this.toast(`已框选 ${this.selectedRoadIds.size} 条道路、${this.selectedObjectIds.size} 个城市对象${this.selectedNodeKeys.length ? `、${this.selectedNodeKeys.length} 个节点` : ''}。`);
  }

  private deleteSelection(): void {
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
    const before = cloneProject(this.project);
    const keys = [...this.selectedNodeKeys].sort((a, b) => b.index - a.index);
    for (const key of keys) {
      const road = this.project.roads.find(item => item.id === key.roadId);
      if (road && road.controls.length > 2) road.controls.splice(key.index, 1);
    }
    this.selectedNodeKeys = []; this.selectedNode = undefined;
    this.record(before); this.updateAll(); this.toast('已删除选中节点。');
  }

  private deleteSelectedRoads(): void {
    const ids = new Set(this.selectedRoadIds);
    const before = cloneProject(this.project);
    const affected = new Set<string>();
    for (const crossing of this.project.crossings) {
      if (ids.has(crossing.roadA)) affected.add(crossing.roadB);
      if (ids.has(crossing.roadB)) affected.add(crossing.roadA);
    }
    this.project.roads = this.project.roads.filter(road => !ids.has(road.id));
    this.project.connections = this.project.connections.filter(item => !ids.has(item.fromRoadId) && !ids.has(item.toRoadId));
    this.project.crossings = this.project.crossings.filter(item => !ids.has(item.roadA) && !ids.has(item.roadB));
    const removedJunctionIds = new Set(this.project.junctions.filter(junction => junction.roadIds.some(id => ids.has(id))).map(junction => junction.id));
    this.project.junctions = this.project.junctions.filter(junction => !junction.roadIds.some(id => ids.has(id)));
    if (removedJunctionIds.size) {
      this.project.markings = this.project.markings.filter(marking => !marking.junctionId || !removedJunctionIds.has(marking.junctionId));
      this.project.signals = this.project.signals.filter(signal => !removedJunctionIds.has(signal.junctionId));
      this.project.streetlights = this.project.streetlights.filter(light => !light.junctionId || !removedJunctionIds.has(light.junctionId));
    }
    this.project.markings = this.project.markings.filter(marking => !marking.roadId || !ids.has(marking.roadId));
    this.project.signals = this.project.signals.filter(signal => !ids.has(signal.roadId));
    this.project.streetlights = this.project.streetlights.filter(light => !light.roadId || !ids.has(light.roadId));
    this.project.engineering = this.project.engineering.filter(work => !ids.has(work.roadId));
    for (const id of ids) removeRoadAutoFeatures(this.project, id);
    if (affected.size) { rebuildJunctions(this.project, affected); rebuildEngineering(this.project, affected); }
    rebuildWaterCrossings(this.project);
    this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNode = undefined; this.selectedNodeKeys = [];
    this.record(before); this.updateAll(); this.toast(`已删除 ${ids.size} 条道路。`);
  }
  private deleteSelectedNode(): void {
    const road = this.selectedRoad(); if (!road || this.selectedNode === undefined) return;
    if (road.controls.length <= 2) { this.toast('道路至少保留两个控制点。', true); return; }
    const before = cloneProject(this.project); road.controls.splice(this.selectedNode, 1); this.selectedNode = undefined;
    this.record(before); this.refreshCrossings(road.id);
    const affected = new Set<string>([road.id]);
    for (const crossing of this.project.crossings) if (crossing.roadA === road.id) affected.add(crossing.roadB); else if (crossing.roadB === road.id) affected.add(crossing.roadA);
    this.refreshInfrastructure(affected); this.updateAll(); this.toast('已删除节点。');
  }
  private deleteSelectedRoad(): void {
    const road = this.selectedRoad(); if (!road) return;
    const before = cloneProject(this.project);
    const affected = new Set<string>();
    for (const crossing of this.project.crossings) {
      if (crossing.roadA === road.id) affected.add(crossing.roadB);
      if (crossing.roadB === road.id) affected.add(crossing.roadA);
    }
    this.project.roads = this.project.roads.filter(item => item.id !== road.id);
    this.project.connections = this.project.connections.filter(item => item.fromRoadId !== road.id && item.toRoadId !== road.id);
    this.project.crossings = this.project.crossings.filter(item => item.roadA !== road.id && item.roadB !== road.id);
    const removedJunctions = new Set(this.project.junctions.filter(junction => junction.roadIds.includes(road.id)).map(junction => junction.id));
    this.project.junctions = this.project.junctions.filter(junction => !junction.roadIds.includes(road.id));
    if (removedJunctions.size) {
      this.project.markings = this.project.markings.filter(marking => !marking.junctionId || !removedJunctions.has(marking.junctionId));
      this.project.signals = this.project.signals.filter(signal => !removedJunctions.has(signal.junctionId));
      this.project.streetlights = this.project.streetlights.filter(light => !light.junctionId || !removedJunctions.has(light.junctionId));
    }
    removeRoadAutoFeatures(this.project, road.id);
    this.project.markings = this.project.markings.filter(marking => marking.roadId !== road.id);
    this.project.signals = this.project.signals.filter(signal => signal.roadId !== road.id);
    this.project.streetlights = this.project.streetlights.filter(light => light.roadId !== road.id);
    this.project.engineering = this.project.engineering.filter(work => work.roadId !== road.id);
    if (affected.size) { rebuildJunctions(this.project, affected); rebuildEngineering(this.project, affected); }
    rebuildWaterCrossings(this.project);
    this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNode = undefined; this.selectedNodeKeys = []; this.selectedCrossingId = undefined; this.naming = undefined;
    this.record(before); this.updateAll(); this.toast('道路已删除，可撤销。');
  }
  private duplicateSelectedRoad(): void {
    const road = this.selectedRoad(); if (!road) return;
    const before = cloneProject(this.project);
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
    if (whole) { road.name = name; road.nameRanges = []; }
    else {
      const start = Math.min(this.naming.start, this.naming.end), end = Math.max(this.naming.start, this.naming.end);
      road.nameRanges = road.nameRanges.filter(range => range.end <= start || range.start >= end);
      road.nameRanges.push({ id: this.uid('name'), start, end, name });
    }
    this.naming = undefined; this.tool = 'select'; this.record(before); this.updateAll();
    this.toast(whole ? '已更新整条道路名称。' : '已更新命名范围。');
  }
  private deleteNameRange(id: string): void { const road = this.selectedRoad(); if (!road) return; const before = cloneProject(this.project); road.nameRanges = road.nameRanges.filter(range => range.id !== id); this.record(before); this.updateAll(); }
  private deleteSpeedRange(id: string): void { const road = this.selectedRoad(); if (!road) return; const before = cloneProject(this.project); road.speedRanges = road.speedRanges.filter(range => range.id !== id); this.record(before); this.updateAll(); }
  private deleteElevationKey(id: string): void { const road = this.selectedRoad(); if (!road) return; const before = cloneProject(this.project); road.elevationKeys = road.elevationKeys.filter(key => key.id !== id); this.record(before); this.updateAll(); }
  private setCrossingRelation(relation: VerticalRelation): void {
    const crossing = this.crossingById(this.selectedCrossingId); if (!crossing) return;
    const before = cloneProject(this.project);
    crossing.relation = relation;
    crossing.kind = relation === 'same' ? 'same-level' : relation === 'agent' ? 'agent' : relation.endsWith('under') ? 'underpass' : 'overpass';
    const affected = new Set<string>([crossing.roadA, crossing.roadB]);
    this.refreshInfrastructure(affected);
    this.record(before); this.updateAll(); this.toast('高程关系已更新。');
  }
  private confirmPendingConnection(): void {
    const pending = this.pendingConnection; if (!pending) return;
    if (!this.project.roads.some(road => road.id === pending.to.roadId)) { this.pendingConnection = undefined; this.updatePendingBar(); return; }
    const exists = this.project.connections.some(item =>
      (item.fromRoadId === pending.from.roadId && item.fromEnd === pending.from.end && item.toRoadId === pending.to.roadId && item.toEnd === pending.to.end)
      || (item.toRoadId === pending.from.roadId && item.toEnd === pending.from.end && item.fromRoadId === pending.to.roadId && item.fromEnd === pending.to.end));
    if (!exists) {
      const before = cloneProject(this.project);
      this.project.connections.push({ id: this.uid('connection'), fromRoadId: pending.from.roadId, fromEnd: pending.from.end, toRoadId: pending.to.roadId, toEnd: pending.to.end, explicit: true });
      this.record(before);
    }
    this.pendingConnection = undefined; this.updatePendingBar(); this.updateAll(); this.toast('已建立道路连接。');
  }

  private resetJunctionLanes(): void {
    const junction = this.junctionById(this.selectedJunctionId);
    if (!junction) return;
    const before = cloneProject(this.project);
    resetJunctionLanePlans(this.project, junction);
    this.record(before); this.updateAll();
    this.toast('已恢复默认进口车道配置。');
  }

  private regenerateJunction(restore: boolean): void {    const junction = this.junctionById(this.selectedJunctionId);
    if (!junction) return;
    if (junction.agentTask && !restore) { this.toast('该路口已交给 Agent；请先取消标记或恢复自动。', true); return; }
    if (!restore && junction.source === 'manual') {
      const beforeManual = cloneProject(this.project);
      refreshJunctionFacilities(this.project, junction);
      this.record(beforeManual); this.updateAll();
      this.toast('已重新生成自动设施，路口范围和人工标线保留。'); return;
    }
    const before = cloneProject(this.project);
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
    const crossing = this.crossingById(this.selectedCrossingId);
    if (!crossing) return;
    const works = this.project.engineering.filter(work => work.crossingId === crossing.id);
    if (!works.length) { this.toast('这个交叉没有桥隧工程。'); return; }
    const before = cloneProject(this.project);
    const next = !works.every(work => work.agentTask);
    for (const work of works) { work.agentTask = next; work.source = next ? 'agent' : 'auto'; work.locked = next; }
    this.record(before); this.updateAll();
    this.toast(next ? '桥隧工程已整体交给 Agent。' : '已取消桥隧 Agent 标记。');
  }

  private toggleJunctionAgent(): void {    const junction = this.junctionById(this.selectedJunctionId);
    if (!junction) return;
    const before = cloneProject(this.project);
    junction.agentTask = !junction.agentTask;
    junction.locked = junction.agentTask;
    junction.source = junction.agentTask ? 'agent' : 'auto';
    if (junction.agentTask) junction.note = `整体交给 Agent：${junction.roadIds.map(id => this.roadName(id)).join(' / ')}；保留当前 ${junction.laneConnections.length} 条车道连接。`;
    else junction.note = undefined;
    this.record(before); this.updateAll();
    this.toast(junction.agentTask ? '已整体标记为 Agent 工程。' : '已取消 Agent 标记。');
  }

  private addMarking(): void {
    const junction = this.junctionById(this.selectedJunctionId);
    if (!junction) return;
    const before = cloneProject(this.project);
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
    const before = cloneProject(this.project);
    if (kind === 'marking') { const item = this.project.markings.find(value => value.id === this.selectedMarkingId); if (!item) return; item.heading += delta; item.source = 'manual'; }
    if (kind === 'signal') { const item = this.project.signals.find(value => value.id === this.selectedSignalId); if (!item) return; item.heading += delta; item.source = 'manual'; }
    if (kind === 'light') { const item = this.project.streetlights.find(value => value.id === this.selectedLightId); if (!item) return; item.heading += delta; item.source = 'manual'; }
    this.record(before); this.updateAll();
  }

  private deleteFacility(kind: 'marking' | 'signal' | 'light'): void {
    const before = cloneProject(this.project);
    if (kind === 'marking') { this.project.markings = this.project.markings.filter(value => value.id !== this.selectedMarkingId); this.selectedMarkingId = undefined; }
    if (kind === 'signal') { this.project.signals = this.project.signals.filter(value => value.id !== this.selectedSignalId); this.selectedSignalId = undefined; }
    if (kind === 'light') { this.project.streetlights = this.project.streetlights.filter(value => value.id !== this.selectedLightId); this.selectedLightId = undefined; }
    this.record(before); this.updateAll();
  }

  private toggleSignalGroup(): void {
    const signal = this.project.signals.find(value => value.id === this.selectedSignalId);
    if (!signal) return;
    const before = cloneProject(this.project);
    signal.group = signal.group === 'A' ? 'B' : 'A'; signal.source = 'manual';
    this.record(before); this.updateAll();
  }

  private setRoadLights(side: 'left' | 'right' | 'both'): void {
    const road = this.selectedRoad();
    if (!road) return;
    const before = cloneProject(this.project);
    regenerateRoadLights(this.project, road, road.lightSpacing ?? 45, side);
    this.record(before); this.updateAll();
    this.toast(`已按${side === 'both' ? '两侧' : side === 'left' ? '左侧' : '右侧'}重新布设路灯。`);
  }

  private clearRoadLights(): void {
    const road = this.selectedRoad();
    if (!road) return;
    const before = cloneProject(this.project);
    this.project.streetlights = this.project.streetlights.filter(light => !(light.roadId === road.id && light.source === 'auto'));
    this.record(before); this.updateAll();
  }

  private renderInspector(): void {
    const inspector = this.q<HTMLElement>('#cb-inspector');
    const open = !!this.selectedRoadId || !!this.selectedCrossingId || !!this.selectedJunctionId || !!this.selectedMarkingId || !!this.selectedSignalId || !!this.selectedLightId || !!this.selectedObjectId || !!this.naming || this.tool === 'draw' || !!this.extend || !!this.objectMode;
    this.root.querySelector('.cb-app')?.classList.toggle('inspector-collapsed', !open);
    const object = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
    if (object) { inspector.innerHTML = this.objectPanel(object); return; }
    if (this.selectedMarkingId) { const marking = this.project.markings.find(item => item.id === this.selectedMarkingId); if (marking) { inspector.innerHTML = this.markingPanel(marking); return; } }
    if (this.selectedSignalId) { const signal = this.project.signals.find(item => item.id === this.selectedSignalId); if (signal) { inspector.innerHTML = this.signalPanel(signal); return; } }
    if (this.selectedLightId) { const light = this.project.streetlights.find(item => item.id === this.selectedLightId); if (light) { inspector.innerHTML = this.streetlightPanel(light); return; } }
    const junction = this.junctionById(this.selectedJunctionId);
    if (junction) { inspector.innerHTML = this.junctionPanel(junction); return; }
    if (this.naming) { inspector.innerHTML = this.namingPanel(); return; }
    const crossing = this.crossingById(this.selectedCrossingId);
    if (crossing) { inspector.innerHTML = this.crossingPanel(crossing); return; }
    const road = this.selectedRoad();
    if (road) { inspector.innerHTML = this.roadPanel(road); return; }
    inspector.innerHTML = this.defaultPanel();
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
    const typeLabel = object.type === 'river' ? '河流' : object.type === 'terrain' ? '山体/地形' : object.type === 'building' ? '建筑' : object.type === 'landmark' ? '地标' : object.type === 'public' ? '公共空间' : '自定义对象';
    return `<h1>${esc(object.name)}</h1><p class="cb-subtitle">${typeLabel} · ${object.locked ? '已锁定' : '可调整'} · ${sourceLabel(object.source)}</p>
      <div class="cb-chips"><span class="cb-chip blue">${object.status === 'draft' ? '草稿' : object.status === 'agent-pending' ? '等待 Agent' : object.status === 'agent-result' ? 'Agent 结果' : '已确认'}</span><span class="cb-chip">${object.type === 'river' ? `${length.toFixed(0)} m` : area > 0 ? `${(area / 10000).toFixed(2)} ha` : '点对象'}</span><span class="cb-chip">${object.constraints.length} 约束</span><span class="cb-chip">${object.agentTaskIds.length} 任务</span></div>
      <form class="cb-card" data-form="object-main" data-id="${esc(object.id)}">
        <h3>设计意图</h3>
        <div class="cb-form"><label>名称</label><input name="name" value="${esc(object.name)}"><label>备注</label><textarea name="note" rows="3" placeholder="例如：这里需要明显起伏的山体，边缘过渡到城市平原，保留山谷并允许道路穿越。">${esc(object.note)}</textarea></div>
        ${object.type === 'river' ? `<div class="cb-form"><label>河流宽度 m</label><input name="width" type="number" min="2" max="200" step="1" value="${object.width ?? 18}"><label>曲线</label><select name="smooth"><option value="yes" ${object.smooth ? 'selected' : ''}>平滑曲线</option><option value="no" ${!object.smooth ? 'selected' : ''}>折线</option></select></div>` : ''}
        ${object.type === 'terrain' ? `<div class="cb-form"><label>地形类型</label><select name="terrainType"><option value="hill" ${object.terrainType === 'hill' ? 'selected' : ''}>丘陵</option><option value="mountain" ${object.terrainType === 'mountain' ? 'selected' : ''}>山体</option><option value="ridge" ${object.terrainType === 'ridge' ? 'selected' : ''}>山脊</option><option value="valley" ${object.terrainType === 'valley' ? 'selected' : ''}>山谷</option><option value="special" ${object.terrainType === 'special' ? 'selected' : ''}>特殊地形</option></select></div>` : ''}
        ${object.type === 'building' ? `<div class="cb-form"><label>建筑类型</label><input name="buildingType" value="${esc(object.buildingType ?? '')}" placeholder="住宅 / 商业 / 办公"><label>规模</label><select name="scaleHint"><option value="small" ${object.scaleHint === 'small' ? 'selected' : ''}>小</option><option value="medium" ${object.scaleHint === 'medium' ? 'selected' : ''}>中</option><option value="large" ${object.scaleHint === 'large' ? 'selected' : ''}>大</option></select><label>高度</label><select name="heightHint"><option value="low" ${object.heightHint === 'low' ? 'selected' : ''}>低层</option><option value="medium" ${object.heightHint === 'medium' ? 'selected' : ''}>多层</option><option value="high" ${object.heightHint === 'high' ? 'selected' : ''}>高层</option></select><label>风格</label><input name="style" value="${esc(object.style ?? '')}" placeholder="现代 / 传统 / 地标"></div>` : ''}
        <div class="cb-form"><label>特殊要求</label><textarea name="requirements" rows="2" placeholder="退界、沿街商业、广场、天际线等">${esc(object.requirements ?? '')}</textarea></div>
        <div class="cb-actions-row"><button class="primary" type="submit">应用</button><button type="button" data-action="object-task">生成 Agent 任务</button><button type="button" data-action="object-lock">${object.locked ? '解锁' : '锁定'}</button><button type="button" class="danger" data-action="object-delete">删除</button></div>
        <p class="cb-hint">中心 X ${center.x.toFixed(1)} / Z ${center.z.toFixed(1)}。锁定后 Agent 任务不得修改该对象。</p>
      </form>
      ${object.type === 'river' ? `<section class="cb-card"><h3>局部宽度</h3>${(object.widthProfile ?? []).length ? `<div class="cb-list">${object.widthProfile!.map(point => `<div class="cb-row"><span class="cb-level">${Math.round(point.t * 100)}</span><div><strong>${point.width.toFixed(1)} m</strong><small>位置 ${Math.round(point.t * 100)}%</small></div><button class="danger" data-action="river-width-delete" data-t="${point.t}">删</button></div>`).join('')}</div>` : '<p class="cb-hint">未设置局部宽度时使用整体宽度。</p>'}<form data-form="river-width" data-id="${esc(object.id)}"><div class="cb-form"><label>位置%</label><input name="t" type="number" min="0" max="100" value="50"><label>宽度 m</label><input name="width" type="number" min="2" max="200" value="${object.width ?? 18}"></div><div class="cb-actions-row"><button type="submit">添加宽度变化</button><button type="button" data-action="river-extend">延伸河流</button><button type="button" data-action="river-branch">创建分支</button></div></form></section>` : ''}
      <section class="cb-card"><h3>空间约束</h3>${object.constraints.length ? `<div class="cb-list">${object.constraints.map(constraint => `<div class="cb-row"><span class="cb-level">${constraint.kind === 'must-keep' ? '保' : constraint.kind === 'no-intrusion' ? '禁' : constraint.kind === 'avoid' ? '避' : '调'}</span><div><strong>${constraintKindLabel(constraint.kind)}</strong><small>${esc(constraint.note)}</small></div><button class="danger" data-action="constraint-delete" data-id="${esc(constraint.id)}">删</button></div>`).join('')}</div>` : '<p class="cb-hint">记录必须保留、不允许侵入、尽量避开或可以调整的关系。</p>'}<form data-form="constraint" data-id="${esc(object.id)}"><div class="cb-form"><label>类型</label><select name="kind"><option value="must-keep">必须保留</option><option value="no-intrusion">不允许侵入</option><option value="avoid">尽量避开</option><option value="adjustable">可以适当调整</option></select><label>关联对象 ID</label><input name="targetId" placeholder="可选"><label>说明</label><input name="note" placeholder="例如：不得侵入主干路红线"></div><div class="cb-actions-row"><button type="submit">添加约束</button></div></form></section>`;
  }

  private cycleJunctionLane(value: string): void {
    const junction = this.junctionById(this.selectedJunctionId); if (!junction) return;
    const [approachIndex, laneIndex] = value.split(':').map(Number);
    if (!Number.isInteger(approachIndex) || !Number.isInteger(laneIndex)) return;
    const ai = approachIndex as number, li = laneIndex as number;
    const approach = junction.approaches[ai]!; if (!approach) return;
    const order: LaneMovement[] = ['straight', 'left', 'left-straight', 'right', 'straight-right', 'uturn', 'all'];
    const current = approach.laneMovements?.[li] ?? 'all';
    const next = order[(order.indexOf(current) + 1) % order.length]!;
    const plans = junction.approaches.map(item => [...(item.laneMovements ?? Array.from({ length: item.laneCount }, () => 'all' as LaneMovement))]);
    plans[ai]![li] = next;
    const before = cloneProject(this.project);
    applyJunctionLanePlans(this.project, junction, plans);
    this.record(before); this.updateAll();
  }

  private adjustRoadSetting(field: string, delta: number): void {
    const road = this.selectedRoad(); if (!road) return;
    const before = cloneProject(this.project);
    if (field === 'lanes') road.lanes = Math.max(1, Math.min(12, laneCountOf(road) + delta));
    else if (field === 'laneWidth') road.laneWidth = Math.max(2.4, Math.min(5, Number((laneWidthOf(road) + delta).toFixed(1))));
    else if (field === 'medianWidth') road.medianWidth = Math.max(0, Math.min(12, Number((medianWidthOf(road) + delta).toFixed(1))));
    this.refreshInfrastructure(new Set([road.id]));
    this.record(before); this.updateAll();
  }

  private setRoadDirection(direction: NonNullable<RoadPath['travelDirection']>): void {
    const road = this.selectedRoad(); if (!road) return;
    const before = cloneProject(this.project);
    road.travelDirection = direction;
    this.refreshInfrastructure(new Set([road.id]));
    this.record(before); this.updateAll();
  }

  private setRoadMedian(medianType: MedianType): void {
    const road = this.selectedRoad(); if (!road) return;
    const before = cloneProject(this.project);
    road.medianType = medianType;
    if (medianType === 'none') road.medianWidth = 0;
    else if (medianWidthOf(road) <= 0) road.medianWidth = ROAD_PRESETS[road.presetId].median || 1;
    this.refreshInfrastructure(new Set([road.id]));
    this.record(before); this.updateAll();
  }

  private toggleRoadLock(): void {
    const road = this.selectedRoad(); if (!road) return;
    const before = cloneProject(this.project);
    road.locked = !road.locked;
    this.record(before); this.updateAll();
    this.toast(road.locked ? '道路已锁定，Agent 任务不得修改。' : '道路已解锁。');
  }

  private deleteRoadConstraint(id: string): void {
    const road = this.selectedRoad(); if (!road) return;
    const before = cloneProject(this.project);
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
    if (object.type === 'river') { rebuildWaterCrossings(this.project, new Set([object.id])); }
    this.selectedObjectId = undefined; this.selectedObjectIds.delete(object.id);
    this.record(before); this.updateAll();
    this.toast('对象已删除，可撤销。');
  }

  private startRiverExtend(): void {
    const object = this.project.cityObjects.find(item => item.id === this.selectedObjectId);
    if (!object || object.type !== 'river') return;
    this.objectExtendId = object.id;
    this.startObjectTool('river');
    this.objectExtendId = object.id;
    this.toast('从河流端点附近继续绘制中心线，Enter 合并到当前河流。');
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

  private openObjectList(): void {    const rows = this.project.cityObjects.length ? this.project.cityObjects.map(object => {
      const type = object.type === 'river' ? '河流' : object.type === 'terrain' ? '地形' : object.type === 'building' ? '建筑' : object.type === 'landmark' ? '地标' : object.type === 'public' ? '公共空间' : '自定义';
      return `<div class="cb-project-row"><div><strong>${esc(object.name)}</strong><small>${type} · ${object.locked ? '锁定' : '可调整'} · ${object.source === 'agent' ? 'Agent' : '用户'}</small></div><button data-action="object-focus" data-id="${esc(object.id)}">定位</button></div>`;
    }).join('') : '<p class="cb-empty">还没有城市对象。</p>';
    this.showModal('城市对象', rows);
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
    if (primary) type = primary.type === 'river' ? 'river' : primary.type === 'terrain' ? 'terrain' : primary.type === 'building' ? 'building' : primary.type === 'landmark' ? 'landmark' : primary.type === 'public' ? 'public-space' : 'custom';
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

  private deleteTask(taskId: string): void {
    this.project.agentTasks = this.project.agentTasks.filter(task => task.id !== taskId);
    this.project.agentResults = this.project.agentResults.filter(result => result.taskId !== taskId);
    this.persistOnly(); this.openTaskPanel();
  }

  private refreshTaskVersion(taskId: string): void {
    const task = this.project.agentTasks.find(item => item.id === taskId);
    if (!task) return;
    task.planRevision = this.project.revision; task.status = 'draft'; task.updatedAt = new Date().toISOString();
    this.persistOnly(); this.openTaskPanel();
    this.toast('任务已更新到当前 CityPlan 版本。');
  }

  private junctionPanel(junction: Junction): string {
    const roads = junction.roadIds.map(id => this.roadName(id)).join(' / ');
    const lanes = junction.laneConnections.reduce((counts, connection) => { counts[connection.movement] = (counts[connection.movement] ?? 0) + 1; return counts; }, {} as Record<string, number>);
    const signals = this.project.signals.filter(signal => signal.junctionId === junction.id).length;
    const lights = this.project.streetlights.filter(light => light.junctionId === junction.id).length;
    const markings = this.project.markings.filter(marking => marking.junctionId === junction.id).length;
    const source = junction.agentTask ? '待 Agent' : junction.source === 'manual' ? '人工调整' : '自动生成';
    return `<h1>路口 · ${junctionTypeLabel(junction.type)}</h1><p class="cb-subtitle">${esc(roads)}</p>
      <div class="cb-chips"><span class="cb-chip blue">${source}</span><span class="cb-chip">${junction.laneConnections.length} 车道连接</span><span class="cb-chip">${markings} 标线</span><span class="cb-chip ${signals ? 'green' : ''}">${signals ? `${signals} 信号灯` : '无信号灯'}</span><span class="cb-chip">${lights} 路灯</span></div>
      <section class="cb-card"><h3>路口范围</h3><input class="cb-range" data-junction-radius type="range" min="8" max="60" step="1" value="${junction.radius.toFixed(0)}"><div class="cb-actions-row"><span class="cb-hint">半径 ${junction.radius.toFixed(1)} m · 拖动地图上的圆点也可调整</span></div><label class="cb-check"><input type="checkbox" data-junction-signal ${junction.signalized ? 'checked' : ''}> 需要信号控制</label><p class="cb-hint">拖动停止线、人行横道、信号灯或路灯可调整；Shift+拖动可旋转。人工调整会在重新生成时保留。</p></section>
      <section class="cb-card"><h3>进口车道配置</h3>${junction.approaches.map((approach, approachIndex) => {
        const road = this.project.roads.find(item => item.id === approach.roadId);
        const movements = approach.laneMovements ?? [];
        return `<div class="cb-lane-approach"><strong>${esc(road?.name ?? approach.roadId)} · ${Math.round(approach.heading * 180 / Math.PI)}° · ${approach.laneCount} 车道</strong><div class="cb-lane-choices">${Array.from({ length: approach.laneCount }, (_, laneIndex) => {
          const movement = movements[laneIndex] ?? 'all';
          return `<button type="button" class="cb-lane-chip" data-junction-lane-cycle="${approachIndex}:${laneIndex}" title="点击循环切换车道功能"><b>${laneMovementGlyph(movement)}</b><small>${laneMovementLabel(movement)}</small></button>`;
        }).join('')}</div></div>`;
      }).join('')}<div class="cb-actions-row"><button data-action="junction-lanes-reset">恢复默认车道配置</button></div><p class="cb-hint">每个进口道的每一条车道可设置左转、直行、右转、掉头或复合功能；默认按车道数生成。</p></section>
      <section class="cb-card"><h3>车道连接</h3><div class="cb-chips">${Object.entries(lanes).map(([movement, count]) => `<span class="cb-chip">${movementLabel(movement as Movement)} ${count}</span>`).join('') || '<span class="cb-hint">暂无连接</span>'}</div><p class="cb-hint">系统按进口道和道路方向自动生成基础直行、左转、右转关系；复杂进口道会标记为待 Agent。</p></section>
      <section class="cb-card"><h3>编辑</h3><div class="cb-actions-row"><button class="primary" data-action="junction-regenerate">重新生成</button><button data-action="junction-restore">恢复自动</button><button data-action="junction-add-marking">添加标线</button><button data-action="junction-lock">${junction.locked ? '解锁' : '锁定'}</button></div><div class="cb-actions-row"><button data-action="junction-agent" class="${junction.agentTask ? 'danger' : ''}">${junction.agentTask ? '取消 Agent 标记' : '整体交给 Agent'}</button></div>${junction.agentTask ? `<p class="cb-hint hot">${esc(junction.note ?? '已标记为 Agent 工程；重新生成不会覆盖人工调整。')}</p>` : ''}</section>`;
  }

  private markingPanel(marking: Marking): string {
    return `<h1>${markingKindLabel(marking.kind)}</h1><p class="cb-subtitle">${marking.junctionId ? '路口标线' : '道路标线'} · ${sourceLabel(marking.source)}</p>
      <div class="cb-chips"><span class="cb-chip">${marking.kind}</span><span class="cb-chip">${marking.length.toFixed(1)} × ${marking.width.toFixed(1)} m</span></div>
      <section class="cb-card"><h3>调整</h3><p class="cb-hint">拖动标线移动；Shift+拖动旋转。旋转按钮每次 15°。</p><div class="cb-actions-row"><button data-action="marking-rotate-left">↶ 旋转</button><button data-action="marking-rotate-right">↷ 旋转</button><button class="danger" data-action="marking-delete">删除</button></div></section>`;
  }

  private signalPanel(signal: TrafficSignal): string {
    return `<h1>信号灯</h1><p class="cb-subtitle">${this.roadName(signal.roadId)} 进口 · ${sourceLabel(signal.source)}</p>
      <div class="cb-chips"><span class="cb-chip blue">信号组 ${signal.group}</span><span class="cb-chip">${fmt(signal.heading * 180 / Math.PI, 0)}°</span></div>
      <section class="cb-card"><h3>调整</h3><p class="cb-hint">拖动移动；Shift+拖动旋转。可切换信号组，或删除后重新生成路口。</p><div class="cb-actions-row"><button data-action="signal-rotate-left">↶ 旋转</button><button data-action="signal-rotate-right">↷ 旋转</button><button data-action="signal-toggle-group">切换组 ${signal.group}</button><button class="danger" data-action="signal-delete">删除</button></div></section>`;
  }

  private streetlightPanel(light: Streetlight): string {
    return `<h1>路灯</h1><p class="cb-subtitle">${light.junctionId ? '路口照明' : this.roadName(light.roadId ?? '')} · ${sourceLabel(light.source)}</p>
      <div class="cb-chips"><span class="cb-chip">${light.side === 'right' ? '右侧' : '左侧'}</span><span class="cb-chip">${fmt(light.heading * 180 / Math.PI, 0)}°</span></div>
      <section class="cb-card"><h3>调整</h3><p class="cb-hint">拖动移动；Shift+拖动旋转。</p><div class="cb-actions-row"><button data-action="light-rotate-left">↶ 旋转</button><button data-action="light-rotate-right">↷ 旋转</button><button class="danger" data-action="light-delete">删除</button></div></section>`;
  }

  private defaultPanel(): string {
    const total = this.project.roads.reduce((sum, road) => sum + roadSample(this.project, road).length, 0);
    return `<h1>${esc(this.project.name)}</h1>
      <p class="cb-subtitle">空白城市道路工作台 · 不写入正式地图</p>
      <div class="cb-chips"><span class="cb-chip green">${this.project.roads.length} 条道路</span><span class="cb-chip blue">${(total / 1000).toFixed(2)} km</span><span class="cb-chip">${this.project.junctions.length} 个路口</span><span class="cb-chip">${this.project.streetlights.length} 盏路灯</span></div>
      <section class="cb-card"><h3>当前道路预设</h3><p>${esc(ROAD_PRESETS[this.presetId].label)}</p><p class="cb-hint">${esc(presetSummary(ROAD_PRESETS[this.presetId]))}</p><div class="cb-actions-row"><button class="primary" data-action="start-draw">开始画路</button></div></section>
      <section class="cb-card"><h3>操作</h3><p class="cb-hint">选择预设 → 画路。单击折点，拖动曲线，双击/Enter 完成。点击已有道路选择整条；Alt+拖动移动整路。</p><p class="cb-hint">点击道路交叉标记可设置同层、上跨、下穿或交给 Agent。所有项目仅保存在本浏览器。</p></section>
      <section class="cb-card"><h3>项目范围</h3><dl class="cb-facts"><dt>范围</dt><dd>${this.project.bounds.minX} ~ ${this.project.bounds.maxX} m</dd><dt>原点</dt><dd>${this.project.origin.x}, ${this.project.origin.z}</dd><dt>预设</dt><dd>${PRESET_ORDER.map(id => ROAD_PRESETS[id].short).join(' / ')}</dd></dl></section>`;
  }

  private roadLanePreview(road: RoadPath): string {
    const lanes = laneCountOf(road);
    const twoWay = (road.travelDirection ?? 'two-way') === 'two-way';
    const left = twoWay ? Math.ceil(lanes / 2) : 0;
    const right = twoWay ? Math.floor(lanes / 2) : lanes;
    const lane = (index: number, side: string) => `<span class="cb-lane-cell ${side}" title="${side === 'left' ? '对向车道' : '同向车道'}">${index + 1}</span>`;
    const medianType = medianTypeOf(road);
    return `<div class="cb-lane-preview"><div class="cb-lane-side">${Array.from({ length: left }, (_, index) => lane(index, 'left')).join('') || '<span class="cb-lane-empty">无</span>'}</div><div class="cb-median-preview ${medianType}" title="${MEDIAN_LABELS[medianType]}"><span>${medianGlyph(medianType)}</span><small>${MEDIAN_LABELS[medianType]}</small></div><div class="cb-lane-side">${Array.from({ length: right }, (_, index) => lane(index, 'right')).join('') || '<span class="cb-lane-empty">无</span>'}</div></div>`;
  }

  private roadPanel(road: RoadPath): string {
    const sample = roadSample(this.project, road);
    const grade = maxGrade(this.project, road);
    const preset = presetOf(road);
    const crossings = this.project.crossings.filter(crossing => crossing.roadA === road.id || crossing.roadB === road.id);
    return `<h1>${esc(road.name)}</h1><p class="cb-subtitle cb-mono">${esc(road.id)}</p>
      <div class="cb-chips"><span class="cb-chip blue">${esc(preset.label)}</span><span class="cb-chip">${sample.length.toFixed(1)} m</span><span class="cb-chip ${grade > 12 ? 'hot' : 'green'}">最大纵坡 ${grade.toFixed(1)}%</span>${crossings.length ? `<span class="cb-chip hot">${crossings.length} 交叉</span>` : ''}${this.selectedRoadIds.size > 1 ? `<span class="cb-chip hot">已框选 ${this.selectedRoadIds.size} 条道路 · Delete 批量删除</span>` : ''}</div>
      <form class="cb-card" data-form="road-main" data-id="${esc(road.id)}">
        <h3>道路属性</h3>
        <div class="cb-form">
          <label>名称</label><input name="name" value="${esc(road.name)}">
          <label>限速</label><input name="speed" type="number" min="5" max="160" step="5" value="${road.speedLimit}">
        </div>
        ${this.roadLanePreview(road)}
        <div class="cb-setting-row"><span>车道数</span><div class="cb-stepper"><button type="button" data-road-adjust="lanes" data-delta="-1">−</button><strong>${laneCountOf(road)}</strong><button type="button" data-road-adjust="lanes" data-delta="1">+</button></div><small>总宽 ${roadWidth(road).toFixed(1)} m</small></div>
        <div class="cb-setting-row"><span>行驶方向</span><div class="cb-seg cb-direction-choice">${(['two-way', 'forward', 'reverse'] as const).map(direction => `<button type="button" data-road-direction="${direction}" class="${(road.travelDirection ?? 'two-way') === direction ? 'active' : ''}">${direction === 'two-way' ? '双向' : direction === 'forward' ? '正向单行' : '反向单行'}</button>`).join('')}</div></div>
        <div class="cb-setting-row"><span>中央分隔</span><div class="cb-median-choice">${(['double-yellow', 'single-yellow', 'barrier', 'none'] as MedianType[]).map(type => `<button type="button" data-road-median="${type}" class="${medianTypeOf(road) === type ? 'active' : ''}"><b>${medianGlyph(type)}</b><small>${MEDIAN_LABELS[type]}</small></button>`).join('')}</div></div>
        <div class="cb-setting-row"><span>分隔宽</span><div class="cb-stepper"><button type="button" data-road-adjust="medianWidth" data-delta="-0.2">−</button><strong>${medianWidthOf(road).toFixed(1)} m</strong><button type="button" data-road-adjust="medianWidth" data-delta="0.2">+</button></div></div>
        <div class="cb-setting-row"><span>车道宽</span><div class="cb-stepper"><button type="button" data-road-adjust="laneWidth" data-delta="-0.1">−</button><strong>${laneWidthOf(road).toFixed(1)} m</strong><button type="button" data-road-adjust="laneWidth" data-delta="0.1">+</button></div></div>
        <div class="cb-actions-row"><button class="primary" type="submit">应用</button><button type="button" data-action="start-naming">命名范围</button><button type="button" data-action="duplicate-road">复制</button><button type="button" data-action="road-lock">${road.locked ? '解锁' : '锁定'}</button><button type="button" class="danger" data-action="delete-road">删除</button></div>
        <p class="cb-hint">Alt+拖动道路可整体移动；拖动控制点只改局部。移动节点后会自动检查交叉关系。</p>
      </form>
      ${this.selectedNodeKeys.length ? `<section class="cb-card"><h3>节点类型 <span class="cb-hint">${this.selectedNodeKeys.length} 个节点</span></h3><div class="cb-actions-row"><button data-action="node-corner">折线控制点</button><button data-action="node-smooth">曲线控制点</button></div><p class="cb-hint">也可按 C 切换；框选多个节点后可统一设置。</p></section>` : ''}
      <section class="cb-card"><h3>名称区段 <span class="cb-hint">${road.nameRanges.length}</span></h3>
        ${road.nameRanges.length ? `<div class="cb-list">${road.nameRanges.map(range => `<div class="cb-row"><span class="cb-level">${Math.round(range.start * 100)}</span><div><strong>${esc(range.name)}</strong><small>${Math.round(range.start * 100)}% – ${Math.round(range.end * 100)}%</small></div><button class="danger" data-action="name-range-delete" data-id="${esc(range.id)}">删</button></div>`).join('')}</div>` : '<p class="cb-hint">整条路使用上方名称。添加区段可让一条道路出现多个名称。</p>'}
        <form data-form="name-range" data-id="${esc(road.id)}"><div class="cb-form"><label>起点%</label><input name="start" type="number" min="0" max="100" value="30"><label>终点%</label><input name="end" type="number" min="0" max="100" value="70"><label>名称</label><input name="name" placeholder="区段名称"></div><div class="cb-actions-row"><button type="submit">添加名称区段</button></div></form>
      </section>
      <section class="cb-card"><h3>限速区段 <span class="cb-hint">${road.speedRanges.length}</span></h3>
        ${road.speedRanges.length ? `<div class="cb-list">${road.speedRanges.map(range => `<div class="cb-row"><span class="cb-level">${Math.round(range.start * 100)}</span><div><strong>${range.speed} km/h</strong><small>${Math.round(range.start * 100)}% – ${Math.round(range.end * 100)}%</small></div><button class="danger" data-action="speed-range-delete" data-id="${esc(range.id)}">删</button></div>`).join('')}</div>` : '<p class="cb-hint">未设置区段时使用整条路限速。</p>'}
        <form data-form="speed-range" data-id="${esc(road.id)}"><div class="cb-form"><label>起点%</label><input name="start" type="number" min="0" max="100" value="30"><label>终点%</label><input name="end" type="number" min="0" max="100" value="70"><label>限速</label><input name="speed" type="number" min="5" max="160" value="40"></div><div class="cb-actions-row"><button type="submit">添加限速区段</button></div></form>
      </section>
      <section class="cb-card"><h3>空间约束</h3>${(road.constraints ?? []).length ? `<div class="cb-list">${road.constraints!.map(constraint => `<div class="cb-row"><span class="cb-level">${constraint.kind === 'must-keep' ? '保' : constraint.kind === 'no-intrusion' ? '禁' : constraint.kind === 'avoid' ? '避' : '调'}</span><div><strong>${constraintKindLabel(constraint.kind)}</strong><small>${esc(constraint.note)}</small></div><button class="danger" data-action="road-constraint-delete" data-id="${esc(constraint.id)}">删</button></div>`).join('')}</div>` : '<p class="cb-hint">可记录必须保留、禁止侵入或尽量避开的道路关系。</p>'}<form data-form="road-constraint" data-id="${esc(road.id)}"><div class="cb-form"><label>类型</label><select name="kind"><option value="must-keep">必须保留</option><option value="no-intrusion">不允许侵入</option><option value="avoid">尽量避开</option><option value="adjustable">可以适当调整</option></select><label>说明</label><input name="note" placeholder="例如：周边建筑不得侵入道路红线"></div><div class="cb-actions-row"><button type="submit">添加道路约束</button></div></form></section>
      <section class="cb-card"><h3>路灯布设</h3><div class="cb-actions-row"><button data-action="road-lights-left" class="${(road.lightSide ?? 'right') === 'left' ? 'active' : ''}">左侧</button><button data-action="road-lights-right" class="${(road.lightSide ?? 'right') === 'right' ? 'active' : ''}">右侧</button><button data-action="road-lights-both" class="${road.lightSide === 'both' ? 'active' : ''}">两侧</button></div><div class="cb-form"><label>间距 m</label><input data-road-spacing type="number" min="15" max="120" step="5" value="${road.lightSpacing ?? 45}"><label>已布设</label><span class="cb-hint">${this.project.streetlights.filter(light => light.roadId === road.id && !light.junctionId).length} 盏</span></div><div class="cb-actions-row"><button data-action="road-lights-regenerate">重新生成整段</button><button class="danger" data-action="road-lights-clear">清除自动路灯</button></div><p class="cb-hint">间距与侧别直接按钮选择；单盏路灯可在地图上拖动、Shift+拖动旋转。</p></section>
      <section class="cb-card"><h3>桥隧工程 <span class="cb-hint">${this.project.engineering.filter(work => work.roadId === road.id).length}</span></h3>${this.project.engineering.filter(work => work.roadId === road.id).map(work => `<div class="cb-row"><span class="cb-level">${work.kind === 'bridge' ? '桥' : work.kind === 'overpass' ? '高架' : work.kind === 'tunnel' ? '隧' : '涵'}</span><div><strong>${work.kind}</strong><small>范围 ${Math.round(work.startT * 100)}%–${Math.round(work.endT * 100)}% · 净空 ${fmt(work.clearance, 1)} m</small></div></div><div class="cb-form"><label>起点%</label><input data-work-start="${esc(work.id)}" type="number" min="2" max="98" value="${(work.startT * 100).toFixed(0)}"><label>终点%</label><input data-work-end="${esc(work.id)}" type="number" min="2" max="98" value="${(work.endT * 100).toFixed(0)}"></div>`).join('') || '<p class="cb-hint">上跨/下穿交叉会自动生成初步桥隧形态。</p>'}</section>
      <section class="cb-card"><h3>纵断面</h3>${this.profileSvg(road)}<p class="cb-hint">当前最大纵坡 ${grade.toFixed(1)}%。同层交叉保持地面；上跨/下穿会自动生成平滑高度曲线。</p>
        ${road.elevationKeys.length ? `<div class="cb-list">${road.elevationKeys.map(key => `<div class="cb-row"><span class="cb-level">${Math.round(key.t * 100)}</span><div><strong>${fmt(key.y, 1)} m</strong><small>位置 ${Math.round(key.t * 100)}%</small></div><button class="danger" data-action="elevation-key-delete" data-id="${esc(key.id)}">删</button></div>`).join('')}</div>` : ''}
        <form data-form="elevation-key" data-id="${esc(road.id)}"><div class="cb-form"><label>位置%</label><input name="t" type="number" min="0" max="100" value="50"><label>高度 m</label><input name="y" type="number" min="-20" max="30" step="0.5" value="0"></div><div class="cb-actions-row"><button type="submit">添加高程控制点</button></div></form>
      </section>
      ${crossings.length ? `<section class="cb-card"><h3>交叉关系</h3><div class="cb-list">${crossings.map(crossing => `<div class="cb-row"><span class="cb-level">${crossing.relation === 'same' ? '同' : crossing.relation === 'agent' ? '?' : crossing.relation.endsWith('over') ? '上' : '下'}</span><div><strong>${esc(this.roadName(crossing.roadA === road.id ? crossing.roadB : crossing.roadA))}</strong><small>${crossingKindLabel(crossing.kind)} · ${fmt(crossing.clearance, 1)} m</small></div><button data-action="focus-crossing" data-id="${esc(crossing.id)}">查看</button></div>`).join('')}</div></section>` : ''}`;
  }

  private crossingPanel(crossing: RoadCrossing): string {
    const nameA = this.roadName(crossing.roadA), nameB = this.roadName(crossing.roadB);
    const roadA = this.project.roads.find(road => road.id === crossing.roadA);
    const roadB = this.project.roads.find(road => road.id === crossing.roadB);
    const yA = roadA ? heightAt(this.project, roadA, crossing.tA) : 0;
    const yB = roadB ? heightAt(this.project, roadB, crossing.tB) : 0;
    const active = (relation: VerticalRelation) => crossing.relation === relation ? 'active' : '';
    return `<h1>高程关系</h1><p class="cb-subtitle">${esc(nameA)} ↔ ${esc(nameB)}</p>
      <div class="cb-chips"><span class="cb-chip blue">${esc(crossingKindLabel(crossing.kind))}</span><span class="cb-chip">A 高 ${fmt(yA, 1)} m</span><span class="cb-chip">B 高 ${fmt(yB, 1)} m</span></div>
      <section class="cb-card"><h3>相对关系</h3>
        <div class="cb-seg"><button data-relation="same" class="${active('same')}">同层</button><button data-relation="agent" class="${active('agent')}">交给 Agent</button></div>
        <div class="cb-seg"><button data-relation="a-over" class="${active('a-over')}">A 上跨 B</button><button data-relation="b-over" class="${active('b-over')}">B 上跨 A</button></div>
        <div class="cb-seg"><button data-relation="a-under" class="${active('a-under')}">A 下穿 B</button><button data-relation="b-under" class="${active('b-under')}">B 下穿 A</button></div>
        <p class="cb-hint">只记录相对高低，不要求精确桥梁标高；系统生成平滑过渡。</p>
      </section>
      <form class="cb-card" data-form="crossing-settings" data-id="${esc(crossing.id)}"><h3>工程参数</h3><div class="cb-form"><label>净空 m</label><input name="clearance" type="number" min="0" max="30" step="0.5" value="${fmt(crossing.clearance, 1)}"><label>类型</label><select data-crossing-kind><option value="same-level" ${crossing.kind === 'same-level' ? 'selected' : ''}>同层</option><option value="overpass" ${crossing.kind === 'overpass' ? 'selected' : ''}>上跨</option><option value="underpass" ${crossing.kind === 'underpass' ? 'selected' : ''}>下穿</option><option value="bridge" ${crossing.kind === 'bridge' ? 'selected' : ''}>桥梁</option><option value="tunnel" ${crossing.kind === 'tunnel' ? 'selected' : ''}>隧道</option><option value="culvert" ${crossing.kind === 'culvert' ? 'selected' : ''}>涵洞</option><option value="agent" ${crossing.kind === 'agent' ? 'selected' : ''}>交给 Agent</option></select></div><div class="cb-actions-row"><button type="submit" class="primary">应用参数</button><button type="button" data-action="focus-crossing" data-id="${esc(crossing.id)}">定位</button></div></form>
      <section class="cb-card"><h3>${esc(nameA)} 纵断面</h3>${roadA ? this.profileSvg(roadA) : ''}</section>
      <section class="cb-card"><h3>${esc(nameB)} 纵断面</h3>${roadB ? this.profileSvg(roadB) : ''}</section>
      <section class="cb-card"><h3>初步工程</h3>${this.project.engineering.filter(work => work.crossingId === crossing.id).map(work => `<div class="cb-row"><span class="cb-level">${work.kind === 'bridge' ? '桥' : work.kind === 'overpass' ? '高架' : work.kind === 'tunnel' ? '隧' : '涵'}</span><div><strong>${esc(this.roadName(work.roadId))}</strong><small>${esc(work.kind)} · ${fmt(work.clearance, 1)} m 净空</small></div><button data-action="engineering-agent">${work.agentTask ? '取消 Agent' : '交给 Agent'}</button></div>`).join('') || '<p class="cb-hint">同层交叉不生成桥隧工程。</p>'}</section>`;
  }

  private namingPanel(): string {
    const naming = this.naming!;
    const road = this.project.roads.find(item => item.id === naming.roadId);
    if (!road) return this.defaultPanel();
    return `<h1>道路命名</h1><p class="cb-subtitle">${esc(road.name)}</p>
      <div class="cb-chips"><span class="cb-chip green">${Math.round(naming.start * 100)}%</span><span class="cb-chip green">${Math.round(naming.end * 100)}%</span><span class="cb-chip">${road.nameRanges.length} 个区段</span></div>
      <section class="cb-card"><h3>名称</h3><input data-naming-name value="${esc(naming.name)}" placeholder="整条路或区段名称"><p class="cb-hint">拖动地图上的绿色两端调整覆盖范围；范围不是整条时，只影响这一段。</p><div class="cb-actions-row"><button class="primary" data-action="naming-apply-whole">应用整条路</button><button data-action="naming-apply-range">应用当前范围</button><button data-action="naming-cancel">取消</button></div></section>
      <section class="cb-card"><h3>已有名称区段</h3>${road.nameRanges.length ? `<div class="cb-list">${road.nameRanges.map(range => `<div class="cb-row"><span class="cb-level">${Math.round(range.start * 100)}</span><div><strong>${esc(range.name)}</strong><small>${Math.round(range.start * 100)}% – ${Math.round(range.end * 100)}%</small></div><button class="danger" data-action="name-range-delete" data-id="${esc(range.id)}">删</button></div>`).join('')}</div>` : '<p class="cb-hint">还没有区段名称。</p>'}</section>`;
  }

  private profileSvg(road: RoadPath): string {
    const width = 300, height = 96, pad = 10;
    const points = Array.from({ length: 60 }, (_, index) => { const t = index / 59; return { t, y: heightAt(this.project, road, t) }; });
    const ys = points.map(point => point.y);
    const min = Math.min(-0.5, ...ys), max = Math.max(0.5, ...ys);
    const scaleY = (height - pad * 2) / Math.max(0.5, max - min);
    const path = points.map((point, index) => `${index ? 'L' : 'M'}${(pad + point.t * (width - pad * 2)).toFixed(1)} ${(height - pad - (point.y - min) * scaleY).toFixed(1)}`).join(' ');
    const zero = height - pad - (0 - min) * scaleY;
    return `<svg class="cb-profile" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"><line x1="${pad}" y1="${zero}" x2="${width - pad}" y2="${zero}" stroke="#345063" stroke-width="1"/><path d="${path}" fill="none" stroke="#5eead4" stroke-width="2"/><text x="${pad}" y="12" fill="#8ba0b1" font-size="9">${fmt(max, 1)} m</text><text x="${pad}" y="${height - 4}" fill="#8ba0b1" font-size="9">${fmt(min, 1)} m</text></svg>`;
  }

  private applyProject(project: CityProject, fit = true): void {
    this.project = this.normalizeProject(project);
    this.ensureInfrastructure();
    this.selectedRoadId = undefined; this.selectedRoadIds.clear(); this.selectedNodeKeys = []; this.selectedCrossingId = undefined; this.selectedNode = undefined; this.naming = undefined;
    this.selectedObjectId = undefined; this.selectedObjectIds.clear(); this.agentPreview = undefined;
    this.draft = emptyDraft(); this.extend = undefined; this.history = []; this.future = []; this.dirty = false;
    if (fit) this.fitProject(false);
    this.updateAll(); this.updatePendingBar();
  }

  private async newProject(): Promise<void> {
    if (this.project.roads.length && !window.confirm('当前项目有道路，确定新建空白城市吗？请先保存需要保留的项目。')) return;
    const project = this.blankProject(); this.applyProject(project); await this.store.save(this.project); this.toast('已新建空白城市。');
  }
  private async duplicateProject(): Promise<void> {
    await this.store.save(this.project);
    const project = cloneProject(this.project);
    project.id = this.uid('city'); project.name = `${this.project.name} 副本`; project.createdAt = new Date().toISOString();
    await this.store.save(project); this.applyProject(project); this.toast('项目已复制。');
  }
  private async loadProject(id: string): Promise<void> {
    const project = await this.store.get(id);
    if (!project) { this.toast('项目不存在。', true); return; }
    this.applyProject(project); await this.store.save(this.project); this.closeModal(); this.toast(`已打开“${project.name}”`);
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
  private exportProject(): void {
    const blob = new Blob([JSON.stringify(this.project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `${this.project.name.replace(/[\\/:*?"<>|]/g, '_') || 'city'}.citybuilder.json`;
    anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); this.toast('项目 JSON 已导出。');
  }
  private async importProject(file: File): Promise<void> {
    try {
      const text = await file.text(); const parsed = JSON.parse(text) as CityProject;
      if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.roads)) throw new Error('不是 City Builder 项目文件');
      parsed.id = this.uid('city'); parsed.name = parsed.name || '导入城市';
      this.applyProject(parsed); await this.store.save(this.project); this.toast('项目已导入。');
    } catch (error) { this.toast(`导入失败：${error instanceof Error ? error.message : String(error)}`, true); }
  }
  private showModal(title: string, body: string): void {
    const modal = this.q<HTMLElement>('#cb-modal'); modal.hidden = false;
    modal.innerHTML = `<div class="cb-modal-card"><h2>${esc(title)}</h2>${body}<div class="actions"><button data-action="modal-close">关闭</button></div></div>`;
  }
  private closeModal(): void { const modal = this.q<HTMLElement>('#cb-modal'); modal.hidden = true; modal.innerHTML = ''; }
}
