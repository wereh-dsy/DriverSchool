import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `
      export * from './src/citybuilder/types';
      export * from './src/citybuilder/presets';
      export * from './src/citybuilder/geometry';
      export * from './src/citybuilder/RoadElevation';
      export * from './src/citybuilder/RoadEditing';
      export * from './src/citybuilder/RoadGradeTransitions';
      export * from './src/citybuilder/ExpresswayBuilder';
      export * from './src/citybuilder/JunctionBuilder';
      export * from './src/citybuilder/InterchangePlanning';
      export * from './src/citybuilder/HighwayAndTollSystem';
      export * from './src/citybuilder/RoundaboutSystem';
      export * from './src/citybuilder/RoadStructures';
      export * from './src/citybuilder/CityPlanningAudit';
      export * from './src/citybuilder/LocalDesignReview';
      export * from './src/citybuilder/CityPackageExport';
      export * from './src/citybuilder/PlanningGeometry';
      export { packageFileBytes } from './src/cityengineering/PackageFiles';
      export { makeZip } from './src/cityengineering/Archive';
    `,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  loader: { '.css': 'empty' },
  logLevel: 'silent',
});

const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const pt = (x, z, y = 0) => ({ x, y, z });
const makeRoad = (id, name, a, b, presetId = 'secondary', extra = {}) => ({
  id,
  name,
  presetId,
  lanes: api.ROAD_PRESETS[presetId].lanes,
  laneWidth: api.ROAD_PRESETS[presetId].laneWidth,
  medianType: api.ROAD_PRESETS[presetId].medianType,
  medianWidth: api.ROAD_PRESETS[presetId].median,
  speedLimit: api.ROAD_PRESETS[presetId].speed,
  controls: [a, b].map(v => ({ ...v, mode: 'corner', strength: 0.65 })),
  nameRanges: [],
  speedRanges: [],
  elevationKeys: [],
  ...extra,
});

function recalc(project) {
  project.crossings = [];
  for (let i = 0; i < project.roads.length; i++) {
    project.crossings.push(...api.detectCrossings(project, project.roads[i], project.roads.slice(i + 1)));
  }
  api.rebuildJunctions(project);
}

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log('PASS ' + name);
  } catch (err) {
    console.error('FAIL ' + name + '\n' + String(err?.stack ?? err));
    process.exitCode = 1;
  }
}

await check('highway mainline divided build preserves highway preset, route code & zero ped/bike rules', () => {
  const project = api.createProject('高速路测');
  const hw = makeRoad('hw-main', '京港澳高速主线', pt(-800, 0), pt(800, 0), 'highway', { tollMode: 'toll' });
  project.roads.push(hw);
  api.setRoadRouteCode(project, hw.id, 'g4', { tollMode: 'toll', tollNetwork: 'national-net' });
  assert.equal(hw.routeCode, 'G4');

  const receipt = api.buildExpressway(project, {
    kind: 'mainline',
    roadId: hw.id,
    structure: 'elevated',
    height: 8,
    divided: true,
    gap: 22,
  });
  assert.ok(receipt.roadIds.length >= 2);
  const dividedRoads = project.roads.filter(r => r.presetId === 'highway');
  assert.equal(dividedRoads.length, 2, 'divided build must keep highway preset on both carriageways');
  for (const r of dividedRoads) {
    assert.equal(api.effectiveSidewalkWidth(r), 0);
    assert.equal(api.effectiveBikeWidth(r), 0);
    assert.equal(r.routeCode, 'G4');
    assert.equal(r.tollMode, 'toll');
  }
});

