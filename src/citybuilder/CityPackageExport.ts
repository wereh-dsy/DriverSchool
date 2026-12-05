import catalog from './InterchangeReferenceCatalog.json';
import { makeZip } from '../cityengineering/Archive';
import { packageFileBytes } from '../cityengineering/PackageFiles';
import { sha256 } from '../cityengineering/Protocol';
import { unpackBlockPlanning } from './BlockPlanningStorage';
import { auditCityPlanning, type CityPlanningAuditReport } from './CityPlanningAudit';
import { objectCenter, objectPolyline, railwayTracks, riverPolygon } from './CityObjects';
import { INTERCHANGE_PRESETS, pruneEmptyInterchangePlans } from './InterchangePlanning';
import { heightAt, nameAt, planarRoadSample, pointOnRoadAt, speedAt } from './geometry';
import {
  cityObjectPlanningIntent, crossingPlanningIntent, DELEGATED_CATEGORY_LABELS,
  designPrinciplesMarkdown, interchangePlanningIntent,
  junctionPlanningIntent, migratePlanningIntents, PLANNING_INTENT_DESCRIPTIONS,
  PLANNING_INTENT_LABELS, referencePlanningIntent, roadPlanningIntent,
} from './PlanningIntent';
import {
  effectiveBikeWidth, effectiveSidewalkWidth, isExpresswayMainline, laneCountOf,
  laneWidthOf, medianTypeOf, medianWidthOf, ROAD_PRESETS, roadWidth,
} from './presets';
import {
  compassBearingFromVector, formatPortLabel, resolveCrossingLayers, roadCompassBearingAt,
  roadDirectionSummary, roadDisplayName,
} from './RoadDirections';
import { ensurePlanningCollections } from './RoadEditing';
import {
  effectiveRoadTollMode, effectiveRouteCode, ensureRouteRegistrySync, isHighwayRoad,
  validateTollLaneProfile,
} from './HighwayAndTollSystem';
import { buildGradeTransitionIntents, roadSectionStructureAt } from './RoadGradeTransitions';
import {
  auditRoadElevationAndStructures, detectStructureConflicts, formatStructureTitle,
  migrateRoadStructures, syncRoadStructures, UNIFIED_STRUCTURE_LABELS,
} from './RoadStructures';
import { ensureRoadNames } from './RoadNaming';
import { roadsideIntent } from './RoadsideIntent';
import { buildJunctionSignalPlan } from './SignalTiming';
import {
  analyzeSpatialRelations, BUILDING_FORM_LABELS, BUILDING_STYLE_LABELS, defaultRoadNamingPolicy,
  DENSITY_LABELS, developmentAreaPlanningIntent, effectiveRoadNamingStatus, facilityCategorySpec,
  facilityCenter, facilityPlanningIntent, INTERNAL_ROAD_POLICY_LABELS, landUseCategorySpec,
  migrateLegacyBuildingObjects, polygonAreaSqm, ROAD_NAMING_THEME_LABELS, SPATIAL_PRIORITY_RULES,
} from './SpatialPlanning';
import type { CityProject, Point, PlanningIntentMode } from './types';
import { cityFacilityExportDTO, prepareCityPackageReading } from './CityPackageReading';

export const CITY_PACKAGE_PROTOCOL = 'driverschool.citybuilder.city-package' as const;
export const CITY_PACKAGE_SCHEMA_VERSION = 4 as const;

export interface CityExportOptions {
  exportedAt?: string;
  includeDerivedSummary?: boolean;
}

export interface CityPackageFileEntry {
  sha256: string;
  bytes: number;
  category: 'manifest' | 'doc' | 'base' | 'planning' | 'derived' | 'preview';
  authoritative: boolean;
}

export interface CityPackageManifest {
  protocol: typeof CITY_PACKAGE_PROTOCOL;
  schemaVersion: typeof CITY_PACKAGE_SCHEMA_VERSION;
  projectId: string;
  projectName: string;
  revision: number;
  planDigest: string;
  exportedAt: string;
  baseMapReference: NonNullable<CityProject['baseMapReference']>;
  counts: {
    roads: number;
    routes: number;
    corridors: number;
    connections: number;
    crossings: number;
    junctions: number;
    roundabouts: number;
    tollPlazas: number;
    interchanges: number;
    movements: number;
    referenceLines: number;
    signals: number;
    signs: number;
    markings: number;
    riversAndObstacles: number;
    terrainZones: number;
    buildingAndLandmarkZones: number;
    cityFacilities: number;
    developmentAreas: number;
    blocks: number;
    blockAssignments: number;
    delegatedRegions: number;
  };
  auditSummary: CityPlanningAuditReport['summary'] & { readyForCityExport: boolean };
  files: Record<string, CityPackageFileEntry>;
}

export interface CityExportPackage {
  directory: string;
  manifest: CityPackageManifest;
  audit: CityPlanningAuditReport;
  files: Record<string, string>;
}

const escXml = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function slugName(name: string): string {
  const cleaned = name.normalize('NFKC').replace(/[^\p{Script=Han}\p{Letter}\p{Number}_-]+/gu, '-').replace(/^-|-$/g, '');
  return cleaned || 'CityProject';
}

function stableJson(value: unknown): string {
  return JSON.stringify(value);
}

function boundsOverlap(a: { minX: number; maxX: number; minZ: number; maxZ: number }, b: { minX: number; maxX: number; minZ: number; maxZ: number }, pad = 0): boolean {
  return a.minX - pad <= b.maxX && a.maxX + pad >= b.minX && a.minZ - pad <= b.maxZ && a.maxZ + pad >= b.minZ;
}

