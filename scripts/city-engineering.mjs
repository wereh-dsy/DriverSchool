import { readFile, readdir, stat, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2), command = args[0];
const option = key => { const index = args.indexOf(`--${key}`); return index < 0 ? undefined : args[index + 1]; };
const bundled = await build({ stdin: { contents: `export * from './src/cityengineering/index'; export * from './src/citybuilder/EngineeringProtocolAdapter'; export * from './src/cityengineering/PackageFiles'; export * from './src/citybuilder/types'; export * from './src/citybuilder/RoadNaming'; export * from './src/citybuilder/RoadsideIntent'; export * from './src/citybuilder/SignalDefaults'; export * from './src/citybuilder/RoadEditing'; export * from './src/citybuilder/ExpresswayBuilder'; export * from './src/citybuilder/CrossingEngineering'; export * from './src/citybuilder/BuilderMapDraft'; export * from './src/citymap/EngineeringProtocolAdapter';`, resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'silent' });
const api = await import('data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64'));
async function readPackage(path) {
  if (!path) throw new Error('缺少工程包路径。');
  const absolute = resolve(root, path), info = await stat(absolute);
  if (info.isDirectory()) {
    const files = {};
    for (const entry of await readdir(absolute, { withFileTypes: true })) { if (!entry.isFile()) throw new Error('工程包仅允许根目录文件。'); files[entry.name] = api.packageFileString(entry.name,new Uint8Array(await readFile(resolve(absolute,entry.name)))); }
    return { files };
  }
  const bytes = await readFile(absolute);
  if (path.toLowerCase().endsWith('.zip')) return api.readZip(new Uint8Array(bytes));
  const parsed = JSON.parse(bytes.toString('utf8')); if (!parsed.files) throw new Error('JSON 应为完整 {files:{...}} 包。'); return parsed;
}
async function output(value, binary = false) {
  const requested = option('out'); if (!requested) throw new Error('必须提供 --out artifacts/…，所有产物均为草案副本。');
  const absolute = resolve(root, requested), allowed = resolve(root, 'artifacts') + sep;
  if (!absolute.startsWith(allowed)) throw new Error('工程 CLI 只写 artifacts/ 下的新产物，禁止写正式地图或其他项目文件。');
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, binary ? value : JSON.stringify(value, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ passed: true, output: absolute }));
}
async function currentSnapshot(binding, requireCurrent = false) {
  const path = option('current'); if (!path && requireCurrent) throw new Error('执行必须提供 --current 当前工具的 context.json/快照或 Builder 项目。');
  let current = path ? JSON.parse(await readFile(resolve(root, path), 'utf8')) : structuredClone(binding.context);
  if (binding.task.sourceTool === 'builder' && current.agentTasks && Array.isArray(current.roads)) current = await api.builderSnapshot(current);
  if (!current.base?.designHash || !Array.isArray(current.objects)) throw new Error('当前设计快照格式无效。');
  const source = option('source-map');
  if (binding.task.sourceTool === 'studio' && requireCurrent && !source) throw new Error('Studio 开始实施/执行前必须提供 --source-map 原始真实地图文件，以核对实际版本和 SHA-256。');
  if (source) {
    const text = await readFile(resolve(root, source), 'utf8'), map = JSON.parse(text), actualHash = await api.sha256(text);
    if (actualHash !== current.base.baseMapHash || String(map.version) !== current.base.baseMapVersion) throw new Error('真实底图文件与当前快照不符；禁止实施旧任务，请人工重新绑定。');
  }
  return current;
}
async function validateNative(current, result, binding) {
  const future = api.applyObjectChanges(current.objects, result.changes, result.taskId), roads = future.filter(o => o.kind === 'road').map(o => o.native);
  let project;
  if (binding.task.sourceTool === 'builder') {
    project = api.createProject();
    const keys = { road: 'roads', section: 'roadSections', junction: 'junctions', connection: 'connections', port: 'connectionPorts', crossing: 'crossings', engineering: 'engineering', marking: 'markings', signal: 'signals', streetlight: 'streetlights', sign: 'guideSigns', object: 'cityObjects' };
    for (const [kind, key] of Object.entries(keys)) project[key] = future.filter(o => o.kind === kind).map(o => o.native);
  }
  for (const change of result.changes) if (change.after) {
    const actual = binding.task.sourceTool === 'builder' ? api.builderProtocolObject(project, change.kind, change.after.native) : api.studioProtocolObject(change.kind, change.after.native, roads);
    if (api.canonical(actual.geometry) !== api.canonical(change.after.geometry) || api.canonical(actual.relations) !== api.canonical(change.after.relations)) throw new Error(`原生几何/关系与协议不一致：${change.id}`);
  }
}
async function verifyArtifacts(binding, result, pkg) {
  if (binding.task.sourceTool === 'studio') await api.verifyStudioMapArtifact(binding, result, pkg);
}
try {
  if (!command || command === 'help') {
    console.log('validate-task TASK | preflight TASK --current CONTEXT [--source-map MAP] | validate-result TASK RESULT --current CONTEXT [--source-map MAP] | diff TASK RESULT [--out artifacts/diff.json] | make-result TASK CHANGES --map-version VERSION --summary TEXT [--map-file MAP] --out artifacts/result.zip | apply TASK RESULT --current CONTEXT [--source-map MAP] --out artifacts/draft.json | rebind TASK --current CONTEXT --note TEXT [--targets mapping.json] --out artifacts/task.zip\nbuilder-roads PROJECT [--road-id ID] [--name TEXT] | builder-name PROJECT --road-id ID --name TEXT [--start 0 --end 1] [--anchors FILE] --out artifacts/project.json | builder-expressway PROJECT COMMAND.json --out artifacts/project.json | builder-crossing PROJECT OPTIONS.json --out artifacts/project.json | builder-map-draft PROJECT --out artifacts/road-map.json\nStudio preflight/validate-result/apply/rebind require --source-map with the actual read-only source map.');
  } else if (['builder-roads', 'builder-name', 'builder-expressway', 'builder-crossing', 'builder-map-draft'].includes(command)) {
    const project = JSON.parse(await readFile(resolve(root,args[1]),'utf8'));
    api.ensureRoadNames(project);api.migrateRoadsideIntent(project);api.migrateSignalDefaults(project);
    if(command==='builder-roads') console.log(JSON.stringify(project.roads.filter(r=>(!option('road-id')||r.id===option('road-id'))&&(!option('name')||(api.roadNameAt(project,r).includes(option('name'))||r.nameRanges.some(n=>(project.roadNames?.[n.nameId]?.primaryText??n.name).includes(option('name')))))).map(r=>({id:r.id,name:api.roadNameAt(project,r),roadNameId:r.roadNameId,nameRanges:r.nameRanges,structureRanges:r.structureRanges})),null,2));
    else if(command==='builder-map-draft') await output(api.builderMapDraft(project));
    else {
      if(command==='builder-crossing') await api.createCrossingEngineering(project,JSON.parse(await readFile(resolve(root,args[2]),'utf8')));
      else if(command==='builder-expressway') api.buildExpressway(project,JSON.parse(await readFile(resolve(root,args[2]),'utf8')));
      else { const roadId=option('road-id'); if(!roadId)throw new Error('命名必须指定 --road-id。'); const anchors=option('anchors')?JSON.parse(await readFile(resolve(root,option('anchors')),'utf8')):[{roadId,t:Number(option('start')??0)},{roadId,t:Number(option('end')??1)}]; api.planningTransaction(project,p=>{api.writeNamingPath(p,option('name')??'',anchors,option('path-id'),option('name-id'));}); }
      await output(project);
    }
  } else {
    const taskPackage = await readPackage(args[1]), taskReport = await api.validatePackage(taskPackage, 'task');
    if (!taskReport.passed) throw new Error(taskReport.errors.join('\n'));
    const binding = api.bindingFromTaskFiles(taskPackage.files);
    if (command === 'validate-task') console.log(JSON.stringify({ ...taskReport, packageOnly: true, taskId: binding.task.taskId, sourceTool: binding.task.sourceTool, taskRevision: binding.task.taskRevision }));
    else if (command === 'preflight') {
      const report = await api.inspectTask(binding, await currentSnapshot(binding, true));
      if (!report.passed) throw new Error([...report.errors, ...report.conflicts.map(c => c.message)].join('\n'));
      console.log(JSON.stringify({ ...report, actualSourceChecked: !!option('source-map'), currentDesignChecked: true }));
    }
    else if (command === 'make-result') {
      const changes = JSON.parse(await readFile(resolve(root, args[2]), 'utf8'));
      for (const c of changes) {
        c.dependencies ??= []; c.originObjectIds ??= c.action === 'add' ? [] : [c.objectId];
        if (c.action !== 'add') c.beforeHash ??= binding.task.baseline.objects[c.objectId];
        if (c.after) { c.after.sourceTaskId = binding.task.taskId; if (c.action === 'update') c.after.originalObjectId = c.objectId; }
      }
      const mapVersion = option('map-version'); if (!mapVersion) throw new Error('成果必须明确 --map-version。');
      const mapFile = option('map-file'), map = mapFile ? { name: 'map-result.json', content: await readFile(resolve(root, mapFile), 'utf8') } : undefined;
      const pkg = await api.buildResultPackage(binding, changes, { resultId: `result:${crypto.randomUUID()}`, summary: option('summary') ?? 'Agent 工程成果', mapVersion, mapFile: map });
      const response = await api.importResultPackage(pkg), report = await api.validateResult(binding, await currentSnapshot(binding), response);
      if (!report.passed) throw new Error([...report.errors, ...report.conflicts.map(c => c.message)].join('\n'));
      await validateNative(binding.context, response, binding); await verifyArtifacts(binding, response, pkg); await output(api.makeZip(pkg.files), true);
    } else if (command === 'rebind') {
      const current = await currentSnapshot(binding, true), mapping = option('targets') ? JSON.parse(await readFile(resolve(root, option('targets')), 'utf8')) : {};
      const rebound = await api.rebindTask(binding, current, option('note') ?? '', mapping); await output(api.makeZip((await api.buildTaskPackage(rebound,taskPackage.files)).files), true);
    } else if (['validate-result', 'diff', 'apply'].includes(command)) {
      const resultPackage = await readPackage(args[2]), result = await api.importResultPackage(resultPackage), current = await currentSnapshot(binding, command === 'apply' || command === 'validate-result');
      const report = await api.validateResult(binding, current, result);
      if (!report.passed) throw new Error([...report.errors, ...report.conflicts.map(c => c.message)].join('\n'));
      await validateNative(current, result, binding);
      await verifyArtifacts(binding, result, resultPackage);
      if (command === 'apply') {
        const objects = api.applyObjectChanges(current.objects, result.changes, result.taskId);
        const snapshot = await api.resolveSnapshot(current.sourceTool, { ...current.base, mapVersion: result.output.mapVersion }, objects, current.presets, current.notes);
        await output({ ...snapshot, receipt: { taskId: result.taskId, resultId: result.resultId, before: current.base, after: snapshot.base, changes: result.changes } });
      } else if (command === 'diff') {
        const changes = result.changes.map(c => ({ id: c.id, action: c.action, objectId: c.objectId, kind: c.kind, before: current.objects.find(o => o.id === c.objectId), after: c.after, note: c.note }));
        if (option('out')) await output({ taskId: result.taskId, changes }); else console.log(JSON.stringify({ taskId: result.taskId, changes }, null, 2));
      } else console.log(JSON.stringify({ ...report, actualSourceChecked: !!option('source-map'), currentDesignChecked: !!option('current'), changes: result.changes.length }, null, 2));
    } else throw new Error(`未知命令：${command}`);
  }
} catch (error) { console.error(JSON.stringify({ passed: false, error: error instanceof Error ? error.message : String(error) })); process.exitCode = 1; }
