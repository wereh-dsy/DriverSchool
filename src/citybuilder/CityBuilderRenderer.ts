import { laneCountOf, laneWidthOf, medianTypeOf, medianWidthOf, ROAD_PRESETS, roadWidth } from './presets';
import {
  nameAt, pointOnPolyline, pointOnRoadAt, roadSample, tangentAt,
} from './geometry';
import { objectCenter, objectPolyline, riverPolygon } from './CityObjects';
import type {
  AgentResult, CityObject, CityObjectType, CityProject, ControlPoint, EngineeringWork, Junction, Marking, Point,
  RoadCrossing, RoadPath, SnapTarget, Streetlight, ToolId, TrafficSignal,
} from './types';

export interface RenderState {
  selectedRoadId?: string;
  selectedRoadIds?: string[];
  selectedNode?: number;
  selectedNodeKeys?: Array<{ roadId: string; index: number }>;
  selectionBox?: { start: Point; current: Point };
  hoverRoadId?: string;
  tool: ToolId;
  presetId: RoadPath['presetId'];
  draft?: { controls: ControlPoint[]; cursor?: Point; cursorMode?: NodeMode };
  snap?: SnapTarget;
  selectedCrossingId?: string;
  selectedJunctionId?: string;
  selectedMarkingId?: string;
  selectedSignalId?: string;
  selectedLightId?: string;
  selectedObjectId?: string;
  selectedObjectIds?: string[];
  objectDraft?: { type: CityObjectType; points: Point[]; cursor?: Point; buildingMode?: 'point' | 'area' };
  agentPreview?: { result: AgentResult; selected: string[] };
  naming?: { roadId: string; start: number; end: number; name: string };
  pendingConnection?: { from: Point; to: Point };
  extent?: { roadId: string; end: 'start' | 'end' };
}

type NodeMode = ControlPoint['mode'];

export class CityBuilderRenderer {
  private ctx: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private dpr = 1;
  centerX = 0;
  centerZ = 0;
  scale = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D unavailable');
    this.ctx = context;
    this.resize();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = Math.max(1, Math.round(rect.width));
    this.height = Math.max(1, Math.round(rect.height));
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  worldToScreen(x: number, z: number): { x: number; y: number } {
    return { x: (x - this.centerX) * this.scale + this.width / 2, y: (z - this.centerZ) * this.scale + this.height / 2 };
  }

  screenToWorld(x: number, y: number): Point {
    return { x: this.centerX + (x - this.width / 2) / this.scale, y: 0, z: this.centerZ + (y - this.height / 2) / this.scale };
  }

  viewBounds(): { minX: number; maxX: number; minZ: number; maxZ: number } {
    const halfX = this.width / 2 / this.scale, halfZ = this.height / 2 / this.scale;
    return { minX: this.centerX - halfX, maxX: this.centerX + halfX, minZ: this.centerZ - halfZ, maxZ: this.centerZ + halfZ };
  }

  fit(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, padding = 80): void {
    this.centerX = (bounds.minX + bounds.maxX) / 2;
    this.centerZ = (bounds.minZ + bounds.maxZ) / 2;
    const scaleX = (this.width - padding * 2) / Math.max(10, bounds.maxX - bounds.minX);
    const scaleZ = (this.height - padding * 2) / Math.max(10, bounds.maxZ - bounds.minZ);
    this.scale = Math.max(0.01, Math.min(20, Math.min(scaleX, scaleZ)));
  }

  focus(point: Point, scale?: number): void {
    this.centerX = point.x; this.centerZ = point.z;
    if (scale) this.scale = Math.max(0.01, Math.min(40, scale));
  }

  zoomAt(screenX: number, screenY: number, factor: number): void {
    const before = this.screenToWorld(screenX, screenY);
    this.scale = Math.max(0.01, Math.min(40, this.scale * factor));
    const after = this.screenToWorld(screenX, screenY);
    this.centerX += before.x - after.x;
    this.centerZ += before.z - after.z;
  }

  panBy(dx: number, dy: number): void {
    this.centerX -= dx / this.scale;
    this.centerZ -= dy / this.scale;
  }

