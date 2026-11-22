import assert from 'node:assert/strict';
import { build } from 'esbuild';
process.on('uncaughtException', error => { console.error(`${error.name}: ${error.message}`); process.exitCode = 1; });

const bundled = await build({
  stdin: { contents: `export * from './src/citybuilder/SignalDefaults';export * from './src/citybuilder/types'; export * from './src/citybuilder/geometry'; export * from './src/citybuilder/JunctionBuilder'; export * from './src/citybuilder/CityObjects'; export * from './src/citybuilder/CityBuilder'; export * from './src/citybuilder/SignalTiming'; export * from './src/citybuilder/JunctionPresets'; export * from './src/citybuilder/ProjectStore'; export * from './src/citybuilder/RoadDrawingSnap'; export * from './src/citybuilder/RoadEditing'; export * from './src/citybuilder/BuilderMapDraft';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', write: false, loader: { '.css': 'empty' }, logLevel: 'silent',
});
const { createProject, detectCrossings, rebuildJunctions, applyJunctionLanePlans, resizeJunction, refreshJunctionFacilities,
  syncJunctionSignals, resetJunctionLanePlans, junctionLaneIssues, createCityObject, CityBuilder,
  constrainJunctionMarkings, buildJunctionSignalPlan, signalHeadStateAt, signalConfigOf, CityProjectStore, resolveRoadDrawingSnap,
  widthProfileAdd, migrateSignalDefaults, planarRoadSample, nearestSnap, deleteRoadPaths, builderMapDraft } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));

const timers = new Map();
let timerId = 0;
globalThis.window = { setTimeout: callback => { timers.set(++timerId, callback); return timerId; }, clearTimeout: id => timers.delete(id) };
const checks = [];
async function check(name, test) {
  if (process.argv.includes('--signals-only') && !name.startsWith('signal timing:')) return;
  if (process.argv.includes('--startup-only') && !name.startsWith('startup:')) return;
  if (process.argv.includes('--drawing-only') && !name.startsWith('drawing:')) return;
  await test(); checks.push(name);
}
const point = (x, z, y = 0) => ({ x, y, z });
const road = (id, points, extra = {}) => ({ id, name: id, presetId: 'arterial', speedLimit: 60, controls: points.map(p => ({ ...p, mode: 'corner', strength: 0.65 })), nameRanges: [], speedRanges: [], elevationKeys: [], ...extra });
function crossings(project) {
  project.crossings = [];
  project.roads.forEach((item, index) => project.crossings.push(...detectCrossings(project, item, project.roads.slice(index + 1))));
  rebuildJunctions(project);
  return project;
}
function cross(extra = {}) {
  const project = createProject();
  project.roads = [road('north', [point(0, 150), point(0, -150)], extra), road('east', [point(-150, 0), point(150, 0)])];
  return crossings(project);
}
function harness(project = createProject()) {
  const element = { classList: { remove() {}, toggle() {} }, hidden: true };
  return Object.assign(Object.create(CityBuilder.prototype), {
    project, changeVersion: 0, dirty: false, history: [], future: [], tool: 'select', drawMode: 'corner',
    selectedRoadIds: new Set(), selectedObjectIds: new Set(), selectedNodeKeys: [], draft: { controls: [], snaps: [], cursorMode: 'corner' },
    renderer: { scale: 1, screenToWorld: (x, z) => point(x, z), worldToScreen: (x, z) => ({ x, y: z }), render() {}, fit(bounds) { this.fitted = bounds; } },
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture() {} }, viewport: element,
    q: () => element, updateAll() {}, updateRender() {}, renderInspector() {}, updateSaveState() {}, toast() {},
    store: { async save() {} },
  });
}
const northbound = connection => connection.fromRoadId === 'north' && connection.points[0].z > 0;
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

await check('crossroads: left/right geometry and straight lane correspondence', () => {
  const project = cross({ lanes: 6 }), junction = project.junctions[0];
  assert.equal(junction.type, 'cross'); assert.equal(junction.approaches.length, 4);
  const outgoing = junction.laneConnections.filter(northbound);
  for (const approach of junction.approaches) {
    const marks = project.markings.filter(m => m.roadId === approach.roadId);
    const stop = marks.find(m => m.kind === 'stop-line' && Math.hypot(m.position.x - approach.point.x, m.position.z - approach.point.z) > 0
      && (m.position.x - approach.point.x) * Math.sin(approach.heading) - (m.position.z - approach.point.z) * Math.cos(approach.heading) < 0);
    const zebra = marks.find(m => m.kind === 'crosswalk' && (m.position.x - approach.point.x) * Math.sin(approach.heading) - (m.position.z - approach.point.z) * Math.cos(approach.heading) < 0);
    const separation = (zebra.position.x - stop.position.x) * Math.sin(approach.heading) - (zebra.position.z - stop.position.z) * Math.cos(approach.heading);
    assert.ok(separation > zebra.width / 2 + stop.width / 2, 'Drivers reach the stop line before the crosswalk, with a clear gap');
  }
  assert.ok(outgoing.some(c => c.movement === 'left' && c.points.at(-1).x < 0));
  assert.ok(outgoing.some(c => c.movement === 'right' && c.points.at(-1).x > 0));
  const straight = outgoing.find(c => c.movement === 'straight');
  assert.equal(straight.toLane, straight.fromLane); close(straight.points[0].x, straight.points.at(-1).x);
});

await check('lane permissions update paths and arrows immediately', () => {
  const project = cross(), junction = project.junctions[0];
  const plans = junction.approaches.map(a => a.laneMovements.slice());
  plans[0] = Array(junction.approaches[0].laneCount).fill('left');
  applyJunctionLanePlans(project, junction, plans);
  assert.ok(junction.laneConnections.filter(northbound).length > 0);
  assert.ok(junction.laneConnections.filter(northbound).every(c => c.movement === 'left'));
  assert.ok(project.markings.filter(m => m.autoKey?.startsWith('north:forward:arrow')).every(m => m.laneMovement === 'left' && Math.abs(m.heading) < 1e-6));
  const radius = junction.radius + 7;
  resizeJunction(project, junction, radius); refreshJunctionFacilities(project, junction);
  assert.deepEqual(junction.approaches.map(a => a.laneMovements), plans); close(junction.radius, radius);
  assert.ok(junction.laneConnections.filter(northbound).every(c => c.movement === 'left'));
});

for (const reverse of [false, true]) await check(`T junction survives endpoint detection (${reverse ? 'start' : 'end'})`, () => {
  const project = createProject();
  project.roads = [road('main', [point(-150, 0), point(150, 0)]), road('stem', reverse ? [point(0, 0), point(0, 150)] : [point(0, 150), point(0, 0)], { lanes: 2 })];
  crossings(project);
  assert.equal(project.crossings.length, 1);
  const junction = project.junctions[0];
  assert.equal(junction.type, 't-junction'); assert.equal(junction.approaches.length, 3);
  const stem = junction.approaches.find(a => a.roadId === 'stem');
  close(stem.heading, 0); assert.deepEqual(stem.laneMovements, ['left-right']);
  const paths = junction.laneConnections.filter(c => c.fromRoadId === 'stem');
  assert.deepEqual(paths.map(c => c.movement).sort(), ['left', 'right']);
  assert.ok(paths.every(c => c.points[0].z > 0));
  assert.equal(junctionLaneIssues(project, junction).length, 0);
  resetJunctionLanePlans(project, junction);
  assert.deepEqual(stem.laneMovements, ['left-right']);
});

await check('one-way exits obey traffic direction and use all lanes inside the carriageway', () => {
  const project = cross({ travelDirection: 'forward', lanes: 3 }), junction = project.junctions[0];
  assert.equal(junction.approaches.filter(a => a.roadId === 'north').length, 1);
  assert.ok(junction.laneConnections.filter(c => c.toRoadId === 'north').every(c => c.points.at(-1).z < 0));
  const arrows = project.markings.filter(m => m.autoKey?.startsWith('north:forward:arrow'));
  assert.equal(arrows.length, 3);
  assert.ok(arrows.every(m => Math.abs(m.position.x) < 5));
  close(arrows[1].position.x, 0);
});

await check('one-way endpoint distinguishes entry from exit', () => {
  for (const direction of ['forward', 'reverse']) {
    const project = createProject();
    project.roads = [road('main', [point(-150, 0), point(150, 0)]), road('stem', [point(0, 150), point(0, 0)], { travelDirection: direction, lanes: 2 })];
    crossings(project);
    const junction = project.junctions[0];
    assert.equal(junction.approaches.filter(a => a.roadId === 'stem').length, direction === 'forward' ? 1 : 0);
    assert.equal(junction.laneConnections.some(c => c.toRoadId === 'stem'), direction === 'reverse');
    assert.equal(junction.laneConnections.some(c => c.fromRoadId === 'stem'), direction === 'forward');
  }
});

await check('unavailable configured turns produce actionable lane warnings', () => {
  const project = createProject();
  project.roads = [road('main', [point(-150, 0), point(150, 0)]), road('stem', [point(0, 150), point(0, 0)], { lanes: 2 })];
  crossings(project);
  const junction = project.junctions[0], index = junction.approaches.findIndex(a => a.roadId === 'stem');
  const plans = junction.approaches.map(a => a.laneMovements.slice()); plans[index] = ['straight'];
  applyJunctionLanePlans(project, junction, plans);
  assert.deepEqual(junctionLaneIssues(project, junction), [{ approachIndex: index, laneIndex: 0, movements: ['straight'] }]);
  assert.ok(!junction.laneConnections.some(c => c.fromRoadId === 'stem'));
});

await check('opposing signals share a group; crossing directions use different groups', () => {
  const project = cross();
  const north = project.signals.filter(s => s.roadId === 'north'), east = project.signals.filter(s => s.roadId === 'east');
  assert.equal(north.length, 2); assert.equal(east.length, 2);
  assert.equal(north[0].group, north[1].group); assert.equal(east[0].group, east[1].group);
  assert.notEqual(north[0].group, east[0].group);
});

await check('regeneration preserves manual facility overrides without duplicates', () => {
  const project = cross(), junction = project.junctions[0];
  project.streetlights.push({id:'manual-lamp-override',roadId:project.roads[0].id,junctionId:junction.id,position:{...junction.point},heading:0,side:'right',source:'manual',locked:false});
  const mark = project.markings.find(m => m.kind === 'arrow'), signal = project.signals[0], light = project.streetlights[0];
  const counts = [project.markings.length, project.signals.length, project.streetlights.length];
  mark.source = signal.source = light.source = 'manual';
  mark.position.x += 8; mark.heading += 0.4; light.position.z += 11;
  const saved = structuredClone([mark, signal, light]);
  for (let i = 0; i < 3; i++) {
    rebuildJunctions(project); refreshJunctionFacilities(project, project.junctions[0]);
    assert.deepEqual([project.markings.length, project.signals.length, project.streetlights.length], counts);
  }
  assert.deepEqual([project.markings.find(m => m.id === mark.id), project.signals.find(s => s.id === signal.id), project.streetlights.find(l => l.id === light.id)], saved);
  const plans = junction.approaches.map(a => a.laneMovements.map(() => 'left'));
  applyJunctionLanePlans(project, project.junctions[0], plans);
  assert.equal(project.markings.find(m => m.id === mark.id).laneMovement, 'left');
  close(project.markings.find(m => m.id === mark.id).heading, saved[0].heading);
});

await check('legacy manual facilities without autoKey do not duplicate', () => {
  const project = cross(), mark = project.markings.find(m => m.kind === 'stop-line');
  mark.source = 'manual'; delete mark.autoKey;
  const count = project.markings.length;
  refreshJunctionFacilities(project, project.junctions[0]);
  assert.equal(project.markings.length, count); assert.ok(project.markings.includes(mark));
});

await check('signal switch survives geometry regeneration and removes manual signals when disabled', () => {
  const project = cross(), junction = project.junctions[0];
  project.signals[0].source = 'manual'; junction.signalized = false;
  syncJunctionSignals(project, junction); assert.equal(project.signals.length, 0);
  rebuildJunctions(project); assert.equal(project.junctions[0].signalized, false); assert.equal(project.signals.length, 0);
  project.junctions[0].signalized = true; syncJunctionSignals(project, project.junctions[0]); assert.equal(project.signals.length, 4);
});

await check('restore auto resets radius, signal choice and lane permissions', () => {
  const project = cross(), junction = project.junctions[0], radius = junction.radius;
  junction.radius = 42; junction.signalized = false;
  applyJunctionLanePlans(project, junction, junction.approaches.map(a => a.laneMovements.map(() => 'uturn')));
  rebuildJunctions(project, undefined, true);
  close(project.junctions[0].radius, radius); assert.equal(project.junctions[0].signalized, true);
  assert.ok(project.junctions[0].approaches.every(a => !a.laneMovements.includes('uturn')));
});

await check('near-end interior crossing stays a crossroad', () => {
  const project = createProject();
  project.roads = [road('long', [point(0, 0), point(0, 1000)]), road('near', [point(-150, 5), point(150, 5)])];
  crossings(project); assert.equal(project.junctions[0].type, 'cross'); assert.equal(project.junctions[0].approaches.length, 4);
});

await check('explicit endpoint links generate a T from three road segments', () => {
  const project = createProject();
  project.roads = [road('west', [point(-150, 0), point(0, 0)]), road('east', [point(0, 0), point(150, 0)]), road('south', [point(0, 150), point(0, 0)])];
  project.connections = [
    { id: 'we', fromRoadId: 'west', fromEnd: 'end', toRoadId: 'east', toEnd: 'start', explicit: true },
    { id: 'sw', fromRoadId: 'south', fromEnd: 'end', toRoadId: 'west', toEnd: 'end', explicit: true },
  ];
  crossings(project);
  assert.equal(project.junctions.length, 1); assert.equal(project.junctions[0].type, 't-junction');
  assert.equal(project.junctions[0].approaches.length, 3); assert.equal(project.junctions[0].roadIds.length, 3);
});

await check('roads with separated base elevations do not create a ground junction', () => {
  const project = cross(); project.roads[1].controls.forEach(p => { p.y = 8; });
  crossings(project); assert.equal(project.junctions.length, 0); assert.equal(project.markings.length, 0);
});

await check('editing road B preserves crossing identity and A/B vertical meaning', () => {
  const project = cross(), builder = harness(project), crossing = project.crossings[0];
  crossing.relation = 'a-over'; crossing.kind = 'bridge';
  builder.refreshCrossings('east');
  assert.equal(project.crossings[0].id, crossing.id); assert.equal(project.crossings[0].roadA, 'north');
  assert.equal(project.crossings[0].relation, 'a-over');
});

await check('multiple crossings retain distinct IDs and per-crossing settings', () => {
  const project = createProject();
  project.roads = [road('zig', [point(-120, -60), point(-40, 60), point(40, -60), point(120, 60)]), road('axis', [point(-180, 0), point(180, 0)])];
  crossings(project); assert.equal(project.crossings.length, 3);
  project.crossings.forEach((c, i) => { c.clearance = 6 + i; });
  const before = project.crossings.map(c => ({ id: c.id, clearance: c.clearance, x: c.point.x }));
  harness(project).refreshCrossings('axis');
  assert.equal(new Set(project.crossings.map(c => c.id)).size, 3);
  for (const c of project.crossings) assert.deepEqual({ id: c.id, clearance: c.clearance, x: c.point.x }, before.find(item => item.id === c.id));
});

await check('batch node deletion removes obsolete junctions and their facilities', () => {
  const project = createProject();
  project.roads = [road('bent', [point(-100, 0), point(0, 100), point(100, 0)]), road('axis', [point(-180, 50), point(180, 50)])];
  crossings(project); assert.ok(project.junctions.length > 0);
  const builder = harness(project); builder.selectedRoadId = 'bent'; builder.selectedNodeKeys = [{ roadId: 'bent', index: 1 }];
  builder.deleteSelectedNodes();
  assert.equal(project.crossings.length, 0); assert.equal(project.junctions.length, 0);
  assert.equal(project.markings.length, 0); assert.equal(project.signals.length, 0);
  assert.ok(project.streetlights.every(l => !l.junctionId));
});

await check('node dragging excludes its own road; pointer cancellation restores geometry', () => {
  const project = createProject(); project.roads = [road('road', [point(0, 0), point(100, 0)])];
  const builder = harness(project), before = structuredClone(project);
  builder.pointer = { mode: 'node', roadId: 'road', nodeIndex: 1, startControls: project.roads[0].controls.slice(), startX: 100, startY: 0, lastX: 100, lastY: 0, world: point(100, 0), before };
  builder.onPointerMove({ clientX: 100, clientY: 10 });
  close(builder.project.roads[0].controls[1].z, 10);
  builder.cancelPointer(); assert.deepEqual(builder.project, before); assert.equal(builder.history.length, 0);
});

await check('polygon vertex dragging preserves the repeated closing vertex', () => {
  const project = createProject(), object = createCityObject('public', [point(0, 0), point(50, 0), point(0, 50), point(0, 0)]);
  object.geometry.kind = 'polygon'; project.cityObjects = [object];
  const builder = harness(project);
  builder.pointer = { mode: 'object-node', objectId: object.id, objectNodeIndex: 3, startX: 0, startY: 0, lastX: 0, lastY: 0, world: point(0, 0) };
  builder.onPointerMove({ clientX: 10, clientY: 10 });
  assert.deepEqual(object.geometry.points[0], object.geometry.points.at(-1)); close(object.geometry.points[0].x, 10);
});

await check('insert control uses geometric distance on uneven road segments', () => {
  const project = createProject(), item = road('road', [point(0, 0), point(900, 0), point(1000, 0)]), builder = harness(project);
  assert.equal(builder.insertControlIndex(item, 0.8), 1); assert.equal(builder.insertControlIndex(item, 0.95), 2);
});

await check('undo/redo after save remain dirty and advance the plan revision', async () => {
  const builder = harness(), before = structuredClone(builder.project);
  builder.project.roads.push(road('new', [point(0, 0), point(100, 0)])); builder.record(before);
  await builder.save(true); assert.equal(builder.dirty, false);
  const revision = builder.project.revision; builder.undo();
  assert.equal(builder.dirty, true); assert.equal(builder.project.roads.length, 0); assert.ok(builder.project.revision > revision);
  const undoRevision = builder.project.revision; builder.redo();
  assert.equal(builder.dirty, true); assert.equal(builder.project.roads.length, 1); assert.ok(builder.project.revision > undoRevision);
});

await check('concurrent save captures snapshots and flushes edits made while saving', async () => {
  const builder = harness(), snapshots = [];
  let release;
  builder.dirty = true;
  builder.store.save = async project => { snapshots.push(project); if (snapshots.length === 1) await new Promise(resolve => { release = resolve; }); };
  const pending = builder.save(true), concurrent = builder.save(true);
  builder.project.name = 'edited during save'; builder.markDirty();
  assert.notEqual(snapshots[0].name, builder.project.name); assert.equal(builder.dirty, true);
  release(); await Promise.all([pending, concurrent]);
  assert.equal(snapshots.length, 2); assert.equal(snapshots[1].name, 'edited during save'); assert.equal(builder.dirty, false);
});

await check('failed persistence keeps the current project when creating a new project', async () => {
  const builder = harness(), current = builder.project;
  builder.store.save = async () => { throw new Error('storage unavailable'); };
  await builder.newProject(); assert.equal(builder.project, current); assert.equal(builder.dirty, true);
});

await check('project replacement clears pending connections, object tools and selections', () => {
  const builder = harness();
  builder.pendingConnection = {}; builder.objectMode = 'river'; builder.objectDraft = {}; builder.selectedJunctionId = 'old'; builder.selectedNodeKeys = [{ roadId: 'old', index: 2 }];
  builder.applyProject(createProject(), false);
  assert.equal(builder.pendingConnection, undefined); assert.equal(builder.objectMode, undefined); assert.equal(builder.objectDraft, undefined);
  assert.equal(builder.selectedJunctionId, undefined); assert.equal(builder.selectedNodeKeys.length, 0);
});

await check('invalid primary project geometry is rejected before replacing the current project', () => {
  const builder = harness(), current = builder.project;
  const invalid = createProject(); invalid.roads = [road('bad', [point(0, 0), point(NaN, 30)])];
  assert.throws(() => builder.applyProject(invalid, false)); assert.equal(builder.project, current);
  assert.throws(() => builder.applyProject({ schemaVersion: 1, roads: [] }, false)); assert.equal(builder.project, current);
});

await check('fit includes an object-only plan', () => {
  const project = createProject(); project.cityObjects = [createCityObject('landmark', [point(3000, 4000)])];
  const builder = harness(project); builder.fitProject(false);
  assert.equal(builder.renderer.fitted.minX, 3000); assert.equal(builder.renderer.fitted.maxZ, 4000);
});

await check('lake and railway use area and centerline geometry; river width reaches 2000 m', () => {
  const lake = createCityObject('lake', [point(0, 0), point(100, 0), point(100, 60)]);
  assert.equal(lake.type, 'lake'); assert.equal(lake.geometry.kind, 'polygon'); assert.equal(lake.name, '新湖泊');
  const railway = createCityObject('railway', [point(0, 0), point(0, 300)]);
  assert.equal(railway.type, 'railway'); assert.equal(railway.geometry.kind, 'polyline');
  assert.equal(railway.width, 10.5); assert.equal(railway.trackCount, 2); assert.equal(railway.trackSpacing, 4.5); assert.equal(railway.smooth, true); assert.equal(railway.name, '新铁路');
  assert.equal(railway.region.minX, -5.25); assert.equal(railway.region.maxX, 5.25);
  const river = createCityObject('river', [point(0, 0), point(100, 0)]);
  widthProfileAdd(river, 0.5, 2000);
  assert.equal(river.widthProfile[0].width, 2000);
});

await check('railway and lake drafts complete through the object tool', () => {
  const builder = harness();
  builder.objectMode = 'railway';
  builder.objectDraft = { type: 'railway', points: [point(0, 0), point(0, 200)] };
  builder.finishObjectDraft();
  const railway = builder.project.cityObjects.find(object => object.type === 'railway');
  assert.ok(railway); assert.equal(railway.geometry.kind, 'polyline'); assert.equal(railway.geometry.points.length, 2);
  builder.objectMode = 'lake';
  builder.objectDraft = { type: 'lake', points: [point(0, 0), point(100, 0), point(50, 80)] };
  builder.finishObjectDraft();
  const lake = builder.project.cityObjects.find(object => object.type === 'lake');
  assert.ok(lake); assert.equal(lake.geometry.kind, 'polygon'); assert.equal(lake.geometry.points.length, 4);
});

await check('signal timing: road priority, independent heads and linked phase transitions', () => {
  const project = cross(); project.roads[1].presetId = 'local';
  const junction = project.junctions[0];
  junction.signalConfig = signalConfigOf({ headStyle: 'arrows', countdown: true });
  syncJunctionSignals(project, junction);
  const plan = buildJunctionSignalPlan(project, junction);
  const main = plan.groups.find(group => group.roadIds.includes('north'));
  const side = plan.groups.find(group => group.roadIds.includes('east'));
  assert.ok(main.throughSeconds > side.throughSeconds);
  assert.ok(plan.groups.every(group => group.throughSeconds > group.leftSeconds));
  const heads = plan.groups.flatMap(group => ['through', 'left'].map(movement => ({ group: group.id, movement })));
  for (let time = 0; time < plan.cycleSeconds * 2; time += 0.5) {
    assert.ok(heads.filter(head => signalHeadStateAt(plan, head.group, head.movement, time).color !== 'red').length <= 1);
  }
  const first = plan.phases[0], green = signalHeadStateAt(plan, first.group, first.movement, 0);
  assert.equal(green.color, 'green'); assert.equal(green.seconds, first.duration);
  assert.equal(plan.phases[1].duration,3);
  assert.equal(signalHeadStateAt(plan, first.group, first.movement, first.duration).color, 'yellow');
  assert.equal(signalHeadStateAt(plan,first.group,first.movement,first.duration+2).color,'yellow');
  assert.equal(signalHeadStateAt(plan, first.group, first.movement, first.duration + 3).color, 'red');
  assert.equal(signalHeadStateAt(plan, first.group, first.movement, plan.cycleSeconds).color, 'green');
  assert.notEqual(signalHeadStateAt(plan, first.group, 'through', 0).seconds, signalHeadStateAt(plan, first.group, 'left', 0).seconds);
  const manual = { key: main.key, throughSeconds: 21, leftSeconds: 7, circularSeconds: 13 };
  junction.signalConfig.timings = [manual]; rebuildJunctions(project);
  const restored = buildJunctionSignalPlan(project, project.junctions[0]).groups.find(group => group.key === main.key);
  assert.equal(restored.throughSeconds, 21); assert.equal(restored.leftSeconds, 7);
  project.junctions[0].signalConfig.headStyle = 'circular';
  const circle = buildJunctionSignalPlan(project, project.junctions[0]);
  assert.ok(circle.phases.every(phase => phase.movement === 'circular'));
  assert.equal(circle.groups.find(group => group.key === main.key).circularSeconds, 13);
  assert.equal(signalConfigOf({ headStyle: 'mixed' }).headStyle, 'arrows');
});

await check('signal timing: stop lines sit at the lane end outside pavement while crosswalks may sit inside', () => {
  const project = cross({ lanes: 6 }), junction = project.junctions[0];
  for (const approach of junction.approaches) {
    const forward = { x: Math.sin(approach.heading), z: -Math.cos(approach.heading) };
    const key = approach.roadId + ':' + (Math.cos(approach.heading - (approach.roadId === 'north' ? 0 : Math.PI / 2)) > 0 ? 'forward' : 'reverse');
    const stop = project.markings.find(mark => mark.autoKey === key + ':stop-line');
    const zebra = project.markings.find(mark => mark.autoKey === key + ':crosswalk');
    const outward = p => -(p.x - approach.point.x) * forward.x - (p.z - approach.point.z) * forward.z;
    const boundary = Math.max(...junction.polygon.map(outward));
    assert.ok(outward(stop.position) - stop.width / 2 > boundary);
    assert.ok(outward(stop.position) - stop.width / 2 - boundary < 2);
    assert.ok(outward(zebra.position) + zebra.width / 2 < boundary);
    assert.ok(outward(stop.position) - stop.width / 2 > outward(zebra.position) + zebra.width / 2);
    const lamp = project.signals.find(signal => signal.autoKey === key + ':signal');
    assert.ok(outward(lamp.position) < 0);
    assert.ok(Math.cos(lamp.heading - approach.heading) < -0.99);
    stop.position = { ...approach.point }; stop.source = 'manual';
    constrainJunctionMarkings(project, junction);
    assert.ok(outward(stop.position) - stop.width / 2 > boundary);
  }
});

await check('startup: current saved plans retain facility IDs without regenerating them on every open', () => {
  const builder = harness(cross());
  builder.applyProject(builder.project, false);
  assert.equal(builder.dirty, true, 'A legacy project schedules its one-time migrated save');
  assert.ok(builder.project.infrastructureVersion > 0);
  const saved = structuredClone(builder.project);
  const ids = project => [...project.markings, ...project.signals, ...project.streetlights, ...project.engineering].map(item => item.id);
  builder.applyProject(saved, false);
  assert.deepEqual(ids(builder.project), ids(saved));
  assert.equal(builder.dirty, false, 'A current project does not need another migration save');
});

await check('startup: restoring one project uses a keyed read and closes the database', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const project = createProject(), reads = [];
  let closed = false;
  const db = { close: () => { closed = true; }, transaction: () => ({ objectStore: () => ({
    getAll: () => { throw new Error('Restoration must not load all projects'); },
    get: id => {
      reads.push(id);
      const request = { result: project };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  }) }) };
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { open: () => {
    const request = { result: db }; queueMicrotask(() => request.onsuccess()); return request;
  } } });
  try {
    assert.equal(await new CityProjectStore().get(project.id), project);
    assert.deepEqual(reads, [project.id]); assert.equal(closed, true);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'indexedDB', previous); else delete globalThis.indexedDB;
  }
});

await check('drawing: horizontal, vertical and chosen angle magnets respect screen tolerance', () => {
  const project = createProject(), origin = point(0, 0), options = { scale: 1, angleStep: 45 };
  for (const target of [point(100, 3), point(-100, 3)]) {
    const result = resolveRoadDrawingSnap(project, origin, target, options);
    close(result.point.z, 0); assert.ok(result.guide);
  }
  const vertical = resolveRoadDrawingSnap(project, origin, point(3, -100), options);
  close(vertical.point.x, 0); close(vertical.guide.angleDegrees, 90);
  const diagonal = resolveRoadDrawingSnap(project, origin, point(100, -96), options);
  close(diagonal.point.x, -diagonal.point.z); close(diagonal.guide.angleDegrees, 45);
  const thirty = resolveRoadDrawingSnap(project, origin, point(100, -58), { ...options, angleStep: 30 });
  close(thirty.guide.angleDegrees, 30); close(-thirty.point.z / thirty.point.x, Math.tan(Math.PI / 6));
  assert.equal(resolveRoadDrawingSnap(project, origin, point(100, -70), options).guide, undefined);
  assert.equal(resolveRoadDrawingSnap(project, origin, point(100, 3), { ...options, scale: 4 }).guide, undefined);
});

await check('drawing: locked angles keep real road snaps and preview matches the committed point', () => {
  const project = createProject(), origin = point(0, 0), cursor = point(100, -45);
  project.roads = [road('target', [point(100, -100), point(100, 100)])];
  const options = { scale: 1, angleStep: 30, lockAngle: true };
  const result = resolveRoadDrawingSnap(project, origin, cursor, options);
  assert.equal(result.snap.kind, 'centerline'); close(result.point.x, 100); close(result.point.z, -100 * Math.tan(Math.PI / 6));
  const endpoint = resolveRoadDrawingSnap(project, origin, point(99, -98), { ...options, angleStep: 45 });
  assert.equal(endpoint.snap.kind, 'endpoint'); assert.equal(endpoint.snap.end, 'start');
  const free = resolveRoadDrawingSnap(project, origin, cursor, { ...options, free: true });
  assert.deepEqual(free.point, cursor); assert.equal(free.snap, undefined); assert.equal(free.guide, undefined);
  assert.equal(resolveRoadDrawingSnap(project, origin, cursor, { ...options, excludeRoadId: 'target' }).snap, undefined);
  const builder = harness(project); builder.drawingAngleStep = 30;
  builder.draft.controls = [{ ...origin, mode: 'smooth', strength: 0.65 }];
  const preview = { ...builder.updateDrawingCursor(cursor, true, false) };
  builder.addDraftPoint(cursor, 'corner', 0, true, false);
  close(builder.draft.controls.at(-1).x, preview.x); close(builder.draft.controls.at(-1).z, preview.z);
  assert.equal(builder.draft.controls[0].mode, 'corner'); assert.equal(builder.draft.snaps.at(-1).roadId, 'target');
  const extender = harness(project); extender.drawingAngleStep = 45;
  extender.extend = { roadId: 'target', end: 'end', base: structuredClone(project.roads[0].controls) };
  extender.extend.base.at(-1).mode = 'smooth';
  extender.draft.controls = [{ ...extender.extend.base.at(-1) }];
  extender.addDraftPoint(point(200, 104), 'corner', 0, true, false);
  assert.equal(extender.extend.base.at(-1).mode, 'corner'); close(extender.draft.controls.at(-1).z, 100);
});

await check('multi-lane defaults reserve the left lane and share straight/right on the outer lane', () => {
  for (const lanes of [4, 6, 8, 10]) {
    const junction = cross({ lanes }).junctions[0];
    for (const approach of junction.approaches.filter(a=>a.roadId==='north')) {
      assert.equal(approach.laneMovements[0], 'left');
      assert.equal(approach.laneMovements.at(-1), 'straight-right');
      assert.ok(approach.laneMovements.slice(1,-1).every(m=>m==='straight'));
      const paths=junction.laneConnections.filter(c=>c.fromRoadId==='north'&&c.fromLane===approach.laneCount-1&&Math.abs(c.points[0].z)>0&&(c.points[0].z>0)===(Math.abs(approach.heading)<1e-6));
      assert.ok(paths.some(c=>c.movement==='straight')); assert.ok(paths.some(c=>c.movement==='right'));
    }
  }
});
await check('near-straight different road IDs use actual travel tangents in either control order', () => {
  for (const reverse of [false,true]) {
    const p=createProject(), target=[point(0,0),point(200*Math.cos(Math.PI*35/180),200*Math.sin(Math.PI*35/180))];
    p.roads=[road('incoming',[point(-200,0),point(0,0)],{travelDirection:'forward',lanes:3}),road('different-name',reverse?target.toReversed():target,{travelDirection:reverse?'reverse':'forward',lanes:2}),road('side',[point(0,-200),point(0,200)])];
    crossings(p); const junction=p.junctions[0], paths=junction.laneConnections.filter(c=>c.fromRoadId==='incoming');
    assert.ok(paths.some(c=>c.toRoadId==='different-name'&&c.movement==='straight'));
    assert.ok(!paths.some(c=>c.toRoadId==='different-name'&&c.movement==='right'));
    assert.equal(junction.approaches.find(a=>a.roadId==='incoming').laneMovements.at(-1),'straight-right');
  }
});
await check('automatic lanes adapt to changed exits while explicitly edited lane plans survive regeneration', () => {
  const p=cross({lanes:8}),j=p.junctions[0];
  const plans=j.approaches.map(a=>a.laneMovements.map(()=> 'straight'));
  applyJunctionLanePlans(p,j,plans); p.roads[1].controls.forEach(c=>c.z+=10);harness(p).refreshRoadGeometry(new Set([p.roads[1].id]));
  const changed=p.junctions[0];assert.equal(changed.lanePlanSource,'manual');assert.deepEqual(changed.approaches.map(a=>a.laneMovements),plans);
  resetJunctionLanePlans(p,changed);assert.equal(changed.lanePlanSource,'auto');assert.equal(changed.approaches[0].laneMovements[0],'left');
});
await check('closed loops snap to their draft start, remain one road, and retain their closure on node movement',()=>{
 const p=createProject(),editor=harness(p);Object.assign(editor,{presetId:'arterial',drawingStructure:'ground',drawingHeight:0,drawingAngleStep:15,updatePendingBar(){}});
 editor.draft.controls=road('draft',[point(0,0),point(100,0),point(100,100),point(0,100)]).controls;
 editor.addDraftPoint(point(2,1),'corner');assert.equal(p.roads.length,1);const ring=p.roads[0];assert.deepEqual(ring.controls[0],ring.controls.at(-1));assert.equal(p.crossings.length,0);assert.equal(p.junctions.length,0);
 const sample=planarRoadSample(ring);assert.deepEqual(sample.points[0],sample.points.at(-1));
 editor.pointer={mode:'node',roadId:ring.id,nodeIndex:0,startControls:structuredClone(ring.controls),startX:0,startY:0,lastX:0,lastY:0,world:point(0,0)};editor.onPointerMove({clientX:-20,clientY:-10});assert.deepEqual(ring.controls[0],ring.controls.at(-1));
});
await check('self intersections keep two stations on one logical road and can form four directed approaches',()=>{
 const p=createProject();p.roads=[road('figure-eight',[point(-100,-100),point(100,100),point(-100,100),point(100,-100)])];crossings(p);
 assert.equal(p.crossings.length,1);assert.equal(p.crossings[0].roadA,p.crossings[0].roadB);assert.ok(p.crossings[0].tB>p.crossings[0].tA);
 const j=p.junctions[0];assert.equal(j.approaches.length,4);assert.equal(j.roadIds.length,1);assert.ok(j.laneConnections.length>0);assert.equal(new Set(p.markings.filter(m=>m.autoKey).map(m=>m.autoKey)).size,p.markings.filter(m=>m.autoKey).length);
 resizeJunction(p,j,j.radius+3);assert.equal(j.approaches.length,4);assert.equal(new Set(buildJunctionSignalPlan(p,j).groups.map(g=>g.key)).size,2);
});
await check('new endpoint near a T junction snaps in and automatically updates the existing manual junction',()=>{
 for(const reverse of [false,true]){
  const p=createProject();p.roads=[road('main',[point(-150,0),point(150,0)]),road('stem',[point(0,150),point(0,0)])];if(reverse)p.roads.reverse();crossings(p);
  const original=p.junctions[0];original.note='保留原路口';original.source='manual';const oldId=original.id;
  const editor=harness(p);Object.assign(editor,{presetId:'secondary',drawingStructure:'ground',drawingHeight:0,drawingAngleStep:15,updatePendingBar(){}});
  const snap=nearestSnap(p,point(2,-1),14);assert.equal(snap.kind,'junction');assert.equal(snap.junctionId,oldId);
  editor.draft.controls=road('draft',reverse?[point(0,0),point(0,-150)]:[point(0,-150),point(0,0)]).controls;editor.draft.snaps=reverse?[snap,undefined]:[undefined,snap];editor.finishDraft();
  assert.equal(p.junctions.length,1);const changed=p.junctions[0];assert.equal(changed.id,oldId);assert.equal(changed.type,'cross');assert.equal(changed.approaches.length,4);assert.equal(changed.note,'保留原路口');
  assert.ok(p.crossings.every(c=>c.decision!=='pending'));assert.ok(changed.laneConnections.some(c=>c.fromRoadId===p.roads.at(-1).id));
 }
});
await check('city arterial and secondary roads default to arrows; only small-road intersections use circular heads',()=>{
 for(const grade of ['arterial','secondary','local']){
  const p=cross({presetId:grade});p.roads[1].presetId=grade;harness(p).refreshRoadGeometry(new Set(p.roads.map(r=>r.id)));
  const expected=grade==='local'?'circular':'arrows';assert.equal(p.junctions[0].signalConfig.headStyle,expected);
  p.signalStyleVersion=undefined;p.junctions[0].signalConfig.headStyle='circular';migrateSignalDefaults(p);assert.equal(p.junctions[0].signalConfig.headStyle,expected);
  assert.equal(p.roads.some(r=>r.serviceRoad),false);
 }
});
await check('T-junction centerline snap forms filleted T without back bulge or pending revert, and exports t_4lane',()=>{
 const p=createProject();p.roads=[road('main',[point(-200,0),point(200,0)],{presetId:'arterial'})];
 const editor=harness(p);Object.assign(editor,{presetId:'secondary',drawingStructure:'ground',drawingHeight:0,drawingAngleStep:15,updatePendingBar(){}});
 const snap=nearestSnap(p,point(0,1),14);assert.equal(snap.kind,'centerline');
 editor.draft.controls=road('stem',[point(0,180),point(0,-0.08)]).controls;editor.draft.snaps=[undefined,snap];editor.finishDraft();
 assert.equal(p.crossings.length,1);assert.equal(p.crossings[0].decision,'flat');
 assert.equal(p.junctions.length,1);const j=p.junctions[0];assert.equal(j.type,'t-junction');assert.equal(j.approaches.length,3);
 // Back edge along -Z must stay flush with main road outer half-width (no ghost bulge beyond main road edge)
 const mainMinZ=Math.min(...j.polygon.map(v=>v.z));
 assert.ok(mainMinZ>=-13,'T-junction back edge should not bulge behind continuous main road: '+mainMinZ);
 const draft=builderMapDraft(p);assert.equal(draft.intersections.length,1);assert.equal(draft.intersections[0].type,'t_4lane');assert.equal(draft.intersections[0].connections.length,3);
});
await check('all junctions cleanly adapt when adding a new road or deleting a connected road (even on manual junctions)',()=>{
 const p=createProject();p.roads=[road('main',[point(-200,0),point(200,0)]),road('south',[point(0,180),point(0,0)])];crossings(p);
 const j=p.junctions[0];j.source='manual';j.lanePlanSource='manual';j.note='主干接口';const jId=j.id;
 // Connect north arm into existing manual T-junction -> upgrades to 4-arm cross
 const editor=harness(p);Object.assign(editor,{presetId:'arterial',drawingStructure:'ground',drawingHeight:0,drawingAngleStep:15,updatePendingBar(){}});
 const snap=nearestSnap(p,point(0,0),14);assert.equal(snap.kind,'junction');
 editor.draft.controls=road('north',[point(0,-180),point(0,0)]).controls;editor.draft.snaps=[undefined,snap];editor.finishDraft();
 assert.equal(p.junctions.length,1);assert.equal(p.junctions[0].id,jId);assert.equal(p.junctions[0].type,'cross');assert.equal(p.junctions[0].approaches.length,4);
 // Customize main approach right turn to north (now available), then delete north road -> sanitizes invalid lanes & adapts back to T-junction
 const mainAppIdx=p.junctions[0].approaches.findIndex(a=>a.roadId==='main'&&a.heading>0);
 const plans=p.junctions[0].approaches.map(a=>[...(a.laneMovements??['all'])]);
 plans[mainAppIdx]=Array(plans[mainAppIdx].length).fill('left');
 applyJunctionLanePlans(p,p.junctions[0],plans);
 const northId=p.roads.find(r=>r.id!=='main'&&r.id!=='south').id;
 deleteRoadPaths(p,new Set([northId]));
 assert.equal(p.junctions.length,1);assert.equal(p.junctions[0].id,jId);assert.equal(p.junctions[0].type,'t-junction');assert.equal(p.junctions[0].approaches.length,3);
 assert.equal(junctionLaneIssues(p,p.junctions[0]).length,0,'Deleting connected road must sanitize stale manual lane movements');
 assert.equal(p.junctions[0].note,'主干接口');
 // Deleting last branch road from remaining manual T-junction cleanly removes junction without failing validation
 deleteRoadPaths(p,new Set(['south']));
 assert.equal(p.junctions.length,0);
});
console.log(JSON.stringify({ passed: true, checks: checks.length, cases: checks }, null, 2));
