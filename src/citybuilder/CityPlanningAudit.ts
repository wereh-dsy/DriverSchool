import { heightAt, maxGrade, nearestT, planarRoadSample, pointOnRoadAt } from './geometry';
import { isHighwayRoad, validateTollLaneProfile } from './HighwayAndTollSystem';
import { clipPolyline, pointInRegion } from './PlanningGeometry';
import {
  cityObjectPlanningIntent, crossingPlanningIntent, interchangePlanningIntent,
  junctionPlanningIntent, roadPlanningIntent,
} from './PlanningIntent';
import { roadDisplayName, resolveCrossingLayers } from './RoadDirections';
import { isRoundaboutControlledCrossing } from './RoadElevation';
import { auditRoadElevationAndStructures } from './RoadStructures';
import { analyzeSpatialRelations, effectiveRoadNamingStatus } from './SpatialPlanning';
import type { CityProject, RoadPath } from './types';

function validateRoadSectionRanges(road: RoadPath): string[] {
  const errors: string[] = [];
  const specs = [...(road.sectionSpecs ?? [])].sort((a, b) => a.start - b.start);
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i]!;
    if (!(s.end > s.start) || s.start < -1e-6 || s.end > 1 + 1e-6) {
      errors.push(`区段 ${s.id} 起止范围 [${s.start}, ${s.end}] 无效。`);
    }
    if (i > 0 && s.start < specs[i - 1]!.end - 1e-4) {
      errors.push(`区段 ${specs[i - 1]!.id} 与 ${s.id} 存在重叠冲突。`);
    }
  }
  for (const gt of road.gradeTransitions ?? []) {
    if (!Number.isFinite(gt.t) || gt.t <= 0 || gt.t >= 1) {
      errors.push(`转换点 ${gt.id} 站号 t=${gt.t} 越界。`);
    }
  }
  return errors;
}

export type AuditFindingCategory = 'data-error' | 'planning-conflict' | 'missing-intent' | 'delegated-agent';

export interface CityAuditFinding {
  id: string;
  category: AuditFindingCategory;
  entityKind: string;
  entityId: string;
  entityName: string;
  title: string;
  detail: string;
}

export interface CityPlanningAuditReport {
  projectId: string;
  projectName: string;
  revision: number;
  readyForCityExport: boolean;
  summary: {
    dataErrors: number;
    planningConflicts: number;
    missingIntents: number;
    delegatedToAgent: number;
  };
  findings: CityAuditFinding[];
}

