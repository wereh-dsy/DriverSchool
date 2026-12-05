import { CITY_PACKAGE_QUERY_SOURCE } from './CityPackageQuerySource';
import { planarRoadSample } from './geometry';
import { roadWidth } from './presets';
import type { CityFacility, Point, RoadPath } from './types';

type JsonRecord = Record<string, any>;

/** Omit only inactive editor geometry that is exactly the active geometry. */
export function cityFacilityExportDTO(facility: CityFacility): CityFacility {
  const dto = { ...facility };
  const samePoint = (a: Point, b: Point) => {
    const keys = Object.keys(a) as Array<keyof Point>;
    return keys.length === Object.keys(b).length && keys.every(key => Object.is(a[key], b[key]));
  };
  const points = facility.geometry.points;
  if (facility.geometry.kind === 'point' && points.length === 1 && facility.savedPoint && samePoint(facility.savedPoint, points[0]!)) delete dto.savedPoint;
  if (facility.geometry.kind === 'polygon' && facility.savedPolygon?.length === points.length
    && facility.savedPolygon.every((point, i) => samePoint(point, points[i]!))) delete dto.savedPolygon;
  return dto;
}

/** Package-only projection; never edits a CityProject or its browser storage. */
export function prepareCityPackageReading(source: Record<string, string>): Record<string, string> {
  const files = { ...source };
  // Parse each module once; serialize changed DTOs and the compact modules once
  // at the end, rather than building another formatted intermediate copy.
  const parsed = new Map<string, JsonRecord>();
  const dirty = new Set<string>();
  const read = (file: string): JsonRecord => {
    if (!parsed.has(file)) parsed.set(file, JSON.parse(files[file]!));
    return parsed.get(file)!;
  };
  const write = (file: string, data: JsonRecord) => { parsed.set(file, data); dirty.add(file); files[file] ??= ''; };
  const net = read('roads/road-network.json'), junctions = read('intersections/junctions.json');
  const interchanges = read('intersections/interchanges.json');
  const regions = read('planning/delegated-regions.json'), references = read('planning/reference-lines.json');
  const facilitiesData = files['spatial/facilities.json'] ? read('spatial/facilities.json') : { facilities: [] };
  const devAreasData = files['spatial/development-areas.json'] ? read('spatial/development-areas.json') : { developmentAreas: [] };
  const environment = ['environment/rivers.json', 'environment/terrain-zones.json', 'environment/building-zones.json'];
  const allObjects = environment.flatMap(file => Object.entries(read(file))
    .filter(([, values]) => Array.isArray(values)).flatMap(([key, values]) => (values as JsonRecord[]).flatMap((value, i) => value.geometry?.points && value.region ? [{ value, at: `${file}#/${key}/${i}` }] : [])));
  // Scalar summary measurements do not replace or resample persisted controls.
  let addedMeasurements = false;
  for (const road of net.roads as Array<RoadPath & { lengthMeters?: number; widthMeters?: number }>) {
    if (road.lengthMeters === undefined) { road.lengthMeters = planarRoadSample(road).length; addedMeasurements = true; }
    if (road.widthMeters === undefined) { road.widthMeters = roadWidth(road); addedMeasurements = true; }
  }
  if (addedMeasurements) write('roads/road-network.json', net);
  if (files['spatial/facilities.json']) {
    let changed = false;
    facilitiesData.facilities = (facilitiesData.facilities ?? []).map((facility: CityFacility) => {
      const dto = cityFacilityExportDTO(facility);
      changed ||= dto.savedPoint !== facility.savedPoint || dto.savedPolygon !== facility.savedPolygon;
      return dto;
    });
    if (changed) write('spatial/facilities.json', facilitiesData);
  }

  // Intent maps duplicate the authoritative objects exactly. Retain any legacy
  // override that differs, rather than assuming arbitrary imported maps agree.
  const rules = read('planning/intent-rules.json');
  const authoritative: Record<string, JsonRecord[]> = {
    roads: net.roads, crossings: junctions.crossings, junctions: junctions.junctions,
    interchanges: interchanges.interchangePlans, cityObjects: allObjects.map(o => o.value),
    facilities: facilitiesData.facilities ?? [],
    developmentAreas: devAreasData.developmentAreas ?? [],
  };
  const entitySources = {
    roads: 'roads/road-network.json#/roads', crossings: 'intersections/junctions.json#/crossings',
    junctions: 'intersections/junctions.json#/junctions', interchanges: 'intersections/interchanges.json#/interchangePlans',
    cityObjects: environment,
    facilities: 'spatial/facilities.json#/facilities',
    developmentAreas: 'spatial/development-areas.json#/developmentAreas',
  };
  const overrides: JsonRecord = {};
  for (const [kind, values] of Object.entries(authoritative)) {
    const byId = new Map(values.map(v => [v.id, v.planningIntent]));
    for (const [id, intent] of Object.entries(rules[kind] ?? {})) {
      if (JSON.stringify(intent) !== JSON.stringify(byId.get(id))) (overrides[kind] ??= {})[id] = intent;
    }
    delete rules[kind];
  }
  write('planning/intent-rules.json', { ...rules, entitySources, ...(Object.keys(overrides).length ? { overrides } : {}) });

  // References share authored edges. Only remove flattened point copies when
  // the exact original edge sequence is present and byte-for-byte equivalent.
  const geometryByPlan = new Map((references.referenceGeometryByInterchange ?? []).map((g: JsonRecord) => [g.interchangePlanId, g]));
  for (const ref of references.interchangeReferences) {
    const geometry = geometryByPlan.get(ref.interchangePlanId) as JsonRecord | undefined;
    if (!geometry) continue;
    const edges = new Map(geometry.edges.map((e: JsonRecord) => [e.id, e]));
    const points = ref.edgeIds.flatMap((id: string) => (edges.get(id) as JsonRecord | undefined)?.points ?? []);
    if (JSON.stringify(points) === JSON.stringify(ref.points)) {
      delete ref.points;
      ref.geometrySource = { interchangePlanId: ref.interchangePlanId, edgeIds: ref.edgeIds };
    }
  }
  write('planning/reference-lines.json', references);
  // Delegated objects borrow the original authored boundary rather than copy it.
  for (const delegated of regions.delegatedObjects) {
    const object = allObjects.find(o => o.value.id === delegated.id);
    if (object && JSON.stringify(object.value.geometry.points) === JSON.stringify(delegated.boundary)) {
      delete delegated.boundary; delegated.boundaryRef = `${object.at}/geometry/points`;
    }
  }
  write('planning/delegated-regions.json', regions);

  const collections = Object.fromEntries(Object.keys(files).filter(file => file.endsWith('.json')
    && !['manifest.json', 'PLAN_INDEX.json', 'planning/global-index.json', 'planning/derived-cache-summary.json'].includes(file))
    .sort().map(file => [file, Object.entries(read(file)).filter(([, value]) => Array.isArray(value))
      .map(([key, value]) => ({ at: `${file}#/${key}`, count: (value as unknown[]).length }))]));
  const categorySources: Record<string, string[]> = {
    roads: ['roads/road-network.json#/roads'],
    corridors: ['roads/corridors.json#/corridors'],
    junctions: ['intersections/junctions.json#/junctions'],
    crossings: ['intersections/junctions.json#/crossings'],
    structures: ['roads/road-structures.json#/structures'],
    interchanges: ['intersections/interchanges.json#/interchangePlans'],
    movements: ['intersections/movements.json#/movements'],
    regions: [...allObjects.reduce((set, object) => set.add(object.at.slice(0, object.at.lastIndexOf('/'))), new Set<string>()), 'planning/delegated-regions.json#/explicitDelegatedRegions'],
    facilities: ['spatial/facilities.json#/facilities'],
    developmentAreas: ['spatial/development-areas.json#/developmentAreas'],
    blocks: ['spatial/blocks.json#/blocks'],
    routes: ['roads/highway-routes-and-tolls.json#/routes'],
    tollPlazas: ['roads/highway-routes-and-tolls.json#/tollPlazas'],
    roundabouts: ['intersections/roundabouts.json#/roundabouts'],
  };
  const categories = Object.fromEntries(Object.entries(categorySources).map(([kind, locations]) => {
    const available = locations.filter(at => files[at.split('#')[0]!] !== undefined);
    const count = available.reduce((sum, at) => {
      const [file, pointer] = at.split('#');
      const value = pointer!.split('/').slice(1).reduce((value: any, key) => value?.[key], read(file!));
      return sum + (Array.isArray(value) ? value.length : 0);
    }, 0);
    return [kind, { count, at: available, list: `node query-plan.mjs list ${kind}` }];
  }));
  const audit = read('planning/completeness-audit.json');
  const index = {
    schemaVersion: 2,
    queryReadingVersion: 2,
    city: { id: audit.projectId, name: audit.projectName, revision: audit.revision, coordinateSystem: net.coordinateSystem, units: net.units },
    readingOrder: ['CITY_OVERVIEW.md', 'PLAN_INDEX.json'],
    categories,
    collections,
    authority: {
      geometry: 'roads/road-network.json#/roads',
      topology: 'intersections/junctions.json',
      structures: 'roads/road-structures.json',
      rampReferences: 'planning/reference-lines.json',
      constraints: 'planning/constraints.json',
      issues: 'planning/completeness-audit.json',
      relationships: 'Objects join by stable ID; lookup locations are package-local JSON pointers. Corridors reference roads; movements reference interchange/road/port IDs; references use original edge IDs.',
    },
    commands: {
      discover: 'node query-plan.mjs list roads [--type expressway]',
      road: 'node query-plan.mjs road ID [--summary|--context|--geometry|--full]',
      interchange: 'node query-plan.mjs interchange ID [--summary|--movements|--references|--geometry|--full]',
      exactAt: 'node query-plan.mjs at "file.json#/pointer"',
      compatibility: '--exact --context remains an alias for full, exact local data. Old tuple PLAN_INDEX packages remain queryable with the new script.',
    },
    optionalVisualReference: 'preview/city-overview.svg',
    warning: 'Summaries do not replace precise data. Geometry/full and at return every original coordinate without truncation. SVG is optional, never a first-read dependency.',
  };
  write('PLAN_INDEX.json', index);
  delete files['planning/global-index.json'];
  delete files['planning/derived-cache-summary.json'];
  for (const name of Object.keys(files)) {
    if (name.startsWith('preview/layer-previews/')) delete files[name];
    else if (name.endsWith('.json') && (dirty.has(name) || /[\r\n]/.test(files[name]!))) files[name] = JSON.stringify(read(name));
  }

  const overview = (files['city-overview.md'] ?? files['CITY_OVERVIEW.md'] ?? '').split('\n## 约束优先级和读取')[0]!;
  const principles = files['design-principles.md'];
  delete files['city-overview.md'];
  delete files['design-principles.md'];
  files['CITY_OVERVIEW.md'] = `${overview}${principles ? `\n## 全局设计原则\n${principles}` : ''}\n## 约束优先级和读取\nfixed / locked / must-preserve / no-connect 为硬约束；reference 保留基本意图；agent_design 仅限明确授权。Builder 自动近似数据仅可在约束内精调；未决问题见 planning/completeness-audit.json。\n首读仅本概览与 PLAN_INDEX.json；后者提供模块计数、关系说明和查询入口，不重复列出全部对象。先 list roads / list interchanges 找到稳定 ID，再 summary / context 获取施工约束，需要坐标时使用 --geometry，完整局部使用 --full。preview/city-overview.svg 为可选视觉参考，不要随首读加载。\n`;
  const instructions = (files['agent-instructions.md'] ?? '').split('\n## 按需读取命令')[0]!
    .replace(/city-overview\.md/g, 'CITY_OVERVIEW.md')
    .replace(/planning\/global-index\.json/g, 'PLAN_INDEX.json')
    .replace(/2\. 阅读[^\n]+/, '2. 全局设计原则已纳入 CITY_OVERVIEW.md。')
    .replace(/3\. 阅读[^\n]+/, '3. 阅读 PLAN_INDEX.json 的模块和查询说明，用 list 命令发现对象；按需获取实体 planningIntent。');
  files['agent-instructions.md'] = instructions + '\n## 按需读取命令\nNode 20+，无需安装依赖：\n```sh\nnode query-plan.mjs list roads --type expressway\nnode query-plan.mjs road "Road ID"\nnode query-plan.mjs road "Road ID" --context\nnode query-plan.mjs road "Road ID" --geometry\nnode query-plan.mjs road "Road ID" --full\nnode query-plan.mjs list interchanges\nnode query-plan.mjs interchange "Interchange ID" --movements\nnode query-plan.mjs interchange "Interchange ID" --references\nnode query-plan.mjs interchange "Interchange ID" --geometry\nnode query-plan.mjs interchange "Interchange ID" --full\nnode query-plan.mjs at "roads/road-network.json#/roads/0"\n```\n默认 road / interchange 为 summary，--context 也不展开完整道路或密集曲线。--geometry 返回完整精确几何，不抽样；--full 返回完整对象与局部上下文。旧 --exact --context 保持完整读取语义；原来依赖默认 road 完整控制点的调用改用 --geometry 或 --full。所有既有 facility / area / block / roundabout / toll / route / region / spatial / neighbors / at 命令保留。queryReadingVersion=2 标识此次默认行为变化。\n权威数据仍完整保存在原模块，PLAN_INDEX 只提供定位入口；施工代码可直接加载 JSON，不能拿摘要代替精确规划。无归属且无法判断相关性的工程排除记录在 --full 中保留，并在轻量上下文中提供数量和精确位置。SVG 为可选参考，非权威几何、非首读必需文件。\n';
  files['query-plan.mjs'] = CITY_PACKAGE_QUERY_SOURCE;
  return files;
}
