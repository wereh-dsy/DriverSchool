import { boundsOf } from './SpatialIndex';
import { sampleControls } from './PlanningGeometry';
import { namingPathPolyline } from './NamingPath';
import type { CorridorSeam, RoadCorridor } from './CorridorBuilder';
import { placeLabels, type LabelCandidate, type PlacedLabel } from './LabelPlacer';
import { COLORS, roadStyle } from './theme';
import type {
  BaseMapModel, Bounds, CityPoint, FacilityKind, LayerState, MarkingKind, NamingPath, NodeMode, Projection,
  RoadView, Scenario, Selection, ToolId, ViewMode,
} from './types';

export interface RenderInput {
  base: BaseMapModel;
  projection: Projection;
  scenario: Scenario;
  revision: number;
  viewMode: ViewMode;
  layers: LayerState;
  showRoadIds: boolean;
  selection?: Selection;
  multiSelection?: Selection[];
  corridor?: RoadCorridor;
  corridorSeams?: CorridorSeam[];
  selectedSeamId?: string;
  corridorPreview?: { from: CityPoint; to: CityPoint };
  naming?: { path: NamingPath; invalid?: boolean; branchPoints?: CityPoint[] };
  hover?: Selection;
  isolatedRoadIds?: Set<string>;
  tool: ToolId;
  controlIndices?: number[];
  facilityKind: FacilityKind;
  markingKind: MarkingKind;
  selectedNode?: { roadId: string; index: number };
  draft?: { points: CityPoint[]; modes: NodeMode[]; strength: number[]; cursor?: CityPoint; cursorMode?: NodeMode };
  liveRoad?: { id: string; controls: CityPoint[]; modes: NodeMode[]; strength: number[]; snaps?: ({ kind: string; label?: string } | null)[] };
  liveFacility?: { kind: 'signal' | 'sign' | 'streetlight' | 'marking'; id: string; position: CityPoint; heading: number };
  snap?: { point: CityPoint; kind: string; label: string; roadName: string };
  probe?: { x: number; z: number; roadIds: string[] };
  box?: { from: CityPoint; to: CityPoint };
}

interface RoadLike {
  id: string;
  points: CityPoint[];
  width: number;
  fn: RoadView['fn'];
  elevated: boolean;
  underground: boolean;
}

interface Batch {
  fn: RoadView['fn'];
  color: string;
  casing: string;
  width: number;
  minPixels: number;
  elevated: boolean;
  underground: boolean;
  path: Path2D;
}

interface RoadCache {
  batches: Batch[];
  changePath: Record<'added' | 'modified' | 'deleted', Path2D>;
  pathById: Map<string, Path2D>;
  roads: RoadLike[];
  roadsById: Map<string, RoadLike>;
}

interface LabelAnchor { label: PlacedLabel; world: CityPoint }

const FONT_STACK = '"Microsoft YaHei", "Noto Sans SC", "PingFang SC", "Segoe UI", sans-serif';

function addPolyline(path: Path2D, points: readonly CityPoint[]): void {
  if (!points.length) return;
  path.moveTo(points[0]!.x, points[0]!.z);
  for (let i = 1; i < points.length; i++) path.lineTo(points[i]!.x, points[i]!.z);
}

function averageElevation(points: readonly CityPoint[]): number {
  if (!points.length) return 0;
  let sum = 0;
  for (const point of points) sum += point.y ?? 0;
  return sum / points.length;
}

function buildRoadCache(roads: RoadLike[]): RoadCache {
  const groups = new Map<string, Batch>();
  const changePath = { added: new Path2D(), modified: new Path2D(), deleted: new Path2D() };
  const pathById = new Map<string, Path2D>();
  const roadsById = new Map<string, RoadLike>();
  for (const road of roads) {
    if (road.points.length < 2) continue;
    roadsById.set(road.id, road);
    const path = new Path2D();
    addPolyline(path, road.points);
    pathById.set(road.id, path);
    const style = roadStyle(road.fn);
    const widthBucket = Math.round(road.width);
    const key = `${road.fn}|${widthBucket}|${road.elevated ? 1 : 0}|${road.underground ? 1 : 0}`;
    let batch = groups.get(key);
    if (!batch) {
      batch = {
        fn: road.fn, color: style.color, casing: style.casing, width: widthBucket,
        minPixels: style.minPixels, elevated: road.elevated, underground: road.underground, path: new Path2D(),
      };
      groups.set(key, batch);
    }
    addPolyline(batch.path, road.points);
  }
  return { batches: [...groups.values()], changePath, pathById, roads, roadsById };
}

function roadLikeFromView(road: RoadView): RoadLike {
  return {
    id: road.id, points: road.points, width: road.width, fn: road.fn,
    elevated: averageElevation(road.points) > 3 || road.road.elevationMode === 'elevated',
    underground: !!road.road.structure?.enclosure,
  };
}

/** Canvas 2D renderer. Road centre lines are cached as world-space Path2D and
 * stroked with the authored ribbon width; the camera is a pure transform, so
 * panning and zooming never rebuild geometry. Labels are re-placed after idle
 * to keep the interaction loop cheap on the full 3,292-road network. */
export class MapRenderer2D {
  private readonly ctx: CanvasRenderingContext2D;
  private width = 800;
  private height = 600;
  private dpr = 1;
  private centerX = 0;
  private centerZ = 0;
  private scale = 0.05;
  private input?: RenderInput;
  private baseCache?: RoadCache;
  private projectionCache?: RoadCache;
  private projectionRevision = -1;
  private labelSignature = '';
  private labelCache?: { scale: number; anchors: LabelAnchor[] };
  private labelTimer?: number;
  private frame = 0;
  onStats?: (stats: { visibleRoads: number; labels: number; ms: number }) => void;
  lastStats = { visibleRoads: 0, labels: 0, ms: 0 };

  constructor(readonly canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Canvas 2D is unavailable.');
    this.ctx = context;
    this.resize();
  }

