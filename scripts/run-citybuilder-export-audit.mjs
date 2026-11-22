import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

// Exercise the download entry point without starting a browser or writing maps.
const phase = process.argv.includes('--before') ? 'before' : 'after';
const out = 'artifacts/citybuilder-export-audit';
if (phase === 'before') {
  assert.match(await readFile('src/citybuilder/RoadStructures.ts', 'utf8'), /^\s*\.\.\.\(a\.mergeHistory \?\? \[\]\)/m,
    'The before baseline must be captured against the pre-fix implementation; do not overwrite it with fixed-code results.');
}
await mkdir(out, { recursive: true });
const protectedMaps = ['src/world/city/maps/city-main.json', 'src/world/regional/regional-main.json'];
const mapHashes = () => Promise.all(protectedMaps.map(async p => createHash('sha256').update(await readFile(p)).digest('hex')));
const originalHashes = await mapHashes();
const modules = ['CityBuilder', 'types', 'RoadEditing', 'RoadStructures', 'RoadGradeTransitions', 'ProjectStore', 'EngineeringProtocolAdapter', 'EngineeringTasks', 'geometry'];
const bundle = await build({ stdin: { contents: modules.map(m => `export * from './src/citybuilder/${m}';`).join('\n'), resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent', loader: { '.css': 'empty' } });
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const storage = new Map();
globalThis.localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) };
globalThis.window = { setTimeout: () => 1, clearTimeout() {} };
const nativeStringify = JSON.stringify;
let downloaded;
let stringifyMs = 0;
let stringifyCalls = 0;
globalThis.document = { createElement: () => ({ click() {} }) };
URL.createObjectURL = blob => { downloaded = blob; return 'blob:audit'; };
URL.revokeObjectURL = () => {};
const host = project => Object.assign(Object.create(api.CityBuilder.prototype), {
  project, history: [], future: [], changeVersion: 0, geometryPreviewRoadIds: new Set(),
  updateAll() {}, updateSaveState() {}, toast() {}, resetInteraction() {}, promptCrossingDecision() {},
});
async function download(builder) {
  downloaded = undefined; stringifyMs = 0; stringifyCalls = 0;
  const beforeHeap = process.memoryUsage().heapUsed, start = performance.now();
  JSON.stringify = (...args) => {
    const start = performance.now();
    try { return nativeStringify(...args); }
    finally { stringifyMs += performance.now() - start; stringifyCalls++; }
  };
  try { builder.exportProject(); } finally { JSON.stringify = nativeStringify; }
  const blobMs = performance.now() - start, afterHeap = process.memoryUsage().heapUsed;
  assert.ok(downloaded instanceof Blob);
  const blob = downloaded; downloaded = undefined;
  const text = await blob.text();
  return { text, metrics: { bytes: blob.size, lines: countLines(text), stringifyMs, blobMs, stringifyCalls, heapBefore: beforeHeap, heapAfter: afterHeap } };
}
function countLines(text) { let n = 1; for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++; return n; }
const bytes = text => Buffer.byteLength(text);
function counts(p) {
  const result = Object.fromEntries(Object.entries(p).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length]));
  result.controls = p.roads.reduce((n, r) => n + r.controls.length, 0);
  result.elevationKeys = p.roads.reduce((n, r) => n + r.elevationKeys.length, 0);
  result.elevationAnchors = p.roads.reduce((n, r) => n + (r.elevationModel?.anchors.length ?? 0), 0);
  result.planningObjects = Object.entries(p).filter(([k, v]) => Array.isArray(v) && !['dismissedIssues', 'intentMigrationNotes'].includes(k)).reduce((n, [, v]) => n + v.length, 0);
  return result;
}
function audit(p, text) {
  const collections = [], duplicateObjects = new Map(), geometry = new Map();
  let objects = 0, arrays = 0, maxDepth = 0, xyzPoints = 0;
  let controlEntries = 0, pointEntries = 0, elevationEntries = 0;
  // Postorder byte accounting avoids stringify of every ancestor/subtree.
  function visit(value, path, depth) {
    maxDepth = Math.max(maxDepth, depth);
    if (!value || typeof value !== 'object') return bytes(nativeStringify(value));
    const array = Array.isArray(value);
    if (array) arrays++; else objects++;
    if (!array && typeof value.x === 'number' && typeof value.z === 'number') xyzPoints++;
    let size = 2, entries = 0;
    for (const [key, v] of Object.entries(value)) {
      if (v === undefined) continue;
      if (entries++) size++;
      if (!array) size += bytes(nativeStringify(key)) + 1;
      size += visit(v, `${path}${array ? `[${key}]` : `.${key}`}`, depth + 1);
      if (Array.isArray(v)) {
        if (key === 'controls') controlEntries += v.length;
        if (key === 'points' || key === 'polygon') pointEntries += v.length;
        if (key === 'elevationKeys' || key === 'anchors' || key === 'elevation') elevationEntries += v.length;
        if (['controls', 'points', 'polygon'].includes(key)) {
          const signature = createHash('sha256').update(nativeStringify(v)).digest('hex');
          const group = geometry.get(signature) ?? { count: 0, entries: v.length, firstPath: `${path}.${key}` };
          group.count++; geometry.set(signature, group);
        }
      }
    }
    if (array) collections.push({ path, entries: value.length, compactBytes: size });
    if (!array && typeof value.id === 'string') {
      const hash = createHash('sha256').update(nativeStringify(value)).digest('hex');
      const group = duplicateObjects.get(hash) ?? { id: value.id, count: 0, compactBytes: size, firstPath: path };
      group.count++; duplicateObjects.set(hash, group);
    }
    return size;
  }
  const compactBytes = visit(p, '$', 0);
  const topLevel = Object.entries(p).map(([key, v]) => {
    const compactBytes = bytes(nativeStringify(v));
    const pretty = nativeStringify({ [key]: v }, null, 2);
    const prettyMemberBytes = bytes(pretty) - 4; // excludes outer {\n and \n}; commas counted separately below
    return { key, compactBytes, compactMemberBytes: compactBytes + bytes(nativeStringify(key)) + 1, prettyMemberBytes };
  }).sort((a, b) => b.prettyMemberBytes - a.prettyMemberBytes);
  const prettyBytes = 4 + topLevel.reduce((n, f) => n + f.prettyMemberBytes, 0) + 2 * (topLevel.length - 1);
  for (const f of topLevel) {
    f.prettyPercent = 100 * f.prettyMemberBytes / prettyBytes;
    f.compactPercent = 100 * f.compactMemberBytes / compactBytes;
  }
  const actualCompact = bytes(nativeStringify(p));
  assert.equal(compactBytes, actualCompact);
  return { bytes: bytes(text), lines: countLines(text), compactBytes, prettyBytes, formattingBytes: prettyBytes - compactBytes,
    objects, arrays, maxDepth, xyzPoints, controlEntriesIncludingSnapshots: controlEntries,
    sampledOrAuthoredPointEntries: pointEntries, elevationEntriesIncludingSnapshots: elevationEntries,
    counts: counts(p), topLevel, topTenCollections: collections.sort((a, b) => b.compactBytes - a.compactBytes).slice(0, 10),
    duplicateObjects: [...duplicateObjects.values()].filter(v => v.count > 1).sort((a, b) => (b.count - 1) * b.compactBytes - (a.count - 1) * a.compactBytes).slice(0, 10),
    duplicateGeometry: [...geometry.values()].filter(v => v.count > 1 && v.entries > 0).sort((a, b) => b.count * b.entries - a.count * a.entries).slice(0, 10) };
}
const point = (x, z) => ({ x, y: 0, z, mode: 'corner', strength: .65 });
const road = (id, z = 0) => ({ id, name: `规划道路 ${id}`, presetId: 'arterial', speedLimit: 60,
  controls: [point(-500, z), point(500, z)], nameRanges: [], speedRanges: [], elevationKeys: [] });