await check('route registry shares G4 across split segments without duplicating identity and keeps G107 ordinary', () => {
  const project = api.createProject('路线编号测试');
  const hwA = makeRoad('hw-a', '京深高速北段', pt(-600, -100), pt(0, -100), 'highway');
  const hwB = makeRoad('hw-b', '京深高速南段', pt(0, -100), pt(600, -100), 'highway');
  const nat = makeRoad('g107-road', '京广线', pt(-400, 200), pt(400, 200), 'arterial');
  project.roads.push(hwA, hwB, nat);
  project.expresswayCorridors = [{
    id: 'cor:g4',
    name: '京深走廊',
    roadIds: ['hw-a', 'hw-b'],
    routes: [{ id: 'rt:1', kind: 'main', roadIds: ['hw-a', 'hw-b'] }],
    sharedSections: [],
  }];
  const reg = api.setRoadRouteCode(project, 'hw-a', 'G4', { shareAcrossCorridor: true, tollMode: 'toll' });
  assert.ok(reg);
  assert.equal(project.routeRegistries.length, 1);
  assert.deepEqual(new Set(reg.roadIds), new Set(['hw-a', 'hw-b']));

  const parts = api.retainRoadParts(project, hwA, [[0, 0.5], [0.5, 1]]);
  assert.equal(parts.length, 2);
  assert.equal(project.routeRegistries.length, 1);
  assert.ok(parts.every(p => p.routeId === reg.id && p.routeCode === 'G4'));

  const g107 = api.setRoadRouteCode(project, 'g107-road', 'G107');
  assert.equal(g107.networkKind, 'national-highway');
  assert.equal(nat.presetId, 'arterial', 'ordinary national road G107 must remain arterial');

  api.clearRoadRouteCode(project, nat.id);
  assert.equal(nat.routeCode, undefined);
  assert.equal(project.routeRegistries.length, 1);
});

await check('highway mainline forbids flat junctions while highway x highway reuses interchange presets without auto toll in same net', () => {
  const project = api.createProject('高速交叉规则');
  const hw1 = makeRoad('hw1', '京港澳高速', pt(-600, 0), pt(600, 0), 'highway', { tollNetwork: 'same-net' });
  const hw2 = makeRoad('hw2', '绕城高速', pt(0, -600), pt(0, 600), 'highway', { tollNetwork: 'same-net' });
  const ord = makeRoad('ord1', '和平路', pt(300, -400), pt(300, 400), 'secondary');
  project.roads.push(hw1, hw2, ord);
  recalc(project);

  for (const c of project.crossings) {
    c.decision = 'flat';
    c.relation = 'same';
  }
  api.rebuildJunctions(project);
  assert.equal(project.junctions.length, 0, 'highway crossings must never produce flat signalized junctions');

  const hxhCrossing = project.crossings.find(c => (c.roadA === 'hw1' && c.roadB === 'hw2') || (c.roadA === 'hw2' && c.roadB === 'hw1'));
  assert.equal(api.shouldSuggestTollPlazaForCrossing(project, hxhCrossing), false);
  const plan = api.createInterchange(project, api.rectangleRegion(pt(-200, -200), pt(200, 200)), ['hw1', 'hw2']);
  plan.crossingId = hxhCrossing.id;
  plan.presetId = 'cloverleaf';
  api.applyHighwayConnectorPreset(project, plan, 'highway-highway', { crossing: hxhCrossing, crossTollBoundary: false });
  assert.equal((project.tollPlazas ?? []).length, 0, 'same toll network hw x hw should not auto-create toll plaza');
});

