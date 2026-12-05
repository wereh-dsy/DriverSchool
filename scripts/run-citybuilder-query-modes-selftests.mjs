// Focused A–E checks only. No Builder-wide suites and no game build.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';

process.on('uncaughtException', e => { console.error(e.message); process.exitCode = 1; });
const out = 'artifacts/citybuilder-query-optimization-2026-11-23';
const inputDir = 'artifacts/citybuilder-package-recheck-2026-11-23/unpacked';
const hash = value => createHash('sha256').update(value).digest('hex');
const mapFiles = ['src/world/city/maps/city-main.json','src/world/regional/regional-main.json'];
const mapHashes = () => Promise.all(mapFiles.map(async file => hash(await readFile(file))));
const protectedHashes = await mapHashes();
const bundle = await build({stdin:{contents:`export * from './src/citybuilder/CityPackageExport'; export * from './src/citybuilder/CityPackageReading'; export * from './src/citybuilder/CityPackageQuerySource';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const api = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
async function tree(dir, prefix='') {
  const result = {};
  for (const file of await readdir(dir,{withFileTypes:true})) {
    if (file.isDirectory()) Object.assign(result,await tree(`${dir}/${file.name}`,`${prefix}${file.name}/`));
    else result[prefix+file.name] = await readFile(`${dir}/${file.name}`,'utf8');
  }
  return result;
}
async function writeTree(dir, files) {
  for (const [name,text] of Object.entries(files)) {
    const path=resolve(dir,name);assert.ok(path.startsWith(resolve(dir)));
    await mkdir(resolve(path,'..'),{recursive:true});await writeFile(path,text);
  }
}
const before=await tree(inputDir), oldManifest=JSON.parse(before['manifest.json']);
assert.equal(oldManifest.revision,2365,'Use the fixed audited snapshot, not the live project being edited');
const source={...before};delete source['manifest.json'];
const sourceHash=hash(JSON.stringify(source));
const files=api.prepareCityPackageReading(source);
assert.equal(hash(JSON.stringify(source)),sourceHash,'preparing delivery DTOs never mutates the input');
const entries=Object.fromEntries(Object.entries(files).map(([name,text])=>{
  const category=name.endsWith('.md')||name.endsWith('.mjs')?'doc':name.startsWith('base/')?'base':name.startsWith('preview/')?'preview':name==='PLAN_INDEX.json'?'derived':'planning';
  return [name,{sha256:hash(text),bytes:Buffer.byteLength(text),category,authoritative:category==='planning'||category==='base'}];
}));
const manifest={...oldManifest,schemaVersion:api.CITY_PACKAGE_SCHEMA_VERSION,files:entries,planDigest:hash(Object.keys(entries).sort().map(n=>`${n}:${entries[n].sha256}`).join('\n'))};
files['manifest.json']=JSON.stringify(manifest);
const pkg={directory:oldManifest.projectName,manifest,audit:JSON.parse(files['planning/completeness-audit.json']),files};
await writeTree(`${out}/package`,files);
const root=resolve(`${out}/package`), metrics=[];
function run(dir,args) {
  return JSON.parse(execFileSync(process.execPath,[resolve(dir,'query-plan.mjs'),...args],{encoding:'utf8',maxBuffer:64e6}));
}
async function query(label,args,dir=root) {
  const value=run(dir,args), text=JSON.stringify(value);
  await writeFile(`${out}/${label}.json`,text);
  metrics.push({label,args,bytes:Buffer.byteLength(text),characters:[...text].length});
  return value;
}
function assertLight(v,path='') {
  if (!v || typeof v!=='object') return;
  for (const [key,value] of Object.entries(v)) {
    if (Array.isArray(value) && ['controls','points','polygon','manualOrCustomLaneConnections'].includes(key)) assert.fail(`dense geometry in lightweight result: ${path}/${key}`);
    assertLight(value,path+'/'+key);
  }
}
const index=JSON.parse(files['PLAN_INDEX.json']);
assert.equal(index.schemaVersion,2);
assert.equal(index.categories.roads.count,67);
assert.equal('roads' in index,false,'entry index must not contain full per-road records');
assert.ok(Buffer.byteLength(files['PLAN_INDEX.json'])<16000,'entry metadata must remain compact');
const valueAt=location=>{
  const [file,pointer='']=location.split('#');
  assert.ok(files[file],`missing indexed file ${file}`);
  return pointer.split('/').slice(1).reduce((v,key)=>v[key.replace(/~1/g,'/').replace(/~0/g,'~')],JSON.parse(files[file]));
};
for(const category of Object.values(index.categories)) assert.equal(category.at.flatMap(valueAt).length,category.count);
for(const list of Object.values(index.collections)) for(const entry of list) assert.equal(valueAt(entry.at).length,entry.count);
const net=JSON.parse(files['roads/road-network.json']), oldNet=JSON.parse(before['roads/road-network.json']);
const long=net.roads.find(r=>r.id==='road:mwrm4lvt:l2ty');
const short=net.roads.find(r=>r.id==='road:mwslnr62:81iz');
assert.ok(long?.controls.length>2000&&short?.controls.length===10);

// A: exactly two roads, each of the four required modes.
for(const [name,road]of [['short',short],['long',long]]) {
  const summary=await query(`${name}-summary`,['road',road.id]);
  assertLight(summary);assert.equal(summary.road.id,road.id);assert.equal(summary.road.geometry.controls,road.controls.length);
  assert.ok(summary.road.lengthMeters>0);assert.deepEqual(summary.road.endpoints.start,{x:road.controls[0].x,y:road.controls[0].y,z:road.controls[0].z});
  const context=await query(`${name}-context`,['road',road.id,'--context']);assertLight(context);
  assert.ok(context.junctions.length>0&&context.relatedRoads.length>0);
  const geometry=await query(`${name}-geometry`,['road',road.id,'--geometry']);
  assert.deepEqual(geometry.controls,road.controls);assert.deepEqual(geometry.elevationKeys,road.elevationKeys);assert.deepEqual(geometry.elevationModel,road.elevationModel);
  const full=await query(`${name}-full`,['road',road.id,'--full']);
  assert.deepEqual(full.road,road);assert.ok(full.relatedRoads.every(r=>Array.isArray(r.controls)));
}
// B: global rules remain, ordinary-road queries no longer get citywide exclusions.
const shortContext=JSON.parse(await readFile(`${out}/short-context.json`,'utf8'));
const system=JSON.parse(files['roads/expressway-system.json']);
assert.deepEqual(shortContext.expresswaySystem.mainlineRules,system.mainlineRules);
assert.ok(shortContext.expresswaySystem.engineeringExclusions.length<system.engineeringExclusions.length);
const localObstacleIds=new Set([...shortContext.structures.flatMap(s=>s.linkedObstacleIds),...shortContext.waterCrossings.map(w=>w.obstacleId??w.riverId)]);
const localCrossingIds=new Set(shortContext.crossings.map(c=>c.id));
assert.ok(shortContext.expresswaySystem.engineeringExclusions.every(e=>e.roadId===short.id
  ||(e.obstacleIds??[]).some(id=>id===short.id||localObstacleIds.has(id))
  ||(e.crossingIds??[]).some(id=>localCrossingIds.has(id))
  ||(e.causeKey&&[...localCrossingIds].some(id=>e.causeKey.includes(id)))),'only explicitly related exclusions appear in ordinary-road context');
const list=await query('road-list',['list','roads']);assert.equal(list.objects.length,net.roads.length);
const fixtureFiles={...files};
const fixtureSystem=structuredClone(system);
fixtureSystem.engineeringExclusions.push({id:'unscoped:test',note:'unknown legacy attribution must remain available in Full'});
fixtureFiles['roads/expressway-system.json']=JSON.stringify(fixtureSystem);
await writeTree(`${out}/uncertain-fixture`,fixtureFiles);
const uncertain=run(`${out}/uncertain-fixture`,['road',short.id,'--full']);
assert.ok(uncertain.expresswaySystem.engineeringExclusions.some(e=>e.id==='unscoped:test'));
const local=run(`${out}/uncertain-fixture`,['road',short.id,'--context']);
assert.equal(local.expresswaySystem.unresolvedExclusions.count,shortContext.expresswaySystem.unresolvedExclusions.count+1);
const liveRoadIds=new Set(net.roads.map(r=>r.id));
for(const record of system.engineeringExclusions.filter(e=>!liveRoadIds.has(e.roadId))) {
  assert.ok(uncertain.expresswaySystem.engineeringExclusions.some(e=>e.id===record.id),'Full retains existing records with unresolvable ownership');
}

// C: independent interchange modes; reuse the existing authored-reference fixture.
const icData=JSON.parse(files['intersections/interchanges.json']).interchangePlans;
const ic=icData.find(p=>p.roadIds.includes(long.id));assert.ok(ic);
const icSummary=await query('interchange-summary',['interchange',ic.id,'--summary']);assertLight(icSummary);
const icMovements=await query('interchange-movements',['interchange',ic.id,'--movements']);
assert.deepEqual(icMovements.movements,JSON.parse(files['intersections/movements.json']).movements.filter(m=>m.interchangePlanId===ic.id));
await query('interchange-references',['interchange',ic.id,'--references']);
const icGeometry=await query('interchange-geometry',['interchange',ic.id,'--geometry']);
for(const road of icGeometry.roads)assert.deepEqual(road.controls,net.roads.find(r=>r.id===road.roadId).controls);
const icFull=await query('interchange-full',['interchange',ic.id,'--full']);assert.deepEqual(icFull.interchange,ic);
const refSource=await tree('artifacts/citybuilder-package-audit/reference-fixture');delete refSource['manifest.json'];
const refFiles=api.prepareCityPackageReading(refSource);await writeTree(`${out}/reference-fixture`,refFiles);
const refPlan=JSON.parse(refFiles['intersections/interchanges.json']).interchangePlans[0];
const refQuery=run(`${out}/reference-fixture`,['interchange',refPlan.id,'--references']);
assert.deepEqual(refQuery.references,JSON.parse(refFiles['planning/reference-lines.json']).interchangeReferences);
assert.deepEqual(refQuery.referenceGeometry,JSON.parse(refFiles['planning/reference-lines.json']).referenceGeometryByInterchange);
assert.ok(refQuery.references.length>0);

// D: exact-match omission only, including point mode; freeze-like input checks.
const facilities=JSON.parse(before['spatial/facilities.json']).facilities;
const area=facilities.find(f=>f.geometry.kind==='polygon'&&f.savedPolygon);assert.ok(area);
const areaCopy=structuredClone(area), areaHash=hash(JSON.stringify(areaCopy));
assert.equal(api.cityFacilityExportDTO(areaCopy).savedPolygon,undefined);
assert.equal(hash(JSON.stringify(areaCopy)),areaHash);
const different=structuredClone(areaCopy);different.savedPolygon[0].x+=.000000001;
assert.deepEqual(api.cityFacilityExportDTO(different).savedPolygon,different.savedPolygon);
const point=structuredClone(facilities.find(f=>f.geometry.kind==='point'));assert.ok(point);
point.savedPoint={...point.geometry.points[0]};assert.equal(api.cityFacilityExportDTO(point).savedPoint,undefined);
point.savedPoint.x+=.000000001;assert.deepEqual(api.cityFacilityExportDTO(point).savedPoint,point.savedPoint);

// Compatibility: full aliases and generic pointers; new script can read old tuple indexes.
assert.deepEqual(run(root,['road',long.id,'--context','--exact']).road,long);
assert.deepEqual(run(root,['interchange',ic.id,'--context','--exact']).interchange,ic);
assert.deepEqual(run(root,['at','roads/road-network.json#/roads/0']),net.roads[0]);
await writeTree(`${out}/legacy-modules`,{...before,'query-plan.mjs':api.CITY_PACKAGE_QUERY_SOURCE});
assert.deepEqual(run(`${out}/legacy-modules`,['road',long.id,'--full']).road,oldNet.roads.find(r=>r.id===long.id));

// E preflight: all authoritative fields/IDs/precision, before the single ZIP write.
const preserved=[];
for(const [name,text]of Object.entries(source)) {
  if(!name.endsWith('.json')||['PLAN_INDEX.json','roads/road-network.json','spatial/facilities.json'].includes(name))continue;
  assert.deepEqual(JSON.parse(files[name]),JSON.parse(text),name+' preserves every authoritative field');preserved.push(name);
}
for(const old of oldNet.roads) {
  const next=structuredClone(net.roads.find(r=>r.id===old.id));delete next.lengthMeters;delete next.widthMeters;
  assert.deepEqual(next,old,'all original road properties and coordinates preserved');
}
assert.deepEqual(JSON.parse(files['spatial/facilities.json']).facilities,facilities.map(api.cityFacilityExportDTO));
assert.equal(files['preview/city-overview.svg'],before['preview/city-overview.svg']);
const validation=await api.validateCityExportPackage(pkg);assert.equal(validation.passed,true,validation.errors.join('\n'));
const junctionData=JSON.parse(files['intersections/junctions.json']), structureData=JSON.parse(files['roads/road-structures.json']);
const roads=new Set(net.roads.map(r=>r.id)), crossings=new Set(junctionData.crossings.map(c=>c.id)), structures=new Set(structureData.structures.map(s=>s.id));
for(const j of junctionData.junctions){assert.ok(j.roadIds.every(id=>roads.has(id)));assert.ok(j.crossingIds.every(id=>crossings.has(id)));}
for(const s of structureData.structures){assert.ok(roads.has(s.roadId));assert.ok(s.independentFromIds.every(id=>structures.has(id)));}
for(const m of JSON.parse(files['intersections/movements.json']).movements){const plan=icData.find(p=>p.id===m.interchangePlanId);assert.ok(plan);assert.ok(plan.ports.some(p=>p.id===m.fromPortId)&&plan.ports.some(p=>p.id===m.toPortId));}
assert.deepEqual(await mapHashes(),protectedHashes,'formal maps unchanged');
let zipBytes;
if(process.argv.includes('--export-once')) {
  const zipPath=`${out}/city-package.zip`;
  assert.equal(await access(zipPath).then(()=>true,()=>false),false,'single-export guard: ZIP already exists');
  const zip=await api.buildCompressedCityExportZipBytes(pkg);zipBytes=zip.length;await writeFile(zipPath,zip);
  execFileSync('python',['-c',"import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; [z.read(i) for i in z.infolist()]; print('ZIP CRC and decompression passed')",resolve(zipPath)],{encoding:'utf8'});
}
const report={passed:true,revision:oldManifest.revision,schemaVersion:manifest.schemaVersion,index:{beforeBytes:Buffer.byteLength(before['PLAN_INDEX.json']),afterBytes:Buffer.byteLength(files['PLAN_INDEX.json'])},
  roadIds:{short:short.id,long:long.id},interchangeId:ic.id,metrics,validation,preservedFiles:preserved,sourceImmutable:true,precisionUnchanged:true,legacyFullQueriesPassed:true,
  excludedRecords:{all:system.engineeringExclusions.length,ordinaryRoad:shortContext.expresswaySystem.engineeringExclusions.length,unscopedFullRetained:true},
  facilities:{equalOmitted:true,differentPreserved:true,sourceUnchanged:true},formalMapsUnchanged:true,zipBytes,zipExportCount:zipBytes===undefined?0:1};
await writeFile(`${out}/validation.json`,JSON.stringify(report,null,2));
console.log(JSON.stringify({passed:true,index:report.index,excludedRecords:report.excludedRecords,zipBytes,zipExportCount:report.zipExportCount}));
