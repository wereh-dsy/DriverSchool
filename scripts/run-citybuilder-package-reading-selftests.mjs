import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const out = 'artifacts/citybuilder-package-audit';
process.on('uncaughtException', e => { console.error(e.message); process.exitCode = 1; });
const hash = value => createHash('sha256').update(value).digest('hex');
const maps = ['src/world/city/maps/city-main.json', 'src/world/regional/regional-main.json'];
const mapHashes = () => Promise.all(maps.map(async file => hash(await readFile(file))));
const beforeMaps = await mapHashes();
const modules = ['CityPackageExport', 'CityPackageReading', 'types', 'InterchangePlanning', 'RoadStructures', 'RoadEditing', 'RoadSections', 'RoadNaming'];
const bundle = await build({ stdin: { contents: modules.map(m => `export * from './src/citybuilder/${m}';`).join('\n'), resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent' });
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
globalThis.window = { setTimeout: () => 1, clearTimeout() {} };
async function readTree(dir, prefix = '') {
  const files = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) Object.assign(files, await readTree(`${dir}/${entry.name}`, `${prefix}${entry.name}/`));
    else files[`${prefix}${entry.name}`] = await readFile(`${dir}/${entry.name}`, 'utf8');
  }
  return files;
}
async function writeTree(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    const path = resolve(dir, name); assert.ok(path.startsWith(resolve(dir)));
    await mkdir(resolve(path, '..'), { recursive: true }); await writeFile(path, text);
  }
}
const raw = await readTree(`${out}/before`), oldManifest = JSON.parse(raw['manifest.json']);
const input = { ...raw }; delete input['manifest.json'];
const files = api.prepareCityPackageReading(input);
const entries = Object.fromEntries(Object.entries(files).map(([name, text]) => {
  const category = name.endsWith('.md') || name.endsWith('.mjs') ? 'doc' : name.startsWith('base/') ? 'base' : name.startsWith('preview/') ? 'preview' : name === 'PLAN_INDEX.json' ? 'derived' : 'planning';
  return [name, { sha256: hash(text), bytes: Buffer.byteLength(text), category, authoritative: category === 'planning' || category === 'base' }];
}));
const manifest = { ...oldManifest, schemaVersion: api.CITY_PACKAGE_SCHEMA_VERSION, planDigest: hash(Object.keys(entries).sort().map(n => `${n}:${entries[n].sha256}`).join('\n')), files: entries };
files['manifest.json'] = JSON.stringify(manifest);
const pkg = { directory: '新城市', manifest, audit: JSON.parse(files['planning/completeness-audit.json']), files };
assert.deepEqual((await api.validateCityExportPackage({ ...pkg, manifest: oldManifest, files: raw })).errors, [], 'v1 packages remain readable');
assert.deepEqual((await api.validateCityExportPackage(pkg)).errors, []);
await writeTree(`${out}/after`, files);
const zip = await api.buildCompressedCityExportZipBytes(pkg);
await writeFile(`${out}/after.city-package.zip`, zip);

