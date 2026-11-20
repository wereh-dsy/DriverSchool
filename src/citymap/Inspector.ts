import type { CityIntersection, CityRoad, IntersectionPort } from '../world/city/CityMapData';
import type { RoadChain } from './PlanningLayer';
import type { CorridorSeam, RoadCorridor } from './CorridorBuilder';
import { maxGrade } from './PlanningGeometry';
import type {
  BaseMapModel, CrossingIntent, FacilityKind, MarkingKind, NamingPath, NearbyEndpoint, NodeMode,
  Projection, ProbeResult, RoadView, Scenario, Selection,
  ToolId, ValidationReport, ViewMode,
} from './types';
import {
  LANE_MOVEMENT_LABEL, ROAD_FUNCTION_LABEL, ROAD_TYPE_LABEL,
  SIGN_TEMPLATE_LABEL, SIGN_TYPE_LABEL, TRAVEL_DIRECTION_LABEL,
} from './types';

export interface InspectorView {
  base: BaseMapModel;
  projection: Projection;
  scenario: Scenario;
  selection?: Selection;
  multiSelection?: Selection[];
  selectedNode?: { roadId: string; index: number };
  nearbyEndpoints?: NearbyEndpoint[];
  corridor?: RoadCorridor;
  selectedSeam?: CorridorSeam;
  corridorRepairPending?: boolean;
  naming?: { name: string; originalName: string; path: NamingPath; branches: number; invalid?: boolean; length: number };
  probe?: ProbeResult;
  chain?: RoadChain;
  validation: ValidationReport;
  tool: ToolId;
  facilityKind: FacilityKind;
  markingKind: MarkingKind;
  viewMode: ViewMode;
  draft?: { count: number; snapLabel?: string };
  lastExport?: { directory?: string; message: string };
}

const JUNCTION_TYPE_LABEL: Record<CityIntersection['type'], string> = {
  t_2lane: 'T 形二车道', t_4lane: 'T 形四车道', cross_4lane: '十字四车道',
  cross_6lane: '十字六车道', irregular: '不规则路口', divided_cross: '分离式十字',
};
const PORT_LABEL: Record<IntersectionPort, string> = { north: '北', east: '东', south: '南', west: '西', extra: '附加 1', extra2: '附加 2' };
const STATUS_LABEL: Record<string, string> = { unchanged: '原始', modified: '已修改', added: '规划新增', deleted: '规划删除' };

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
}
function fmt(value: number | undefined, digits = 1): string {
  return value === undefined || !Number.isFinite(value) ? '—' : value.toFixed(digits);
}
function chip(text: string, kind = ''): string { return `<span class="cm-chip ${kind}">${escapeHtml(text)}</span>`; }
function fact(label: string, value: string): string { return `<dt>${escapeHtml(label)}</dt><dd>${value}</dd>`; }
function deg(radians: number | undefined): string { return radians === undefined ? '—' : `${(radians * 180 / Math.PI).toFixed(1)}°`; }
function typeOptions(road: CityRoad): string {
  return (['urban_2lane', 'urban_4lane', 'urban_6lane', 'highway', 'ramp_1'] as const)
    .map(value => `<option value="${value}" ${road.type === value ? 'selected' : ''}>${ROAD_TYPE_LABEL[value]}</option>`).join('');
}
function classOptions(road: CityRoad): string {
  return (['expressway', 'arterial', 'collector', 'local', 'frontage', 'ramp', 'connector'] as const)
    .map(value => `<option value="${value}" ${road.roadClass === value ? 'selected' : ''}>${ROAD_FUNCTION_LABEL[value]}</option>`).join('');
}
function crossingCard(crossing: CrossingIntent): string {
  const active = (mode: CrossingIntent['mode']) => crossing.mode === mode ? 'active' : '';
  const title = crossing.mode === 'at-grade' ? '平面交叉' : crossing.mode === 'grade-separated' ? '空间交叉' : '交叉待判断';
  return `<div class="cm-crossing" title="${escapeHtml(crossing.intent ?? '选择道路交叉处理方式')}">
    <div class="cm-crossing-title"><strong>${title}</strong><span>${escapeHtml(crossing.otherRoadName ?? crossing.otherRoadId ?? '既有道路')} · ${fmt(crossing.y)} m</span></div>
    <div class="cm-segmented">
      <button class="${active('at-grade')}" data-action="crossing-mode" data-id="${escapeHtml(crossing.id)}" data-mode="at-grade">平面路口</button>
      <button class="${active('grade-separated')}" data-action="crossing-mode" data-id="${escapeHtml(crossing.id)}" data-mode="grade-separated">不连接</button>
      <button class="${active('agent')}" data-action="crossing-mode" data-id="${escapeHtml(crossing.id)}" data-mode="agent">交给 Agent</button>
    </div>
  </div>`;
}

function crossingsFor(view: InspectorView, roadId?: string): string {
  const crossings = view.projection.crossings.filter(crossing => !roadId || crossing.roadId === roadId || crossing.otherRoadId === roadId);
  if (!crossings.length) return '';
  return `<section class="cm-card cm-crossings"><h3>交叉关系 ${chip(String(crossings.length))}</h3>${crossings.map(crossing => crossingCard(crossing)).join('')}</section>`;
}

function corridorStatusLabel(status: RoadCorridor['status']): string {
  return status === 'continuous' ? '连续' : status === 'kink' ? '轻微折角' : status === 'gap' ? '断口' : status === 'offset' ? '错位' : status === 'grade-separated' ? '不同层' : '待确认';
}

