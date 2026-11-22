import { CITY_PACKAGE_QUERY_SOURCE } from './CityPackageQuerySource';

type JsonRecord = Record<string, any>;

/** Package-only projection; never edits a CityProject or its browser storage. */
export function prepareCityPackageReading(source: Record<string, string>): Record<string, string> {
  const files = { ...source };
  const read = (file: string): JsonRecord => JSON.parse(files[file]!);
  const write = (file: string, data: unknown) => { files[file] = JSON.stringify(data); };
  const net = read('roads/road-network.json'), junctions = read('intersections/junctions.json');
  const structures = read('roads/road-structures.json'), corridors = read('roads/corridors.json');
  const interchanges = read('intersections/interchanges.json'), movements = read('intersections/movements.json');
  const regions = read('planning/delegated-regions.json'), references = read('planning/reference-lines.json');
  const global = read('planning/global-index.json');
  const environment = ['environment/rivers.json', 'environment/terrain-zones.json', 'environment/building-zones.json'];
  const allObjects = environment.flatMap(file => Object.entries(read(file))
    .filter(([, values]) => Array.isArray(values)).flatMap(([key, values]) => (values as JsonRecord[]).flatMap((value, i) => value.geometry?.points && value.region ? [{ value, at: `${file}#/${key}/${i}` }] : [])));

  // Intent maps duplicate the authoritative objects exactly. Retain any legacy
  // override that differs, rather than assuming arbitrary imported maps agree.
  const rules = read('planning/intent-rules.json');
  const authoritative: Record<string, JsonRecord[]> = {
    roads: net.roads, crossings: junctions.crossings, junctions: junctions.junctions,
    interchanges: interchanges.interchangePlans, cityObjects: allObjects.map(o => o.value),
  };
  const entitySources = {
    roads: 'roads/road-network.json#/roads', crossings: 'intersections/junctions.json#/crossings',
    junctions: 'intersections/junctions.json#/junctions', interchanges: 'intersections/interchanges.json#/interchangePlans',
    cityObjects: environment,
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

  const index = {
    schemaVersion: 1,
    columns: {
      roads: ['id', 'name', 'type', 'corridorId', 'at', 'bounds', 'interchangeIds'],
      corridors: ['id', 'name', 'roadIds', 'at'], junctions: ['id', 'roadIds', 'at'],
      structures: ['id', 'roadId', 'kind', 'decision', 'at'],
      interchanges: ['id', 'name', 'roadIds', 'movementCount', 'referenceCount', 'at'],
      movements: ['id', 'interchangeId', 'fromRoadId', 'toRoadId', 'fromBearing', 'toBearing', 'status', 'disabled', 'at'],
      regions: ['id', 'name', 'kind', 'bounds', 'at'],
    },
    roads: net.roads.map((r: JsonRecord, i: number) => [r.id, r.displayName ?? r.name, r.presetId, r.corridorId ?? null, `roads/road-network.json#/roads/${i}`, global.roads[r.id].bounds, global.roads[r.id].interchangeIds]),
    corridors: corridors.corridors.map((c: JsonRecord, i: number) => [c.id, c.name, c.roadIds, `roads/corridors.json#/corridors/${i}`]),
    junctions: junctions.junctions.map((j: JsonRecord, i: number) => [j.id, j.roadIds, `intersections/junctions.json#/junctions/${i}`]),
    structures: structures.structures.map((s: JsonRecord, i: number) => [s.id, s.roadId, s.kind, s.decision, `roads/road-structures.json#/structures/${i}`]),
    interchanges: interchanges.interchangePlans.map((p: JsonRecord, i: number) => [p.id, p.name, p.roadIds, p.movementIds.length, p.referenceIds.length, `intersections/interchanges.json#/interchangePlans/${i}`]),
    movements: movements.movements.map((m: JsonRecord, i: number) => [m.id, m.interchangePlanId, m.fromRoadId, m.toRoadId, m.fromBearing, m.toBearing, m.status, !!m.disabled, `intersections/movements.json#/movements/${i}`]),
    regions: [...allObjects.map(o => [o.value.id, o.value.name, o.value.type, o.value.region, o.at]), ...regions.explicitDelegatedRegions.map((r: JsonRecord, i: number) => [r.id, r.name, r.category, global.regions[r.id].bounds, `planning/delegated-regions.json#/explicitDelegatedRegions/${i}`])],
    // Every remaining collection is addressable, including empty/unresolved data.
    collections: Object.fromEntries(Object.keys(files).filter(f => f.endsWith('.json') && !['manifest.json', 'planning/global-index.json', 'planning/derived-cache-summary.json'].includes(f)).sort().map(file => [file, Object.entries(read(file)).filter(([, v]) => Array.isArray(v)).map(([key, v]) => ({ at: `${file}#/${key}`, count: (v as unknown[]).length }))])),
  };
  write('PLAN_INDEX.json', index);
  delete files['planning/global-index.json'];
  delete files['planning/derived-cache-summary.json'];
  for (const name of Object.keys(files)) {
    if (name.startsWith('preview/layer-previews/')) delete files[name];
    else if (name.endsWith('.json')) write(name, read(name));
  }

  const oldOverview = files['city-overview.md']!;
  delete files['city-overview.md'];
  files['CITY_OVERVIEW.md'] = `${oldOverview}\n## 全局设计原则\n${files['design-principles.md']}\n## 约束优先级和读取\nfixed / locked / must-preserve / no-connect 为硬约束；reference 保留基本意图；agent_design 仅限明确授权。Builder 自动近似几何允许在约束内精调；未决问题见 planning/completeness-audit.json。\n先读取本概览和 PLAN_INDEX.json，再用 node query-plan.mjs road <ID> --context 或 interchange <ID> --context。无需预读所有精确坐标或 SVG。query 的 exactAt 指向全部精确原数据，使用 at <文件>#<JSON指针> 或 --exact --context 读取；任何概要都不得替代原始精度。\n`;
  delete files['design-principles.md'];
  files['agent-instructions.md'] = files['agent-instructions.md']!
    .replace(/city-overview\.md/g, 'CITY_OVERVIEW.md')
    .replace(/planning\/global-index\.json/g, 'PLAN_INDEX.json')
    .replace(/2\. 阅读[^\n]+/, '2. 全局设计原则已纳入 CITY_OVERVIEW.md；不要再次读取一份相同副本。')
    .replace(/3\. 阅读[^\n]+/, '3. 阅读 PLAN_INDEX.json；按需查询实体的 planningIntent，planning/intent-rules.json 仅集中保存定义、来源及兼容覆盖。')
    + '\n## 按需读取命令\nNode 20+，无需安装依赖，在解压目录执行：\n```sh\nnode query-plan.mjs index\nnode query-plan.mjs road "Road ID" --context\nnode query-plan.mjs interchange "Interchange ID" --context\nnode query-plan.mjs at "roads/road-network.json#/roads/0"\n```\nroad 返回所选道路的完整几何；邻路和手动路口密集曲线默认返回权威位置，--exact --context 可取得全部局部精确数据。所有环境、区域、参考线、约束、备注、未决问题及其他对象均可通过 PLAN_INDEX 的 collections / at 访问；施工代码可直接读取精确 JSON，无需把全部坐标放入模型上下文。\n';
  files['query-plan.mjs'] = CITY_PACKAGE_QUERY_SOURCE;
  return files;
}