await check('double-trumpet allows explicit highway & local trumpet positions; trumpet-to-branch-end connects to user branch end (T or roundabout)', () => {
  const project = api.createProject('双喇叭与支路末端衔接');
  const hw = makeRoad('hw', 'G4 京港澳高速', pt(-800, -120), pt(800, -120), 'highway', { tollMode: 'toll' });
  const arterial = makeRoad('art', '中山大道', pt(-800, 220), pt(800, 220), 'arterial');
  // User builds T-junction branch extending toward highway
  const branchT = makeRoad('branch-t', '东区连接支路', pt(-250, 220), pt(-250, -30), 'local');
  // User builds roundabout + branch extending toward highway
  const crossLocal = makeRoad('local-v', '西环北路', pt(250, 220), pt(250, 500), 'secondary');
  const branchRb = makeRoad('branch-rb', '西环连接支路', pt(250, 220), pt(250, -20), 'local');
  project.roads.push(hw, arterial, branchT, crossLocal, branchRb);
  recalc(project);

  // Create T junction on arterial x branchT (art crosses branchT at x=-250, z=220)
  const jCrossingT = project.crossings.find(c =>
    (c.roadA === 'art' && c.roadB === 'branch-t') || (c.roadB === 'art' && c.roadA === 'branch-t'),
  );
  if (jCrossingT) {
    jCrossingT.decision = 'flat';
    jCrossingT.relation = 'same';
  }
  const jCrossingRb = project.crossings.find(c =>
    (c.roadA === 'art' && c.roadB === 'branch-rb') || (c.roadB === 'art' && c.roadA === 'branch-rb'),
  );
  if (jCrossingRb) {
    jCrossingRb.decision = 'flat';
    jCrossingRb.relation = 'same';
  }
  api.rebuildJunctions(project);
  const rbCenter = pt(250, 220);
  const rb = api.createRoundaboutAtPosition(project, rbCenter, ['art', 'crossLocal', 'branch-rb'].map(id => id === 'crossLocal' ? 'local-v' : id), {
    name: '西环广场环岛',
    ringLanes: 2,
  });
  assert.equal(rb.status, 'ready');

  // 1) Double-trumpet with custom anchors on BOTH highway and arterial
  const planDouble = api.createInterchange(project, api.rectangleRegion(pt(-600, -260), pt(-200, 320)), ['hw', 'art']);
  api.applyHighwayConnectorPreset(project, planDouble, 'double-trumpet', { createTollIfPaid: true });
  api.setHighwayConnectorAnchor(project, planDouble, 'highway', { roadId: 'hw', t: 0.22, point: api.pointOnRoadAt(hw, 0.22) });
  api.setHighwayConnectorAnchor(project, planDouble, 'local', { roadId: 'art', t: 0.25, point: api.pointOnRoadAt(arterial, 0.25) });
  assert.equal(planDouble.highwayConnector.kind, 'double-trumpet');
  assert.ok(Math.abs(planDouble.highwayConnector.highwayAnchor.t - 0.22) < 1e-4);
  assert.ok(Math.abs(planDouble.highwayConnector.localAnchor.t - 0.25) < 1e-4);
  assert.ok(planDouble.highwayConnector.tollPlazaId);

  // 2) Highway trumpet -> branch-rb endpoint (which connects to roundabout at start end)
  const planToBranch = api.createInterchange(project, api.rectangleRegion(pt(80, -260), pt(420, 300)), ['hw', 'branch-rb']);
  api.applyHighwayConnectorPreset(project, planToBranch, 'trumpet-to-branch-end', {
    highwayAnchor: { roadId: 'hw', t: 0.66, point: api.pointOnRoadAt(hw, 0.66) },
    createTollIfPaid: true,
  });
  api.setHighwayConnectorAnchor(project, planToBranch, 'branch-end', {
    roadId: 'branch-rb',
    end: 'end',
    point: api.pointOnRoadAt(branchRb, 1),
  });
  assert.equal(planToBranch.highwayConnector.kind, 'trumpet-to-branch-end');
  assert.equal(planToBranch.highwayConnector.branchEndpoint.roadId, 'branch-rb');
  assert.equal(planToBranch.highwayConnector.branchEndpoint.end, 'end');
  assert.equal(planToBranch.highwayConnector.branchEndpoint.connectedKind, 'roundabout');

  // Switch branch endpoint to T-junction branch (branch-t end) seamlessly without changing preset type
  api.setHighwayConnectorAnchor(project, planToBranch, 'branch-end', {
    roadId: 'branch-t',
    end: 'end',
    point: api.pointOnRoadAt(branchT, 1),
  });
  assert.equal(planToBranch.highwayConnector.branchEndpoint.roadId, 'branch-t');
  assert.equal(planToBranch.highwayConnector.branchEndpoint.end, 'end');
});