function corridorCard(view: InspectorView): string {
  const corridor = view.corridor;
  if (!corridor || corridor.segmentCount < 2) return '';
  const issueSeams = corridor.seams.filter(seam => seam.status !== 'continuous').slice(0, 8);
  const seam = view.selectedSeam;
  return `<section class="cm-card cm-corridor">
    <h3>逻辑道路 <span class="cm-summary-note">${corridor.segmentCount} 段 · ${fmt(corridor.length, 0)} m</span></h3>
    <div class="cm-chips">${chip(corridor.name || '(未命名)', 'green')}${chip(corridorStatusLabel(corridor.status), corridor.status === 'continuous' ? 'green' : corridor.status === 'kink' ? 'hot' : 'red')}${chip(`置信度 ${Math.round(corridor.confidence * 100)}%`)}</div>
    <p class="cm-hint">已自动识别整条连续道路；内部 ${corridor.seams.length} 个接缝不再作为普通节点显示。接缝颜色：绿=连续，黄=折角，橙=断口，红=错位。</p>
    ${seam ? `<div class="cm-crossing"><div class="cm-crossing-title"><strong>接缝 ${Math.round(seam.angle)}°</strong><span>${fmt(seam.distance, 1)} m · ${fmt(seam.dy, 1)} m 高差</span></div>
      <p class="cm-hint">${escapeHtml(seam.fromRoadId)}:${seam.fromEnd} → ${escapeHtml(seam.toRoadId)}:${seam.toEnd}</p>
      <div class="cm-actions">${view.corridorRepairPending
        ? `<button class="primary" data-action="corridor-confirm" data-seam="${escapeHtml(seam.id)}">确认修复</button><button data-action="corridor-preview-cancel" data-seam="${escapeHtml(seam.id)}">取消预览</button>`
        : `<button class="primary" data-action="corridor-align" data-seam="${escapeHtml(seam.id)}">预览平滑修复</button><button data-action="corridor-link" data-seam="${escapeHtml(seam.id)}">预览仅连接</button>`}<button class="danger" data-action="corridor-break" data-seam="${escapeHtml(seam.id)}">拆分此处</button></div>
      <p class="cm-hint">${view.corridorRepairPending ? '黄色虚线为修复预览；确认后才写入规划层。' : '修复会先显示预览，确认后写入规划层，可撤销。'}</p></div>` : ''}
    ${issueSeams.length ? `<div class="cm-overlap-list">${issueSeams.map(item => `<div class="cm-overlap-row"><span class="cm-level" style="color:${item.status === 'kink' ? '#eab308' : item.status === 'continuous' ? '#22c55e' : '#f97316'}">${item.kind === 'junction' ? '口' : '缝'}</span><div><strong>${item.status === 'continuous' ? '路口经过' : corridorStatusLabel(item.status)}</strong><small>${escapeHtml(item.fromRoadId)} ↔ ${escapeHtml(item.toRoadId)} · ${Math.round(item.angle)}°</small></div><button data-action="select-corridor-seam" data-seam="${escapeHtml(item.id)}">查看</button></div>`).join('')}</div>` : '<p class="cm-hint">没有需要处理的内部接缝。</p>'}
  </section>`;
}

function quickRoadForm(view: InspectorView, road: RoadView): string {
  const group = (view.scenario.edits.nameGroups ?? []).find(item => item.roadIds.includes(road.id));
  const groupIds = group?.roadIds.filter(id => view.projection.roadById.has(id)) ?? [];
  const chainIds = view.chain?.roadIds.filter(id => view.projection.roadById.has(id)) ?? [];
  const nameRoadIds = groupIds.length ? groupIds : chainIds.length ? chainIds : [road.id];
  const chainCount = nameRoadIds.length;
  return `<section class="cm-card cm-quick">
    <h3>道路名称 <span class="cm-summary-note">整条路 · ${chainCount} 段</span></h3>
    <div class="cm-facts">${fact('当前名称', escapeHtml(group?.name ?? road.name))}${fact('覆盖', `${chainCount} 个连续路段`)}</div>
    <div class="cm-actions"><button class="primary" data-action="start-naming" data-road-id="${escapeHtml(road.id)}">用命名工具调整范围</button></div>
    <p class="cm-hint">路名是宏观属性；进入命名工具后可拖动绿色路径两端、添加锚点，决定整条路覆盖哪些路段。下方限速、车道、宽度仍按每个路段单独设置。</p>
  </section>
  <form class="cm-card cm-quick" data-form="road-spec" data-road-id="${escapeHtml(road.id)}">
    <h3>路段规格 <span class="cm-summary-note">仅当前路段</span></h3>
    <div class="cm-form">
      <label>限速</label><input name="speedLimit" type="number" min="5" max="200" step="5" value="${road.road.speedLimit}">
      <label>车道数</label><input name="laneCount" type="number" min="1" max="6" step="1" value="${road.road.laneCount}">
      <label>车道宽</label><input name="laneWidth" type="number" min="2" max="6" step="0.05" value="${road.road.laneWidth}">
      <label>类型</label><select name="type">${typeOptions(road.road)}</select>
      <label>等级</label><select name="roadClass">${classOptions(road.road)}</select>
    </div>
    <div class="cm-actions"><button class="primary" type="submit">应用到当前路段</button>${view.corridor && view.corridor.segmentCount > 1 ? `<button type="button" data-action="corridor-apply-spec" data-road-id="${escapeHtml(road.id)}">规格同步整条路</button>` : ''}<button type="button" class="danger" data-action="road-delete" data-road-id="${escapeHtml(road.id)}">${road.status === 'added' ? '删除新增道路' : '规划删除道路'}</button><span class="cm-hint">Enter 应用 · Delete 删除</span></div>
  </form>
  <section class="cm-card"><h3>沿此路布设路灯</h3><div class="cm-actions"><button data-action="bulk-streetlights" data-road-id="${escapeHtml(road.id)}">批量布设规划路灯</button></div><p class="cm-hint">按设定间距贴道路边缘布设，自动计算朝向，一次撤销。</p></section>`;
}

