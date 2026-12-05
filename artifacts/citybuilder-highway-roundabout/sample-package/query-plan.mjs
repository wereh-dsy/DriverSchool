import { readFileSync } from 'node:fs';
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
const exact = args.includes('--exact'), context = args.includes('--context');
const net = () => read('roads/road-network.json');
const junctions = () => read('intersections/junctions.json');
const sections = () => read('roads/road-sections.json');
const structures = () => read('roads/road-structures.json');
const envFiles = ['environment/rivers.json','environment/terrain-zones.json','environment/building-zones.json'];
const collectionArrays = file => Object.values(read(file)).filter(Array.isArray).flat();
const objectById = objectId => envFiles.flatMap(collectionArrays).find(o => o.id === objectId);
function find(kind, entityId) {
  const cols = index.columns[kind], row = index[kind]?.find(r => r[0] === entityId);
  if (!row) throw new Error('Unknown ' + kind + ' ID: ' + entityId);
  return Object.fromEntries(cols.map((k, i) => [k, row[i]]));
}
function roadSummary(r) {
  const {controls, elevationKeys, elevationModel, ...rest} = r;
  const row = find('roads', r.id);
  return {...rest, geometry: {controls: controls.length, elevationKeys: elevationKeys.length,
    elevationAnchors: elevationModel?.anchors?.length ?? 0, exactAt: row.at}};
}
function junctionDetail(j) {
  if (exact) return j;
  const {manualOrCustomLaneConnections, ...rest} = j;
  return {...rest, manualLaneGeometry: {count: manualOrCustomLaneConnections?.length ?? 0,
    exactAt: 'intersections/junctions.json#/junctions/' + junctions().junctions.indexOf(j)}};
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
  const targets = index.roads.filter(row => ids.has(row[0])).map(row => row[index.columns.roads.indexOf('bounds')]);
  const overlaps = b => targets.some(a => a.minX-60 <= b.maxX && a.maxX+60 >= b.minX && a.minZ-60 <= b.maxZ && a.maxZ+60 >= b.minZ);
  const neighboringObjects = index.regions.filter(row => overlaps(row[index.columns.regions.indexOf('bounds')])).map(row => row[0]);
  const annotations = read('planning/annotations.json'), constraints = read('planning/constraints.json');
  return {
    selectedRoads: net().roads.filter(r => ids.has(r.id)).map(r => exact ? r : roadSummary(r)),
    connections: net().connections.filter(c => ids.has(c.fromRoadId) || ids.has(c.toRoadId)),
    connectionPorts: (net().connectionPorts ?? []).filter(p => ids.has(p.roadId)),
    detachedApproaches: net().detachedApproaches.filter(c => ids.has(c.roadId) || ids.has(c.otherRoadId)),
    relatedRoads: context ? net().roads.filter(r => related.has(r.id) && !ids.has(r.id)).map(r => exact ? r : roadSummary(r)) : [],
    crossings: crosses, junctions: js.map(junctionDetail),
    infrastructure: {
      signals: read('infrastructure/signals.json').signals.filter(s => ids.has(s.roadId) || junctionIds.has(s.junctionId)),
      signalPlans: read('infrastructure/signals.json').junctionSignalPlans.filter(s => junctionIds.has(s.junctionId)),
      signs: read('infrastructure/signs.json').guideSigns.filter(s => ids.has(s.roadId) || ids.has(s.targetRoadId)),
      markings: read('infrastructure/markings.json').manualMarkings.filter(m => ids.has(m.roadId) || junctionIds.has(m.junctionId))
    },
    sections: sections().sectionsByRoad.filter(s => ids.has(s.roadId)),
    gradeTransitions: sections().gradeTransitions.filter(s => ids.has(s.roadId)),
    structures: structs,
    structureConflicts: structures().conflicts.filter(s => ids.has(s.roadId)),
    elevationWarnings: structures().warnings.filter(s => ids.has(s.roadId)),
    corridors: read('roads/corridors.json').corridors.filter(c => c.roadIds.some(r => ids.has(r))),
    associations: read('roads/corridors.json').associations.filter(c => ids.has(c.sourceRoadId) || ids.has(c.targetRoadId)),
    expresswaySystem: read('roads/expressway-system.json'),
    highwayRoutesAndTolls: cache.has('roads/highway-routes-and-tolls.json') || index.collections?.['roads/highway-routes-and-tolls.json'] ? (() => {
      const hr = read('roads/highway-routes-and-tolls.json');
      return {
        routes: (hr.routes ?? []).filter(r => (r.roadIds ?? []).some(id => ids.has(id))),
        tollPlazas: (hr.tollPlazas ?? []).filter(p => ids.has(p.roadId) || icIds.has(p.interchangePlanId)),
      };
    })() : { routes: [], tollPlazas: [] },
    roundabouts: index.collections?.['intersections/roundabouts.json']
      ? (read('intersections/roundabouts.json').roundabouts ?? []).filter(rb => (rb.roadIds ?? []).some(id => ids.has(id)))
      : [],
    names: {registry: read('roads/road-names.json').registry,
      namingPaths: read('roads/road-names.json').namingPaths.filter(p => p.steps.some(s => ids.has(s.roadId))),
      ranges: read('roads/road-names.json').roadNameRanges.filter(p => ids.has(p.roadId))},
    obstacles: [...new Set([...obstacleIds, ...neighboringObjects])].map(objectById).filter(Boolean), waterCrossings,
    annotations: Object.fromEntries(Object.entries(annotations).map(([key, value]) => [key, Array.isArray(value) ? value.filter(v => ids.has(v.roadId) || icIds.has(v.interchangeId) || obstacleIds.has(v.objectId) || neighboringObjects.includes(v.objectId)) : value])),
    constraints: {...constraints,
      roadConstraints: constraints.roadConstraints.filter(c => ids.has(c.ownerId)),
      objectConstraints: constraints.objectConstraints.filter(c => obstacleIds.has(c.ownerId) || neighboringObjects.includes(c.ownerId)),
      gradeTransitionHardConstraints: constraints.gradeTransitionHardConstraints.filter(c => ids.has(c.roadId)),
      interchangeHardMovementConstraints: constraints.interchangeHardMovementConstraints.filter(c => icIds.has(c.interchangePlanId))},
    intentRules: read('planning/intent-rules.json'),
    issues: read('planning/completeness-audit.json').findings.filter(f => ids.has(f.entityId) || icIds.has(f.entityId) || junctionIds.has(f.entityId) || obstacleIds.has(f.entityId) || neighboringObjects.includes(f.entityId)),
    delegatedRegions: read('planning/delegated-regions.json').explicitDelegatedRegions.filter(r => r.relatedRoadIds.some(id => ids.has(id)) || neighboringObjects.includes(r.id)),
    exactData: 'Use at <file>#<JSON-pointer>, or --exact --context, to read every referenced coordinate; summaries do not override exact data.'
  };
}
let result;
if (mode === 'index') result = index;
else if (mode === 'at') {
  result = at(id);
  if (result === undefined) throw new Error('Unknown JSON pointer: ' + id);
} else if (mode === 'neighbors') {
  const row = find('roads', id), data = shared([id], row.interchangeIds);
  const relatedIds = new Set([...data.crossings.flatMap(c => [c.roadA,c.roadB]),...data.connections.flatMap(c=>[c.fromRoadId,c.toRoadId])]);
  for (const j of data.junctions) for (const roadId of j.roadIds) relatedIds.add(roadId);
  result = {roadId:id,
    relatedRoads:net().roads.filter(r=>relatedIds.has(r.id)&&r.id!==id).map(r=>exact?r:roadSummary(r)),
    junctions:data.junctions.map(j=>({id:j.id,roadIds:j.roadIds,point:j.point,exactAt:'intersections/junctions.json#/junctions/'+junctions().junctions.findIndex(v=>v.id===j.id)})),
    structures:data.structures, structureConflicts:data.structureConflicts, elevationWarnings:data.elevationWarnings,
    obstacles:data.obstacles.map(o=>({id:o.id,name:o.name,type:o.type,exactAt:find('regions',o.id).at})),
    detail:'road returns complete selected-road constraints; use the locators or --exact to fetch precise neighbor geometry.'};
} else if (mode === 'road') {
  const row = find('roads', id), road = at(row.at);
  result = {road, ...shared([id], row.interchangeIds), indexedAt: row.at};
} else if (mode === 'interchange') {
  const row = find('interchanges', id), plan = at(row.at);
  const refs = read('planning/reference-lines.json');
  result = {interchange: plan,
    movements: read('intersections/movements.json').movements.filter(m => m.interchangePlanId === id),
    references: refs.interchangeReferences.filter(r => r.interchangePlanId === id),
    referenceGeometry: (refs.referenceGeometryByInterchange ?? []).filter(g => g.interchangePlanId === id),
    ...shared(plan.roadIds, [id]), indexedAt: row.at};
} else if (mode === 'region') result = at(find('regions', id).at);
else if (mode === 'facility') result = at(find('facilities', id).at);
else if (mode === 'area') result = at(find('developmentAreas', id).at);
else if (mode === 'block') result = at(find('blocks', id).at);
else if (mode === 'roundabout') result = at(find('roundabouts', id).at);
else if (mode === 'toll') result = at(find('tollPlazas', id).at);
else if (mode === 'route') result = at(find('routes', id).at);
else if (mode === 'spatial') {
  result = {
    facilitiesCount: (index.facilities ?? []).length,
    developmentAreasCount: (index.developmentAreas ?? []).length,
    blocksCount: (index.blocks ?? []).length,
    roadNamingPolicy: read('planning/road-naming-policy.json'),
    spatialRelations: read('spatial/development-areas.json').spatialRelations,
  };
}
else throw new Error('Usage: node query-plan.mjs index | road <ID> [--context] [--exact] | neighbors <ID> [--exact] | interchange <ID> [--context] [--exact] | region <ID> | facility <ID> | area <ID> | block <ID> | spatial | at <file>#<JSON-pointer>');
process.stdout.write(JSON.stringify(result) + '\n');
