import type { InterchangeOverlay } from './InterchangeWorkbench';
import { terrainHeightAt } from './RoadElevation';
import { laneCountOf, laneWidthOf, medianTypeOf, medianWidthOf, ROAD_PRESETS, roadWidth } from './presets';
import {
  nameAt, planarRoadSample, pointOnPolyline, pointOnRoadAt, roadBounds, roadGuideStations, roadSample, roadStationAt, tangentAt, tangentOnSample,
} from './geometry';
import { objectBounds, objectCenter, objectPolyline, railwayTracks, riverPolygon } from './CityObjects';
import { JUNCTION_LAYOUT_LABELS } from './JunctionPresets';
import type { DrawingAngleGuide } from './RoadDrawingSnap';
import type { PlanningOverlay } from './PlanningWorkbench';
import { roadSpecAt, roadWidthAt } from './RoadSpecifications';
import { previewGradeTransitionSpecs, roadSectionStructureAt } from './RoadGradeTransitions';
import { roadRangePoints } from './RoadSections';
import { STRUCTURE_LABELS } from './ExpresswayBuilder';
import { resolveCrossingLayers, roadDisplayName } from './RoadDirections';
import {
  auditRoadElevationAndStructures, detectStructureConflicts, isFullSpanBaseUnit,
  roadElevationAtT, type RoadStructureHandleKind, structureBaseBreakdown, structureRampMarkers,
} from './RoadStructures';
import { offsetControls } from './RoadEditing';
import { placeLabels } from '../citymap/LabelPlacer';
import { facilityCategorySpec, facilityCenter, landUseCategorySpec } from './SpatialPlanning';
import { effectiveRouteCode, inferRouteNetworkKind } from './HighwayAndTollSystem';
import { roundaboutForJunction } from './RoundaboutSystem';
import type {
  AgentResult, CityObject, CityObjectType, CityProject, ControlPoint, EngineeringWork,
  Junction, Marking, Point, RoadCrossing, RoadPath, SnapTarget, ToolId, TrafficSignal,
} from './types';

export interface RenderState {
  interchange?: InterchangeOverlay;
  liveEditing?: boolean;
  selectedRoadId?: string;
  selectedRoadIds?: string[];
  selectedNode?: number;
  selectedNodeKeys?: Array<{ roadId: string; index: number }>;
  selectionBox?: { start: Point; current: Point };
  hoverRoadId?: string;
  hoverSample?: { roadId: string; t: number; world: Point };
  tool: ToolId;
  presetId: RoadPath['presetId'];
  draft?: { controls: ControlPoint[]; cursor?: Point; cursorMode?: NodeMode; height?: number; structure?: import('./types').RoadStructure; divided?: boolean };
  snap?: SnapTarget;
  angleGuide?: DrawingAngleGuide;
  selectedCrossingId?: string;
  selectedJunctionId?: string;
  selectedTollPlazaId?: string;
  selectedRoundaboutId?: string;
  selectedMarkingId?: string;
  selectedSignalId?: string;
  selectedLightId?: string;
  selectedObjectId?: string;
  selectedObjectIds?: string[];
  selectedFacilityId?: string;
  selectedFacilityIds?: string[];
  selectedDevelopmentAreaId?: string;
  selectedBlockIds?: string[];
  objectDraft?: { type: CityObjectType; points: Point[]; cursor?: Point; buildingMode?: 'point' | 'area' };
  spatialDraft?: { kind: 'facility' | 'developmentArea'; points: Point[]; cursor?: Point; label?: string; color?: string };
  objectGuide?: DrawingAngleGuide;
  agentPreview?: { result: AgentResult; selected: string[] };
  naming?: { roadId: string; start: number; end: number; name: string; steps?: import('./types').NamingStep[]; anchors?: Array<{ roadId: string; t: number }> };
  pendingConnection?: { from: Point; to: Point };
  extent?: { roadId: string; end: 'start' | 'end' };
  planning?: PlanningOverlay;
  selectedTransitionId?: string;
  selectedSectionRange?: { roadId: string; start: number; end: number };
  gradeTransitionPick?: { roadId: string; t: number; nodeIndex?: number };
  gradeTransitionPreview?: { roadId: string; t: number; nodeIndex?: number; upgradedSide: 'after' | 'before'; targetPresetId: RoadPath['presetId'] };
  structureAdjust?: { roadId: string; unitId?: string; activeKind?: RoadStructureHandleKind | 'anchor'; activeId?: string };
}

type NodeMode = ControlPoint['mode'];

export class CityBuilderRenderer {
  private ctx: CanvasRenderingContext2D;
  private nameLabels: Array<{roadId:string;t:number;x:number;y:number;width:number;angle:number}>=[];
  hitName(x:number,y:number): {roadId:string;t:number}|undefined { return this.nameLabels.find(l=>{const dx=x-l.x,dy=y-l.y,c=Math.cos(l.angle),s=Math.sin(l.angle);return Math.abs(dx*c+dy*s)<l.width/2+4&&Math.abs(-dx*s+dy*c)<10;}); }
  private sceneCache?: HTMLCanvasElement;
  private cachedProject?: CityProject;
  private sceneKey = '';
  private sceneJunctions?: CityProject['junctions'];
  private sceneRevision = -1;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private structureAuditCache = new WeakMap<CityProject, { revision: number; structLen: number; crossingLen: number; roadLen: number; roadIds: ReadonlySet<string>; conflicts: ReturnType<typeof detectStructureConflicts>; warnings: ReturnType<typeof auditRoadElevationAndStructures> }>();
  private signalIndex?: { project: CityProject; source: TrafficSignal[]; revision: number; length: number;
    byJunction: Map<string, TrafficSignal[]>; byId: Map<string, TrafficSignal> };
  private frameBounds = { minX: -Infinity, maxX: Infinity, minZ: -Infinity, maxZ: Infinity };
  private roadJunctions = new Map<string, Junction[]>();
  private visibleRoads: RoadPath[] = [];
  private visibleJunctions: Junction[] = [];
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

  private boundsVisible(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, padding = 0): boolean {
    const view = this.frameBounds;
    return bounds.maxX + padding >= view.minX && bounds.minX - padding <= view.maxX && bounds.maxZ + padding >= view.minZ && bounds.minZ - padding <= view.maxZ;
  }

  private pointVisible(point: Point, screenPadding = 32, worldPadding = 0): boolean {
    const pad = screenPadding / this.scale + worldPadding, view = this.frameBounds;
    return point.x + pad >= view.minX && point.x - pad <= view.maxX && point.z + pad >= view.minZ && point.z - pad <= view.maxZ;
  }

  private pointsVisible(points: readonly Point[], padding = 0): boolean {
    const bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (const p of points) { bounds.minX = Math.min(bounds.minX, p.x); bounds.maxX = Math.max(bounds.maxX, p.x); bounds.minZ = Math.min(bounds.minZ, p.z); bounds.maxZ = Math.max(bounds.maxZ, p.z); }
    return this.boundsVisible(bounds, padding);
  }