function nearbyEndpointsCard(view: InspectorView): string {
  const items = view.nearbyEndpoints ?? [];
  if (!items.length) return '';
  return `<section class="cm-card cm-chain"><h3>相邻道路端点 <span class="cm-summary-note">可吸附连接</span></h3>
    ${items.map(item => {
      const blocked = item.junctionOwned || item.sourceJunctionOwned;
      const reason = item.junctionOwned ? '目标端已接入路口' : item.sourceJunctionOwned ? '本端已接入路口' : item.alreadyLinked ? '已连接' : '移动端点并建立连接';
      return `<div class="cm-overlap-row"><span class="cm-level">${item.end === 'start' ? '起' : '终'}</span><div><strong>${escapeHtml(item.roadName)}</strong><small>${escapeHtml(item.roadId)} · ${fmt(item.distance, 1)} m</small></div><button data-action="connect-endpoint" data-source-end="${item.sourceEnd}" data-target-road="${escapeHtml(item.roadId)}" data-target-end="${item.end}" ${blocked ? 'disabled' : ''} title="${escapeHtml(reason)}">${item.alreadyLinked ? '已连接' : '吸附并连接'}</button></div>`;
    }).join('')}
    <p class="cm-hint">相邻端点会自动提示；连接会移动本端端点到目标端点并写入 roadLink，按 Ctrl+Z 可撤销。</p>
  </section>`;
}

function nodeCard(view: InspectorView, road: RoadView): string {
  const selected = view.selectedNode;
  if (!selected || selected.roadId !== road.id) {
    return `<section class="cm-card"><h3>节点编辑</h3><p class="cm-hint">在地图上点击圆形/方形控制点选中；拖动节点移动，<strong>拖端点向外会自动延伸，原端点保留为节点</strong>。点击线段插入节点，Delete 删除。</p><div class="cm-actions"><button data-action="node-add-hint">如何插入节点</button><button data-action="simplify-road" data-road-id="${escapeHtml(road.id)}">自动清理多余节点</button></div></section>`;
  }
  const control = road.controls[selected.index];
  if (!control) return '';
  const mode: NodeMode = road.nodeModes[selected.index] ?? 'corner';
  const strength = road.curveStrength[selected.index] ?? 0.65;
  const grade = maxGrade(road.controls);
  return `<section class="cm-card cm-node-card">
    <h3>节点 ${selected.index} <span class="cm-node-mode">${mode === 'smooth' ? '曲线点' : '折点'}</span></h3>
    <div class="cm-segmented">
      <button class="${mode === 'corner' ? 'active' : ''}" data-action="node-mode" data-mode="corner">折点</button>
      <button class="${mode === 'smooth' ? 'active' : ''}" data-action="node-mode" data-mode="smooth">曲线点</button>
    </div>
    <form data-form="node-edit" data-road-id="${escapeHtml(road.id)}" data-index="${selected.index}">
      <div class="cm-form">
        <label>X</label><input name="x" type="number" step="0.1" value="${fmt(control.x)}">
        <label>Z</label><input name="z" type="number" step="0.1" value="${fmt(control.z)}">
        <label>高程 Y</label><input name="y" type="number" step="0.1" min="-50" max="100" value="${fmt(control.y ?? 0)}">
        <label>局部弧度</label><input name="strength" type="range" min="0" max="1" step="0.05" value="${strength}">
      </div>
      <div class="cm-actions"><button class="primary" type="submit">应用节点</button><button type="button" class="danger" data-action="node-delete" data-index="${selected.index}">删除节点</button></div>
      <p class="cm-hint">弧度只影响曲线点；折点保持直线。当前最大纵坡 ${fmt(grade.grade)}%。</p>
    </form>
  </section>`;
}

function elevationCard(road: RoadView): string {
  const start = road.controls[0]?.y ?? 0;
  const end = road.controls.at(-1)?.y ?? 0;
  const grade = maxGrade(road.controls);
  return `<details class="cm-card cm-advanced"><summary>高程与纵坡 <span class="cm-summary-note">起 ${fmt(start)} / 终 ${fmt(end)} m</span></summary>
    <form data-form="road-elevation" data-road-id="${escapeHtml(road.id)}">
      <div class="cm-form">
        <label>起点高程</label><input name="startY" type="number" step="0.1" min="-50" max="100" value="${fmt(start)}">
        <label>终点高程</label><input name="endY" type="number" step="0.1" min="-50" max="100" value="${fmt(end)}">
      </div>
      <div class="cm-actions"><button type="submit">平滑过渡</button><span class="cm-hint">按控制点累计距离线性插值</span></div>
    </form>
    <p class="cm-hint">最大纵坡 ${fmt(grade.grade)}%（建议 ≤12%，硬上限 25%）。高程突变 >4 m 会在导出检查中提示。</p>
  </details>`;
}

