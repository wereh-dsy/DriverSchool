import { setRoadStructure } from './RoadElevation';
import { clipPolyline, boundsOf, planId, polylineInRegion } from './PlanningGeometry';
import { nearestT, sampleControls } from './geometry';
import { planningTransaction, rebuildLocalEngineering } from './RoadEditing';
import { ROAD_PRESETS } from './presets';
import type { CityProject, ControlPoint, RegionSelection, RoadPath } from './types';

export interface NetworkDraftOptions { layout: 'grid' | 'offset' | 'free' | 'mixed'; spacing: number; angleDegrees: number; portIds?: string[] }
export function generateNetworkDraft(project: CityProject, region: RegionSelection, options: NetworkDraftOptions): string[] {
  if (!Number.isFinite(options.spacing + options.angleDegrees) || options.spacing < 40 || options.spacing > 1000) throw new Error('路网间距需为 40–1000 米。');
  const created: string[] = [];
  planningTransaction(project, candidate => {
    const angle = options.angleDegrees * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
    const local = region.boundary.map(p => ({ x: p.x * c + p.z * s, y: p.y, z: -p.x * s + p.z * c })), bounds = boundsOf(local);
    const toWorld = (x: number, z: number) => ({ x: x * c - z * s, y: 0, z: x * s + z * c });
    const count = Math.ceil((bounds.maxX - bounds.minX + bounds.maxZ - bounds.minZ) / options.spacing);
    if (count > 100) throw new Error('所选区域过大或道路过密，请增大间距或拆成多个区域。');
    const addRoad = (points: ControlPoint[], presetId: 'local' | 'secondary', name: string) => {
      const id = planId('road');
      candidate.roads.push({ id, name, presetId, controls: points, speedLimit: ROAD_PRESETS[presetId].speed,
        nameRanges: [], speedRanges: [], elevationKeys: [], status: 'draft', role: presetId === 'local' ? 'residential' : 'transport', intent: `区域 ${region.id} 的${options.layout}路网草案` });
      setRoadStructure(candidate.roads.at(-1)!,'ground');
      created.push(id);
    };
    let number = 0;
    for (const axis of ['x', 'z'] as const) {
      const min = axis === 'x' ? bounds.minX : bounds.minZ, max = axis === 'x' ? bounds.maxX : bounds.maxZ;
      for (let coordinate = min + options.spacing / 2, index = 0; coordinate < max; coordinate += options.spacing, index++) {
        const xAxis = axis === 'x', a = toWorld(xAxis ? coordinate : bounds.minX - 1, xAxis ? bounds.minZ - 1 : coordinate), b = toWorld(xAxis ? coordinate : bounds.maxX + 1, xAxis ? bounds.maxZ + 1 : coordinate);
        const curved = options.layout === 'free' || (options.layout === 'mixed' && index % 3 === 1);
        const middle = toWorld(xAxis ? coordinate + options.spacing * 0.18 * (index % 2 ? 1 : -1) : (bounds.minX + bounds.maxX) / 2,
          xAxis ? (bounds.minZ + bounds.maxZ) / 2 : coordinate + options.spacing * 0.18 * (index % 2 ? 1 : -1));
        const controls: ControlPoint[] = (curved || options.layout === 'offset' && index % 2 ? [a, middle, b] : [a, b]).map(point => ({ ...point, mode: curved ? 'smooth' : 'corner', strength: 0.65 }));
        for (const points of clipPolyline(sampleControls(controls), region.boundary)) {
          if (points.length < 2 || Math.hypot(points[0]!.x - points.at(-1)!.x, points[0]!.z - points.at(-1)!.z) < 10) continue;
          addRoad(points.map(point => ({ ...point, mode: 'corner', strength: 0.65 })), index % 3 === 0 ? 'secondary' : 'local', `草案${axis === 'x' ? '纵' : '横'}街 ${++number}`);
        }
      }
    }
    for (const port of candidate.connectionPorts!.filter(item => options.portIds?.includes(item.id))) {
      const nearest = candidate.roads.filter(road => created.includes(road.id)).map(road => ({ road, near: nearestT(road, port.position) })).sort((a, b) => a.near.distance - b.near.distance)[0];
      if (!nearest || nearest.near.distance < 0.5 || nearest.near.distance > options.spacing * 1.5) continue;
      const points = [port.position, nearest.near.point];
      if (polylineInRegion(points, region.boundary) || clipPolyline(points, region.boundary, false).every(piece => piece.every(point => Math.hypot(point.x - port.position.x, point.z - port.position.z) <= port.adjustmentRadius))) {
        addRoad(points.map(point => ({ ...point, mode: 'corner', strength: 0.65 })), 'secondary', `草案接口连接 ${++number}`);
        const id = created.at(-1)!;
        if (port.t < 1e-6 || port.t > 1 - 1e-6) candidate.connections.push({ id: planId('connection'), fromRoadId: id, fromEnd: 'start', toRoadId: port.roadId, toEnd: port.t < .5 ? 'start' : 'end', explicit: true });
        if (nearest.near.t < 1e-6 || nearest.near.t > 1 - 1e-6) candidate.connections.push({ id: planId('connection'), fromRoadId: id, fromEnd: 'end', toRoadId: nearest.road.id, toEnd: nearest.near.t < .5 ? 'start' : 'end', explicit: true });
      }
    }
    if (!created.length) throw new Error('当前区域未生成有效道路，请调整间距或边界。');
    rebuildLocalEngineering(candidate, new Set(created));
  });
  return created;
}

export function roadDraftById(project: CityProject, ids: string[]): RoadPath[] { return project.roads.filter(road => ids.includes(road.id)); }
