import { syncDetectedBlocks } from './BlockDetection';
import { expanded } from './BlockPlanning';
import type { CityProject } from './types';
import type { BlockBounds } from './BlockPlanningTypes';

// Worker receives a bounded, readonly projection, never a city project backup.
self.onmessage=(event:MessageEvent<{project:CityProject;region:BlockBounds}>)=>{
  try {
    const {project,region}=event.data;
    const result=syncDetectedBlocks(project,{region,searchRegion:expanded(region,1000),maxSegments:18000});
    self.postMessage({blocks:result.blocks});
  }catch(error){self.postMessage({error:String(error)});}
};
