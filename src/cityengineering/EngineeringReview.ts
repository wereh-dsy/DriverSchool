import { downloadEngineeringPackage, readEngineeringFiles } from './Archive';
import { buildTaskPackage, canonical, emptyWorkspace, exportPreview, hashValue, importResultPackage, inspectTask, rebindTask, taskShapeErrors, validateResult } from './Protocol';
import type { EngineeringBinding, EngineeringPackage, EngineeringReference, EngineeringResult, EngineeringSnapshot, EngineeringWorkspace, XYZ } from './types';

export interface EngineeringReviewHost {
  workspace(): EngineeringWorkspace | undefined;
  snapshot(): Promise<EngineeringSnapshot>;
  create(options: { name: string; description: string; boundary?: XYZ[]; targetIds?: string[] }): Promise<EngineeringBinding>;
  store(workspace: EngineeringWorkspace, description: string): void;
  apply(binding: EngineeringBinding, result: EngineeringResult, selected: ReadonlySet<string>): Promise<void>;
  exportPackage?(binding:EngineeringBinding):Promise<EngineeringPackage>;
  removeTask?(id:string):void|Promise<void>;
  verifyArtifacts?(binding: EngineeringBinding, result: EngineeringResult, pkg: EngineeringPackage): Promise<void>;
  toast(message: string, error?: boolean): void;
}
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
/** Shared protocol UI, embedded independently by each editor; it owns no map state. */
export class EngineeringReview {
  private readonly dialog = document.createElement('dialog');
  private readonly files = document.createElement('input');
  private readonly images = document.createElement('input');
  private references: EngineeringReference[] = [];
  private result?: EngineeringResult;
  private selected = new Set<string>();
  private defaults: { boundary?: XYZ[]; targetIds?: string[] } = {};
  private busy = false;
  constructor(root: HTMLElement, private readonly host: EngineeringReviewHost) {
    this.dialog.dataset.cityEngineering = '';
    this.dialog.style.cssText = 'width:min(1000px,94vw);max-height:90vh;overflow:auto;background:#101c26;color:#dbeaf3;border:1px solid #456176;border-radius:10px;padding:20px;font:13px system-ui';
    this.files.type = 'file'; this.files.multiple = true; this.files.accept = '.zip,.json,.svg'; this.files.hidden = true;
    this.images.type = 'file'; this.images.multiple = true; this.images.accept = 'image/png,image/jpeg,image/webp'; this.images.hidden = true;
    root.append(this.dialog, this.files, this.images);
    this.dialog.addEventListener('click', event => { const button = (event.target as HTMLElement).closest<HTMLElement>('[data-engineering]'); if (button) { event.stopPropagation(); void this.action(button); } });
    this.dialog.addEventListener('change', event => { const input = event.target as HTMLInputElement; if (input.dataset.engineeringChange) { if (input.checked) this.selected.add(input.dataset.engineeringChange); else this.selected.delete(input.dataset.engineeringChange); } });
    this.files.addEventListener('change', () => { const files = [...this.files.files ?? []]; this.files.value = ''; if (files.length) void this.importFiles(files); });
    this.images.addEventListener('change', () => { void (async () => {
      try {
        for (const file of [...this.images.files ?? []]) {
          if (file.size > 10 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('参考图仅支持 10 MB 以内的 PNG/JPEG/WebP。');
          const encoded = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file); });
          this.references.push({ id: `reference:${crypto.randomUUID()}`, kind: 'image', source: { path: file.name, description: `用户附加参考图：${file.name}` }, file: 'references.json', embedded: { mimeType: file.type as 'image/png', base64: encoded.split(',')[1]! } });
        }
        this.host.toast(`已附加 ${this.references.length} 张参考图，创建任务时会完整打包。`);
      } catch (error) { this.host.toast(String(error), true); }
      this.images.value = '';
    })(); });
  }
  get isOpen(): boolean { return this.dialog.open; }
  async open(defaults: { boundary?: XYZ[]; targetIds?: string[] } = {}): Promise<void> {
    this.defaults = defaults; this.result = undefined; this.references = [];
    try { if (!this.dialog.open) this.dialog.showModal(); await this.render(); }
    catch (error) { this.dialog.close(); this.host.toast(String(error), true); }
  }
  private async importFiles(files: File[]): Promise<void> {
    try {
      const pkg = await readEngineeringFiles(files), result = await importResultPackage(pkg), binding = this.host.workspace()?.bindings.find(b => b.task.taskId === result.taskId);
      if (!binding) throw new Error('当前项目没有此任务的可信导出记录。请先导出任务，不能用成果自带任务授权。');
      await this.host.verifyArtifacts?.(binding, result, pkg);
      const workspace = structuredClone(this.host.workspace() ?? emptyWorkspace());
      workspace.results = [...workspace.results.filter(r => r.resultId !== result.resultId), result];
      this.host.store(workspace, '导入工程成果以供审查'); this.result = result;
      this.selected = new Set(result.changes.filter(c => !binding.appliedChangeIds.includes(c.id)).map(c => c.id)); await this.render();
    } catch (error) { this.host.toast(error instanceof Error ? error.message : String(error), true); }
  }
  private async action(button: HTMLElement): Promise<void> {
    const action = button.dataset.engineering!;
    if (action === 'close') { this.dialog.close(); return; }
    if (this.busy) return;
    this.busy = true;
    try {
      const workspace = structuredClone(this.host.workspace() ?? emptyWorkspace());
      const binding = workspace.bindings.find(b => b.task.taskId === button.dataset.id || this.result && b.task.taskId === this.result.taskId);
      if(action==='delete-task'&&binding&&this.host.removeTask){await this.host.removeTask(binding.task.taskId);if(this.result?.taskId===binding.task.taskId)this.result=undefined;}
      else if (action === 'create') {
        const name = this.dialog.querySelector<HTMLInputElement>('[name="engineering-name"]')!.value.trim();
        const description = this.dialog.querySelector<HTMLTextAreaElement>('[name="engineering-description"]')!.value;
        const created = await this.host.create({ ...this.defaults, name: name || '区域工程任务', description });
        const extra = this.dialog.querySelector<HTMLTextAreaElement>('[name="engineering-constraints"]')!.value.trim();
        if (extra) {
          const constraints = JSON.parse(extra) as EngineeringBinding['task']['constraints'];
          if (!Array.isArray(constraints) || constraints.some(c => !c.id || !Array.isArray(c.objectIds) || !c.kind || typeof c.note !== 'string')) throw new Error('约束 JSON 格式无效。');
          created.task.constraints.push(...constraints); created.task.baseline.constraintsHash = await hashValue(created.task.constraints);
        }
        created.task.references.push(...structuredClone(this.references));
        if (this.dialog.querySelector<HTMLInputElement>('[name="engineering-allow-names"]')?.checked) for (const op of created.task.operations) op.parameters = { ...op.parameters, allowNameChange: true };
        const errors = taskShapeErrors(created.task); if (errors.length) throw new Error(errors.join('\n'));
        this.references = [];
        workspace.bindings.push(created); this.host.store(workspace, '创建统一工程任务');
      } else if (action === 'export' && binding) {
        const report = await inspectTask(binding, await this.host.snapshot());
        if (!report.passed) throw new Error([...report.errors, ...report.conflicts.map(c => c.message)].join('\n'));
        downloadEngineeringPackage(await (this.host.exportPackage?.(binding)??buildTaskPackage(binding)), binding.task.taskId);
        this.host.toast('已导出统一工程任务包。');
      } else if (action === 'snapshot') {
        const snapshot = await this.host.snapshot(), url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a'); link.href = url; link.download = 'current-context.json'; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        this.host.toast('已导出当前版本上下文，供 Agent 实施前核对；项目未改变。');
      } else if (action === 'import') this.files.click();
      else if (action === 'images') this.images.click();
      else if (action === 'review' && binding) {
        this.result = [...workspace.results].reverse().find(r => r.taskId === binding.task.taskId);
        if (!this.result) throw new Error('此任务尚无导入成果。');
        this.selected = new Set(this.result.changes.filter(c => !binding.appliedChangeIds.includes(c.id)).map(c => c.id));
      } else if (action === 'rebind' && binding) {
        const note = this.dialog.querySelector<HTMLTextAreaElement>('[name="engineering-rebind-note"]')?.value.trim();
        if (!note) throw new Error('请先填写重新绑定说明；此操作保留设计意图并更新底图/对象基线，旧成果会失效。');
        const raw = this.dialog.querySelector<HTMLTextAreaElement>('[name="engineering-target-map"]')?.value.trim();
        const targetMap = raw ? JSON.parse(raw) as Record<string, string> : {};
        const rebound = await rebindTask(binding, await this.host.snapshot(), note, targetMap);
        workspace.bindings = workspace.bindings.map(b => b.task.taskId === binding.task.taskId ? rebound : b);
        this.host.store(workspace, '人工确认重新绑定工程任务'); this.result = undefined;
        this.host.toast('设计意图已保留，任务已重新绑定。请重新导出交给 Agent。');
      } else if ((action === 'accept' || action === 'all') && binding && this.result) {
        const selected = action === 'all' ? new Set(this.result.changes.filter(c => !binding.appliedChangeIds.includes(c.id)).map(c => c.id)) : this.selected;
        if (!selected.size) throw new Error('请勾选至少一项尚未接受的修改。');
        await this.host.apply(binding, this.result, selected); this.host.toast('所选修改已应用到规划层，可一次撤销；正式底图未修改。');
      } else if (action === 'reject' && this.result) {
        workspace.results = workspace.results.filter(r => r.resultId !== this.result!.resultId); this.host.store(workspace, '拒绝未接受的工程成果'); this.result = undefined;
      }
      await this.render();
    } catch (error) { this.host.toast(error instanceof Error ? error.message : String(error), true); }
    finally { this.busy = false; }
  }
  private async render(): Promise<void> {
    const workspace = this.host.workspace() ?? emptyWorkspace(), current = await this.host.snapshot();
    const binding = this.result ? workspace.bindings.find(b => b.task.taskId === this.result!.taskId) : undefined;
    let content = '';
    if (this.result && binding) {
      const result = this.result, report = await validateResult(binding, current, result, this.selected), objects = new Map(current.objects.map(o => [o.id, o]));
      const diffObjects = result.changes.flatMap(c => c.after ? [c.after] : objects.has(c.objectId) ? [objects.get(c.objectId)!] : []);
      const svg = exportPreview(diffObjects, binding.task.scope.boundary, result.changes);
      // The SVG is generated locally from validated numeric data; never insert Agent-supplied SVG.
      content = `<h3>${esc(result.summary)}</h3><p>底图 ${esc(result.base.mapVersion)} → 成果 ${esc(result.output.mapVersion)} · ${esc(result.resultId)}</p>
        ${[...report.errors, ...report.conflicts.map(c => c.message)].map(e => `<p style="color:#fda4af">${esc(e)}</p>`).join('')}${report.warnings.map(e => `<p style="color:#fde68a">${esc(e)}</p>`).join('')}
        <div style="max-height:360px;overflow:hidden">${svg}</div>
        ${result.changes.map(c => `<section style="border-top:1px solid #385266;padding:10px"><label><input type="checkbox" data-engineering-change="${esc(c.id)}" ${this.selected.has(c.id) ? 'checked' : ''} ${binding.appliedChangeIds.includes(c.id) ? 'disabled' : ''}> ${esc(c.action)} · ${esc(c.kind)} · ${esc(c.objectId)} ${binding.appliedChangeIds.includes(c.id) ? '（已接受）' : ''}</label><p>${esc(c.note)}</p><details><summary>精确修改前后</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify({ before: objects.get(c.objectId), after: c.after }, null, 2))}</pre></details></section>`).join('')}
        <p>保持对象：${esc(result.preservedIds.join(', '))}</p><button data-engineering="accept">接受所选</button> <button data-engineering="all">接受全部剩余</button> <button data-engineering="reject">拒绝剩余成果</button>`;
    } else {
      const reports = await Promise.all(workspace.bindings.map(b => inspectTask(b, current)));
      content = `<section><h3>创建工程任务</h3><label>任务名称 <input name="engineering-name" value="区域工程任务"></label><br><label>设计意图<textarea name="engineering-description" rows="3" style="display:block;width:95%"></textarea></label><label><input type="checkbox" name="engineering-allow-names">允许 Agent 调整道路名称关系（默认保留）</label><details><summary>结构化设计约束（可选）</summary><p>支持 must-preserve/no-modify/no-intrusion/allow-modify/avoid/must-connect/no-connect/elevation/note/agent-discretion；objectIds 关联对象，boundary 关联精确区域。</p><textarea name="engineering-constraints" rows="4" style="width:95%" placeholder='[{"id":"constraint:1","kind":"must-preserve","objectIds":["road:id"],"note":"保留现有道路"}]'></textarea></details><button type="button" data-engineering="images">添加截图/参考图</button><button type="button" data-engineering="create">按当前选择/区域创建</button></section>
        ${workspace.bindings.map((b, i) => `<section style="padding:12px;border-top:1px solid #385266"><strong>${esc(b.task.taskName)}</strong><p>${esc(b.task.description)}</p><p>${esc(b.task.sourceTool)} · v${b.task.schemaVersion} · 任务 r${b.task.taskRevision} · 底图 ${esc(b.task.base.mapId)} v${esc(b.task.base.mapVersion)}</p>${[...reports[i]!.errors, ...reports[i]!.conflicts.map(c => c.message)].map(e => `<p style="color:#fda4af">${esc(e)}</p>`).join('')}${this.host.removeTask?`<button data-engineering="delete-task" data-id="${esc(b.task.taskId)}">删除任务</button> `:''}<button data-engineering="export" data-id="${esc(b.task.taskId)}">导出统一任务包</button> <button data-engineering="review" data-id="${esc(b.task.taskId)}">审查成果</button> <button data-engineering="rebind" data-id="${esc(b.task.taskId)}">确认重新绑定当前版本</button></section>`).join('')}`;
    }
    this.dialog.innerHTML = `<header style="display:flex;justify-content:space-between"><h2>统一工程协作 · 协议 v1</h2><button data-engineering="close">关闭</button></header><p>底图只读；导入成果先验证完整性、版本、授权和精确几何，接受后进入本工具的规划层。</p><button data-engineering="import">导入成果 ZIP / 完整包 JSON / 多个文件</button> <button data-engineering="snapshot">导出当前版本上下文</button>${content}<details><summary>版本冲突与人工重新绑定</summary><p>重新绑定保留原设计意图，记录人工说明和旧基线；目标已不存在时可提供旧 ID → 新 ID 映射，不会自动丢弃目标。</p><textarea name="engineering-rebind-note" rows="2" placeholder="人工确认说明" style="width:95%"></textarea><textarea name="engineering-target-map" rows="2" placeholder='{"旧对象ID":"新对象ID"}' style="width:95%"></textarea>${binding ? `<button data-engineering="rebind" data-id="${esc(binding.task.taskId)}">确认重新绑定当前版本并使旧成果失效</button>` : ''}</details><small>当前设计 SHA-256：${esc(current.base.designHash)}；正式底图 SHA-256：${esc(current.base.baseMapHash)}</small>`;
  }
}

export async function verifyResultSnapshot(binding: EngineeringBinding, result: EngineeringResult): Promise<void> {
  const { applyObjectChanges } = await import('./Protocol');
  if (await hashValue(applyObjectChanges(binding.context.objects, result.changes, result.taskId)) !== result.output.designHash) throw new Error('成果完整快照与显式变更清单不一致，已阻止导入。');
  if (canonical(result.base) !== canonical(binding.task.base)) throw new Error('成果实际底图与任务不同。');
}