function roadAdvanced(view: InspectorView, road: RoadView): string {
  const elevation = road.controls.map(point => point.y ?? 0);
  const minY = Math.min(...elevation), maxY = Math.max(...elevation);
  const connections = view.projection.junctions.filter(junction => junction.junction.connections.some(connection => connection.roadId === road.id));
  const links = view.projection.scenario.edits.links.filter(link => link.from.roadId === road.id || link.to.roadId === road.id);
  const signs = view.base.signs.filter(sign => sign.roadId === road.id);
  return `<details class="cm-card cm-advanced"><summary>完整道路数据 <span class="cm-summary-note">${escapeHtml(road.id)}</span></summary>
    <dl class="cm-facts">
      ${fact('ID', `<span class="cm-mono">${escapeHtml(road.id)}</span>`)}
      ${fact('名称 ID', `<span class="cm-mono">${escapeHtml(road.road.roadNameId ?? '—')}</span>`)}
      ${fact('采样点 / 节点', `${road.points.length} / ${road.controls.length}`)}
      ${fact('车行宽度', `${fmt(road.road.laneCount * road.road.laneWidth, 2)} m；含路肩 ${fmt(road.width, 2)} m`)}
      ${fact('行驶方向', TRAVEL_DIRECTION_LABEL[road.road.travelDirection])}
      ${fact('高程模式', road.road.elevationMode ?? 'ground')}
      ${fact('高程范围', `${fmt(minY)} … ${fmt(maxY)} m`)}
      ${fact('结构', escapeHtml(road.structureLabel))}
      ${fact('片区', escapeHtml(road.road.district ?? '—'))}
      ${fact('路口端点', `${escapeHtml(road.startJunctionId ?? '—')} / ${escapeHtml(road.endJunctionId ?? '—')}`)}
      ${fact('沿线标志', `${signs.length} 个`)}
    </dl>
    ${connections.length ? `<p class="cm-hint">路口：${connections.map(junction => `<button data-action="select-junction" data-id="${escapeHtml(junction.junction.id)}">${escapeHtml(junction.junction.id)}</button>`).join('、')}</p>` : ''}
    ${links.length ? `<p class="cm-hint">规划连接：${links.map(link => `<button data-action="delete-link" data-id="${escapeHtml(link.id)}">${escapeHtml(link.id)} ×</button>`).join(' ')}</p>` : ''}
    <div class="cm-actions"><button data-action="road-restore" data-road-id="${escapeHtml(road.id)}" ${Object.keys(view.scenario.edits.roads).includes(road.id) ? '' : 'disabled'}>还原此路段修改</button><button class="danger" data-action="road-delete" data-road-id="${escapeHtml(road.id)}">规划删除</button></div>
  </details>`;
}

function chainCard(view: InspectorView, road: RoadView): string {
  if (!view.chain || view.chain.roadIds.length <= 1) return '';
  return `<section class="cm-card cm-chain"><h3>整条道路 · ${view.chain.roadIds.length} 段</h3><p class="cm-hint">${escapeHtml(view.chain.name)} · 总长 ${fmt(view.chain.totalLength)} m</p><div class="cm-actions"><button data-action="road-chain" data-road-id="${escapeHtml(road.id)}">高亮整条道路</button></div></section>`;
}

function roadInspector(view: InspectorView, roadId: string): string {
  const road = view.projection.roadById.get(roadId);
  if (!road) {
    const deleted = view.projection.deletedRoads.find(item => item.id === roadId);
    if (!deleted) return `<p class="cm-empty-inspector">道路 ${escapeHtml(roadId)} 不在当前视图中。</p>`;
    return `<h1>${escapeHtml(deleted.name || '(未命名道路)')}</h1><p class="cm-subtitle cm-mono">${escapeHtml(roadId)}</p><div class="cm-chips">${chip('规划删除', 'red')}</div><p class="cm-hint">原始地图未修改。</p><div class="cm-actions"><button data-action="road-restore" data-road-id="${escapeHtml(roadId)}">取消规划删除</button></div>`;
  }
  const edit = view.scenario.edits.roads[roadId];
  const planned = view.scenario.edits.addedRoads.find(item => item.id === roadId);
  return `
    <h1>${escapeHtml(road.name || '(未命名道路)')}</h1>
    <p class="cm-subtitle cm-mono">${escapeHtml(roadId)}</p>
    <div class="cm-chips">
      ${chip(ROAD_FUNCTION_LABEL[road.fn], 'blue')}${chip(ROAD_TYPE_LABEL[road.road.type ?? 'unset'])}
      ${chip(STATUS_LABEL[road.status] ?? road.status, road.status === 'added' ? 'green' : road.status === 'modified' ? 'hot' : '')}
      ${planned ? chip(planned.geometryStatus === 'draft' ? '草案' : '定稿', planned.geometryStatus === 'draft' ? 'hot' : 'green') : ''}
    </div>
    ${corridorCard(view)}
    ${quickRoadForm(view, road)}
    ${nearbyEndpointsCard(view)}
    ${nodeCard(view, road)}
    ${crossingsFor(view, roadId)}
    ${elevationCard(road)}
    ${chainCard(view, road)}
    ${edit?.intent || planned?.intent ? `<p class="cm-hint">设计意图：${escapeHtml(planned?.intent ?? edit?.intent)}</p>` : ''}
    ${roadAdvanced(view, road)}
  `;
}

