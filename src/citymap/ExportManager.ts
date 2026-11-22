import type { CityIntersection, CityPoint, CityRoad } from '../world/city/CityMapData';
import { findUnrecognizedFields } from './PlanningLayer';
import { buildPreviewSvg } from './SvgExport';
import { buildCorridorModel } from './CorridorBuilder';
import { downloadEngineeringPackage } from '../cityengineering/Archive';
import {
  ROAD_FUNCTION_LABEL, ROAD_TYPE_LABEL, SIGN_TEMPLATE_LABEL, SIGN_TYPE_LABEL, TRAVEL_DIRECTION_LABEL,
  type BaseMapModel, type ChangeSet, type ObjectChange, type Projection, type ValidationReport,
} from './types';

export const EXPORT_FORMAT = 'driverschool.citymap.planning-package';
export const EXPORT_FORMAT_VERSION = 1;
export const STUDIO_VERSION = '0.1.0-citymap';

export interface ExportFileMap { [name: string]: string }
export interface ExportPackage {
  directory: string;
  files: ExportFileMap;
  manifest: Record<string, unknown>;
}

export interface BuildExportOptions {
  exportedAt?: string;
  studioVersion?: string;
  /** Include the undigested validation report in the manifest. */
  validation: ValidationReport;
}

const REQUIRED_FILES = ['preview.svg', 'planned-map.json', 'changes.json', 'instructions.md', 'manifest.json'] as const;

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function slug(value: string): string {
  const cleaned = value.normalize('NFKC').replace(/[^\p{Script=Han}\p{Letter}\p{Number}_-]+/gu, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return cleaned.slice(0, 40) || 'scenario';
}

function timestampSlug(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** Export keeps authored coordinates unchanged; rounding can collapse a
 * near-threshold segment below the CityMap validation minimum. */
function roundPoint(point: CityPoint): CityPoint {
  return { ...point };
}

function planRoad(view: Projection['roads'][number]): CityRoad {
  const road = view.road;
  return { ...road, centerline: road.centerline.map(roundPoint) };
}

function plannedIntersections(projection: Projection, roadIds: Set<string>, deletedJunctions: Set<string>): CityIntersection[] {
  return projection.junctions.map(j => j.junction)
    .filter(junction => !deletedJunctions.has(junction.id))
    .map(junction => {
      const connections = junction.connections.filter(connection => roadIds.has(connection.roadId));
      return connections.length === junction.connections.length ? junction : { ...junction, connections };
    });
}

function buildPlannedMap(base: BaseMapModel, projection: Projection): { map: Record<string, unknown>; notes: string[] } {
  const notes: string[] = [];
  const roads = projection.roads.map(planRoad);
  const corridorModel = buildCorridorModel(base, projection);
  const roadIds = new Set(roads.map(road => road.id));
  const deletedJunctions = new Set(projection.scenario.edits.deletedJunctions ?? []);
  const intersections = plannedIntersections(projection, roadIds, deletedJunctions);
  if (deletedJunctions.size) notes.push(`${deletedJunctions.size} 个原始路口在规划中删除；原地图路口与道路数据未修改。`);
  const baseLinks = (base.map.roadLinks ?? []).filter(link => !projection.scenario.edits.deletedLinks?.includes(link.id) && roadIds.has(link.from.roadId) && roadIds.has(link.to.roadId));
  const plannedLinks = projection.scenario.edits.links
    .filter(link => roadIds.has(link.from.roadId) && roadIds.has(link.to.roadId))
    .map(link => ({ id: link.id, from: link.from, to: link.to }));
  const links = [...baseLinks, ...plannedLinks];
  const signs = projection.signs.filter(sign => sign.status !== 'deleted').map(sign => ({ ...sign.sign, position: roundPoint(sign.position), heading: sign.heading }));
  const deletedRoadIds = projection.deletedRoads.map(road => road.id);
  const modifiedRoadIds = projection.roads.filter(road => road.status === 'modified').map(road => road.id);
  const addedRoadIds = projection.roads.filter(road => road.status === 'added').map(road => road.id);
  const roadPlanning: Record<string, unknown> = {};
  for (const road of projection.roads) {
    if (road.status === 'unchanged') continue;
    roadPlanning[road.id] = {
      status: road.status, intent: road.intent, changedFields: road.changedFields,
      geometryStatus: road.geometryStatus ?? (road.geometryChanged ? 'authored' : undefined),
      controls: road.controls.map(roundPoint), nodeModes: road.nodeModes, curveStrength: road.curveStrength,
      snaps: road.snaps ?? [],
    };
  }
  const points: CityPoint[] = [];
  for (const road of roads) points.push(...road.centerline);
  const bounds = { ...base.map.bounds };
  for (const point of points) {
    if (point.x < bounds.minX) bounds.minX = point.x;
    if (point.x > bounds.maxX) bounds.maxX = point.x;
    if (point.z < bounds.minZ) bounds.minZ = point.z;
    if (point.z > bounds.maxZ) bounds.maxZ = point.z;
  }
  const signText: Record<string, string> = {};
  for (const sign of projection.signs) if (sign.edit?.text) signText[sign.id] = sign.edit.text;
  const addedSignById = new Map(projection.scenario.edits.addedSigns.map(sign => [sign.id, sign]));
  for (const sign of projection.signs) {
    const added = addedSignById.get(sign.id);
    if (added?.text) signText[sign.id] = added.text;
  }
  const activeSigns = projection.signs.filter(sign => sign.status !== 'deleted');
  const signals = projection.signals.filter(signal => signal.status !== 'deleted').map(signal => ({
    id: signal.id, junctionId: signal.junctionId || undefined, roadId: signal.roadId || undefined, port: signal.port,
    position: roundPoint(signal.position), heading: signal.heading, headHeight: signal.headHeight,
    controlAxis: signal.controlAxis, laneCount: signal.laneCount, movements: signal.movements,
    source: signal.source, status: signal.status, planId: signal.planId,
  }));
  const facilitySigns = activeSigns.map(sign => ({
    id: sign.id, status: sign.status, source: sign.source, roadId: sign.roadId, type: sign.sign.type,
    template: sign.sign.template, size: sign.sign.size, position: roundPoint(sign.position),
    heading: sign.heading, text: sign.contentText, contentError: sign.contentError, planId: sign.planId,
  }));
  const streetlights = projection.streetlights.map(light => ({
    id: light.id, position: roundPoint(light.position), heading: light.heading, height: light.height ?? 8,
    roadId: light.roadId, intent: light.intent, source: 'planning',
  }));
  const existingStreetlights = projection.baseStreetlights.map(light => ({
    id: light.id, prefabId: light.prefabId, position: roundPoint(light.position), rotation: light.rotation, source: 'authored', label: light.label,
  }));
  const markings = projection.markings.map(marking => ({
    id: marking.id, kind: marking.kind, position: roundPoint(marking.position), heading: marking.heading,
    length: marking.length, width: marking.width, roadId: marking.roadId, intent: marking.intent, source: 'planning',
  }));
  const crossings = projection.crossings.map(crossing => ({
    id: crossing.id, point: roundPoint(crossing.point), y: crossing.y, roadId: crossing.roadId,
    otherRoadId: crossing.otherRoadId, otherRoadName: crossing.otherRoadName, mode: crossing.mode, intent: crossing.intent,
    requiresAgent: crossing.mode !== 'grade-separated',
  }));
  const map: Record<string, unknown> = {
    format: `${EXPORT_FORMAT}.planned-map`,
    formatVersion: EXPORT_FORMAT_VERSION,
    baseMap: base.meta,
    id: projection.scenario.id,
    name: `${base.meta.name} · ${projection.scenario.name}`,
    version: base.meta.version,
    schemaVersion: 2,
    sectorSize: base.map.sectorSize,
    bounds,
    roadNames: Object.fromEntries(Object.entries({ ...base.map.roadNames, ...projection.scenario.edits.roadNames }).filter(([id]) => !projection.scenario.edits.deletedRoadNames?.includes(id))),
    roads,
    intersections,
    objects: [...new Map([...base.map.objects.filter(o => !projection.scenario.edits.deletedObjects?.includes(o.id)), ...Object.values(projection.scenario.edits.objects ?? {})].map(o => [o.id, o])).values()],
    roadLinks: links,
    connectionPorts: [...new Map([...(base.map.connectionPorts ?? []).filter(p => !projection.scenario.edits.deletedPorts?.includes(p.id)), ...Object.values(projection.scenario.edits.ports ?? {})].map(p => [p.id, p])).values()].filter(port => roadIds.has(port.endpoint.roadId)),
    signs,
    environment: base.map.environment,
    trafficFacilities: {
      signals, signs: facilitySigns,
      streetlights: [...existingStreetlights, ...streetlights],
      plannedStreetlights: streetlights,
      markings,
      crossings,
    },
    planning: {
      scenarioId: projection.scenario.id,
      scenarioName: projection.scenario.name,
      baseMapId: base.map.id,
      baseMapSha256: base.meta.sha256,
      addedRoadIds, modifiedRoadIds, deletedRoadIds,
      deletedJunctionIds: [...deletedJunctions],
      nameGroups: projection.scenario.edits.nameGroups ?? [],
      nameRanges: (projection.scenario.edits.nameGroups ?? []).flatMap(group =>
        group.path?.steps.map(step => ({
          nameGroupId: group.id, name: group.name, roadId: step.roadId, direction: step.direction,
          startOffset: step.startOffset, endOffset: step.endOffset,
        })) ?? []),
      corridors: corridorModel.corridors,
      corridorStats: corridorModel.stats,
      corridorIssues: corridorModel.issues,
      corridorBreaks: projection.scenario.edits.corridorBreaks ?? [],
      addedSignIds: projection.signs.filter(sign => sign.status === 'added').map(sign => sign.id),
      modifiedSignIds: projection.signs.filter(sign => sign.status === 'modified').map(sign => sign.id),
      deletedSignIds: projection.signs.filter(sign => sign.status === 'deleted').map(sign => sign.id),
      addedSignalIds: projection.signals.filter(signal => signal.status === 'added').map(signal => signal.id),
      modifiedSignalIds: projection.signals.filter(signal => signal.status === 'modified').map(signal => signal.id),
      deletedSignalIds: projection.signals.filter(signal => signal.status === 'deleted').map(signal => signal.id),
      addedLinkIds: projection.scenario.edits.links.map(link => link.id),
      crossings,
      markings,
      streetlights,
      roads: roadPlanning,
      signText,
      annotations: projection.annotations,
      notes,
    },
  };
  return { map, notes };
}

function formatValue(value: unknown): string {
  if (value === undefined) return '（未设置）';
  if (value === null) return 'null';
  if (typeof value === 'string') return value || '（空字符串）';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function fieldTable(change: ObjectChange): string {
  if (!change.fields.length) return '';
  return [
    '| 字段 | 原始值 | 规划值 |',
    '| --- | --- | --- |',
    ...change.fields.map(field => `| \`${field.field}\` | ${escapeCell(formatValue(field.from))} | ${escapeCell(formatValue(field.to))} |`),
  ].join('\n');
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function roadSummaryLine(change: ObjectChange): string {
  const planned = change.planned as CityRoad | undefined;
  const original = change.original as CityRoad | undefined;
  const road = planned ?? original;
  if (!road) return change.id;
  return `\`${change.id}\`（${road.roadNameId ?? '未命名'} · ${ROAD_FUNCTION_LABEL[(road.roadClass ?? 'collector') as keyof typeof ROAD_FUNCTION_LABEL] ?? road.roadClass ?? '—'} · ${road.laneCount} 车道 · ${(road.laneCount * road.laneWidth).toFixed(1)} m）`;
}

function signalLine(change: ObjectChange): string {
  const planned = change.planned as { position?: CityPoint; heading?: number } | undefined;
  const original = change.original as { position?: CityPoint; heading?: number } | undefined;
  const target = planned ?? original;
  const position = target?.position;
  return `${change.label}${position ? ` → (${position.x.toFixed(1)}, ${(position.y ?? 0).toFixed(1)}, ${position.z.toFixed(1)})，朝向 ${(target?.heading ?? 0).toFixed(2)} rad` : ''}`;
}

function buildInstructions(base: BaseMapModel, projection: Projection, changes: ChangeSet, validation: ValidationReport, exportedAt: string): string {
  const scenario = projection.scenario;
  const lines: string[] = [];
  lines.push(`# ${base.meta.name} · ${scenario.name} 规划说明`);
  lines.push('');
  lines.push(`> 本文件由 DriverSchool CityMap Studio 生成，导出时间 ${exportedAt}，格式版本 ${EXPORT_FORMAT_VERSION}。`);
  lines.push('> 这是供 Codex 等代码 Agent 阅读并实施的结构化规划底图，不是可直接加载的正式游戏地图。**请不要修改 `src/world/regional/regional-main.json` 等原始地图文件**；正式实施应通过 `src/world/city/MapAPI.ts` 与 `pnpm map` CLI 完成。');
  lines.push('');
  lines.push('## 1. 底图与方案');
  lines.push('');
  lines.push('| 项目 | 值 |');
  lines.push('| --- | --- |');
  lines.push(`| 底图名称 | ${base.meta.name} |`);
  lines.push(`| 底图文件 | \`${base.meta.path}\` |`);
  lines.push(`| 底图版本 | ${base.meta.version} |`);
  lines.push(`| 底图 SHA-256 | \`${base.meta.sha256}\` |`);
  lines.push(`| 方案 ID | \`${scenario.id}\` |`);
  lines.push(`| 方案创建 | ${scenario.createdAt} |`);
  lines.push(`| 方案更新 | ${scenario.updatedAt} |`);
  lines.push(`| 数据规模 | ${projection.stats.plannedRoads} 条道路 / ${projection.junctions.length} 个路口 / ${projection.stats.signals} 个信号灯 / ${projection.stats.signs} 个交通标志 |`);
  lines.push('');
  lines.push('## 2. 本次规划的总体目标');
  lines.push('');
  lines.push(scenario.description.trim() || '（规划者未填写总体目标。请根据下方修改记录推断，并在实施前与规划者确认。）');
  lines.push('');
  lines.push('## 3. 修改概览');
  lines.push('');
  lines.push('| 类型 | 新增 | 修改 | 删除 |');
  lines.push('| --- | --- | --- | --- |');
  lines.push(`| 道路 | ${changes.summary.roadsAdded} | ${changes.summary.roadsModified} | ${changes.summary.roadsDeleted} |`);
  lines.push(`| 信号灯 | ${changes.summary.signalsAdded} | ${changes.summary.signalsModified} | ${changes.summary.signalsDeleted} |`);
  lines.push(`| 交通标志 | ${changes.summary.signsAdded} | ${changes.summary.signsModified} | ${changes.summary.signsDeleted} |`);
  lines.push(`| 连接关系 | ${changes.summary.linksAdded} | — | — |`);
  lines.push(`| 交叉关系 | ${changes.summary.crossingsAdded} | — | — |`);
  lines.push(`| 标线 / 路灯 | ${changes.summary.markingsAdded} / ${changes.summary.streetlightsAdded} | — | — |`);
  lines.push(`| 路口 | — | — | ${changes.summary.junctionsDeleted} |`);
  lines.push(`| 道路命名 | — | ${changes.summary.roadNamesModified} | — |`);
  lines.push(`| 规划批注 | ${changes.summary.annotations} | — | — |`);
  lines.push('');

  const must: string[] = [];
  const mayOptimize: string[] = [];
  const autonomous: string[] = [];
  for (const change of changes.roads) {
    const planned = change.planned as CityRoad | undefined;
    if (change.op === 'delete') must.push(`删除原道路 \`${change.id}\`（${roadSummaryLine(change)}），保留其原始数据用于对照。`);
    else if (change.op === 'add') {
      const view = projection.roadById.get(change.id);
      if (view?.geometryStatus === 'draft') mayOptimize.push(`新增道路 \`${change.id}\`（${planned?.displayName || '未命名'}）为草案走向：保持起终点、连接关系与车道规模，可在实施时精调线形与曲线。`);
      else must.push(`按给定控制点新增道路 \`${change.id}\`（${planned?.displayName || '未命名'}），保持车道数、宽度、限速、高程与连接关系。`);
    } else {
      must.push(`修改道路 \`${change.id}\`：${change.fields.map(field => `${field.field} ${formatValue(field.from)} → ${formatValue(field.to)}`).join('；') || '几何调整'}。`);
      if (change.geometry?.changed) must.push(`道路 \`${change.id}\` 几何变化：控制点 ${change.geometry.originalPointCount} → ${change.geometry.plannedPointCount}，移动节点 ${change.geometry.movedNodes.length} 个；应保持起终点与相邻路口/连接关系。`);
    }
  }
  for (const change of changes.junctions) {
    if (change.op === 'delete') must.push(`规划删除路口 \`${change.id}\`；正式地图中的路口数据保持原样，实施时再按变更包删除或改造。`);
  }
  for (const change of changes.roadNames) {
    const group = change.planned as { roadIds?: string[]; name?: string } | undefined;
    must.push(`整条道路统一命名：\`${change.label}\`，作用于 ${group?.roadIds?.length ?? 0} 个路段；各路段限速、车道、宽度和高程保持独立，不要因改名而合并几何。`);
  }
  for (const change of changes.signals) {
    if (change.op === 'delete') must.push(`移除信号灯 ${signalLine(change)}。`);
    else if (change.op === 'add') must.push(`新增信号灯 ${signalLine(change)}${projection.signalById.get(change.id)?.junctionId ? `，挂接路口 \`${projection.signalById.get(change.id)?.junctionId}\`` : '（独立设施，需确认所属路口）'}。`);
    else must.push(`调整信号灯 ${signalLine(change)}。`);
  }
  for (const change of changes.signs) {
    const view = projection.signById.get(change.id);
    if (change.op === 'delete') must.push(`移除交通标志 ${change.label}（\`${change.id}\`）。`);
    else if (change.op === 'add') {
      must.push(`新增交通标志 \`${change.id}\`（${SIGN_TYPE_LABEL[view?.sign.type ?? 'ROAD_NAME']} / ${SIGN_TEMPLATE_LABEL[view?.sign.template ?? 'single-post']}），位置 ${view ? `(${view.position.x.toFixed(1)}, ${(view.position.y ?? 0).toFixed(1)}, ${view.position.z.toFixed(1)})` : '见 changes.json'}。`);
      if (!view?.edit?.text) autonomous.push(`交通标志 \`${change.id}\` 的面板文字可由实施 Agent 按现有标志模板和道路名称自动生成。`);
    } else must.push(`调整交通标志 ${change.label}（\`${change.id}\`）：${change.fields.map(field => `${field.field}`).join('、')}。`);
  }
  for (const change of changes.links) {
    const from = change.related.linkFrom, to = change.related.linkTo;
    if (from && to) must.push(`建立连接：\`${from.roadId}:${from.end}\` ↔ \`${to.roadId}:${to.end}\`（两端的坐标必须一致；若不一致，按 changes.json 中的端点坐标修正）。`);
  }
  for (const annotation of changes.annotations) {
    must.push(`批注 \`${annotation.id}\`${annotation.target?.id ? `（对象 \`${annotation.target.id}\`）` : ''}：${annotation.text || annotation.intent || '见 annotate 数据'}。`);
  }
  if (!must.length) must.push('本次规划没有道路或设施级修改，仅包含批注或对照信息。');
  if (!mayOptimize.length) mayOptimize.push('没有标记为“可优化”的对象；所有修改均应按 changes.json 精确执行。');
  autonomous.push('新增草案道路的曲线细节、路口缘石半径与渠化，可在满足车道数、宽度、限速与连接关系的前提下由 Agent 参考现有 Road Styles / Presets 优化。');
  autonomous.push('若规划与原始地图的既有结构发生冲突，不得直接覆盖原始数据；应在 changes.json 中记录冲突并保留原始对象。');

  lines.push('## 4. 必须精确执行的修改');
  lines.push('');
  for (const item of must) lines.push(`- ${item}`);
  lines.push('');
  lines.push('## 5. 可以参考后自行优化的修改');
  lines.push('');
  for (const item of mayOptimize) lines.push(`- ${item}`);
  lines.push('');
  lines.push('## 6. 需要 Agent 自主判断的部分');
  lines.push('');
  for (const item of autonomous) lines.push(`- ${item}`);
  lines.push('');

  lines.push('## 7. 道路修改明细');
  lines.push('');
  if (!changes.roads.length) lines.push('无道路修改。');
  for (const change of changes.roads) {
    lines.push(`### ${change.op === 'add' ? '新增' : change.op === 'delete' ? '删除' : '修改'} · \`${change.id}\``);
    lines.push('');
    lines.push(`- 名称：${(change.planned as CityRoad | undefined)?.displayName || (change.planned as CityRoad | undefined)?.roadNameId || (change.original as CityRoad | undefined)?.roadNameId || '未命名'}`);
    if (change.intent) lines.push(`- 设计意图：${change.intent}`);
    if (change.op !== 'delete' && change.planned) {
      const road = change.planned as CityRoad;
      lines.push(`- 道路类型：${ROAD_TYPE_LABEL[road.type ?? 'unset']}；等级：${ROAD_FUNCTION_LABEL[(road.roadClass ?? 'collector') as keyof typeof ROAD_FUNCTION_LABEL] ?? road.roadClass ?? '—'}；方向：${TRAVEL_DIRECTION_LABEL[road.travelDirection]}`);
      lines.push(`- 车道：${road.laneCount} × ${road.laneWidth} m；限速：${road.speedLimit} km/h；高程模式：${road.elevationMode ?? 'ground'}${road.elevation !== undefined ? `，高程 ${road.elevation} m` : ''}`);
      const first = road.centerline[0], last = road.centerline.at(-1);
      if (first && last) lines.push(`- 起终点：(${first.x.toFixed(1)}, ${(first.y ?? 0).toFixed(1)}, ${first.z.toFixed(1)}) → (${last.x.toFixed(1)}, ${(last.y ?? 0).toFixed(1)}, ${last.z.toFixed(1)})，共 ${road.centerline.length} 个控制点`);
      const view = projection.roadById.get(change.id);
      if (view?.nodeModes.some(mode => mode === 'smooth')) {
        lines.push(`- 曲线控制：${view.nodeModes.filter(mode => mode === 'smooth').length} 个曲线点；` +
          `控制点与局部弧度已写入 planned-map.json 的 planning.roads.controls / nodeModes / curveStrength，弯曲半径可继续微调。`);
      }
      if (view) {
        let maxGrade = 0;
        for (let index = 1; index < view.controls.length; index++) {
          const horizontal = Math.hypot(view.controls[index]!.x - view.controls[index - 1]!.x, view.controls[index]!.z - view.controls[index - 1]!.z);
          if (horizontal > 0.5) maxGrade = Math.max(maxGrade, Math.abs((view.controls[index]!.y ?? 0) - (view.controls[index - 1]!.y ?? 0)) / horizontal * 100);
        }
        if (maxGrade > 12) lines.push(`- 纵坡提示：当前控制点最大纵坡约 ${maxGrade.toFixed(1)}%，超过建议值 12%，实施时请复核高程过渡。`);
      }
    }
    if (change.fields.length) {
      lines.push('');
      lines.push(fieldTable(change));
    }
    if (change.geometry?.changed) {
      lines.push('');
      lines.push(`几何变化：控制点 ${change.geometry.originalPointCount} → ${change.geometry.plannedPointCount}，移动 ${change.geometry.movedNodes.length} 个节点。原始与规划控制点均保存在 planned-map/changes JSON 中。`);
    }
    lines.push('');
  }

  lines.push('## 8. 交通设施修改明细');
  lines.push('');
  if (!changes.signals.length && !changes.signs.length) lines.push('无交通设施修改。');
  for (const change of changes.signals) {
    lines.push(`- 信号灯 ${change.op}：${signalLine(change)}${change.intent ? `。意图：${change.intent}` : ''}`);
  }
  for (const change of changes.signs) {
    const view = projection.signById.get(change.id);
    lines.push(`- 交通标志 ${change.op}：\`${change.id}\` ${view ? `${SIGN_TYPE_LABEL[view.sign.type]} / ${view.contentText}` : change.label}${change.intent ? `。意图：${change.intent}` : ''}`);
  }
  lines.push('');
  lines.push('## 8b. 交叉关系');
  lines.push('');
  if (!changes.crossings.length) lines.push('没有记录新的交叉关系。');
  for (const change of changes.crossings) {
    const crossing = change.planned as { point: CityPoint; mode: string; roadId: string; otherRoadId?: string; intent?: string };
    lines.push(`- \`${change.id}\`：${change.label}。新路 \`${crossing.roadId}\` × 既有道路 \`${crossing.otherRoadId ?? '待确认'}\`，位置 (${crossing.point.x.toFixed(1)}, ${crossing.point.z.toFixed(1)})${crossing.intent ? `。意图：${crossing.intent}` : ''}`);
  }
  lines.push('');
  lines.push('## 8c. 规划标线与路灯');
  lines.push('');
  if (!changes.markings.length && !changes.streetlights.length) lines.push('没有新增规划标线或路灯对象。');
  for (const change of changes.markings) {
    const marking = change.planned as { kind: string; position: CityPoint; heading: number; length: number; roadId?: string };
    lines.push(`- 标线 \`${change.id}\`：${marking.kind}，位置 (${marking.position.x.toFixed(1)}, ${marking.position.z.toFixed(1)})，朝向 ${(marking.heading * 180 / Math.PI).toFixed(1)}°，长度 ${marking.length} m${marking.roadId ? `，关联 \`${marking.roadId}\`` : ''}。`);
  }
  for (const change of changes.streetlights) {
    const light = change.planned as { position: CityPoint; heading: number; height?: number; roadId?: string };
    lines.push(`- 路灯 \`${change.id}\`：位置 (${light.position.x.toFixed(1)}, ${light.position.z.toFixed(1)})，朝向 ${(light.heading * 180 / Math.PI).toFixed(1)}°，高度 ${light.height ?? 8} m${light.roadId ? `，关联 \`${light.roadId}\`` : ''}。`);
  }
  lines.push('');
  lines.push('## 8d. 路口删除与道路命名');
  lines.push('');
  if (!changes.junctions.length && !changes.roadNames.length) lines.push('没有删除路口或统一道路命名。');
  for (const change of changes.junctions) lines.push(`- 规划删除路口 \`${change.id}\`。正式地图中的路口几何与连接保持原样，实施时按变更执行。`);
  for (const change of changes.roadNames) {
    const group = change.planned as { roadIds?: string[]; name?: string; path?: { steps?: Array<{ roadId: string; direction: string; startOffset: number; endOffset: number }>; start?: { roadId: string; offset: number }; end?: { roadId: string; offset: number }; anchors?: Array<{ roadId: string; offset: number }> } };
    lines.push(`- 整条道路命名 \`${group?.name ?? change.label}\`，覆盖 ${group?.roadIds?.length ?? 0} 个路段：${(group?.roadIds ?? []).map(id => `\`${id}\``).join('、')}。各路段仍保留自己的限速、车道、宽度与高程。`);
    if (group?.path?.steps?.length) {
      lines.push(`  - 有序路径：${group.path.steps.map(step => `\`${step.roadId}\`(${step.direction === 'forward' ? '正向' : '反向'} ${Math.round(step.startOffset * 100)}%→${Math.round(step.endOffset * 100)}%)`).join(' → ')}`);
      lines.push(`  - 起点 \`${group.path.start?.roadId}\` ${Math.round((group.path.start?.offset ?? 0) * 100)}%；终点 \`${group.path.end?.roadId}\` ${Math.round((group.path.end?.offset ?? 0) * 100)}%；中间锚点 ${group.path.anchors?.length ?? 0} 个。`);
    }
  }
  lines.push('');
  const corridorModel = buildCorridorModel(base, projection);
  lines.push('## 8e. 逻辑道路（Road Corridor）');
  lines.push('');
  lines.push(`共识别 ${corridorModel.corridors.length} 条逻辑道路，覆盖 ${corridorModel.stats.segments} 个原始路段；多段逻辑道路 ${corridorModel.stats.multiSegmentCorridors} 条，最长 ${corridorModel.stats.maxSegments} 段。`);
  lines.push(`内部接缝 ${corridorModel.stats.internalSeams} 个：连续 ${corridorModel.stats.continuous}、折角 ${corridorModel.stats.kinks}、断口 ${corridorModel.stats.gaps}、错位 ${corridorModel.stats.offsets}、不同层 ${corridorModel.stats.gradeSeparated}。`);
  lines.push(`近邻未连接候选 ${corridorModel.stats.nearMisses}，同名但不连续 ${corridorModel.stats.sameNameDisconnected}。这些关系不会自动修改正式地图。`);
  for (const corridor of [...corridorModel.corridors].sort((a, b) => b.segmentCount - a.segmentCount).slice(0, 10)) {
    lines.push(`- 逻辑道路 \`${corridor.id}\`「${corridor.name || '未命名'}」：${corridor.segmentCount} 段，${corridor.length.toFixed(0)} m，状态 ${corridor.status}，置信度 ${corridor.confidence.toFixed(2)}。`);
  }
  if (projection.scenario.edits.corridorBreaks?.length) lines.push(`- 用户已确认拆分接缝 ${projection.scenario.edits.corridorBreaks.length} 处，详见 planned-map.json planning.corridorBreaks。`);
  lines.push('');

  lines.push('## 9. 空间关系与设计约束');
  lines.push('');
  for (const note of projection.scenario.log.slice(-8)) lines.push(`- 操作记录：${note.summary}`);
  lines.push('- 道路是否连通以 `roadLinks` 与路口 `connections` 为准；二维投影重叠不代表连通。');
  lines.push('- 立体交叉必须保持实际高程差；不要仅凭道路类型把地面道路抬升或把高架道路落到地面。');
  lines.push('- 新增道路使用规划临时 ID（`plan:` 前缀）；正式实施时由 MapAPI 重新分配或显式保留，但不得冒用已有正式 ID。');
  lines.push(`- 底图版本以 manifest.json 中的 SHA-256 为准；若原始地图已变化，请先重新加载并核对。`);
  if (validation.warningCount || validation.errorCount) {
    lines.push('');
    lines.push('## 10. 导出时的完整性检查');
    lines.push('');
    lines.push('| 级别 | 代码 | 说明 |');
    lines.push('| --- | --- | --- |');
    for (const issue of validation.issues) lines.push(`| ${issue.severity} | \`${issue.code}\` | ${escapeCell(issue.message)} |`);
  }

  lines.push('');
  lines.push('## 11. 文件说明');
  lines.push('');
  lines.push('| 文件 | 用途 |');
  lines.push('| --- | --- |');
  lines.push('| `preview.svg` | 完整二维路网预览，含道路名称、路口、多层道路、交通设施与新增/修改/删除的视觉区分。 |');
  lines.push('| `planned-map.json` | 规划后的结构化地图：保留原始道路 ID、坐标、属性与连接；新增对象使用 `plan:` 临时 ID。 |');
  lines.push('| `changes.json` | 相对原始地图的完整修改记录：修改类型、对象、原始/规划属性、几何变化与关联对象。 |');
  lines.push('| `instructions.md` | 本说明。 |');
  lines.push('| `manifest.json` | 底图文件、版本、SHA-256、导出时间、方案 ID、格式版本与文件完整性。 |');
  lines.push('');
  return lines.join('\n');
}

