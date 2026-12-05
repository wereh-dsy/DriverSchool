import {build} from 'esbuild';
const bundled=await build({entryPoints:['scripts/validate-mountain-road.ts'],bundle:true,platform:'node',format:'esm',outfile:'.tmp-validate-mountain-road.mjs',logLevel:'silent'});
try{await import('../.tmp-validate-mountain-road.mjs');}catch(e){console.error(e);process.exitCode=1;}