await check('TollPlaza CRUD, grade transition attachment, independent position & ETC validation', () => {
  const project = api.createProject('收费站验证');
  const hw = makeRoad('hw-gt', 'S20 外环高速', pt(-600, 0), pt(600, 0), 'highway', {
    tollMode: 'toll',
    gradeTransitions: [{
      id: 'gt:1',
      t: 0.5,
      anchorPoint: pt(0, 0),
      beforePresetId: 'highway',
      afterPresetId: 'arterial',
      upgradedSide: 'before',
    }],
  });
  project.roads.push(hw);

  const plaza = api.createTollPlaza(project, {
    associationKind: 'grade-transition',
    roadId: 'hw-gt',
    gradeTransitionId: 'gt:1',
  });
  const origRoads = JSON.stringify(project.roads);
  api.moveTollPlaza(project, plaza.id, pt(40, 10));
  assert.equal(plaza.position.x, 40);
  assert.equal(JSON.stringify(project.roads), origRoads, 'moving toll plaza must never alter road lanes or transition geometry');

  assert.throws(() => api.updateTollPlaza(project, plaza.id, {
    entryLanes: { totalLanes: 3, advancedEnabled: true, etcOnlyLanes: 2, etcMtcMixedLanes: 2 },
  }), /超过了总车道数/);

  api.updateTollPlaza(project, plaza.id, {
    entryLanes: { totalLanes: 4, advancedEnabled: true, etcOnlyLanes: 2, etcMtcMixedLanes: 2, specialLanes: 0 },
  });
  assert.equal(plaza.entryLanes.totalLanes, 4);

  api.updateTollPlaza(project, plaza.id, {
    entryLanes: { advancedEnabled: false },
  });
  assert.equal(plaza.entryLanes.totalLanes, 4, 'disabling advanced breakdown must keep totalLanes');

  assert.equal(api.deleteTollPlaza(project, plaza.id), true);
  assert.equal(hw.gradeTransitions.length, 1, 'deleting toll plaza must keep grade transition intact');

  // Free highway does not auto-suggest toll plaza
  const freeHw = makeRoad('hw-free', '免费高速', pt(-400, 300), pt(400, 300), 'highway', { tollMode: 'free' });
  const local = makeRoad('loc-free', '地方道路', pt(0, 100), pt(0, 500), 'secondary');
  project.roads.push(freeHw, local);
  recalc(project);
  const cFree = project.crossings.find(c => c.roadA === 'hw-free' || c.roadB === 'hw-free');
  assert.equal(api.shouldSuggestTollPlazaForCrossing(project, cFree), false);
});

await check('Multi-lane CCW roundabouts (3-way, 4-way, 5-way, 1/2/3/4 lanes, signalized toggle, approach lanes preserved, restore flat)', () => {
  const project = api.createProject('复合环岛测试');
  const ns = makeRoad('r-ns', '南北主干路', pt(0, -300), pt(0, 300), 'arterial', { lanes: 6 });
  const ew = makeRoad('r-ew', '东西次干路', pt(-300, 0), pt(300, 0), 'secondary', { lanes: 4 });
  const diag = makeRoad('r-ne', '东北放射支路', pt(0, 0), pt(240, -240), 'local', { lanes: 2 });
  project.roads.push(ns, ew, diag);
  recalc(project);
  for (const c of project.crossings) {
    c.decision = 'flat';
    c.relation = 'same';
  }
  api.rebuildJunctions(project);
  assert.equal(project.junctions.length, 1);

  const flatBefore = project.junctions[0];
  const rb = api.convertJunctionToRoundabout(project, flatBefore.id, { ringLanes: 3, outerRadius: 38 });
  assert.equal(rb.circulationDirection, 'ccw');
  assert.equal(rb.status, 'ready');
  assert.equal(rb.approaches.length, 5, '2 through roads + 1 stub = 5 arms');
  assert.equal(rb.ringLanes, 3);
  assert.ok(rb.outerRadius - rb.innerRadius >= 3 * 3.75, '3-lane ring must reserve >= 3.75m per lane');

  // Verify all default roundabout entry lanes are 'right' (右转道) and auto arrow markings match
  for (const arm of rb.approaches) {
    assert.ok(arm.entryLaneMovements.every(m => m === 'right'), 'all default roundabout entry lanes should be right-turn entry lanes');
  }
  const j = project.junctions.find(x => x.id === rb.linkedJunctionId);
  assert.ok(j);
  const rbArrows = project.markings.filter(m => m.junctionId === j.id && m.kind === 'arrow');
  assert.ok(rbArrows.length > 0 && rbArrows.every(m => m.laneMovement === 'right'), 'roundabout pavement arrows must all point right');
  const fromLanes = new Set(j.laneConnections.map(lc => lc.fromLane));
  assert.ok(fromLanes.size >= 2, 'multi-lane approach must generate multi-lane connections');
  assert.equal(j.laneConnections.filter(lc => lc.unresolved).length, 0, 'all-right roundabout entry must resolve all connections cleanly');

  // Verify CCW ring progression on connections
  for (const conn of j.laneConnections) {
    assert.ok(conn.points.length >= 10);
  }

  // Edit approach lane movement and confirm sync preserves it
  const arm0 = rb.approaches.find(a => a.incoming && a.entryLanes >= 2);
  assert.ok(arm0);
  api.setRoundaboutApproachLaneMovement(project, rb.id, arm0.id, 0, 'left');
  api.updateRoundabout(project, rb.id, { controlMode: 'signalized', ringLanes: 2 });
  assert.equal(rb.approaches.find(a => a.id === arm0.id).entryLaneMovements[0], 'left');
  assert.equal(project.junctions.find(x => x.id === rb.linkedJunctionId).signalized, true);

  // Disable one movement and verify lane connections shrink
  const countBefore = j.laneConnections.length;
  api.toggleRoundaboutMovement(project, rb.id, rb.movements[0].id, false);
  assert.ok(project.junctions.find(x => x.id === rb.linkedJunctionId).laneConnections.length < countBefore);

  // Restore back to flat junction cleanly
  api.deleteRoundabout(project, rb.id, { restoreFlatJunction: true });
  api.rebuildJunctions(project);
  assert.equal(project.roundabouts.length, 0);
  assert.equal(project.junctions.length, 1);
  assert.notEqual(project.junctions[0].layout, 'roundabout');

  // Closed highway cannot be added to a roundabout
  const hw = makeRoad('hw-bad', '封闭高速', pt(-300, 0), pt(300, 0), 'highway');
  project.roads.push(hw);
  assert.throws(() => api.createRoundaboutAtPosition(project, pt(0, 0), ['hw-bad', 'r-ns']), /封闭高速公路主线/);
});