function baselineProject(name) {
  const h = host(api.createProject(name));
  h.project.id = 'city:export-audit';
  h.project.createdAt = h.project.updatedAt = '2026-11-22T00:00:00.000Z';
  h.normalizeProject(h.project); h.ensureInfrastructure(); return h;
}
const scenarios = [];
async function measure(name, h) {
  const d = await download(h);
  scenarios.push({ name, ...d.metrics, counts: counts(h.project) });
  return d.text;
}
const h = baselineProject('导出增长测试');
await measure('blank', h);
for (let i = 0; i < 10; i++) {
  const before = structuredClone(h.project);
  h.project.roads.push(road(`road:${i}`, i * 100));
  h.normalizeProject(h.project);
  h.refreshInfrastructure(new Set([`road:${i}`])); h.record(before);
  await measure(`add-road-${i + 1}`, h);
}
for (let i = 0; i < 10; i++) {
  const before = structuredClone(h.project);
  h.project.roads[0].controls[1].x = 510 + i;
  h.refreshRoadGeometry(new Set(['road:0'])); h.record(before);
  await measure(`edit-road-${i + 1}`, h);
}
const structure = api.addManualRoadStructure(h.project, 'road:0', 'overpass', .2, .4, '保留桥梁备注');
await measure('create-bridge', h);
for (let i = 0; i < 10; i++) {
  api.resizeRoadStructure(h.project, 'road:0', structure.id, .2, .4 + i * .001);
  await measure(`resize-bridge-${i + 1}`, h);
}
const tunnel = api.addManualRoadStructure(h.project, 'road:0', 'underpass', .65, .8, '保留隧道备注');
await measure('create-tunnel', h);
for (let i = 0; i < 10; i++) api.resizeRoadStructure(h.project, 'road:0', tunnel.id, .65, .8 + i * .001);
await measure('resize-tunnel-10', h);
const preUndo = structuredClone(h.project);
h.project.roads[1].speedLimit = 70; h.record(preUndo);
h.undo(); await measure('undo', h);
assert.deepEqual(h.project.roads, preUndo.roads);
h.redo(); await measure('redo', h);
// Undo/redo changes revision/timestamp by design, but never exports instance history.
assert.equal('history' in JSON.parse(await measure('history-exclusion', h)), false);
assert.equal(h.project.roads[1].speedLimit, 70);
api.deleteRoadPaths(h.project, new Set(['road:0']));
await measure('delete-road', h);
assert.equal(h.project.roadStructures.some(s => s.roadId === 'road:0'), false);
assert.equal(h.project.roadSections.some(s => s.roadId === 'road:0'), false);
const stable = await measure('stable-export-1', h);
assert.equal(await measure('stable-export-2', h), stable);
assert.equal(await measure('stable-export-3', h), stable);
const additions = scenarios.filter(s => s.name.startsWith('add-road-'));
const deltas = additions.map((s, i) => s.bytes - (i ? additions[i - 1].bytes : scenarios[0].bytes));
assert.ok(Math.max(...deltas) - Math.min(...deltas) < 100, 'road additions grow approximately linearly');
const edits = scenarios.filter(s => s.name.startsWith('edit-road-'));
assert.ok(Math.max(...edits.map(s => s.bytes)) - Math.min(...edits.map(s => s.bytes)) < 100, 'control drags do not accumulate geometry');
assert.ok(scenarios.find(s => s.name === 'delete-road').bytes < scenarios.find(s => s.name === 'resize-tunnel-10').bytes, 'deletion reduces actual export size');
await h.importProject(new File([stable], 'audit.citybuilder.json'));
const imported = JSON.parse(await measure('import-export', h));
const expected = JSON.parse(stable);
for (const k of ['id', 'updatedAt']) { delete imported[k]; delete expected[k]; }
assert.deepEqual(imported, expected);
const store = new api.CityProjectStore();
await store.save(h.project);
const reopened = await store.get(h.project.id);
assert.ok(reopened);
h.project = h.normalizeProject(reopened); h.ensureInfrastructure();
await measure('save-reopen-export', h);