  render(project: CityProject, state: RenderState): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = '#0b1218';
    ctx.fillRect(0, 0, this.width, this.height);
    if (project.layers.grid) this.drawGrid();
    this.drawBounds(project);
    if (project.layers.objects) {
      for (const object of project.cityObjects) if (object.type !== 'building' && object.type !== 'landmark') this.drawCityObject(object, state);
    }
    const roads = project.roads;
    const selectedIds = new Set(state.selectedRoadIds?.length ? state.selectedRoadIds : state.selectedRoadId ? [state.selectedRoadId] : []);
    if (project.layers.roads) {
      for (const road of roads) if (!selectedIds.has(road.id)) this.drawRoad(project, road, false, state);
      for (const road of roads) if (selectedIds.has(road.id)) this.drawRoad(project, road, true, state);
    }
    if (project.layers.objects) {
      for (const object of project.cityObjects) if (object.type === 'building' || object.type === 'landmark') this.drawCityObject(object, state);
    }
    if (project.layers.facilities) for (const work of project.engineering) this.drawEngineering(project, work);
    if (project.layers.junctions) for (const junction of project.junctions) this.drawJunction(junction, state);
    if (project.layers.facilities) {
      for (const junction of project.junctions) this.drawLaneConnections(junction, state);
      for (const marking of project.markings) this.drawMarking(marking, state);
      for (const signal of project.signals) this.drawSignal(signal, state);
      for (const light of project.streetlights) this.drawStreetlight(light, state);
    }
    if (project.layers.names) this.drawNames(project, state);
    if (project.layers.crossings) for (const crossing of project.crossings) this.drawCrossing(crossing, state);
    if (project.layers.elevation) this.drawElevationBadges(project);
    if (project.layers.controls && (state.tool === 'nodes' || state.selectedNodeKeys?.length)) {
      for (const road of roads) if (selectedIds.has(road.id)) this.drawControls(road, state);
    }
    if (state.draft) this.drawDraft(project, state);
    if (state.naming) this.drawNamingHandles(project, state.naming);
    if (state.snap) this.drawSnap(state.snap);
    if (state.objectDraft) this.drawObjectDraft(state.objectDraft);
    if (state.selectionBox) {
      const a = this.worldToScreen(state.selectionBox.start.x, state.selectionBox.start.z);
      const b = this.worldToScreen(state.selectionBox.current.x, state.selectionBox.current.z);
      ctx.fillStyle = 'rgba(94,234,212,0.08)';
      ctx.strokeStyle = 'rgba(94,234,212,0.8)';
      ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
      ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.setLineDash([]);
    }
    if (state.agentPreview) this.drawAgentPreview(project, state.agentPreview);
    if (state.pendingConnection) this.drawPendingConnection(state.pendingConnection);
    this.drawScale();
    this.drawHint(project);
  }

  private drawGrid(): void {
    const ctx = this.ctx;
    const view = this.viewBounds();
    let step = 50;
    while (step * this.scale < 32) step *= 2;
    while (step * this.scale > 140) step /= 2;
    const startX = Math.floor(view.minX / step) * step;
    const startZ = Math.floor(view.minZ / step) * step;
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(55,78,93,0.34)';
    ctx.beginPath();
    for (let x = startX; x <= view.maxX; x += step) {
      const a = this.worldToScreen(x, view.minZ), b = this.worldToScreen(x, view.maxZ);
      ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
    }
    for (let z = startZ; z <= view.maxZ; z += step) {
      const a = this.worldToScreen(view.minX, z), b = this.worldToScreen(view.maxX, z);
      ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
    const axis = this.worldToScreen(0, 0);
    ctx.strokeStyle = 'rgba(95,130,152,0.65)';
    ctx.beginPath();
    ctx.moveTo(0, axis.y); ctx.lineTo(this.width, axis.y);
    ctx.moveTo(axis.x, 0); ctx.lineTo(axis.x, this.height);
    ctx.stroke();
    ctx.fillStyle = 'rgba(120,150,170,0.65)';
    ctx.font = '10px "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    for (let x = startX; x <= view.maxX; x += step) {
      const p = this.worldToScreen(x, view.minZ);
      ctx.fillText(`${Math.round(x)}`, p.x + 2, p.y - 3);
    }
  }

  private drawBounds(project: CityProject): void {
    const ctx = this.ctx;
    const a = this.worldToScreen(project.bounds.minX, project.bounds.minZ);
    const b = this.worldToScreen(project.bounds.maxX, project.bounds.maxZ);
    ctx.strokeStyle = 'rgba(88,174,214,0.25)';
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 6]);
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.setLineDash([]);
  }

  private roadScreenPath(project: CityProject, road: RoadPath): { sample: ReturnType<typeof roadSample>; path: Path2D; width: number } {
    const sample = roadSample(project, road);
    const path = new Path2D();
    sample.points.forEach((point, index) => {
      const screen = this.worldToScreen(point.x, point.z);
      if (index === 0) path.moveTo(screen.x, screen.y); else path.lineTo(screen.x, screen.y);
    });
    return { sample, path, width: Math.max(2, roadWidth(road) * this.scale) };
  }

  private drawRoad(project: CityProject, road: RoadPath, selected: boolean, state: RenderState): void {
    const { sample, path, width } = this.roadScreenPath(project, road);
    if (sample.points.length < 2) return;
    const ctx = this.ctx;
    const preset = ROAD_PRESETS[road.presetId] ?? ROAD_PRESETS.local;
    const elevated = sample.ys.some(y => y > 0.5);
    const tunneled = sample.ys.some(y => y < -0.5);
    if (selected) {
      ctx.strokeStyle = 'rgba(74,222,128,0.28)';
      ctx.lineWidth = width + 14;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.stroke(path);
    }
    if (elevated) {
      ctx.save();
      ctx.translate(5, 7);
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = width + 3;
      ctx.lineCap = 'round';
      ctx.stroke(path);
      ctx.restore();
    }
    ctx.strokeStyle = '#0a1117';
    ctx.lineWidth = width + 2.4;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.stroke(path);
    ctx.strokeStyle = tunneled ? '#2a3540' : selected ? '#bfe8ff' : preset.color;
    ctx.lineWidth = width;
    ctx.stroke(path);
    if (width > 7) this.drawMarkings(project, road, sample, width, preset.marking, selected);
    if (state.hoverRoadId === road.id && !selected) {
      ctx.strokeStyle = 'rgba(125,211,252,0.6)';
      ctx.lineWidth = Math.max(1, width * 0.1);
      ctx.stroke(path);
    }
  }

  private drawMarkings(project: CityProject, road: RoadPath, sample: ReturnType<typeof roadSample>, width: number, marking: string, selected: boolean): void {
    const ctx = this.ctx;
    const points = sample.points;
    const laneWidth = laneWidthOf(road);
    const median = medianWidthOf(road);
    const medianType = medianTypeOf(road);
    const laneCount = laneCountOf(road);
    const twoWay = (road.travelDirection ?? 'two-way') === 'two-way';
    const nearJunction = (point: Point) => project.junctions.some(junction => junction.roadIds.includes(road.id) && Math.hypot(point.x - junction.point.x, point.z - junction.point.z) < junction.radius + 28) || project.junctions.some(junction => junction.roadIds.includes(road.id) && road.controls.some(control => Math.hypot(control.x - junction.point.x, control.z - junction.point.z) < junction.radius + 3));
    const strokeOffsetLine = (offsets: number[], dashed: boolean, color: string, lineWidth: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      for (const offset of offsets) {
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1]!, b = points[i]!;
          const ta = tangentAt(road, sample.t[i - 1] ?? 0).angle, tb = tangentAt(road, sample.t[i] ?? 0).angle;
          const ax = a.x + Math.cos(ta) * offset, az = a.z + Math.sin(ta) * offset;
          const bx = b.x + Math.cos(tb) * offset, bz = b.z + Math.sin(tb) * offset;
          const as = this.worldToScreen(ax, az), bs = this.worldToScreen(bx, bz);
          const mid = { x: (a.x + b.x) / 2, y: 0, z: (a.z + b.z) / 2 };
          const solid = nearJunction(mid);
          ctx.setLineDash(dashed && !solid ? [8, 7] : []);
          ctx.beginPath(); ctx.moveTo(as.x, as.y); ctx.lineTo(bs.x, bs.y); ctx.stroke();
        }
      }
      ctx.setLineDash([]);
    };
    ctx.save();
    ctx.globalAlpha = selected ? 0.85 : 0.65;
    const centerline: Point[] = points;
    if (medianType === 'barrier') {
      ctx.strokeStyle = '#283640'; ctx.lineWidth = Math.max(3, median * this.scale + 2);
      ctx.beginPath(); centerline.forEach((point, index) => { const screen = this.worldToScreen(point.x, point.z); if (index) ctx.lineTo(screen.x, screen.y); else ctx.moveTo(screen.x, screen.y); }); ctx.stroke();
      ctx.strokeStyle = 'rgba(148,163,184,0.6)'; ctx.lineWidth = Math.max(1, median * this.scale - 1); ctx.stroke();
      strokeOffsetLine([median / 2, -median / 2], false, 'rgba(246,195,67,0.9)', Math.max(0.8, this.scale * 0.2));
    } else if (medianType === 'double-yellow') {
      strokeOffsetLine([0.22, -0.22], false, '#f6c343', Math.max(1, this.scale * 0.3));
    } else if (medianType === 'single-yellow') {
      strokeOffsetLine([0], false, '#f6c343', Math.max(1, this.scale * 0.3));
    } else if (marking === 'center-dashed') {
      strokeOffsetLine([0], true, '#e4edf5', Math.max(0.7, this.scale * 0.18));
    }
    // Same-direction lane dividers: dashed away from junctions, solid within the approach zone.
    ctx.globalAlpha = selected ? 0.68 : 0.45;
    const dividerColor = 'rgba(235,242,247,0.9)';
    if (width >= 12) {
      if (twoWay) {
        const leftCount = Math.ceil(laneCount / 2);
        const rightCount = Math.floor(laneCount / 2);
        const offsets: number[] = [];
        for (let lane = 1; lane < leftCount; lane++) offsets.push(-(median / 2 + laneWidth * lane));
        for (let lane = 1; lane < rightCount; lane++) offsets.push(median / 2 + laneWidth * lane);
        strokeOffsetLine(offsets, true, dividerColor, Math.max(0.65, this.scale * 0.14));
      } else {
        const span = laneCount * laneWidth;
        const offsets = Array.from({ length: laneCount - 1 }, (_, index) => -span / 2 + laneWidth * (index + 1));
        strokeOffsetLine(offsets, true, dividerColor, Math.max(0.65, this.scale * 0.14));
      }
    }
    // Outer road edge lines.
    ctx.globalAlpha = selected ? 0.7 : 0.4;
    ctx.strokeStyle = '#e4edf5';
    ctx.lineWidth = Math.max(0.6, this.scale * 0.12);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      for (let i = 0; i < points.length; i++) {
        const tangent = tangentAt(road, sample.t[i] ?? 0);
        const px = points[i]!.x - tangent.z * side * width / 2 / this.scale;
        const pz = points[i]!.z + tangent.x * side * width / 2 / this.scale;
        const screen = this.worldToScreen(px, pz);
        if (i === 0) ctx.moveTo(screen.x, screen.y); else ctx.lineTo(screen.x, screen.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  private roundedPolygon(points: Point[], radius: number): Array<{ x: number; y: number }> {
    if (points.length < 3) return points.map(point => this.worldToScreen(point.x, point.z));
    const out: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < points.length; i++) {
      const prev = points[(i + points.length - 1) % points.length]!, current = points[i]!, next = points[(i + 1) % points.length]!;
      const inLength = Math.hypot(current.x - prev.x, current.z - prev.z);
      const outLength = Math.hypot(next.x - current.x, next.z - current.z);
      const r = Math.min(radius, inLength * 0.32, outLength * 0.32);
      const start = { x: current.x + (prev.x - current.x) / Math.max(0.001, inLength) * r, z: current.z + (prev.z - current.z) / Math.max(0.001, inLength) * r };
      const end = { x: current.x + (next.x - current.x) / Math.max(0.001, outLength) * r, z: current.z + (next.z - current.z) / Math.max(0.001, outLength) * r };
      for (let step = 0; step <= 4; step++) {
        const t = step / 4, mt = 1 - t;
        out.push(this.worldToScreen(mt * mt * start.x + 2 * mt * t * current.x + t * t * end.x, mt * mt * start.z + 2 * mt * t * current.z + t * t * end.z));
      }
    }
    return out;
  }

  private drawCityObject(object: CityObject, state: RenderState): void {
    const ctx = this.ctx;
    const selected = state.selectedObjectIds?.includes(object.id) || object.id === state.selectedObjectId;
    const center = objectCenter(object);
    const centerScreen = this.worldToScreen(center.x, center.z);
    ctx.save();
    if (object.type === 'river') {
      const polygon = riverPolygon(object).map(point => this.worldToScreen(point.x, point.z));
      if (polygon.length > 2) {
        ctx.beginPath(); polygon.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.closePath();
        ctx.fillStyle = selected ? 'rgba(56,189,248,0.32)' : 'rgba(56,189,248,0.2)';
        ctx.fill(); ctx.strokeStyle = selected ? '#7dd3fc' : 'rgba(125,211,252,0.65)'; ctx.lineWidth = selected ? 2 : 1; ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(125,211,252,0.55)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
      const line = objectPolyline(object).map(point => this.worldToScreen(point.x, point.z));
      ctx.beginPath(); line.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.stroke(); ctx.setLineDash([]);
    } else if (object.type === 'terrain') {
      const points = object.geometry.points.map(point => this.worldToScreen(point.x, point.z));
      if (points.length > 2) {
        ctx.beginPath(); points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.closePath();
        ctx.fillStyle = selected ? 'rgba(101,163,13,0.3)' : 'rgba(77,124,15,0.2)'; ctx.fill();
        ctx.strokeStyle = selected ? '#bef264' : 'rgba(163,230,53,0.65)'; ctx.lineWidth = selected ? 2 : 1.2; ctx.setLineDash([7, 5]); ctx.stroke(); ctx.setLineDash([]);
        ctx.save(); ctx.clip();
        ctx.strokeStyle = 'rgba(190,242,100,0.12)'; ctx.lineWidth = 1;
        for (let x = -this.height; x < this.width + this.height; x += 14) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + this.height, this.height); ctx.stroke(); }
        ctx.restore();
      }
    } else if (object.type === 'public') {
      const points = object.geometry.points.map(point => this.worldToScreen(point.x, point.z));
      if (points.length > 2) { ctx.beginPath(); points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.closePath(); ctx.fillStyle = 'rgba(22,163,74,0.22)'; ctx.fill(); ctx.strokeStyle = selected ? '#86efac' : 'rgba(134,239,172,0.6)'; ctx.lineWidth = selected ? 2 : 1; ctx.stroke(); }
    } else if (object.type === 'building') {
      if (object.geometry.kind === 'polygon') {
        const points = object.geometry.points.map(point => this.worldToScreen(point.x, point.z));
        if (points.length > 2) { ctx.beginPath(); points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.closePath(); ctx.fillStyle = selected ? 'rgba(251,146,60,0.32)' : 'rgba(251,146,60,0.2)'; ctx.fill(); ctx.strokeStyle = selected ? '#fdba74' : 'rgba(253,186,116,0.7)'; ctx.lineWidth = selected ? 2 : 1; ctx.stroke(); }
      } else {
        const size = object.heightHint === 'high' ? 11 : object.heightHint === 'low' ? 6 : 8;
        ctx.fillStyle = selected ? 'rgba(251,146,60,0.9)' : 'rgba(251,146,60,0.75)';
        ctx.fillRect(centerScreen.x - size / 2, centerScreen.y - size / 2, size, size);
        ctx.strokeStyle = '#fdba74'; ctx.lineWidth = 1; ctx.strokeRect(centerScreen.x - size / 2, centerScreen.y - size / 2, size, size);
      }
    } else if (object.type === 'landmark') {
      ctx.fillStyle = selected ? '#fbbf24' : 'rgba(251,191,36,0.8)';
      ctx.beginPath(); ctx.moveTo(centerScreen.x, centerScreen.y - 10); ctx.lineTo(centerScreen.x + 8, centerScreen.y); ctx.lineTo(centerScreen.x, centerScreen.y + 10); ctx.lineTo(centerScreen.x - 8, centerScreen.y); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#fef3c7'; ctx.lineWidth = 1; ctx.stroke();
    } else {
      const points = object.geometry.points.map(point => this.worldToScreen(point.x, point.z));
      if (points.length > 2) { ctx.beginPath(); points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.closePath(); ctx.fillStyle = 'rgba(167,139,250,0.18)'; ctx.fill(); ctx.strokeStyle = selected ? '#c4b5fd' : 'rgba(196,181,253,0.6)'; ctx.lineWidth = selected ? 2 : 1; ctx.stroke(); }
    }
    if (this.scale >= 0.2) {
      ctx.font = '600 10px "Segoe UI", "Microsoft YaHei", sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const label = `${object.name}${object.locked ? ' 🔒' : ''}`;
      const textWidth = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(7,15,21,0.85)'; ctx.fillRect(centerScreen.x + 10, centerScreen.y - 22, textWidth + 10, 17);
      ctx.fillStyle = selected ? '#fef3c7' : '#dbeafe'; ctx.fillText(label, centerScreen.x + 15, centerScreen.y - 13);
    }
    if (selected) {
      ctx.strokeStyle = 'rgba(251,191,36,0.8)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.arc(centerScreen.x, centerScreen.y, 18, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      for (const point of object.geometry.points) {
        const screen = this.worldToScreen(point.x, point.z);
        ctx.fillStyle = '#fbbf24'; ctx.fillRect(screen.x - 3.5, screen.y - 3.5, 7, 7);
        ctx.strokeStyle = '#111827'; ctx.lineWidth = 1; ctx.strokeRect(screen.x - 3.5, screen.y - 3.5, 7, 7);
      }
    }
    ctx.restore();
  }

  private drawObjectDraft(draft: NonNullable<RenderState['objectDraft']>): void {
    const ctx = this.ctx;
    const points = draft.points.map(point => this.worldToScreen(point.x, point.z));
    if (draft.cursor) points.push(this.worldToScreen(draft.cursor.x, draft.cursor.z));
    if (!points.length) return;
    ctx.save();
    ctx.strokeStyle = draft.type === 'river' ? '#7dd3fc' : '#fbbf24';
    ctx.fillStyle = draft.type === 'river' ? 'rgba(56,189,248,0.16)' : 'rgba(251,191,36,0.12)';
    ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
    if (draft.type === 'river' && points.length > 1) {
      ctx.save(); ctx.setLineDash([]); ctx.globalAlpha = 0.25; ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = Math.max(4, 18 * this.scale); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.stroke(); ctx.restore();
    }
    if (draft.type !== 'river' && points.length > 2) {
      ctx.beginPath(); points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.closePath(); ctx.fill(); ctx.stroke();
    } else {
      ctx.beginPath(); points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const point of points) { ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.arc(point.x, point.y, 4, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }

  private drawAgentPreview(project: CityProject, preview: NonNullable<RenderState['agentPreview']>): void {
    const ctx = this.ctx;
    for (const change of preview.result.changes) {
      if (!preview.selected.includes(change.id)) continue;
      const object = change.object ?? project.cityObjects.find(item => item.id === change.objectId);
      if (!object) continue;
      const points = object.geometry.points.map(point => this.worldToScreen(point.x, point.z));
      if (!points.length) continue;
      ctx.save();
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = change.action === 'add' ? '#4ade80' : change.action === 'delete' ? '#f87171' : '#fbbf24';
      ctx.fillStyle = change.action === 'add' ? 'rgba(74,222,128,0.18)' : change.action === 'delete' ? 'rgba(248,113,113,0.16)' : 'rgba(251,191,36,0.16)';
      ctx.lineWidth = 2; ctx.setLineDash(change.action === 'delete' ? [6, 5] : []);
      ctx.beginPath(); points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
      if (object.geometry.kind !== 'point') ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  private drawEngineering(project: CityProject, work: EngineeringWork): void {
    const road = project.roads.find(item => item.id === work.roadId);
    if (!road) return;
    const ctx = this.ctx;
    const width = roadWidth(road);
    const steps = Math.max(4, Math.round((work.endT - work.startT) * 80));
    const left: Array<{ x: number; y: number }> = [];
    const right: Array<{ x: number; y: number }> = [];
    const center: Array<{ x: number; y: number }> = [];
    for (let i = 0; i <= steps; i++) {
      const t = work.startT + (work.endT - work.startT) * (i / steps);
      const point = pointOnRoadAt(road, t);
      const angle = tangentAt(road, t).angle;
      const nx = Math.cos(angle), nz = Math.sin(angle);
      const screen = this.worldToScreen(point.x, point.z);
      center.push(screen);
      left.push(this.worldToScreen(point.x + nx * width / 2, point.z + nz * width / 2));
      right.push(this.worldToScreen(point.x - nx * width / 2, point.z - nz * width / 2));
    }
    const over = work.kind === 'bridge' || work.kind === 'overpass';
    ctx.save();
    if (over) {
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = Math.max(3, width * this.scale + 5);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.beginPath(); center.forEach((point, index) => index ? ctx.lineTo(point.x + 3, point.y + 4) : ctx.moveTo(point.x + 3, point.y + 4)); ctx.stroke();
      ctx.strokeStyle = 'rgba(125,211,252,0.75)';
      ctx.lineWidth = 1.4;
      for (const edge of [left, right]) { ctx.beginPath(); edge.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.stroke(); }
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(165,243,252,0.55)';
      ctx.beginPath(); center.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.stroke();
    } else {
      ctx.strokeStyle = work.kind === 'culvert' ? 'rgba(251,191,36,0.75)' : 'rgba(167,139,250,0.8)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 5]);
      ctx.beginPath(); center.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 2;
      for (const edge of [left, right]) { ctx.beginPath(); edge.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.stroke(); }
      ctx.lineWidth = 3;
      for (const [a, b] of [[left[0], right[0]], [left.at(-1), right.at(-1)]]) {
        if (!a || !b) continue;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
    }
    const portal = left[0];
    if (portal) {
      ctx.fillStyle = over ? 'rgba(125,211,252,0.9)' : 'rgba(196,181,253,0.9)';
      ctx.font = '9px "Segoe UI", sans-serif';
      const label = work.kind === 'bridge' ? '桥' : work.kind === 'overpass' ? '高架' : work.kind === 'tunnel' ? '隧道' : '涵洞';
      ctx.fillText(label, portal.x + 4, portal.y - 5);
    }
    ctx.restore();
  }

  private drawJunction(junction: Junction, state: RenderState): void {
    if (junction.polygon.length < 3) return;
    const ctx = this.ctx;
    const selected = junction.id === state.selectedJunctionId;
    ctx.save();
    ctx.beginPath();
    const rounded = this.roundedPolygon(junction.polygon, Math.min(6, junction.radius * 0.22));
    rounded.forEach((point, index) => {
      if (index) ctx.lineTo(point.x, point.y); else ctx.moveTo(point.x, point.y);
    });
    ctx.closePath();
    ctx.fillStyle = selected ? 'rgba(42,65,78,0.98)' : 'rgba(29,44,54,0.98)';
    ctx.fill();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = selected ? 'rgba(94,234,212,0.95)' : 'rgba(116,145,161,0.7)';
    ctx.lineWidth = selected ? 2 : 1.2;
    ctx.stroke();
    const center = this.worldToScreen(junction.point.x, junction.point.z);
    if (this.scale >= 0.25) {
      const label = junction.type === 'cross' ? '十字' : junction.type === 't-junction' ? '丁字' : junction.type === 'y-junction' ? 'Y 型' : junction.type === 'oblique' ? '斜交' : junction.type === 'multi' ? '多进口' : '复杂';
      ctx.fillStyle = selected ? 'rgba(94,234,212,0.95)' : 'rgba(170,195,209,0.75)';
      ctx.font = '10px "Segoe UI", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, center.x, center.y - 2);
      if (junction.signalized) {
        ctx.fillStyle = '#5eead4'; ctx.beginPath(); ctx.arc(center.x, center.y + 11, 2.5, 0, Math.PI * 2); ctx.fill();
      }
    }
    if (selected) {
      const handle = this.worldToScreen(junction.point.x + junction.radius, junction.point.z);
      ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.arc(handle.x, handle.y, 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  private drawLaneConnections(junction: Junction, state: RenderState): void {
    const selected = junction.id === state.selectedJunctionId;
    if (!selected && this.scale < 0.5) return;
    const ctx = this.ctx;
    const colors: Record<string, string> = { straight: 'rgba(94,234,212,0.7)', left: 'rgba(251,191,36,0.8)', right: 'rgba(125,211,252,0.8)', uturn: 'rgba(248,113,113,0.8)' };
    ctx.save();
    for (const connection of junction.laneConnections) {
      ctx.strokeStyle = colors[connection.movement] ?? colors.straight!;
      ctx.lineWidth = selected ? 1.8 : 1;
      ctx.setLineDash(connection.unresolved ? [2, 4] : []);
      ctx.beginPath();
      connection.points.forEach((point, index) => {
        const screen = this.worldToScreen(point.x, point.z);
        if (index) ctx.lineTo(screen.x, screen.y); else ctx.moveTo(screen.x, screen.y);
      });
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawMarking(marking: Marking, state: RenderState): void {
    const ctx = this.ctx;
    const screen = this.worldToScreen(marking.position.x, marking.position.z);
    const selected = marking.id === state.selectedMarkingId;
    const scale = this.scale;
    ctx.save();
    ctx.translate(screen.x, screen.y);
    ctx.rotate(marking.heading - Math.PI / 2);
    ctx.fillStyle = selected ? 'rgba(255,220,120,0.95)' : 'rgba(232,240,246,0.9)';
    ctx.strokeStyle = selected ? '#fbbf24' : 'rgba(232,240,246,0.8)';
    if (marking.kind === 'stop-line') {
      ctx.fillRect(-marking.length * scale / 2, -Math.max(1.5, marking.width * scale / 2), marking.length * scale, Math.max(2.5, marking.width * scale));
    } else if (marking.kind === 'crosswalk') {
      const length = marking.length * scale, depth = Math.max(4, marking.width * scale);
      for (let x = -length / 2; x < length / 2; x += 9) ctx.fillRect(x, -depth / 2, 4.5, depth);
    } else if (marking.kind === 'arrow') {
      const length = Math.max(12, marking.length * scale);
      const laneMovement = marking.laneMovement ?? marking.movement ?? 'straight';
      const hasLeft = laneMovement === 'left' || laneMovement === 'left-straight' || laneMovement === 'all';
      const hasRight = laneMovement === 'right' || laneMovement === 'straight-right' || laneMovement === 'all';
      const hasStraight = laneMovement === 'straight' || laneMovement === 'left-straight' || laneMovement === 'straight-right' || laneMovement === 'all';
      const hasUturn = laneMovement === 'uturn';
      ctx.lineWidth = Math.max(1.5, scale * 0.2);
      ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
      const head = (x: number, y: number, angle: number) => {
        ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-6, -4); ctx.lineTo(-6, 4); ctx.closePath(); ctx.fill(); ctx.restore();
      };
      if (hasStraight) {
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(length, 0); ctx.stroke();
        head(length, 0, 0);
      }
      if (hasLeft) {
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(length * 0.32, 0); ctx.lineTo(length * 0.58, -length * 0.3); ctx.stroke();
        head(length * 0.58, -length * 0.3, -Math.PI / 4);
      }
      if (hasRight) {
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(length * 0.32, 0); ctx.lineTo(length * 0.58, length * 0.3); ctx.stroke();
        head(length * 0.58, length * 0.3, Math.PI / 4);
      }
      if (hasUturn) {
        ctx.beginPath(); ctx.moveTo(length * 0.15, 0); ctx.lineTo(length * 0.15, -length * 0.35);
        ctx.quadraticCurveTo(length * 0.15, -length * 0.55, length * 0.45, -length * 0.55);
        ctx.quadraticCurveTo(length * 0.75, -length * 0.55, length * 0.75, -length * 0.2); ctx.stroke();
        head(length * 0.75, -length * 0.2, Math.PI / 2);
      }
    } else if (marking.kind === 'no-cross') {
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(-marking.length * scale / 2, 0); ctx.lineTo(marking.length * scale / 2, 0); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-marking.length * scale / 2, 3); ctx.lineTo(marking.length * scale / 2, 3); ctx.stroke();
    } else if (marking.kind === 'hatch') {
      const length = Math.max(8, marking.length * scale);
      const depth = Math.max(5, marking.width * scale);
      ctx.lineWidth = 1.2;
      for (let x = -length / 2; x < length / 2; x += 6) {
        ctx.beginPath(); ctx.moveTo(x, -depth / 2); ctx.lineTo(x + 4, depth / 2); ctx.stroke();
      }
      ctx.strokeRect(-length / 2, -depth / 2, length, depth);
    } else {
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 5]);
      ctx.beginPath(); ctx.moveTo(-marking.length * scale / 2, 0); ctx.lineTo(marking.length * scale / 2, 0); ctx.stroke();
    }
    ctx.restore();
    if (selected) {
      ctx.strokeStyle = 'rgba(251,191,36,0.6)';
      ctx.beginPath(); ctx.arc(screen.x, screen.y, 10, 0, Math.PI * 2); ctx.stroke();
    }
  }

  private drawSignal(signal: TrafficSignal, state: RenderState): void {
    const ctx = this.ctx;
    const screen = this.worldToScreen(signal.position.x, signal.position.z);
    const selected = signal.id === state.selectedSignalId;
    ctx.save();
    ctx.translate(screen.x, screen.y);
    ctx.rotate(signal.heading - Math.PI / 2);
    ctx.fillStyle = selected ? 'rgba(251,191,36,0.35)' : 'rgba(8,15,20,0.92)';
    ctx.strokeStyle = selected ? '#fbbf24' : 'rgba(180,200,212,0.7)';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(-4, -7, 8, 14, 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = signal.group === 'A' ? '#5eead4' : '#fbbf24';
    ctx.beginPath(); ctx.arc(0, 2, 2.2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    if (selected) { ctx.strokeStyle = '#fbbf24'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.arc(screen.x, screen.y, 13, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
  }

  private drawStreetlight(light: Streetlight, state: RenderState): void {
    const ctx = this.ctx;
    const screen = this.worldToScreen(light.position.x, light.position.z);
    const selected = light.id === state.selectedLightId;
    const small = this.scale < 0.5;
    ctx.save();
    ctx.fillStyle = 'rgba(253,224,71,0.14)';
    ctx.beginPath(); ctx.arc(screen.x, screen.y, selected ? 9 : small ? 3 : 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = selected ? '#fbbf24' : 'rgba(253,224,71,0.9)';
    ctx.beginPath(); ctx.arc(screen.x, screen.y, selected ? 3.2 : small ? 1.1 : 2.2, 0, Math.PI * 2); ctx.fill();
    if (small && !selected) { ctx.restore(); return; }
    const dir = this.worldToScreen(light.position.x + Math.sin(light.heading) * 5, light.position.z - Math.cos(light.heading) * 5);
    ctx.strokeStyle = selected ? '#fbbf24' : 'rgba(253,224,71,0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(screen.x, screen.y); ctx.lineTo(dir.x, dir.y); ctx.stroke();
    ctx.restore();
  }

  private drawNames(project: CityProject, state: RenderState): void {
    if (this.scale < 0.12) return;
    const ctx = this.ctx;
    ctx.font = '600 12px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const used: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const road of project.roads) {
      const points = roadSample(project, road).points;
      if (points.length < 2) continue;
      const ranges = road.nameRanges.length ? road.nameRanges : [{ id: '', start: 0.35, end: 0.65, name: road.name }];
      for (const range of ranges) {
        const baseT = (range.start + range.end) / 2;
        const candidates = [baseT, baseT + 0.16, baseT - 0.16, range.start + 0.12, range.end - 0.12]
          .filter(t => t > 0.04 && t < 0.96 && t > range.start + 0.02 && t < range.end - 0.02);
        let t = baseT;
        let point = pointOnPolyline(points, t);
        let chosen = false;
        for (const candidate of candidates) {
          const candidatePoint = pointOnPolyline(points, candidate);
          const nearJunction = project.junctions.some(junction => Math.hypot(candidatePoint.x - junction.point.x, candidatePoint.z - junction.point.z) < junction.radius + 12);
          if (!nearJunction) { t = candidate; point = candidatePoint; chosen = true; break; }
        }
        if (!chosen) continue;
        const screen = this.worldToScreen(point.x, point.z);
        if (screen.x < 20 || screen.x > this.width - 20 || screen.y < 20 || screen.y > this.height - 20) continue;
        const text = range.name || nameAt(road, t);
        if (!text) continue;
        const width = ctx.measureText(text).width;
        if (used.some(item => Math.abs(item.x - screen.x) < (item.w + width) / 2 + 16 && Math.abs(item.y - screen.y) < 28)) continue;
        const rawAngle = tangentAt(road, t).angle;
        const angle = rawAngle > Math.PI / 2 ? rawAngle - Math.PI : rawAngle < -Math.PI / 2 ? rawAngle + Math.PI : rawAngle;
        ctx.save();
        ctx.translate(screen.x, screen.y - Math.max(7, roadWidth(road) * this.scale / 2 + 8));
        ctx.rotate(angle);
        ctx.lineWidth = 3.4;
        ctx.strokeStyle = 'rgba(7,12,17,0.92)';
        ctx.strokeText(text, 0, 0);
        ctx.fillStyle = state.selectedRoadId === road.id ? '#d9f99d' : '#e6eef5';
        ctx.fillText(text, 0, 0);
        ctx.restore();
        used.push({ x: screen.x, y: screen.y, w: width, h: 14 });
      }
    }
  }

  private drawElevationBadges(project: CityProject): void {
    if (this.scale < 0.15) return;
    const ctx = this.ctx;
    ctx.font = '10px "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const road of project.roads) {
      const sample = roadSample(project, road);
      const maxY = Math.max(...sample.ys), minY = Math.min(...sample.ys);
      if (Math.max(Math.abs(maxY), Math.abs(minY)) < 0.5) continue;
      const index = sample.ys.reduce((best, value, i) => Math.abs(value) > Math.abs(sample.ys[best] ?? 0) ? i : best, 0);
      const point = pointOnPolyline(sample.points, sample.t[index] ?? 0.5);
      const screen = this.worldToScreen(point.x, point.z);
      if (screen.x < 20 || screen.x > this.width - 20 || screen.y < 20 || screen.y > this.height - 20) continue;
      const label = maxY >= Math.abs(minY) ? `↑ ${maxY.toFixed(1)} m` : `↓ ${minY.toFixed(1)} m`;
      ctx.fillStyle = 'rgba(7,15,21,0.88)';
      ctx.fillRect(screen.x + 10, screen.y + 8, ctx.measureText(label).width + 8, 16);
      ctx.fillStyle = maxY >= Math.abs(minY) ? '#7dd3fc' : '#fbbf24';
      ctx.fillText(label, screen.x + 14, screen.y + 16);
    }
  }

  private drawControls(road: RoadPath, state: RenderState): void {
    const ctx = this.ctx;
    const indices = this.controlIndices(road, state.selectedNode);
    for (const index of indices) {
      const control = road.controls[index]!;
      const screen = this.worldToScreen(control.x, control.z);
      const selected = state.selectedNode === index || (state.selectedNodeKeys ?? []).some(key => key.roadId === road.id && key.index === index);
      const endpoint = index === 0 || index === road.controls.length - 1;
      const radius = endpoint ? 6.5 : 5;
      ctx.beginPath();
      if (control.mode === 'smooth') ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
      else ctx.rect(screen.x - radius, screen.y - radius, radius * 2, radius * 2);
      ctx.fillStyle = selected ? '#fbbf24' : endpoint ? '#7dd3fc' : '#e2e8f0';
      ctx.fill();
      ctx.strokeStyle = '#07121a';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      if (selected) {
        ctx.beginPath();
        ctx.arc(screen.x, screen.y, radius + 4, 0, Math.PI * 2);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    }
  }

  private controlIndices(road: RoadPath, selected?: number): number[] {
    if (road.controls.length <= 16) return road.controls.map((_, index) => index);
    const keep = new Set<number>([0, road.controls.length - 1]);
    if (selected !== undefined) keep.add(selected);
    let last = this.worldToScreen(road.controls[0]!.x, road.controls[0]!.z);
    for (let index = 1; index < road.controls.length - 1; index++) {
      const control = road.controls[index]!;
      const screen = this.worldToScreen(control.x, control.z);
      const distance = Math.hypot(screen.x - last.x, screen.y - last.y);
      if ((control.mode === 'smooth' ? distance >= 12 : distance >= 24) && keep.size < 32) {
        keep.add(index);
        last = screen;
      }
    }
    keep.add(road.controls.length - 1);
    return [...keep].sort((a, b) => a - b);
  }

  private drawCrossing(crossing: RoadCrossing, state: RenderState): void {
    const ctx = this.ctx;
    const screen = this.worldToScreen(crossing.point.x, crossing.point.z);
    const selected = crossing.id === state.selectedCrossingId;
    const color = crossing.relation === 'same' ? '#94a3b8'
      : crossing.relation === 'agent' ? '#c084fc'
        : crossing.relation.endsWith('over') ? '#38bdf8' : '#f97316';
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, selected ? 10 : 5, 0, Math.PI * 2);
    ctx.fillStyle = '#07121a';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = selected ? 3 : 1.8;
    ctx.stroke();
    if (crossing.relation !== 'same') {
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, selected ? 4 : 2, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
    if (selected) {
      const labels: Record<string, string> = {
        'same': '同层', 'a-over': 'A 上跨 B', 'b-over': 'B 上跨 A',
        'a-under': 'A 下穿 B', 'b-under': 'B 下穿 A', agent: '交给 Agent',
      };
      ctx.font = '11px "Segoe UI", sans-serif';
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.fillText(labels[crossing.relation] ?? '', screen.x + 14, screen.y - 8);
    }
  }

  private drawDraft(project: CityProject, state: RenderState): void {
    const draft = state.draft!;
    const controls = draft.controls.map(item => ({ ...item }));
    if (draft.cursor) controls.push({ ...draft.cursor, mode: draft.cursorMode ?? 'corner', strength: 0.65 });
    if (!controls.length) return;
    const preview: RoadPath = { id: 'draft', name: '', presetId: state.presetId, controls, speedLimit: 0, nameRanges: [], speedRanges: [], elevationKeys: [] };
    const sample = roadSample(project, preview);
    const ctx = this.ctx;
    const path = new Path2D();
    sample.points.forEach((point, index) => {
      const screen = this.worldToScreen(point.x, point.z);
      if (index === 0) path.moveTo(screen.x, screen.y); else path.lineTo(screen.x, screen.y);
    });
    const width = Math.max(3, roadWidth(preview) * this.scale);
    ctx.strokeStyle = 'rgba(52,211,153,0.42)';
    ctx.lineWidth = width;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.stroke(path);
    ctx.strokeStyle = '#6ee7b7';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([8, 5]);
    ctx.stroke(path);
    ctx.setLineDash([]);
    for (const control of controls) {
      const screen = this.worldToScreen(control.x, control.z);
      ctx.beginPath();
      if (control.mode === 'smooth') ctx.arc(screen.x, screen.y, 5, 0, Math.PI * 2);
      else ctx.rect(screen.x - 4.5, screen.y - 4.5, 9, 9);
      ctx.fillStyle = '#061018';
      ctx.fill();
      ctx.strokeStyle = control.mode === 'smooth' ? '#c084fc' : '#7dd3fc';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
  }

  private drawNamingHandles(project: CityProject, naming: { roadId: string; start: number; end: number; name: string }): void {
    const road = project.roads.find(item => item.id === naming.roadId);
    if (!road) return;
    const sample = roadSample(project, road);
    const ctx = this.ctx;
    const path = new Path2D();
    sample.points.forEach((point, index) => {
      const screen = this.worldToScreen(point.x, point.z);
      if (index === 0) path.moveTo(screen.x, screen.y); else path.lineTo(screen.x, screen.y);
    });
    ctx.strokeStyle = 'rgba(34,197,94,0.28)';
    ctx.lineWidth = Math.max(8, roadWidth(road) * this.scale + 8);
    ctx.stroke(path);
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 5]);
    ctx.stroke(path);
    ctx.setLineDash([]);
    for (const t of [naming.start, naming.end]) {
      const point = pointOnPolyline(sample.points, t);
      const screen = this.worldToScreen(point.x, point.z);
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#16a34a';
      ctx.fill();
      ctx.strokeStyle = '#ecfdf5';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }

  private drawSnap(snap: SnapTarget): void {
    const screen = this.worldToScreen(snap.point.x, snap.point.z);
    const ctx = this.ctx;
    const color = snap.kind === 'endpoint' ? '#38bdf8' : snap.kind === 'centerline' ? '#4ade80' : '#facc15';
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
    const label = `吸附：${snap.kind === 'endpoint' ? '道路端点' : snap.kind === 'centerline' ? '道路中心线 · 将自动生成路口' : '路口'} · ${snap.roadName}`;
    ctx.font = '11px "Segoe UI", sans-serif';
    const width = ctx.measureText(label).width + 14;
    ctx.fillStyle = 'rgba(7,15,21,0.94)';
    ctx.strokeStyle = color;
    ctx.fillRect(screen.x + 15, screen.y - 29, width, 22);
    ctx.strokeRect(screen.x + 15, screen.y - 29, width, 22);
    ctx.fillStyle = '#e6f7ff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, screen.x + 22, screen.y - 18);
  }

  private drawPendingConnection(line: { from: Point; to: Point }): void {
    const a = this.worldToScreen(line.from.x, line.from.z), b = this.worldToScreen(line.to.x, line.to.z);
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawScale(): void {
    const ctx = this.ctx;
    let meters = 10;
    while (meters * this.scale < 70) meters *= 2;
    const pixels = meters * this.scale;
    const x = 18, y = this.height - 26;
    ctx.strokeStyle = '#c9dce9';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x + pixels, y);
    ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4);
    ctx.moveTo(x + pixels, y - 4); ctx.lineTo(x + pixels, y + 4);
    ctx.stroke();
    ctx.fillStyle = '#a9c0d0';
    ctx.font = '11px "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${meters} m`, x + pixels + 8, y + 4);
  }

  private drawHint(project: CityProject): void {
    if (project.roads.length || project.cityObjects.length) return;
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(210,230,242,0.75)';
    ctx.font = '14px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('空白城市。选择道路预设，使用“画路”开始建设。', this.width / 2, 54);
  }
}
