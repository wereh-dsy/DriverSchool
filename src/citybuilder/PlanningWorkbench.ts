import { relativeRoadHeight } from './RoadElevation';
import { roadsideIntent } from './RoadsideIntent';
import { createCrossingEngineering, engineeringMergeSuggestions, mergeEngineeringRanges, deleteEngineeringRange, splitEngineeringRange, restoreMergedEngineeringParts, restoreAutomaticEngineering } from './CrossingEngineering';
import { builderMapDraft } from './BuilderMapDraft';
import { buildExpressway, STRUCTURE_LABELS, type ExpresswayCommand } from './ExpresswayBuilder';
import {
  cloneProjectForMainServiceOperation, commitAndFreezeMainServicePreview,
  delegateMainServiceIntentToAgent, deleteMainServiceConnection, freezeMainServiceConnection,
  previewMainServiceConnection, reconcileMainServiceConnectionStates, unfreezeMainServiceConnection,
  type MainServiceGenerationOutcome,
} from './MainServiceConnectionSystem';
import { buildTaskFiles, makeZip } from './AgentTasks';
import { bindingFromTaskFiles, emptyWorkspace } from '../cityengineering/Protocol';
import { createConnectionPort, createEngineeringTask, applyEngineeringPatch, projectDesignDigest, validateEngineeringPatch } from './EngineeringTasks';
import { heightAt, hitRoad, nearestT, planarRoadSample } from './geometry';
import { boundsOf, clipPolyline, planId, pointInRegion, rectangleRegion, regionSelection } from './PlanningGeometry';
import { addGuideSign, applyRoadEdit, deleteRoadsInRegion, planningTransaction, type RoadEdit } from './RoadEditing';
import { roadRangePoints, roadSectionsFor, sectionAt } from './RoadSections';
import { ROAD_ROLE_LABELS } from './RoadSpecifications';
import { generateNetworkDraft } from './NetworkPlanning';
import { localDesignIssues, type LocalDesignIssue } from './LocalDesignReview';
import { isExpresswayMainline, ROAD_PRESETS } from './presets';
import type { AgentEngineeringScope, CityProject, DesignPatch, MainServiceConnectionForm, MainServiceConnectionGroup, Point, RegionSelection, RoadPath, RoadRole, RoadSection, RoadPresetId } from './types';