  render(project: CityProject, state: RenderState): void {
    // Cursor, construction previews and clocks never invalidate the expensive map layer.
    if (typeof document === 'undefined') { this.renderScene(project, state); return; }
    this.sceneCache ??= document.createElement('canvas');
    const key = JSON.stringify([project.revision, project.layers, this.centerX, this.centerZ, this.scale, this.canvas.width, this.canvas.height,
      state.planning?.temporaryGrid, state.tool, state.presetId, state.selectedRoadId, state.selectedRoadIds, state.selectedNode, state.selectedNodeKeys, state.selectedObjectId, state.selectedObjectIds,
      state.selectedFacilityId, state.selectedFacilityIds, state.selectedDevelopmentAreaId, state.selectedBlockIds,
      state.selectedJunctionId, state.selectedTollPlazaId, state.selectedRoundaboutId, state.selectedCrossingId, state.selectedMarkingId, state.selectedLightId]);
    if (state.liveEditing || this.cachedProject !== project || key !== this.sceneKey) {
      this.renderScene(project, { ...state, hoverRoadId: undefined, interchange: undefined, draft: undefined, snap: undefined, angleGuide: undefined, naming: undefined, planning: state.planning?.temporaryGrid ? { ports: [], temporaryGrid: true } : undefined, pendingConnection: undefined, objectDraft: undefined, spatialDraft: undefined, objectGuide: undefined, selectionBox: undefined, agentPreview: undefined, selectedTransitionId: undefined, selectedSectionRange: undefined, gradeTransitionPick: undefined, gradeTransitionPreview: undefined, structureAdjust: undefined });
      if (this.sceneCache.width !== this.canvas.width || this.sceneCache.height !== this.canvas.height) {
        this.sceneCache.width = this.canvas.width;
        this.sceneCache.height = this.canvas.height;
      } else {
        this.sceneCache.getContext('2d')!.clearRect?.(0, 0, this.sceneCache.width, this.sceneCache.height);
      }
      this.sceneCache.getContext('2d')!.drawImage(this.canvas, 0, 0);
      this.cachedProject = project; this.sceneKey = state.liveEditing ? '' : key;
    } else {
      this.ctx.clearRect(0, 0, this.width, this.height); this.ctx.drawImage(this.sceneCache, 0, 0, this.width, this.height);
    }
    this.drawHoverRoadOverlay(project, state);
    this.drawActiveSignals(project, state);
    if (state.draft) this.drawDraft(project, state);
    if (state.angleGuide) this.drawAngleGuide(state.angleGuide);
    if (state.naming) this.drawNamingHandles(project, state.naming);
    if (state.snap) this.drawSnap(project, state.snap);
    else if (state.hoverSample) this.drawHoverElevation(project, state.hoverSample);
    if (state.structureAdjust) this.drawStructureAdjustHandles(project, state.structureAdjust);
    if (state.objectDraft) this.drawObjectDraft(state.objectDraft);
    if (state.spatialDraft) this.drawSpatialDraft(state.spatialDraft);
    if (state.objectGuide) this.drawAngleGuide(state.objectGuide);
    if (state.pendingConnection) this.drawPendingConnection(state.pendingConnection);
    if (state.agentPreview) this.drawAgentPreview(project, state.agentPreview);
    if (state.planning) this.drawPlanning(project, state.planning);
    if (state.interchange) this.drawInterchange(state.interchange);
    if (state.selectedSectionRange) this.drawSelectedSectionRange(project, state.selectedSectionRange);
    this.drawGradeTransitions(project, state);
    if (state.gradeTransitionPreview || state.gradeTransitionPick) this.drawGradeTransitionOverlay(project, state);
    if (project.mainServiceConnections?.length && this.scale >= 0.16) {
      for (const grp of project.mainServiceConnections) {
        if (!this.pointVisible(grp.anchorPoint, 40)) continue;
        const sc = this.worldToScreen(grp.anchorPoint.x, grp.anchorPoint.z);
        const color = grp.status === 'conflict' ? '#fb7185' : grp.frozen ? '#34d399' : '#38bdf8';
        const tag = grp.status === 'conflict' ? '⚠ 主辅连接冲突' : grp.frozen ? `🔒 ${grp.form === 'shared' ? '主辅同高' : '四匝道已冻结'}` : grp.agentDelegated ? 'Agent 主辅连接' : '主辅草案';
        this.ctx.save();
        this.ctx.font = '600 10px "Segoe UI", sans-serif';
        const w = this.ctx.measureText(tag).width + 10;
        this.ctx.fillStyle = 'rgba(7, 15, 21, 0.88)';
        this.ctx.strokeStyle = color;
        this.ctx.lineWidth = 1.2;
        this.ctx.fillRect(sc.x - w / 2, sc.y - 22, w, 16);
        this.ctx.strokeRect(sc.x - w / 2, sc.y - 22, w, 16);
        this.ctx.fillStyle = color;
        this.ctx.textAlign = 'center';
        this.ctx.textBaseline = 'middle';
        this.ctx.fillText(tag, sc.x, sc.y - 14);
        this.ctx.restore();
      }
    }
    if (state.selectionBox) { const a = this.worldToScreen(state.selectionBox.start.x, state.selectionBox.start.z), b = this.worldToScreen(state.selectionBox.current.x, state.selectionBox.current.z); this.ctx.fillStyle = 'rgba(94,234,212,.08)'; this.ctx.strokeStyle = '#5eead4'; this.ctx.lineWidth = 1; this.ctx.strokeRect(Math.min(a.x,b.x),Math.min(a.y,b.y),Math.abs(a.x-b.x),Math.abs(a.y-b.y)); }
  }
  private drawActiveSignals(project: CityProject, state: RenderState): void {
    if (!project.layers.facilities || (!state.selectedJunctionId && !state.selectedSignalId)) return;
    let index = this.signalIndex;
    if (!index || index.project !== project || index.source !== project.signals || index.revision !== project.revision || index.length !== project.signals.length) {
      const byJunction = new Map<string, TrafficSignal[]>(), byId = new Map<string, TrafficSignal>();
      for (const signal of project.signals) {
        byId.set(signal.id, signal);
        const group = byJunction.get(signal.junctionId);
        if (group) group.push(signal); else byJunction.set(signal.junctionId, [signal]);
      }
      index = { project, source: project.signals, revision: project.revision, length: project.signals.length, byJunction, byId };
      this.signalIndex = index;
    }
    const junctionId = state.selectedJunctionId ?? index.byId.get(state.selectedSignalId!)?.junctionId;
    if (!junctionId) return;
    for (const signal of index.byJunction.get(junctionId) ?? []) if (this.pointVisible(signal.position, 20)) this.drawSignal(signal, state);
  }
  private renderScene(project: CityProject, state: RenderState): void {
    const ctx = this.ctx;
    this.frameBounds = this.viewBounds();
    if(!project.layers.names)this.nameLabels=[];
    if (this.sceneJunctions !== project.junctions || this.sceneRevision !== project.revision || state.liveEditing) {
    this.sceneJunctions = project.junctions; this.sceneRevision = project.revision; this.roadJunctions.clear();
    for (const junction of project.junctions) for (const id of junction.roadIds) {
      const list = this.roadJunctions.get(id); if (list) list.push(junction); else this.roadJunctions.set(id, [junction]);
    }
    }
    this.visibleRoads = project.roads.filter(road => {
      let width = roadWidth(road);
      for (const spec of road.sectionSpecs ?? []) width = Math.max(width, roadWidth(roadSpecAt(road, (spec.start + spec.end) / 2)));
      return this.boundsVisible(roadBounds(road), width / 2 + 40 / this.scale);
    });
    this.visibleJunctions = project.junctions.filter(junction => this.pointVisible(junction.point, 40, junction.radius * 2)
      || this.pointsVisible(junction.polygon) || junction.laneConnections.some(lane => this.pointsVisible(lane.points)));
    const objects = project.layers.objects ? project.cityObjects.filter(object => {
      const bounds = objectBounds(object), points = object.geometry.points;
      let pad = 32 / this.scale;
      if (object.smooth) for (let i = 1; i < points.length; i++) pad = Math.max(pad, Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.z - points[i - 1]!.z));
      for (const width of object.widthProfile ?? []) pad = Math.max(pad, width.width / 2);
      return this.boundsVisible(bounds, pad);
    }) : [];
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = '#0b1218';
    ctx.fillRect(0, 0, this.width, this.height);
    if (project.layers.grid) this.drawGrid();
    else if (state.planning?.temporaryGrid) this.drawGrid();
    this.drawBounds(project);
    if (project.layers.developmentAreas) this.drawDevelopmentAreas(project, state);
    if (project.layers.objects) {
      for (const object of objects) if (object.type !== 'building' && object.type !== 'landmark') this.drawCityObject(object, state);
    }
    const roads = this.visibleRoads;
    const selectedIds = new Set(state.selectedRoadIds?.length ? state.selectedRoadIds : state.selectedRoadId ? [state.selectedRoadId] : []);
    const activeCrossing = state.selectedCrossingId ? project.crossings.find(c => c.id === state.selectedCrossingId) : undefined;
    if (activeCrossing) { selectedIds.add(activeCrossing.roadA); selectedIds.add(activeCrossing.roadB); }
    if (project.layers.roads) {
      for (const road of roads) if (!selectedIds.has(road.id)) this.drawRoad(project, road, false, state);
      for (const road of roads) if (selectedIds.has(road.id)) this.drawRoad(project, road, true, state);
      this.drawUnifiedRoadStructures(project, state);
    }
    if (project.layers.cityFacilities) this.drawCityFacilities(project, state);
    if (project.layers.objects) {
      for (const object of objects) if (object.type === 'building' || object.type === 'landmark') this.drawCityObject(object, state);
      for (const reg of project.delegatedRegions ?? []) {
        if (!reg.boundary?.length) continue;
        this.ctx.save();
        this.ctx.beginPath();
        reg.boundary.forEach((p, idx) => {
          const s = this.worldToScreen(p.x, p.z);
          if (!idx) this.ctx.moveTo(s.x, s.y);
          else this.ctx.lineTo(s.x, s.y);
        });
        this.ctx.closePath();
        this.ctx.fillStyle = 'rgba(168, 85, 247, 0.12)';
        this.ctx.strokeStyle = '#c084fc';
        this.ctx.lineWidth = 1.6;
        this.ctx.setLineDash([6, 4]);
        this.ctx.fill();
        this.ctx.stroke();
        this.ctx.setLineDash([]);
        const cx = reg.boundary.reduce((s, p) => s + p.x, 0) / reg.boundary.length;
        const cz = reg.boundary.reduce((s, p) => s + p.z, 0) / reg.boundary.length;
        const cs = this.worldToScreen(cx, cz);
        this.ctx.font = '600 11px "Segoe UI", sans-serif';
        this.ctx.fillStyle = '#e9d5ff';
        this.ctx.textAlign = 'center';
        this.ctx.fillText(`${reg.name} · Agent自主`, cs.x, cs.y);
        this.ctx.restore();
      }
    }
    if (project.layers.facilities) {
      // Unified structures already draw their geometry above. The synchronized
      // engineering records have the same IDs and must not add another deck/shadow.
      const renderedStructures = new Set(project.layers.roads ? (project.roadStructures ?? []).map(unit => unit.id) : []);
      for (const work of project.engineering) if (!renderedStructures.has(work.id)) this.drawEngineering(project, work);
    }
    if (project.layers.junctions) for (const junction of this.visibleJunctions) this.drawJunction(project, junction, state);
    if (project.layers.facilities) {
      for (const junction of this.visibleJunctions) this.drawLaneConnections(project, junction, state);
      for (const marking of project.markings) if (this.pointVisible(marking.position, 16, Math.hypot(marking.length, marking.width) / 2)) this.drawMarking(marking, state);
      if (typeof document === 'undefined') this.drawActiveSignals(project, state);
    }
    if (project.layers.tollPlazas !== false) this.drawTollPlazas(project, state);
    this.drawHighwayConnectors(project, state);
    if (project.layers.names) this.drawNames(project, state);
    if (project.layers.routeNumbers !== false) this.drawRouteNumbers(project, state);
    if (project.layers.crossings) for (const crossing of project.crossings) if (this.pointVisible(crossing.point, 40)) this.drawCrossing(project, crossing, state);
    if (project.layers.elevation) this.drawElevationBadges(project);
    this.drawElevationAnchors(project,state);
    if (project.layers.controls && (state.tool === 'nodes' || state.selectedNodeKeys?.length)) {
      for (const road of roads) if (selectedIds.has(road.id)) this.drawControls(road, state);
    }
    if (state.draft) this.drawDraft(project, state);
    if (state.angleGuide) this.drawAngleGuide(state.angleGuide);
    if (state.naming) this.drawNamingHandles(project, state.naming);
    if (state.snap) this.drawSnap(project, state.snap);
    else if (state.hoverSample) this.drawHoverElevation(project, state.hoverSample);
    if (state.objectDraft) this.drawObjectDraft(state.objectDraft);
    if (state.spatialDraft) this.drawSpatialDraft(state.spatialDraft);
    if (state.objectGuide) this.drawAngleGuide(state.objectGuide);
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
    this.drawGuideSigns(project);
    if (state.planning) this.drawPlanning(project, state.planning);
    if (state.interchange) this.drawInterchange(state.interchange);
    if (state.selectedSectionRange) this.drawSelectedSectionRange(project, state.selectedSectionRange);
    this.drawGradeTransitions(project, state);
    if (state.gradeTransitionPreview || state.gradeTransitionPick) this.drawGradeTransitionOverlay(project, state);
    if (project.mainServiceConnections?.length && this.scale >= 0.16) {
      for (const grp of project.mainServiceConnections) {
        if (!this.pointVisible(grp.anchorPoint, 40)) continue;
        const sc = this.worldToScreen(grp.anchorPoint.x, grp.anchorPoint.z);
        const color = grp.status === 'conflict' ? '#fb7185' : grp.frozen ? '#34d399' : '#38bdf8';
        const tag = grp.status === 'conflict' ? '⚠ 主辅连接冲突' : grp.frozen ? `🔒 ${grp.form === 'shared' ? '主辅同高' : '四匝道已冻结'}` : grp.agentDelegated ? 'Agent 主辅连接' : '主辅草案';
        this.ctx.save();
        this.ctx.font = '600 10px "Segoe UI", sans-serif';
        const w = this.ctx.measureText(tag).width + 10;
        this.ctx.fillStyle = 'rgba(7, 15, 21, 0.88)';
        this.ctx.strokeStyle = color;
        this.ctx.lineWidth = 1.2;
        this.ctx.fillRect(sc.x - w / 2, sc.y - 22, w, 16);
        this.ctx.strokeRect(sc.x - w / 2, sc.y - 22, w, 16);
        this.ctx.fillStyle = color;
        this.ctx.textAlign = 'center';
        this.ctx.textBaseline = 'middle';
        this.ctx.fillText(tag, sc.x, sc.y - 14);
        this.ctx.restore();
      }
    }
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
    const elevated = road.structureRanges?.length ? road.structureRanges.some(r=>r.structure==='elevated') : sample.ys.some(y => y > 0.5);
    const tunneled = road.structureRanges?.length ? road.structureRanges.some(r=>r.structure==='tunnel') : sample.ys.some(y => y < -0.5);
    if (selected) {
      ctx.strokeStyle = 'rgba(74,222,128,0.28)';
      ctx.lineWidth = width + 14;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.stroke(path);
    }
    if (elevated && !road.sectionSpecs?.length) {
      ctx.save();
      ctx.translate(5, 7);
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = width + 3;
      ctx.lineCap = 'round';
      ctx.stroke(path);
      ctx.restore();
    }
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (!road.sectionSpecs?.length) {
      ctx.strokeStyle = '#0a1117'; ctx.lineWidth = width + 2.4; ctx.stroke(path);
      ctx.strokeStyle = tunneled ? '#2a3540' : selected ? '#bfe8ff' : preset.color; ctx.lineWidth = width; ctx.stroke(path);
      if (width > 7) this.drawMarkings(project, road, sample, width, preset.marking, selected);
    } else {
      // Draw borders first, then surfaces, then markings so adjoining widths cannot overpaint each other.
      const segments = sample.points.slice(1).map((b, index) => {
        const a = sample.points[index]!, t = (sample.t[index]! + sample.t[index + 1]!) / 2;
        const segment = new Path2D(), sa = this.worldToScreen(a.x, a.z), sb = this.worldToScreen(b.x, b.z);
        segment.moveTo(sa.x, sa.y); segment.lineTo(sb.x, sb.y);
        const struct = roadSectionStructureAt(road, t).structure;
        return { a, b, index: index + 1, t, segment, struct, localWidth: Math.max(2, roadWidthAt(road, t, sample.length) * this.scale) };
      });
      for (const { segment, localWidth, struct } of segments) {
        if (struct === 'elevated') {
          ctx.save(); ctx.translate(5, 7); ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = localWidth + 3; ctx.stroke(segment); ctx.restore();
        }
      }
      for (const { segment, localWidth } of segments) { ctx.strokeStyle = selected ? '#d8f3ff' : '#0a1117'; ctx.lineWidth = localWidth + (selected ? 3.2 : 2.4); ctx.stroke(segment); }
      for (const { t, segment, localWidth, struct } of segments) {
        const segPreset = ROAD_PRESETS[roadSpecAt(road, t).presetId] ?? preset;
        ctx.strokeStyle = struct === 'tunnel' ? '#2a3540' : segPreset.color;
        ctx.lineWidth = localWidth; ctx.stroke(segment);
      }
      for (const { a, b, index, t, localWidth } of segments) {
        const spec = roadSpecAt(road, t);
        if (localWidth > 7) {
          const fragment: RoadPath = { ...spec, controls: [a, b].map(point => ({ ...point, mode: 'corner', strength: 0.65 })) };
          this.drawMarkings(project, fragment, { points: [a, b], t: [0, 1], ys: [sample.ys[index - 1]!, sample.ys[index]!], length: Math.hypot(a.x - b.x, a.z - b.z) }, localWidth, ROAD_PRESETS[spec.presetId].marking, selected);
        }
      }
    }
    if (state.hoverRoadId === road.id && !selected) {
      ctx.strokeStyle = 'rgba(125,211,252,0.6)';
      ctx.lineWidth = Math.max(1, width * 0.1);
      ctx.stroke(path);
    }
    if (selected || state.hoverRoadId === road.id || state.tool === 'draw' || state.tool === 'extend') this.drawRoadStations(sample, width);
  }

  private drawHoverRoadOverlay(project: CityProject, state: RenderState): void {
    if (!state.hoverRoadId || !project.layers.roads) return;
    const isSelected = state.hoverRoadId === state.selectedRoadId || Boolean(state.selectedRoadIds?.includes(state.hoverRoadId));
    const road = this.visibleRoads.find(r => r.id === state.hoverRoadId) ?? project.roads.find(r => r.id === state.hoverRoadId);
    if (!road) return;
    const { sample, path, width } = this.roadScreenPath(project, road);
    if (sample.points.length < 2) return;
    if (!isSelected) {
      this.ctx.save();
      this.ctx.lineCap = 'round';
      this.ctx.lineJoin = 'round';
      this.ctx.strokeStyle = 'rgba(125,211,252,0.6)';
      this.ctx.lineWidth = Math.max(1, width * 0.1);
      this.ctx.stroke(path);
      this.ctx.restore();
    }
    if (!isSelected && state.tool !== 'draw' && state.tool !== 'extend') {
      this.drawRoadStations(sample, width);
    }
  }

  private drawRoadStations(sample: ReturnType<typeof roadSample>, width: number): void {
    const ctx = this.ctx;
    let lastLabel: { x: number; y: number } | undefined;
    ctx.save(); ctx.font = '10px "Segoe UI", sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    for (const station of roadGuideStations(sample, this.scale)) {
      const point = this.worldToScreen(station.point.x, station.point.z);
      if (point.x < -40 || point.x > this.width + 40 || point.y < -40 || point.y > this.height + 40) continue;
      const nx = Math.cos(station.heading), ny = Math.sin(station.heading);
      const edge = { x: point.x + nx * (width / 2 + 5), y: point.y + ny * (width / 2 + 5) };
      ctx.strokeStyle = 'rgba(125,211,252,0.65)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(edge.x - nx * 3, edge.y - ny * 3); ctx.lineTo(edge.x + nx * 3, edge.y + ny * 3); ctx.stroke();
      if (station.t > 1e-6 && station.t < 1 - 1e-6) {
        const size = station.midpoint ? 4 : 2.5;
        ctx.beginPath(); ctx.moveTo(point.x, point.y - size); ctx.lineTo(point.x + size, point.y); ctx.lineTo(point.x, point.y + size); ctx.lineTo(point.x - size, point.y); ctx.closePath();
        ctx.fillStyle = '#0b1720'; ctx.fill(); ctx.stroke();
      }
      if (lastLabel && Math.hypot(edge.x - lastLabel.x, edge.y - lastLabel.y) < 64 && !station.midpoint && station.t < 1 - 1e-6) continue;
      const label = `${station.midpoint ? '中点 ' : ''}${station.distance >= 1000 ? `${(station.distance / 1000).toFixed(2)} km` : `${station.distance.toFixed(0)} m`}`;
      const textWidth = ctx.measureText(label).width;
      const x = edge.x + nx * 7 + 4, y = edge.y + ny * 7;
      ctx.fillStyle = 'rgba(7,15,21,0.88)'; ctx.fillRect(x - 3, y - 7, textWidth + 6, 14);
      ctx.fillStyle = '#a5dff5'; ctx.fillText(label, x, y); lastLabel = edge;
    }
    ctx.restore();
  }

  private drawGuideSigns(project: CityProject): void {
    if (this.scale < 0.2) return;
    const labels = placeLabels((project.guideSigns ?? []).flatMap(sign => {
      if (!this.pointVisible(sign.position, 100)) return [];
      const target = project.roads.find(road => road.id === sign.targetRoadId);
      return target ? [{ id: sign.id, text: `→ ${nameAt(target, .5, project)}`, points: [sign.position], priority: 10, kind: 'annotation' as const, offset: { x: 6, y: -9 } }] : [];
    }), point => this.worldToScreen(point.x, point.z), { width: this.width, height: this.height, fontSize: 11, maxLabels: 100, padding: 4 });
    const ctx = this.ctx; ctx.save(); ctx.font = '11px "Segoe UI", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const label of labels) { const width = ctx.measureText(label.text).width + 12; ctx.fillStyle = '#164d38'; ctx.fillRect(label.x - width / 2, label.y - 10, width, 20); ctx.strokeStyle = '#c3efd8'; ctx.strokeRect(label.x - width / 2, label.y - 10, width, 20); ctx.fillStyle = '#edfff5'; ctx.fillText(label.text, label.x, label.y); }
    ctx.restore();
  }

  private drawPlanning(project: CityProject, planning: PlanningOverlay): void {
    const ctx = this.ctx;
    const line = (points: readonly Point[], color: string, width = 3, dash: number[] = []) => {
      if (points.length < 2) return;
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath();
      points.forEach((point, index) => { const screen = this.worldToScreen(point.x, point.z); if (index) ctx.lineTo(screen.x, screen.y); else ctx.moveTo(screen.x, screen.y); }); ctx.stroke(); ctx.setLineDash([]);
    };
    ctx.save();
    if (planning.region?.length) {
      ctx.beginPath(); planning.region.forEach((point, i) => { const p = this.worldToScreen(point.x, point.z); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
      if (planning.regionClosed) { ctx.closePath(); ctx.fillStyle = 'rgba(125,211,252,0.10)'; ctx.fill(); }
      ctx.strokeStyle = '#7dd3fc'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]);
    }
    if (planning.range) {
      const road = project.roads.find(road => road.id === planning.range!.roadId);
      if (road) line(roadRangePoints(road, planning.range.start, planning.range.end), 'rgba(251,191,36,0.7)', Math.max(6, roadWidth(roadSpecAt(road, (planning.range.start + planning.range.end) / 2)) * this.scale + 4));
    }
    if (planning.referenceRoadId) {
      const road = project.roads.find(road => road.id === planning.referenceRoadId);
      if (road) {
        const points = roadSample(project, road).points;
        for (const offset of [-30, 30]) line(points.map((_point, i) => { const t = i / Math.max(1, points.length - 1), angle = tangentAt(road, t).angle; return { x: points[i]!.x + Math.cos(angle) * offset, y: points[i]!.y, z: points[i]!.z + Math.sin(angle) * offset }; }), '#7dd3fc', 1, [5, 5]);
        for (const t of [0, 1]) { const point = pointOnRoadAt(road, t), angle = tangentAt(road, t).angle, sign = t ? 1 : -1; line([point, { x: point.x + Math.sin(angle) * sign * 200 / this.scale, y: point.y, z: point.z - Math.cos(angle) * sign * 200 / this.scale }], '#fbbf24', 1, [8, 5]); }
        for (const association of project.roadAssociations?.filter(link => link.sourceRoadId === road.id) ?? []) {
          const target = project.roads.find(item => item.id === association.targetRoadId); if (!target) continue;
          const a = pointOnRoadAt(road, 0.5), b = pointOnRoadAt(target, 0.5); line([a, b], '#c4b5fd', 1, [3, 3]);
          const text = this.worldToScreen((a.x + b.x) / 2, (a.z + b.z) / 2); ctx.font = '11px "Segoe UI"'; ctx.fillStyle = '#e9d5ff'; ctx.fillText(`${Math.hypot(a.x - b.x, a.z - b.z).toFixed(1)} m`, text.x + 5, text.y - 5);
        }
      }
    }
    for (const port of planning.ports) {
      const p = this.worldToScreen(port.position.x, port.position.z); ctx.fillStyle = '#13212b'; ctx.strokeStyle = '#f0abfc'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.font = '10px "Segoe UI"'; ctx.fillStyle = '#f5d0fe'; ctx.fillText(`接口 · Y ${port.position.y.toFixed(1)} m`, p.x + 10, p.y - 10);
    }
    if (planning.expresswayPreview) {
      for (const road of planning.expresswayPreview.removed) line(roadSample(project, road).points, '#fb7185', 3, [6,4]);
      for (const road of planning.expresswayPreview.roads) {
        line(road.controls, 'rgba(74,222,128,.45)', Math.max(3, roadWidth(road) * this.scale)); line(road.controls, '#86efac', 2);
        const first = road.controls[0]!, label = this.worldToScreen(first.x,first.z), ys=road.controls.map(p=>p.y); ctx.fillStyle='#dcfce7'; ctx.font='11px "Segoe UI"'; ctx.fillText(`${road.name} · ${road.structureRanges?.map(r=>r.structure).join(' → ') ?? ''} · Y ${Math.min(...ys).toFixed(1)}–${Math.max(...ys).toFixed(1)}m`,label.x+5,label.y-10);
      }
      for(const junction of planning.expresswayPreview.junctions) { const point=this.worldToScreen(junction.point.x,junction.point.z); ctx.strokeStyle='#fbbf24'; ctx.beginPath(); ctx.arc(point.x,point.y,7,0,Math.PI*2); ctx.stroke(); }
      const ms = planning.expresswayPreview.mainService;
      if (ms) {
        const anchorSc = this.worldToScreen(ms.anchorPoint.x, ms.anchorPoint.z);
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath(); ctx.arc(anchorSc.x, anchorSc.y, 7, 0, Math.PI * 2); ctx.fill();
        for (const r of ms.ramps) {
          const rampRoad = planning.expresswayPreview.roads.find(rd => rd.id === r.rampRoadId);
          if (rampRoad && rampRoad.controls.length >= 2) {
            const mid = pointOnRoadAt(rampRoad, 0.5);
            const tan = tangentAt(rampRoad, 0.5);
            const msSc = this.worldToScreen(mid.x, mid.z);
            const angle = Math.atan2(tan.z, tan.x);
            ctx.save();
            ctx.translate(msSc.x, msSc.y);
            ctx.rotate(angle);
            ctx.fillStyle = r.directionRole === 'main-to-service' ? '#fbbf24' : '#34d399';
            ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(-5, -5); ctx.lineTo(-5, 5); ctx.closePath(); ctx.fill();
            ctx.restore();
            ctx.fillStyle = '#fde68a';
            ctx.font = '600 10.5px "Segoe UI"';
            ctx.fillText(`${r.side === 'left' ? '左' : '右'}${r.directionRole === 'main-to-service' ? '驶出' : '驶入'} ${r.lengthMeters}m · ${r.maxGradePct.toFixed(1)}%`, msSc.x + 8, msSc.y - 8);
          }
        }
        for (const sh of ms.sharedSides ?? []) {
          for (const [pt, text] of [[sh.mergePoint, `${sh.side === 'left' ? '左' : '右'}汇合 (${sh.sharedLanes}道)`], [sh.divergePoint, `${sh.side === 'left' ? '左' : '右'}分离`]] as const) {
            const sc = this.worldToScreen(pt.x, pt.z);
            ctx.fillStyle = '#22d3ee';
            ctx.beginPath(); ctx.arc(sc.x, sc.y, 6, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#cffafe';
            ctx.font = '600 10.5px "Segoe UI"';
            ctx.fillText(text, sc.x + 8, sc.y - 6);
          }
        }
      }
    }
    if (planning.patch) for (const change of planning.patch.patch.changes) {
      if (!planning.patch.selected.includes(change.id)) continue;
      const color = change.action === 'delete' ? '#fb7185' : change.action === 'add' ? '#4ade80' : '#fbbf24';
      if (change.entity === 'road') {
        const original = project.roads.find(road => road.id === change.objectId);
        if (original) line(roadSample(project, original).points, change.action === 'delete' ? color : '#94a3b8', 4, [6, 4]);
        const next = change.value as RoadPath | undefined;
        if (next?.controls) { line(roadSample(project, next).points, color, 4); const first = this.worldToScreen(next.controls[0]!.x, next.controls[0]!.z); ctx.fillStyle = color; ctx.font = '11px "Segoe UI"'; const ys = next.controls.map(p => p.y); ctx.fillText(`${next.name} · Y ${Math.min(...ys).toFixed(1)}–${Math.max(...ys).toFixed(1)}m`, first.x + 7, first.y - 9); }
      } else if (change.value) {
        const value = change.value;
        if ('polygon' in value && Array.isArray(value.polygon)) line([...value.polygon, value.polygon[0]!], color, 3);
        else if ('geometry' in value) line(value.geometry.points, color, 3);
        else { const point = 'position' in value ? value.position : 'point' in value ? value.point : undefined; if (point) { const p = this.worldToScreen(point.x, point.z); ctx.fillStyle = color; ctx.fillRect(p.x - 4, p.y - 4, 8, 8); } }
      }
    }
    ctx.restore();
  }

  private drawMarkings(_project: CityProject, road: RoadPath, sample: ReturnType<typeof roadSample>, width: number, marking: string, selected: boolean): void {
    const ctx = this.ctx;
    const points = sample.points;
    const laneWidth = laneWidthOf(road);
    const median = medianWidthOf(road);
    const medianType = medianTypeOf(road);
    const laneCount = laneCountOf(road);
    const twoWay = (road.travelDirection ?? 'two-way') === 'two-way';
    const junctions = this.roadJunctions.get(road.id) ?? [];
    const nearJunction = (point: Point) => junctions.some(junction => Math.hypot(point.x - junction.point.x, point.z - junction.point.z) < junction.radius + 28);
    const tangents = sample.t.map(t => tangentOnSample(sample, t));
    const solidSegments = points.slice(1).map((b, index) => { const a = points[index]!; return nearJunction({ x: (a.x + b.x) / 2, y: 0, z: (a.z + b.z) / 2 }); });
    const strokeOffsetLine = (offsets: number[], dashed: boolean, color: string, lineWidth: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      for (const offset of offsets) {
        let previousDashed: boolean | undefined;
        ctx.beginPath();
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1]!, b = points[i]!;
          const ta = tangents[i - 1]!.angle, tb = tangents[i]!.angle;
          const ax = a.x + Math.cos(ta) * offset, az = a.z + Math.sin(ta) * offset;
          const bx = b.x + Math.cos(tb) * offset, bz = b.z + Math.sin(tb) * offset;
          const as = this.worldToScreen(ax, az), bs = this.worldToScreen(bx, bz);
          const useDashed = dashed && !solidSegments[i - 1];
          if (previousDashed !== useDashed) {
            if (previousDashed !== undefined) ctx.stroke();
            ctx.beginPath(); ctx.setLineDash(useDashed ? [8, 7] : []); previousDashed = useDashed;
          }
          // Separate subpaths retain the existing segment caps and dash origins.
          ctx.moveTo(as.x, as.y); ctx.lineTo(bs.x, bs.y);
        }
        if (previousDashed !== undefined) ctx.stroke();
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
        const tangent = tangents[i]!;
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
    } else if (object.type === 'lake') {
      const points = object.geometry.points.map(point => this.worldToScreen(point.x, point.z));
      if (points.length > 2) {
        ctx.beginPath(); points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.closePath();
        ctx.fillStyle = selected ? 'rgba(56,189,248,0.36)' : 'rgba(56,189,248,0.24)';
        ctx.fill(); ctx.strokeStyle = selected ? '#7dd3fc' : 'rgba(125,211,252,0.72)'; ctx.lineWidth = selected ? 2 : 1.2; ctx.stroke();
      }
    } else if (object.type === 'railway') {
      for(const track of railwayTracks(object)){
      const line = track.map(point => this.worldToScreen(point.x, point.z));
      if (line.length > 1) {
        const bed = Math.max(2, 3.5 * this.scale);
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.strokeStyle = selected ? 'rgba(100,116,139,0.95)' : 'rgba(71,85,105,0.82)';
        ctx.lineWidth = bed;
        ctx.beginPath(); line.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.stroke();
        const gauge = Math.max(1.4, Math.min(bed * 0.55, 1.435 * this.scale));
        for (const side of [-1, 1]) {
          ctx.strokeStyle = selected ? '#f8fafc' : 'rgba(203,213,225,0.9)';
          ctx.lineWidth = Math.max(0.8, Math.min(2, this.scale * 0.2));
          ctx.beginPath();
          line.forEach((point, index) => {
            const prev = line[Math.max(0, index - 1)]!, next = line[Math.min(line.length - 1, index + 1)]!;
            const dx = next.x - prev.x, dy = next.y - prev.y, length = Math.hypot(dx, dy) || 1;
            const x = point.x - dy / length * side * gauge / 2, y = point.y + dx / length * side * gauge / 2;
            if (index) ctx.lineTo(x, y); else ctx.moveTo(x, y);
          });
          ctx.stroke();
        }
        if (this.scale >= 0.6) {
          const spacing = Math.max(4, 3 * this.scale), half = Math.max(2, bed * 0.36);
          ctx.strokeStyle = 'rgba(203,213,225,0.4)'; ctx.lineWidth = 1;
          let next = spacing, ticks = 0;
          for (let i = 1; i < line.length && ticks < 800; i++) {
            const a = line[i - 1]!, b = line[i]!, dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
            if (length < 1e-3) continue;
            const nx = -dy / length, ny = dx / length;
            let along = next;
            while (along <= length && ticks < 800) {
              const x = a.x + dx * along / length, y = a.y + dy * along / length;
              ctx.beginPath(); ctx.moveTo(x + nx * half, y + ny * half); ctx.lineTo(x - nx * half, y - ny * half); ctx.stroke();
              along += spacing; ticks++;
            }
            next = along - length;
          }
        }
      }
      }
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
    const water = draft.type === 'river' || draft.type === 'lake';
    const linear = draft.type === 'river' || draft.type === 'railway';
    ctx.save();
    ctx.strokeStyle = draft.type === 'railway' ? '#e2e8f0' : water ? '#7dd3fc' : '#fbbf24';
    ctx.fillStyle = water ? 'rgba(56,189,248,0.16)' : 'rgba(251,191,36,0.12)';
    ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
    if (linear && points.length > 1) {
      ctx.save(); ctx.setLineDash([]); ctx.globalAlpha = 0.25; ctx.strokeStyle = draft.type === 'railway' ? '#64748b' : '#38bdf8';
      ctx.lineWidth = Math.max(4, (draft.type === 'railway' ? 10.5 : 18) * this.scale); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.stroke(); ctx.restore();
    }
    if (!linear && points.length > 2) {
      ctx.beginPath(); points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.closePath(); ctx.fill(); ctx.stroke();
    } else {
      ctx.beginPath(); points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)); ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const point of points) { ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.arc(point.x, point.y, 4, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }

  private drawDevelopmentAreas(project: CityProject, state: RenderState): void {
    const areas = project.developmentAreas ?? [];
    if (!areas.length) return;
    const ctx = this.ctx;
    for (const area of areas) {
      if (area.boundary.length < 3 || !this.boundsVisible(area.region, 24 / this.scale)) continue;
      const selected = state.selectedDevelopmentAreaId === area.id;
      const spec = landUseCategorySpec(area.landUseCategory);
      const pts = area.boundary.map(p => this.worldToScreen(p.x, p.z));

      ctx.save();
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = spec.fill;
      ctx.fill();
      ctx.strokeStyle = selected ? '#fef08a' : spec.color;
      ctx.lineWidth = selected ? 2.4 : 1.5;
      ctx.setLineDash(selected ? [] : [8, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      if (selected || this.scale >= 0.12) {
        const cx = area.boundary.reduce((s, p) => s + p.x, 0) / area.boundary.length;
        const cz = area.boundary.reduce((s, p) => s + p.z, 0) / area.boundary.length;
        const cs = this.worldToScreen(cx, cz);
        const label = `${area.name} · ${area.landUseType}`;
        ctx.font = '600 11px "Segoe UI", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const w = ctx.measureText(label).width + 14;
        ctx.fillStyle = 'rgba(8, 19, 29, 0.86)';
        ctx.fillRect(cs.x - w / 2, cs.y - 10, w, 20);
        ctx.strokeStyle = spec.color;
        ctx.lineWidth = 1;
        ctx.strokeRect(cs.x - w / 2, cs.y - 10, w, 20);
        ctx.fillStyle = selected ? '#fef08a' : '#f1f5f9';
        ctx.fillText(label, cs.x, cs.y);
      }

      if (selected) {
        for (const screen of pts) {
          ctx.fillStyle = '#fde047';
          ctx.fillRect(screen.x - 3.5, screen.y - 3.5, 7, 7);
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1;
          ctx.strokeRect(screen.x - 3.5, screen.y - 3.5, 7, 7);
        }
      }
      ctx.restore();
    }
  }

  private drawFacilityIcon(ctx: CanvasRenderingContext2D, category: string, x: number, y: number, color: string): void {
    ctx.save();
    ctx.strokeStyle = '#08131d';
    ctx.fillStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = '#08131d';
    ctx.fillStyle = '#08131d';
    ctx.lineWidth = 1.6;
    if (category === 'transport') {
      ctx.strokeRect(x - 4.5, y - 4.5, 9, 7.5);
      ctx.beginPath(); ctx.moveTo(x - 3, y + 4.5); ctx.lineTo(x + 3, y + 4.5); ctx.stroke();
    } else if (category === 'education') {
      ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x + 6, y - 1); ctx.lineTo(x, y + 3); ctx.lineTo(x - 6, y - 1); ctx.closePath(); ctx.fill();
    } else if (category === 'civic-culture') {
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const a1 = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
        const a2 = a1 + Math.PI / 5;
        ctx.lineTo(x + Math.cos(a1) * 5.5, y + Math.sin(a1) * 5.5);
        ctx.lineTo(x + Math.cos(a2) * 2.4, y + Math.sin(a2) * 2.4);
      }
      ctx.closePath();
      ctx.fill();
    } else if (category === 'sports') {
      ctx.beginPath(); ctx.ellipse(x, y, 5.5, 3.6, 0, 0, Math.PI * 2); ctx.stroke();
    } else if (category === 'medical') {
      ctx.fillRect(x - 1.6, y - 5, 3.2, 10);
      ctx.fillRect(x - 5, y - 1.6, 10, 3.2);
    } else if (category === 'commercial') {
      ctx.beginPath(); ctx.moveTo(x, y - 5.5); ctx.lineTo(x + 5, y); ctx.lineTo(x, y + 5.5); ctx.lineTo(x - 5, y); ctx.closePath(); ctx.fill();
    } else {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        if (i === 0) ctx.moveTo(x + Math.cos(a) * 4.8, y + Math.sin(a) * 4.8);
        else ctx.lineTo(x + Math.cos(a) * 4.8, y + Math.sin(a) * 4.8);
      }
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawCityFacilities(project: CityProject, state: RenderState): void {
    const facilities = project.cityFacilities ?? [];
    if (!facilities.length) return;
    const ctx = this.ctx;
    const selectedSet = new Set(state.selectedFacilityIds ?? (state.selectedFacilityId ? [state.selectedFacilityId] : []));

    for (const facility of facilities) {
      if (!this.boundsVisible(facility.region, 36 / this.scale)) continue;
      const selected = selectedSet.has(facility.id) || state.selectedFacilityId === facility.id;
      const spec = facilityCategorySpec(facility.category);
      const center = facilityCenter(facility);
      const cs = this.worldToScreen(center.x, center.z);

      ctx.save();
      if (facility.geometryMode === 'area' && facility.geometry.points.length >= 3) {
        const pts = facility.geometry.points.map(p => this.worldToScreen(p.x, p.z));
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        ctx.fillStyle = `${spec.color}36`;
        ctx.fill();
        ctx.strokeStyle = selected ? '#fef08a' : spec.color;
        ctx.lineWidth = selected ? 2.4 : 1.6;
        ctx.stroke();
        if (selected) {
          for (const screen of pts) {
            ctx.fillStyle = '#fef08a';
            ctx.fillRect(screen.x - 3.5, screen.y - 3.5, 7, 7);
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 1;
            ctx.strokeRect(screen.x - 3.5, screen.y - 3.5, 7, 7);
          }
        }
      }

      this.drawFacilityIcon(ctx, facility.category, cs.x, cs.y, spec.color);
      if (selected) {
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(cs.x, cs.y, 15, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (selected || this.scale >= 0.16) {
        const label = `${facility.name}${facility.locked ? ' 🔒' : ''}`;
        ctx.font = '600 11px "Segoe UI", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(7, 15, 21, 0.88)';
        ctx.fillRect(cs.x + 13, cs.y - 10, tw + 10, 20);
        ctx.fillStyle = selected ? '#fef08a' : '#f8fafc';
        ctx.fillText(label, cs.x + 18, cs.y);
      }
      ctx.restore();
    }
  }

  private drawSpatialDraft(draft: NonNullable<RenderState['spatialDraft']>): void {
    const ctx = this.ctx;
    const points = draft.points.map(p => this.worldToScreen(p.x, p.z));
    if (draft.cursor) points.push(this.worldToScreen(draft.cursor.x, draft.cursor.z));
    if (!points.length) return;
    const color = draft.color ?? '#38bdf8';
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = `${color}28`;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    if (points.length > 2) { ctx.closePath(); ctx.fill(); }
    ctx.stroke();
    ctx.setLineDash([]);
    for (const p of points) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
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
    if (!this.boundsVisible(roadBounds(road), roadWidth(road) / 2 + 40 / this.scale)) return;
    const ctx = this.ctx;
    const width = roadWidth(road);
    const start = Math.max(0, Math.min(1, Math.min(work.startT, work.endT)));
    const end = Math.max(0, Math.min(1, Math.max(work.startT, work.endT)));
    if (!Number.isFinite(start + end) || end - start < 1e-7) return;
    const sample = planarRoadSample(road);
    // Preserve every bend vertex. A fixed count based on a fraction of the whole
    // road can reduce a long, curved bridge to a handful of straight chords.
    const stations = [start, ...sample.t.filter(t => t > start + 1e-7 && t < end - 1e-7), end];
    const left: Array<{ x: number; y: number }> = [];
    const right: Array<{ x: number; y: number }> = [];
    const center: Array<{ x: number; y: number }> = [];
    for (const t of stations) {
      const point = roadStationAt(sample, t * sample.length).point;
      const angle = tangentOnSample(sample, t).angle;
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

  private drawJunction(project: CityProject, junction: Junction, state: RenderState): void {
    if (junction.polygon.length < 3) return;
    const ctx = this.ctx;
    const rb = roundaboutForJunction(project, junction.id);
    const selected = junction.id === state.selectedJunctionId || (rb && rb.id === state.selectedRoundaboutId);
    ctx.save();
    ctx.beginPath();
    const rounded = this.roundedPolygon(junction.polygon, Math.min(6, junction.radius * 0.22));
    rounded.forEach((point, index) => {
      if (index) ctx.lineTo(point.x, point.y); else ctx.moveTo(point.x, point.y);
    });
    ctx.closePath();
    ctx.fillStyle = selected ? 'rgba(42,65,78,0.98)' : 'rgba(29,44,54,0.96)';
    ctx.fill();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = selected ? 'rgba(94,234,212,0.95)' : rb?.status === 'pending-confirm' ? '#fbbf24' : junction.type === 't-junction' ? 'rgba(116,145,161,0.38)' : 'rgba(116,145,161,0.62)';
    ctx.lineWidth = selected ? 2 : 1.1;
    ctx.stroke();
    const center = this.worldToScreen(junction.point.x, junction.point.z);
    for (const island of junction.islands ?? []) {
      if (island.length < 3) continue;
      ctx.beginPath();
      island.forEach((point, index) => {
        const screen = this.worldToScreen(point.x, point.z);
        if (index) ctx.lineTo(screen.x, screen.y); else ctx.moveTo(screen.x, screen.y);
      });
      ctx.closePath();
      const rbFill = rb?.centralIsland.purpose === 'landmark' ? '#4c1d95'
        : rb?.centralIsland.purpose === 'standard' ? '#475569'
          : rb?.centralIsland.purpose === 'custom' ? '#115e59'
            : '#35634b';
      ctx.fillStyle = junction.layout === 'roundabout' ? rbFill : '#52625c';
      ctx.strokeStyle = '#e4d6a1'; ctx.lineWidth = Math.max(1, this.scale * 0.25); ctx.fill(); ctx.stroke();
    }
    if (rb && this.scale >= 0.2) {
      const ringMidR = (rb.outerRadius + rb.innerRadius) / 2 * this.scale;
      if (rb.ringLanes > 1 && ringMidR > 10) {
        ctx.save();
        ctx.strokeStyle = 'rgba(226,232,240,0.45)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        for (let l = 1; l < rb.ringLanes; l++) {
          const frac = l / rb.ringLanes;
          const rPx = (rb.innerRadius + (rb.outerRadius - rb.innerRadius) * frac) * this.scale;
          ctx.beginPath();
          ctx.arc(center.x, center.y, rPx, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.restore();
      }
      // Draw 4 CCW circulation arrows along the ring
      if (ringMidR > 12) {
        ctx.fillStyle = 'rgba(125,211,252,0.9)';
        for (let k = 0; k < 4; k++) {
          const ang = (k * Math.PI) / 2;
          const ax = center.x + Math.cos(ang) * ringMidR;
          const ay = center.y + Math.sin(ang) * ringMidR;
          // Decreasing angle = CCW tangent: (sin(ang), -cos(ang))
          const tx = Math.sin(ang), ty = -Math.cos(ang);
          const nx = Math.cos(ang), ny = Math.sin(ang);
          ctx.beginPath();
          ctx.moveTo(ax + tx * 5, ay + ty * 5);
          ctx.lineTo(ax - tx * 3 + nx * 3.5, ay - ty * 3 + ny * 3.5);
          ctx.lineTo(ax - tx * 3 - nx * 3.5, ay - ty * 3 - ny * 3.5);
          ctx.closePath();
          ctx.fill();
        }
      }
      // Draw entry yield bars on unsignalized roundabout approaches
      if (rb.controlMode === 'unsignalized-yield' && this.scale >= 0.35) {
        for (const arm of rb.approaches) {
          if (!arm.incoming) continue;
          const ep = this.worldToScreen(arm.entryPoint.x, arm.entryPoint.z);
          ctx.fillStyle = '#fbbf24';
          ctx.beginPath();
          ctx.arc(ep.x, ep.y, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    if (this.scale >= 0.25) {
      const label = rb ? `${rb.ringLanes}道环岛${rb.status === 'pending-confirm' ? '(待确认)' : ''}` : junction.type === 'cross' ? '十字' : junction.type === 't-junction' ? '丁字' : junction.type === 'y-junction' ? 'Y 型' : junction.type === 'oblique' ? '斜交' : junction.type === 'multi' ? '多进口' : '复杂';
      ctx.fillStyle = selected ? 'rgba(94,234,212,0.95)' : rb?.status === 'pending-confirm' ? '#fde68a' : 'rgba(170,195,209,0.85)';
      ctx.font = '10px "Segoe UI", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(!rb && junction.layout && junction.layout !== 'standard' ? JUNCTION_LAYOUT_LABELS[junction.layout] : label, center.x, center.y - 2);
      if (junction.signalized && selected) {
        ctx.fillStyle = '#5eead4'; ctx.beginPath(); ctx.arc(center.x, center.y + 11, 2.5, 0, Math.PI * 2); ctx.fill();
      }
    }
    if (selected) {
      const handle = this.worldToScreen(junction.point.x + junction.radius, junction.point.z);
      ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.arc(handle.x, handle.y, 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  private drawLaneConnections(project: CityProject, junction: Junction, state: RenderState): void {
    const rb = roundaboutForJunction(project, junction.id);
    const selected = junction.id === state.selectedJunctionId || (rb && rb.id === state.selectedRoundaboutId);
    if (!selected) return;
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
      ctx.fillRect(-marking.length * scale / 2, -marking.width * scale / 2, marking.length * scale, marking.width * scale);
    } else if (marking.kind === 'crosswalk') {
      const length = marking.length * scale, depth = marking.width * scale;
      if (scale < 1) { ctx.globalAlpha *= 0.55; ctx.fillRect(-length / 2, -depth / 2, length, depth); }
      else for (let x = -length / 2; x < length / 2; x += scale) ctx.fillRect(x, -depth / 2, Math.min(0.5 * scale, length / 2 - x), depth);
    } else if (marking.kind === 'arrow') {
      const length = Math.max(12, marking.length * scale);
      const laneMovement = marking.laneMovement ?? marking.movement ?? 'straight';
      const hasLeft = laneMovement === 'left' || laneMovement === 'left-straight' || laneMovement === 'left-right' || laneMovement === 'all';
      const hasRight = laneMovement === 'right' || laneMovement === 'straight-right' || laneMovement === 'left-right' || laneMovement === 'all';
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

  private drawElevationAnchors(project:CityProject,state:RenderState):void {
    const road=project.roads.find(r=>r.id===state.selectedRoadId);if(!road?.elevationModel)return;
    const ctx=this.ctx;ctx.save();ctx.font='11px sans-serif';ctx.textAlign='left';
    for(const anchor of road.elevationModel.anchors){const p=pointOnRoadAt(road,anchor.t),q=this.worldToScreen(p.x,p.z);ctx.fillStyle='#fbbf24';ctx.beginPath();ctx.arc(q.x,q.y,5,0,Math.PI*2);ctx.fill();ctx.fillText(`${anchor.height.toFixed(1)}m / 地形 ${terrainHeightAt(project,p).toFixed(1)}m`,q.x+9,q.y-7);}
    ctx.restore();
  }

  private drawInterchange(overlay:InterchangeOverlay):void {
    const ctx=this.ctx,plan=overlay.plan;
    const arrow=(a:Point,b:Point,color:string)=>{const from=this.worldToScreen(a.x,a.z),to=this.worldToScreen(b.x,b.z),angle=Math.atan2(to.y-from.y,to.x-from.x);ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(from.x,from.y);ctx.lineTo(to.x,to.y);ctx.stroke();ctx.beginPath();ctx.moveTo(to.x,to.y);ctx.lineTo(to.x-Math.cos(angle-.5)*8,to.y-Math.sin(angle-.5)*8);ctx.lineTo(to.x-Math.cos(angle+.5)*8,to.y-Math.sin(angle+.5)*8);ctx.closePath();ctx.fill();};
    ctx.save();ctx.lineWidth=1;ctx.strokeStyle='#80aaff';ctx.setLineDash([6,5]);ctx.beginPath();plan.region.boundary.forEach((p,i)=>{const q=this.worldToScreen(p.x,p.z);if(!i)ctx.moveTo(q.x,q.y);else ctx.lineTo(q.x,q.y);});ctx.closePath();ctx.stroke();ctx.setLineDash([]);
    for(const port of plan.ports){const selected=plan.movements.find(m=>m.id===overlay.selectedMovement),hot=selected&&(port.id===selected.fromPortId||port.id===selected.toPortId),n=18/this.scale;arrow({x:port.position.x-port.tangent.x*n/2,y:0,z:port.position.z-port.tangent.z*n/2},{x:port.position.x+port.tangent.x*n/2,y:0,z:port.position.z+port.tangent.z*n/2},hot?'#fbbf24':port.role==='entry'?'#7dd3fc':'#c4b5fd');}
    const selected=plan.references.find(r=>r.id===overlay.selectedReference),selectedEdges=new Set(selected?.edgeIds??[]);
    for(const edge of plan.edges){const points=edge.points;if(!points.length)continue;ctx.strokeStyle=selectedEdges.has(edge.id)?'#fbbf24':'#60ebc2';ctx.lineWidth=selectedEdges.has(edge.id)?2.5:1.5;ctx.setLineDash([7,5]);ctx.beginPath();
      points.forEach((p,i)=>{const q=this.worldToScreen(p.x,p.z);if(!i)ctx.moveTo(q.x,q.y);else {const next=points[i+1];if(next){const r=this.worldToScreen(next.x,next.z);ctx.quadraticCurveTo(q.x,q.y,(q.x+r.x)/2,(q.y+r.y)/2);}else ctx.lineTo(q.x,q.y);}});ctx.stroke();ctx.setLineDash([]);
      if(points.length>1)arrow(points[Math.max(0,points.length-2)]!,points.at(-1)!,'#60ebc2');
      if(selectedEdges.has(edge.id)&&overlay.editing)for(const p of points.slice(1,-1)){const q=this.worldToScreen(p.x,p.z);ctx.fillStyle='#09252c';ctx.strokeStyle='#fbbf24';ctx.beginPath();ctx.arc(q.x,q.y,4,0,Math.PI*2);ctx.fill();ctx.stroke();}
    }
    if(overlay.draft?.length){ctx.strokeStyle='#fbbf24';ctx.setLineDash([4,4]);ctx.beginPath();overlay.draft.forEach((p,i)=>{const q=this.worldToScreen(p.x,p.z);if(!i)ctx.moveTo(q.x,q.y);else ctx.lineTo(q.x,q.y);});ctx.stroke();ctx.setLineDash([]);}
    const movement=plan.movements.find(m=>m.id===overlay.selectedMovement);if(movement){const a=plan.ports.find(p=>p.id===movement.fromPortId),b=plan.ports.find(p=>p.id===movement.toPortId);if(a&&b){const c=movement.disabled?'#fb7185':'#fbbf24';arrow(a.position,b.position,c);const as=this.worldToScreen(a.position.x,a.position.z),bs=this.worldToScreen(b.position.x,b.position.z);ctx.font='600 11px "Segoe UI", sans-serif';ctx.fillStyle=c;ctx.fillText('起',as.x+6,as.y-6);ctx.fillText('终',bs.x+6,bs.y-6);}}
    ctx.restore();
  }

  private drawSignal(signal: TrafficSignal, state: RenderState): void {
    const ctx = this.ctx, screen = this.worldToScreen(signal.position.x, signal.position.z);
    const selected = signal.id === state.selectedSignalId;
    // A fixed screen-size map symbol; timing and movement details live in the inspector.
    ctx.save(); ctx.translate(screen.x, screen.y);
    if (selected) {
      ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = '#10212c'; ctx.strokeStyle = selected ? '#fbbf24' : '#adc4d1'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(-4, -8, 8, 16, 2); ctx.fill(); ctx.stroke();
    for (const [index, color] of ['#fb7185', '#facc15', '#4ade80'].entries()) {
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(0, -5 + index * 5, 1.7, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  private drawHighwayConnectors(project: CityProject, state: RenderState): void {
    const plans = (project.interchangePlans ?? []).filter(p => p.highwayConnector);
    if (!plans.length) return;
    const ctx = this.ctx;
    ctx.save();
    for (const plan of plans) {
      const hc = plan.highwayConnector!;
      const hwPt = hc.highwayAnchor?.point;
      const targetPt = hc.localAnchor?.point ?? hc.branchEndpoint?.point;
      const plaza = hc.tollPlazaId ? project.tollPlazas?.find(t => t.id === hc.tollPlazaId) : undefined;
      const isActive = Boolean(state.selectedCrossingId && plan.crossingId === state.selectedCrossingId)
        || Boolean(state.selectedTollPlazaId && plaza?.id === state.selectedTollPlazaId);

      const drawAnchor = (pt: Point, label: string, fill: string, stroke: string) => {
        if (!this.pointVisible(pt, 80)) return;
        const s = this.worldToScreen(pt.x, pt.z);
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = isActive ? 2.2 : 1.4;
        ctx.beginPath();
        ctx.arc(s.x, s.y, isActive ? 7 : 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (this.scale >= 0.14) {
          ctx.font = '600 10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
          const tw = ctx.measureText(label).width + 10;
          ctx.fillStyle = 'rgba(15,23,42,0.92)';
          ctx.fillRect(s.x - tw / 2, s.y - 26, tw, 17);
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1;
          ctx.strokeRect(s.x - tw / 2, s.y - 26, tw, 17);
          ctx.fillStyle = '#f8fafc';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, s.x, s.y - 17.5);
        }
      };

      if (hwPt && targetPt) {
        const pts = plaza ? [hwPt, plaza.position, targetPt] : [hwPt, targetPt];
        ctx.strokeStyle = isActive ? '#38bdf8' : 'rgba(56,189,248,0.65)';
        ctx.lineWidth = isActive ? 2.6 : 1.8;
        ctx.setLineDash([7, 5]);
        ctx.beginPath();
        pts.forEach((p, idx) => {
          const s = this.worldToScreen(p.x, p.z);
          if (idx === 0) ctx.moveTo(s.x, s.y);
          else ctx.lineTo(s.x, s.y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (hwPt) drawAnchor(hwPt, '高速喇叭', '#ea580c', '#fed7aa');
      if (hc.localAnchor?.point) drawAnchor(hc.localAnchor.point, '地方喇叭', '#0284c7', '#bae6fd');
      if (hc.branchEndpoint?.point) drawAnchor(hc.branchEndpoint.point, '接入支路末端', '#059669', '#a7f3d0');
    }
    ctx.restore();
  }

  private drawTollPlazas(project: CityProject, state: RenderState): void {
    const plazas = project.tollPlazas ?? [];
    if (!plazas.length) return;
    const ctx = this.ctx;
    ctx.save();
    for (const plaza of plazas) {
      if (!this.pointVisible(plaza.position, 80)) continue;
      const s = this.worldToScreen(plaza.position.x, plaza.position.z);
      const selected = plaza.id === state.selectedTollPlazaId;
      const lenPx = Math.max(22, (plaza.footprintMeters?.length ?? 110) * this.scale * 0.4);
      const widPx = Math.max(16, (plaza.footprintMeters?.width ?? 36) * this.scale * 0.65);

      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(plaza.heading ?? 0);
      // Approximate reserved planning footprint (not booth geometry)
      ctx.fillStyle = plaza.tollMode === 'free' ? 'rgba(14,116,144,0.22)' : 'rgba(217,119,6,0.24)';
      ctx.strokeStyle = selected ? '#5eead4' : plaza.tollMode === 'free' ? '#38bdf8' : '#fbbf24';
      ctx.lineWidth = selected ? 2.2 : 1.4;
      ctx.setLineDash([5, 3]);
      ctx.fillRect(-widPx / 2, -lenPx / 2, widPx, lenPx);
      ctx.strokeRect(-widPx / 2, -lenPx / 2, widPx, lenPx);
      ctx.setLineDash([]);
      ctx.restore();

      const badgeText = `${plaza.routeCode ? `${plaza.routeCode} ` : ''}${plaza.tollMode === 'free' ? '免费站' : '收费站'} 进${plaza.entryLanes.totalLanes}/出${plaza.exitLanes.totalLanes}`;
      ctx.font = '600 10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
      const w = ctx.measureText(badgeText).width + 12;
      ctx.fillStyle = selected ? '#0f172a' : 'rgba(15,23,42,0.92)';
      ctx.fillRect(s.x - w / 2, s.y - 10, w, 20);
      ctx.strokeStyle = selected ? '#5eead4' : '#f59e0b';
      ctx.lineWidth = selected ? 1.8 : 1.1;
      ctx.strokeRect(s.x - w / 2, s.y - 10, w, 20);
      ctx.fillStyle = '#fef3c7';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeText, s.x, s.y);
    }
    ctx.restore();
  }

  private drawRouteNumbers(project: CityProject, state: RenderState): void {
    if (this.scale < 0.08) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.font = '700 11px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const drawn = new Set<string>();
    for (const road of this.visibleRoads) {
      const code = effectiveRouteCode(road);
      if (!code) continue;
      const sample = roadSample(project, road);
      if (sample.points.length < 2) continue;
      // Pick non-overlapping station along the road
      const mid = pointOnPolyline(sample.points, 0.28);
      const dedupKey = `${code}:${Math.round(mid.x / 180)}:${Math.round(mid.z / 180)}`;
      if (drawn.has(dedupKey)) continue;
      drawn.add(dedupKey);
      const s = this.worldToScreen(mid.x, mid.z);
      if (s.x < 16 || s.x > this.width - 16 || s.y < 16 || s.y > this.height - 16) continue;
      const kind = road.routeKind ?? inferRouteNetworkKind(code, road.presetId);
      const isExpress = kind === 'national-expressway' || kind === 'provincial-expressway';
      const isNatRoad = kind === 'national-highway';
      const w = Math.max(32, ctx.measureText(code).width + 12);
      const h = 18;
      ctx.fillStyle = isExpress ? '#15803d' : isNatRoad ? '#b91c1c' : '#1d4ed8';
      ctx.fillRect(s.x - w / 2, s.y - h / 2, w, h);
      if (isExpress) {
        ctx.fillStyle = kind === 'national-expressway' ? '#dc2626' : '#eab308';
        ctx.fillRect(s.x - w / 2, s.y - h / 2, w, 4);
      }
      ctx.strokeStyle = state.selectedRoadId === road.id ? '#fef08a' : '#f8fafc';
      ctx.lineWidth = state.selectedRoadId === road.id ? 1.8 : 1;
      ctx.strokeRect(s.x - w / 2, s.y - h / 2, w, h);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(code, s.x, s.y + (isExpress ? 1.5 : 0));
    }
    ctx.restore();
  }

  private drawNames(project: CityProject, state: RenderState): void {
    this.nameLabels=[];
    if (this.scale < 0.12) return;
    const ctx = this.ctx;
    ctx.font = '600 12px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const used: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const road of this.visibleRoads) {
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
          const nearJunction = (this.roadJunctions.get(road.id) ?? []).some(junction => Math.hypot(candidatePoint.x - junction.point.x, candidatePoint.z - junction.point.z) < junction.radius + 12);
          if (!nearJunction) { t = candidate; point = candidatePoint; chosen = true; break; }
        }
        if (!chosen) continue;
        const screen = this.worldToScreen(point.x, point.z);
        if (screen.x < 20 || screen.x > this.width - 20 || screen.y < 20 || screen.y > this.height - 20) continue;
        const text = nameAt(road, t, project);
        if (!text) continue;
        const width = ctx.measureText(text).width;
        if (used.some(item => Math.abs(item.x - screen.x) < (item.w + width) / 2 + 16 && Math.abs(item.y - screen.y) < 28)) continue;
        const rawAngle = tangentAt(road, t).angle - Math.PI / 2;
        const angle = rawAngle > Math.PI / 2 ? rawAngle - Math.PI : rawAngle < -Math.PI / 2 ? rawAngle + Math.PI : rawAngle;
        const labelOffset=Math.max(7,roadWidth(road)*this.scale/2+8),labelX=screen.x+Math.sin(angle)*labelOffset,labelY=screen.y-Math.cos(angle)*labelOffset;
        this.nameLabels.push({roadId:road.id,t,x:labelX,y:labelY,width,angle});
        ctx.save();
        ctx.translate(labelX, labelY);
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
    for (const road of this.visibleRoads) {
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

  private drawUnifiedRoadStructures(project: CityProject, state: RenderState): void {
    const ctx = this.ctx;
    const structures = project.roadStructures ?? [];
    if (!structures.length) return;
    const roadIds = new Set(this.visibleRoads.map(road => road.id));
    let cached = this.structureAuditCache.get(project);
    if (
      !cached
      || cached.revision !== project.revision
      || cached.structLen !== structures.length
      || cached.crossingLen !== project.crossings.length
      || cached.roadLen !== project.roads.length
      || cached.roadIds.size !== roadIds.size
      || this.visibleRoads.some(road => !cached!.roadIds.has(road.id))
    ) {
      const conflicts = detectStructureConflicts(project, undefined, roadIds);
      const warnings = auditRoadElevationAndStructures(project, undefined, conflicts, roadIds);
      cached = { revision: project.revision, structLen: structures.length, crossingLen: project.crossings.length, roadLen: project.roads.length, roadIds, conflicts, warnings };
      this.structureAuditCache.set(project, cached);
    }
    const { conflicts, warnings } = cached;
    const roadById = new Map(this.visibleRoads.map(r => [r.id, r]));

    const selectedCrossing = state.selectedCrossingId
      ? project.crossings.find(c => c.id === state.selectedCrossingId)
      : undefined;

    for (const s of structures) {
      const road = roadById.get(s.roadId);
      if (!road) continue;
      const fullBase = isFullSpanBaseUnit(s);
      const active = road.id === state.selectedRoadId
        || road.id === state.hoverRoadId
        || (selectedCrossing && (selectedCrossing.roadA === road.id || selectedCrossing.roadB === road.id));
      const baseStrokeW = Math.max(3, Math.min(12, roadWidth(road) * this.scale * 0.25)) + (active ? 2 : 0);

      // 1. Render entry & exit transition ramps explicitly so transition start/end and core reach points stay clear
      if (!fullBase) {
        const ramps: Array<{ a: number; b: number; kind: 'entry' | 'exit'; slopePct: number }> = [];
        if (s.startT - s.transitionStartT > 1e-4) {
          ramps.push({ a: s.transitionStartT, b: s.startT, kind: 'entry', slopePct: s.entrySlopePct });
        }
        if (s.transitionEndT - s.endT > 1e-4) {
          ramps.push({ a: s.endT, b: s.transitionEndT, kind: 'exit', slopePct: s.exitSlopePct });
        }
        for (const ramp of ramps) {
          const rampPts = roadRangePoints(road, ramp.a, ramp.b);
          if (rampPts.length < 2) continue;
          ctx.save();
          ctx.beginPath();
          rampPts.forEach((p, idx) => {
            const sc = this.worldToScreen(p.x, p.z);
            if (!idx) ctx.moveTo(sc.x, sc.y);
            else ctx.lineTo(sc.x, sc.y);
          });
          ctx.strokeStyle = s.kind === 'overpass' ? '#fbbf24' : '#fb923c';
          ctx.lineWidth = Math.max(2.5, baseStrokeW * 0.85);
          ctx.setLineDash([6, 4]);
          ctx.globalAlpha = active ? 0.95 : 0.72;
          ctx.stroke();
          ctx.setLineDash([]);
          if (active || this.scale >= 0.24) {
            const rMid = pointOnRoadAt(road, (ramp.a + ramp.b) / 2);
            const rSc = this.worldToScreen(rMid.x, rMid.z);
            const midInfo = roadElevationAtT(project, road, (ramp.a + ramp.b) / 2);
            const rLabel = `${ramp.kind === 'entry' ? '入坡缓和' : '出坡缓和'} ${midInfo.relativeY >= 0 ? '+' : ''}${midInfo.relativeY.toFixed(1)}m (${ramp.slopePct.toFixed(1)}%)`;
            ctx.font = '600 9.5px "Segoe UI", sans-serif';
            const lw = ctx.measureText(rLabel).width + 8;
            ctx.fillStyle = 'rgba(7,15,21,0.88)';
            ctx.fillRect(rSc.x - lw / 2, rSc.y + 8, lw, 15);
            ctx.fillStyle = '#fde68a';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(rLabel, rSc.x, rSc.y + 15.5);
          }
          ctx.restore();
        }
      }

      // 2. Render core full-height deck / tunnel core [startT, endT]
      const pts = roadRangePoints(road, s.startT, s.endT);
      if (pts.length < 2) continue;
      ctx.save();
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const sc = this.worldToScreen(p.x, p.z);
        if (!idx) ctx.moveTo(sc.x, sc.y);
        else ctx.lineTo(sc.x, sc.y);
      });
      ctx.strokeStyle = s.kind === 'overpass' ? '#38bdf8' : '#f97316';
      ctx.lineWidth = baseStrokeW;
      if (s.kind === 'underpass') ctx.setLineDash([7, 5]);
      ctx.globalAlpha = 0.88;
      ctx.stroke();
      ctx.setLineDash([]);
      const mid = pointOnRoadAt(road, (s.startT + s.endT) / 2);
      const ms = this.worldToScreen(mid.x, mid.z);
      const bd = structureBaseBreakdown(project, road, s);
      const coreLabel = s.kind === 'overpass'
        ? (Math.abs(bd.underlyingBaseY) > 0.25
          ? `上跨 相对+${s.computedRelativeHeight.toFixed(1)}m · 绝对${bd.absoluteY.toFixed(1)}m(含基准${bd.underlyingBaseY >= 0 ? '+' : ''}${bd.underlyingBaseY.toFixed(1)}m)`
          : `上跨满高 ${s.computedRelativeHeight >= 0 ? '+' : ''}${s.computedRelativeHeight.toFixed(1)}m`)
        : (Math.abs(bd.underlyingBaseY) > 0.25
          ? `下穿 相对${s.computedRelativeHeight.toFixed(1)}m · 绝对${bd.absoluteY.toFixed(1)}m(含基准${bd.underlyingBaseY >= 0 ? '+' : ''}${bd.underlyingBaseY.toFixed(1)}m)`
          : `下穿满深 ${s.computedRelativeHeight.toFixed(1)}m`);
      ctx.font = '600 10px "Segoe UI", sans-serif';
      ctx.fillStyle = Math.abs(bd.underlyingBaseY) > 0.25 ? '#fde68a' : (s.kind === 'overpass' ? '#bae6fd' : '#fed7aa');
      ctx.textAlign = 'center';
      ctx.fillText(coreLabel, ms.x, ms.y - 8);
      ctx.restore();

      // 3. Mark the 4 exact longitudinal milestone stations: 起坡点 / 达高起点 / 降坡起点 / 落平终点
      const inAdjustForRoad = state.structureAdjust?.roadId === road.id;
      if (!fullBase && !inAdjustForRoad && (active || this.scale >= 0.2)) {
        const markers = structureRampMarkers(project, road, s);
        for (const m of markers) {
          if (m.kind === 'transitionStart' && s.startT - s.transitionStartT <= 1e-4) continue;
          if (m.kind === 'transitionEnd' && s.transitionEndT - s.endT <= 1e-4) continue;
          if (!this.pointVisible(m.point, 40)) continue;
          const sc = this.worldToScreen(m.point.x, m.point.z);
          const tan = tangentAt(road, m.t);
          const nx = -tan.z, nz = tan.x;
          const isEdge = m.kind === 'transitionStart' || m.kind === 'transitionEnd';
          const markerColor = isEdge ? '#fbbf24' : (s.kind === 'overpass' ? '#38bdf8' : '#f97316');
          ctx.save();
          // Perpendicular station tick across half road
          const tickPx = Math.max(8, Math.min(18, roadWidth(road) * this.scale * 0.55));
          ctx.beginPath();
          ctx.moveTo(sc.x - nx * tickPx, sc.y - nz * tickPx);
          ctx.lineTo(sc.x + nx * tickPx, sc.y + nz * tickPx);
          ctx.strokeStyle = markerColor;
          ctx.lineWidth = active ? 2 : 1.5;
          ctx.stroke();
          // Marker glyph
          ctx.beginPath();
          if (isEdge) {
            ctx.moveTo(sc.x, sc.y - 5);
            ctx.lineTo(sc.x + 5, sc.y);
            ctx.lineTo(sc.x, sc.y + 5);
            ctx.lineTo(sc.x - 5, sc.y);
            ctx.closePath();
          } else {
            ctx.arc(sc.x, sc.y, 4.5, 0, Math.PI * 2);
          }
          ctx.fillStyle = '#07121a';
          ctx.fill();
          ctx.strokeStyle = markerColor;
          ctx.lineWidth = 1.8;
          ctx.stroke();

          if (active || this.scale >= 0.34) {
            const text = `${m.label} ${m.relativeY >= 0 ? '+' : ''}${m.relativeY.toFixed(1)}m`;
            ctx.font = '600 9.5px "Segoe UI", sans-serif';
            const tw = ctx.measureText(text).width + 8;
            const offsetY = isEdge ? -18 : -16;
            ctx.fillStyle = 'rgba(7,15,21,0.92)';
            ctx.strokeStyle = markerColor;
            ctx.lineWidth = 1;
            ctx.fillRect(sc.x - tw / 2, sc.y + offsetY - 7, tw, 14);
            ctx.strokeRect(sc.x - tw / 2, sc.y + offsetY - 7, tw, 14);
            ctx.fillStyle = markerColor;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(text, sc.x, sc.y + offsetY);
          }
          ctx.restore();
        }
      }
    }

    for (const c of conflicts) {
      if (c.relation !== 'overlap' || c.overlapStartT === undefined || c.overlapEndT === undefined) continue;
      const road = roadById.get(c.roadId);
      if (!road) continue;
      const pts = roadRangePoints(road, c.overlapStartT, c.overlapEndT);
      if (pts.length < 2) continue;
      ctx.save();
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const sc = this.worldToScreen(p.x, p.z);
        if (!idx) ctx.moveTo(sc.x, sc.y);
        else ctx.lineTo(sc.x, sc.y);
      });
      ctx.strokeStyle = '#fb7185';
      ctx.lineWidth = 7;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      const mid = pointOnRoadAt(road, (c.overlapStartT + c.overlapEndT) / 2);
      const ms = this.worldToScreen(mid.x, mid.z);
      ctx.fillStyle = '#fecdd3';
      ctx.font = '700 11px "Segoe UI", sans-serif';
      ctx.fillText('⚠ 结构重叠(待用户决定)', ms.x, ms.y - 16);
      ctx.restore();
    }

    for (const w of warnings) {
      if (w.severity !== 'elevation-warning' && w.severity !== 'critical-conflict') continue;
      const road = roadById.get(w.roadId);
      if (!road || w.stationT === undefined) continue;
      const pt = pointOnRoadAt(road, w.stationT);
      const sc = this.worldToScreen(pt.x, pt.z);
      ctx.save();
      ctx.fillStyle = w.severity === 'critical-conflict' ? '#ef4444' : '#f59e0b';
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#091017';
      ctx.font = '700 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('!', sc.x, sc.y + 3.5);
      ctx.restore();
    }
  }

  private drawCrossing(project: CityProject, crossing: RoadCrossing, state: RenderState): void {
    const ctx = this.ctx;
    const screen = this.worldToScreen(crossing.point.x, crossing.point.z);
    const selected = crossing.id === state.selectedCrossingId;
    const layers = resolveCrossingLayers(project, crossing);
    const color = crossing.relation === 'same' ? (crossing.decision === 'pending' ? '#94a3b8' : '#34d399')
      : crossing.relation === 'agent' ? '#c084fc'
        : '#38bdf8';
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
    const infoA = layers.roadA ? roadElevationAtT(project, layers.roadA, crossing.tA) : undefined;
    const infoB = layers.roadB ? roadElevationAtT(project, layers.roadB, crossing.tB) : undefined;
    const rampTag = (info: ReturnType<typeof roadElevationAtT> | undefined) => {
      if (!info || (info.zone !== 'entry-ramp' && info.zone !== 'exit-ramp')) return '';
      return ` · ${info.zone === 'entry-ramp' ? '入坡缓和' : '出坡缓和'} ${info.gradePct.toFixed(1)}%`;
    };
    const onRamp = Boolean(
      (infoA && (infoA.zone === 'entry-ramp' || infoA.zone === 'exit-ramp'))
      || (infoB && (infoB.zone === 'entry-ramp' || infoB.zone === 'exit-ramp')),
    );

    if (selected) {
      ctx.font = '11px "Segoe UI", sans-serif';
      ctx.textAlign = 'left';
      const upperInfo = layers.upperSide === 'A' ? infoA : layers.upperSide === 'B' ? infoB : undefined;
      const lowerInfo = layers.upperSide === 'A' ? infoB : layers.upperSide === 'B' ? infoA : undefined;
      if (layers.separated) {
        const upLabel = `上层: ${layers.upperName} (${layers.upperY.toFixed(1)}m${rampTag(upperInfo)})`;
        const loLabel = `下层: ${layers.lowerName} (${layers.lowerY.toFixed(1)}m${rampTag(lowerInfo)}) · 净空 ${layers.clearance.toFixed(1)}m`;
        ctx.fillStyle = '#38bdf8';
        ctx.fillText(upLabel, screen.x + 14, screen.y - 10);
        ctx.fillStyle = '#fb923c';
        ctx.fillText(loLabel, screen.x + 14, screen.y + 6);
      } else {
        const heightTag = ` [${layers.nameA} ${(infoA?.relativeY ?? layers.yA).toFixed(1)}m${rampTag(infoA)} / ${layers.nameB} ${(infoB?.relativeY ?? layers.yB).toFixed(1)}m${rampTag(infoB)}]`;
        const text = (crossing.relation === 'agent'
          ? `Agent 立交: ${layers.nameA} × ${layers.nameB}`
          : crossing.decision === 'pending'
            ? `同层未连接: ${layers.nameA} × ${layers.nameB}`
            : `平交路口: ${layers.nameA} × ${layers.nameB}`) + heightTag;
        ctx.fillStyle = onRamp ? '#fde68a' : color;
        ctx.fillText(text, screen.x + 14, screen.y - 8);
      }
    } else if (this.scale >= 0.16 && (onRamp || Math.abs((infoA?.relativeY ?? 0) - (infoB?.relativeY ?? 0)) > 0.3 || Math.abs(infoA?.relativeY ?? 0) > 0.3 || Math.abs(infoB?.relativeY ?? 0) > 0.3)) {
      const yATxt = `${(infoA?.relativeY ?? 0) >= 0 ? '+' : ''}${(infoA?.relativeY ?? 0).toFixed(1)}m${rampTag(infoA)}`;
      const yBTxt = `${(infoB?.relativeY ?? 0) >= 0 ? '+' : ''}${(infoB?.relativeY ?? 0).toFixed(1)}m${rampTag(infoB)}`;
      const badge = onRamp ? `坡道交汇: ${yATxt} / ${yBTxt}` : `${yATxt} / ${yBTxt}`;
      ctx.save();
      ctx.font = '600 9.5px "Segoe UI", sans-serif';
      const w = ctx.measureText(badge).width + 8;
      ctx.fillStyle = 'rgba(7,15,21,0.88)';
      ctx.strokeStyle = onRamp ? '#f59e0b' : 'rgba(56,189,248,0.6)';
      ctx.lineWidth = 1;
      ctx.fillRect(screen.x + 9, screen.y - 8, w, 15);
      ctx.strokeRect(screen.x + 9, screen.y - 8, w, 15);
      ctx.fillStyle = onRamp ? '#fde68a' : '#bae6fd';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, screen.x + 13, screen.y - 0.5);
      ctx.restore();
    }
  }

  private drawDraft(project: CityProject, state: RenderState): void {
    const draft = state.draft!;
    const controls = draft.controls.map(item => ({ ...item, y: draft.height ?? item.y }));
    if (state.angleGuide?.locked && controls.length) controls[controls.length - 1]!.mode = 'corner';
    if (draft.cursor) controls.push({ ...draft.cursor, y: draft.height ?? draft.cursor.y, mode: draft.cursorMode ?? 'corner', strength: 0.65 });
    if (!controls.length) return;
    const preview: RoadPath = { elevationModel:draft.structure?{schemaVersion:1,structure:draft.structure==='sunken'?'tunnel':draft.structure,referenceHeight:draft.structure==='ground'?0:draft.height??0,anchors:[]}:undefined, id: 'draft', name: '', presetId: state.presetId, controls, speedLimit: 0, nameRanges: [], speedRanges: [], elevationKeys: [] };
    const ctx = this.ctx;
    const spacing = Math.max(roadWidth(preview)/2+3,22);
    const previews = draft.divided && controls.length > 1 ? [-1,1].map(sign => ({ ...preview,
      controls:offsetControls(preview,sign*spacing/2,0,1),lanes:Math.max(2,Math.floor(laneCountOf(preview)/2)),medianType:'none' as const,medianWidth:0 })) : [preview];
    for (const part of previews) {
      const sample = roadSample(project,part), path = new Path2D();
      sample.points.forEach((point,index) => { const screen = this.worldToScreen(point.x,point.z); if (!index) path.moveTo(screen.x,screen.y); else path.lineTo(screen.x,screen.y); });
      ctx.strokeStyle = 'rgba(52,211,153,0.42)'; ctx.lineWidth = Math.max(3,roadWidth(part)*this.scale);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(path);
      ctx.strokeStyle = '#6ee7b7'; ctx.lineWidth = 1.6; ctx.setLineDash([8,5]);ctx.stroke(path);ctx.setLineDash([]);
    }
    if (draft.structure) {
      const last = controls.at(-1)!, screen = this.worldToScreen(last.x, last.z);
      ctx.font = '12px "Microsoft YaHei", sans-serif'; ctx.fillStyle = '#b9f8de'; ctx.textAlign = 'left';
      ctx.fillText(`${STRUCTURE_LABELS[draft.structure]} · Y ${(draft.height ?? 0).toFixed(1)} m`, screen.x + 12, screen.y - 14);
    }
    // Live intersection preview along active draft segment so crossing a bridge/tunnel ramp shows exact elevation immediately
    if (controls.length >= 2) {
      const a = controls[controls.length - 2]!, b = controls[controls.length - 1]!;
      const dx = b.x - a.x, dz = b.z - a.z;
      if (dx * dx + dz * dz > 1) {
        const draftMinX = Math.min(a.x, b.x) - 5, draftMaxX = Math.max(a.x, b.x) + 5;
        const draftMinZ = Math.min(a.z, b.z) - 5, draftMaxZ = Math.max(a.z, b.z) + 5;
        let shown = 0;
        for (const road of project.roads) {
          if (shown >= 4) break;
          const bnd = roadBounds(road);
          if (bnd.maxX < draftMinX || bnd.minX > draftMaxX || bnd.maxZ < draftMinZ || bnd.minZ > draftMaxZ) continue;
          const smp = roadSample(project, road);
          for (let i = 1; i < smp.points.length; i++) {
            const c = smp.points[i - 1]!, d = smp.points[i]!;
            const rx = d.x - c.x, rz = d.z - c.z;
            const denom = dx * rz - dz * rx;
            if (Math.abs(denom) < 1e-6) continue;
            const t1 = ((c.x - a.x) * rz - (c.z - a.z) * rx) / denom;
            const t2 = ((c.x - a.x) * dz - (c.z - a.z) * dx) / denom;
            if (t1 < 0.005 || t1 > 0.995 || t2 < 0 || t2 > 1) continue;
            const hitT = (smp.t[i - 1] ?? 0) + ((smp.t[i] ?? 1) - (smp.t[i - 1] ?? 0)) * t2;
            const hitX = a.x + dx * t1, hitZ = a.z + dz * t1;
            const info = roadElevationAtT(project, road, hitT);
            const sc = this.worldToScreen(hitX, hitZ);
            const onRamp = info.zone === 'entry-ramp' || info.zone === 'exit-ramp';
            const pill = `相交 ${roadDisplayName(project, road)} @ ${info.relativeY >= 0 ? '+' : ''}${info.relativeY.toFixed(1)}m (${info.zoneLabel}${Math.abs(info.gradePct) > 0.1 ? ` ${info.gradePct.toFixed(1)}%` : ''})`;
            ctx.save();
            ctx.beginPath();
            ctx.arc(sc.x, sc.y, 6, 0, Math.PI * 2);
            ctx.fillStyle = onRamp ? '#f59e0b' : '#38bdf8';
            ctx.fill();
            ctx.font = '600 10.5px "Segoe UI", sans-serif';
            const pw = ctx.measureText(pill).width + 12;
            ctx.fillStyle = 'rgba(7,15,21,0.94)';
            ctx.strokeStyle = onRamp ? '#fbbf24' : '#38bdf8';
            ctx.lineWidth = 1.2;
            ctx.fillRect(sc.x + 10, sc.y + 8, pw, 19);
            ctx.strokeRect(sc.x + 10, sc.y + 8, pw, 19);
            ctx.fillStyle = onRamp ? '#fde68a' : '#e0f2fe';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(pill, sc.x + 16, sc.y + 17.5);
            ctx.restore();
            shown++;
            break;
          }
        }
      }
    }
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

  private drawAngleGuide(guide: DrawingAngleGuide): void {
    const a = this.worldToScreen(guide.anchor.x, guide.anchor.z), b = this.worldToScreen(guide.point.x, guide.point.z);
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    if (distance < 1) return;
    const ctx = this.ctx;
    ctx.save(); ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 1.3; ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x + (b.x - a.x) / distance * 24, b.y + (b.y - a.y) / distance * 24); ctx.stroke(); ctx.setLineDash([]);
    const degrees = Math.round(guide.angleDegrees * 10) / 10;
    const axis = degrees % 180 === 0 ? '水平 ' : degrees % 180 === 90 ? '垂直 ' : '';
    const length = Math.hypot(guide.point.x - guide.anchor.x, guide.point.z - guide.anchor.z);
    const label = `${guide.locked ? '锁定' : '吸附'} ${axis}${degrees}° · ${length.toFixed(1)} m`;
    ctx.font = '11px "Segoe UI", sans-serif';
    const width = ctx.measureText(label).width + 14;
    const x = Math.max(4, Math.min(this.width - width - 4, b.x + 15)), y = Math.max(4, Math.min(this.height - 26, b.y + 18));
    ctx.fillStyle = 'rgba(7,15,21,0.94)'; ctx.fillRect(x, y, width, 22);
    ctx.strokeStyle = '#fbbf24'; ctx.strokeRect(x, y, width, 22);
    ctx.fillStyle = '#fde68a'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(label, x + 7, y + 11);
    ctx.restore();
  }

  private drawNamingHandles(project: CityProject, naming: NonNullable<RenderState['naming']>): void {
    const ctx = this.ctx, steps = naming.steps ?? [{ roadId: naming.roadId, start: naming.start, end: naming.end }];
    ctx.save();
    for (const step of steps) {
      const road = project.roads.find(r => r.id === step.roadId); if (!road) continue;
      const points = roadRangePoints(road, Math.min(step.start,step.end),Math.max(step.start,step.end));
      const path = new Path2D(); points.forEach((p,i) => { const screen = this.worldToScreen(p.x,p.z); if(i) path.lineTo(screen.x,screen.y); else path.moveTo(screen.x,screen.y); });
      ctx.strokeStyle = 'rgba(34,197,94,.30)'; ctx.lineWidth = Math.max(8,roadWidth(road)*this.scale+8); ctx.stroke(path);
      ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 2; ctx.setLineDash([8,5]); ctx.stroke(path); ctx.setLineDash([]);
    }
    const anchors = naming.anchors ?? [{ roadId: naming.roadId, t: naming.start }, { roadId: naming.roadId, t: naming.end }];
    anchors.forEach((a,i) => { const road = project.roads.find(r => r.id === a.roadId); if(!road) return; const p = pointOnRoadAt(road,a.t), screen = this.worldToScreen(p.x,p.z); ctx.beginPath(); ctx.arc(screen.x,screen.y,i && i < anchors.length-1 ? 6 : 10,0,Math.PI*2); ctx.fillStyle = i && i < anchors.length-1 ? '#fbbf24' : '#16a34a'; ctx.fill(); ctx.strokeStyle = '#ecfdf5'; ctx.lineWidth=2; ctx.stroke(); }); ctx.restore();
  }

  private drawSnap(project: CityProject, snap: SnapTarget): void {
    const screen = this.worldToScreen(snap.point.x, snap.point.z);
    const ctx = this.ctx;
    const color = snap.kind === 'endpoint' ? '#38bdf8' : snap.kind === 'station' ? '#7dd3fc' : snap.kind === 'centerline' ? '#4ade80' : '#facc15';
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
    const snapRoad = project.roads.find(r => r.id === snap.roadId);
    const elevInfo = snapRoad ? roadElevationAtT(project, snapRoad, snap.t) : undefined;
    const elevTag = elevInfo
      ? ` · 高程 ${elevInfo.relativeY >= 0 ? '+' : ''}${elevInfo.relativeY.toFixed(1)}m (${elevInfo.zoneLabel}${Math.abs(elevInfo.gradePct) > 0.1 ? ` ${elevInfo.gradePct.toFixed(1)}%` : ''})`
      : '';
    const label = `吸附：${snap.kind === 'endpoint' ? '道路端点' : snap.kind === 'station' ? `${snap.midpoint ? '辅助中点' : '辅助距离点'} ${(snap.stationDistance ?? 0).toFixed(1)} m · 非控制节点` : snap.kind === 'centerline' ? '道路中心线 · 将自动生成路口' : '路口'} · ${snap.roadName}${elevTag}`;
    ctx.font = '11px "Segoe UI", sans-serif';
    const width = ctx.measureText(label).width + 14;
    ctx.fillStyle = 'rgba(7,15,21,0.94)';
    ctx.strokeStyle = elevInfo && (elevInfo.zone === 'entry-ramp' || elevInfo.zone === 'exit-ramp') ? '#fbbf24' : color;
    ctx.fillRect(screen.x + 15, screen.y - 29, width, 22);
    ctx.strokeRect(screen.x + 15, screen.y - 29, width, 22);
    ctx.fillStyle = '#e6f7ff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, screen.x + 22, screen.y - 18);
  }

  private drawHoverElevation(project: CityProject, hover: { roadId: string; t: number; world: Point }): void {
    const road = project.roads.find(r => r.id === hover.roadId);
    if (!road) return;
    const info = roadElevationAtT(project, road, hover.t);
    if (info.zone === 'baseline' && Math.abs(info.relativeY) < 0.15 && Math.abs(info.gradePct) < 0.2) return;
    const ctx = this.ctx;
    const sc = this.worldToScreen(info.point.x, info.point.z);
    const onRamp = info.zone === 'entry-ramp' || info.zone === 'exit-ramp';
    const label = `${roadDisplayName(project, road)} @ ${Math.round(info.distanceM)}m · 高程 ${info.relativeY >= 0 ? '+' : ''}${info.relativeY.toFixed(1)}m (${info.zoneLabel}${Math.abs(info.gradePct) > 0.1 ? ` ${info.gradePct.toFixed(1)}%` : ''})`;
    ctx.save();
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = onRamp ? '#fbbf24' : '#38bdf8';
    ctx.fill();
    ctx.font = '600 10.5px "Segoe UI", sans-serif';
    const width = ctx.measureText(label).width + 12;
    ctx.fillStyle = 'rgba(7,15,21,0.92)';
    ctx.strokeStyle = onRamp ? '#fbbf24' : '#38bdf8';
    ctx.lineWidth = 1;
    ctx.fillRect(sc.x + 12, sc.y - 26, width, 20);
    ctx.strokeRect(sc.x + 12, sc.y - 26, width, 20);
    ctx.fillStyle = onRamp ? '#fde68a' : '#e0f2fe';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, sc.x + 18, sc.y - 16);
    ctx.restore();
  }

  private drawStructureAdjustHandles(
    project: CityProject,
    adjust: { roadId: string; unitId?: string; activeKind?: RoadStructureHandleKind | 'anchor'; activeId?: string },
  ): void {
    const road = project.roads.find(r => r.id === adjust.roadId);
    if (!road) return;
    const ctx = this.ctx;
    const units = (project.roadStructures ?? []).filter(u => u.roadId === road.id && !isFullSpanBaseUnit(u));

    for (const u of units) {
      const focused = !adjust.unitId || adjust.unitId === u.id;
      const markers = structureRampMarkers(project, road, u);
      for (const m of markers) {
        const sc = this.worldToScreen(m.point.x, m.point.z);
        const tan = tangentAt(road, m.t);
        const nx = -tan.z, nz = tan.x;
        const isEdge = m.kind === 'transitionStart' || m.kind === 'transitionEnd';
        const isActive = adjust.activeKind === m.kind && adjust.activeId === u.id;
        const baseColor = isEdge ? '#fbbf24' : (u.kind === 'overpass' ? '#38bdf8' : '#f97316');

        ctx.save();
        ctx.globalAlpha = focused ? 1 : 0.45;
        // Normal guide bar across roadway
        const tickPx = Math.max(14, Math.min(26, roadWidth(road) * this.scale * 0.7));
        ctx.beginPath();
        ctx.moveTo(sc.x - nx * tickPx, sc.y - nz * tickPx);
        ctx.lineTo(sc.x + nx * tickPx, sc.y + nz * tickPx);
        ctx.strokeStyle = isActive ? '#ffffff' : baseColor;
        ctx.lineWidth = isActive ? 2.6 : 1.8;
        ctx.stroke();

        // Outer halo + draggable handle
        const r = isActive ? 10 : 8;
        ctx.beginPath();
        if (isEdge) {
          ctx.moveTo(sc.x, sc.y - r);
          ctx.lineTo(sc.x + r, sc.y);
          ctx.lineTo(sc.x, sc.y + r);
          ctx.lineTo(sc.x - r, sc.y);
          ctx.closePath();
        } else {
          ctx.arc(sc.x, sc.y, r - 0.5, 0, Math.PI * 2);
        }
        ctx.fillStyle = isActive ? '#ffffff' : '#07121a';
        ctx.fill();
        ctx.lineWidth = isActive ? 3 : 2.2;
        ctx.strokeStyle = baseColor;
        ctx.stroke();

        if (focused) {
          const offsetSide = m.kind === 'transitionStart' || m.kind === 'coreEnd' ? -24 : 22;
          const label = `${isActive ? '⇄ ' : ''}${m.label} ${Math.round(m.distanceM)}m · 相对${m.relativeY >= 0 ? '+' : ''}${m.relativeY.toFixed(1)}m`;
          ctx.font = '700 10.5px "Segoe UI", sans-serif';
          const tw = ctx.measureText(label).width + 12;
          ctx.fillStyle = isActive ? 'rgba(15,23,42,0.97)' : 'rgba(7,15,21,0.92)';
          ctx.strokeStyle = isActive ? '#ffffff' : baseColor;
          ctx.lineWidth = isActive ? 1.6 : 1.1;
          ctx.fillRect(sc.x - tw / 2, sc.y + offsetSide - 9, tw, 18);
          ctx.strokeRect(sc.x - tw / 2, sc.y + offsetSide - 9, tw, 18);
          ctx.fillStyle = isActive ? '#ffffff' : baseColor;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, sc.x, sc.y + offsetSide);
        }
        ctx.restore();
      }
    }

    // Draw draggable baseline intervention anchors as distinct violet squares in adjustment mode
    for (const anchor of road.elevationModel?.anchors ?? []) {
      const p = pointOnRoadAt(road, anchor.t);
      const sc = this.worldToScreen(p.x, p.z);
      const isActive = adjust.activeKind === 'anchor' && adjust.activeId === anchor.id;
      ctx.save();
      ctx.fillStyle = isActive ? '#ffffff' : '#1e1b4b';
      ctx.strokeStyle = isActive ? '#ffffff' : '#c084fc';
      ctx.lineWidth = 2;
      ctx.fillRect(sc.x - 6, sc.y - 6, 12, 12);
      ctx.strokeRect(sc.x - 6, sc.y - 6, 12, 12);
      const text = `介入点 ${(anchor.t * 100).toFixed(0)}%: ${anchor.height >= 0 ? '+' : ''}${anchor.height.toFixed(1)}m`;
      ctx.font = '600 9.5px "Segoe UI", sans-serif';
      const w = ctx.measureText(text).width + 10;
      ctx.fillStyle = 'rgba(15,10,30,0.9)';
      ctx.fillRect(sc.x - w / 2, sc.y + 11, w, 15);
      ctx.strokeRect(sc.x - w / 2, sc.y + 11, w, 15);
      ctx.fillStyle = '#e9d5ff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, sc.x, sc.y + 18.5);
      ctx.restore();
    }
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

  private drawSelectedSectionRange(project: CityProject, range: NonNullable<RenderState['selectedSectionRange']>): void {
    const road = project.roads.find(r => r.id === range.roadId);
    if (!road) return;
    const points = roadRangePoints(road, range.start, range.end);
    if (points.length < 2) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = 'rgba(251,191,36,0.52)';
    ctx.lineWidth = Math.max(6, roadWidth(roadSpecAt(road, (range.start + range.end) / 2)) * this.scale + 8);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    points.forEach((p, i) => { const s = this.worldToScreen(p.x, p.z); if (i) ctx.lineTo(s.x, s.y); else ctx.moveTo(s.x, s.y); });
    ctx.stroke();
    ctx.restore();
  }

  private drawGradeTransitions(_project: CityProject, state: RenderState): void {
    const ctx = this.ctx;
    for (const road of this.visibleRoads) {
      if (!road.gradeTransitions?.length) continue;
      for (const gt of road.gradeTransitions) {
        const point = pointOnRoadAt(road, gt.t);
        if (!this.pointVisible(point, 40)) continue;
        const screen = this.worldToScreen(point.x, point.z);
        const angle = tangentAt(road, gt.t).angle;
        const width = Math.max(roadWidth(roadSpecAt(road, Math.max(0, gt.t - 1e-4))), roadWidth(roadSpecAt(road, Math.min(1, gt.t + 1e-4))));
        const halfPx = Math.max(10, width * this.scale / 2 + 5);
        const nx = Math.cos(angle), ny = Math.sin(angle);
        const selected = state.selectedTransitionId === gt.id;
        const color = gt.needsRelocation ? '#ef4444' : selected ? '#fbbf24' : '#38bdf8';

        ctx.save();
        // Perpendicular split-gate line across the carriageway (non-occluding).
        ctx.strokeStyle = '#07121a'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(screen.x - nx * halfPx, screen.y - ny * halfPx); ctx.lineTo(screen.x + nx * halfPx, screen.y + ny * halfPx); ctx.stroke();
        ctx.strokeStyle = color; ctx.lineWidth = selected ? 2.4 : 1.8;
        ctx.beginPath(); ctx.moveTo(screen.x - nx * halfPx, screen.y - ny * halfPx); ctx.lineTo(screen.x + nx * halfPx, screen.y + ny * halfPx); ctx.stroke();

        // Centerline diamond handle for dragging.
        const r = selected ? 7 : 5.5;
        ctx.beginPath();
        ctx.moveTo(screen.x, screen.y - r); ctx.lineTo(screen.x + r, screen.y);
        ctx.lineTo(screen.x, screen.y + r); ctx.lineTo(screen.x - r, screen.y);
        ctx.closePath();
        ctx.fillStyle = color; ctx.fill();
        ctx.strokeStyle = '#07121a'; ctx.lineWidth = 1.6; ctx.stroke();

        if (selected || state.selectedRoadId === road.id || this.scale >= 0.25) {
          const beforeShort = ROAD_PRESETS[gt.beforePresetId]?.short ?? gt.beforePresetId;
          const afterShort = ROAD_PRESETS[gt.afterPresetId]?.short ?? gt.afterPresetId;
          const label = `${beforeShort} → ${afterShort}${gt.nodeIndex !== undefined ? ' · 节点' : ''}${gt.needsRelocation ? ' ⚠需重定位' : ''}`;
          ctx.font = '600 10px "Segoe UI", "Microsoft YaHei", sans-serif';
          const tw = ctx.measureText(label).width + 10;
          const lx = screen.x + nx * (halfPx + 6), ly = screen.y + ny * (halfPx + 6);
          ctx.fillStyle = 'rgba(7,15,21,0.92)'; ctx.fillRect(lx - 4, ly - 9, tw, 18);
          ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.strokeRect(lx - 4, ly - 9, tw, 18);
          ctx.fillStyle = gt.needsRelocation ? '#fecaca' : selected ? '#fef3c7' : '#e0f2fe';
          ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.fillText(label, lx + 1, ly);
        }
        ctx.restore();
      }
    }
  }

  private drawGradeTransitionOverlay(project: CityProject, state: RenderState): void {
    const active = state.gradeTransitionPreview ?? (state.gradeTransitionPick ? { ...state.gradeTransitionPick, upgradedSide: 'after' as const, targetPresetId: 'expressway' as const } : undefined);
    if (!active) return;
    const road = project.roads.find(r => r.id === active.roadId);
    if (!road) return;
    const ctx = this.ctx;
    ctx.save();
    if (state.gradeTransitionPreview) {
      const specs = previewGradeTransitionSpecs(road, { t: active.t, upgradedSide: active.upgradedSide, targetPresetId: active.targetPresetId });
      for (const spec of specs) {
        const pts = roadRangePoints(road, spec.start, spec.end);
        if (pts.length < 2) continue;
        const preset = ROAD_PRESETS[spec.presetId] ?? ROAD_PRESETS.local;
        ctx.strokeStyle = preset.color;
        ctx.globalAlpha = 0.72;
        ctx.lineWidth = Math.max(4, roadWidth(roadSpecAt(road, (spec.start + spec.end) / 2)) * this.scale);
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath();
        pts.forEach((p, i) => { const s = this.worldToScreen(p.x, p.z); if (i) ctx.lineTo(s.x, s.y); else ctx.moveTo(s.x, s.y); });
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    const point = pointOnRoadAt(road, active.t);
    const screen = this.worldToScreen(point.x, point.z);
    const angle = tangentAt(road, active.t).angle;
    const halfPx = Math.max(12, roadWidth(roadSpecAt(road, active.t)) * this.scale / 2 + 7);
    const nx = Math.cos(angle), ny = Math.sin(angle);
    ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 2.4; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(screen.x - nx * halfPx, screen.y - ny * halfPx); ctx.lineTo(screen.x + nx * halfPx, screen.y + ny * halfPx); ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(screen.x, screen.y, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#fbbf24'; ctx.fill(); ctx.strokeStyle = '#07121a'; ctx.lineWidth = 2; ctx.stroke();
    const label = state.gradeTransitionPreview
      ? `预览转换点 ${(active.t * 100).toFixed(1)}% · ${active.upgradedSide === 'after' ? '后段为快速路' : '前段为快速路'}`
      : `吸附${active.nodeIndex !== undefined ? `已有节点 #${active.nodeIndex + 1}` : '道路中心线'} ${(active.t * 100).toFixed(1)}%`;
    ctx.font = '600 11px "Segoe UI", "Microsoft YaHei", sans-serif';
    const tw = ctx.measureText(label).width + 12;
    ctx.fillStyle = 'rgba(7,15,21,0.94)'; ctx.fillRect(screen.x + 14, screen.y - 26, tw, 20);
    ctx.strokeStyle = '#fbbf24'; ctx.lineWidth = 1; ctx.strokeRect(screen.x + 14, screen.y - 26, tw, 20);
    ctx.fillStyle = '#fef3c7'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(label, screen.x + 20, screen.y - 16);
    ctx.restore();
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
