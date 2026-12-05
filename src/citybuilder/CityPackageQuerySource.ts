/** Standalone Node script shipped inside the full-city ZIP; no dependencies. */
export const CITY_PACKAGE_QUERY_SOURCE = String.raw`import { readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url)), cache = new Map();
function read(name) {
  const path = resolve(root, name);
  if (!path.startsWith(root + sep)) throw new Error('Path outside package');
  if (!cache.has(name)) cache.set(name, JSON.parse(readFileSync(path, 'utf8')));
  return cache.get(name);
}
function at(locator) {
  const [file, pointer = ''] = locator.split('#');
  return pointer.split('/').slice(1).reduce((v, key) => v?.[key.replace(/~1/g, '/').replace(/~0/g, '~')], read(file));
}
const index = read('PLAN_INDEX.json'), args = process.argv.slice(2), mode = args[0], id = args[1];
const exact = args.includes('--exact') || args.includes('--full');
const context = args.includes('--context') || args.includes('--full');
const net = () => read('roads/road-network.json');
const junctions = () => read('intersections/junctions.json');
const sections = () => read('roads/road-sections.json');
const structures = () => read('roads/road-structures.json');
const envFiles = ['environment/rivers.json','environment/terrain-zones.json','environment/building-zones.json'];
const collectionArrays = file => Object.values(read(file)).filter(Array.isArray).flat();
const objectById = objectId => envFiles.flatMap(collectionArrays).find(o => o.id === objectId);
function entries(kind) {
  if (index.columns) {
    const cols = index.columns[kind];
    if (!cols) throw new Error('Unknown category: ' + kind);
    return (index[kind] ?? []).map(row => ({at:row[cols.indexOf('at')], value:at(row[cols.indexOf('at')])}));
  }
  const category = index.categories?.[kind];
  if (!category) throw new Error('Unknown category: ' + kind);
  return category.at.flatMap(location => at(location).map((value,i) => ({value,at:location+'/'+i})));
}
function find(kind, entityId) {
  const entry = entries(kind).find(e => e.value.id === entityId);
  if (!entry) throw new Error('Unknown ' + kind + ' ID: ' + entityId);
  return {...entry.value, at:entry.at};
}
function bounds(value) {
  if (value.region?.minX !== undefined) return value.region;
  const points = value.controls ?? value.geometry?.points ?? value.boundary ?? value.region?.boundary ?? [];
  return points.reduce((b,p)=>({minX:Math.min(b.minX,p.x),maxX:Math.max(b.maxX,p.x),minZ:Math.min(b.minZ,p.z),maxZ:Math.max(b.maxZ,p.z)}),{minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity});
}
const interchangeIdsFor = roadId => read('intersections/interchanges.json').interchangePlans.filter(p=>p.roadIds.includes(roadId)).map(p=>p.id);
const xyz = p => p ? {x:p.x,y:p.y,z:p.z} : undefined;
function roadSummary(r) {
  const units = structures().structures.filter(s=>s.roadId===r.id);
  const profile = r.elevationModel;
  const location = find('roads',r.id).at;
  const fallbackLength = () => r.controls.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p.x-r.controls[i].x,p.z-r.controls[i].z),0);
  return {id:r.id,name:r.displayName??r.name,presetId:r.presetId,routeCode:r.routeCode,
    lengthMeters:r.lengthMeters??fallbackLength(),lengthBasis:r.lengthMeters===undefined?'legacy-control-polyline':'sampled-centerline',
    lanes:r.lanes,laneWidth:r.laneWidth,widthMeters:r.widthMeters,medianWidth:r.medianWidth,shoulderWidth:r.shoulderWidth,bikeWidth:r.bikeWidth,sidewalkWidth:r.sidewalkWidth,
    speedLimit:r.speedLimit,travelDirection:r.travelDirection,directionSummary:r.directionSummary,
    endpoints:{start:xyz(r.controls[0]),end:xyz(r.controls.at(-1))},
    elevation:{structure:profile?.structure,referenceHeight:profile?.referenceHeight,anchorCount:profile?.anchors.length??0,keyCount:r.elevationKeys.length},
    structures:{count:units.length,kinds:[...new Set(units.map(s=>s.kind))],ids:units.map(s=>s.id)},
    junctionCount:junctions().junctions.filter(j=>j.roadIds.includes(r.id)).length,
    related:{corridorId:r.corridorId,parentRoadId:r.parentRoadId,serviceRoad:r.serviceRoad,interchangeIds:interchangeIdsFor(r.id)},
    locked:r.locked,status:r.status,planningIntent:r.planningIntent,
    geometry:{controls:r.controls.length,elevationKeys:r.elevationKeys.length,elevationAnchors:profile?.anchors.length??0,exactAt:location},
    exactAt:location};
}
function roadGeometry(r) {
  const section = sections().sectionsByRoad.find(s=>s.roadId===r.id);
  return {roadId:r.id,controls:r.controls,elevationKeys:r.elevationKeys,elevationModel:r.elevationModel,
    lanes:r.lanes,laneWidth:r.laneWidth,medianWidth:r.medianWidth,shoulderWidth:r.shoulderWidth,bikeWidth:r.bikeWidth,sidewalkWidth:r.sidewalkWidth,
    sectionSpecs:section?.sectionSpecs??[],structureRanges:section?.structureRanges??[],sectionCuts:section?.sectionCuts??[],
    gradeTransitions:section?.gradeTransitions??[],exactAt:find('roads',r.id).at};
}
function junctionDetail(j) {
  if (exact) return j;
  const {manualOrCustomLaneConnections, polygon, ...rest} = j;
  return {...rest,
    manualLaneMovements:(manualOrCustomLaneConnections??[]).map(({points,...movement})=>movement),
    manualLaneGeometry:{count:manualOrCustomLaneConnections?.length??0,polygonPoints:polygon?.length??0,
      exactAt:'intersections/junctions.json#/junctions/'+junctions().junctions.indexOf(j)}};
}
function objectSummary(o) {
  return {id:o.id,name:o.name,type:o.type,region:o.region,planningIntent:o.planningIntent,note:o.note,requirements:o.requirements,constraints:o.constraints,
    terrainElevation:o.terrainElevation,geometry:{kind:o.geometry.kind,pointCount:o.geometry.points.length,exactAt:find('regions',o.id).at}};
}
function expresswayContext(ids, crossingIds, obstacleIds, selectedStructures) {
  const system = read('roads/expressway-system.json');
  const structureIds = new Set(selectedStructures.map(s=>s.id));
  const relatedExclusion = e => ids.has(e.roadId) || (e.crossingIds??[]).some(id=>crossingIds.has(id))
    || (e.obstacleIds??[]).some(id=>ids.has(id)||obstacleIds.has(id)) || structureIds.has(e.structureId)
    || (e.causeKey && [...crossingIds].some(id=>e.causeKey.includes(id)));
  const knownRoads = new Set(net().roads.map(r=>r.id));
  const unscoped = e => !knownRoads.has(e.roadId);
  return {...system,
    mainlines:system.mainlines.filter(r=>ids.has(r.roadId)),
    serviceRoads:system.serviceRoads.filter(r=>ids.has(r.roadId)||ids.has(r.mainRoadId)),
    serviceJunctionGroups:system.serviceJunctionGroups.filter(g=>(g.serviceRoadIds??[]).some(id=>ids.has(id))||ids.has(g.crossingRoadId)),
    structureIds:(system.structureIds??[]).filter(id=>structureIds.has(id)),
    engineeringExclusions:(system.engineeringExclusions??[]).filter(e=>relatedExclusion(e)||(exact&&unscoped(e))),
    unresolvedExclusions:{count:(system.engineeringExclusions??[]).filter(e=>unscoped(e)&&!relatedExclusion(e)).length,
      included:exact,exactAt:'roads/expressway-system.json#/engineeringExclusions'}};
}
function shared(roadIds, interchangeIds = []) {
  const ids = new Set(roadIds), icIds = new Set(interchangeIds);
  const crosses = junctions().crossings.filter(c => ids.has(c.roadA) || ids.has(c.roadB));
  const js = junctions().junctions.filter(j => j.roadIds.some(r => ids.has(r)));
  const junctionIds = new Set(js.map(j => j.id));
  const structs = structures().structures.filter(s => ids.has(s.roadId));
  const related = new Set([...crosses.flatMap(c => [c.roadA,c.roadB]), ...js.flatMap(j => j.roadIds),
    ...net().connections.filter(c => ids.has(c.fromRoadId) || ids.has(c.toRoadId)).flatMap(c => [c.fromRoadId,c.toRoadId])]);
  const rivers = read('environment/rivers.json');
  const waterCrossings = rivers.waterCrossings.filter(w => ids.has(w.roadId));
  const obstacleIds = new Set([...structs.flatMap(s => s.linkedObstacleIds), ...waterCrossings.map(w => w.obstacleId ?? w.riverId)]);
  // Conservative authored bounds, not a replacement for road geometry or topology.
  const targets = net().roads.filter(r=>ids.has(r.id)).map(bounds);
  const overlaps = b => targets.some(a => a.minX-60 <= b.maxX && a.maxX+60 >= b.minX && a.minZ-60 <= b.maxZ && a.maxZ+60 >= b.minZ);
  const neighboringObjects = entries('regions').filter(e=>overlaps(bounds(e.value))).map(e=>e.value.id);
  const annotations = read('planning/annotations.json'), constraints = read('planning/constraints.json');
  const localMovements = read('intersections/movements.json').movements.filter(m=>icIds.has(m.interchangePlanId)
    && (exact || ids.has(m.fromRoadId) || ids.has(m.toRoadId) || (!m.fromRoadId && !m.toRoadId)));
  const localMovementIds = new Set(localMovements.map(m=>m.id));
  return {
    selectedRoads: net().roads.filter(r => ids.has(r.id)).map(r => exact ? r : roadSummary(r)),
    connections: net().connections.filter(c => ids.has(c.fromRoadId) || ids.has(c.toRoadId)),
    connectionPorts: (net().connectionPorts ?? []).filter(p => ids.has(p.roadId)),
    detachedApproaches: net().detachedApproaches.filter(c => ids.has(c.roadId) || ids.has(c.otherRoadId)),
    relatedRoads: context ? net().roads.filter(r => related.has(r.id) && !ids.has(r.id)).map(r => exact ? r : roadSummary(r)) : [],
    crossings: crosses, junctions: js.map(junctionDetail),
    infrastructure: (() => {
      const data=read('infrastructure/signals.json');
      const signals=data.signals.filter(s=>ids.has(s.roadId)||junctionIds.has(s.junctionId));
      const plans=data.junctionSignalPlans.filter(s=>junctionIds.has(s.junctionId));
      const signs=read('infrastructure/signs.json').guideSigns.filter(s=>ids.has(s.roadId)||ids.has(s.targetRoadId));
      const markings=read('infrastructure/markings.json').manualMarkings.filter(m=>ids.has(m.roadId)||junctionIds.has(m.junctionId));
      return exact?{signals,signalPlans:plans,signs,markings}:{
        signalCount:signals.length,signalPlans:plans.map(p=>({junctionId:p.junctionId,config:p.config,exactAt:'infrastructure/signals.json#/junctionSignalPlans/'+data.junctionSignalPlans.indexOf(p)})),
        signCount:signs.length,markingCount:markings.length,exactFiles:['infrastructure/signals.json','infrastructure/signs.json','infrastructure/markings.json']};
    })(),
    sections: sections().sectionsByRoad.filter(s => ids.has(s.roadId)),
    gradeTransitions: sections().gradeTransitions.filter(s => ids.has(s.roadId)),
    movements: localMovements.map(m=>exact?m:movementSummary(m)),
    structures: structs,
    structureConflicts: structures().conflicts.filter(s => ids.has(s.roadId)),
    elevationWarnings: structures().warnings.filter(s => ids.has(s.roadId)),
    corridors: read('roads/corridors.json').corridors.filter(c => c.roadIds.some(r => ids.has(r))),
    associations: read('roads/corridors.json').associations.filter(c => ids.has(c.sourceRoadId) || ids.has(c.targetRoadId)),
    expresswaySystem: expresswayContext(ids,new Set(crosses.map(c=>c.id)),obstacleIds,structs),
    highwayRoutesAndTolls: cache.has('roads/highway-routes-and-tolls.json') || index.collections?.['roads/highway-routes-and-tolls.json'] ? (() => {
      const hr = read('roads/highway-routes-and-tolls.json');
      return {
        routes: (hr.routes ?? []).filter(r => (r.roadIds ?? []).some(id => ids.has(id))),
        tollPlazas: (hr.tollPlazas ?? []).filter(p => ids.has(p.roadId) || icIds.has(p.interchangePlanId)),
      };
    })() : { routes: [], tollPlazas: [] },
    roundabouts: index.collections?.['intersections/roundabouts.json']
      ? (read('intersections/roundabouts.json').roundabouts ?? []).filter(rb => (rb.roadIds ?? []).some(id => ids.has(id))).map(rb=>exact?rb:{id:rb.id,name:rb.name,roadIds:rb.roadIds,ringLanes:rb.ringLanes,status:rb.status,controlMode:rb.controlMode,exactAt:find('roundabouts',rb.id).at})
      : [],
    names: {registry: exact?read('roads/road-names.json').registry:Object.fromEntries(Object.entries(read('roads/road-names.json').registry).filter(([nameId])=>net().roads.some(r=>(ids.has(r.id)||related.has(r.id))&&r.roadNameId===nameId))),
      namingPaths: read('roads/road-names.json').namingPaths.filter(p => p.steps.some(s => ids.has(s.roadId))),
      ranges: read('roads/road-names.json').roadNameRanges.filter(p => ids.has(p.roadId))},
    obstacles: [...new Set([...obstacleIds, ...neighboringObjects])].map(objectById).filter(Boolean).map(o=>exact?o:objectSummary(o)), waterCrossings,
    annotations: Object.fromEntries(Object.entries(annotations).map(([key, value]) => [key, Array.isArray(value) ? value.filter(v => ids.has(v.roadId) || icIds.has(v.interchangeId) || obstacleIds.has(v.objectId) || neighboringObjects.includes(v.objectId) || junctionIds.has(v.junctionId)) : value])),
    constraints: {...constraints,
      roadConstraints: constraints.roadConstraints.filter(c => ids.has(c.ownerId)),
      objectConstraints: constraints.objectConstraints.filter(c => obstacleIds.has(c.ownerId) || neighboringObjects.includes(c.ownerId)),
      gradeTransitionHardConstraints: constraints.gradeTransitionHardConstraints.filter(c => ids.has(c.roadId)),
      interchangeHardMovementConstraints: constraints.interchangeHardMovementConstraints.filter(c => icIds.has(c.interchangePlanId) && (exact || localMovementIds.has(c.movementId)))},
    intentRules: read('planning/intent-rules.json'),
    issues: read('planning/completeness-audit.json').findings.filter(f => ids.has(f.entityId) || icIds.has(f.entityId) || junctionIds.has(f.entityId) || obstacleIds.has(f.entityId) || neighboringObjects.includes(f.entityId)),
    delegatedRegions: read('planning/delegated-regions.json').explicitDelegatedRegions.filter(r => r.relatedRoadIds.some(id => ids.has(id)) || neighboringObjects.includes(r.id)),
    exactData: 'Use at <file>#<JSON-pointer>, or --exact --context, to read every referenced coordinate; summaries do not override exact data.'
  };
}
function movementSummary(m) {
  const {fromVector,toVector,...relation}=m;
  return relation;
}
function interchangeSummary(plan) {
  return {id:plan.id,name:plan.name,presetId:plan.presetId,completion:plan.completion,
    roadIds:plan.roadIds,roadNames:plan.roadNames,preferredUpperRoadId:plan.preferredUpperRoadId,crossingId:plan.crossingId,
    ports:plan.ports.map(({id,roadId,direction,role,valid})=>({id,roadId,direction,role,valid})),
    movements:read('intersections/movements.json').movements.filter(m=>m.interchangePlanId===plan.id).map(movementSummary),
    referenceCount:plan.referenceIds.length,note:plan.note,planningIntent:plan.planningIntent,exactAt:find('interchanges',plan.id).at};
}
function listing(kind) {
  const type = args[args.indexOf('--type')+1];
  return {kind,objects:entries(kind).filter(e=>!args.includes('--type')||[e.value.presetId,e.value.category,e.value.facilityType,e.value.networkKind].includes(type))
    .map(e=>({id:e.value.id,name:e.value.displayName??e.value.name,type:e.value.presetId??e.value.category??e.value.type??e.value.networkKind,routeCode:e.value.routeCode,exactAt:e.at}))};
}
let result;
if (mode === 'index') result = id?listing(id):index;
else if (mode === 'list') result = listing(id);
else if (mode === 'at') {
  result = at(id);
  if (result === undefined) throw new Error('Unknown JSON pointer: ' + id);
} else if (mode === 'neighbors') {
  const data = shared([id], interchangeIdsFor(id));
  const relatedIds = new Set([...data.crossings.flatMap(c => [c.roadA,c.roadB]),...data.connections.flatMap(c=>[c.fromRoadId,c.toRoadId])]);
  for (const j of data.junctions) for (const roadId of j.roadIds) relatedIds.add(roadId);
  result = {roadId:id,
    relatedRoads:net().roads.filter(r=>relatedIds.has(r.id)&&r.id!==id).map(r=>exact?r:roadSummary(r)),
    junctions:data.junctions.map(j=>({id:j.id,roadIds:j.roadIds,point:j.point,exactAt:'intersections/junctions.json#/junctions/'+junctions().junctions.findIndex(v=>v.id===j.id)})),
    structures:data.structures, structureConflicts:data.structureConflicts, elevationWarnings:data.elevationWarnings,
    obstacles:data.obstacles.map(o=>({id:o.id,name:o.name,type:o.type,exactAt:find('regions',o.id).at})),
    detail:'Use --geometry / --full or the exact locators for precise construction data.'};
} else if (mode === 'road') {
  const row = find('roads', id), road = at(row.at);
  if (exact) result={road,...shared([id],interchangeIdsFor(id)),indexedAt:row.at};
  else if (args.includes('--geometry')) result=roadGeometry(road);
  else if (context) result={road:roadSummary(road),...shared([id],interchangeIdsFor(id)),indexedAt:row.at};
  else result={road:roadSummary(road),indexedAt:row.at};
} else if (mode === 'interchange') {
  const row = find('interchanges', id), plan = at(row.at);
  const needsReferences=exact||args.includes('--references')||args.includes('--geometry');
  const refData=needsReferences?read('planning/reference-lines.json'):undefined;
  const references=(refData?.interchangeReferences??[]).filter(r=>r.interchangePlanId===id);
  const referenceGeometry=(refData?.referenceGeometryByInterchange??[]).filter(g=>g.interchangePlanId===id);
  const movements=read('intersections/movements.json').movements.filter(m=>m.interchangePlanId===id);
  const requirements={note:plan.note,planningIntent:plan.planningIntent};
  if (exact) result={...shared(plan.roadIds,[id]),interchange:plan,movements,references,referenceGeometry,indexedAt:row.at};
  else if (args.includes('--movements')) result={interchangeId:id,movements,requirements};
  else if (args.includes('--references')) result={interchangeId:id,references,referenceGeometry,requirements};
  else if (args.includes('--geometry')) result={interchangeId:id,region:plan.region,ports:plan.ports,roads:net().roads.filter(r=>plan.roadIds.includes(r.id)).map(roadGeometry),references,referenceGeometry};
  else result={interchange:interchangeSummary(plan),...(context?shared(plan.roadIds,[id]):{}),indexedAt:row.at};
} else if (mode === 'region') result = at(find('regions', id).at);
else if (mode === 'facility') result = at(find('facilities', id).at);
else if (mode === 'area') result = at(find('developmentAreas', id).at);
else if (mode === 'block') result = at(find('blocks', id).at);
else if (mode === 'roundabout') result = at(find('roundabouts', id).at);
else if (mode === 'toll') result = at(find('tollPlazas', id).at);
else if (mode === 'route') result = at(find('routes', id).at);
else if (mode === 'spatial') {
  result = {
    facilitiesCount: index.categories?.facilities?.count ?? index.facilities?.length ?? 0,
    developmentAreasCount: index.categories?.developmentAreas?.count ?? index.developmentAreas?.length ?? 0,
    blocksCount: index.categories?.blocks?.count ?? index.blocks?.length ?? 0,
    roadNamingPolicy: read('planning/road-naming-policy.json'),
    spatialRelations: read('spatial/development-areas.json').spatialRelations,
  };
}
else throw new Error('Usage: node query-plan.mjs index | list <category> [--type TYPE] | road <ID> [--summary|--context|--geometry|--full] | neighbors <ID> [--exact] | interchange <ID> [--summary|--context|--movements|--references|--geometry|--full] | region <ID> | facility <ID> | area <ID> | block <ID> | spatial | at <file>#<JSON-pointer>');
process.stdout.write(JSON.stringify(result) + '\n');
`;
