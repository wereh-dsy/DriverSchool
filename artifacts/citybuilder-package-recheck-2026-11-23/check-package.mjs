import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';

process.on('uncaughtException', error => { console.error(error.message); process.exitCode = 1; });
const out = 'artifacts/citybuilder-package-recheck-2026-11-23', root = `${out}/unpacked`;
async function readTree(dir, prefix = '') {
  const files = {};
  for (const entry of await readdir(dir, {withFileTypes:true})) {
    if (entry.isDirectory()) Object.assign(files,await readTree(`${dir}/${entry.name}`,`${prefix}${entry.name}/`));
    else files[prefix+entry.name] = await readFile(`${dir}/${entry.name}`,'utf8');
  }
  return files;
}
const files = await readTree(root), manifest = JSON.parse(files['manifest.json']);
const bundle = await build({stdin:{contents:`export * from './src/citybuilder/CityPackageExport'; export * from './src/citybuilder/CityPackageQuerySource';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const api = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
assert.equal(files['query-plan.mjs'],api.CITY_PACKAGE_QUERY_SOURCE,'Only execute a packaged query script that exactly matches the inspected repository source');
const audit = JSON.parse(files['planning/completeness-audit.json']);
const pkg = {directory:manifest.projectName,manifest,audit,files};
const validation = await api.validateCityExportPackage(pkg);
assert.equal(validation.passed,true,validation.errors.join('\n'));
const net = JSON.parse(files['roads/road-network.json']), interchanges = JSON.parse(files['intersections/interchanges.json']).interchangePlans;
const baselineRoad = net.roads.find(r=>r.id==='road:mwrm4lvt:l2ty') ?? net.roads.find(r=>r.presetId==='expressway') ?? net.roads[0];
const sortedRoads = [...net.roads].sort((a,b)=>a.controls.length-b.controls.length);
const choices = [...new Map([baselineRoad,sortedRoads[Math.floor(sortedRoads.length/2)],sortedRoads.at(-1)].map(r=>[r.id,r])).values()];
const queries = [];
function query(label,args) {
  const output = execFileSync(process.execPath,[resolve(root,'query-plan.mjs'),...args],{encoding:'utf8',maxBuffer:64e6});
  const value = JSON.parse(output);
  queries.push({label,args,outputBytes:Buffer.byteLength(output),characters:output.length,selectedControls:value.road?.controls.length,selectedRoadName:value.road?.name});
  return {output,value};
}
for (let i=0;i<choices.length;i++) {
  const road = choices[i];
  const result = query(`road-${i}`,['road',road.id,'--context']);
  assert.deepEqual(result.value.road,road);
  await writeFile(`${out}/query-road-${i}.json`,result.output);
}
const near = query('neighbors',['neighbors',baselineRoad.id]);
await writeFile(`${out}/query-neighbors.json`,near.output);
const selectedIc = interchanges.find(p=>p.roadIds.includes(baselineRoad.id)) ?? interchanges[0];
const complex = query('interchange',['interchange',selectedIc.id,'--context']);
assert.deepEqual(complex.value.interchange,selectedIc);
assert.equal(complex.value.movements.length,selectedIc.movementIds.length);
await writeFile(`${out}/query-interchange.json`,complex.output);
const newTypes = [ ['facility','spatial/facilities.json','facilities'],['route','roads/highway-routes-and-tolls.json','routes'],['toll','roads/highway-routes-and-tolls.json','tollPlazas'],['roundabout','intersections/roundabouts.json','roundabouts'] ];
for (const [mode,file,key] of newTypes) {
  const object = JSON.parse(files[file])[key][0];
  if (object) assert.deepEqual(query(mode,[mode,object.id]).value,object);
}
// Test only the ZIP packing stage with fixed files; this is not an editor
// lifecycle test and does not re-export or mutate the browser's CityProject.
const repacks = [];
for(let i=0;i<3;i++) {
  const start = performance.now(), bytes = await api.buildCompressedCityExportZipBytes(pkg);
  repacks.push({bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),ms:performance.now()-start});
}
assert.equal(new Set(repacks.map(r=>r.bytes)).size,1);
assert.equal(new Set(repacks.map(r=>r.sha256)).size,1);
const result = {schemaVersion:manifest.schemaVersion,projectId:manifest.projectId,revision:manifest.revision,validation,queries,repacks,
  packagedQueryMatchesSource:true,packingStageStable:true,browserLifecycleTested:false,
  auditSummary:audit.summary,auditFindings:audit.findings};
await writeFile(`${out}/validation-and-queries.json`,JSON.stringify(result,null,2));
console.log(JSON.stringify({passed:validation.passed,queries:queries.map(q=>({label:q.label,bytes:q.outputBytes,controls:q.selectedControls})),repacks:repacks.map(r=>r.bytes)}));