export interface PlanningOverlay {
  region?: Point[];
  regionClosed?: boolean;
  range?: { roadId: string; start: number; end: number };
  ports: NonNullable<CityProject['connectionPorts']>;
  patch?: { patch: DesignPatch; selected: string[] };
  temporaryGrid?: boolean;
  referenceRoadId?: string;
  expresswayPreview?: {
    roads: RoadPath[];
    removed: RoadPath[];
    junctions: CityProject['junctions'];
    mainService?: MainServiceConnectionGroup;
  };
  mainServicePickActive?: boolean;
}
export interface PlanningHost {
  startDrawing?(): void;
  startInterchange?(): void;
  removeTask?(id:string):void;
  project(): CityProject;
  roadIds(): string[];
  selectionPoints(): Point[];
  selectionRegion?(): RegionSelection | undefined;
  toWorld(event: MouseEvent): Point;
  scale(): number;
  bounds(): { minX: number; maxX: number; minZ: number; maxZ: number };
  clearSelection(): void;
  selectRoad(id: string): void;
  changed(before: CityProject, alreadyRevised: boolean): void;
  metadataChanged(): void;
  repaint(canvasOnly?: boolean): void;
  toast(text: string, error?: boolean): void;
}
type Mode = 'rectangle' | 'polygon' | 'lasso' | 'section' | 'range' | 'cuts' | 'ports';
const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export class PlanningWorkbench {
  private expresswayFormState?: { roadId: string; tab: string; values: Array<[string,string]> };
  private crossingPick?: 'start'|'end';
  private crossingFormState?: {roadId:string;values:Array<[string,string]>};
  private expresswayTab = 'mainline';
  private mainServicePick = false;
  private mainServiceAnchor?: { roadId: string; t: number; form: MainServiceConnectionForm };
  private mainServiceOutcome?: MainServiceGenerationOutcome;
  private expresswayPreview?: { project: CityProject; revision: number; projectId: string; roadIds: string[]; notices: string[]; mainService?: MainServiceConnectionGroup };
  private panelOpen = false;
  private mode?: Mode;
  private region?: RegionSelection;
  private section?: RoadSection;
  private preferredRoadId?: string;
  private sectionRevision = '';
  private draft: Point[] = [];
  private cursor?: Point;
  private down?: { point: Point; roadId?: string; t?: number };
  private cut?: { roadId: string; t: number };
  private review?: { patch: DesignPatch; taskId: string; selected: Set<string>; valid: boolean };
  private issues: LocalDesignIssue[] = [];
  private issueKey = '';
  private temporaryGrid = false;
  private referenceRoadId?: string;
  private file: HTMLInputElement;
  private toolbar: HTMLElement;

  constructor(root: HTMLElement, private readonly canvas: HTMLCanvasElement, private readonly host: PlanningHost) {
    this.toolbar = document.createElement('div'); this.toolbar.className = 'cb-planning-toolbar';
    this.toolbar.innerHTML = `<button data-planning="panel">道路建设</button><button data-planning="section">区段选择</button><button data-planning="range">拖选范围</button><button data-planning="rectangle">区域框选</button><button data-planning="polygon">多边形</button><button data-planning="lasso">套索</button><button data-planning="ports">连接接口</button><button data-planning="tasks">区域 Agent 任务</button>`;
    root.querySelector('#cb-viewport')!.append(this.toolbar);
    this.file = document.createElement('input'); this.file.type = 'file'; this.file.accept = '.json,application/json'; this.file.hidden = true; root.append(this.file);
    this.file.addEventListener('change', () => { const file = this.file.files?.[0]; if (file) void this.importPatch(file); this.file.value = ''; });
    root.addEventListener('click', event => this.click(event), true);
    root.addEventListener('submit', event => this.submit(event), true);
    root.addEventListener('change', event => {
      const target = event.target as HTMLInputElement;
      const crossingForm=target.closest<HTMLFormElement>('[data-planning-form=crossing-engineering]');if(crossingForm){this.crossingFormState={roadId:this.selectedRoadIds()[0]!,values:[...new FormData(crossingForm)].map(([k,v])=>[k,String(v)])};this.host.repaint(true);}
      const expresswayForm=target.closest<HTMLFormElement>('[data-planning-form="expressway"]');
      if (expresswayForm) { this.expresswayFormState = { roadId: this.selectedRoadIds()[0]!, tab: this.expresswayTab, values: [...new FormData(expresswayForm)].map(([k, v]) => [k, String(v)]) }; if (this.expresswayPreview) { this.expresswayPreview = undefined; this.host.repaint(true); } }
      if (target.dataset.planningChange !== undefined && this.review) {
        if (target.checked) this.review.selected.add(target.dataset.planningChange); else this.review.selected.delete(target.dataset.planningChange);
        this.host.repaint();
      }
      if (target.dataset.portPreserve) {
        const before = structuredClone(this.host.project());
        planningTransaction(this.host.project(), project => { const port = project.connectionPorts!.find(p => p.id === target.dataset.portPreserve)!; port.preserveRoad = target.checked; });
        this.host.changed(before, true);
      }
      if (target.dataset.portRadius) {
        const radius = Number(target.value);
        if (!Number.isFinite(radius) || radius < 2 || radius > 100) { this.host.toast('接口附近调整范围为 2–100 米。', true); return; }
        const before = structuredClone(this.host.project());
        planningTransaction(this.host.project(), project => { project.connectionPorts!.find(p => p.id === target.dataset.portRadius)!.adjustmentRadius = radius; });
        this.host.changed(before, true);
      }
    }, true);
    canvas.addEventListener('pointerdown', event => this.pointerDown(event), true);
    canvas.addEventListener('pointermove', event => this.pointerMove(event), true);
    canvas.addEventListener('pointerup', event => this.pointerUp(event), true);
    canvas.addEventListener('pointercancel', event => { if (this.mode) { this.down = undefined; this.draft = []; event.stopImmediatePropagation(); this.host.repaint(); } }, true);
    canvas.addEventListener('dblclick', event => { if (this.mode === 'polygon') { event.stopImmediatePropagation(); this.finishRegion(); } }, true);
    window.addEventListener('keydown', event => {
      if (root.querySelector('dialog[data-city-engineering][open]')) return;
      if (/INPUT|TEXTAREA|SELECT/.test((event.target as HTMLElement)?.tagName ?? '')) return;
      if(event.key==='Escape'&&this.crossingPick){this.crossingPick=undefined;event.preventDefault();event.stopImmediatePropagation();}
      else if (event.key === 'Escape' && this.mainServicePick) { this.mainServicePick = false; this.host.repaint(); event.preventDefault(); event.stopImmediatePropagation(); }
      else if (event.key === 'Escape' && (this.mode || this.review || this.expresswayPreview || this.mainServiceOutcome)) { event.preventDefault(); event.stopImmediatePropagation(); this.mode = undefined; this.review = undefined; this.expresswayPreview = undefined; this.mainServiceOutcome = undefined; this.draft = []; this.down = undefined; this.host.repaint(); }
      else if (event.key === 'Enter' && this.mode === 'polygon') { event.preventDefault(); event.stopImmediatePropagation(); this.finishRegion(); }
      else if ((event.key === 'Delete' || event.key === 'Backspace') && this.section) { event.preventDefault(); event.stopImmediatePropagation(); this.edit({ kind: 'delete-range', roadId: this.section.roadId, start: this.section.start, end: this.section.end }); }
    }, true);
  }

  reset(): void { this.mode = undefined; this.region = undefined; this.section = undefined; this.draft = []; this.review = undefined; this.down = undefined; this.cut = undefined; this.issues = []; this.issueKey = ''; this.panelOpen = false; this.expresswayPreview = undefined; this.mainServicePick = false; this.mainServiceAnchor = undefined; this.mainServiceOutcome = undefined; this.crossingPick=undefined; this.expresswayFormState=undefined;this.crossingFormState=undefined; }
  deactivateCanvas(): void { this.reset(); }
  get active(): boolean { return this.panelOpen || !!this.mode || !!this.section || !!this.review || this.mainServicePick; }
  startMainServiceConnection(): void {
    this.panelOpen = true;
    this.region = undefined;
    this.section = undefined;
    this.expresswayTab = 'access';
    this.expresswayPreview = undefined;
    this.mainServiceOutcome = undefined;
    this.mainServicePick = true;
    this.host.toast('主辅路连接模式：请在快速路主线上点击连接位置（Esc 退出）。');
    this.host.repaint();
  }
  private runMainServicePreview(roadId: string, t: number, form: MainServiceConnectionForm): void {
    const original = this.host.project();
    this.mainServiceAnchor = { roadId, t, form };
    const outcome = previewMainServiceConnection(original, roadId, t, form);
    this.mainServiceOutcome = outcome;
    if (outcome.ok && outcome.previewProject && outcome.group) {
      this.expresswayPreview = {
        project: outcome.previewProject,
        revision: original.revision,
        projectId: original.id,
        roadIds: outcome.roadIds,
        notices: outcome.notices,
        mainService: outcome.group,
      };
      this.host.toast(outcome.notices[0] ?? '已自动生成主辅路连接预览，请核对后确认冻结。');
    } else {
      this.expresswayPreview = undefined;
      this.host.toast(outcome.error ?? '当前位置无法自动生成主辅路连接。', true);
    }
    this.host.repaint();
  }
  engineeringSelection(): { boundary?: Point[]; targetIds?: string[] } {
    if (this.section) {
      const road = this.host.project().roads.find(r => r.id === this.section!.roadId);
      if (road) { const b = boundsOf(roadRangePoints(road, this.section.start, this.section.end)); return { boundary: rectangleRegion({ x: b.minX - 30, y: 0, z: b.minZ - 30 }, { x: b.maxX + 30, y: 0, z: b.maxZ + 30 }).boundary, targetIds: [road.id] }; }
    }
    return { boundary: this.region?.boundary, targetIds: this.region ? this.selectedRegionIds() : this.selectedRoadIds().length ? this.selectedRoadIds() : undefined };
  }
  overlay(): PlanningOverlay {
    this.reconcileSection();
    const boundary = this.draft.length ? [...this.draft, ...(this.cursor && this.mode === 'polygon' ? [this.cursor] : [])] : this.region?.boundary;
    return { region: boundary, regionClosed: !this.draft.length || this.mode !== 'polygon', range: this.section ? { roadId: this.section.roadId, start: this.section.visibleStart, end: this.section.visibleEnd } : this.crossingFormState&&this.crossingFormState.roadId===this.selectedRoadIds()[0] ? {roadId:this.crossingFormState!.roadId,start:Number(this.crossingFormState!.values.find(([k])=>k==='start')?.[1]??0)/100,end:Number(this.crossingFormState!.values.find(([k])=>k==='end')?.[1]??100)/100}:undefined,
      ports: (this.host.project().connectionPorts ?? []).filter(port => !this.region || port.regionId === this.region.id || pointInRegion(port.position, this.region.boundary)),
      patch: this.review?.valid ? { patch: this.review.patch, selected: [...this.review.selected] } : undefined,
      expresswayPreview: this.expresswayPreview ? { roads: this.expresswayPreview.project.roads.filter(r => this.expresswayPreview!.roadIds.includes(r.id)), removed: this.host.project().roads.filter(r => !this.expresswayPreview!.project.roads.some(next => next.id === r.id)), junctions: this.expresswayPreview.project.junctions.filter(j => j.roadIds.some(id => this.expresswayPreview!.roadIds.includes(id))), mainService: this.expresswayPreview.mainService } : undefined,
      mainServicePickActive: this.mainServicePick,
      temporaryGrid: this.temporaryGrid, referenceRoadId: this.referenceRoadId };
  }
  private setMode(mode: Mode): void {
    this.preferredRoadId = this.section?.roadId ?? this.host.roadIds()[0];
    this.host.clearSelection(); this.mode = mode; this.panelOpen = true; this.review = undefined; this.draft = []; this.down = undefined; this.cut = undefined;
    if (!['ports', 'section', 'range', 'cuts'].includes(mode)) this.section = undefined;
    this.host.toast(mode === 'polygon' ? '单击围成区域，Enter 或双击完成。' : mode === 'lasso' ? '按住左键圈定区域，松开完成。' : mode === 'ports' ? '点击需要接入的现有道路位置，添加工程接口。' : mode === 'section' ? '单击路口之间的区段，仅高亮该段。' : mode === 'cuts' ? '沿同一道路依次点击两个分割位置。' : mode === 'range' ? '沿道路按住拖动选择范围。' : '在空白处拖动框选区域。'); this.host.repaint();
  }
  private pointerDown(event: PointerEvent): void {
    if(this.crossingPick&&event.button===0){event.preventDefault();event.stopImmediatePropagation();const road=this.host.project().roads.find(r=>r.id===this.selectedRoadIds()[0]),form=this.canvas.closest('.cb-app')?.querySelector<HTMLFormElement>('[data-planning-form=crossing-engineering]');if(road&&form){const t=nearestT(road,this.host.toWorld(event)).t;(form.elements.namedItem(this.crossingPick)as HTMLInputElement).value=(t*100).toFixed(3);this.crossingFormState={roadId:road.id,values:[...new FormData(form)].map(([k,v])=>[k,String(v)])};this.host.toast('已记录桥隧工程边界位置。');this.host.repaint(true);}this.crossingPick=undefined;return;}
    if (this.mainServicePick && event.button === 0) {
      event.preventDefault(); event.stopImmediatePropagation();
      const world = this.host.toWorld(event);
      const hit = hitRoad(this.host.project(), world, 16 / Math.max(0.2, this.host.scale()));
      if (!hit) { this.host.toast('请点击快速路主线位置。', true); return; }
      this.mainServicePick = false;
      this.host.selectRoad(hit.road.id);
      this.panelOpen = true;
      this.expresswayTab = 'access';
      this.runMainServicePreview(hit.road.id, hit.t, this.mainServiceAnchor?.form ?? 'ramp');
      return;
    }
    if (!this.mode && event.button === 0) { this.section = undefined; this.review = undefined; this.region = undefined; }
    if (!this.mode || event.button !== 0 || event.altKey && ['rectangle', 'polygon', 'lasso'].includes(this.mode)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const world = this.host.toWorld(event), hit = hitRoad(this.host.project(), world, 9 / this.host.scale(), this.section?.roadId ?? this.preferredRoadId);
    if (this.mode === 'ports') {
      if (!this.region) { this.host.toast('请先圈定工程区域。', true); return; }
      if (!hit) { this.host.toast('请点击现有道路。', true); return; }
      const before = structuredClone(this.host.project());
      try { planningTransaction(this.host.project(), project => { createConnectionPort(project, hit.road.id, hit.t, this.region!.id, true); }); this.host.changed(before, true); }
      catch (error) { this.host.toast(String(error), true); } return;
    }
    if (this.mode === 'polygon') { this.draft.push(world); this.cursor = undefined; this.host.repaint(); return; }
    if (this.mode === 'section' || this.mode === 'cuts') {
      if (!hit) return;
      if (this.mode === 'section') this.section = sectionAt(this.host.project(), hit.road, hit.t);
      else if (!this.cut || this.cut.roadId !== hit.road.id) { this.cut = { roadId: hit.road.id, t: hit.t }; this.host.toast('已选第一个位置，请再选第二个。'); }
      else { this.setRange(hit.road, this.cut.t, hit.t); this.cut = undefined; }
      this.host.repaint(); return;
    }
    try { this.canvas.setPointerCapture(event.pointerId); } catch { /* synthetic */ }
    this.down = { point: world, roadId: hit?.road.id, t: hit?.t };
    this.draft = this.mode === 'lasso' ? [world] : [];
  }
  private pointerMove(event: PointerEvent): void {
    if (!this.mode) return;
    event.stopImmediatePropagation(); this.cursor = this.host.toWorld(event);
    if (this.mode === 'polygon') { this.host.repaint(true); return; }
    if (!this.down) return;
    if (this.mode === 'rectangle') { const a = this.down.point, b = this.cursor; this.draft = [a, { x: b.x, y: 0, z: a.z }, b, { x: a.x, y: 0, z: b.z }]; }
    if (this.mode === 'lasso' && Math.hypot(this.draft.at(-1)!.x - this.cursor.x, this.draft.at(-1)!.z - this.cursor.z) * this.host.scale() > 4 && this.draft.length < 300) this.draft.push(this.cursor);
    if (this.mode === 'range' && this.down.roadId) { const road = this.host.project().roads.find(road => road.id === this.down!.roadId)!; this.setRange(road, this.down.t!, nearestT(road, this.cursor).t); }
    this.host.repaint(true);
  }
  private pointerUp(event: PointerEvent): void {
    if (!this.mode || !this.down) return;
    event.stopImmediatePropagation();
    const world = this.host.toWorld(event);
    if (this.mode === 'rectangle') { try { this.region = rectangleRegion(this.down.point, world); this.draft = []; this.mode = undefined; } catch (error) { this.host.toast(String(error), true); } }
    if (this.mode === 'lasso') this.finishRegion();
    this.down = undefined; this.host.repaint();
  }
  private finishRegion(): void {
    try { this.region = regionSelection(this.mode === 'lasso' ? 'lasso' : 'polygon', this.draft); this.draft = []; this.mode = undefined; this.section = undefined; this.panelOpen = true; this.host.repaint(); }
    catch (error) { this.host.toast(String(error), true); }
  }
  private setRange(road: RoadPath, start: number, end: number): void {
    const a = Math.min(start, end), b = Math.max(start, end); if (b - a < 1e-5) return;
    this.section = { id: planId('range'), roadId: road.id, start: a, end: b, visibleStart: a, visibleEnd: b, presetId: road.presetId };
  }
  private selectedRoadIds(): string[] { return this.section ? [this.section.roadId] : this.host.roadIds(); }
  private reconcileSection(): void {
    const project = this.host.project(), key = `${project.id}:${project.revision}`;
    if (key === this.sectionRevision) return;
    this.sectionRevision = key;
    const selected = this.section; if (!selected) return;
    const road = project.roads.find(r => r.id === selected.roadId);
    if (!road) { this.section = undefined; return; }
    if (!selected.id.startsWith('section:')) return;
    const sections = roadSectionsFor(project, road);
    this.section = sections.find(s => s.startCrossingId === selected.startCrossingId && s.endCrossingId === selected.endCrossingId
      && s.startJunctionId === selected.startJunctionId && s.endJunctionId === selected.endJunctionId
      && (s.startCrossingId || Math.abs(s.start-selected.start)<1e-7) && (s.endCrossingId || Math.abs(s.end-selected.end)<1e-7));
  }
  private selectedRegionIds(): string[] {
    if (!this.region) return this.selectedRoadIds();
    return this.host.project().roads.filter(road => clipPolyline(sampleControlsSafe(road), this.region!.boundary).length > 0).map(road => road.id)
      .concat(this.host.project().cityObjects.filter(object => object.geometry.points.some(p => pointInRegion(p, this.region!.boundary))).map(object => object.id));
  }
  private edit(edit: RoadEdit): void {
    // applyRoadEdit is atomic and replaces cloned collections only after validation.
    const before = { ...this.host.project() };
    try { const receipt = applyRoadEdit(this.host.project(), edit); this.section = undefined; this.issues = []; this.host.changed(before, true); this.host.toast(receipt.notices.length ? `操作完成；${receipt.notices.length} 项手动设施需要重新关联。` : '操作完成，可一次撤销。'); }
    catch (error) { this.host.toast(error instanceof Error ? error.message : String(error), true); }
  }
  private click(event: MouseEvent): void {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-planning]'); if (!button) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const action = button.dataset.planning!;
    if (['rectangle', 'polygon', 'lasso', 'section', 'range', 'cuts', 'ports'].includes(action)) { this.setMode(action as Mode); return; }
    if (action === 'panel') { if (this.panelOpen) this.reset(); else { this.panelOpen = true; this.region ??= this.host.selectionRegion?.(); } this.mode = undefined; this.host.repaint(); return; }
    if (action === 'exit') { this.reset(); this.host.repaint(); return; }
    if (action === 'grid') { this.temporaryGrid = !this.temporaryGrid; this.host.repaint(); return; }
    if (action === 'reference') { this.referenceRoadId = this.referenceRoadId ? undefined : this.selectedRoadIds()[0]; this.host.repaint(); return; }
    if (action === 'whole-road' && this.section) { const id = this.section.roadId; this.section = undefined; this.mode = undefined; this.panelOpen = false; this.host.selectRoad(id); return; }
    if (action === 'delete-section' && this.section) { this.edit({ kind: 'delete-range', roadId: this.section.roadId, start: this.section.start, end: this.section.end }); return; }
    if (action === 'save-cuts' && this.section) { this.edit({ kind: 'section-cuts', roadId: this.section.roadId, start: this.section.start, end: this.section.end }); return; }
    if (action === 'delete-region' && this.region) {
      const before = structuredClone(this.host.project());
      try { deleteRoadsInRegion(this.host.project(), this.region); this.host.changed(before, true); this.host.toast('只删除区域内的道路范围，可一次撤销。'); }
      catch (error) { this.host.toast(String(error), true); } return;
    }
    if (action === 'split' && this.section) { this.edit({ kind: 'split', roadId: this.section.roadId, start: this.section.start > 1e-5 ? this.section.start : (this.section.start + this.section.end) / 2 }); return; }
    if (action === 'truncate' && this.section) { this.edit({ kind: 'truncate', roadId: this.section.roadId, start: this.section.start }); return; }
    if (action === 'regenerate') { this.edit({ kind: 'regenerate', roadIds: this.selectedRoadIds() }); return; }
    if (action === 'smooth' || action === 'tangent') { const id = this.selectedRoadIds()[0]; if (id) this.edit({ kind: action, roadId: id, start: this.section?.start, end: this.section?.end }); return; }
    if (action === 'disconnect' && this.section) { const id = button.dataset.junction; if (id) this.edit({ kind: 'disconnect', roadId: this.section.roadId, junctionId: id, side: id === this.section.startJunctionId ? 'after' : 'before' }); return; }
    if (action === 'tasks') { this.panelOpen = true; this.region ??= this.host.selectionRegion?.(); this.review = undefined; this.host.repaint(); return; }
    if (action === 'refresh-task') {
      const task = this.host.project().agentTasks.find(t => t.id === button.dataset.id);
      if (task?.scope) {
        task.planRevision = this.host.project().revision; task.scope.baseDigest = projectDesignDigest(this.host.project()); task.scope.ports = structuredClone(this.host.project().connectionPorts!.filter(port => task.scope!.ports.some(old => old.id === port.id)));
        task.appliedChangeIds = []; task.reviewDigest = undefined; task.reviewRevision = undefined; task.status = 'draft';
        this.host.project().agentResults = this.host.project().agentResults.filter(result => result.taskId !== task.id);
        this.host.metadataChanged(); this.host.repaint(); this.host.toast('已更新任务上下文，旧补丁不再适用，请重新导出。');
      } return;
    }
    if (action === 'export-task') { void this.exportTask(button.dataset.id!); return; }
    if (action === 'import-patch') { this.file.click(); return; }
    if (action === 'review') { this.reviewTask(button.dataset.id!); return; }
    if (action === 'accept-selected' || action === 'accept-all') { this.acceptReview(action === 'accept-all'); return; }
    if (action === 'reject' && this.review) { const task = this.host.project().agentTasks.find(t => t.id === this.review!.taskId); if (task) task.status = 'rejected'; this.review = undefined; this.host.metadataChanged(); this.host.repaint(); return; }
    if (action === 'diagnose') { const region = this.region ?? rectangleRegion({ x: this.host.bounds().minX, y: 0, z: this.host.bounds().minZ }, { x: this.host.bounds().maxX, y: 0, z: this.host.bounds().maxZ }); this.issues = localDesignIssues(this.host.project(), region, this.selectedRoadIds()); this.panelOpen = true; this.host.repaint(); return; }
    if (action === 'keep-issue') { this.host.project().dismissedIssues ??= []; this.host.project().dismissedIssues!.push(button.dataset.id!); this.issues = this.issues.filter(issue => issue.id !== button.dataset.id); this.host.metadataChanged(); this.host.repaint(); return; }
    if (action === 'accept-issue') {
      const issue = this.issues.find(i => i.id === button.dataset.id); if (!issue) return;
      if (issue.suggestion) this.edit(issue.suggestion);
      else {
        const before = structuredClone(this.host.project());
        planningTransaction(this.host.project(), project => {
          for (const road of project.roads.filter(r => issue.roadIds.includes(r.id) && !r.locked)) {
            road.constraints ??= []; road.constraints.push({ id: planId('constraint'), kind: 'avoid', note: `${issue.title}：${issue.detail}` });
          }
          project.dismissedIssues!.push(issue.id);
        });
        this.issues = this.issues.filter(i => i.id !== issue.id); this.host.changed(before, true);
        this.host.toast('已采纳为道路设计约束，任务包会携带；具体几何可手动调整或交给 Agent。');
      } return;
    }
    if (action === 'agent-issue') {
      const issue = this.issues.find(i => i.id === button.dataset.id); if (!issue) return;
      const roads = this.host.project().roads.filter(road => issue.roadIds.includes(road.id)), points = roads.flatMap(road => road.controls);
      const b = boundsOf(points); this.region = rectangleRegion({ x: b.minX - 30, y: 0, z: b.minZ - 30 }, { x: b.maxX + 30, y: 0, z: b.maxZ + 30 });
      const task = createEngineeringTask(this.host.project(), this.region, 'connection', 'modify-local', `${issue.title}：${issue.detail}`, issue.roadIds);
      this.host.metadataChanged(); this.host.toast(`已创建 ${task.title}，可导出真实任务包。`); this.host.repaint(); return;
    }
    if(['engineering-delete','engineering-split','engineering-restore-parts','engineering-restore-auto'].includes(action)){
      const before=structuredClone(this.host.project());try{
        if(action==='engineering-delete')deleteEngineeringRange(this.host.project(),button.dataset.id!);
        else if(action==='engineering-split')splitEngineeringRange(this.host.project(),button.dataset.id!);
        else if(action==='engineering-restore-parts')restoreMergedEngineeringParts(this.host.project(),button.dataset.id!);
        else restoreAutomaticEngineering(this.host.project(),this.selectedRoadIds()[0]!);
        this.host.changed(before,true);this.host.toast('桥隧区段已更新，可撤销。');
      }catch(error){this.host.toast(String(error),true);}return;
    }
    if(action==='merge-engineering'){
      const roadId=this.selectedRoadIds()[0];if(!roadId||!button.dataset.id)return;const before=structuredClone(this.host.project());
      try{mergeEngineeringRanges(this.host.project(),roadId,button.dataset.id,button.dataset.form as 'bridge'|'tunnel'|undefined);this.host.changed(before,true);this.host.toast('Builder 已合并为连续桥隧区段；可撤销，没有创建合并评估任务。');}catch(error){this.host.toast(String(error),true);}return;
    }
    if(action==='delete-task'){if(button.dataset.id)this.host.removeTask?.(button.dataset.id);return;}
    if(action==='interchange-planning'){this.host.startInterchange?.();return;}
    if(action==='draw-expressway'){this.reset();this.host.startDrawing?.();return;}
    if(action==='roadside-settings'||action==='road-grade-settings'){const id=this.selectedRoadIds()[0];if(id){this.reset();this.host.selectRoad(id);}return;}
    if(action==='crossing-pick-start'||action==='crossing-pick-end'){this.crossingPick=action.endsWith('start')?'start':'end';this.host.toast('在当前道路上点击桥梁/隧道的'+(this.crossingPick==='start'?'起点':'终点')+'。');return;}
    if (action === 'expressway-map-draft') { const map=builderMapDraft(this.host.project()),url=URL.createObjectURL(new Blob([JSON.stringify(map,null,2)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='citybuilder-road-map-draft.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);this.host.toast('已导出道路 CityMap 草案供 Studio/Agent 审查；正式地图未改变。');return; }
    if (action?.startsWith('expressway-tab-')) { this.expresswayTab = action.slice('expressway-tab-'.length); this.panelOpen = true; this.mainServicePick = false; this.host.repaint(); return; }
    if (action === 'main-service-connect' || action === 'ms-repick') { this.startMainServiceConnection(); return; }
    if (action === 'ms-form-ramp' || action === 'ms-form-shared') {
      const form: MainServiceConnectionForm = action === 'ms-form-shared' ? 'shared' : 'ramp';
      if (this.mainServiceAnchor) {
        this.runMainServicePreview(this.mainServiceAnchor.roadId, this.mainServiceAnchor.t, form);
      } else {
        this.mainServiceAnchor = { roadId: this.selectedRoadIds()[0] ?? '', t: 0.5, form };
        this.startMainServiceConnection();
      }
      return;
    }
    if (action === 'ms-delegate-agent' && this.mainServiceAnchor) {
      const { roadId, t, form } = this.mainServiceAnchor;
      const before = cloneProjectForMainServiceOperation(this.host.project(), new Set(roadId ? [roadId] : []));
      delegateMainServiceIntentToAgent(this.host.project(), roadId, t, form, this.mainServiceOutcome?.error ?? '空间或纵坡受限，转交 Agent 规划设计');
      this.expresswayPreview = undefined; this.mainServiceOutcome = undefined; this.mainServicePick = false;
      this.host.changed(before, true); this.host.toast('已保留连接位置意图并委托 Agent 设计，可撤销。');
      return;
    }
    if (action === 'msc-unfreeze' || action === 'msc-freeze' || action === 'msc-delete' || action === 'msc-regenerate') {
      const grpId = button.dataset.id; if (!grpId) return;
      const project = this.host.project();
      const grp = project.mainServiceConnections?.find(g => g.id === grpId); if (!grp) return;
      const before = cloneProjectForMainServiceOperation(project, new Set([...grp.involvedRoadIds, ...grp.generatedRoadIds]));
      try {
        if (action === 'msc-unfreeze') {
          unfreezeMainServiceConnection(project, grpId);
          this.host.changed(before, true); this.host.toast('已解冻该主辅路连接工程，现在可自由编辑或重新生成。');
        } else if (action === 'msc-freeze') {
          freezeMainServiceConnection(project, grpId);
          this.host.changed(before, true); this.host.toast('已重新冻结该主辅路连接工程，普通刷新不再覆盖。');
        } else if (action === 'msc-delete') {
          deleteMainServiceConnection(project, grpId);
          this.host.changed(before, true); this.host.toast('已删除主辅路连接工程并保留主线与辅路。');
        } else {
          const anchorRoadId = grp.anchorMainRoadId;
          const anchorT = grp.anchorT;
          const form = grp.form;
          deleteMainServiceConnection(project, grpId);
          this.host.changed(before, true);
          this.runMainServicePreview(anchorRoadId, anchorT, form);
        }
      } catch (err) {
        Object.assign(project, before);
        this.host.toast(err instanceof Error ? err.message : String(err), true);
      }
      return;
    }
    if (action === 'expressway-cancel') { this.expresswayPreview = undefined; this.mainServiceOutcome = undefined; this.mainServicePick = false; this.host.repaint(); return; }
    if (action === 'expressway-confirm' && !this.expresswayPreview) { this.host.toast('参数已改变，请重新生成预览后确认。',true);return; }
    if (action === 'expressway-confirm' && this.expresswayPreview) {
      const preview = this.expresswayPreview, project = this.host.project();
      if (project.id !== preview.projectId || project.revision !== preview.revision) { this.host.toast('预览期间设计已经改变，请重新生成预览。', true); return; }
      if (this.mainServiceOutcome?.ok && this.mainServiceOutcome.group) {
        const groupForm = this.mainServiceOutcome.group.form;
        const before = cloneProjectForMainServiceOperation(project, new Set(this.mainServiceOutcome.group.involvedRoadIds));
        try {
          commitAndFreezeMainServicePreview(project, this.mainServiceOutcome);
          reconcileMainServiceConnectionStates(project, new Set(this.mainServiceOutcome.group.involvedRoadIds));
          this.expresswayPreview = undefined; this.mainServiceOutcome = undefined; this.mainServicePick = false;
          this.host.changed(before, true);
          this.host.toast(groupForm === 'shared'
            ? '双侧同高主辅路连接已确认并立即冻结，不受普通刷新覆盖。'
            : '四条主辅路匝道已确认并立即冻结，不受普通刷新覆盖。');
        } catch (err) {
          Object.assign(project, before);
          this.host.toast(err instanceof Error ? err.message : String(err), true);
        }
        return;
      }
      const before = structuredClone(project); Object.assign(project, preview.project); this.expresswayPreview = undefined; this.host.changed(before, true); this.host.toast('快速路工程草案已确认，可独立编辑各道路，也可一次撤销。'); return;
    }
    if (action === 'expressway-agent') { this.mainServicePick = false; this.panelOpen = true; this.expresswayTab = 'agent'; this.host.repaint(); return; }
    if (action === 'expressway-detach') { const before = structuredClone(this.host.project()); buildExpressway(this.host.project(), { kind: 'detach', associationId: button.dataset.id! }); this.host.changed(before, true); return; }
    if (action === 'remove-port') { const before = structuredClone(this.host.project()); planningTransaction(this.host.project(), project => { project.connectionPorts = project.connectionPorts!.filter(port => port.id !== button.dataset.id); }); this.host.changed(before, true); return; }
  }

  private submit(event: Event): void {
    const form = event.target as HTMLFormElement;
    if (!form.dataset.planningForm) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const data = new FormData(form), text = (key: string) => String(data.get(key) ?? ''), number = (key: string, fallback = 0) => { const value = Number(data.get(key)); return Number.isFinite(value) ? value : fallback; };
    const roadIds = this.selectedRoadIds(), roadId = roadIds[0];
    try {
      switch (form.dataset.planningForm) {
        case 'crossing-engineering': {
          if(!roadId)throw new Error('请先选中道路。');
          const original=this.host.project(),revision=original.revision,before=structuredClone(original),candidate=structuredClone(original);
          this.crossingFormState={roadId,values:[...data].map(([k,v])=>[k,String(v)])};
          void createCrossingEngineering(candidate,{roadId,obstacleId:text('obstacleId'),form:text('crossingForm') as 'bridge'|'tunnel',start:number('start')/100,end:number('end')/100,clearance:number('clearance',6),note:text('note')}).then(()=>{
            if(this.host.project()!==original||original.revision!==revision)throw new Error('设计已改变，请重新创建桥隧任务。');
            Object.assign(original,candidate);this.host.changed(before,true);this.host.toast('桥隧范围和两端接口已保存，已创建统一 Agent 工程任务；具体桥隧结构交给 Agent 完善。');
          }).catch(error=>this.host.toast(String(error),true));break;
        }
        case 'expressway': {
          if (!roadId) throw new Error('请先选择主线道路。');
          this.expresswayFormState={roadId,tab:this.expresswayTab,values:[...data].map(([k,v])=>[k,String(v)])};
          const common = { roadId }, start = number('start', 20) / 100, end = number('end', 70) / 100;
          let command: ExpresswayCommand;
          if (this.expresswayTab === 'mainline') command = { ...common, kind: 'mainline', structure: text('structure') as 'ground', height: number('height', 8), divided: text('divided') === 'yes', gap: number('gap', 22) };
          else if (this.expresswayTab === 'service') command = { ...common, kind: 'service', side: text('side') as 'both', offset: number('offset', 32), width: number('width', 7), height: number('height'), presetId: text('preset') as RoadPresetId, start, end, gaps: text('gaps').split(',').filter(Boolean).map(v => v.split('-').map(Number).map(n => n / 100) as [number, number]), connections: text('connections').split(',').filter(Boolean).map(Number).map(n => n / 100) };
          else if (this.expresswayTab === 'transition') command = { ...common, kind: 'transition', start, end, structure: text('structure') as 'ground', height: number('height'), targetRoadId: text('connectTarget') === 'yes' ? text('targetRoadId') : undefined, targetT: number('targetT', 65) / 100 };
          else break;
          this.mainServicePick = false; this.mainServiceOutcome = undefined; const original = this.host.project(), candidate = structuredClone(original), receipt = buildExpressway(candidate, command);
          this.expresswayPreview = { project: candidate, revision: original.revision, projectId: original.id, roadIds: receipt.roadIds, notices: receipt.notices }; this.host.repaint(); this.host.toast('已生成预览；核对走向、宽度、高程和连接后确认。'); break;
        }
        case 'parallel': if (roadId) this.edit({ kind: 'parallel', roadId, mode: text('mode') as 'parallel', side: text('side') as 'both', offset: number('offset'), length: number('length') || undefined, ...(text('mode') === 'service' ? { presetId: 'service' as RoadPresetId } : {}) }); break;
        case 'preset': if (roadIds.length) this.edit({ kind: 'replace-preset', roadIds, presetId: text('preset') as RoadPresetId, start: this.section?.start ?? number('start') / 100, end: this.section?.end ?? number('end', 100) / 100,
          spec: { ...(text('bike') ? { bikeWidth: number('bike') } : {}), ...(text('lanes') ? { lanes: number('lanes') } : {}), ...(text('median') ? { medianWidth: number('median') } : {}) } }); break;
        case 'metadata': if (roadIds.length) this.edit({ kind: 'metadata', roadIds, role: text('role') as RoadRole || undefined, environmentStyle: text('style') }); break;
        case 'range': if (roadId) { this.setRange(this.host.project().roads.find(road => road.id === roadId)!, number('start') / 100, number('end', 100) / 100); this.panelOpen = true; this.host.repaint(); } break;
        case 'elevation': if (roadId) this.edit({ kind: 'elevation', roadId, start: this.section?.start, end: this.section?.end, startY: number('startY'), endY: number('endY') }); break;
        case 'network': {
          if (!this.region) throw new Error('请先框选或圈定区域。');
          const before = structuredClone(this.host.project());
          generateNetworkDraft(this.host.project(), this.region, { layout: text('layout') as 'mixed', spacing: number('spacing', 140), angleDegrees: number('angle'), portIds: this.host.project().connectionPorts?.filter(port => port.regionId === this.region!.id).map(port => port.id) });
          this.host.changed(before, true); this.host.toast('已生成独立可编辑的路网草案。'); break;
        }
        case 'task': {
          if (!this.region) {
            const points = this.host.selectionPoints(); if (!points.length) throw new Error('请先圈定区域或选择道路、路口或城市对象。');
            const b = boundsOf(points); this.region = rectangleRegion({ x: b.minX - 40, y: 0, z: b.minZ - 40 }, { x: b.maxX + 40, y: 0, z: b.maxZ + 40 });
          }
          const task = createEngineeringTask(this.host.project(), this.region, text('purpose') as AgentEngineeringScope['purpose'], text('permission') as AgentEngineeringScope['permission'], text('note'), this.selectedRegionIds());
          this.host.metadataChanged(); this.host.toast(`已创建 ${task.title}，请选择导出任务包。`); this.host.repaint(); break;
        }
        case 'sign': if (roadId) { const before = structuredClone(this.host.project()); planningTransaction(this.host.project(), project => { addGuideSign(project, roadId, text('target'), number('at', 50) / 100); }); this.host.changed(before, true); } break;
      }
    } catch (error) { this.host.toast(error instanceof Error ? error.message : String(error), true); }
  }

  async exportTask(taskId: string): Promise<void> {
    const task = this.host.project().agentTasks.find(t => t.id === taskId); if (!task) return;
    if (task.planRevision !== this.host.project().revision) { this.host.toast('设计已变化，请更新任务后重新导出。', true); return; }
    try {
      const files = await buildTaskFiles(this.host.project(), task), binding = bindingFromTaskFiles(files), project = this.host.project();
      project.engineeringWorkspace ??= emptyWorkspace();
      project.engineeringWorkspace.bindings = [...project.engineeringWorkspace.bindings.filter(b => b.task.taskId !== task.id), binding];
      const zip = makeZip(files);
      const blob = new Blob([zip.slice().buffer as ArrayBuffer], { type: 'application/zip' }), url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = `${task.id.replace(/[:/]/g, '_')}.engineering.zip`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      task.status = 'exported'; this.host.metadataChanged(); this.host.toast('已导出包含边界、接口、权限、上下文和指令的任务包。'); this.host.repaint();
    } catch (error) { this.host.toast(String(error), true); }
  }
  async importPatch(file: File, expectedTaskId?: string): Promise<void> {
    try {
      const parsed = JSON.parse(await file.text()), patch = (parsed.designPatch ?? parsed) as DesignPatch;
      if (!patch || !Array.isArray(patch.changes) || patch.changes.some(change => !change || !change.id || !change.entity || !change.objectId) || !Array.isArray(patch.issues)) throw new Error('不是有效的 DesignPatch 文件。');
      if (expectedTaskId && patch.taskId !== expectedTaskId) throw new Error('结果不属于所选任务。');
      const task = this.host.project().agentTasks.find(t => t.id === patch.taskId); if (!task?.scope) throw new Error('找不到对应的区域工程任务。');
      const report = validateEngineeringPatch(this.host.project(), task, patch);
      const result = { id: patch.id || planId('patch'), taskId: task.id, planRevision: patch.baseRevision, createdAt: new Date().toISOString(), summary: patch.summary ?? '', changes: [], resources: [], issues: patch.issues ?? [], designPatch: patch };
      this.host.project().agentResults = [...this.host.project().agentResults.filter(item => item.id !== result.id), result]; task.status = 'review';
      this.review = { patch, taskId: task.id, selected: new Set((patch.changes ?? []).map(change => change.id)), valid: report.passed }; this.panelOpen = true;
      this.host.metadataChanged(); this.host.repaint(); this.host.toast(report.passed ? '已导入补丁，请审查差异后接受。' : '补丁存在权限或数据错误，尚未应用。', !report.passed);
    } catch (error) { this.host.toast(error instanceof Error ? error.message : String(error), true); }
  }
  reviewTask(taskId: string): void {
    const result = this.host.project().agentResults.find(item => item.taskId === taskId && item.designPatch), task = this.host.project().agentTasks.find(item => item.id === taskId);
    if (!result?.designPatch || !task) { this.host.toast('该任务尚未导入工程补丁。', true); return; }
    const patch = result.designPatch, selected = new Set(patch.changes.filter(change => !task.appliedChangeIds?.includes(change.id)).map(change => change.id));
    this.review = { patch, taskId, selected, valid: validateEngineeringPatch(this.host.project(), task, patch, selected).passed }; this.panelOpen = true; this.mode = undefined; this.host.clearSelection(); this.host.repaint();
  }
  private acceptReview(all: boolean): void {
    if (!this.review) return;
    const before = structuredClone(this.host.project()), review = this.review;
    const selected = all ? new Set(review.patch.changes.map(change => change.id)) : review.selected;
    try { applyEngineeringPatch(this.host.project(), review.taskId, review.patch, selected); this.host.changed(before, true);
      const task = this.host.project().agentTasks.find(item => item.id === review.taskId)!;
      if (task.status === 'accepted') this.review = undefined; else this.reviewTask(task.id);
      this.host.toast('已事务应用所选补丁，一次撤销恢复全部关联数据。'); this.host.repaint();
    } catch (error) { this.host.toast(error instanceof Error ? error.message : String(error), true); }
  }

  renderInspector(element: HTMLElement): boolean {
    this.reconcileSection();
    if (!this.active) return false;
    const project = this.host.project(), road = project.roads.find(item => item.id === this.selectedRoadIds()[0]);
    const key = `${project.revision}:${this.region?.id ?? ''}:${this.selectedRoadIds().join(',')}`;
    if (this.issueKey !== key && !this.review && (road || this.region)) {
      this.issueKey = key;
      const b = this.host.bounds(), region = this.region ?? rectangleRegion({ x: b.minX, y: 0, z: b.minZ }, { x: b.maxX, y: 0, z: b.maxZ });
      this.issues = localDesignIssues(project, region, this.selectedRoadIds());
    }
    const buttons = `<div class="cb-actions-row"><button data-planning="exit">返回普通编辑</button><button data-planning="grid">${this.temporaryGrid ? '关闭' : '显示'}临时网格</button><button data-planning="reference">${this.referenceRoadId ? '关闭' : '显示'}平行/延长参考</button><button data-planning="diagnose">检查当前局部</button></div>`;
    if (this.review) { element.innerHTML = `<h1>Agent 工程差异审查</h1>${buttons}${this.reviewPanel()}`; return true; }
    const options = Object.values(ROAD_PRESETS).map(preset => `<option value="${preset.id}" ${preset.id === road?.presetId ? 'selected' : ''}>${esc(preset.label)}</option>`).join('');
    const range = this.section ? `<section class="cb-card"><h3>仅选中道路区段</h3><p>${esc(road?.name)} · ${(this.section.start * 100).toFixed(1)}%–${(this.section.end * 100).toFixed(1)}%</p><p class="cb-hint">删除只作用于此范围；中间断开后不会自动重连。</p><div class="cb-actions-row"><button data-planning="delete-section" class="danger">仅删除选中区段</button><button data-planning="save-cuts">保存区段边界</button><button data-planning="split">在起点拆分</button><button data-planning="truncate">从此截断</button><button data-planning="whole-road">选择整条道路</button>${[this.section.startJunctionId, this.section.endJunctionId].filter(Boolean).map(id => `<button data-planning="disconnect" data-junction="${esc(id)}">仅断开此端路口连接</button>`).join('')}</div></section>` : '';
    const roadPanel = road ? `${this.expresswayPanel(road)}${this.crossingEngineeringPanel(road)}<section class="cb-card"><h3>路侧设计意图</h3><p>路灯：${roadsideIntent(road).lighting.enabled?roadsideIntent(road).lighting.side==='both'?'双侧':'单侧':'关闭'} · 行道树：${roadsideIntent(road).trees.enabled?'选配':'不配'} · 绿化带：${roadsideIntent(road).greenBelt.enabled?'选配':'不配'}</p><button data-planning="roadside-settings">配置路灯 / 行道树 / 绿化带</button><p class="cb-hint">只记录配置交给 Agent；二维不生成设施实体。</p></section>${range}<section class="cb-card"><h3>组合道路 · ${esc(road.name)}</h3><form data-planning-form="parallel"><div class="cb-form"><label>组合</label><select name="mode"><option value="parallel">平行道路</option><option value="divided">双幅分离（改原路并生成对向幅）</option><option value="service">主路与辅路</option><option value="cycle">平行非机动车道</option></select><label>方向</label><select name="side"><option value="right">右侧一条</option><option value="left">左侧一条</option><option value="both">左右各一条</option></select><label>间距 m</label><input name="offset" type="number" min="2" max="500" value="30"><label>长度 m</label><input name="length" type="number" min="5" value="${planarRoadSample(road).length.toFixed(0)}"></div><button type="submit">生成关联道路草案</button></form><p class="cb-hint">普通平行道路可跟随；辅路生成后完全独立，保留走廊身份。</p></section>
      <section class="cb-card"><h3>${this.section ? '当前区段' : '整路 / 指定范围'}替换预设</h3><form data-planning-form="preset"><div class="cb-form"><label>道路预设</label><select name="preset">${options}</select>${this.section ? '' : '<label>起点 %</label><input name="start" type="number" min="0" max="100" value="0"><label>终点 %</label><input name="end" type="number" min="0" max="100" value="100">'}<label>车道数覆盖</label><input name="lanes" type="number" min="1" max="12" placeholder="采用预设"><label>隔离宽 m</label><input name="median" type="number" min="0" max="12" step="0.5" placeholder="采用预设">${isExpresswayMainline(road) ? '<p class="cb-hint">快速路主线不设置人行道及非机动车道。</p>' : '<label>非机动车道 m</label><input name="bike" type="number" min="0" max="5" step="0.5" placeholder="采用预设">'}</div><button type="submit">应用断面并更新局部路口</button></form><p class="cb-hint">保持中心线、道路名称、限速与有效连接。</p></section>
      <section class="cb-card"><h3>范围与局部优化</h3><form data-planning-form="range"><div class="cb-form"><label>起点 %</label><input name="start" type="number" min="0" max="100" value="${((this.section?.start ?? 0) * 100).toFixed(1)}"><label>终点 %</label><input name="end" type="number" min="0" max="100" value="${((this.section?.end ?? 1) * 100).toFixed(1)}"></div><button type="submit">只选择此范围</button></form><div class="cb-actions-row"><button data-planning="cuts">点击两个分割位置</button><button data-planning="smooth">平滑当前曲线</button><button data-planning="tangent">优化端点切线</button><button data-planning="regenerate">局部重新生成</button></div><form data-planning-form="elevation"><div class="cb-form"><label>${road.elevationModel?'起始相对高度':'起始高程'} m</label><input name="startY" type="number" step="0.5" value="${road.elevationModel?relativeRoadHeight(road,0):road.controls[0]!.y}"><label>${road.elevationModel?'终点相对高度':'终点高程'} m</label><input name="endY" type="number" step="0.5" value="${road.elevationModel?relativeRoadHeight(road,1):road.controls.at(-1)!.y}"></div><button type="submit">平滑纵坡并衔接相邻道路</button></form>${this.profileSvg(road)}</section>
      <section class="cb-card"><h3>道路角色与环境意图</h3><form data-planning-form="metadata"><div class="cb-form"><label>角色</label><select name="role"><option value="">未指定</option>${Object.entries(ROAD_ROLE_LABELS).map(([id, label]) => `<option value="${id}" ${id === road.role ? 'selected' : ''}>${label}</option>`).join('')}</select><label>环境风格</label><input name="style" value="${esc(road.environmentStyle)}" placeholder="例如：滨水、绿化、低层商业"></div><button type="submit">保存沿线设计意图</button></form><form data-planning-form="sign"><div class="cb-form"><label>指路目的道路</label><select name="target">${project.roads.filter(item => item.id !== road.id).map(item => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('')}</select><label>放置位置 %</label><input name="at" type="number" min="0" max="100" value="50"></div><button type="submit">添加关联指路标志</button></form></section>` : '<p class="cb-hint">请选择道路，或使用区段/区域选择工具。</p>';
    element.innerHTML = `<h1>${this.region ? '区域规划与工程' : '道路建设工作台'}</h1><section class="cb-card"><button class="primary" data-planning="draw-expressway">直接画快速路</button><p class="cb-hint">和普通道路一样点击绘制，Enter 完成；结构与高程在画路栏设置。</p>${road ? '<button data-planning="road-grade-settings">修改所选道路等级</button>' : ''}</section>${buttons}${this.region ? this.regionPanel() : roadPanel}${this.taskPanel()}${this.issuesPanel()}${project.orphanFacilities?.length ? `<section class="cb-card"><h3>待处理的手动设施</h3>${project.orphanFacilities.map(item => `<p class="cb-hint hot">${esc(item.kind)} ${esc(item.id)}：${esc(item.reason)}</p>`).join('')}<p class="cb-hint">设施保留在项目中，请在普通编辑中重新关联或手动删除。</p></section>` : ''}`;
    const engineeringForm=element.querySelector<HTMLFormElement>('[data-planning-form=expressway]');if(engineeringForm){if(this.expresswayFormState&&this.expresswayFormState.roadId===road?.id&&this.expresswayFormState.tab===this.expresswayTab)for(const [key,value]of this.expresswayFormState.values){const input=engineeringForm.elements.namedItem(key)as HTMLInputElement|HTMLSelectElement|null;if(input)input.value=value;}this.syncExpresswayForm(engineeringForm);}
    const crossingForm=element.querySelector<HTMLFormElement>('[data-planning-form=crossing-engineering]');if(crossingForm&&this.crossingFormState?.roadId===road?.id)for(const [key,value]of this.crossingFormState!.values){const input=crossingForm.elements.namedItem(key)as HTMLInputElement|HTMLSelectElement|null;if(input)input.value=value;}
    return true;
  }
  private syncExpresswayForm(_form: HTMLFormElement): void {
  }
  private crossingEngineeringPanel(road:RoadPath):string {
    const p=this.host.project(),obstacles=p.cityObjects.filter(o=>['river','lake','railway'].includes(o.type));
    return `<section class="cb-card"><h3>跨河 / 跨铁路 · 桥隧工程</h3>${engineeringMergeSuggestions(p,road.id).map(s=>`<p class="cb-hint hot">${s.workIds.length} 段桥隧${s.gap ? '邻近（最大间隔 '+s.gap.toFixed(0)+'m）' : '重叠'}，可由 Builder 直接确定连续范围。${(s.form==='mixed'?['bridge','tunnel']:[s.form]).map(form=>`<button data-planning="merge-engineering" data-id="${esc(s.workIds[0]!)}" data-form="${form}">${form==='bridge'?'合并为连续桥梁':'合并为连续隧道'}</button>`).join('')}</p>`).join('')}${obstacles.length?`<form data-planning-form="crossing-engineering"><div class="cb-form"><label>跨越对象</label><select name="obstacleId">${obstacles.map(o=>`<option value="${esc(o.id)}">${esc(o.name)} · ${o.type==='railway'?'铁路':'水域'}</option>`).join('')}</select><label>跨越形式</label><select name="crossingForm"><option value="bridge">桥梁上跨</option><option value="tunnel">隧道下穿</option></select><label>工程起点 %</label><input name="start" type="number" min="0" max="100" step=".1" value="${((this.section?.start??.3)*100).toFixed(1)}"><label>工程终点 %</label><input name="end" type="number" min="0" max="100" step=".1" value="${((this.section?.end??.7)*100).toFixed(1)}"><label>净空 / 覆土提示 m</label><input name="clearance" type="number" min=".1" step=".5" value="6"><label>设计意图</label><textarea name="note" rows="2" placeholder="桥型、通航、铁路净空、隧道出入口、引道等由 Agent 自行完善。"></textarea></div><div class="cb-actions-row"><button type="button" data-planning="crossing-pick-start">地图指定起点</button><button type="button" data-planning="crossing-pick-end">地图指定终点</button><button type="submit">保存范围并创建 Agent 任务</button></div></form>`:'<p>先绘制河流或铁路，再选择道路指定桥隧范围。</p>'}<p class="cb-hint">也可先使用区段选择或两个分割位置确定范围。这里只记录工程意图、起终点和接口，不自动代替 Agent 设计桥梁或隧道。任务可导出，成果通过统一差异审查接受。</p>${p.engineering.filter(w=>w.roadId===road.id&&w.obstacleId).map(w=>`<p>${w.kind==='tunnel'?'隧道':'桥梁'} ${(w.startT*100).toFixed(1)}%–${(w.endT*100).toFixed(1)}% · ${w.mergedFromIds?'Builder 已确定连续范围':w.taskId?'已委托 Agent':'待指定完整范围'}<button class="danger" data-planning="engineering-delete" data-id="${esc(w.id)}">删除此桥隧</button><button data-planning="engineering-split" data-id="${esc(w.id)}">中点拆分</button>${w.mergedParts?.length?`<button data-planning="engineering-restore-parts" data-id="${esc(w.id)}">恢复合并前区段</button>`:''}</p>`).join('')}</section>`;
  }
  private renderMainServiceAccessPanel(project: CityProject, road: RoadPath): string {
    const outcome = this.mainServiceOutcome;
    const activeForm: MainServiceConnectionForm = this.mainServiceAnchor?.form ?? 'ramp';
    const relatedGroups = (project.mainServiceConnections ?? []).filter(
      g => g.involvedRoadIds.includes(road.id) || g.generatedRoadIds.includes(road.id) || g.anchorMainRoadId === road.id,
    );

    const stepHint = this.mainServicePick
      ? `<div class="cb-validation warn" style="margin:6px 0"><strong>请直接在地图的快速路主线上点击一个连接位置</strong><p>点击后自动识别所属主线、对向双幅与左右两侧辅路，无需手动选锚点或方向。</p></div>`
      : `<div class="cb-actions-row" style="margin-bottom:6px"><button type="button" class="primary" data-planning="main-service-connect">${this.mainServiceAnchor ? '重新在主线点击位置' : '点击主线位置开始连接'}</button></div>`;

    let autoBody = '';
    if (this.mainServiceAnchor) {
      const targetInfo = outcome?.target;
      const identHtml = targetInfo
        ? `<div class="cb-hint" style="margin:4px 0;padding:6px;background:rgba(15,23,42,.55);border-radius:6px">
            <div><strong>已自动识别：</strong>主线「${esc(targetInfo.forwardMain.name)}」${targetInfo.divided ? ` + 对向「${esc(targetInfo.reverseMain.name)}」` : '（单幅双向）'}</div>
            <div>左侧辅路「${esc(targetInfo.leftService.name)}」 · 右侧辅路「${esc(targetInfo.rightService.name)}」</div>
          </div>`
        : '';

      const formChoice = `<div class="cb-seg" style="margin:6px 0">
        <button type="button" data-planning="ms-form-ramp" class="${activeForm === 'ramp' ? 'active' : ''}">匝道（自动四条匝道）</button>
        <button type="button" data-planning="ms-form-shared" class="${activeForm === 'shared' ? 'active' : ''}">同高（两侧汇合-共用-分离）</button>
      </div>`;

      let resultHtml = '';
      if (outcome?.ok && outcome.group) {
        const grp = outcome.group;
        if (grp.form === 'ramp') {
          const rows = grp.ramps.map(r =>
            `<div class="cb-row"><span>${r.side === 'left' ? '左侧' : '右侧'} · ${r.directionRole === 'main-to-service' ? '主线→辅路（驶出）' : '辅路→主线（驶入）'}</span><small>${r.lengthMeters}m · 纵坡 ${r.maxGradePct.toFixed(1)}% · ΔH ${r.deltaHeightMeters >= 0 ? '+' : ''}${r.deltaHeightMeters.toFixed(1)}m</small></div>`,
          ).join('');
          resultHtml = `<div class="cb-validation" style="margin:6px 0">
            <strong>预览就绪：一次生成完整 4 条匝道</strong>
            <div class="cb-list">${rows}</div>
            <p class="cb-hint">${esc(grp.designMetrics.compactnessNotes.join(' · '))}</p>
            <div class="cb-actions-row">
              <button type="button" class="primary" data-planning="expressway-confirm">确认并冻结工程</button>
              <button type="button" data-planning="ms-repick">重选主线位置</button>
              <button type="button" data-planning="expressway-cancel">取消预览</button>
            </div>
          </div>`;
        } else {
          const rows = (grp.sharedSides ?? []).map(s =>
            `<div class="cb-row"><span>${s.side === 'left' ? '左侧' : '右侧'}同高</span><small>共用 ${s.sharedLengthMeters}m（${s.sharedLanes}车道）· 汇合/分离引道 ${s.transitionLengthMeters}m</small></div>`,
          ).join('');
          resultHtml = `<div class="cb-validation" style="margin:6px 0">
            <strong>预览就绪：两侧汇合-共用-分离结构</strong>
            <div class="cb-list">${rows}</div>
            <p class="cb-hint">${esc(grp.designMetrics.compactnessNotes.join(' · '))}</p>
            <div class="cb-actions-row">
              <button type="button" class="primary" data-planning="expressway-confirm">确认并冻结工程</button>
              <button type="button" data-planning="ms-repick">重选主线位置</button>
              <button type="button" data-planning="expressway-cancel">取消预览</button>
            </div>
          </div>`;
        }
      } else if (outcome && !outcome.ok) {
        resultHtml = `<div class="cb-validation error" style="margin:6px 0">
          <strong>当前条件无法生成</strong>
          <p>${esc(outcome.error)}</p>
          <div class="cb-actions-row">
            <button type="button" data-planning="ms-repick">改选其他位置</button>
            ${outcome.canDelegateAgent ? `<button type="button" data-planning="ms-delegate-agent">保留意图交给 Agent</button>` : ''}
            <button type="button" data-planning="expressway-cancel">取消</button>
          </div>
        </div>`;
      }
      autoBody = `${identHtml}${formChoice}${resultHtml}`;
    }

    const groupCards = relatedGroups.length ? `<div style="margin-top:8px"><strong>已建立的主辅路连接工程（${relatedGroups.length}）</strong>${relatedGroups.map(g => {
      const badge = g.status === 'conflict' ? '⚠ 存在后续冲突' : g.frozen ? '已冻结' : g.agentDelegated ? '已委托 Agent' : '草案';
      return `<div class="cb-card" style="padding:6px;margin:4px 0">
        <div><strong>${esc(g.name)}</strong> <span class="cb-chip ${g.status === 'conflict' ? 'hot' : g.frozen ? 'green' : ''}">${badge}</span></div>
        <p class="cb-hint">${g.form === 'ramp' ? `${g.ramps.length} 条匝道 · 最大纵坡 ${g.designMetrics.maxGradePct.toFixed(1)}%` : `${g.sharedSides?.length ?? 0} 侧同高共用`} ${g.conflictReason ? `· ${esc(g.conflictReason)}` : ''}</p>
        <div class="cb-actions-row">
          ${g.frozen ? `<button type="button" data-planning="msc-unfreeze" data-id="${esc(g.id)}">解冻编辑</button>` : (!g.agentDelegated ? `<button type="button" data-planning="msc-freeze" data-id="${esc(g.id)}">重新冻结</button>` : '')}
          ${!g.agentDelegated ? `<button type="button" data-planning="msc-regenerate" data-id="${esc(g.id)}">重新生成</button>` : ''}
          <button type="button" class="danger" data-planning="msc-delete" data-id="${esc(g.id)}">移除连接工程</button>
        </div>
      </div>`;
    }).join('')}</div>` : '';

    return `${stepHint}${autoBody}${groupCards}`;
  }

  private expresswayPanel(road: RoadPath): string {
    const p = this.host.project(), tab = this.expresswayTab;
    const options = Object.entries(STRUCTURE_LABELS).map(([id, label]) => `<option value="${id}" ${id === (tab === 'mainline' ? 'elevated' : 'ground') ? 'selected' : ''}>${label}</option>`).join('');
    const targets = p.roads.filter(r => r.id !== road.id)
      .sort((a, b) => Number(Boolean(b.serviceRoad?.mainRoadId === road.id)) - Number(Boolean(a.serviceRoad?.mainRoadId === road.id)))
      .map(r => `<option value="${esc(r.id)}">${esc(r.name)}${r.serviceRoad ? ' · 辅路' : ''} (${r.travelDirection === 'reverse' ? '反向' : r.travelDirection === 'forward' ? '同向' : '双向'})</option>`).join('');
    const preview = this.expresswayPreview;
    return `<details class="cb-card" ${tab !== 'mainline' || preview || this.mainServicePick ? 'open' : ''}><summary>快速路高级工程 · 主辅路连接 / 辅路 / 主线</summary><button data-planning="expressway-map-draft">导出道路 CityMap 草案</button><div class="cb-actions-row">${Object.entries({ mainline: '快速路主线', service: '生成辅路', access: '主辅路连接', transition: '主线结构转换', agent: '复杂立交 Agent' }).map(([id,label]) => `<button data-planning="expressway-tab-${id}" class="${id === tab ? 'primary' : ''}">${label}</button>`).join('')}</div>
      ${tab === 'access' ? this.renderMainServiceAccessPanel(p, road) : tab === 'agent' ? '<p>使用区域框选、多边形或套索圈定工程，点击道路指定连接接口，再通过下方区域 Agent 任务导出统一工程包；顶部“工程协作”导入成果、审查并部分接受。</p><button data-planning="rectangle">框选复杂工程区域</button>' : `<form data-planning-form="expressway"><div class="cb-form">
      ${tab === 'mainline' ? `<label>结构</label><select name="structure">${options}</select><label>主线高程 m</label><input name="height" type="number" value="8" step="1"><label>双向分离</label><select name="divided"><option value="yes">两幅独立道路</option><option value="no">保持单条道路</option></select><label>两幅中心距 m</label><input name="gap" type="number" value="22">` : ''}
      ${tab === 'transition' ? `<label>目标结构</label><select name="structure">${options}</select><label>目标高程 m</label><input name="height" type="number" value="0"><label>落地后接入目标</label><select name="connectTarget"><option value="no">保持独立主线继续</option><option value="yes">接入所选道路</option></select><label>目标道路</label><select name="targetRoadId">${targets}</select><label>目标连接 %</label><input name="targetT" type="number" value="65" min="0" max="100"><label>过渡起点 %</label><input name="start" type="number" value="20"><label>过渡终点 %</label><input name="end" type="number" value="70">` : ''}
      ${tab === 'service' ? `<label>辅路预设</label><select name="preset"><option value="service" selected>辅路</option><option value="local">支路</option><option value="secondary">城市次干路</option><option value="arterial">城市主干路</option></select><label>横向间距 m</label><input name="offset" type="number" value="32"><label>辅路行车宽 m</label><input name="width" type="number" value="7"><label>辅路高程 m</label><input name="height" type="number" value="0"><label>中断范围 %</label><input name="gaps" placeholder="例如 35-45,70-80"><label>局部下桥位置 %</label><input name="connections" placeholder="可留空，例如 20,60"><label>布置侧</label><select name="side"><option value="both" selected>双侧</option><option value="right">右侧</option><option value="left">左侧</option></select><label>起点 %</label><input name="start" type="number" value="0"><label>终点 %</label><input name="end" type="number" value="100">` : ''}
      </div><div class="cb-actions-row"><button type="submit" class="primary">生成工程预览</button></div></form>`}
      ${preview && tab !== 'access' ? `<p>预览 ${preview.roadIds.length} 条道路，${preview.project.junctions.filter(j => j.roadIds.some(id => preview.roadIds.includes(id))).length} 个受影响节点。绿色为草案、红色虚线为移除原区段；标签显示结构与高程。</p><div class="cb-actions-row"><button data-planning="expressway-confirm" class="primary">确认工程草案</button><button data-planning="expressway-cancel">取消预览</button></div>` : ''}
      ${(p.roadAssociations ?? []).filter(a => a.sourceRoadId === road.id || a.targetRoadId === road.id).map(a => `<p>关联：${a.kind} · ${a.follow ? '辅助跟随' : '独立编辑'} <button data-planning="expressway-detach" data-id="${esc(a.id)}">解除跟随</button></p>`).join('')}
      <p class="cb-hint">主辅路连接只需点选主线位置并选「匝道」或「同高」，确认后自动冻结。复杂立交可委托 Agent 处理。</p></details>`;
  }
  private regionPanel(): string {
    const project = this.host.project(), region = this.region!, ports = project.connectionPorts?.filter(port => port.regionId === region.id) ?? [];
    return `<section class="cb-card"><h3>已圈定区域</h3><p>${region.boundary.length} 个边界点 · ${this.selectedRegionIds().length} 个相交设计对象</p><button data-planning="ports">点击周边道路指定连接接口</button><button class="danger" data-planning="delete-region">仅删除区域内道路</button>${ports.map(port => `<div class="cb-row"><span>${esc(project.roads.find(r => r.id === port.roadId)?.name)} · ${(port.t * 100).toFixed(1)}% · Y ${port.position.y.toFixed(1)}m · ${port.width.toFixed(1)}m · ${port.preserveRoad ? '保持原路' : '允许接口附近调整'}</span><label><input type="checkbox" data-port-preserve="${esc(port.id)}" ${port.preserveRoad ? 'checked' : ''} ${project.roads.find(r => r.id === port.roadId)?.locked ? 'disabled' : ''}>保持原路不变</label><label>调整半径 m<input type="number" min="2" max="100" data-port-radius="${esc(port.id)}" value="${port.adjustmentRadius}"></label><button data-planning="remove-port" data-id="${esc(port.id)}">移除接口</button></div>`).join('')}</section>
      <section class="cb-card"><h3>轻量路网填充</h3><form data-planning-form="network"><div class="cb-form"><label>布局</label><select name="layout"><option value="grid">规整网格</option><option value="offset">偏移网格</option><option value="free">自由曲线街巷</option><option value="mixed">混合路网</option></select><label>道路间距 m</label><input name="spacing" type="number" min="40" max="1000" value="140"><label>主要方向 °</label><input name="angle" type="number" step="5" value="0"></div><button type="submit">生成独立可编辑草案</button></form><p class="cb-hint">仅使用轻量规则生成普通街巷；不规则路网、立交与复杂工程使用下方真实任务包工作流。</p></section>`;
  }
  private taskPanel(): string {
    const tasks = this.host.project().agentTasks.filter(task => task.scope);
    return `<section class="cb-card"><h3>交给 Agent 生成</h3><form data-planning-form="task"><div class="cb-form"><label>工程类型</label><select name="purpose">${Object.entries({ interchange: '互通立交', junction: '复杂路口', connection: '快速路出入口 / 特殊连接', bridge: '桥梁 / 河流交叉', tunnel: '隧道', 'road-network': '整片区域路网', environment: '道路沿线环境批量布置', buildings: '建筑群', terrain: '山体 / 地形' }).map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select><label>修改权限</label><select name="permission"><option value="add-only">只在空白处新增</option><option value="replace-selection">替换选定区域内对象</option><option value="connect-only">保留原路，只补连接工程</option><option value="modify-local">允许区域内及接口附近局部修改</option></select></div><textarea name="note" rows="4" placeholder="描述设计意图，不需要指定每条匝道。"></textarea><button type="submit">创建区域工程任务</button></form><p class="cb-hint">当前通过任务包协作：导出统一任务包 → 交给 Agent → 顶部“工程协作”导入成果并审查。保留旧版 DesignPatch 导入，不会直接调用模型或写入正式地图。</p><button data-planning="import-patch">导入旧版 DesignPatch JSON</button>${tasks.map(task => `<div class="cb-task-row"><strong>${esc(task.title)}</strong><small>${esc(task.status)} · revision ${task.planRevision} · ${task.scope!.ports.length} 个接口 · ${esc(({'add-only':'仅新增','connect-only':'保留原路补连接','replace-selection':'替换选区','modify-local':'局部修改'})[task.scope!.permission])}</small><p>${esc(task.note)}</p><div class="cb-actions-row"><button class="danger" data-planning="delete-task" data-id="${esc(task.id)}">删除任务</button><button data-planning="refresh-task" data-id="${esc(task.id)}">按当前设计更新任务</button><button data-planning="export-task" data-id="${esc(task.id)}">导出真实任务包</button><button data-planning="review" data-id="${esc(task.id)}">查看差异审查</button></div></div>`).join('')}</section>`;
  }
  private reviewPanel(): string {
    const review = this.review!, project = this.host.project(), task = project.agentTasks.find(task => task.id === review.taskId)!;
    const report = validateEngineeringPatch(project, task, review.patch, review.selected);
    review.valid = report.passed;
    const find = (change: DesignPatch['changes'][number]) => {
      const names = { road: 'roads', cityObject: 'cityObjects', junction: 'junctions', connection: 'connections', crossing: 'crossings', engineering: 'engineering', marking: 'markings', signal: 'signals', streetlight: 'streetlights', sign: 'guideSigns', port: 'connectionPorts' } as const;
      return (project[names[change.entity]] ?? []).find(item => item.id === change.objectId);
    };
    const summary = (value: unknown) => JSON.stringify(value, (key, item) => ['controls', 'polygon', 'points', 'laneConnections'].includes(key) && Array.isArray(item) ? `${item.length} 个几何元素` : item, 2);
    return `<p>${esc(review.patch.summary)}</p><p class="cb-hint">绿色新增、黄色修改、红色删除；高程与设施按补丁数据展示。选择性接受会严格检查依赖与接口。</p>${report.errors.map(error => `<p class="cb-hint hot">${esc(error)}</p>`).join('')}${[...report.warnings, ...(review.patch.issues ?? [])].map(warning => `<p class="cb-hint">${esc(warning)}</p>`).join('')}
      ${review.patch.changes.map(change => `<section class="cb-card"><label class="cb-check"><input type="checkbox" data-planning-change="${esc(change.id)}" ${review.selected.has(change.id) ? 'checked' : ''} ${task.appliedChangeIds?.includes(change.id) ? 'disabled' : ''}>${esc(change.action)} ${esc(change.entity)} ${esc(change.objectId)} ${task.appliedChangeIds?.includes(change.id) ? '（已接受）' : ''}</label><p>${esc(change.note)}</p><details><summary>修改前后</summary><pre>${esc(summary(find(change)))}</pre><hr><pre>${esc(summary(change.value))}</pre></details></section>`).join('')}
      <div class="cb-actions-row"><button data-planning="accept-selected" class="primary">接受所选修改</button><button data-planning="accept-all">接受全部剩余修改</button><button data-planning="reject" class="danger">拒绝全部剩余修改</button></div>`;
  }
  private issuesPanel(): string {
    return this.issues.length ? `<section class="cb-card"><h3>当前局部设计提示</h3>${this.issues.map(issue => `<div class="cb-task-row"><strong>${esc(issue.title)}</strong><p>${esc(issue.detail)}</p><div class="cb-actions-row"><button data-planning="accept-issue" data-id="${esc(issue.id)}">${issue.suggestion ? '接受建议' : '采纳为设计约束'}</button><button data-planning="keep-issue" data-id="${esc(issue.id)}">保持现状</button><button data-planning="agent-issue" data-id="${esc(issue.id)}">交给 Agent</button></div></div>`).join('')}</section>` : '';
  }
  private profileSvg(road: RoadPath): string {
    const sample = planarRoadSample(road), values = sample.points.map((point, index) => point.y + heightAt(this.host.project(), road, sample.t[index]!)), min = Math.min(0, ...values), max = Math.max(1, ...values);
    return `<svg class="cb-profile" viewBox="0 0 300 80"><path d="${sample.points.map((_point, i) => `${i ? 'L' : 'M'}${(sample.t[i]! * 280 + 10).toFixed(1)} ${(70 - (values[i]! - min) / (max - min) * 60).toFixed(1)}`).join(' ')}" fill="none" stroke="#5eead4" stroke-width="2"/></svg>`;
  }
}
function sampleControlsSafe(road: RoadPath): Point[] { return planarRoadSample(road).points; }