// Moderate but non-trivial existing plans: never rewrite the input fixtures.
const existing = [];
for (const path of ['artifacts/citybuilder-expressway/project.json', 'artifacts/citybuilder-interchange/project.json']) {
  const text = await readFile(path, 'utf8'), p = JSON.parse(text), builder = host(p);
  const exported = await download(builder);
  assert.deepEqual(JSON.parse(exported.text), p);
  existing.push({ path, original: audit(p, text), exported: { ...exported.metrics, compactBytes: bytes(nativeStringify(p)) } });
}

// Reproducer: one road, 16 explicitly authored bridge/tunnel units, 15 merges.
// The pre-fix implementation copies prior snapshots twice at each merge.
const merged = baselineProject('桥隧连续合并复现');
merged.project.roads = [road('road:merge')]; merged.refreshInfrastructure(new Set(['road:merge']));
const units = Array.from({ length: 16 }, (_, i) => api.addManualRoadStructure(merged.project, 'road:merge', 'overpass', .02 + i * .055, .05 + i * .055, `结构 ${i + 1}`));
const mergeGrowth = [];
let current = units[0];
for (let i = 1; i < units.length; i++) {
  current = api.mergeRoadStructures(merged.project, 'road:merge', current.id, units[i].id);
  const d = await download(merged);
  mergeGrowth.push({ merges: i, ...d.metrics });
  console.log(`merge ${i}: ${d.metrics.bytes} bytes / ${d.metrics.lines} lines`);
}
const mergeExport = await download(merged);
await writeFile(`${out}/${phase}-merge.citybuilder.json`, mergeExport.text);
const mergeAudit = audit(merged.project, mergeExport.text);
const mergeCounts = counts(merged.project);
if (phase === 'after') {
  assert.throws(() => api.mergeRoadStructures(merged.project, 'road:merge', current.id, current.id), /不同/, 'self-merge is invalid');
  assert.ok(mergeAudit.compactBytes < 100_000, '16 units must not produce megabytes of duplicated snapshots');
  assert.ok(mergeGrowth.at(-1).bytes < 2 * mergeGrowth.at(-2).bytes, 'merge growth is not exponential');
  assert.equal((await download(merged)).text, mergeExport.text);
  assert.equal((await download(merged)).text, mergeExport.text);
  const importedMerge = host(api.createProject());
  importedMerge.save = async () => true;
  await importedMerge.importProject(new File([mergeExport.text], 'merged.citybuilder.json'));
  assert.deepEqual(importedMerge.project.roadStructures, merged.project.roadStructures, 'import preserves merge snapshots and IDs');
  assert.deepEqual(importedMerge.project.roads[0].controls, merged.project.roads[0].controls);
  assert.equal(importedMerge.project.roads[0].id, merged.project.roads[0].id);
}
// Each last snapshot must still restore the previous merged structure, all the way down.
for (let i = 15; i > 0; i--) {
  const restored = api.restoreMergedRoadStructure(merged.project, 'road:merge', current.id);
  assert.equal(restored.length, 2); current = restored[0];
}
assert.equal(merged.project.roadStructures.length, 16);
assert.deepEqual(merged.project.roadStructures.map(s => s.id).sort(), units.map(s => s.id).sort());
for (const original of units) {
  const restored = merged.project.roadStructures.find(s => s.id === original.id);
  for (const key of ['roadId', 'kind', 'startT', 'endT', 'causes', 'decision', 'requiredClearance', 'agentNote']) {
    assert.deepEqual(restored[key], original[key], `restore preserves authored ${key}`);
  }
}

