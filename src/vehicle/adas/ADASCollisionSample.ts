import type { ADASCollisionContactInfo } from './ADASTypes';

/** Reset in place: the vehicle state may retain this sample object across a respawn. */
export function clearADASCollisionSample(sample:{collided:boolean;deltaSpeedMps?:number;contacts:ADASCollisionContactInfo[]}):void {
  sample.collided=false;sample.deltaSpeedMps=0;sample.contacts.length=0;
}