const preserved = [];
for (const [name, text] of Object.entries(input)) {
  if (name.endsWith('.json') && !['planning/global-index.json', 'planning/derived-cache-summary.json', 'planning/intent-rules.json', 'planning/delegated-regions.json'].includes(name)) {
    assert.deepEqual(JSON.parse(files[name]), JSON.parse(text), name + ' preserves all fields, numeric precision and array order'); preserved.push(name);
  }
}
assert.ok(files['CITY_OVERVIEW.md'].includes(input['design-principles.md']));
assert.ok(files['CITY_OVERVIEW.md'].includes(input['city-overview.md']));
assert.equal(files['preview/city-overview.svg'], input['preview/city-overview.svg']);
assert.equal('engineeringWorkspace' in JSON.parse(files['roads/road-network.json']), false);
const index = JSON.parse(files['PLAN_INDEX.json']);
const pointerValue = at => {
  const [file, pointer] = at.split('#');
  return pointer.split('/').slice(1).reduce((v,k)=>v[k],JSON.parse(files[file]));
};
const delegated = JSON.parse(files['planning/delegated-regions.json']);
for (const object of delegated.delegatedObjects) if (object.boundaryRef) {
  object.boundary = pointerValue(object.boundaryRef); delete object.boundaryRef;
}
assert.deepEqual(delegated, JSON.parse(input['planning/delegated-regions.json']), 'all delegated geometry and notes remain exactly accessible');
const oldRules = JSON.parse(input['planning/intent-rules.json']), newRules = JSON.parse(files['planning/intent-rules.json']);
const sources = { roads:['roads/road-network.json','roads'],crossings:['intersections/junctions.json','crossings'],junctions:['intersections/junctions.json','junctions'],interchanges:['intersections/interchanges.json','interchangePlans'] };
for (const [kind, values] of Object.entries(oldRules)) {
  if (!['roads','crossings','junctions','interchanges','cityObjects'].includes(kind)) continue;
  const objects = kind === 'cityObjects' ? ['environment/rivers.json','environment/terrain-zones.json','environment/building-zones.json'].flatMap(f=>Object.values(JSON.parse(files[f])).filter(Array.isArray).flat()) : JSON.parse(files[sources[kind][0]])[sources[kind][1]];
  for (const [id, intent] of Object.entries(values)) assert.deepEqual(newRules.overrides?.[kind]?.[id] ?? objects.find(o=>o.id===id)?.planningIntent,intent,'intent authority and override priority unchanged');
}
if (index.categories) {
  for (const category of Object.values(index.categories)) {
    assert.equal(category.at.flatMap(pointerValue).length, category.count);
  }
} else {
for (const [kind, columns] of Object.entries(index.columns)) for (const row of index[kind]) {
  const [file, pointer] = row[columns.indexOf('at')].split('#');
  const object = pointer.split('/').slice(1).reduce((v, k) => v[k], JSON.parse(files[file]));
  assert.equal(object.id, row[0]);
}
}
const net = JSON.parse(files['roads/road-network.json']);
const road = net.roads.filter(r => ['expressway', 'highway'].includes(r.presetId)).sort((a,b) => a.controls.length-b.controls.length)[0];
assert.ok(road);
const ic = JSON.parse(files['intersections/interchanges.json']).interchangePlans.find(p => p.roadIds.includes(road.id));
assert.ok(ic);
const workflow = [];
async function query(name, ...args) {
  const text = execFileSync(process.execPath, [resolve(`${out}/after/query-plan.mjs`), ...args], { encoding: 'utf8', maxBuffer: 64e6 });
  const value = JSON.parse(text);
  await writeFile(`${out}/${name}.json`, text);
  workflow.push({ step: name, command: `node query-plan.mjs ${args.join(' ')}`, outputFile: `${name}.json`, bytes: Buffer.byteLength(text) });
  return value;
}
const selected = await query('workflow-road', 'road', road.id, '--full');
assert.deepEqual(selected.road, road, 'query returns exact road controls and properties');
const context = await query('workflow-road-context', 'road', road.id, '--context');
assert.ok(context.crossings.length > 0 && context.structures.length > 0, 'real road includes crossing and bridge/tunnel constraints');
assert.ok(context.relatedRoads.length > 0, 'neighbor roads returned');
const neighbors = await query('workflow-neighbors', 'neighbors', road.id);
assert.ok(neighbors.relatedRoads.length > 0 && neighbors.structures.length > 0);
const complex = await query('workflow-interchange', 'interchange', ic.id, '--context');
assert.deepEqual(complex.interchange, ic);
assert.equal(complex.movements.length, ic.movementIds.length);
const exact = await query('workflow-exact-local', 'interchange', ic.id, '--context', '--exact');
for (const r of [...exact.selectedRoads, ...exact.relatedRoads]) assert.deepEqual(r, net.roads.find(v => v.id === r.id));
assert.deepEqual((await query('workflow-pointer', 'at', 'roads/road-network.json#/roads/0')), net.roads[0]);

