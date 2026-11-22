import { heightAt, maxGrade, nearestT, planarRoadSample, pointOnRoadAt } from './geometry';
import { clipPolyline, pointInRegion } from './PlanningGeometry';
import {
  cityObjectPlanningIntent, crossingPlanningIntent, interchangePlanningIntent,
  junctionPlanningIntent, roadPlanningIntent,
} from './PlanningIntent';
import { roadDisplayName, resolveCrossingLayers } from './RoadDirections';
import { auditRoadElevationAndStructures } from './RoadStructures';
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
    } else if ((!road.name || !road.name.trim() || road.name === '未命名道路') && !road.serviceRoad) {
      push('missing-intent', 'road', road.id, label, '道路尚未正式命名', '建议为城市道路设置正式名称，以便路牌、立交指引与 Agent 准确识别。');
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
    } else if (layers.separated && layers.actualDelta > 0.1 && layers.actualDelta < 4.2 && !crossing.elevationResolved) {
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