export function buildExportPackage(base: BaseMapModel, projection: Projection, changes: ChangeSet, options: BuildExportOptions): ExportPackage {
  const exportedAt = options.exportedAt ?? new Date().toISOString();
  const studioVersion = options.studioVersion ?? STUDIO_VERSION;
  const date = new Date(exportedAt);
  const directory = `${timestampSlug(date)}-${slug(projection.scenario.name)}`;
  const planned = buildPlannedMap(base, projection);
  const corridorModel = buildCorridorModel(base, projection);
  const preview = buildPreviewSvg(base, projection, changes, { scenarioName: projection.scenario.name, exportedAt, studioVersion });
  const planner = {
    format: `${EXPORT_FORMAT}.changes`, formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt,
    baseMap: base.meta,
    scenario: { id: projection.scenario.id, name: projection.scenario.name, description: projection.scenario.description, createdAt: projection.scenario.createdAt, updatedAt: projection.scenario.updatedAt },
    summary: changes.summary,
    corridors: {
      stats: corridorModel.stats,
      items: corridorModel.corridors,
      issues: corridorModel.issues,
      userBreaks: projection.scenario.edits.corridorBreaks ?? [],
    },
    changes: {
      roads: changes.roads, signals: changes.signals, signs: changes.signs, links: changes.links,
      crossings: changes.crossings, markings: changes.markings, streetlights: changes.streetlights,
      junctions: changes.junctions, roadNames: changes.roadNames,
    },
    annotations: changes.annotations,
    validation: options.validation,
    strictness: {
      must: [
        ...changes.roads.filter(change => change.op !== 'add' || projection.roadById.get(change.id)?.geometryStatus !== 'draft').map(change => change.id),
        ...changes.markings.map(change => change.id), ...changes.streetlights.map(change => change.id),
        ...changes.crossings.filter(change => (change.planned as { mode?: string } | undefined)?.mode === 'at-grade').map(change => change.id),
        ...changes.junctions.map(change => change.id), ...changes.roadNames.map(change => change.id),
      ],
      mayOptimize: changes.roads.filter(change => change.op === 'add' && projection.roadById.get(change.id)?.geometryStatus === 'draft').map(change => change.id),
      autonomous: [
        '新增草案道路的曲线与渠化', '未指定文字的交通标志面板内容', '路口缘石半径与导流线细节',
        ...changes.crossings.filter(change => (change.planned as { mode?: string } | undefined)?.mode === 'agent').map(change => change.id),
      ],
    },
    unrecognized: findUnrecognizedFields(base),
  };
  const instructions = buildInstructions(base, projection, changes, options.validation, exportedAt);
  const files: ExportFileMap = {
    'preview.svg': preview,
    'planned-map.json': JSON.stringify(planned.map, null, 2),
    'changes.json': JSON.stringify(planner, null, 2),
    'instructions.md': instructions,
    'manifest.json': '',
  };
  const manifest: Record<string, unknown> = {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt,
    studio: { name: 'DriverSchool CityMap Studio', version: studioVersion },
    scenario: {
      id: projection.scenario.id, name: projection.scenario.name,
      createdAt: projection.scenario.createdAt, updatedAt: projection.scenario.updatedAt,
    },
    baseMap: {
      id: base.map.id, name: base.meta.name, path: base.meta.path,
      version: base.meta.version, schemaVersion: base.meta.schemaVersion,
      sha256: base.meta.sha256, sizeBytes: base.meta.sizeBytes,
    },
    counts: { ...changes.summary, roadsInPlan: projection.roads.length, junctions: projection.junctions.length, corridors: corridorModel.corridors.length, corridorIssues: corridorModel.issues.length, corridorBreaks: (projection.scenario.edits.corridorBreaks ?? []).length },
    files: Object.fromEntries(REQUIRED_FILES.map(name => [name, { bytes: name === 'manifest.json' ? null : byteLength(files[name] ?? '') }])),
    validation: { errors: options.validation.errorCount, warnings: options.validation.warningCount },
    unrecognized: findUnrecognizedFields(base),
    notes: planned.notes,
  };
  files['manifest.json'] = JSON.stringify(manifest, null, 2);
  return { directory, files, manifest };
}