function signalInspector(view: InspectorView, signalId: string): string {
  const signal = view.projection.signalById.get(signalId);
  if (!signal) return `<p class="cm-empty-inspector">信号灯 ${escapeHtml(signalId)} 不存在。</p>`;
  const deleted = signal.status === 'deleted';
  return `<h1>信号灯</h1><p class="cm-subtitle">${escapeHtml(signal.roadName)} · ${signal.port.toUpperCase()} 进口</p>
    <div class="cm-chips">${chip(signal.source === 'added' ? '规划新增' : '路口派生', signal.source === 'added' ? 'green' : '')}${deleted ? chip('已移除', 'red') : ''}</div>
    <p class="cm-hint">拖动圆点移动位置，拖动黄色手柄旋转朝向；也可在下方精确输入。</p>
    ${deleted ? `<div class="cm-actions"><button data-action="signal-restore" data-id="${escapeHtml(signalId)}">恢复信号灯</button></div>` : `
    <form class="cm-card" data-form="signal-quick" data-id="${escapeHtml(signalId)}" data-source="${signal.source}">
      <div class="cm-form">
        <label>X</label><input name="x" type="number" step="0.1" value="${fmt(signal.position.x)}">
        <label>Z</label><input name="z" type="number" step="0.1" value="${fmt(signal.position.z)}">
        <label>Y</label><input name="y" type="number" step="0.1" value="${fmt(signal.position.y ?? 0)}">
        <label>朝向</label><input name="heading" type="number" step="1" value="${fmt(signal.heading * 180 / Math.PI)}">
        <label>灯头高</label><input name="headHeight" type="number" step="0.1" min="0" max="20" value="${signal.headHeight !== undefined ? fmt(signal.headHeight) : ''}">
        <label>车道数</label><input name="laneCount" type="number" min="0" max="12" value="${signal.laneCount}">
        ${signal.source === 'added' ? `<label>路口</label><input name="junctionId" value="${escapeHtml(signal.junctionId)}"><label>进口</label><select name="port">${Object.entries(PORT_LABEL).map(([port, label]) => `<option value="${port}" ${signal.port === port ? 'selected' : ''}>${label}</option>`).join('')}</select>` : ''}
      </div>
      <div class="cm-actions"><button class="primary" type="submit">应用</button><button type="button" data-action="signal-relocate" data-id="${escapeHtml(signalId)}">地图定位</button><button type="button" class="danger" data-action="signal-delete" data-id="${escapeHtml(signalId)}">移除</button></div>
    </form>
    <details class="cm-card cm-advanced"><summary>完整信号数据</summary><dl class="cm-facts">
      ${fact('ID', `<span class="cm-mono">${escapeHtml(signal.id)}</span>`)}
      ${fact('路口', `<button data-action="select-junction" data-id="${escapeHtml(signal.junctionId)}">${escapeHtml(signal.junctionId)}</button>`)}
      ${fact('控制方向', signal.controlAxis === 'north-south' ? '南北向' : '东西向')}
      ${fact('车道功能', signal.movements.length ? signal.movements.map(item => LANE_MOVEMENT_LABEL[item]).join(' / ') : '—')}
      ${fact('位置来源', signal.derived ? '自动派生' : '覆盖/新增')}
      ${fact('停止线', signal.stopLine?.enabled ? `宽 ${fmt(signal.stopLine.width)} m` : '未提供')}
    </dl></details>`}
  `;
}

function signInspector(view: InspectorView, signId: string): string {
  const sign = view.projection.signById.get(signId);
  if (!sign) return `<p class="cm-empty-inspector">交通标志 ${escapeHtml(signId)} 不存在。</p>`;
  const deleted = sign.status === 'deleted';
  return `<h1>${escapeHtml(SIGN_TYPE_LABEL[sign.sign.type])}</h1><p class="cm-subtitle">${escapeHtml(sign.contentText)}</p>
    <div class="cm-chips">${chip(SIGN_TEMPLATE_LABEL[sign.sign.template], 'blue')}${chip(sign.source === 'added' ? '规划新增' : '原始', sign.source === 'added' ? 'green' : '')}${deleted ? chip('已移除', 'red') : ''}</div>
    ${deleted ? `<div class="cm-actions"><button data-action="sign-restore" data-id="${escapeHtml(signId)}">恢复标志</button></div>` : `
    <form class="cm-card" data-form="sign-quick" data-id="${escapeHtml(signId)}" data-source="${sign.source}">
      <div class="cm-form">
        <label>类型</label><select name="type">${Object.entries(SIGN_TYPE_LABEL).map(([value, label]) => `<option value="${value}" ${sign.sign.type === value ? 'selected' : ''}>${label}</option>`).join('')}</select>
        <label>模板</label><select name="template">${Object.entries(SIGN_TEMPLATE_LABEL).map(([value, label]) => `<option value="${value}" ${sign.sign.template === value ? 'selected' : ''}>${label}</option>`).join('')}</select>
        <label>文字</label><input name="text" value="${escapeHtml(sign.edit?.text ?? '')}" placeholder="留空沿用类型">
        <label>限速</label><input name="speedLimitKmh" type="number" step="5" min="5" max="200" value="${sign.sign.speedLimitKmh ?? ''}">
        <label>X</label><input name="x" type="number" step="0.1" value="${fmt(sign.position.x)}">
        <label>Z</label><input name="z" type="number" step="0.1" value="${fmt(sign.position.z)}">
        <label>朝向</label><input name="heading" type="number" step="1" value="${fmt(sign.heading * 180 / Math.PI)}">
      </div>
      <div class="cm-actions"><button class="primary" type="submit">应用</button><button type="button" data-action="sign-relocate" data-id="${escapeHtml(signId)}">地图定位</button><button type="button" class="danger" data-action="sign-delete" data-id="${escapeHtml(signId)}">移除</button></div>
    </form>`}
  `;
}

function streetlightInspector(view: InspectorView, lightId: string): string {
  const light = view.projection.streetlightById.get(lightId);
  if (!light) return `<p class="cm-empty-inspector">路灯 ${escapeHtml(lightId)} 不存在。</p>`;
  return `<h1>规划路灯</h1><p class="cm-subtitle cm-mono">${escapeHtml(lightId)}</p>
    <div class="cm-chips">${chip('规划对象', 'green')}</div>
    <p class="cm-hint">原始地图路灯为只读对象；这是独立规划路灯，不会伪装成正式数据。</p>
    <form class="cm-card" data-form="streetlight-quick" data-id="${escapeHtml(lightId)}">
      <div class="cm-form">
        <label>X</label><input name="x" type="number" step="0.1" value="${fmt(light.position.x)}">
        <label>Z</label><input name="z" type="number" step="0.1" value="${fmt(light.position.z)}">
        <label>Y</label><input name="y" type="number" step="0.1" value="${fmt(light.position.y ?? 0)}">
        <label>朝向</label><input name="heading" type="number" step="1" value="${fmt(light.heading * 180 / Math.PI)}">
        <label>高度</label><input name="height" type="number" step="0.5" min="3" max="20" value="${light.height ?? 8}">
        <label>关联道路</label><input name="roadId" value="${escapeHtml(light.roadId ?? '')}">
      </div>
      <div class="cm-actions"><button class="primary" type="submit">应用</button><button type="button" class="danger" data-action="streetlight-delete" data-id="${escapeHtml(lightId)}">删除</button></div>
    </form>`;
}