export function auditCityPlanning(project: CityProject): CityPlanningAuditReport {
  const findings: CityAuditFinding[] = [];
  const roadMap = new Map(project.roads.map(r => [r.id, r]));
  const objMap = new Map(project.cityObjects.map(o => [o.id, o]));

  const push = (
    category: AuditFindingCategory,
    entityKind: string,
    entityId: string,
    entityName: string,
    title: string,
    detail: string,
  ) => {
    findings.push({
      id: `${category}:${entityKind}:${entityId}:${findings.length}`,
      category,
      entityKind,
      entityId,
      entityName,
      title,
      detail,
    });
  };

  // 1. Roads: geometry, sections, transitions, intent & naming
  for (const road of project.roads) {
    const label = roadDisplayName(project, road);
    if (!road.controls || road.controls.length < 2 || road.controls.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z))) {
      push('data-error', 'road', road.id, label, '道路控制点数据异常', '控制点数量不足 2 个或包含非有限数值坐标。');
      continue;
    }
    for (const err of validateRoadSectionRanges(road)) {
      push('data-error', 'road', road.id, label, '道路分段属性冲突', err);
    }
    const intent = roadPlanningIntent(road);
    if (intent.mode === 'agent_design') {
      push('delegated-agent', 'road', road.id, label, '道路走廊授权 Agent 自主细化', intent.note || intent.requirements || '按全城路网骨架和预设等级自主完善线形及断面过渡。');
    } else if (effectiveRoadNamingStatus(road) === 'unnamed' && !road.serviceRoad) {
      push('missing-intent', 'road', road.id, label, '道路尚未正式命名', '建议为城市道路设置正式名称（或保留未命名状态由 Agent 后续根据分区主题建议）。');
    }
    if (road.locked && road.gradeTransitions?.some(gt => gt.needsRelocation)) {
      push('planning-conflict', 'road', road.id, label, '锁定道路存在待重定位转换点', '道路被锁定但几何变更导致等级转换点偏移，需解锁后微调或重新确认。');
    }
    const grade = maxGrade(project, road);
    if (grade > 14 && intent.mode !== 'agent_design') {
      push('planning-conflict', 'road', road.id, label, '道路纵坡超限', `最大纵坡 ${grade.toFixed(1)}% 偏陡，请调整高程或设为 Agent 处理。`);
    }
  }

  // 2. Connections & Crossings
  for (const conn of project.connections) {
    if (!roadMap.has(conn.fromRoadId) || !roadMap.has(conn.toRoadId)) {
      push('data-error', 'connection', conn.id, conn.id, '道路连接引用缺失', `连接引用的道路不存在：${conn.fromRoadId} → ${conn.toRoadId}`);
    }
  }

  for (const crossing of project.crossings) {
    if (!roadMap.has(crossing.roadA) || !roadMap.has(crossing.roadB)) {
      push('data-error', 'crossing', crossing.id, crossing.id, '交汇引用道路缺失', `交叉引用的道路不存在：${crossing.roadA} × ${crossing.roadB}`);
      continue;
    }
    const layers = resolveCrossingLayers(project, crossing);
    const label = `${layers.nameA} × ${layers.nameB}`;
    const cIntent = crossingPlanningIntent(crossing);
    if (crossing.decision === 'pending') {
      push('missing-intent', 'crossing', crossing.id, label, '交汇尚未决定连接方式', '请明确选择「普通平交」、「立体分离」、「Agent 立交」或保持不连接说明。');
    } else if (crossing.relation === 'agent' || cIntent.mode === 'agent_design') {
      push('delegated-agent', 'crossing', crossing.id, label, '立交节点授权 Agent 自主设计', '已明确标为 Agent 立交设计节点；缺失详细匝道几何不属于未完成。');
    } else if (layers.separated && layers.actualDelta > 0.1 && layers.actualDelta < 4.2 && !crossing.elevationResolved && !isRoundaboutControlledCrossing(project, crossing)) {
      push('planning-conflict', 'crossing', crossing.id, label, '立体交叉净空不足', `当前垂直净高差仅 ${layers.actualDelta.toFixed(1)} m（建议 ≥ 4.5 m），请检查高程设置或交由 Agent 优化。`);
    }
  }

  // 3. Corridors
  for (const corridor of project.expresswayCorridors ?? []) {
    const missingRoad = corridor.roadIds.find(id => !roadMap.has(id));
    if (missingRoad) {
      push('data-error', 'corridor', corridor.id, corridor.name, '走廊包含不存在的道路', `Corridor 引用了缺失道路 ID：${missingRoad}`);
    }
  }

  // 4. Junctions
  for (const junction of project.junctions) {
    const missingRoad = junction.roadIds.find(id => !roadMap.has(id));
    if (missingRoad) {
      push('data-error', 'junction', junction.id, junction.id, '路口包含不存在的道路', `Junction 引用缺失道路：${missingRoad}`);
      continue;
    }
    const jIntent = junctionPlanningIntent(junction);
    const jLabel = junction.roadIds.map(id => roadDisplayName(project, id)).join(' × ');
    if (jIntent.mode === 'agent_design' || junction.agentTask) {
      push('delegated-agent', 'junction', junction.id, jLabel, '复杂路口授权 Agent 设计', junction.note || 'Agent 根据参与道路车道数与交角自主优化渠化与铺装。');
    }
  }

  // 5. Interchanges & Reference Lines
  for (const plan of project.interchangePlans ?? []) {
    const missingRoad = plan.roadIds.find(id => !roadMap.has(id));
    if (missingRoad) {
      push('data-error', 'interchange', plan.id, plan.name, '立交方案引用缺失道路', `立交 ${plan.name} 引用了不存在的道路：${missingRoad}`);
    }
    for (const ref of plan.references) {
      if (ref.invalid) {
        push('data-error', 'reference', ref.id, `${plan.name} 参考线`, '立交参考线接口已失效', ref.invalid);
      }
    }
    const pIntent = interchangePlanningIntent(plan);
    const activeMovements = plan.movements.filter(m => !m.disabled && m.status !== 'undecided');
    if (pIntent.mode === 'agent_design' || plan.completion === 'preset') {
      push('delegated-agent', 'interchange', plan.id, plan.name, '立交按预设/自主模式由 Agent 实现', `参与道路 ${plan.roadIds.length} 条；${plan.note || '缺失具体匝道曲线不属于未完成，Agent 将依据绑定端口与禁用方向自主构建。'}`);
    } else if (!activeMovements.length && !plan.references.length) {
      push('missing-intent', 'interchange', plan.id, plan.name, '完全自定义立交缺少参考线或交通方向', '请在「交汇与立交」中绘制至少一条匝道参考线，或启用预设补全/Agent 自主设计。');
    }
  }

  // 6. Guide Signs
  for (const sign of project.guideSigns ?? []) {
    if (!roadMap.has(sign.roadId) || !roadMap.has(sign.targetRoadId)) {
      push('data-error', 'sign', sign.id, sign.id, '指路标志引用道路缺失', `指路标志引用了无效道路：${sign.roadId} → ${sign.targetRoadId}`);
    }
  }

  // 7. CityObjects (Terrain, Rivers, Buildings, Landmarks, Public, Custom)
  for (const obj of project.cityObjects) {
    const intent = cityObjectPlanningIntent(obj);
    if (!obj.geometry?.points?.length || obj.geometry.points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.z))) {
      push('data-error', 'cityObject', obj.id, obj.name, '城市对象几何坐标异常', `${obj.name} 几何点缺失或无效。`);
      continue;
    }
    if (intent.mode === 'agent_design') {
      const hasBasicRequirements = Boolean((obj.note && obj.note.trim()) || (obj.requirements && obj.requirements.trim()) || obj.buildingType || obj.terrainType);
      if (!hasBasicRequirements) {
        push('missing-intent', 'cityObject', obj.id, obj.name, '自主设计对象缺少基本设计要求', `已标记「${obj.name}」交由 Agent 自主设计，但尚未填写功能类型、风格或备注说明。`);
      } else {
        push('delegated-agent', 'cityObject', obj.id, obj.name, `已明确交由 Agent 自主设计（${obj.type}）`, obj.requirements || obj.note || `${obj.buildingType ?? obj.terrainType ?? obj.type} 区域，缺少精确单体位置/高度图属于正常授权状态。`);
      }
    }
  }

  // 8. Delegated Regions
  for (const region of project.delegatedRegions ?? []) {
    if (!region.boundary || region.boundary.length < 3) {
      push('data-error', 'delegatedRegion', region.id, region.name, '自主设计区域边界点数不足', '多边形区域至少需要 3 个顶点。');
      continue;
    }
    for (const rId of region.relatedRoadIds) {
      if (!roadMap.has(rId)) push('data-error', 'delegatedRegion', region.id, region.name, '自主设计区域关联道路缺失', `找不到关联道路 ID：${rId}`);
    }
    for (const oId of region.relatedObjectIds) {
      if (!objMap.has(oId)) push('data-error', 'delegatedRegion', region.id, region.name, '自主设计区域关联对象缺失', `找不到关联对象 ID：${oId}`);
    }
    if (!region.requirements.trim() && !region.note?.trim()) {
      push('missing-intent', 'delegatedRegion', region.id, region.name, '自主设计区域缺少设计要求', '请填写该区域的总体目标或限制条件，避免 Agent 无依据发挥。');
    } else {
      push('delegated-agent', 'delegatedRegion', region.id, region.name, `自主设计区域（${region.category}）`, region.requirements);
    }
  }

  // 9. Environment / River / Road spatial overlap without waterCrossing notice
  for (const obj of project.cityObjects.filter(o => o.type === 'river' || o.type === 'railway')) {
    for (const road of project.roads) {
      const sample = planarRoadSample(road);
      const intersects = obj.geometry.points.some(pt => nearestT(road, pt).distance < (obj.width ?? 14) * 0.5)
        || (obj.geometry.kind === 'polygon' && (sample.points.some(pt => pointInRegion(pt, obj.geometry.points)) || clipPolyline(sample.points, obj.geometry.points).length > 0));
      if (intersects && !project.waterCrossings.some(wc => wc.roadId === road.id && wc.riverId === obj.id)) {
        const yRoad = pointOnRoadAt(road, 0.5).y + heightAt(project, road, 0.5);
        if (Math.abs(yRoad) < 1.2) {
          push('planning-conflict', 'road', road.id, roadDisplayName(project, road), `道路与${obj.name}邻近重叠且无桥隧记录`, '请确认交叉高程、添加桥隧工程或刷新水系交叉关系。');
        }
      }
    }
  }

  // 10. Unified Road Structures & Automatic Longitudinal Elevation Diagnostics
  for (const w of auditRoadElevationAndStructures(project)) {
    const cat: AuditFindingCategory = w.severity === 'critical-conflict' || w.severity === 'decision-needed'
      ? 'planning-conflict'
      : w.severity === 'elevation-warning' ? 'planning-conflict' : 'delegated-agent';
    if (w.severity === 'info') continue;
    push(cat, 'structure', w.structureId ?? w.id, `${w.roadName} · ${w.structureName ?? ''}`, w.title, `${w.detail} (${w.computedResult})`);
  }

  // 11. City Facilities & Urban Development Areas
  for (const facility of project.cityFacilities ?? []) {
    if (!facility.geometry?.points?.length || facility.geometry.points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.z))) {
      push('data-error', 'cityFacility', facility.id, facility.name, '城市设施坐标异常', '设施点位或区域边界点缺失或包含无效数值。');
    } else if (facility.geometryMode === 'area' && facility.geometry.points.length < 3) {
      push('data-error', 'cityFacility', facility.id, facility.name, '城市设施区域边界不足', '区域模式设施至少需要 3 个边界顶点。');
    }
  }

  for (const area of project.developmentAreas ?? []) {
    if (!area.boundary || area.boundary.length < 3 || area.boundary.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.z))) {
      push('data-error', 'developmentArea', area.id, area.name, '城市开发区边界异常', '开发区多边形至少需要 3 个有效顶点。');
    }
  }

  const spatialRelations = analyzeSpatialRelations(project);
  for (const conflict of spatialRelations.conflicts) {
    if (conflict.kind === 'facility-area-overlap') continue; // Containment/overlap is preserved & handled via spatial priorities
    push('planning-conflict', 'spatial', conflict.idB, conflict.idB, '空间用地边界重叠提示', conflict.detail);
  }

  // 12. Blocks & Pending Legacy Migration Confirmation
  for (const block of project.cityBlocks ?? []) {
    if (block.conflictWithAuto) {
      push('planning-conflict', 'block', block.id, block.name, '人工确认街区与自动识别路网存在差异', block.conflictDetail || '保留人工确认范围，请核对最新路网边界。');
    }
  }
  for (const legacyId of project.pendingLegacyObjectIds ?? []) {
    const obj = objMap.get(legacyId);
    if (obj) {
      push('missing-intent', 'cityObject', obj.id, obj.name, '旧版建筑区域待确认分类', '用途尚未明确，请明确转为「城市设施（区域）」或「城市开发区」；在未确认前保持原始数据不变。');
    }
  }

  // 13. Highway Routes, Toll Plazas & Roundabouts
  for (const reg of project.routeRegistries ?? []) {
    for (const rId of reg.roadIds) {
      if (!roadMap.has(rId)) push('data-error', 'route', reg.id, reg.code, '路线编号引用缺失道路', `路线 ${reg.code} 引用了不存在的道路 ID：${rId}`);
    }
  }

  for (const plaza of project.tollPlazas ?? []) {
    if (plaza.roadId && !roadMap.has(plaza.roadId)) {
      push('data-error', 'tollPlaza', plaza.id, plaza.name, '收费站关联道路缺失', `收费站引用了不存在的道路 ID：${plaza.roadId}`);
    }
    const laneErrors = [
      ...validateTollLaneProfile(plaza.entryLanes, '入口'),
      ...validateTollLaneProfile(plaza.exitLanes, '出口'),
    ];
    for (const err of laneErrors) {
      push('data-error', 'tollPlaza', plaza.id, plaza.name, '收费站车道参数异常', err);
    }
  }

  for (const rb of project.roundabouts ?? []) {
    if (rb.circulationDirection !== 'ccw') {
      push('data-error', 'roundabout', rb.id, rb.name, '环岛环行方向异常', '中国右手通行规则要求环岛必须为逆时针方向（ccw）。');
    }
    for (const rId of rb.roadIds) {
      const road = roadMap.get(rId);
      if (!road) {
        push('data-error', 'roundabout', rb.id, rb.name, '环岛参与道路缺失', `环岛引用了不存在的道路 ID：${rId}`);
      } else if (isHighwayRoad(road, nearestT(road, rb.center).t)) {
        push('planning-conflict', 'roundabout', rb.id, rb.name, '环岛关联了封闭高速主线', `道路「${roadDisplayName(project, road)}」为封闭高速公路主线，禁止直接接入环岛。`);
      }
    }
    if (rb.status === 'pending-confirm') {
      push('missing-intent', 'roundabout', rb.id, rb.name, '环岛拓扑待用户确认', rb.statusReason || '参与道路少于 3 个方向臂或存在冲突，请确认参与道路。');
    }
  }

  for (const grp of project.mainServiceConnections ?? []) {
    if (grp.agentDelegated || grp.status === 'agent-delegated') {
      push('delegated-agent', 'main-service', grp.id, grp.name, '主辅路连接已委托 Agent 设计', grp.conflictReason || '受空间或纵坡限制，由 Agent 自主设计。');
      continue;
    }
    if (grp.status === 'conflict') {
      push('planning-conflict', 'main-service', grp.id, grp.name, '已冻结主辅路连接出现后续冲突', grp.conflictReason || '主线或辅路后续发生变动，冻结连接工程存在衔接冲突，请解冻、重新生成或调整。');
      continue;
    }
    for (const rId of grp.generatedRoadIds) {
      if (!roadMap.has(rId)) {
        push('data-error', 'main-service', grp.id, grp.name, '主辅路连接关联道路缺失', `找不到生成道路 ID：${rId}`);
      }
    }
  }

  const dataErrors = findings.filter(f => f.category === 'data-error').length;
  const planningConflicts = findings.filter(f => f.category === 'planning-conflict').length;
  const missingIntents = findings.filter(f => f.category === 'missing-intent').length;
  const delegatedToAgent = findings.filter(f => f.category === 'delegated-agent').length;

  return {
    projectId: project.id,
    projectName: project.name,
    revision: project.revision,
    readyForCityExport: dataErrors === 0,
    summary: { dataErrors, planningConflicts, missingIntents, delegatedToAgent },
    findings,
  };
}
