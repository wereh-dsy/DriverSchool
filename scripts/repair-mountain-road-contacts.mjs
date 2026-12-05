import {build} from 'esbuild';
import {readFileSync,writeFileSync,existsSync,mkdirSync,copyFileSync} from 'node:fs';

const mapPath='src/world/mountain-road/mountain-road.json',directory='artifacts/mountain-road-contact-fix';
mkdirSync(directory,{recursive:true});
if(!existsSync(directory+'/before.json'))copyFileSync(mapPath,directory+'/before.json');
const bundle=await build({entryPoints:['scripts/mountain-road-v2-recipe.ts'],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
const api=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const map=JSON.parse(readFileSync(process.argv.includes('--from-before')?directory+'/before.json':mapPath,'utf8'));
api.repairMountainRoadContactData(map);
const objects=new Map(map.objects.map(o=>[o.id,o]));
for(const operation of api.mountainRoadFinishDetails(map))if(operation.op==='modifyObject')Object.assign(objects.get(operation.id),operation.properties);
api.finalizeMountainRoad(map);
writeFileSync(mapPath,JSON.stringify(map,null,2)+'\n');
console.log('Updated authored mountain road profiles, roadside anchors and terrain bases; no game build or test suites run.');