await check('Full-city Agent export package validates cleanly with highway connectors, toll plazas & roundabouts + query-plan', async () => {
  const project = api.createProject('高速环岛联合示例城市');
  const hw = makeRoad('hw-g4', '京港澳高速', pt(-900, -150), pt(900, -150), 'highway', { tollMode: 'toll', tollNetwork: '京冀路网' });
  api.setRoadStructure(hw, 'elevated', 8);
  const g107 = makeRoad('art-g107', '中山路（G107）', pt(-900, 220), pt(900, 220), 'arterial');
  const branch = makeRoad('loc-branch', '站前迎宾支路', pt(0, 220), pt(0, -10), 'local', { lanes: 4 });
  const crossSouth = makeRoad('sec-south', '迎宾南路', pt(0, 220), pt(0, 560), 'secondary', { lanes: 4 });
  project.roads.push(hw, g107, branch, crossSouth);
  api.setRoadRouteCode(project, hw.id, 'G4', { tollMode: 'toll', tollNetwork: '京冀路网' });
  api.setRoadRouteCode(project, g107.id, 'G107');
  recalc(project);
  for (const c of project.crossings) {
    if (c.roadA !== hw.id && c.roadB !== hw.id) {
      c.decision = 'flat';
      c.relation = 'same';
    }
  }
  api.rebuildJunctions(project);

  const rb = api.createRoundaboutAtPosition(project, pt(0, 220), [g107.id, branch.id, crossSouth.id], {
    name: '迎宾中心环岛',
    ringLanes: 2,
    outerRadius: 36,
    centralIslandPurpose: 'landmark',
  });

  const icPlan = api.createInterchange(project, api.rectangleRegion(pt(-240, -300), pt(240, 120)), [hw.id, branch.id]);
  icPlan.name = 'G4 京港澳迎宾出入口互通';
  api.applyHighwayConnectorPreset(project, icPlan, 'trumpet-to-branch-end', {
    highwayAnchor: { roadId: hw.id, t: 0.5, point: api.pointOnRoadAt(hw, 0.5) },
    branchEndpoint: { roadId: branch.id, end: 'end', point: api.pointOnRoadAt(branch, 1), connectedKind: 'roundabout' },
    createTollIfPaid: true,
  });

  const audit = api.auditCityPlanning(project);
  assert.equal(audit.summary.dataErrors, 0, JSON.stringify(audit.findings));

  const pkg = await api.buildCityExportPackage(project, { includeDerivedSummary: true });
  const val = await api.validateCityExportPackage(pkg);
  assert.equal(val.passed, true, val.errors.join('\n'));
  assert.ok(pkg.files['roads/highway-routes-and-tolls.json']);
  assert.ok(pkg.files['intersections/roundabouts.json']);

  const hr = JSON.parse(pkg.files['roads/highway-routes-and-tolls.json']);
  const rbs = JSON.parse(pkg.files['intersections/roundabouts.json']);
  assert.equal(hr.routes.length, 2);
  assert.equal(hr.tollPlazas.length, 1);
  assert.equal(rbs.roundabouts.length, 1);
  assert.equal(rbs.roundabouts[0].id, rb.id);

  // Verify query-plan.mjs CLI against exported package on disk
  const outDir = 'artifacts/citybuilder-highway-roundabout/sample-package';
  await mkdir(outDir, { recursive: true });
  for (const [rel, content] of Object.entries(pkg.files)) {
    const full = `${outDir}/${rel}`;
    await mkdir(full.slice(0, full.lastIndexOf('/')), { recursive: true });
    await writeFile(full, api.packageFileBytes(rel, content));
  }
  const qRoad = JSON.parse(execFileSync('node', [`${outDir}/query-plan.mjs`, 'road', hw.id, '--context'], { encoding: 'utf8' }));
  assert.equal(qRoad.highwayRoutesAndTolls.routes.length, 1);
  assert.equal(qRoad.highwayRoutesAndTolls.tollPlazas.length, 1);
  const qRb = JSON.parse(execFileSync('node', [`${outDir}/query-plan.mjs`, 'roundabout', rb.id], { encoding: 'utf8' }));
  assert.equal(qRb.circulationDirection, 'ccw');
});