  get scaleValue(): number { return this.scale; }
  get center(): { x: number; z: number } { return { x: this.centerX, z: this.centerZ }; }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(200, Math.round(rect.width || this.canvas.clientWidth || 800));
    this.height = Math.max(160, Math.round(rect.height || this.canvas.clientHeight || 600));
    this.dpr = Math.max(1, Math.min(2.5, window.devicePixelRatio || 1));
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.requestRender();
  }

  setInput(input: RenderInput): void {
    this.input = input;
    if (this.baseCache === undefined) this.baseCache = buildRoadCache(input.base.roads.map(road => ({
      id: road.road.id, points: road.points, width: road.width, fn: road.fn,
      elevated: averageElevation(road.points) > 3 || road.road.elevationMode === 'elevated',
      underground: !!road.road.structure?.enclosure,
    })));
    if (this.projectionCache === undefined || input.revision !== this.projectionRevision) {
      this.projectionCache = buildRoadCache(input.projection.roads.map(roadLikeFromView));
      this.projectionRevision = input.revision;
      const deleted = new Path2D();
      for (const road of input.projection.deletedRoads) addPolyline(deleted, road.points);
      this.projectionCache.changePath.deleted = deleted;
      for (const road of input.projection.roads) {
        if (road.status === 'added') addPolyline(this.projectionCache.changePath.added, road.points);
        else if (road.status === 'modified') addPolyline(this.projectionCache.changePath.modified, road.points);
      }
    }
    const signature = `${input.viewMode}|${input.layers.names}|${input.showRoadIds}|${input.revision}|${input.isolatedRoadIds?.size ?? 0}`;
    if (signature !== this.labelSignature) { this.labelSignature = signature; this.invalidateLabels(); }
    this.requestRender();
  }

  setRoadCacheInvalid(): void { this.projectionCache = undefined; }

  reset(): void {
    this.baseCache = undefined;
    this.projectionCache = undefined;
    this.projectionRevision = -1;
    this.labelCache = undefined;
    this.labelSignature = '';
  }

  private roadVisible(fn: RoadView['fn'], layers: LayerState): boolean {
    switch (fn) {
      case 'expressway': return layers.expressway;
      case 'arterial': return layers.arterial;
      case 'collector': return layers.collector;
      case 'local': return layers.local;
      case 'frontage': return layers.frontage;
      case 'connector': return layers.connector;
      case 'ramp': return layers.ramp;
      default: return true;
    }
  }

  fit(bounds: Bounds, paddingPixels = 56): void {
    const spanX = Math.max(1, bounds.maxX - bounds.minX), spanZ = Math.max(1, bounds.maxZ - bounds.minZ);
    this.centerX = (bounds.minX + bounds.maxX) / 2;
    this.centerZ = (bounds.minZ + bounds.maxZ) / 2;
    this.scale = Math.max(0.004, Math.min(12, Math.min((this.width - paddingPixels * 2) / spanX, (this.height - paddingPixels * 2) / spanZ)));
    this.invalidateLabels();
    this.requestRender();
  }

  focus(point: CityPoint, scale?: number): void {
    this.centerX = point.x; this.centerZ = point.z;
    if (scale !== undefined) this.scale = Math.max(0.004, Math.min(20, scale));
    this.invalidateLabels();
    this.requestRender();
  }

  zoomAt(screenX: number, screenY: number, factor: number): void {
    const before = this.screenToWorld(screenX, screenY);
    this.scale = Math.max(0.004, Math.min(24, this.scale * factor));
    const after = this.screenToWorld(screenX, screenY);
    this.centerX += before.x - after.x;
    this.centerZ += before.z - after.z;
    this.invalidateLabels();
    this.requestRender();
  }

  panBy(dxPixels: number, dyPixels: number): void {
    this.centerX -= dxPixels / this.scale;
    this.centerZ -= dyPixels / this.scale;
    this.requestRender();
  }

  screenToWorld(screenX: number, screenY: number): CityPoint {
    return {
      x: this.centerX + (screenX - this.width / 2) / this.scale,
      z: this.centerZ + (screenY - this.height / 2) / this.scale,
    };
  }

  worldToScreen(x: number, z: number): { x: number; y: number } {
    return { x: (x - this.centerX) * this.scale + this.width / 2, y: (z - this.centerZ) * this.scale + this.height / 2 };
  }

  /** Road-name label hit test, used by the naming tool. */
  roadLabelAt(screenX: number, screenY: number): { roadId: string; text: string } | undefined {
    if (!this.labelCache) return undefined;
    const ctx = this.ctx;
    for (let index = this.labelCache.anchors.length - 1; index >= 0; index--) {
      const anchor = this.labelCache.anchors[index]!;
      if (anchor.label.kind !== 'road') continue;
      const screen = this.worldToScreen(anchor.world.x, anchor.world.z);
      if (Math.hypot(screen.x - screenX, screen.y - screenY) > 70) continue;
      ctx.save();
      ctx.font = `12px ${FONT_STACK}`;
      const width = ctx.measureText(anchor.label.text).width;
      ctx.restore();
      const dx = screenX - screen.x, dy = screenY - screen.y;
      const cos = Math.cos(-anchor.label.angle), sin = Math.sin(-anchor.label.angle);
      const localX = dx * cos - dy * sin, localY = dx * sin + dy * cos;
      if (Math.abs(localX) <= width / 2 + 8 && Math.abs(localY) <= 11) {
        return { roadId: anchor.label.id.replace(/^road:/, '').split('#')[0] ?? '', text: anchor.label.text };
      }
    }
    return undefined;
  }

  viewBounds(): Bounds {
    const halfW = this.width / 2 / this.scale, halfH = this.height / 2 / this.scale;
    return { minX: this.centerX - halfW, maxX: this.centerX + halfW, minZ: this.centerZ - halfH, maxZ: this.centerZ + halfH };
  }

  setDraggingCamera(dragging: boolean): void {
    if (!dragging) this.invalidateLabels();
  }

  requestRender(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  private invalidateLabels(): void {
    this.labelCache = undefined;
    if (this.labelTimer !== undefined) window.clearTimeout(this.labelTimer);
    this.labelTimer = window.setTimeout(() => {
      this.labelTimer = undefined;
      if (this.input) this.rebuildLabels();
      this.requestRender();
    }, 140);
  }

  private worldTransform(): void {
    const t = this.dpr;
    this.ctx.setTransform(t * this.scale, 0, 0, t * this.scale, t * (this.width / 2 - this.centerX * this.scale), t * (this.height / 2 - this.centerZ * this.scale));
  }

  private screenTransform(): void {
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  private draw(): void {
    const input = this.input;
    if (!input) return;
    const started = performance.now();
    this.screenTransform();
    const ctx = this.ctx;
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, this.width, this.height);
    this.drawGrid();

    const visible = this.viewBounds();
    const mode = input.viewMode;
    const lowZoom = this.scale < 0.22;
    let visibleRoads = 0;

    if (mode === 'base') {
      visibleRoads += this.drawRoadCache(this.baseCache!, input, 1, false);
    } else {
      if (mode === 'compare' || mode === 'changes') {
        visibleRoads += this.drawRoadCache(this.baseCache!, input, mode === 'compare' ? 0.32 : 0.12, true);
      }
      if (input.isolatedRoadIds) {
        this.drawIsolated(input, visible);
        visibleRoads += input.isolatedRoadIds.size;
      } else if (mode === 'changes') {
        this.drawChangedOnly(input);
        visibleRoads += input.projection.stats.roadsAdded + input.projection.stats.roadsModified;
      } else if (lowZoom) {
        visibleRoads += this.drawRoadCache(this.projectionCache!, input, 1, false);
      } else {
        visibleRoads += this.drawVisibleRoads(input, visible);
      }
      this.drawChangeOverlays(input);
    }

    this.drawCorridor(input);
    this.drawJunctions(input, mode);
    if (mode !== 'base') this.drawAnnotations(input);
    this.drawFacilities(input, mode);
    this.drawPlannedMarkings(input, mode);
    this.drawCrossings(input);
    this.drawNaming(input);
    this.drawHover(input);
    this.drawSelection(input);
    this.drawMultiSelection(input);
    this.drawControlHandles(input);
    this.drawLiveRoad(input);
    this.drawLiveFacility(input);
    this.drawDraft(input);
    this.drawSnap(input);
    this.drawProbe(input);
    this.drawLabels(input);
    this.drawBox(input);

    this.lastStats = { visibleRoads, labels: this.labelCache?.anchors.length ?? 0, ms: Math.round((performance.now() - started) * 10) / 10 };
    this.onStats?.(this.lastStats);
  }

  private drawGrid(): void {
    const ctx = this.ctx;
    let step = 100 / this.scale;
    const magnitude = Math.pow(10, Math.floor(Math.log10(Math.max(step, 1e-6))));
    const normalized = step / magnitude;
    step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;
    const view = this.viewBounds();
    ctx.lineWidth = 1;
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath();
    for (let x = Math.ceil(view.minX / step) * step; x <= view.maxX; x += step) {
      const screen = this.worldToScreen(x, view.minZ);
      ctx.moveTo(Math.round(screen.x) + 0.5, 0);
      ctx.lineTo(Math.round(screen.x) + 0.5, this.height);
    }
    for (let z = Math.ceil(view.minZ / step) * step; z <= view.maxZ; z += step) {
      const screen = this.worldToScreen(view.minX, z);
      ctx.moveTo(0, Math.round(screen.y) + 0.5);
      ctx.lineTo(this.width, Math.round(screen.y) + 0.5);
    }
    ctx.stroke();
  }

  private drawRoadCache(cache: RoadCache, input: RenderInput, alpha: number, contextOnly: boolean): number {
    const ctx = this.ctx;
    const lowZoom = this.scale < 0.22;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (contextOnly) {
      ctx.strokeStyle = '#5b6b78';
      this.worldTransform();
      ctx.setLineDash([4 / this.scale, 5 / this.scale]);
      ctx.lineWidth = Math.max(0.6, 1 / this.scale);
      for (const batch of cache.batches) {
        if (!this.roadVisible(batch.fn, input.layers)) continue;
        ctx.strokeStyle = '#5b6b78';
        ctx.stroke(batch.path);
      }
      ctx.setLineDash([]);
      ctx.restore();
      return cache.roads.length;
    }
    if (lowZoom) {
      this.worldTransform();
      ctx.strokeStyle = '#05090c';
      ctx.globalAlpha = alpha * 0.5;
      ctx.save();
      ctx.translate(1.2 / this.scale, 2 / this.scale);
      for (const batch of cache.batches) {
        if (!batch.elevated || !this.roadVisible(batch.fn, input.layers)) continue;
        ctx.lineWidth = Math.max(batch.width, batch.minPixels / this.scale) + 1.2 / this.scale;
        ctx.stroke(batch.path);
      }
      ctx.restore();
      ctx.globalAlpha = alpha;
      for (const batch of cache.batches) {
        if (!this.roadVisible(batch.fn, input.layers)) continue;
        ctx.strokeStyle = batch.casing;
        ctx.lineWidth = Math.max(batch.width, batch.minPixels / this.scale) + 1.2 / this.scale;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke(batch.path);
      }
      for (const batch of cache.batches) {
        if (!this.roadVisible(batch.fn, input.layers)) continue;
        ctx.strokeStyle = batch.color;
        ctx.lineWidth = Math.max(batch.width, batch.minPixels / this.scale);
        ctx.stroke(batch.path);
      }
      ctx.setLineDash([6 / this.scale, 5 / this.scale]);
      ctx.strokeStyle = '#e6f2fb';
      ctx.globalAlpha = alpha * 0.32;
      for (const batch of cache.batches) {
        if (!batch.underground || !this.roadVisible(batch.fn, input.layers)) continue;
        ctx.lineWidth = Math.max(0.5, 0.7 / this.scale);
        ctx.stroke(batch.path);
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = alpha;
    } else {
      this.worldTransform();
      const visible = this.cull(cache).filter(road => this.roadVisible(road.fn, input.layers));
      for (const road of visible) {
        const path = cache.pathById.get(road.id);
        if (!path) continue;
        const style = roadStyle(road.fn);
        if (road.elevated) {
          ctx.save();
          ctx.strokeStyle = '#05090c';
          ctx.globalAlpha = alpha * 0.45;
          ctx.lineWidth = road.width + 4 / this.scale;
          ctx.translate(1.6 / this.scale, 2.4 / this.scale);
          ctx.stroke(path);
          ctx.restore();
        }
        ctx.strokeStyle = style.casing;
        ctx.lineWidth = road.width + 1.3 / this.scale;
        ctx.stroke(path);
        ctx.strokeStyle = style.color;
        ctx.lineWidth = Math.max(road.width, style.minPixels / this.scale);
        ctx.stroke(path);
        if (road.underground) {
          ctx.setLineDash([6 / this.scale, 5 / this.scale]);
          ctx.strokeStyle = 'rgba(230,242,251,0.4)';
          ctx.lineWidth = Math.max(0.4, 0.6 / this.scale);
          ctx.stroke(path);
          ctx.setLineDash([]);
        }
      }
    }
    if (input.layers.markings && this.scale > 0.55) this.drawMarkings(cache, input);
    ctx.restore();
    return cache.roads.length;
  }

  private cull(cache: RoadCache): RoadLike[] {
    const view = this.viewBounds();
    const result: RoadLike[] = [];
    for (const road of cache.roads) {
      const bounds = boundsOf(road.points);
      if (bounds.maxX < view.minX - road.width || bounds.minX > view.maxX + road.width || bounds.maxZ < view.minZ - road.width || bounds.minZ > view.maxZ + road.width) continue;
      result.push(road);
    }
    return result;
  }

  private drawVisibleRoads(input: RenderInput, _view: Bounds): number {
    const cache = this.projectionCache!;
    const ctx = this.ctx;
    this.worldTransform();
    const visible = this.cull(cache).filter(road => this.roadVisible(road.fn, input.layers));
    for (const road of visible) {
      const path = cache.pathById.get(road.id);
      if (!path) continue;
      const view = input.projection.roadById.get(road.id);
      if (!view) continue;
      const style = roadStyle(road.fn);
      if (road.elevated) {
        ctx.save();
        ctx.strokeStyle = '#05090c';
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = road.width + 4 / this.scale;
        ctx.translate(1.6 / this.scale, 2.4 / this.scale);
        ctx.stroke(path);
        ctx.restore();
      }
      ctx.strokeStyle = style.casing;
      ctx.lineWidth = road.width + 1.3 / this.scale;
      ctx.stroke(path);
      ctx.strokeStyle = style.color;
      ctx.lineWidth = Math.max(road.width, style.minPixels / this.scale);
      ctx.stroke(path);
      if (view.status !== 'unchanged') {
        ctx.strokeStyle = view.status === 'added' ? COLORS.plannedAdd : COLORS.plannedModify;
        ctx.globalAlpha = 0.9;
        ctx.lineWidth = Math.max(1, 1.6 / this.scale);
        ctx.setLineDash([5 / this.scale, 4 / this.scale]);
        ctx.stroke(path);
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }
    }
    if (input.layers.markings && this.scale > 0.55) this.drawMarkings(cache, input);
    return visible.length;
  }

  private drawIsolated(input: RenderInput, _view: Bounds): void {
    const ctx = this.ctx;
    const cache = this.projectionCache!;
    this.worldTransform();
    const visible = this.cull(cache).filter(road => this.roadVisible(road.fn, input.layers));
    for (const road of visible) {
      const path = cache.pathById.get(road.id);
      if (!path) continue;
      const style = roadStyle(road.fn);
      const isolated = input.isolatedRoadIds?.has(road.id);
      ctx.globalAlpha = isolated ? 1 : 0.1;
      ctx.strokeStyle = style.casing;
      ctx.lineWidth = road.width + 1.3 / this.scale;
      ctx.stroke(path);
      ctx.strokeStyle = style.color;
      ctx.lineWidth = Math.max(road.width, style.minPixels / this.scale);
      ctx.stroke(path);
      if (isolated) {
        ctx.strokeStyle = COLORS.selection;
        ctx.lineWidth = Math.max(1.2, 2 / this.scale);
        ctx.stroke(path);
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawChangedOnly(input: RenderInput): void {
    const ctx = this.ctx;
    this.worldTransform();
    for (const road of input.projection.roads) {
      if (road.status === 'unchanged') continue;
      if (!this.roadVisible(road.fn, input.layers)) continue;
      const path = this.projectionCache!.pathById.get(road.id);
      if (!path) continue;
      const style = roadStyle(road.fn);
      ctx.strokeStyle = style.casing;
      ctx.lineWidth = road.width + 1.3 / this.scale;
      ctx.stroke(path);
      ctx.strokeStyle = style.color;
      ctx.lineWidth = Math.max(road.width, style.minPixels / this.scale);
      ctx.stroke(path);
      ctx.strokeStyle = road.status === 'added' ? COLORS.plannedAdd : COLORS.plannedModify;
      ctx.lineWidth = Math.max(1.4, 2 / this.scale);
      ctx.setLineDash([6 / this.scale, 4 / this.scale]);
      ctx.stroke(path);
      ctx.setLineDash([]);
    }
  }

  private drawChangeOverlays(input: RenderInput): void {
    const ctx = this.ctx;
    const projection = input.projection;
    this.worldTransform();
    if (projection.deletedRoads.length) {
      ctx.strokeStyle = COLORS.plannedDelete;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = Math.max(1.2, 2.2 / this.scale);
      ctx.setLineDash([7 / this.scale, 5 / this.scale]);
      for (const road of projection.deletedRoads) {
        if (!this.roadVisible(road.fn, input.layers)) continue;
        const path = new Path2D();
        addPolyline(path, road.points);
        ctx.stroke(path);
        const end = road.points.at(-1);
        if (end) {
          const size = 6 / this.scale;
          ctx.beginPath();
          ctx.moveTo(end.x - size, end.z - size); ctx.lineTo(end.x + size, end.z + size);
          ctx.moveTo(end.x + size, end.z - size); ctx.lineTo(end.x - size, end.z + size);
          ctx.stroke();
        }
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    if (input.viewMode === 'planned' || input.viewMode === 'compare') {
      for (const road of projection.roads) {
        if (road.status === 'modified' && road.geometryChanged && this.roadVisible(road.fn, input.layers)) {
          const original = input.base.roadById.get(road.id);
          if (!original) continue;
          const path = new Path2D();
          addPolyline(path, original.points);
          ctx.strokeStyle = COLORS.plannedModify;
          ctx.globalAlpha = 0.55;
          ctx.lineWidth = Math.max(0.8, 1.2 / this.scale);
          ctx.setLineDash([4 / this.scale, 4 / this.scale]);
          ctx.stroke(path);
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        }
      }
    }
  }

  private drawMarkings(cache: RoadCache, input: RenderInput): void {
    if (!this.input) return;
    const ctx = this.ctx;
    const visible = this.scale < 0.22 ? cache.roads : this.cull(cache);
    ctx.save();
    this.worldTransform();
    ctx.strokeStyle = 'rgba(240,246,252,0.55)';
    ctx.lineWidth = Math.max(0.12, 0.16);
    ctx.setLineDash([3, 3]);
    for (const road of visible) {
      if (!this.roadVisible(road.fn, input.layers)) continue;
      if (road.width < 6) continue;
      if (this.scale * road.width < 9) continue;
      const path = cache.pathById.get(road.id);
      if (path) ctx.stroke(path);
    }
    ctx.setLineDash([]);
    if (this.scale > 0.7) {
      const signals = input.viewMode === 'base' ? input.base.signals : input.projection.signals;
      ctx.strokeStyle = 'rgba(240,246,252,0.82)';
      ctx.lineWidth = Math.max(0.2, 0.35);
      for (const signal of signals) {
        if (!signal.stopLine?.enabled || ('status' in signal && signal.status === 'deleted')) continue;
        const line = signal.stopLine;
        const rightX = Math.cos(signal.heading), rightZ = Math.sin(signal.heading);
        const half = line.width / 2;
        ctx.beginPath();
        ctx.moveTo(line.position.x - rightX * half, line.position.z - rightZ * half);
        ctx.lineTo(line.position.x + rightX * half, line.position.z + rightZ * half);
        ctx.stroke();
      }
    }
    if (this.scale > 1.1) {
      ctx.strokeStyle = 'rgba(235,243,250,0.34)';
      ctx.lineWidth = Math.max(0.1, 0.13);
      for (const road of visible) {
        if (!this.roadVisible(road.fn, input.layers)) continue;
        if (this.scale * road.width < 42) continue;
        const view = input.projection.roadById.get(road.id);
        if (!view || view.road.laneCount < 2) continue;
        const count = view.road.laneCount;
        for (let lane = 1; lane < count; lane++) {
          const offset = -road.width / 2 + view.road.laneWidth * lane;
          ctx.beginPath();
          for (let i = 1; i < view.points.length; i++) {
            const a = view.points[i - 1]!, b = view.points[i]!;
            const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
            if (length < 1e-6) continue;
            const nx = -dz / length, nz = dx / length;
            const x = b.x + nx * offset, z = b.z + nz * offset;
            if (i === 1) ctx.moveTo(x, z); else ctx.lineTo(x, z);
          }
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  private drawCorridor(input: RenderInput): void {
    const corridor = input.corridor;
    if (!corridor) return;
    const ctx = this.ctx;
    this.worldTransform();
    for (const roadId of corridor.roadIds) {
      const road = input.projection.roadById.get(roadId);
      if (!road) continue;
      const path = new Path2D();
      addPolyline(path, road.points);
      ctx.strokeStyle = 'rgba(52,211,153,0.20)';
      ctx.lineWidth = Math.max(6, road.width + 5);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke(path);
      ctx.strokeStyle = 'rgba(74,222,128,0.78)';
      ctx.lineWidth = Math.max(1.2, 1.8 / this.scale);
      ctx.setLineDash([7 / this.scale, 5 / this.scale]);
      ctx.stroke(path);
      ctx.setLineDash([]);
    }
    this.screenTransform();
    for (const seam of input.corridorSeams ?? []) {
      const screen = this.worldToScreen(seam.point.x, seam.point.z);
      const selected = seam.id === input.selectedSeamId;
      const color = seam.status === 'continuous' ? '#22c55e' : seam.status === 'kink' ? '#eab308' : seam.status === 'gap' ? '#f97316' : seam.status === 'grade-separated' ? '#a855f7' : '#ef4444';
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, selected ? 9 : 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#081016';
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = selected ? 2.6 : 1.8;
      ctx.stroke();
      if (seam.kind === 'junction') {
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, selected ? 4 : 2, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }
    }
    if (input.corridorPreview) {
      this.screenTransform();
      const from = this.worldToScreen(input.corridorPreview.from.x, input.corridorPreview.from.z);
      const to = this.worldToScreen(input.corridorPreview.to.x, input.corridorPreview.to.z);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
      for (const point of [from, to]) {
        ctx.beginPath();
        ctx.arc(point.x, point.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(250,204,21,0.16)';
        ctx.fill();
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }
  }

  private drawJunctions(input: RenderInput, mode: ViewMode): void {
    if (!input.layers.junctions) return;
    const ctx = this.ctx;
    this.worldTransform();
    ctx.globalAlpha = mode === 'changes' ? 0.35 : mode === 'compare' ? 0.75 : 1;
    const path = new Path2D();
    for (const junction of input.projection.junctions) {
      if (!junction.outline.length) continue;
      path.moveTo(junction.outline[0]!.x, junction.outline[0]!.z);
      for (let i = 1; i < junction.outline.length; i++) path.lineTo(junction.outline[i]!.x, junction.outline[i]!.z);
      path.closePath();
    }
    ctx.fillStyle = COLORS.junction;
    ctx.fill(path, 'nonzero');
    if (this.scale > 0.18) {
      ctx.strokeStyle = COLORS.junctionOutline;
      ctx.lineWidth = Math.max(0.25, 0.7 / this.scale);
      ctx.stroke(path);
    }
    ctx.globalAlpha = 1;
  }

  private drawFacilities(input: RenderInput, mode: ViewMode): void {
    const ctx = this.ctx;
    this.screenTransform();
    const view = this.viewBounds();
    const margin = 24;
    const inside = (x: number, z: number) => x >= view.minX - margin / this.scale && x <= view.maxX + margin / this.scale && z >= view.minZ - margin / this.scale && z <= view.maxZ + margin / this.scale;
    const signals = mode === 'base' ? input.base.signals.map(signal => ({ ...signal, status: 'unchanged' as const })) : input.projection.signals;
    const signs = mode === 'base' ? input.base.signs.map(sign => ({ ...sign, status: 'unchanged' as const })) : input.projection.signs;
    const context = mode === 'changes';
    if (input.layers.signals) {
      const drawHeads = this.scale >= 0.22;
      for (const signal of signals) {
        if (signal.status === 'deleted') continue;
        if (!inside(signal.position.x, signal.position.z)) continue;
        if (!drawHeads && signal.port !== 'north' && this.scale < 0.05) continue;
        const screen = this.worldToScreen(signal.position.x, signal.position.z);
        const changed = signal.status === 'added' || signal.status === 'modified';
        ctx.globalAlpha = context && !changed ? 0.25 : 1;
        const radius = changed ? 4.2 : drawHeads ? 3.2 : 1.8;
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = signal.status === 'added' ? COLORS.plannedAdd : signal.status === 'modified' ? COLORS.plannedModify : COLORS.signal;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#141b21';
        ctx.stroke();
        if (drawHeads) {
          const dx = Math.sin(signal.heading), dz = -Math.cos(signal.heading);
          const dir = this.worldToScreen(signal.position.x + dx * 8 / this.scale, signal.position.z + dz * 8 / this.scale);
          ctx.beginPath();
          ctx.moveTo(screen.x, screen.y);
          ctx.lineTo(screen.x + (dir.x - screen.x) * 0.8, screen.y + (dir.y - screen.y) * 0.8);
          ctx.strokeStyle = 'rgba(245,184,74,0.55)';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }
    }
    if (input.layers.signs) {
      if (this.scale >= 0.1) for (const sign of signs) {
        if (sign.status === 'deleted') continue;
        if (!inside(sign.position.x, sign.position.z)) continue;
        const screen = this.worldToScreen(sign.position.x, sign.position.z);
        const changed = sign.status === 'added' || sign.status === 'modified';
        ctx.globalAlpha = context && !changed ? 0.2 : 1;
        const type = sign.sign.type;
        ctx.fillStyle = sign.status === 'added' ? COLORS.plannedAdd : sign.status === 'modified' ? COLORS.plannedModify
          : type === 'SPEED_LIMIT' ? '#e06b62' : type === 'CHEVRON' ? '#d9b94f' : type === 'URBAN_DIRECTION' || type === 'ROAD_NAME' ? '#5b9bd5' : '#5fbf8f';
        if (this.scale >= 0.7) {
          ctx.save();
          ctx.translate(screen.x, screen.y);
          ctx.rotate(sign.heading);
          ctx.fillRect(-2.4, -2.4, 4.8, 4.8);
          ctx.strokeStyle = '#101820'; ctx.lineWidth = 0.8; ctx.strokeRect(-2.4, -2.4, 4.8, 4.8);
          ctx.restore();
        } else {
          ctx.fillRect(screen.x - 1.2, screen.y - 1.2, 2.4, 2.4);
        }
      }
    }
    ctx.globalAlpha = 1;
    if (input.layers.streetlights) {
      if (this.scale >= 0.22) for (const light of input.projection.baseStreetlights) {
        if (!inside(light.position.x, light.position.z)) continue;
        const screen = this.worldToScreen(light.position.x, light.position.z);
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 1.8, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(214,197,160,0.6)';
        ctx.fill();
      }
      for (const light of input.projection.streetlights) {
        if (mode === 'base') break;
        if (!inside(light.position.x, light.position.z)) continue;
        const screen = this.worldToScreen(light.position.x, light.position.z);
        const hx = Math.sin(light.heading), hz = -Math.cos(light.heading);
        ctx.beginPath();
        ctx.moveTo(screen.x, screen.y);
        ctx.lineTo(screen.x + hx * 11, screen.y + hz * 11);
        ctx.strokeStyle = '#ffd27a';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(screen.x + hx * 11, screen.y + hz * 11, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = '#ffcf6b';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = '#6b5b3a';
        ctx.fill();
      }
    }
    if (input.layers.landmarks && this.scale < 0.25) {
      for (const landmark of input.base.map.environment.landmarks ?? []) {
        if (!inside(landmark.position.x, landmark.position.z)) continue;
        const screen = this.worldToScreen(landmark.position.x, landmark.position.z);
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(143,166,182,0.55)';
        ctx.fill();
      }
    }
  }

  private drawPlannedMarkings(input: RenderInput, mode: ViewMode): void {
    if (mode === 'base' || !input.layers.markings || !input.projection.markings.length) return;
    const ctx = this.ctx;
    this.screenTransform();
    const view = this.viewBounds();
    for (const marking of input.projection.markings) {
      if (marking.position.x < view.minX - 50 || marking.position.x > view.maxX + 50 || marking.position.z < view.minZ - 50 || marking.position.z > view.maxZ + 50) continue;
      const screen = this.worldToScreen(marking.position.x, marking.position.z);
      const lengthPx = Math.max(6, marking.length * this.scale);
      const hx = Math.sin(marking.heading), hz = -Math.cos(marking.heading);
      const rx = Math.cos(marking.heading), rz = Math.sin(marking.heading);
      ctx.save();
      ctx.translate(screen.x, screen.y);
      ctx.strokeStyle = mode === 'changes' ? '#fbbf24' : '#f2f5f8';
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = marking.kind === 'stop-line' ? 4 : marking.kind === 'crosswalk' ? 3 : 2;
      ctx.globalAlpha = 0.85;
      if (marking.kind === 'lane-line') {
        ctx.beginPath();
        ctx.moveTo(-rx * lengthPx / 2, -rz * lengthPx / 2);
        ctx.lineTo(rx * lengthPx / 2, rz * lengthPx / 2);
        ctx.stroke();
      } else if (marking.kind === 'stop-line') {
        ctx.beginPath();
        ctx.moveTo(-rx * lengthPx / 2, -rz * lengthPx / 2);
        ctx.lineTo(rx * lengthPx / 2, rz * lengthPx / 2);
        ctx.stroke();
      } else if (marking.kind === 'arrow') {
        ctx.beginPath();
        ctx.moveTo(-hx * lengthPx / 2, -hz * lengthPx / 2);
        ctx.lineTo(hx * lengthPx / 2, hz * lengthPx / 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(hx * lengthPx / 2, hz * lengthPx / 2);
        ctx.lineTo(hx * lengthPx / 2 - hx * 7 - rx * 5, hz * lengthPx / 2 - hz * 7 - rz * 5);
        ctx.lineTo(hx * lengthPx / 2 - hx * 7 + rx * 5, hz * lengthPx / 2 - hz * 7 + rz * 5);
        ctx.closePath();
        ctx.fill();
      } else {
        for (let stripe = -2; stripe <= 2; stripe++) {
          const offset = stripe * 6;
          ctx.beginPath();
          ctx.moveTo(rx * offset - hx * lengthPx / 2, rz * offset - hz * lengthPx / 2);
          ctx.lineTo(rx * offset + hx * lengthPx / 2, rz * offset + hz * lengthPx / 2);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    }
  }

  private drawAnnotations(input: RenderInput): void {
    const ctx = this.ctx;
    const view = this.viewBounds();
    for (const annotation of input.scenario.annotations) {
      const color = annotation.color ?? COLORS.annotation;
      this.worldTransform();
      if (annotation.kind === 'region' && annotation.points.length >= 3) {
        ctx.beginPath();
        ctx.moveTo(annotation.points[0]!.x, annotation.points[0]!.z);
        for (let i = 1; i < annotation.points.length; i++) ctx.lineTo(annotation.points[i]!.x, annotation.points[i]!.z);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.14;
        ctx.fill();
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(0.6, 1.6 / this.scale);
        ctx.setLineDash([8 / this.scale, 5 / this.scale]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      } else if (annotation.points.length) {
        const point = annotation.points[0]!;
        if (point.x < view.minX || point.x > view.maxX || point.z < view.minZ || point.z > view.maxZ) continue;
        const screen = this.worldToScreen(point.x, point.z);
        this.screenTransform();
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = color; ctx.globalAlpha = 0.35; ctx.fill(); ctx.globalAlpha = 1;
        ctx.strokeStyle = color; ctx.lineWidth = 1.4; ctx.stroke();
        ctx.font = `12px ${FONT_STACK}`;
        ctx.fillStyle = color;
        const text = annotation.text || annotation.intent || '批注';
        ctx.strokeStyle = 'rgba(7,11,15,0.9)'; ctx.lineWidth = 3;
        ctx.strokeText(text, screen.x + 10, screen.y - 8);
        ctx.fillText(text, screen.x + 10, screen.y - 8);
      }
    }
    this.screenTransform();
  }

  private drawNaming(input: RenderInput): void {
    const naming = input.naming;
    if (!naming) return;
    const polyline = namingPathPolyline(naming.path, input.projection);
    const ctx = this.ctx;
    if (polyline.length >= 2) {
      this.worldTransform();
      const path = new Path2D();
      addPolyline(path, polyline);
      ctx.strokeStyle = 'rgba(34,197,94,0.28)';
      ctx.lineWidth = Math.max(8, 16 / this.scale);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke(path);
      ctx.strokeStyle = naming.invalid ? 'rgba(248,113,113,0.95)' : 'rgba(74,222,128,0.98)';
      ctx.lineWidth = Math.max(2.4, 4 / this.scale);
      ctx.setLineDash([Math.max(6, 12 / this.scale), Math.max(4, 7 / this.scale)]);
      ctx.stroke(path);
      ctx.setLineDash([]);
    }
    this.screenTransform();
    const drawHandle = (point: CityPoint, kind: 'start' | 'end' | 'anchor', index = 0) => {
      const screen = this.worldToScreen(point.x, point.z);
      ctx.beginPath();
      if (kind === 'anchor') {
        ctx.save();
        ctx.translate(screen.x, screen.y);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = '#f59e0b';
        ctx.strokeStyle = '#111827';
        ctx.lineWidth = 2;
        ctx.fillRect(-5, -5, 10, 10);
        ctx.strokeRect(-5, -5, 10, 10);
        ctx.restore();
        ctx.fillStyle = '#fde68a';
        ctx.font = '10px "Segoe UI", sans-serif';
        ctx.fillText(`锚点 ${index + 1}`, screen.x + 9, screen.y - 8);
        return;
      }
      ctx.arc(screen.x, screen.y, 9, 0, Math.PI * 2);
      ctx.fillStyle = kind === 'start' ? '#16a34a' : '#22c55e';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ecfdf5';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#052e16';
      ctx.fill();
      ctx.fillStyle = '#dcfce7';
      ctx.font = '11px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(kind === 'start' ? '起点' : '终点', screen.x, screen.y + 22);
      ctx.textAlign = 'left';
    };
    drawHandle(naming.path.start.point, 'start');
    drawHandle(naming.path.end.point, 'end');
    naming.path.anchors.forEach((anchor, index) => drawHandle(anchor.point, 'anchor', index));
    for (const branch of naming.branchPoints ?? []) {
      const screen = this.worldToScreen(branch.x, branch.z);
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 7, 0, Math.PI * 2);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 2]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  private drawHover(input: RenderInput): void {
    const hover = input.hover;
    if (!hover || hover.kind === 'annotation') return;
    this.screenTransform();
    const ctx = this.ctx;
    if (hover.kind === 'road') {
      const road = input.projection.roadById.get(hover.id) ?? input.base.roadById.get(hover.id);
      if (!road) return;
      this.worldTransform();
      const path = new Path2D();
      addPolyline(path, road.points);
      ctx.strokeStyle = COLORS.hover;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = Math.max(0.8, 1.4 / this.scale);
      ctx.setLineDash([3 / this.scale, 3 / this.scale]);
      ctx.stroke(path);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      return;
    }
    const feature = hover.kind === 'signal'
      ? input.projection.signalById.get(hover.id) ?? input.base.signalById.get(hover.id)
      : hover.kind === 'sign'
        ? input.projection.signById.get(hover.id) ?? input.base.signById.get(hover.id)
        : undefined;
    if (feature) {
      const screen = this.worldToScreen(feature.position.x, feature.position.z);
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 8, 0, Math.PI * 2);
      ctx.strokeStyle = COLORS.hover;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }

  private drawLiveRoad(input: RenderInput): void {
    if (!input.liveRoad) return;
    const ctx = this.ctx;
    const points = sampleControls(input.liveRoad.controls, input.liveRoad.modes, input.liveRoad.strength);
    this.worldTransform();
    const path = new Path2D();
    addPolyline(path, points);
    const width = input.projection.roadById.get(input.liveRoad.id)?.width ?? 7;
    ctx.strokeStyle = 'rgba(125,211,252,0.42)';
    ctx.lineWidth = Math.max(1, width);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(path);
    ctx.strokeStyle = COLORS.selection;
    ctx.lineWidth = Math.max(0.8, 2.2 / this.scale);
    ctx.setLineDash([6 / this.scale, 4 / this.scale]);
    ctx.stroke(path);
    ctx.setLineDash([]);
    this.screenTransform();
    for (const [index, point] of input.liveRoad.controls.entries()) {
      const screen = this.worldToScreen(point.x, point.z);
      const smooth = input.liveRoad.modes[index] === 'smooth';
      ctx.beginPath();
      if (smooth) ctx.arc(screen.x, screen.y, 5, 0, Math.PI * 2); else ctx.rect(screen.x - 4.5, screen.y - 4.5, 9, 9);
      ctx.fillStyle = '#0d141a';
      ctx.fill();
      ctx.strokeStyle = input.selectedNode?.index === index ? '#fbbf24' : COLORS.selection;
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
  }

  private drawLiveFacility(input: RenderInput): void {
    if (!input.liveFacility) return;
    const ctx = this.ctx;
    this.screenTransform();
    const screen = this.worldToScreen(input.liveFacility.position.x, input.liveFacility.position.z);
    const hx = Math.sin(input.liveFacility.heading), hz = -Math.cos(input.liveFacility.heading);
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, 9, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(125,211,252,0.25)';
    ctx.fill();
    ctx.strokeStyle = COLORS.selection;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(screen.x, screen.y);
    ctx.lineTo(screen.x + hx * 26, screen.y + hz * 26);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(screen.x + hx * 26, screen.y + hz * 26, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#fbbf24';
    ctx.fill();
  }

  private drawMultiSelection(input: RenderInput): void {
    if (!input.multiSelection || input.multiSelection.length < 2) return;
    const ctx = this.ctx;
    for (const item of input.multiSelection) {
      if (item.kind === 'road') {
        const road = input.projection.roadById.get(item.id);
        if (!road) continue;
        this.worldTransform();
        const path = new Path2D();
        addPolyline(path, road.points);
        ctx.strokeStyle = 'rgba(125,211,252,0.9)';
        ctx.lineWidth = Math.max(1, 2.2 / this.scale);
        ctx.setLineDash([8 / this.scale, 4 / this.scale]);
        ctx.stroke(path);
        ctx.setLineDash([]);
      } else {
        const target = this.facilityTargetPosition(input, item);
        if (!target) continue;
        this.screenTransform();
        const screen = this.worldToScreen(target.x, target.z);
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, 8, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(125,211,252,0.95)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }

  private facilityTargetPosition(input: RenderInput, item: Selection): { x: number; z: number } | undefined {
    if (item.kind === 'signal') return input.projection.signalById.get(item.id)?.position;
    if (item.kind === 'sign') return input.projection.signById.get(item.id)?.position;
    if (item.kind === 'streetlight') return input.projection.streetlightById.get(item.id)?.position;
    if (item.kind === 'marking') return input.projection.markingById.get(item.id)?.position;
    if (item.kind === 'crossing') return input.projection.crossingById.get(item.id)?.point;
    if (item.kind === 'junction') return input.projection.junctionById.get(item.id)?.junction.position;
    return undefined;
  }

  private drawControlHandles(input: RenderInput): void {
    const selection = input.selection;
    if (selection?.kind !== 'road') return;
    const road = input.projection.roadById.get(selection.id);
    if (!road) return;
    const ctx = this.ctx;
    this.screenTransform();
    const indices = input.controlIndices ?? road.controls.map((_, index) => index);
    for (const index of indices) {
      const point = road.controls[index];
      if (!point) continue;
      const screen = this.worldToScreen(point.x, point.z);
      const smooth = road.nodeModes[index] === 'smooth';
      const selected = input.selectedNode?.index === index && input.selectedNode.roadId === road.id;
      const endpoint = index === 0 || index === road.controls.length - 1;
      const radius = endpoint ? 6 : 5;
      ctx.beginPath();
      if (smooth) ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
      else ctx.rect(screen.x - radius, screen.y - radius, radius * 2, radius * 2);
      ctx.fillStyle = selected ? '#fbbf24' : endpoint ? '#7dd3fc' : '#dbe7ef';
      ctx.fill();
      ctx.strokeStyle = '#081016';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      if (selected) {
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, radius + 4, 0, Math.PI * 2);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
  }

  private drawSnap(input: RenderInput): void {
    if (!input.snap) return;
    const ctx = this.ctx;
    this.screenTransform();
    const screen = this.worldToScreen(input.snap.point.x, input.snap.point.z);
    const color = input.snap.kind === 'node' ? '#38bdf8' : input.snap.kind === 'centerline' ? '#4ade80' : input.snap.kind === 'junction' ? '#facc15' : '#60a5fa';
    const pale = input.snap.kind === 'node' ? '#bae6fd' : input.snap.kind === 'junction' ? '#fef08a' : '#bbf7d0';
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, 9, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(screen.x - 13, screen.y); ctx.lineTo(screen.x + 13, screen.y);
    ctx.moveTo(screen.x, screen.y - 13); ctx.lineTo(screen.x, screen.y + 13);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
    const label = `吸附：${input.snap.label}${input.snap.roadName ? ` · ${input.snap.roadName}` : ''}`;
    ctx.font = `11px ${FONT_STACK}`;
    const width = ctx.measureText(label).width + 14;
    const x = screen.x + 16, y = screen.y - 28;
    ctx.fillStyle = 'rgba(10,20,26,0.92)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(x, y, width, 22);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = pale;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + 7, y + 11);
  }

  private drawCrossings(input: RenderInput): void {
    if (input.viewMode === 'base' || !input.projection.crossings.length) return;
    const ctx = this.ctx;
    this.screenTransform();
    for (const crossing of input.projection.crossings) {
      const screen = this.worldToScreen(crossing.point.x, crossing.point.z);
      const color = crossing.mode === 'at-grade' ? '#fbbf24' : crossing.mode === 'grade-separated' ? '#7dd3fc' : '#c084fc';
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 7, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(10,18,24,0.9)';
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.font = `700 10px ${FONT_STACK}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(crossing.mode === 'at-grade' ? '＋' : crossing.mode === 'grade-separated' ? '＝' : '?', screen.x, screen.y);
    }
  }

  private drawSelection(input: RenderInput): void {    const selection = input.selection;
    if (!selection) return;
    const ctx = this.ctx;
    this.screenTransform();
    if (selection.kind === 'road') {
      const road = input.projection.roadById.get(selection.id) ?? input.base.roadById.get(selection.id);
      if (!road) return;
      this.worldTransform();
      const path = new Path2D();
      addPolyline(path, road.points);
      ctx.strokeStyle = COLORS.selection;
      ctx.lineWidth = Math.max(1.2, 2.4 / this.scale);
      ctx.setLineDash([10 / this.scale, 5 / this.scale]);
      ctx.stroke(path);
      ctx.setLineDash([]);
      this.screenTransform();
    } else if (selection.kind === 'junction') {
      const junction = input.projection.junctionById.get(selection.id);
      if (!junction) return;
      this.worldTransform();
      ctx.beginPath();
      ctx.moveTo(junction.outline[0]!.x, junction.outline[0]!.z);
      for (let i = 1; i < junction.outline.length; i++) ctx.lineTo(junction.outline[i]!.x, junction.outline[i]!.z);
      ctx.closePath();
      ctx.strokeStyle = COLORS.selection; ctx.lineWidth = Math.max(1, 2 / this.scale); ctx.stroke();
    } else if (selection.kind === 'signal' || selection.kind === 'sign' || selection.kind === 'streetlight' || selection.kind === 'marking' || selection.kind === 'crossing') {
      const target = (() => {
        if (selection.kind === 'signal') return input.projection.signalById.get(selection.id) ?? input.base.signalById.get(selection.id);
        if (selection.kind === 'sign') return input.projection.signById.get(selection.id) ?? input.base.signById.get(selection.id);
        if (selection.kind === 'streetlight') return input.projection.streetlightById.get(selection.id);
        if (selection.kind === 'marking') return input.projection.markingById.get(selection.id);
        const crossing = input.projection.crossingById.get(selection.id);
        return crossing ? { position: crossing.point, heading: 0 } : undefined;
      })();
      if (!target) return;
      this.screenTransform();
      const screen = this.worldToScreen(target.position.x, target.position.z);
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 11, 0, Math.PI * 2);
      ctx.strokeStyle = COLORS.selection; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(screen.x - 15, screen.y); ctx.lineTo(screen.x + 15, screen.y);
      ctx.moveTo(screen.x, screen.y - 15); ctx.lineTo(screen.x, screen.y + 15);
      ctx.strokeStyle = 'rgba(125,211,252,0.45)'; ctx.lineWidth = 1; ctx.stroke();
      if (selection.kind === 'signal' || selection.kind === 'sign' || selection.kind === 'streetlight') {
        const heading = 'heading' in target ? target.heading : 0;
        const handleX = screen.x + Math.sin(heading) * 30, handleY = screen.y - Math.cos(heading) * 30;
        ctx.beginPath();
        ctx.moveTo(screen.x, screen.y);
        ctx.lineTo(handleX, handleY);
        ctx.strokeStyle = 'rgba(251,191,36,0.8)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(handleX, handleY, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#fbbf24';
        ctx.fill();
      }
    }
  }

  private drawDraft(input: RenderInput): void {
    const ctx = this.ctx;
    if (!input.draft || !input.draft.points.length) return;
    const controls = input.draft.points.map(point => ({ ...point }));
    const modes = [...input.draft.modes];
    const strength = [...input.draft.strength];
    if (input.draft.cursor) {
      controls.push({ ...input.draft.cursor });
      modes.push(input.draft.cursorMode ?? 'corner');
      strength.push(0.65);
    }
    const sampled = sampleControls(controls, modes, strength);
    this.worldTransform();
    const path = new Path2D();
    addPolyline(path, sampled);
    ctx.strokeStyle = 'rgba(125,211,252,0.42)';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(path);
    ctx.strokeStyle = COLORS.selection;
    ctx.lineWidth = Math.max(0.8, 2.2 / this.scale);
    ctx.setLineDash([7 / this.scale, 4 / this.scale]);
    ctx.stroke(path);
    ctx.setLineDash([]);
    this.screenTransform();
    for (const [index, point] of input.draft.points.entries()) {
      const screen = this.worldToScreen(point.x, point.z);
      const smooth = input.draft.modes[index] === 'smooth';
      ctx.beginPath();
      if (smooth) ctx.arc(screen.x, screen.y, 5, 0, Math.PI * 2); else ctx.rect(screen.x - 4.5, screen.y - 4.5, 9, 9);
      ctx.fillStyle = '#0d141a'; ctx.fill();
      ctx.strokeStyle = smooth ? '#c084fc' : COLORS.selection;
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
  }

  private drawProbe(input: RenderInput): void {
    if (!input.probe) return;
    const ctx = this.ctx;
    this.worldTransform();
    ctx.strokeStyle = 'rgba(125,211,252,0.75)';
    ctx.lineWidth = Math.max(1, 1.6 / this.scale);
    ctx.setLineDash([6 / this.scale, 5 / this.scale]);
    for (const id of input.probe.roadIds) {
      const road = input.projection.roadById.get(id);
      if (!road) continue;
      const path = new Path2D();
      addPolyline(path, road.points);
      ctx.stroke(path);
    }
    ctx.setLineDash([]);
    this.screenTransform();
    const screen = this.worldToScreen(input.probe.x, input.probe.z);
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, 5, 0, Math.PI * 2);
    ctx.strokeStyle = COLORS.selection; ctx.lineWidth = 1.6; ctx.stroke();
  }

  private drawLabels(input: RenderInput): void {
    if (!input.layers.names && !input.showRoadIds) return;
    if (!this.labelCache || Math.abs(this.labelCache.scale - this.scale) > 1e-9) {
      this.invalidateLabels();
      return;
    }
    const ctx = this.ctx;
    this.screenTransform();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const isolated = input.isolatedRoadIds;
    for (const anchor of this.labelCache.anchors) {
      if (isolated && anchor.label.kind === 'road' && !isolated.has(anchor.label.id.split('#')[0]!.replace('road:', ''))) continue;
      const screen = this.worldToScreen(anchor.world.x, anchor.world.z);
      if (screen.x < -80 || screen.x > this.width + 80 || screen.y < -40 || screen.y > this.height + 40) continue;
      ctx.save();
      ctx.translate(screen.x, screen.y);
      ctx.rotate(anchor.label.angle);
      const fontSize = anchor.label.kind === 'landmark' ? 12 : anchor.label.kind === 'annotation' ? 12 : 12;
      ctx.font = `${fontSize}px ${FONT_STACK}`;
      ctx.lineWidth = 3.2;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(7,11,15,0.88)';
      ctx.strokeText(anchor.label.text, 0, 0);
      ctx.fillStyle = anchor.label.kind === 'landmark' ? '#9fb4c5' : anchor.label.kind === 'annotation' ? COLORS.annotation : '#e4edf5';
      ctx.fillText(anchor.label.text, 0, 0);
      ctx.restore();
    }
    if (input.showRoadIds && this.scale > 0.35) {
      ctx.font = `9px ${FONT_STACK}`;
      ctx.fillStyle = 'rgba(154,178,196,0.75)';
      ctx.textAlign = 'left';
      for (const road of this.cull(this.projectionCache!)) {
        if (!road.points.length) continue;
        const index = Math.floor(road.points.length / 2);
        const point = road.points[index]!;
        const screen = this.worldToScreen(point.x, point.z);
        if (screen.x < 0 || screen.x > this.width || screen.y < 0 || screen.y > this.height) continue;
        ctx.fillText(road.id, screen.x + 5, screen.y + 10);
      }
    }
  }

  private rebuildLabels(): void {
    const input = this.input;
    if (!input) return;
    const onlyNames = input.layers.names;
    if (!onlyNames && !input.showRoadIds) { this.labelCache = { scale: this.scale, anchors: [] }; return; }
    const candidates: LabelCandidate[] = [];
    const roads = input.viewMode === 'base' ? input.base.roads : input.projection.roads;
    const isolated = input.isolatedRoadIds;
    for (const road of roads) {
      const roadId = road.road.id;
      if (isolated && !isolated.has(roadId)) continue;
      if (!road.named || !onlyNames) continue;
      candidates.push({
        id: `road:${roadId}`, text: road.routeNumber ? `${road.routeNumber} ${road.name}` : road.name,
        points: road.points, kind: 'road',
        priority: road.fn === 'expressway' ? 100 : road.fn === 'arterial' ? 85 : road.fn === 'collector' ? 65 : road.fn === 'ramp' ? 60 : 40,
        minLengthPixels: road.fn === 'local' ? 130 : 60,
        maxLabels: road.fn === 'expressway' ? 3 : 2,
      });
    }
    if (onlyNames && this.scale < 0.2) {
      const groups = new Map<string, { name: string; routeNumber?: string; length: number; bestLength: number; points: CityPoint[] }>();
      for (const road of roads) {
        if (!road.named) continue;
        if (isolated && !isolated.has(road.road.id)) continue;
        const current = groups.get(road.groupKey);
        if (!current) {
          groups.set(road.groupKey, { name: road.name, routeNumber: road.routeNumber, length: road.length, bestLength: road.length, points: road.points });
        } else {
          current.length += road.length;
          if (road.length > current.bestLength) { current.bestLength = road.length; current.points = road.points; }
        }
      }
      const top = [...groups.values()].sort((a, b) => b.length - a.length).slice(0, 28);
      for (const group of top) {
        candidates.push({
          id: `group:${group.name}`, text: group.routeNumber ? `${group.routeNumber} ${group.name}` : group.name,
          points: group.points, kind: 'road', priority: 130, minLengthPixels: 0, maxLabels: 1,
        });
      }
    }
    for (const annotation of input.viewMode === 'base' ? [] : input.scenario.annotations) {
      const point = annotation.points[0];
      if (!point) continue;
      candidates.push({ id: `annotation:${annotation.id}`, text: annotation.text || annotation.intent || '批注', points: [point], kind: 'annotation', priority: 30, offset: { x: 0, y: -12 } });
    }
    const placed = placeLabels(candidates, point => this.worldToScreen(point.x, point.z), {
      width: this.width, height: this.height, fontSize: 12, maxLabels: 320, padding: 12,
    });
    const anchors: LabelAnchor[] = placed.map(label => {
      const world = this.screenToWorld(label.x, label.y);
      return { label, world };
    });
    this.labelCache = { scale: this.scale, anchors };
  }

  private drawBox(input: RenderInput): void {
    if (!input.box) return;
    const ctx = this.ctx;
    const a = this.worldToScreen(input.box.from.x, input.box.from.z);
    const b = this.worldToScreen(input.box.to.x, input.box.to.z);
    ctx.fillStyle = 'rgba(104,169,255,0.14)';
    ctx.strokeStyle = 'rgba(104,169,255,0.9)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    ctx.setLineDash([]);
  }
}