function markingInspector(view: InspectorView, markingId: string): string {
  const marking = view.projection.markingById.get(markingId);
  if (!marking) return `<p class="cm-empty-inspector">标线 ${escapeHtml(markingId)} 不存在。</p>`;
  return `<h1>规划标线</h1><p class="cm-subtitle cm-mono">${escapeHtml(markingId)}</p>
    <div class="cm-chips">${chip('规划对象', 'green')}</div>
    <form class="cm-card" data-form="marking-quick" data-id="${escapeHtml(markingId)}">
      <div class="cm-form">
        <label>类型</label><select name="kind">${(['lane-line', 'stop-line', 'arrow', 'crosswalk'] as const).map(kind => `<option value="${kind}" ${marking.kind === kind ? 'selected' : ''}>${kind === 'lane-line' ? '车道线' : kind === 'stop-line' ? '停止线' : kind === 'arrow' ? '导向箭头' : '人行横道'}</option>`).join('')}</select>
        <label>X</label><input name="x" type="number" step="0.1" value="${fmt(marking.position.x)}">
        <label>Z</label><input name="z" type="number" step="0.1" value="${fmt(marking.position.z)}">
        <label>Y</label><input name="y" type="number" step="0.1" value="${fmt(marking.position.y ?? 0)}">
        <label>朝向</label><input name="heading" type="number" step="1" value="${fmt(marking.heading * 180 / Math.PI)}">
        <label>长度</label><input name="length" type="number" step="0.5" min="0.5" max="100" value="${fmt(marking.length)}">
        <label>宽度</label><input name="width" type="number" step="0.1" min="0.1" max="20" value="${marking.width ?? 0.2}">
        <label>关联道路</label><input name="roadId" value="${escapeHtml(marking.roadId ?? '')}">
      </div>
      <div class="cm-actions"><button class="primary" type="submit">应用</button><button type="button" class="danger" data-action="marking-delete" data-id="${escapeHtml(markingId)}">删除</button></div>
    </form>`;
}

function crossingInspector(view: InspectorView, crossingId: string): string {
  const crossing = view.projection.crossingById.get(crossingId);
  if (!crossing) return `<p class="cm-empty-inspector">交叉意图 ${escapeHtml(crossingId)} 不存在。</p>`;
  return `<h1>交叉关系</h1><p class="cm-subtitle">${escapeHtml(crossing.otherRoadName ?? crossing.otherRoadId ?? '')}</p>${crossingCard(crossing)}<div class="cm-actions"><button class="danger" data-action="crossing-delete" data-id="${escapeHtml(crossing.id)}">删除交叉意图</button></div>`;
}

function junctionInspector(view: InspectorView, junctionId: string): string {
  const junction = view.projection.junctionById.get(junctionId);
  if (!junction) return `<p class="cm-empty-inspector">路口 ${escapeHtml(junctionId)} 不存在。</p>`;
  const item = junction.junction;
  return `<h1>路口 ${escapeHtml(item.id)}</h1><p class="cm-subtitle">${JUNCTION_TYPE_LABEL[item.type]} · ${item.signalized ? '信号控制' : '无信号'}</p>
    <div class="cm-chips">${chip(`${junction.connections.length} 个进口`)}${chip(`高程 ${fmt(item.position.y ?? 0)} m`)}</div>
    <section class="cm-card"><h3>连接道路</h3>${junction.connections.map(connection => `<p><button data-action="select-road" data-road-id="${escapeHtml(connection.roadId)}">${escapeHtml(view.projection.roadById.get(connection.roadId)?.name || connection.name)}</button> · ${PORT_LABEL[connection.port]}进口</p>`).join('')}</section>
    <div class="cm-actions"><button class="danger" data-action="junction-delete" data-id="${escapeHtml(item.id)}">规划删除路口</button><span class="cm-hint">删除只写入规划层，Ctrl+Z 可撤销</span></div>
    <details class="cm-card cm-advanced"><summary>完整路口数据</summary><dl class="cm-facts">${fact('位置', `${fmt(item.position.x)}, ${fmt(item.position.z)}`)}${fact('旋转', deg(item.rotation))}${fact('铺装点', String(junction.outline.length))}${fact('信号周期', item.signals ? `直行 ${item.signals.throughGreenSeconds ?? 22}s / 左转 ${item.signals.leftGreenSeconds ?? 8}s` : '—')}</dl></details>`;
}

function annotationInspector(view: InspectorView, annotationId: string): string {
  const annotation = view.scenario.annotations.find(item => item.id === annotationId);
  if (!annotation) return `<p class="cm-empty-inspector">批注不存在。</p>`;
  return `<h1>${annotation.kind === 'region' ? '区域批注' : '文字批注'}</h1><p class="cm-subtitle cm-mono">${escapeHtml(annotation.id)}</p>
    <form class="cm-card" data-form="annotation-edit" data-id="${escapeHtml(annotation.id)}">
      <div class="cm-form"><label>标题</label><input name="text" value="${escapeHtml(annotation.text)}"><label class="cm-span">设计意图</label><textarea class="cm-span" name="intent">${escapeHtml(annotation.intent)}</textarea></div>
      <div class="cm-actions"><button class="primary" type="submit">保存</button><button type="button" class="danger" data-action="annotation-delete" data-id="${escapeHtml(annotation.id)}">删除</button></div>
    </form>`;
}

