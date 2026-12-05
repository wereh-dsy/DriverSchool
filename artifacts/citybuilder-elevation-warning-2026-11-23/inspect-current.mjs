import { readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
try {
  const bundled = await build({stdin:{contents:"export * from './src/citybuilder/types';export * from './src/citybuilder/geometry';export * from './src/citybuilder/RoadStructures';",resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'esm',write:false,logLevel:'silent'});
  const api = await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'));
  const root='artifacts/citybuilder-elevation-warning-2026-11-23/';
  const project={...api.createProject('diagnostic'),...JSON.parse(await readFile(root+'current-diagnostic-context.json','utf8'))};
  const targets=['road:mwrm4lvt:l2ty','road:mwswivcw:hyii'];
  const roads=new Map(project.roads.map(r=>[r.id,r]));
  const reports=targets.map(id=>{
    const road=roads.get(id), structures=project.roadStructures.filter(s=>s.roadId===id);
    const crossings=structures.flatMap(s=>s.causes.filter(c=>c.source==='road-crossing').flatMap(cause=>{
      const c=project.crossings.find(c=>c.id===cause.sourceId),other=roads.get(cause.obstacleId);if(!c||!other)return[];
      const t=c.roadA===id?c.tA:c.tB,u=c.roadA===other.id?c.tA:c.tB;
      const point=api.pointOnRoadAt(road,t),ownY=point.y+api.heightAt(project,road,t),op=api.pointOnRoadAt(other,u),otherY=op.y+api.heightAt(project,other,u);
      return[{structureId:s.id,crossingId:c.id,obstacleName:other.name,t,distanceMeters:t*api.planarRoadSample(road).length,point,ownY,otherY,signedGap:s.kind==='overpass'?ownY-otherY:otherY-ownY,causeMinimum:cause.minClearance,unitMinimum:s.requiredClearance,unitCachedActual:s.actualClearance}];
    }));
    return {id,name:road.name,revision:project.revision,slopes:structures.map(s=>({id:s.id,entry:s.entrySlopePct,exit:s.exitSlopePct})),crossings,warnings:api.auditRoadElevationAndStructures(project,id)};
  });
  const name=process.argv[2]??'before';
  if(name==='after'){
    for(const report of reports)if(report.warnings.length)throw new Error('Unexpected warning on inspected road: '+report.name);
    const fixture=(ownHeight,otherHeight,relation='a-over')=>{
      const p=api.createProject('clearance guard');
      const road=(id,height,points)=>({id,name:id,presetId:'expressway',speedLimit:80,controls:points.map(([x,z])=>({x,y:0,z,mode:'corner',strength:.65})),nameRanges:[],speedRanges:[],elevationKeys:[],elevationModel:{schemaVersion:1,structure:'elevated',referenceHeight:height,anchors:[]}});
      p.roads=[road('upper',ownHeight,[[-100,0],[100,0]]),road('lower',otherHeight,[[0,-100],[0,100]])];
      p.crossings=[{id:'cross',roadA:'upper',roadB:'lower',point:{x:0,y:0,z:0},tA:.5,tB:.5,relation,decision:relation==='agent'?'agent':'separate',elevationResolved:true,clearance:6,kind:'overpass'}];
      p.roadStructures=[{id:'unit',roadId:'upper',kind:'overpass',startT:0,endT:1,transitionStartT:0,transitionEndT:1,computedRelativeHeight:ownHeight,manualRelativeHeight:ownHeight,entrySlopePct:0,exitSlopePct:0,requiredClearance:24,actualClearance:Math.abs(ownHeight-otherHeight),decision:'user-edited',causes:[{id:'span',source:'expressway',stationT:.5,desiredKind:'overpass',minClearance:24},{id:'pair',source:'road-crossing',sourceId:'cross',stationT:.5,obstacleId:'lower',desiredKind:'overpass',minClearance:6}]}];
      return p;
    };
    const checks=[
      ['safe height difference does not inherit span height',fixture(24,12),false],
      ['insufficient clearance remains a conflict',fixture(14,12),true],
      ['reversed fixed upper/lower remains a conflict',fixture(12,24),true],
      ['Agent crossing permits the actual upper road',fixture(12,24,'agent'),false],
    ].map(([name,p,expected])=>{const warnings=api.auditRoadElevationAndStructures(p,'upper'),failed=warnings.some(w=>w.severity==='critical-conflict');if(failed!==expected)throw new Error(name+': '+JSON.stringify(warnings));return{name,passed:true};});
    await writeFile(root+'focused-checks.json',JSON.stringify(checks,null,2));
    console.log('FOCUSED_CHECKS '+JSON.stringify(checks));
  }
  await writeFile(root+name+'-report.json',JSON.stringify(reports,null,2));
  console.log(JSON.stringify(reports,null,2));
}catch(error){console.error(error?.message??String(error));process.exitCode=1;}
