import {build} from 'esbuild';
import {writeFileSync,mkdirSync} from 'node:fs';
const out=await build({entryPoints:['scripts/mountain-road-v2-recipe.ts'],bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
try{const api=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64')),data=api.mountainRoadRecipe();mkdirSync('artifacts/mountain-road-v2',{recursive:true});writeFileSync('artifacts/mountain-road-v2/alignment.json',JSON.stringify(data,null,2));console.log(JSON.stringify(data.engineering.metrics,null,2));}catch(error){console.error(String(error.message));process.exitCode=1;}