function defaultInspector(view: InspectorView): string {
  const stats = view.projection.stats;
  const issues = view.validation.issues.slice(0, 8);
  const toolHint = view.tool === 'road' ? `已放置 ${view.draft?.count ?? 0} 个节点${view.draft?.snapLabel ? ` · ${view.draft.snapLabel}` : ''}。单击=折点/平滑点，拖动=曲线点，C 切换单击类型，双击/Enter 完成。` : view.tool === 'nodes' ? '先选中道路，再拖动圆形/方形节点；点击线段插入节点。' : view.tool === 'facility' ? `点击地图新建${view.facilityKind === 'signal' ? '信号灯' : view.facilityKind === 'streetlight' ? '路灯' : '交通标志'}。` : view.tool === 'marking' ? '点击地图放置规划标线，右侧调整类型、长度和朝向。' : '左键拖动框选；Shift 加选；右键/中键拖动平移；滚轮缩放。';
  return `
    ${view.probe && view.probe.roads.length > 1 ? `<section class="cm-card cm-crossings"><h3>重叠道路 ${view.probe.roads.length}</h3>${view.probe.roads.map(item => { const road = view.projection.roadById.get(item.roadId); return `<div class="cm-overlap-row"><span class="cm-level">L${item.levelIndex}</span><div><strong>${escapeHtml(road?.name || item.roadId)}</strong><small>${escapeHtml(ROAD_FUNCTION_LABEL[road?.fn ?? 'local'])} · ${fmt(item.y)} m · ${escapeHtml(item.levelTag)}</small></div><button data-action="select-road" data-road-id="${escapeHtml(item.roadId)}">选择</button></div>`; }).join('')}</section>` : ''}
    <h1>${escapeHtml(view.scenario.name)}</h1>
    <p class="cm-subtitle">${escapeHtml(view.base.meta.name)} · v${view.base.meta.version}</p>
    <div class="cm-chips">${chip(`道路 ${stats.plannedRoads}`)}${chip(`新增 ${stats.roadsAdded}`, 'green')}${chip(`修改 ${stats.roadsModified}`, 'hot')}${chip(`删除 ${stats.roadsDeleted}`, 'red')}${chip(`标线 ${stats.markings}`)}</div>
    <section class="cm-card cm-tool-help"><h3>当前工具</h3><p>${escapeHtml(toolHint)}</p></section>
    <section class="cm-card"><h3>常用操作</h3><div class="cm-shortcut-grid">
      <span><kbd>V</kbd> 选择</span><span><kbd>R</kbd> 画路</span><span><kbd>N</kbd> 节点</span><span><kbd>T</kbd> 命名</span><span><kbd>F</kbd> 设施</span><span><kbd>M</kbd> 标线</span><span>左键拖动 框选</span><span><kbd>Shift</kbd> 加选</span><span><kbd>Ctrl</kbd>+<kbd>A</kbd> 全选可见</span><span><kbd>Delete</kbd> 删除</span><span><kbd>Ctrl</kbd>+<kbd>Z</kbd> 撤销</span>
    </div></section>
    <details class="cm-card cm-advanced"><summary>方案与完整性 <span class="cm-summary-note">${view.validation.errorCount} 错 / ${view.validation.warningCount} 警</span></summary>
      <form data-form="scenario-meta"><div class="cm-form"><label>方案名</label><input name="name" value="${escapeHtml(view.scenario.name)}"><label class="cm-span">总体目标</label><textarea class="cm-span" name="description">${escapeHtml(view.scenario.description)}</textarea></div><div class="cm-actions"><button class="primary" type="submit">保存说明</button></div></form>
      ${issues.length ? issues.map(issue => `<div class="cm-issue ${issue.severity}"><b>${issue.severity === 'error' ? '错误' : issue.severity === 'warning' ? '警告' : '提示'}</b><span>${escapeHtml(issue.message)}</span></div>`).join('') : '<p class="cm-hint">完整性检查通过。</p>'}
      ${view.validation.issues.some(issue => issue.code === 'base.stale') ? '<div class="cm-actions"><button class="danger" data-action="rebind-base">重新绑定当前底图</button></div>' : ''}
    </details>
    <details class="cm-card cm-advanced"><summary>方案操作</summary><div class="cm-actions"><button data-action="scenario-new">新建方案</button><button data-action="scenario-copy">复制</button><button data-action="scenario-rename">重命名</button><button class="danger" data-action="scenario-delete">删除</button><button data-action="scenario-json">导出方案 JSON</button></div><label class="cm-file">导入方案<input type="file" id="cm-import" accept=".json,application/json"></label></details>
    ${view.lastExport ? `<section class="cm-card"><h3>最近导出</h3><p class="cm-hint">${escapeHtml(view.lastExport.message)}</p>${view.lastExport.directory ? `<p class="cm-mono">${escapeHtml(view.lastExport.directory)}</p>` : ''}</section>` : ''}
    <p class="cm-hint">高级数据、图层与方案管理都在折叠区；日常只需要地图和当前对象属性。</p>
  `;
}

