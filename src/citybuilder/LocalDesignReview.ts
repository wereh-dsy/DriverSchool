import { missingEngineeringCrossings } from './EngineeringRangeOverrides';
import { heightAt, pointOnRoadAt, maxGrade, nearestT, planarRoadSample, roadBounds, tangentAt } from './geometry';
import { clipPolyline, geometrySignature, pointInRegion } from './PlanningGeometry';
import { roadWidth } from './presets';
import { isRoundaboutControlledCrossing } from './RoadElevation';
import type { RoadEdit } from './RoadEditing';
import type { CityProject, RegionSelection } from './types';

export interface LocalDesignIssue { id: string; roadIds: string[]; title: string; detail: string; suggestion?: RoadEdit }
export function localDesignIssues(project: CityProject, region: RegionSelection, selectedRoadIds?: string[]): LocalDesignIssue[] {
  const wanted=new Set(selectedRoadIds), minX=Math.min(...region.boundary.map(p=>p.x)),maxX=Math.max(...region.boundary.map(p=>p.x)),minZ=Math.min(...region.boundary.map(p=>p.z)),maxZ=Math.max(...region.boundary.map(p=>p.z));
  const roads:CityProject['roads']=[];
  for(const road of project.roads){if(wanted.size){if(wanted.has(road.id))roads.push(road);}else{const b=roadBounds(road);if(b.maxX>=minX&&b.minX<=maxX&&b.maxZ>=minZ&&b.minZ<=maxZ&&clipPolyline(planarRoadSample(road).points,region.boundary).length)roads.push(road);}if(roads.length>=100)break;}
  const crossingById=new Map(project.crossings.map(c=>[c.id,c]));
  const issues: LocalDesignIssue[] = [];
  const add = (code: string, roadIds: string[], title: string, detail: string, suggestion?: RoadEdit) => {
    const id = `${code}:${geometrySignature(roadIds.map(id => { const road = project.roads.find(road => road.id === id); return road && [road.id, road.controls, road.elevationKeys, road.presetId, road.lanes, road.laneWidth, road.medianWidth, road.sectionSpecs]; }))}`;
    if (!project.dismissedIssues?.includes(id) && !issues.some(issue => issue.id === id)) issues.push({ id, roadIds, title, detail, suggestion });
  };
  for (const road of roads) {
    const sample = planarRoadSample(road);
    let tight = false;
    for (let i = 1; i < road.controls.length - 1; i++) {
      const a = road.controls[i - 1]!, b = road.controls[i]!, c = road.controls[i + 1]!;
      const ab = Math.hypot(b.x - a.x, b.z - a.z), bc = Math.hypot(c.x - b.x, c.z - b.z);
      const dot = ((b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z)) / Math.max(0.001, ab * bc);
      if (dot < Math.cos(Math.PI / 3) && Math.min(ab, bc) < Math.max(20, road.speedLimit)) tight = true;
    }
    if (tight) add('curve', [road.id], '道路曲线偏急', '可局部平滑控制点；不会自动改变你的设计。', { kind: 'smooth', roadId: road.id });
    const grade = maxGrade(project, road);
    if (grade > 12) add('grade', [road.id], '高程过渡距离不足', `当前最大纵坡 ${grade.toFixed(1)}%，可先平滑纵坡再审查。`, { kind: 'elevation', roadId: road.id, startY: road.controls[0]!.y + heightAt(project, road, 0), endY: road.controls.at(-1)!.y + heightAt(project, road, 1) });
    const junctions = project.junctions.flatMap(junction => {
      if(!junction.roadIds.includes(road.id))return[];
      const crossing = junction.crossingIds.map(id=>crossingById.get(id)).find(item=>item&&(item.roadA===road.id||item.roadB===road.id));
      return crossing ? [{ junction, t: crossing.roadA === road.id ? crossing.tA : crossing.tB }] : [];
    }).sort((a, b) => a.t - b.t);
    for (let i = 1; i < junctions.length; i++) if ((junctions[i]!.t - junctions[i - 1]!.t) * sample.length < junctions[i]!.junction.radius + junctions[i - 1]!.junction.radius + 12) add('spacing', [road.id], '相邻路口间距过短', '两处路口的转角和标线可能挤在一起，可保持、手动调整或交给 Agent。');
    for (const spec of road.sectionSpecs ?? []) if (Math.abs(roadWidth(road) - roadWidth({ ...road, ...spec })) > 3 && (spec.transitionLength ?? 0) < 8) add('width', [road.id], '局部断面变化缺少过渡', '建议增加至少 12 米的宽度过渡。', { kind: 'replace-preset', roadIds: [road.id], presetId: spec.presetId, start: spec.start, end: spec.end, spec: { ...spec, transitionLength: 12 } });
    for (const crossing of project.crossings.filter(item => item.roadA === road.id || item.roadB === road.id)) {
      if (isRoundaboutControlledCrossing(project, crossing)) continue;
      const t = crossing.roadA === road.id ? crossing.tA : crossing.tB, other = project.roads.find(item => item.id === (crossing.roadA === road.id ? crossing.roadB : crossing.roadA));
      if (!other) continue;
      const gap=Math.abs(pointOnRoadAt(road,t).y+heightAt(project,road,t)-pointOnRoadAt(other,crossing.roadA===road.id?crossing.tB:crossing.tA).y-heightAt(project,other,crossing.roadA===road.id?crossing.tB:crossing.tA));
      if(crossing.relation!=='same'&&crossing.relation!=='agent'&&gap<4.5)add('clearance',[road.id,other.id],'立体交叉净空可能不足',`交叉点道路高差约 ${gap.toFixed(1)}m，仍保持分离，请交给 Agent 核查结构厚度与净空。`);
      if (crossing.relation !== 'same' && crossing.relation !== 'agent' && Math.min(t, 1 - t) * sample.length < crossing.clearance / 0.12) add('ramp', [road.id], '高架或隧道引道可能过短', '现有净空需要更长的高度过渡，适合交给工程 Agent 处理。');
      const delta = Math.abs(Math.sin(tangentAt(road, t).angle - tangentAt(other, crossing.roadA === road.id ? crossing.tB : crossing.tA).angle));
      if (crossing.relation === 'same' && delta < 0.25) add('crossing', [road.id, other.id], '道路以过小角度交汇', '容易形成狭小三角空间，请审查连接方式。');
      if (['highway', 'expressway'].includes(road.presetId) && ['local', 'special'].includes(other.presetId) && crossing.relation === 'same') add('classification', [road.id, other.id], '快速道路直接连接低等级街道', '建议由 Agent 设计合理接入或立体连接。');
    }
    for(const crossing of missingEngineeringCrossings(project,road.id)){const object=project.cityObjects.find(o=>o.id===crossing.riverId);add('missing-engineering:'+crossing.id,[road.id],`跨越${object?.name??'水域或铁路'}缺少桥隧`, '桥隧可能已由用户删除；只作提醒，不自动补回。可保持现状或主动恢复自动桥隧。');}
    for (const object of project.cityObjects.filter(item => ['river', 'lake', 'terrain', 'railway'].includes(item.type))) {
      const conflict = object.geometry.kind === 'polygon' ? sample.points.some(point => pointInRegion(point,object.geometry.points)) : object.geometry.points.some(p=>nearestT(road,p).distance<(object.width??18)/2);
      if (conflict && !project.waterCrossings.some(item => item.roadId === road.id && item.riverId === object.id)) add('environment', [road.id], `道路与${object.name}存在空间冲突`, '可保留设计意图，或创建桥隧、地形协调工程任务。');
    }
  }
  const localJunctions = project.junctions.filter(junction => pointInRegion(junction.point, region.boundary)).slice(0, 60);
  for (let i = 0; i < localJunctions.length; i++) {
    const a = localJunctions[i]!, neighbors = localJunctions.slice(i + 1).filter(b => a.roadIds.some(id => b.roadIds.includes(id))).slice(0, 8);
    for (let j = 0; j < neighbors.length; j++) for (const c of neighbors.slice(j + 1)) {
      const b = neighbors[j]!; if (!b.roadIds.some(id => c.roadIds.includes(id))) continue;
      const area = Math.abs((b.point.x - a.point.x) * (c.point.z - a.point.z) - (b.point.z - a.point.z) * (c.point.x - a.point.x)) / 2;
      if (area > 1 && area < 400) add('block', [...new Set([...a.roadIds, ...b.roadIds, ...c.roadIds])], '可能形成过小三角地块', `当前三角空间约 ${area.toFixed(0)} 平方米，可保持或交给 Agent 整理。`);
    }
  }
  return issues.slice(0, 60);
}
