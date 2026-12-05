import {build} from 'esbuild';
import {mkdirSync,writeFileSync,readFileSync,existsSync,copyFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const out='artifacts/mountain-road-v2';
mkdirSync(out,{recursive:true});mkdirSync('src/world/mountain-road',{recursive:true});
const bundle=await build({stdin:{contents:"export * from './scripts/mountain-road-v2-recipe'; export * from './scripts/mountain-road-infrastructure'; export * from './scripts/mountain-road-landscape';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const api=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const {base,operations,engineering}=api.mountainRoadRecipe();
const map='src/world/mountain-road/mountain-road.json';
const finalizeOnly=process.argv.includes('--finalize-only'),finishOnly=process.argv.includes('--finish-only'),detailsOnly=process.argv.includes('--details-only');
if(!finishOnly&&!finalizeOnly&&!detailsOnly){if(existsSync(map)&&JSON.parse(readFileSync(map,'utf8')).version===1&&!existsSync(out+'/previous-v1.json'))copyFileSync(map,out+'/previous-v1.json');writeFileSync(map,JSON.stringify(base,null,2)+'\n');}
writeFileSync(out+'/engineering.json',JSON.stringify(engineering,null,2)+'\n');
writeFileSync(out+'/diagnose-request.json',JSON.stringify({domain:'all',full:true,limit:40}));
function cli(args,name){
  const r=spawnSync(process.execPath,['scripts/mapctl.mjs',...args],{encoding:'utf8',maxBuffer:64*1024*1024});
  writeFileSync(`${out}/${name}.log`,r.stdout+r.stderr);
  if(r.status!==0)throw Error(`${name}: ${r.stdout.slice(-6000)} ${r.stderr.slice(-1000)}`);
  return r.stdout;
}
function apply(ops,label){
  const request=`${out}/${label}-request.json`,receipt=`${out}/${label}-preview.json`;
  writeFileSync(request,JSON.stringify({label,operations:ops},null,2));
  cli(['preview',map,'--request','@'+request,'--out',receipt],label+'-preview');
  cli(['apply',map,'--request','@'+receipt],label+'-apply');
  console.log(label+' applied');
}
if(!finishOnly&&!finalizeOnly){
 if(!detailsOnly)apply(operations,'01-road-and-terrain');
 const mapData=JSON.parse(readFileSync(map,'utf8'));
 const batches=api.mountainRoadDetails(mapData);
 for(const [label,ops] of batches)apply(ops,label);
}
const contactMap=JSON.parse(readFileSync(map,'utf8'));api.repairMountainRoadContactData(contactMap);writeFileSync(map,JSON.stringify(contactMap,null,2)+'\n');
if(!finalizeOnly)apply(api.mountainRoadFinishDetails(JSON.parse(readFileSync(map,'utf8'))),'05-engineering-finish');
const finished=JSON.parse(readFileSync(map,'utf8'));api.finalizeMountainRoad(finished);api.extendMountainRoad(finished);api.detailMountainLandscape(finished);writeFileSync(map,JSON.stringify(finished,null,2)+'\n');
cli(['validate',map,'--full'],'validate');
console.log(JSON.stringify({map,roads:finished.roads.length,...engineering.metrics}));