function boundsOfPoints(points: readonly Point[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  return Number.isFinite(minX) ? { minX, maxX, minZ, maxZ } : { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
}

function spatialNeighbors(project: CityProject, regionBounds: { minX: number; maxX: number; minZ: number; maxZ: number }, excludeObjectId?: string) {
  const roadIds = project.roads
    .filter(r => boundsOverlap(boundsOfPoints(r.controls), regionBounds, 60))
    .map(r => r.id);
  const objects = project.cityObjects.filter(o => o.id !== excludeObjectId && boundsOverlap(o.region, regionBounds, 80));
  return {
    nearbyRoadIds: roadIds,
    nearbyRiverIds: objects.filter(o => o.type === 'river' || o.type === 'lake').map(o => o.id),
    nearbyLandmarkIds: objects.filter(o => o.type === 'landmark').map(o => o.id),
    nearbyBuildingIds: objects.filter(o => o.type === 'building' || o.type === 'public').map(o => o.id),
    nearbyTerrainIds: objects.filter(o => o.type === 'terrain').map(o => o.id),
    nearbyFacilityIds: (project.cityFacilities ?? []).filter(f => f.id !== excludeObjectId && boundsOverlap(f.region, regionBounds, 80)).map(f => f.id),
    nearbyDevelopmentAreaIds: (project.developmentAreas ?? []).filter(a => a.id !== excludeObjectId && boundsOverlap(a.region, regionBounds, 80)).map(a => a.id),
  };
}

function buildOverviewSvg(project: CityProject, layer: 'all' | 'roads' | 'intersections' | 'environment'): string {
  const b = project.bounds;
  const width = 1120, height = 780, pad = 42;
  const scale = Math.min((width - pad * 2) / Math.max(50, b.maxX - b.minX), (height - pad * 2) / Math.max(50, b.maxZ - b.minZ));
  const sx = (x: number) => pad + (x - b.minX) * scale;
  const sy = (z: number) => pad + (z - b.minZ) * scale;
  const poly = (pts: readonly Point[], fill: string, stroke: string, opacity = 0.25, dash = '') => pts.length < 2 ? '' :
    `<polygon points="${pts.map(p => `${sx(p.x).toFixed(1)},${sy(p.z).toFixed(1)}`).join(' ')}" fill="${fill}" fill-opacity="${opacity}" stroke="${stroke}" stroke-width="1.3"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
  const line = (pts: readonly Point[], stroke: string, w: number, dash = '') => pts.length < 2 ? '' :
    `<polyline points="${pts.map(p => `${sx(p.x).toFixed(1)},${sy(p.z).toFixed(1)}`).join(' ')}" fill="none" stroke="${stroke}" stroke-width="${w.toFixed(1)}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linecap="round" stroke-linejoin="round"/>`;

  const envMarkup = (layer === 'all' || layer === 'environment') ? [
    ...(project.developmentAreas ?? []).map(area => {
      const spec = landUseCategorySpec(area.landUseCategory);
      const c = area.boundary.reduce((s, p) => ({ x: s.x + p.x / area.boundary.length, z: s.z + p.z / area.boundary.length }), { x: 0, z: 0 });
      return poly(area.boundary, spec.color, spec.color, 0.16)
        + `<text x="${sx(c.x).toFixed(1)}" y="${sy(c.z).toFixed(1)}" fill="${spec.color}" font-size="9" text-anchor="middle">${escXml(area.name)} (${escXml(area.landUseType)})</text>`;
    }),
    ...project.cityObjects.map(obj => {
      if (obj.type === 'river') return poly(riverPolygon(obj), '#3b82f6', '#7dd3fc', 0.32) + line(objectPolyline(obj), '#38bdf8', 1.4);
      if (obj.type === 'lake') return poly(obj.geometry.points, '#2563eb', '#93c5fd', 0.35);
      if (obj.type === 'railway') return railwayTracks(obj).map(t => line(t, '#cbd5e1', 1.8, '6 4')).join('');
      if (obj.geometry.kind === 'polygon') {
        const fill = obj.type === 'terrain' ? '#4d7c0f' : obj.type === 'public' ? '#16a34a' : '#ca8a04';
        const stroke = obj.planningIntent?.mode === 'agent_design' ? '#fde047' : '#d9f99d';
        return poly(obj.geometry.points, fill, stroke, 0.25, obj.planningIntent?.mode === 'agent_design' ? '5 3' : '');
      }
      const c = objectCenter(obj);
      return `<circle cx="${sx(c.x).toFixed(1)}" cy="${sy(c.z).toFixed(1)}" r="${obj.type === 'landmark' ? 6 : 4}" fill="#fbbf24" stroke="#0f172a"/>`;
    }),
    ...(project.cityFacilities ?? []).map(f => {
      const spec = facilityCategorySpec(f.category);
      const c = facilityCenter(f);
      const areaMarkup = f.geometryMode === 'area' && f.geometry.points.length >= 3 ? poly(f.geometry.points, spec.color, spec.color, 0.24) : '';
      return areaMarkup
        + `<circle cx="${sx(c.x).toFixed(1)}" cy="${sy(c.z).toFixed(1)}" r="5" fill="${spec.color}" stroke="#08131d" stroke-width="1.4"/>`
        + `<text x="${(sx(c.x) + 7).toFixed(1)}" y="${(sy(c.z) + 3).toFixed(1)}" fill="#f8fafc" font-size="9">${escXml(f.name)}</text>`;
    }),
    ...(project.delegatedRegions ?? []).map(reg => {
      const cx = reg.boundary.reduce((s, p) => s + p.x, 0) / Math.max(1, reg.boundary.length);
      const cz = reg.boundary.reduce((s, p) => s + p.z, 0) / Math.max(1, reg.boundary.length);
      return poly(reg.boundary, '#a855f7', '#e9d5ff', 0.14, '7 4')
        + `<text x="${sx(cx).toFixed(1)}" y="${sy(cz).toFixed(1)}" fill="#e9d5ff" font-size="10" text-anchor="middle">${escXml(reg.name)} (Agent)</text>`;
    }),
  ].join('') : '';

  const roadMarkup = project.roads.map(road => {
    const sample = planarRoadSample(road);
    const preset = ROAD_PRESETS[road.presetId] ?? ROAD_PRESETS.local;
    const strokeW = Math.max(1.5, Math.min(10, roadWidth(road) * scale * 0.45));
    const faded = layer === 'environment' || layer === 'intersections';
    const struct = roadSectionStructureAt(road, 0.5).structure;
    const dash = struct === 'tunnel' ? '6 4' : '';
    const mid = pointOnRoadAt(road, 0.5);
    const nameLabel = (layer === 'all' || layer === 'roads')
      ? `<text x="${sx(mid.x).toFixed(1)}" y="${(sy(mid.z) - 4).toFixed(1)}" fill="#cbd5e1" font-size="9.5" text-anchor="middle">${escXml(roadDisplayName(project, road))}</text>`
      : '';
    return line(sample.points, faded ? '#475569' : preset.color, faded ? 1.4 : strokeW, dash) + nameLabel;
  }).join('');

  const intersectionMarkup = (layer === 'all' || layer === 'intersections') ? [
    ...project.junctions.map(j => `<circle cx="${sx(j.point.x).toFixed(1)}" cy="${sy(j.point.z).toFixed(1)}" r="${Math.max(4, j.radius * scale)}" fill="#0f172a" fill-opacity="0.7" stroke="#5eead4" stroke-width="1.3"/>`),
    ...project.crossings.filter(c => c.relation !== 'same' || c.decision === 'pending').map(c => {
      const col = c.relation === 'agent' ? '#c084fc' : c.decision === 'pending' ? '#94a3b8' : '#38bdf8';
      return `<circle cx="${sx(c.point.x).toFixed(1)}" cy="${sy(c.point.z).toFixed(1)}" r="5" fill="#07121a" stroke="${col}" stroke-width="1.6"/>`;
    }),
    ...(project.interchangePlans ?? []).flatMap(plan => [
      poly(plan.region.boundary, '#38bdf8', '#7dd3fc', 0.06, '6 5'),
      ...plan.edges.map(edge => line(edge.points, '#65efc1', 1.8, '5 4')),
    ]),
  ].join('') : '';

  const title = layer === 'all' ? `${project.name} · 全城总览`
    : layer === 'roads' ? `${project.name} · 路网与走廊图层`
      : layer === 'intersections' ? `${project.name} · 交汇、立交与高程图层`
        : `${project.name} · 地形、水系、建筑与自主设计区`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#08131d"/>
  <rect x="${pad}" y="${pad}" width="${width - pad * 2}" height="${height - pad * 2}" fill="none" stroke="#1e3a4f" stroke-width="1"/>
  ${envMarkup}${roadMarkup}${intersectionMarkup}
  <text x="${pad}" y="24" fill="#94a3b8" font-size="13" font-family="sans-serif">${escXml(title)} · revision ${project.revision} · +X东 / -Z北</text>
</svg>`;
}

function buildCityOverviewMd(project: CityProject, audit: CityPlanningAuditReport, metrics: CityPackageManifest['counts']): string {
  const gradeCounts = Object.entries(ROAD_PRESETS).map(([id, p]) => ({
    label: p.label,
    count: project.roads.filter(r => r.presetId === id).length,
    km: project.roads.filter(r => r.presetId === id).reduce((s, r) => s + planarRoadSample(r).length, 0) / 1000,
  })).filter(g => g.count > 0);
  const corridorsText = (project.expresswayCorridors ?? []).map(c =>
    `- **${c.name}** (${c.id})：包含 ${c.roadIds.length} 条组成道路 (${c.roadIds.map(id => roadDisplayName(project, id)).join('、')})，路线 ${c.routes.length} 条`,
  ).join('\n') || '- 暂无显式快速路走廊。';
  const interchangesText = (project.interchangePlans ?? []).map(plan => {
    const reqMoves = plan.movements.filter(m => !m.disabled && (m.status === 'reference' || m.status === 'preset')).length;
    const disabledMoves = plan.movements.filter(m => m.disabled).length;
    const hcTag = plan.highwayConnector ? ` · 高速衔接:${plan.highwayConnector.kind}` : '';
    return `- **${plan.name}** (${plan.id})：参与道路 ${plan.roadIds.map(id => roadDisplayName(project, id)).join(' × ')} · 预设 ${plan.presetId ?? '自定义'}${hcTag} · 需实现方向 ${reqMoves} 个 / 禁用方向 ${disabledMoves} 个 / 手绘参考线 ${plan.references.length} 条 · ${plan.note || '无附加备注'}`;
  }).join('\n') || '- 暂无立交规划。';
  const routesText = (project.routeRegistries ?? []).map(reg =>
    `- **${reg.code}** (${reg.id} · ${reg.networkKind})：关联道路 ${reg.roadIds.map(id => roadDisplayName(project, id)).join('、')}${reg.tollMode ? ` · ${reg.tollMode === 'free' ? '免费' : '收费'}` : ''}`,
  ).join('\n') || '- 暂无显式路线编号。';
  const tollPlazasText = (project.tollPlazas ?? []).map(tp =>
    `- **${tp.name}** (${tp.id} · ${tp.associationKind} · ${tp.tollMode === 'free' ? '免费站' : '收费站'})：入口 ${tp.entryLanes.totalLanes} 车道 / 出口 ${tp.exitLanes.totalLanes} 车道 · 坐标 (${tp.position.x.toFixed(1)}, ${tp.position.z.toFixed(1)})${tp.note ? ` · ${tp.note}` : ''}`,
  ).join('\n') || '- 暂无独立收费站规划。';
  const roundaboutsText = (project.roundabouts ?? []).map(rb =>
    `- **${rb.name}** (${rb.id} · ${rb.ringLanes}车道逆时针 · 外半径 ${rb.outerRadius}m / 中心岛 ${rb.innerRadius}m · ${rb.controlMode} · ${rb.status})：${rb.approaches.length} 臂，允许 ${rb.movements.filter(m => m.enabled).length} 转向 / 禁用 ${rb.movements.filter(m => !m.enabled).length} 转向`,
  ).join('\n') || '- 暂无独立环形交叉口。';
  const facilitiesText = (project.cityFacilities ?? []).map(f => {
    const intent = facilityPlanningIntent(f);
    return `- **${f.name}** (${f.id} · ${facilityCategorySpec(f.category).label}/${f.facilityType} · ${f.geometryMode === 'area' ? '区域' : '点位'} · ${PLANNING_INTENT_LABELS[intent.mode]})：${f.requirements || f.note || '由 Agent 自主设计配套建筑、广场、停车及出入口'}`;
  }).join('\n') || '- 暂无显式城市设施。';
  const areasText = (project.developmentAreas ?? []).map(a =>
    `- **${a.name}** (${a.id} · ${a.landUseType} · ${DENSITY_LABELS[a.density]} · ${BUILDING_FORM_LABELS[a.buildingForm]} · ${BUILDING_STYLE_LABELS[a.buildingStyle]} · 内部道路:${INTERNAL_ROAD_POLICY_LABELS[a.internalRoadPolicy]} · 命名主题:${ROAD_NAMING_THEME_LABELS[a.namingTheme ?? 'agent']})：${a.requirements || a.note || '按边界及空间优先级组织内部建设'}`,
  ).join('\n') || '- 暂无城市开发区。';
  const envText = project.cityObjects.map(o => {
    const n = spatialNeighbors(project, o.region, o.id);
    const intent = cityObjectPlanningIntent(o);
    return `- **${o.name}** (${o.id} · ${o.type} · ${PLANNING_INTENT_LABELS[intent.mode]})：${o.requirements || o.note || '按边界与类型构建'}；邻近道路 ${n.nearbyRoadIds.map(id => roadDisplayName(project, id)).join('、') || '无'}`;
  }).join('\n') || '- 暂无地形、水系、公共空间对象。';
  const delegatedText = (project.delegatedRegions ?? []).map(r =>
    `- **${r.name}** (${r.id} · ${DELEGATED_CATEGORY_LABELS[r.category]} · ${PLANNING_INTENT_LABELS[r.intentMode]})：${r.requirements}；关联道路 ${r.relatedRoadIds.map(id => roadDisplayName(project, id)).join('、') || '按边界自动识别'}`,
  ).join('\n') || '- 暂无独立框选的自主设计区域。';

  return `# ${project.name} — 城市总体规划总览

## 1. 城市范围与坐标体系
- **项目 ID**：\`${project.id}\` · **当前版本**：\`revision ${project.revision}\`
- **坐标系**：右手坐标系，\`+X\` 指向**正东**，\`-Z\` 指向**正北**，\`+Z\` 指向**正南**，\`+Y\` 垂直向上（高程以米为 SI 单位）
- **规划边界**：\`X [${project.bounds.minX}, ${project.bounds.maxX}]\` × \`Z [${project.bounds.minZ}, ${project.bounds.maxZ}]\` m，地形基准高程 \`${project.terrainBaseElevation ?? 0} m\`

## 2. 全城规划统计
- 道路总计：${metrics.roads} 条（含等级转换分段、主辅路及双幅）· 编号路线：${metrics.routes} 条
- 快速路走廊：${metrics.corridors} 个 · 显式端点连接：${metrics.connections} 条
- 交汇节点：${metrics.crossings} 处 · 平交路口：${metrics.junctions} 个 · 环形交叉口：${metrics.roundabouts} 个 · 收费站：${metrics.tollPlazas} 处 · 互通立交：${metrics.interchanges} 处（${metrics.movements} 条有向流向 / ${metrics.referenceLines} 条参考线）
- 设施规划：信号灯 ${metrics.signals} 处 · 指路牌 ${metrics.signs} 块 · 重点标线 ${metrics.markings} 条
- 城市空间规划：城市设施 ${metrics.cityFacilities} 个 · 城市开发区 ${metrics.developmentAreas} 个 · 识别街区 ${metrics.blocks} 个（已分配 ${metrics.blockAssignments}）
- 环境与公共空间：水系/铁路 ${metrics.riversAndObstacles} 个 · 山体/地形 ${metrics.terrainZones} 个 · 公共/历史对象 ${metrics.buildingAndLandmarkZones} 个 · 显式 Agent 自主区 ${metrics.delegatedRegions} 个
- 规划完备度审计：数据错误 ${audit.summary.dataErrors} · 规划冲突 ${audit.summary.planningConflicts} · 待补充意图 ${audit.summary.missingIntents} · 明确交由 Agent 自主设计 ${audit.summary.delegatedToAgent}

## 3. 道路等级分布
${gradeCounts.map(g => `- **${g.label}**：${g.count} 条（合计 ${g.km.toFixed(2)} km）`).join('\n') || '- 尚未规划道路。'}

## 4. 快速路体系与走廊关系
${corridorsText}

## 5. 主要立交及交通组织
${interchangesText}

## 6. 城市设施布局 (City Facilities)
${facilitiesText}

## 7. 城市开发区与功能用地 (Urban Development Areas)
${areasText}

## 8. 自然地理、地形与公共空间关系
${envText}

## 9. Agent 自主设计区域清单
${delegatedText}

## 10. 公路路线编号与收费站 (\`roads/highway-routes-and-tolls.json\`)
${routesText}

### 收费站清单
${tollPlazasText}

## 11. 环形交叉口 (\`intersections/roundabouts.json\`)
${roundaboutsText}
`;
}

function buildAgentInstructionsMd(project: CityProject): string {
  return `# Agent 全城工程实现指引 — ${project.name}

> **协作前提**：City Builder 已经完成整座 \`${project.name}\` 的整体规划。你现在接收的是**完整城市工程包**（而非孤立局部施工单），请在理解全城拓扑与总体设计原则的前提下统一施工与细化。

## 第一阅读顺序
1. 阅读 \`manifest.json\` 与 \`city-overview.md\`，建立全城空间骨架与坐标系印象（\`+X\` 东、\`-Z\` 北、\`+Y\` 上，单位米）。
2. 阅读 \`design-principles.md\`，掌握用户的全城总体设计原则（仅表达全城规则，不与个别路段备注混淆）。
3. 阅读 \`planning/intent-rules.json\` 与 \`planning/global-index.json\`，明确哪些对象与属性是 \`fixed\`、\`reference\`、\`agent_design\`。
4. 按需载入 \`roads/*\`、\`intersections/*\`、\`infrastructure/*\`、\`environment/*\` 及 \`planning/*\` 中的稳定 ID 数据；\`preview/*.svg\` 仅供视觉辅助参考，**所有精确几何必须以 JSON 为准**。

## 必须严格遵守的 10 项工程准则
1. **先读全城再施工**：理解整座城市的功能布局、主要走廊与水系山体格局后，再进行任何路段或立交工程。
2. **先读整体交通拓扑**：结合 \`intersections/junctions.json\`、\`intersections/movements.json\`、\`roads/corridors.json\` 理解每条道路的身份（主线 / 辅路 / 匝道 / 转换分段）与连贯行驶关系（以指南针地理方位 \`北/东北/东/东南/南/西南/西/西北向\` 为准）。
3. **严格区分三类规划意图**：
   - \`fixed\`（已确定规划）：**必须忠实执行**。不得擅自篡改道路名称、走向、连接关系、已选择的平交/立体分离方案、已禁用的立交方向、锁定对象或强制保留设施。
   - \`reference\`（参考性规划）：**必须作为主要依据**。尽可能保留用户的走廊趋势、匝道参考线意图、河道大致形态和建筑大纲，仅在工程几何衔接或坡度/曲率平滑需要时作合理细化，绝不允许随意推翻重来。
   - \`agent_design\`（Agent 自主设计）：**仅在用户明确标记为 \`agent_design\` 的对象和区域内允许自由发挥**，且仍须遵守区域边界、设计要求与相邻道路/水系/地标约束。
4. **普通城市道路以 Builder 规划为准**：不要随意重构或改线已规划好的普通城市道路。
5. **复杂工程在全城语境中实现**：桥梁、隧道、高架引道及立交匝道需兼顾相邻路口间距、净空和过渡段（见 \`roads/road-sections.json\` 的 \`gradeTransitions\`）。
6. **区分「用户没有精细设计」与「允许自主发挥」**：立交或地块未画全每条匝道/每栋单体时，请核对 \`completion\`（\`preset\` vs \`custom\`）及 \`planningIntent.mode\`——\`undecided\` 状态在完全自定义下不得越权补建。
7. **禁止擅自修改用户明确的道路连接与禁用方向**：\`movements.json\` 中 \`disabled: true\` 或 \`no-connect\` 约束属于硬红线。
8. **局部细化必须顾及周边环境**：任何山体生成、河道景观或建筑群设计均须尊重 \`environment/*\` 与 \`delegated-regions.json\` 中的邻近道路、视野和防侵入边界，不得产生孤岛。
9. **局部优化不得破坏全城结构**：保证全城 Road ID、Corridor ID、Junction ID 及命名注册表一致。
10. **如遇不可调和冲突**：优先保证硬约束（\`locked\` / \`fixed\` / \`must-preserve\` / \`no-connect\`），并在返回结果中明确列出未能满足的具体约束及原因。

## 快速路与高速公路专属断面及衔接规则
- **所有快速路/高速公路主线**（\`presetId === 'expressway' || 'highway'\` 且非 \`serviceRoad\`）：**严禁设置人行道和非机动车道**（\`sidewalkWidth = 0\`，\`bikeWidth = 0\`）；高速主线严禁平面交叉。
- **辅路与普通城市道路**保持独立断面，按各自等级配置保留人行道和非机动车道。
- **路线编号与收费属性**：普通国省道（如 G107）保持普通道路等级，不得强行升级为高速；高速收费站 (\`roads/highway-routes-and-tolls.json\`) 为独立规划对象，保持关联连接线原有普通车道数，由 Agent 实现收费广场渐变段、收费岛与 ETC 门架。
- **高速出入口与支路末端衔接**：若指定 \`double-trumpet\`，须在用户指定的 \`highwayAnchor\` 与 \`localAnchor\` 分别布设双喇叭；若指定 \`trumpet-to-branch-end\`，高速侧从 \`highwayAnchor\` 引出喇叭并经收费站将全部上下匝道集中接入用户指定的 \`branchEndpoint\` 城市支路末端。
- **复合环岛** (\`intersections/roundabouts.json\`)：严格遵循中国右手通行**逆时针环行 (\`ccw\`)**，按用户指定的 \`ringLanes\`、各进口 \`entryLaneMovements\`、中心岛用途及允许/禁用流向构造环形车道，严禁将封闭高速主线直接接入环岛。

## 城市空间规划、设施与道路命名协作规则
- **街区填充工作空间**：若 \`spatial/blocks.json\` 包含 \`blockPlanning\`，请按其 Block/District 意图与任务施工；公共道路只读，不增加城市支路网。区域设施完整排除，点状设施先统一预留合理占地（不使用统一半径）；普通地标保持锚点。先处理已有设施及预留，再填充剩余空间。内部交通属于独立 \`block-circulation\` 数据，不加入公共 RoadPath/Junction/信号拓扑。
- **空间优先级**：已有道路 > 自然水系/铁路/地形 > 城市设施 (\`spatial/facilities.json\`) > 广场/公园等公共空间 > 城市开发区 (\`spatial/development-areas.json\`)。不得侵占既有道路或水系，不得因设施包含在开发区内而忽略其中任何一方。
- **设施表达**：无论是点位还是区域模式，设施本体建筑群、出入口、停车与配套广场均由 Agent 统筹建设。
- **道路命名**：\`planning/road-naming-policy.json\` 中标记为 \`user_confirmed\` 的道路名称属于硬约束禁止修改；Agent 新增城市道路需按分区命名主题批量输出命名建议清单，而校园/园区/机场/社区内部通道只允许内部标识，不得占用正式城市道路名录。
`;
}

export async function buildCityExportPackage(source: CityProject, options: CityExportOptions = {}): Promise<CityExportPackage> {
  const project = structuredClone(unpackBlockPlanning(source));
  ensurePlanningCollections(project);
  ensureRouteRegistrySync(project);
  ensureRoadNames(project);
  migrateLegacyBuildingObjects(project);
  migratePlanningIntents(project);
  migrateRoadStructures(project);
  syncRoadStructures(project);
  pruneEmptyInterchangePlans(project);

  const exportedAt = options.exportedAt ?? new Date().toISOString();
  const audit = auditCityPlanning(project);
  const baseMapReference: NonNullable<CityProject['baseMapReference']> = project.baseMapReference ?? {
    mapId: project.id,
    mapVersion: `rev-${project.revision}`,
    mapHash: await sha256(JSON.stringify({ id: project.id, bounds: project.bounds, terrainBaseElevation: project.terrainBaseElevation ?? 0 })),
    repoPath: undefined,
    sourceKind: 'blank',
  };

  // Build authoritative modular collections (NO duplicate full RoadPath copies!)
  const roadNetwork = {
    coordinateSystem: 'right-handed:+X-east,+Y-up,-Z-north',
    units: 'metres',
    roads: project.roads.map(road => ({
      // Preserve authored fields even when the display-oriented list below did
      // not originally know them. Range collections have separate authorities.
      ...Object.fromEntries(Object.entries(road).filter(([key]) => !['nameRanges', 'speedRanges', 'structureRanges', 'sectionSpecs', 'gradeTransitions', 'sectionCuts', 'constraints'].includes(key))),
      id: road.id,
      displayName: roadDisplayName(project, road),
      name: road.name,
      roadNameId: road.roadNameId,
      namingStatus: effectiveRoadNamingStatus(road),
      namingBasis: road.namingBasis,
      presetId: road.presetId,
      corridorId: project.expresswayCorridors?.find(c => c.roadIds.includes(road.id))?.id,
      parentRoadId: road.parentRoadId,
      serviceRoad: road.serviceRoad,
      travelDirection: road.travelDirection ?? 'two-way',
      directionSummary: roadDirectionSummary(road),
      lanes: laneCountOf(road),
      laneWidth: laneWidthOf(road),
      medianType: medianTypeOf(road),
      medianWidth: medianWidthOf(road),
      bikeWidth: effectiveBikeWidth(road),
      sidewalkWidth: effectiveSidewalkWidth(road),
      shoulderWidth: road.shoulderWidth ?? ROAD_PRESETS[road.presetId].shoulder,
      speedLimit: road.speedLimit,
      routeCode: effectiveRouteCode(road) ?? road.routeCode,
      tollMode: isHighwayRoad(road) ? effectiveRoadTollMode(project, road) : road.tollMode,
      accessControlled: !!road.accessControlled,
      controls: road.controls,
      lengthMeters: planarRoadSample(road).length,
      widthMeters: roadWidth(road),
      elevationModel: road.elevationModel,
      elevationKeys: road.elevationKeys,
      locked: !!road.locked,
      role: road.role,
      environmentStyle: road.environmentStyle,
      roadsideIntent: roadsideIntent(road),
      planningIntent: roadPlanningIntent(road),
    })),
    connections: project.connections,
    connectionPorts: project.connectionPorts ?? [],
    detachedApproaches: project.detachedApproaches ?? [],
  };

  const roadSectionsFile = {
    gradeTransitions: project.roads.flatMap(road => buildGradeTransitionIntents(project, road)),
    sectionsByRoad: project.roads
      .filter(r => r.gradeTransitions?.length || r.sectionSpecs?.length || r.structureRanges?.length || r.speedRanges?.length || r.sectionCuts?.length)
      .map(road => ({
        roadId: road.id,
        roadName: roadDisplayName(project, road),
        basePresetId: road.presetId,
        gradeTransitions: road.gradeTransitions ?? [],
        sectionSpecs: road.sectionSpecs ?? [],
        structureRanges: road.structureRanges ?? [],
        speedRanges: road.speedRanges ?? [],
        sectionCuts: road.sectionCuts ?? [],
      })),
  };

  const corridorsFile = {
    corridors: project.expresswayCorridors ?? [],
    associations: project.roadAssociations ?? [],
    mainServiceConnections: project.mainServiceConnections ?? [],
  };

  const roadNamesFile = {
    registry: project.roadNames ?? {},
    namingPaths: project.namingPaths ?? [],
    roadNameRanges: project.roads.filter(r => r.nameRanges.length).map(r => ({ roadId: r.id, defaultName: r.name, nameRanges: r.nameRanges })),
  };

  const expresswaySystemFile = {
    mainlineRules: {
      sidewalkWidth: 0,
      bikeWidth: 0,
      appliesTo: ['expressway', 'highway'],
      excludes: ['serviceRoad'],
      note: '所有快速路/高速公路主线不设置人行道和非机动车道；关联辅路作为独立道路保留慢行断面配置。',
    },
    mainlines: project.roads.filter(r => isExpresswayMainline(r)).map(r => ({
      roadId: r.id,
      displayName: roadDisplayName(project, r),
      corridorId: project.expresswayCorridors?.find(c => c.roadIds.includes(r.id))?.id,
      structure: roadSectionStructureAt(r, 0.5).structure,
      relativeHeight: roadSectionStructureAt(r, 0.5).relativeHeight,
      sidewalkWidth: 0,
      bikeWidth: 0,
    })),
    serviceRoads: project.roads.filter(r => Boolean(r.serviceRoad)).map(r => ({
      roadId: r.id,
      displayName: roadDisplayName(project, r),
      mainRoadId: r.serviceRoad!.mainRoadId,
      corridorId: r.serviceRoad!.corridorId,
      side: r.serviceRoad!.side,
      sidewalkWidth: effectiveSidewalkWidth(r),
      bikeWidth: effectiveBikeWidth(r),
    })),
    serviceJunctionGroups: project.serviceJunctionGroups ?? [],
    mainServiceConnections: (project.mainServiceConnections ?? []).map(grp => ({
      ...grp,
      summary: grp.form === 'ramp'
        ? `${grp.ramps.length}条匝道（最大纵坡 ${grp.designMetrics.maxGradePct.toFixed(1)}%）`
        : `${grp.sharedSides?.length ?? 0}侧同高汇合-共用-分离`,
    })),
    structureIds: (project.roadStructures ?? []).map(s => s.id),
    engineeringExclusions: [...(project.engineeringExclusions ?? []), ...(project.roadStructureExclusions ?? [])],
  };

  const elevationWarnings = auditRoadElevationAndStructures(project);
  const structureConflicts = detectStructureConflicts(project);
  const roadStructuresFile = {
    schemaVersion: 1,
    planningCategories: ['ground', 'overpass', 'underpass'],
    note: '统一道路结构权威记录；所有高架/桥梁统一表达为 overpass（上跨），所有隧道/下穿统一表达为 underpass（下穿）；多原因合并由用户显式确认，工程具体构造形式由 Agent 依据原因与障碍物自主实现。',
    structures: (project.roadStructures ?? []).map(s => {
      const road = project.roads.find(r => r.id === s.roadId);
      return {
        id: s.id,
        roadId: s.roadId,
        roadName: road ? roadDisplayName(project, road) : s.roadId,
        kind: s.kind,
        kindLabel: UNIFIED_STRUCTURE_LABELS[s.kind],
        title: formatStructureTitle(s),
        startT: s.startT,
        endT: s.endT,
        causes: s.causes,
        linkedObstacleIds: [...new Set(s.causes.map(c => c.obstacleId).filter(Boolean))],
        decision: s.decision,
        independentFromIds: s.independentFromIds ?? [],
        mergeHistory: (s.mergeHistory ?? []).map(h => ({ mergedAtRevision: h.mergedAtRevision, previousUnitIds: h.previousUnitIds, note: h.note })),
        computedRelativeHeight: s.computedRelativeHeight,
        computedAbsoluteY: s.computedAbsoluteY,
        transitionStartT: s.transitionStartT,
        transitionEndT: s.transitionEndT,
        entrySlopePct: s.entrySlopePct,
        exitSlopePct: s.exitSlopePct,
        requiredClearance: s.requiredClearance,
        actualClearance: s.actualClearance,
        locked: Boolean(s.locked),
        lockedStartPoint: s.lockedStartPoint,
        lockedEndPoint: s.lockedEndPoint,
        agentNote: s.agentNote,
      };
    }),
    conflicts: structureConflicts.map(c => ({
      id: c.id,
      roadId: c.roadId,
      relation: c.relation,
      unitAId: c.unitA.id,
      unitBId: c.unitB.id,
      overlapStartT: c.overlapStartT,
      overlapEndT: c.overlapEndT,
      gapMeters: c.gapMeters,
      kindConflict: c.kindConflict,
      message: c.message,
    })),
    warnings: elevationWarnings,
  };

  const junctionsFile = {
    crossings: project.crossings.map(c => {
      const layers = resolveCrossingLayers(project, c);
      return {
        ...c,
        nameA: layers.nameA,
        nameB: layers.nameB,
        upperRoadId: layers.upperRoad?.id,
        lowerRoadId: layers.lowerRoad?.id,
        upperY: Number(layers.upperY.toFixed(2)),
        lowerY: Number(layers.lowerY.toFixed(2)),
        actualDelta: Number(layers.actualDelta.toFixed(2)),
        planningIntent: crossingPlanningIntent(c),
      };
    }),
    junctions: project.junctions.map(j => ({
      id: j.id,
      crossingIds: j.crossingIds,
      point: j.point,
      type: j.type,
      layout: j.layout ?? 'standard',
      presetId: j.presetId ?? 'auto',
      radius: j.radius,
      roadIds: j.roadIds,
      signalized: j.signalized,
      source: j.source,
      locked: j.locked,
      agentTask: j.agentTask,
      lanePlanSource: j.lanePlanSource ?? 'auto',
      polygon: j.source === 'manual' || j.locked ? j.polygon : undefined,
      approaches: j.approaches.map(a => ({
        ...a,
        roadName: roadDisplayName(project, a.roadId),
        compassBearing: compassBearingFromVector(Math.sin(a.heading), -Math.cos(a.heading)),
      })),
      // Only include dense lane connection geometry when manually tuned or unresolved; standard auto paths derive deterministically.
      manualOrCustomLaneConnections: j.source === 'manual' || j.lanePlanSource === 'manual' || j.locked ? j.laneConnections : undefined,
      laneConnectionCount: j.laneConnections.length,
      planningIntent: junctionPlanningIntent(j),
    })),
  };

  const movementsList = (project.interchangePlans ?? []).flatMap(plan =>
    plan.movements.map(m => {
      const from = plan.ports.find(p => p.id === m.fromPortId);
      const to = plan.ports.find(p => p.id === m.toPortId);
      const intentMode: PlanningIntentMode = m.disabled || m.status === 'existing'
        ? 'fixed'
        : m.status === 'reference' ? 'reference'
          : m.status === 'preset' ? 'agent_design' : 'fixed';
      return {
        id: m.id,
        interchangePlanId: plan.id,
        interchangeName: plan.name,
        fromPortId: m.fromPortId,
        toPortId: m.toPortId,
        fromRoadId: from?.roadId,
        toRoadId: to?.roadId,
        fromLabel: from ? formatPortLabel(project, from) : '失效接口',
        toLabel: to ? formatPortLabel(project, to) : '失效接口',
        fromBearing: from ? compassBearingFromVector(from.tangent.x, from.tangent.z) : undefined,
        toBearing: to ? compassBearingFromVector(to.tangent.x, to.tangent.z) : undefined,
        fromVector: from?.tangent,
        toVector: to?.tangent,
        status: m.status,
        disabled: m.disabled,
        continuous: m.continuous,
        referencePathId: m.referencePathId,
        intentMode,
      };
    }),
  );

  const interchangesFile = {
    referenceCatalogPath: 'src/citybuilder/InterchangeReferenceCatalog.json',
    referenceCatalogSummary: catalog.references.map(r => ({
      order: r.order,
      presetId: r.id,
      name: r.name,
      file: r.file,
      sha256: r.sha256,
    })),
    interchangePlans: (project.interchangePlans ?? []).map(plan => ({
      id: plan.id,
      name: plan.name,
      roadIds: plan.roadIds,
      roadNames: plan.roadIds.map(id => roadDisplayName(project, id)),
      region: plan.region,
      ports: plan.ports.map(port => ({ ...port, label: formatPortLabel(project, port) })),
      presetId: plan.presetId,
      presetDefinition: plan.presetId ? INTERCHANGE_PRESETS[plan.presetId] : undefined,
      completion: plan.completion,
      referenceIds: plan.references.map(r => r.id),
      movementIds: plan.movements.map(m => m.id),
      preferredUpperRoadId: plan.preferredUpperRoadId,
      crossingId: plan.crossingId,
      highwayConnector: plan.highwayConnector,
      note: plan.note,
      planningIntent: interchangePlanningIntent(plan),
    })),
  };

  const highwayRoutesAndTollsFile = {
    schemaVersion: 1,
    routes: (project.routeRegistries ?? []).map(reg => ({
      ...reg,
      roadNames: reg.roadIds.map(id => roadDisplayName(project, id)),
    })),
    tollPlazas: (project.tollPlazas ?? []).map(plaza => ({
      ...plaza,
      entryLaneValidation: validateTollLaneProfile(plaza.entryLanes, '入口'),
      exitLaneValidation: validateTollLaneProfile(plaza.exitLanes, '出口'),
    })),
  };

  const roundaboutsFile = {
    schemaVersion: 1,
    circulationDirection: 'ccw',
    roundabouts: (project.roundabouts ?? []).map(rb => ({ ...rb })),
  };

  const signalsFile = {
    junctionSignalPlans: project.junctions.filter(j => j.signalized).map(j => ({
      junctionId: j.id,
      config: j.signalConfig,
      plan: buildJunctionSignalPlan(project, j),
    })),
    signals: project.signals,
  };
  const signsFile = { guideSigns: project.guideSigns ?? [] };
  const markingsFile = {
    manualMarkings: project.markings.filter(m => m.source !== 'auto'),
    autoMarkingCount: project.markings.filter(m => m.source === 'auto').length,
  };

  const riversFile = {
    waterAndRailObjects: project.cityObjects.filter(o => o.type === 'river' || o.type === 'lake' || o.type === 'railway').map(o => ({
      ...o,
      planningIntent: cityObjectPlanningIntent(o),
      spatialContext: spatialNeighbors(project, o.region, o.id),
    })),
    waterCrossings: project.waterCrossings,
  };

  const terrainZonesFile = {
    terrainBaseElevation: project.terrainBaseElevation ?? 0,
    terrainZones: project.cityObjects.filter(o => o.type === 'terrain').map(o => ({
      ...o,
      planningIntent: cityObjectPlanningIntent(o),
      spatialContext: spatialNeighbors(project, o.region, o.id),
    })),
  };

  const buildingZonesFile = {
    buildingAndLandmarkZones: project.cityObjects.filter(o => ['building', 'landmark', 'public', 'custom'].includes(o.type)).map(o => ({
      ...o,
      planningIntent: cityObjectPlanningIntent(o),
      spatialContext: spatialNeighbors(project, o.region, o.id),
    })),
  };

  const spatialRelations = analyzeSpatialRelations(project);
  const facilitiesFile = {
    schemaVersion: 1,
    facilities: (project.cityFacilities ?? []).map(f => ({
      ...cityFacilityExportDTO(f),
      categoryLabel: facilityCategorySpec(f.category).label,
      planningIntent: facilityPlanningIntent(f),
      spatialContext: spatialNeighbors(project, f.region, f.id),
    })),
  };

  const developmentAreasFile = {
    schemaVersion: 1,
    spatialPriorityRules: SPATIAL_PRIORITY_RULES,
    developmentAreas: (project.developmentAreas ?? []).map(a => ({
      ...a,
      landUseCategoryLabel: landUseCategorySpec(a.landUseCategory).label,
      densityLabel: DENSITY_LABELS[a.density],
      buildingFormLabel: BUILDING_FORM_LABELS[a.buildingForm],
      buildingStyleLabel: BUILDING_STYLE_LABELS[a.buildingStyle],
      internalRoadPolicyLabel: INTERNAL_ROAD_POLICY_LABELS[a.internalRoadPolicy],
      namingThemeLabel: ROAD_NAMING_THEME_LABELS[a.namingTheme ?? 'agent'],
      areaSqm: Math.round(polygonAreaSqm(a.boundary)),
      planningIntent: developmentAreaPlanningIntent(a),
      spatialContext: spatialNeighbors(project, a.region, a.id),
    })),
    spatialRelations: spatialRelations.developmentAreaRelations,
    spatialConflicts: spatialRelations.conflicts,
  };

  const blocksFile = {
    schemaVersion: 1,
    blocks: project.cityBlocks ?? [],
    blockAssignments: project.blockAssignments ?? [],
    blockPlanning: project.blockPlanning,
    blockDetectionCache: project.blockDetectionCache,
    blockConflicts: (project.cityBlocks ?? []).filter(b => b.conflictWithAuto).map(b => ({
      blockId: b.id,
      name: b.name,
      detail: b.conflictDetail,
    })),
  };

  const namingPolicy = defaultRoadNamingPolicy(project);
  const roadNamingPolicyFile = {
    schemaVersion: 1,
    namingStates: {
      user_confirmed: '用户已确定名称，必须完整保留，禁止擅自改名或拆分统一命名走廊。',
      agent_suggested: '由 Agent 依据全城地理文化与分区主题批量提出的建议名称，供审查确认。',
      unnamed: '暂未正式命名；保留或按分区命名主题提供建议。',
    },
    roadNamingPolicy: namingPolicy,
    confirmedUserRoadNames: project.roads
      .filter(r => effectiveRoadNamingStatus(r) === 'user_confirmed')
      .map(r => ({
        roadId: r.id,
        roadNameId: r.roadNameId,
        name: roadDisplayName(project, r),
        corridorId: project.expresswayCorridors?.find(c => c.roadIds.includes(r.id))?.id,
        namingStatus: 'user_confirmed' as const,
      })),
    unnamedRoads: project.roads
      .filter(r => effectiveRoadNamingStatus(r) === 'unnamed')
      .map(r => ({
        roadId: r.id,
        corridorId: project.expresswayCorridors?.find(c => c.roadIds.includes(r.id))?.id,
        serviceRoad: Boolean(r.serviceRoad),
        namingStatus: 'unnamed' as const,
      })),
    districtNamingThemes: (project.developmentAreas ?? []).map(a => ({
      developmentAreaId: a.id,
      areaName: a.name,
      landUseType: a.landUseType,
      namingTheme: a.namingTheme ?? 'agent',
      namingThemeLabel: ROAD_NAMING_THEME_LABELS[a.namingTheme ?? 'agent'],
      customNamingTheme: a.customNamingTheme,
    })),
    internalRoadRule: {
      rule: namingPolicy.internalRoadRule,
      description: '校园、机场、园区、小区及停车场等内部道路不得占用城市正式路名，只使用内部通道名称或功能标识；Builder 不为未生成的道路虚构正式路名。',
    },
    agentNamingSuggestionContract: {
      requiredFields: ['roadId', 'corridorId', 'districtOrAreaId', 'suggestedName', 'namingBasis', 'namingStatus'],
      description: 'Agent 完成新区内部及新增公共道路建设时，须汇总输出命名建议清单以便用户批量审核；公共道路沿用 Corridor/逻辑道路整体命名，不按段碎片命名。',
    },
    urbanDesignIntents: project.urbanDesignIntents ?? [],
  };

  const intentRulesFile = {
    definitions: Object.fromEntries((['fixed', 'reference', 'agent_design'] as PlanningIntentMode[]).map(mode => [mode, {
      label: PLANNING_INTENT_LABELS[mode],
      description: PLANNING_INTENT_DESCRIPTIONS[mode],
    }])),
    legacyMigrationNotes: project.intentMigrationNotes ?? [],
    roads: Object.fromEntries(project.roads.map(r => [r.id, roadPlanningIntent(r)])),
    crossings: Object.fromEntries(project.crossings.map(c => [c.id, crossingPlanningIntent(c)])),
    junctions: Object.fromEntries(project.junctions.map(j => [j.id, junctionPlanningIntent(j)])),
    interchanges: Object.fromEntries((project.interchangePlans ?? []).map(p => [p.id, interchangePlanningIntent(p)])),
    cityObjects: Object.fromEntries(project.cityObjects.map(o => [o.id, cityObjectPlanningIntent(o)])),
    facilities: Object.fromEntries((project.cityFacilities ?? []).map(f => [f.id, facilityPlanningIntent(f)])),
    developmentAreas: Object.fromEntries((project.developmentAreas ?? []).map(a => [a.id, developmentAreaPlanningIntent(a)])),
  };

  const delegatedRegionsFile = {
    explicitDelegatedRegions: (project.delegatedRegions ?? []).map(reg => ({
      ...reg,
      spatialContext: spatialNeighbors(project, boundsOfPoints(reg.boundary)),
    })),
    delegatedObjects: project.cityObjects
      .filter(o => cityObjectPlanningIntent(o).mode === 'agent_design')
      .map(o => ({
        id: o.id,
        name: o.name,
        type: o.type,
        requirements: o.requirements || o.note || `${o.terrainType ?? o.buildingType ?? o.type}`,
        boundary: o.geometry.points,
        spatialContext: spatialNeighbors(project, o.region, o.id),
      })),
    delegatedInterchanges: (project.interchangePlans ?? [])
      .filter(p => interchangePlanningIntent(p).mode === 'agent_design' || p.completion === 'preset')
      .map(p => ({
        id: p.id,
        name: p.name,
        roadIds: p.roadIds,
        presetId: p.presetId,
        note: p.note,
        boundary: p.region.boundary,
      })),
  };

  const referenceLinesFile = {
    referenceGeometryByInterchange: (project.interchangePlans ?? []).filter(plan => plan.edges.length || plan.nodes.length).map(plan => ({
      interchangePlanId: plan.id, nodes: plan.nodes, edges: plan.edges,
    })),
    interchangeReferences: (project.interchangePlans ?? []).flatMap(plan =>
      plan.references.map(ref => ({
        id: ref.id,
        interchangePlanId: plan.id,
        interchangeName: plan.name,
        movementId: ref.movementId,
        fromLabel: formatPortLabel(project, ref.source),
        toLabel: formatPortLabel(project, ref.target),
        fromRoadId: ref.source.roadId,
        toRoadId: ref.target.roadId,
        source: ref.source,
        target: ref.target,
        edgeIds: ref.edgeIds,
        points: ref.edgeIds.flatMap(eid => plan.edges.find(e => e.id === eid)?.points ?? []),
        invalid: ref.invalid,
        note: ref.note ?? ref.association?.engineeringNote ?? '',
        association: {
          interchangePlanId: ref.association?.interchangePlanId ?? plan.id,
          roadId: ref.association?.roadId ?? ref.source.roadId,
          regionId: ref.association?.regionId ?? plan.region.id,
          engineeringNote: ref.association?.engineeringNote ?? ref.note ?? '',
        },
        planningIntent: referencePlanningIntent(ref),
      })),
    ),
  };

  const annotationsFile = {
    designPrinciplesUpdatedAt: project.designPrinciples?.updatedAt,
    roadNotes: project.roads.filter(r => r.intent || r.planningIntent?.note || r.planningIntent?.requirements || r.gradeTransitions?.some(g => g.note)).map(r => ({
      roadId: r.id,
      roadName: roadDisplayName(project, r),
      note: r.planningIntent?.note ?? r.intent,
      requirements: r.planningIntent?.requirements,
      transitionNotes: (r.gradeTransitions ?? []).filter(g => g.note).map(g => ({ transitionId: g.id, t: g.t, note: g.note })),
    })),
    interchangeNotes: (project.interchangePlans ?? []).filter(p => p.note).map(p => ({ interchangeId: p.id, name: p.name, note: p.note })),
    junctionNotes: project.junctions.filter(j => j.note).map(j => ({ junctionId: j.id, note: j.note })),
    cityObjectNotes: project.cityObjects.filter(o => o.note || o.requirements).map(o => ({ objectId: o.id, name: o.name, type: o.type, note: o.note, requirements: o.requirements })),
    facilityNotes: (project.cityFacilities ?? []).filter(f => f.note || f.requirements).map(f => ({ facilityId: f.id, name: f.name, facilityType: f.facilityType, geometryMode: f.geometryMode, note: f.note, requirements: f.requirements })),
    developmentAreaNotes: (project.developmentAreas ?? []).filter(a => a.note || a.requirements).map(a => ({ areaId: a.id, name: a.name, landUseType: a.landUseType, note: a.note, requirements: a.requirements })),
    delegatedRegionNotes: (project.delegatedRegions ?? []).map(r => ({ regionId: r.id, name: r.name, requirements: r.requirements, note: r.note })),
  };

  const constraintsFile = {
    spatialPriorityRules: SPATIAL_PRIORITY_RULES,
    roadConstraints: project.roads.flatMap(r => (r.constraints ?? []).map(c => ({ ownerId: r.id, ownerName: roadDisplayName(project, r), ...c }))),
    objectConstraints: project.cityObjects.flatMap(o => o.constraints.map(c => ({ ownerId: o.id, ownerName: o.name, ...c }))),
    facilityConstraints: (project.cityFacilities ?? []).flatMap(f => f.constraints.map(c => ({ ownerId: f.id, ownerName: f.name, ...c }))),
    developmentAreaConstraints: (project.developmentAreas ?? []).flatMap(a => (a.constraints ?? []).map(c => ({ ownerId: a.id, ownerName: a.name, ...c }))),
    lockedIds: {
      roads: project.roads.filter(r => r.locked).map(r => r.id),
      junctions: project.junctions.filter(j => j.locked).map(j => j.id),
      cityObjects: project.cityObjects.filter(o => o.locked).map(o => o.id),
      facilities: (project.cityFacilities ?? []).filter(f => f.locked).map(f => f.id),
      developmentAreas: (project.developmentAreas ?? []).filter(a => a.locked).map(a => a.id),
    },
    gradeTransitionHardConstraints: roadSectionsFile.gradeTransitions.map(gt => ({
      transitionId: gt.transitionId,
      roadId: gt.roadId,
      t: gt.t,
      keepRoadId: gt.hardConstraints.keepRoadId,
      noAutoJunctionAtTransition: true,
      softTransitionRange: gt.softTransitionRange,
    })),
    interchangeHardMovementConstraints: movementsList
      .filter(m => m.disabled || m.status === 'existing' || m.status === 'reference' || m.status === 'preset')
      .map(m => ({
        movementId: m.id,
        interchangePlanId: m.interchangePlanId,
        rule: m.disabled ? 'no-connect' : m.status === 'existing' ? 'must-preserve' : 'must-connect',
        fromLabel: m.fromLabel,
        toLabel: m.toLabel,
      })),
  };

  const globalIndexFile = {
    roads: Object.fromEntries(project.roads.map(r => [r.id, {
      file: 'roads/road-network.json',
      displayName: roadDisplayName(project, r),
      presetId: r.presetId,
      corridorId: project.expresswayCorridors?.find(c => c.roadIds.includes(r.id))?.id,
      junctionIds: project.junctions.filter(j => j.roadIds.includes(r.id)).map(j => j.id),
      crossingIds: project.crossings.filter(c => c.roadA === r.id || c.roadB === r.id).map(c => c.id),
      interchangeIds: (project.interchangePlans ?? []).filter(p => p.roadIds.includes(r.id)).map(p => p.id),
      structureIds: (project.roadStructures ?? []).filter(s => s.roadId === r.id).map(s => s.id),
      bounds: boundsOfPoints(r.controls),
    }])),
    structures: Object.fromEntries((project.roadStructures ?? []).map(s => [s.id, {
      file: 'roads/road-structures.json',
      roadId: s.roadId,
      kind: s.kind,
      startT: s.startT,
      endT: s.endT,
      decision: s.decision,
      linkedObstacleIds: [...new Set(s.causes.map(c => c.obstacleId).filter(Boolean))],
    }])),
    corridors: Object.fromEntries((project.expresswayCorridors ?? []).map(c => [c.id, {
      file: 'roads/corridors.json',
      name: c.name,
      roadIds: c.roadIds,
    }])),
    junctions: Object.fromEntries(project.junctions.map(j => [j.id, {
      file: 'intersections/junctions.json',
      roadIds: j.roadIds,
      crossingIds: j.crossingIds,
      point: j.point,
    }])),
    interchanges: Object.fromEntries((project.interchangePlans ?? []).map(p => [p.id, {
      file: 'intersections/interchanges.json',
      name: p.name,
      crossingId: p.crossingId,
      roadIds: p.roadIds,
      movementIds: p.movements.map(m => m.id),
      referenceIds: p.references.map(r => r.id),
    }])),
    movements: Object.fromEntries(movementsList.map(m => [m.id, {
      file: 'intersections/movements.json',
      interchangePlanId: m.interchangePlanId,
      fromRoadId: m.fromRoadId,
      toRoadId: m.toRoadId,
      status: m.status,
      disabled: m.disabled,
    }])),
    regions: Object.fromEntries([
      ...(project.delegatedRegions ?? []).map(r => [r.id, { file: 'planning/delegated-regions.json', kind: 'delegatedRegion', category: r.category, bounds: boundsOfPoints(r.boundary) }]),
      ...project.cityObjects.map(o => [o.id, { file: (o.type === 'river' || o.type === 'lake' || o.type === 'railway') ? 'environment/rivers.json' : o.type === 'terrain' ? 'environment/terrain-zones.json' : 'environment/building-zones.json', kind: o.type, bounds: o.region }]),
      ...(project.cityFacilities ?? []).map(f => [f.id, { file: 'spatial/facilities.json', kind: 'facility', facilityType: f.facilityType, bounds: f.region }]),
      ...(project.developmentAreas ?? []).map(a => [a.id, { file: 'spatial/development-areas.json', kind: 'developmentArea', landUseType: a.landUseType, bounds: a.region }]),
      ...(project.cityBlocks ?? []).map(b => [b.id, { file: 'spatial/blocks.json', kind: 'block', bounds: b.region }]),
    ]),
  };

  const counts: CityPackageManifest['counts'] = {
    roads: project.roads.length,
    routes: highwayRoutesAndTollsFile.routes.length,
    corridors: (project.expresswayCorridors ?? []).length,
    connections: project.connections.length,
    crossings: project.crossings.length,
    junctions: project.junctions.length,
    roundabouts: roundaboutsFile.roundabouts.length,
    tollPlazas: highwayRoutesAndTollsFile.tollPlazas.length,
    interchanges: (project.interchangePlans ?? []).length,
    movements: movementsList.length,
    referenceLines: referenceLinesFile.interchangeReferences.length,
    signals: project.signals.length,
    signs: (project.guideSigns ?? []).length,
    markings: project.markings.length,
    riversAndObstacles: riversFile.waterAndRailObjects.length,
    terrainZones: terrainZonesFile.terrainZones.length,
    buildingAndLandmarkZones: buildingZonesFile.buildingAndLandmarkZones.length,
    cityFacilities: facilitiesFile.facilities.length,
    developmentAreas: developmentAreasFile.developmentAreas.length,
    blocks: blocksFile.blocks.length,
    blockAssignments: blocksFile.blockAssignments.length,
    delegatedRegions: (project.delegatedRegions ?? []).length,
  };

  let files: Record<string, string> = {
    'city-overview.md': buildCityOverviewMd(project, audit, counts),
    'design-principles.md': designPrinciplesMarkdown(project),
    'agent-instructions.md': buildAgentInstructionsMd(project),
    'base/base-reference.json': stableJson(baseMapReference),
    'roads/road-network.json': stableJson(roadNetwork),
    'roads/road-sections.json': stableJson(roadSectionsFile),
    'roads/road-structures.json': stableJson(roadStructuresFile),
    'roads/corridors.json': stableJson(corridorsFile),
    'roads/road-names.json': stableJson(roadNamesFile),
    'roads/expressway-system.json': stableJson(expresswaySystemFile),
    'roads/highway-routes-and-tolls.json': stableJson(highwayRoutesAndTollsFile),
    'intersections/junctions.json': stableJson(junctionsFile),
    'intersections/roundabouts.json': stableJson(roundaboutsFile),
    'intersections/movements.json': stableJson({ movements: movementsList }),
    'intersections/interchanges.json': stableJson(interchangesFile),
    'infrastructure/signals.json': stableJson(signalsFile),
    'infrastructure/signs.json': stableJson(signsFile),
    'infrastructure/markings.json': stableJson(markingsFile),
    'environment/rivers.json': stableJson(riversFile),
    'environment/terrain-zones.json': stableJson(terrainZonesFile),
    'environment/building-zones.json': stableJson(buildingZonesFile),
    'spatial/facilities.json': stableJson(facilitiesFile),
    'spatial/development-areas.json': stableJson(developmentAreasFile),
    'spatial/blocks.json': stableJson(blocksFile),
    'planning/road-naming-policy.json': stableJson(roadNamingPolicyFile),
    'planning/intent-rules.json': stableJson(intentRulesFile),
    'planning/delegated-regions.json': stableJson(delegatedRegionsFile),
    'planning/reference-lines.json': stableJson(referenceLinesFile),
    'planning/annotations.json': stableJson(annotationsFile),
    'planning/constraints.json': stableJson(constraintsFile),
    'planning/global-index.json': stableJson(globalIndexFile),
    'planning/completeness-audit.json': stableJson(audit),
    'preview/city-overview.svg': buildOverviewSvg(project, 'all'),
  };

  if (options.includeDerivedSummary) {
    files['planning/derived-cache-summary.json'] = stableJson({
      derivedOnly: true,
      authoritative: false,
      note: '本文件为导出期计算的派生统计与路段长度/高程摘要，不得覆盖 roads/road-network.json 权威数据。',
      roadMetrics: project.roads.map(r => ({
        roadId: r.id,
        lengthMeters: Number(planarRoadSample(r).length.toFixed(2)),
        speedAtMid: speedAt(r, 0.5),
        nameAtMid: nameAt(r, 0.5, project),
        heightAtStart: Number((pointOnRoadAt(r, 0).y + heightAt(project, r, 0)).toFixed(2)),
        heightAtEnd: Number((pointOnRoadAt(r, 1).y + heightAt(project, r, 1)).toFixed(2)),
        bearingMid: roadCompassBearingAt(r, 0.5, 'forward').bearing,
      })),
    });
  }

  const fileEntries: Record<string, CityPackageFileEntry> = {};
  const derivedSummary = files['planning/derived-cache-summary.json'];
  files = prepareCityPackageReading(files);
  if (options.includeDerivedSummary && derivedSummary) files['planning/derived-cache-summary.json'] = derivedSummary;
  const sortedNames = Object.keys(files).sort();
  for (const name of sortedNames) {
    const content = files[name]!;
    const bytes = packageFileBytes(name, content);
    const category: CityPackageFileEntry['category'] =
      name.endsWith('.md') || name.endsWith('.mjs') ? 'doc'
        : name.startsWith('base/') ? 'base'
          : name.startsWith('preview/') ? 'preview'
            : name === 'planning/derived-cache-summary.json' || name === 'PLAN_INDEX.json' ? 'derived'
              : 'planning';
    fileEntries[name] = {
      sha256: await sha256(bytes),
      bytes: bytes.length,
      category,
      authoritative: category === 'planning' || category === 'base',
    };
  }

  const planDigest = await sha256(sortedNames.map(n => `${n}:${fileEntries[n]!.sha256}`).join('\n'));
  const manifest: CityPackageManifest = {
    protocol: CITY_PACKAGE_PROTOCOL,
    schemaVersion: CITY_PACKAGE_SCHEMA_VERSION,
    projectId: project.id,
    projectName: project.name,
    revision: project.revision,
    planDigest,
    exportedAt,
    baseMapReference,
    counts,
    auditSummary: { ...audit.summary, readyForCityExport: audit.readyForCityExport },
    files: fileEntries,
  };

  const directory = slugName(project.name);
  const allFiles: Record<string, string> = {
    'manifest.json': stableJson(manifest),
    ...files,
  };

  return { directory, manifest, audit, files: allFiles };
}

export function buildCityExportZipBytes(pkg: CityExportPackage): Uint8Array {
  const prefixed = Object.fromEntries(
    Object.entries(pkg.files).map(([name, content]) => [`${pkg.directory}/${name}`, content]),
  );
  return makeZip(prefixed);
}

/** Full-city download uses standard ZIP DEFLATE; other engineering ZIPs keep their existing API. */
export async function buildCompressedCityExportZipBytes(pkg: CityExportPackage): Promise<Uint8Array> {
  const prefixed: Record<string, string> = {};
  const compressed = new Map<string, Uint8Array>();
  for (const [name, content] of Object.entries(pkg.files)) {
    const fullName = `${pkg.directory}/${name}`;
    prefixed[fullName] = content;
    if (typeof CompressionStream === 'undefined') continue;
    const data = packageFileBytes(fullName, content);
    // Unsupported browsers still receive the same complete, valid Store ZIP.
    let compressor: CompressionStream;
    try { compressor = new CompressionStream('deflate-raw' as CompressionFormat); }
    catch { continue; }
    const payload = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
      ? (data.buffer as ArrayBuffer)
      : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    const stream = new Blob([payload]).stream().pipeThrough(compressor);
    compressed.set(fullName, new Uint8Array(await new Response(stream).arrayBuffer()));
  }
  return makeZip(prefixed, compressed);
}

export async function validateCityExportPackage(pkg: CityExportPackage): Promise<{ passed: boolean; errors: string[]; warnings: string[] }> {
  const errors: string[] = [];
  const warnings: string[] = [];

  try {
    const manifest = JSON.parse(pkg.files['manifest.json'] ?? '') as Omit<CityPackageManifest, 'schemaVersion'> & { schemaVersion: number };
    if (manifest.protocol !== CITY_PACKAGE_PROTOCOL || ![1, 2, 3, CITY_PACKAGE_SCHEMA_VERSION].includes(manifest.schemaVersion)) {
      errors.push('全城工程包协议或版本不匹配。');
    }
    const requiredFiles = [
      ...(manifest.schemaVersion === 1 ? ['city-overview.md', 'design-principles.md', 'planning/global-index.json'] : ['CITY_OVERVIEW.md', 'PLAN_INDEX.json', 'query-plan.mjs']), 'agent-instructions.md',
      'base/base-reference.json', 'roads/road-network.json', 'roads/road-sections.json', 'roads/road-structures.json',
      'roads/corridors.json', 'roads/road-names.json', 'roads/expressway-system.json',
      'intersections/junctions.json', 'intersections/movements.json', 'intersections/interchanges.json',
      'infrastructure/signals.json', 'infrastructure/signs.json', 'infrastructure/markings.json',
      'environment/rivers.json', 'environment/terrain-zones.json', 'environment/building-zones.json',
      ...(manifest.schemaVersion >= 3 ? ['spatial/facilities.json', 'spatial/development-areas.json', 'spatial/blocks.json', 'planning/road-naming-policy.json'] : []),
      ...(manifest.counts && ('tollPlazas' in manifest.counts || 'roundabouts' in manifest.counts)
        ? ['roads/highway-routes-and-tolls.json', 'intersections/roundabouts.json']
        : []),
      'planning/intent-rules.json', 'planning/delegated-regions.json', 'planning/reference-lines.json',
      'planning/annotations.json', 'planning/constraints.json',
      'planning/completeness-audit.json', 'preview/city-overview.svg',
    ];
    for (const req of requiredFiles) {
      if (!pkg.files[req] || !manifest.files[req]) errors.push(`缺少全城工程包必需文件：${req}`);
    }
    for (const [name, entry] of Object.entries(manifest.files)) {
      const raw = pkg.files[name];
      if (!raw) { errors.push(`manifest 记录的文件缺失：${name}`); continue; }
      const bytes = packageFileBytes(name, raw);
      if (bytes.length !== entry.bytes) errors.push(`文件字节数校验失败：${name}`);
      if (await sha256(bytes) !== entry.sha256) errors.push(`文件 SHA-256 校验失败：${name}`);
    }

    const network = JSON.parse(pkg.files['roads/road-network.json']!);
    const sections = JSON.parse(pkg.files['roads/road-sections.json']!);
    const corridors = JSON.parse(pkg.files['roads/corridors.json']!);
    const junctionsData = JSON.parse(pkg.files['intersections/junctions.json']!);
    const movementsData = JSON.parse(pkg.files['intersections/movements.json']!);
    const interchangesData = JSON.parse(pkg.files['intersections/interchanges.json']!);
    const refsData = JSON.parse(pkg.files['planning/reference-lines.json']!);
    const globalIndex = JSON.parse(pkg.files[manifest.schemaVersion === 1 ? 'planning/global-index.json' : 'PLAN_INDEX.json']!);

    const roadIds = new Set<string>(network.roads.map((r: { id: string }) => r.id));
    if (roadIds.size !== network.roads.length) errors.push('roads/road-network.json 存在重复 Road ID。');

    for (const sec of sections.sectionsByRoad) {
      if (!roadIds.has(sec.roadId)) errors.push(`road-sections.json 引用不存在的道路：${sec.roadId}`);
    }
    for (const cor of corridors.corridors) {
      for (const id of cor.roadIds) if (!roadIds.has(id)) errors.push(`corridors.json 引用不存在的道路：${id}`);
    }
    for (const grp of corridors.mainServiceConnections ?? []) {
      if (grp.status !== 'conflict' && !grp.agentDelegated) {
        for (const id of grp.generatedRoadIds ?? []) {
          if (!roadIds.has(id)) errors.push(`corridors.json 主辅路连接 ${grp.id} 引用不存在道路：${id}`);
        }
      }
    }
    for (const j of junctionsData.junctions) {
      for (const id of j.roadIds) if (!roadIds.has(id)) errors.push(`junctions.json 引用不存在的道路：${id}`);
    }
    const icIds = new Set<string>(interchangesData.interchangePlans.map((p: { id: string }) => p.id));
    for (const m of movementsData.movements) {
      if (!icIds.has(m.interchangePlanId)) errors.push(`movements.json 引用不存在的立交：${m.interchangePlanId}`);
    }
    for (const r of refsData.interchangeReferences) {
      if (!icIds.has(r.interchangePlanId)) errors.push(`reference-lines.json 引用不存在的立交：${r.interchangePlanId}`);
      if (!roadIds.has(r.fromRoadId) && !r.invalid) warnings.push(`参考线起点道路不在路网中：${r.fromRoadId}`);
    }
    for (const id of roadIds) {
      if (manifest.schemaVersion === 1 ? !globalIndex.roads[id] : globalIndex.columns && !globalIndex.roads.some((r: unknown[]) => r[0] === id)) errors.push(`全城索引缺少道路：${id}`);
    }
    if (pkg.files['roads/highway-routes-and-tolls.json']) {
      const hrData = JSON.parse(pkg.files['roads/highway-routes-and-tolls.json']!);
      for (const reg of hrData.routes ?? []) {
        for (const rId of reg.roadIds ?? []) {
          if (!roadIds.has(rId)) errors.push(`highway-routes-and-tolls.json 路线 ${reg.code} 引用不存在道路：${rId}`);
        }
      }
      for (const tp of hrData.tollPlazas ?? []) {
        if (tp.roadId && !roadIds.has(tp.roadId)) errors.push(`highway-routes-and-tolls.json 收费站 ${tp.id} 引用不存在道路：${tp.roadId}`);
        if (tp.interchangePlanId && !icIds.has(tp.interchangePlanId)) errors.push(`highway-routes-and-tolls.json 收费站 ${tp.id} 引用不存在立交：${tp.interchangePlanId}`);
        if (tp.entryLanes && validateTollLaneProfile(tp.entryLanes, '入口').length) errors.push(`收费站 ${tp.id} 入口车道配置无效`);
        if (tp.exitLanes && validateTollLaneProfile(tp.exitLanes, '出口').length) errors.push(`收费站 ${tp.id} 出口车道配置无效`);
      }
    }
    if (pkg.files['intersections/roundabouts.json']) {
      const rbData = JSON.parse(pkg.files['intersections/roundabouts.json']!);
      for (const rb of rbData.roundabouts ?? []) {
        if (rb.circulationDirection !== 'ccw') errors.push(`roundabouts.json 环岛 ${rb.id} 环行方向必须为 ccw`);
        for (const rId of rb.roadIds ?? []) {
          if (!roadIds.has(rId)) errors.push(`roundabouts.json 环岛 ${rb.id} 引用不存在道路：${rId}`);
          const roadObj = network.roads.find((r: { id: string; presetId: string }) => r.id === rId);
          if (roadObj && isHighwayRoad(roadObj)) errors.push(`roundabouts.json 环岛 ${rb.id} 不得直接关联封闭高速主线：${rId}`);
        }
      }
    }
    if (pkg.files['spatial/blocks.json']) {
      const blocksData = JSON.parse(pkg.files['spatial/blocks.json']!);
      const devData = pkg.files['spatial/development-areas.json'] ? JSON.parse(pkg.files['spatial/development-areas.json']!) : { developmentAreas: [] };
      const blockIds = new Set<string>((blocksData.blocks ?? []).map((b: { id: string }) => b.id));
      const areaIds = new Set<string>((devData.developmentAreas ?? []).map((a: { id: string }) => a.id));
      for (const assign of blocksData.blockAssignments ?? []) {
        if (!blockIds.has(assign.blockId)) errors.push(`blocks.json 归属关系引用不存在的街区：${assign.blockId}`);
        if (assign.developmentAreaId && !areaIds.has(assign.developmentAreaId)) {
          errors.push(`blocks.json 归属关系引用不存在的开发区：${assign.developmentAreaId}`);
        }
      }
    }
    if (manifest.schemaVersion >= 2) {
      const parsedFiles = new Map<string, any>();
      const resolve = (at: string): unknown => {
        const [file, pointer = ''] = at.split('#');
        if (!manifest.files[file!] || !pkg.files[file!]) throw new Error(`索引文件不存在：${file}`);
        if (!parsedFiles.has(file!)) parsedFiles.set(file!, JSON.parse(pkg.files[file!]!));
        return pointer.split('/').slice(1).reduce((v: any, key) => v?.[key.replace(/~1/g, '/').replace(/~0/g, '~')], parsedFiles.get(file!));
      };
      for (const [kind, columns] of Object.entries(globalIndex.columns ?? {}) as Array<[string, string[]]>) {
        const atColumn = columns.indexOf('at');
        for (const row of globalIndex[kind]) {
          const value = resolve(row[atColumn]) as { id?: string } | undefined;
          if (!value || value.id !== row[0]) errors.push(`全城索引实体不一致：${kind}/${row[0]}`);
        }
      }
      if (globalIndex.schemaVersion === 2) {
        if (globalIndex.categories?.roads?.count !== roadIds.size) errors.push('入口索引道路数量不一致。');
        for (const [kind, category] of Object.entries(globalIndex.categories) as Array<[string, { at: string[]; count: number }]>) {
          let count = 0;
          const ids = new Set<string>();
          for (const location of category.at) {
            const values = resolve(location);
            if (!Array.isArray(values)) { errors.push(`入口索引分类不是集合：${location}`); continue; }
            count += values.length;
            for (const value of values) {
              if (typeof value.id !== 'string' || ids.has(value.id)) errors.push(`入口索引分类 ID 缺失或重复：${kind}/${value.id}`);
              ids.add(value.id);
            }
          }
          if (count !== category.count) errors.push(`入口索引分类数量不一致：${kind}`);
        }
      }
      for (const values of Object.values(globalIndex.collections) as Array<Array<{ at: string; count: number }>>) for (const entry of values) {
        const value = resolve(entry.at);
        if (!Array.isArray(value) || value.length !== entry.count) errors.push(`全城索引集合不一致：${entry.at}`);
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  return { passed: errors.length === 0, errors, warnings };
}