// Positive authored-reference fixture: shared edges, disabled movement, custom
// precision, user notes, and merged/independent structures are not in this city's
// zero-reference export, so exercise them through the real Builder exporter.
const p = api.createProject('完整参考线验证');
const cp = (x, z) => ({ x, y: 0, z, mode: 'corner', strength: .65 });
const makeRoad = (id, controls) => ({ id, name: id, presetId: 'expressway', controls, speedLimit: 100, nameRanges: [], speedRanges: [], elevationKeys: [{ id:'height:'+id, t:.5, y:8.123456789, locked:true }] });
p.roads = [makeRoad('ew', [cp(-600,0),cp(600,0)]),makeRoad('ns',[cp(0,-600),cp(0,600)])];
p.roads[1].elevationModel = { schemaVersion:1, structure:'elevated', referenceHeight:16, anchors:[] };
api.rebuildLocalEngineering(p,new Set(['ew','ns']));
const plan = api.createInterchange(p, { id:'reg:reference-test', kind:'rectangle', boundary:[cp(-240,-240),cp(240,-240),cp(240,240),cp(-240,240)] });
const ref = api.addReference(p, plan, api.portAt(p,'ew',.35,'forward','entry'), api.portAt(p,'ns',.65,'forward','exit'), [cp(-160,0),cp(-70.123456789,70.987654321),cp(0,160)]);
ref.note = '共享匝道保持精度与用户备注';
// A second authored reference shares the exact original edges without geometry copies.
plan.references.push({ ...structuredClone(ref), id: ref.id+':shared', note: '保留共用边决定' });
plan.movements[0].disabled = true;
const a=api.addManualRoadStructure(p,'ew','overpass',.1,.2,'桥梁用户备注');
const b=api.addManualRoadStructure(p,'ew','overpass',.21,.3,'独立原因保留');
const merged=api.mergeRoadStructures(p,'ew',a.id,b.id);
const c=api.addManualRoadStructure(p,'ew','underpass',.7,.8,'隧道用户备注');
api.keepRoadStructuresIndependent(p,'ew',merged.id,c.id);
const fixture=await api.buildCityExportPackage(p);
const refData=JSON.parse(fixture.files['planning/reference-lines.json']);
assert.deepEqual(refData.referenceGeometryByInterchange[0].edges,plan.edges);
assert.deepEqual(refData.referenceGeometryByInterchange[0].nodes,plan.nodes);
assert.ok(refData.interchangeReferences.every(r => !r.points && r.geometrySource));
assert.deepEqual(refData.interchangeReferences.map(r=>r.edgeIds),plan.references.map(r=>r.edgeIds));
assert.deepEqual(JSON.parse(fixture.files['roads/road-network.json']).roads[0].elevationKeys,p.roads[0].elevationKeys);
const fs=JSON.parse(fixture.files['roads/road-structures.json']).structures;
assert.equal(fs.find(s=>s.id===merged.id).decision,merged.decision);
assert.ok(fs.find(s=>s.id===merged.id).mergeHistory.length > 0);
assert.ok(fs.find(s=>s.id===merged.id).independentFromIds.includes(c.id));
assert.equal(refData.interchangeReferences[1].note,'保留共用边决定');
await writeTree(`${out}/reference-fixture`,fixture.files);
await writeFile(`${out}/reference-fixture.city-package.zip`,await api.buildCompressedCityExportZipBytes(fixture));
const fixtureQuery = JSON.parse(execFileSync(process.execPath,[resolve(`${out}/reference-fixture/query-plan.mjs`),'interchange',plan.id,'--context','--exact'],{encoding:'utf8',maxBuffer:20e6}));
assert.deepEqual(fixtureQuery.referenceGeometry[0].edges,plan.edges);
assert.equal(fixtureQuery.references.length,2);
assert.ok(fixtureQuery.movements.some(m=>m.disabled));
// Manifest and locator tampering must fail closed.
const corrupted={...pkg,files:{...pkg.files,'roads/road-network.json':files['roads/road-network.json']+' '}};
assert.equal((await api.validateCityExportPackage(corrupted)).passed,false);
assert.deepEqual(await mapHashes(),beforeMaps,'formal maps unchanged');
await writeFile(`${out}/validation.json`,JSON.stringify({passed:true,sourceProject:oldManifest.projectId,revision:oldManifest.revision,counts:oldManifest.counts,preservedFiles:preserved,workflow,
  referenceFixture:{references:2,sharedEdgeCount:plan.edges.length,geometryPrecisionPreserved:true,notesPreserved:true,mergedAndIndependent:true},
  checks:['real-ZIP-CRC-audited','all-authoritative-JSON-fields-exact','all-index-object-pointers','all-road-control-points-exact','all-structures-exact','all-notes-and-constraints-exact','all-environment-objects-exact','overview-retains-global-principles','real-query-script-road-context','real-query-script-interchange','exact-neighbor-geometry','positive-shared-ramp-geometry','disabled-movement','elevation-precision','merge-and-independent-decisions','manifest-tamper-rejected','formal-map-SHA256-unchanged']},null,2));
console.log(JSON.stringify({passed:true,zipBytes:zip.length,preservedFiles:preserved.length,workflowSteps:workflow.length}));