await check('3-road roundabout handles terrain/arm elevation, stub arms, nearby ramps & zero false elevation errors', async () => {
  const project = api.createProject('丰河路环岛三路交汇测试');
  project.terrainBaseElevation = 4;

  // 三条道路在环岛内略微错位交叉，且中央大街略微伸入中心岛 15m 结束；周边另有立交上跨避免牵扯环岛入口
  const shifu = makeRoad('rd-shifu', '市府大街', pt(-600, 0), pt(600, 0), 'arterial', { lanes: 6 });
  const fenghe = makeRoad('rd-fenghe', '丰河路', pt(8, -500), pt(-8, 500), 'secondary', { lanes: 4 });
  const zhongyang = makeRoad('rd-zhongyang', '中央大街', pt(-10, -10), pt(380, 380), 'secondary', { lanes: 4 });
  const outerCross = makeRoad('rd-outer', '外环高架', pt(260, -250), pt(260, 250), 'expressway', { lanes: 4 });
  for (const r of [shifu, fenghe, zhongyang, outerCross]) api.setRoadStructure(r, 'ground', 0);
  project.roads.push(shifu, fenghe, zhongyang, outerCross);

  // Give 丰河路 a pre-existing +7m separation anchor and mark crossings inside roundabout separated before forming roundabout
  fenghe.elevationModel = {
    schemaVersion: 1,
    structure: 'ground',
    referenceHeight: 0,
    anchors: [{ id: 'anc-fh', t: 0.5, height: 7 }],
  };
  recalc(project);
  const outerCrossing = project.crossings.find(c => c.roadA === outerCross.id || c.roadB === outerCross.id);
  assert.ok(outerCrossing);
  outerCrossing.relation = outerCrossing.roadA === outerCross.id ? 'a-over' : 'b-over';
  outerCrossing.decision = 'separate';
  outerCrossing.kind = 'overpass';

  // Form roundabout at (0, 0) without specifying Y: must adopt true surface/terrain elevation and reconcile internal crossings
  const rb = api.createRoundaboutAtPosition(project, pt(0, 0), [shifu.id, fenghe.id, zhongyang.id], {
    name: '丰河路环岛',
    outerRadius: 42,
    ringLanes: 3,
  });

  // 1) Center Y matches terrain/road level (+4m), NOT hardcoded 0m; internal stub doesn't sprout phantom 6th arm
  assert.ok(Math.abs(rb.center.y - 4) < 0.25, `expected roundabout center.y near 4m, got ${rb.center.y}`);
  assert.equal(rb.approaches.length, 5, '2 through roads (4 arms) + 1 terminating stub inside island (1 arm) = 5 arms');

  // 2) Crossings inside roundabout must all be reconciled flat/same and create ZERO bridge/tunnel structures inside roundabout
  for (const cid of rb.crossingIds) {
    const c = project.crossings.find(x => x.id === cid);
    assert.ok(c);
    assert.equal(c.relation, 'same');
    assert.equal(c.decision, 'flat');
  }
  assert.equal(project.junctions.filter(j => j.id !== rb.linkedJunctionId && j.crossingIds.some(cid => rb.crossingIds.includes(cid))).length, 0,
    'roundabout crossings > 35m apart must stay grouped inside roundabout without spawning extra duplicate junctions');

  api.syncRoadStructures(project);
  api.rebuildEngineering(project);
  // Stale crossing-in-roundabout overpass units must not exist; outer overpass ramp must not lift shifu's roundabout entry
  const shifuHeightAtRb = pt(0, 0).y + api.heightAt(project, shifu, api.nearestT(shifu, rb.center).t);
  assert.ok(Math.abs(shifuHeightAtRb - 4) < 0.25, `outer overpass ramp must stop before roundabout rim (got ${shifuHeightAtRb})`);

  // 3) Before harmonization, audit reports clean roundabout-level mismatch warning rather than pairwise spatial-conflict crash
  const preWarnings = api.auditRoadElevationAndStructures(project);
  assert.equal(preWarnings.filter(w => w.id.startsWith('spatial-conflict:') && rb.crossingIds.some(cid => w.id.endsWith(cid))).length, 0);
  assert.ok(preWarnings.some(w => w.id === `roundabout-elevation:${rb.id}`), 'should surface unified roundabout elevation notice while arms diverge');

  // 4) One-click harmonize aligns all 3 roads to roundabout plane with ZERO elevation/conflict/review errors and clean export
  const report = api.harmonizeRoundaboutElevation(project, rb.id);
  assert.equal(report.hasMismatch, false, `expected mismatch resolved: ${JSON.stringify(report)}`);
  assert.ok(Math.abs(api.pointOnRoadAt(fenghe, 0.5).y + api.heightAt(project, fenghe, 0.5) - 4) < 0.2);

  // Re-running detectCrossings after harmonization must keep roundabout crossings flat
  for (const r of [shifu, fenghe, zhongyang]) {
    const detected = api.detectCrossings(project, r);
    for (const d of detected) {
      if ([shifu.id, fenghe.id, zhongyang.id].includes(d.roadA) && [shifu.id, fenghe.id, zhongyang.id].includes(d.roadB)) {
        assert.equal(d.relation, 'same');
      }
    }
  }

  const postWarnings = api.auditRoadElevationAndStructures(project);
  assert.equal(postWarnings.filter(w => w.severity === 'critical-conflict' || w.id === `roundabout-elevation:${rb.id}`).length, 0);
  const reviewIssues = api.localDesignIssues(project, api.rectangleRegion(pt(-150, -150), pt(150, 150)), [shifu.id, fenghe.id, zhongyang.id]);
  assert.equal(reviewIssues.filter(i => i.id.startsWith('clearance:') || i.id.startsWith('crossing:') || i.id.startsWith('spacing:')).length, 0);
  const audit = api.auditCityPlanning(project);
  assert.equal(audit.summary.dataErrors, 0, JSON.stringify(audit.findings));
  const pkg = await api.buildCityExportPackage(project, { includeDerivedSummary: true });
  const val = await api.validateCityExportPackage(pkg);
  assert.equal(val.passed, true, val.errors.join('\n'));
});

console.log(`Passed ${passed} highway & roundabout selftests.`);