export async function addIntegrityHashes(pkg: ExportPackage): Promise<void> {
  const integrity: Record<string, string> = {};
  const encoder = new TextEncoder();
  for (const name of REQUIRED_FILES) {
    if (name === 'manifest.json') continue;
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(pkg.files[name] ?? ''));
    integrity[name] = `sha256:${[...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
  }
  const manifest = { ...pkg.manifest, integrity };
  pkg.manifest = manifest;
  pkg.files['manifest.json'] = JSON.stringify(manifest, null, 2);
}

export interface ExportWriteResult { mode: 'dev-server' | 'directory' | 'download'; directory?: string; files: string[]; message: string }

/** Minimal File System Access shape; the API is not part of the default DOM lib. */
interface WritableFile { write(data: Uint8Array): Promise<void>; close(): Promise<void> }
interface FileHandleLike { createWritable(): Promise<WritableFile> }
interface DirectoryHandleLike {
  name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandleLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
}
interface DirectoryPickerWindow { showDirectoryPicker?: (options?: { mode?: string }) => Promise<DirectoryHandleLike> }

export async function detectExportRoot(): Promise<{ available: boolean; root?: string }> {
  try {
    const response = await fetch('/__citymap/export', { headers: { accept: 'application/json' } });
    if (!response.ok) return { available: false };
    const payload = await response.json() as { available?: boolean; root?: string };
    return { available: !!payload.available, root: payload.root };
  } catch {
    return { available: false };
  }
}

export async function writePackage(pkg: ExportPackage, preferDevServer = true): Promise<ExportWriteResult> {
  const encoder = new TextEncoder();
  const names = Object.keys(pkg.files);
  if (preferDevServer) {
    try {
      const response = await fetch('/__citymap/export', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ directory: pkg.directory, files: pkg.files }),
      });
      if (response.ok) {
        const payload = await response.json() as { directory?: string; files?: string[] };
        return { mode: 'dev-server', directory: payload.directory ?? pkg.directory, files: payload.files ?? names, message: `已写入 ${payload.directory ?? pkg.directory}` };
      }
    } catch { /* fall through to browser targets */ }
  }
  const picker = (window as unknown as DirectoryPickerWindow).showDirectoryPicker;
  if (picker) {
    try {
      const root = await picker({ mode: 'readwrite' });
      const directory = await root.getDirectoryHandle(pkg.directory, { create: true });
      for (const [name, content] of Object.entries(pkg.files)) {
        const handle = await directory.getFileHandle(name, { create: true });
        const writable = await handle.createWritable();
        await writable.write(encoder.encode(content));
        await writable.close();
      }
      return { mode: 'directory', directory: `${root.name}/${pkg.directory}`, files: names, message: `已写入所选目录中的 ${pkg.directory}/` };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw new Error('已取消选择导出目录。');
    }
  }
  downloadEngineeringPackage({ files: pkg.files }, pkg.directory);
  return { mode: 'download', files: names, message: `已下载包含 ${names.length} 个文件的 ZIP 工程包。` };
}