function multiInspector(view: InspectorView): string {
  const items = view.multiSelection ?? [];
  const roads = items.filter(item => item.kind === 'road');
  const facilities = items.filter(item => item.kind !== 'road' && item.kind !== 'junction');
  const junctions = items.filter(item => item.kind === 'junction');
  const names = roads.slice(0, 10).map(item => view.projection.roadById.get(item.id)).filter((road): road is RoadView => !!road);
  return `<h1>已选择 ${items.length} 个对象</h1>
    <p class="cm-subtitle">框选选择 · Shift+框选可追加 · Delete 批量删除</p>
    <div class="cm-chips">${chip(`道路 ${roads.length}`, 'blue')}${chip(`设施 ${facilities.length}`)}${junctions.length ? chip(`路口 ${junctions.length}`) : ''}</div>
    ${names.length ? `<section class="cm-card"><h3>选中道路</h3>${names.map(road => `<div class="cm-overlap-row"><span class="cm-level">${escapeHtml(ROAD_FUNCTION_LABEL[road.fn].slice(0, 1))}</span><div><strong>${escapeHtml(road.name || '(未命名)')}</strong><small>${escapeHtml(road.id)} · ${road.road.speedLimit} km/h</small></div><button data-action="select-road" data-road-id="${escapeHtml(road.id)}">单独</button></div>`).join('')}${roads.length > names.length ? `<p class="cm-hint">另有 ${roads.length - names.length} 条道路…</p>` : ''}</section>` : ''}
    ${roads.length ? `<form class="cm-card" data-form="multi-road"><h3>批量道路属性（${roads.length} 条）</h3><div class="cm-form">
      <label>限速</label><input name="speedLimit" type="number" min="5" max="200" step="5" placeholder="保持不变">
      <label>车道宽</label><input name="laneWidth" type="number" min="2" max="6" step="0.05" placeholder="保持不变">
      <label>车道数</label><input name="laneCount" type="number" min="1" max="6" step="1" placeholder="保持不变">
    </div><div class="cm-actions"><button class="primary" type="submit">批量应用</button></div><p class="cm-hint">车道数会按每条道路的类型自动校正；匝道保持单车道。</p></form>` : ''}
    <div class="cm-actions"><button class="danger" data-action="multi-delete">删除选中的规划对象</button><button data-action="multi-clear">取消选择</button><button data-action="focus-multi">缩放至选中</button></div>
    <p class="cm-hint">删除原始道路/路口只写入规划删除层，不会修改正式地图；Ctrl+Z 可撤销。</p>`;
}

function namingInspector(view: InspectorView): string {
  const naming = view.naming!;
  const steps = naming.path.steps;
  const roadNames = steps.map(step => view.projection.roadById.get(step.roadId)?.name || step.roadId);
  return `<h1>调整道路命名范围</h1>
    <p class="cm-subtitle">当前名称：${escapeHtml(naming.originalName)} · 拖动绿色路径两端和锚点</p>
    <div class="cm-chips">${chip(`${steps.length} 个路段`, 'green')}${chip(`${fmt(naming.length, 0)} m`)}${chip(`${naming.path.anchors.length} 个锚点`)}</div>
    ${naming.invalid ? '<p class="cm-hint" style="color:#fca5a5">当前拖动位置无法沿道路连接到达，已保留上一条有效路径。</p>' : ''}
    <form class="cm-card" data-form="naming-apply">
      <h3>整条路的名称</h3>
      <input name="name" value="${escapeHtml(naming.name)}" placeholder="例如：承景大道东段">
      <div class="cm-actions"><button class="primary" type="submit">应用命名范围</button><button type="button" data-action="naming-cancel">取消</button></div>
      <p class="cm-hint">只改名称和覆盖范围；不改道路几何、限速、车道或连接关系。</p>
    </form>
    <section class="cm-card">
      <h3>命名范围</h3>
      <div class="cm-facts">
        ${fact('起点', `${escapeHtml(view.projection.roadById.get(naming.path.start.roadId)?.name || naming.path.start.roadId)} · ${Math.round(naming.path.start.offset * 100)}%`)}
        ${fact('终点', `${escapeHtml(view.projection.roadById.get(naming.path.end.roadId)?.name || naming.path.end.roadId)} · ${Math.round(naming.path.end.offset * 100)}%`)}
      </div>
    </section>
    <section class="cm-card">
      <h3>经过的道路 <span class="cm-summary-note">${steps.length} 段</span></h3>
      ${steps.map((step, index) => `<div class="cm-overlap-row"><span class="cm-level">${index + 1}</span><div><strong>${escapeHtml(roadNames[index]!)}</strong><small>${escapeHtml(step.roadId)} · ${step.direction === 'forward' ? '正向' : '反向'}</small></div><span class="cm-hint">${Math.round(Math.abs(step.endOffset - step.startOffset) * 100)}%</span></div>`).join('')}
    </section>
    <section class="cm-card">
      <h3>中间锚点 ${naming.path.anchors.length ? chip(String(naming.path.anchors.length), 'hot') : ''}</h3>
      ${naming.path.anchors.length ? naming.path.anchors.map((anchor, index) => `<div class="cm-overlap-row"><span class="cm-level">${index + 1}</span><div><strong>${escapeHtml(view.projection.roadById.get(anchor.roadId)?.name || anchor.roadId)}</strong><small>${escapeHtml(anchor.roadId)} · ${Math.round(anchor.offset * 100)}%</small></div><button class="danger" data-action="naming-anchor-delete" data-index="${index}">删除</button></div>`).join('') : '<p class="cm-hint">点击绿色路径可加锚点；把锚点拖到目标支路，可指定路口必须经过哪条路。</p>'}
    </section>
    ${naming.branches ? `<section class="cm-card cm-crossings"><h3>路口分支提示</h3><p class="cm-hint">路径经过 ${naming.branches} 个多分支路口，当前已按连接关系选择其中一条。若要选其他分支，拖动端点靠近目标道路，或在目标路段上添加锚点。</p></section>` : ''}
    <p class="cm-hint">起点/终点圆点可在路网内拖动；绿色路径只沿真实 roadLink / 路口连接延伸，不会跨过不相连道路。</p>`;
}

export function buildInspectorHtml(view: InspectorView): string {
  if (view.naming) return namingInspector(view);
  const selection = view.selection;
  if (view.multiSelection && view.multiSelection.length > 1) return multiInspector(view);
  if (!selection) return defaultInspector(view);
  if (selection.kind === 'road') return roadInspector(view, selection.id);
  if (selection.kind === 'junction') return junctionInspector(view, selection.id);
  if (selection.kind === 'signal') return signalInspector(view, selection.id);
  if (selection.kind === 'sign') return signInspector(view, selection.id);
  if (selection.kind === 'streetlight') return streetlightInspector(view, selection.id);
  if (selection.kind === 'marking') return markingInspector(view, selection.id);
  if (selection.kind === 'crossing') return crossingInspector(view, selection.id);
  if (selection.kind === 'annotation') return annotationInspector(view, selection.id);
  return defaultInspector(view);
}