// Recent grade-transition edits replace section specs; they must not append samples.
const grades = baselineProject('道路分段复现'); grades.project.roads = [road('road:grade')];
grades.refreshInfrastructure(new Set(['road:grade']));
const { transition } = api.placeGradeTransition(grades.project, { roadId: 'road:grade', t: .5, upgradedSide: 'after', targetPresetId: 'expressway' });
await measure('grade-transition-create', grades);
for (let i = 0; i < 10; i++) api.moveGradeTransition(grades.project, 'road:grade', transition.id, .5 + i * .001);
await measure('grade-transition-move-10', grades);
assert.equal(grades.project.roads[0].gradeTransitions.length, 1);

// Re-export the same large legacy project without cleaning any old snapshots.
// This separates whitespace savings from the prevention of future duplication.
let legacy;
const legacyPath = `${out}/before-merge.citybuilder.json`;
const hasLegacy = await access(legacyPath).then(() => true, error => { if (error.code !== 'ENOENT') throw error; return false; });
if (phase === 'after' && hasLegacy) {
  const path = legacyPath;
  const text = await readFile(path, 'utf8'), p = JSON.parse(text), builder = host(p);
  const originalDigest = createHash('sha256').update(nativeStringify(p)).digest('hex');
  const d = await download(builder);
  assert.equal(createHash('sha256').update(d.text).digest('hex'), originalDigest);
  builder.normalizeProject(p); builder.ensureInfrastructure();
  let unit = p.roadStructures[0];
  for (let i = 15; i > 0; i--) unit = api.restoreMergedRoadStructure(p, 'road:merge', unit.id)[0];
  assert.equal(p.roadStructures.length, 16, 'legacy nested restore snapshots remain readable');
  legacy = { path, originalBytes: bytes(text), ...d.metrics, semanticDigestUnchanged: true, restoredUnits: p.roadStructures.length };
}

assert.deepEqual(await mapHashes(), originalHashes, 'formal maps unchanged');
const result = { phase, environment: { node: process.version, timings: 'Node synchronous stringify and Blob creation; not browser main-thread measurements', memory: 'heap before/after only, not peak; includes GC variation' }, scenarios, existing, mergeGrowth, mergeAudit, mergeCounts, legacy,
  checks: ['download-entry-point', 'ten-adds', 'ten-control-edits', 'bridge-and-tunnel-resizes', 'undo-redo-history-exclusion', 'delete-derived-records', 'three-identical-exports', 'actual-importProject-roundtrip', 'fallback-store-save-reopen', 'recursive-merge-restore-16-ids', 'grade-transition-moves', 'formal-map-sha256-unchanged'] };
await writeFile(`${out}/${phase}.json`, nativeStringify(result, null, 2));
console.log(nativeStringify({ phase, scenarios: scenarios.length, mergeBytes: mergeAudit.bytes, mergeLines: mergeAudit.lines, mergeObjects: mergeAudit.objects, checks: result.checks.length }));
