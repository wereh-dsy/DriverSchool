import type { EngineeringResult, EngineeringTask, EngineeringObject } from '../cityengineering/types';
import type { Point } from './types';

export type FillIntent = 'urban' | 'residential' | 'commercial-office' | 'industrial-logistics' | 'mixed';
export type FillStatus = 'draft' | 'exported' | 'partial' | 'accepted';
export interface BlockFillIntent { type: FillIntent; note: string; updatedAt: string }
export interface FillDistrict {
  id: string; name: string; blockIds: string[]; intent: BlockFillIntent;
}
export interface BlockFillTask {
  id: string; blockIds: string[]; districtId?: string; status: FillStatus;
  createdAt: string; sourceHash: string; task: EngineeringTask;
  acceptedChangeIds: string[]; result?: EngineeringResult;
  receipts?: Array<{at:string;resultId:string;changeIds:string[];outputVersion:string;outputHash:string}>;
}
/** User intent is independent of the replaceable cityBlocks detection cache. */
export interface BlockPlanningState {
  schemaVersion: 1; intents: Record<string, BlockFillIntent>; districts: FillDistrict[];
  tasks: BlockFillTask[]; assets: EngineeringObject[];
}
export interface BlockDetectionCache {
  schemaVersion: 1;
  sources: Record<string, { hash: string; region: BlockBounds }>;
  blockSources?: Record<string,string>;
  scans: Array<{ region: BlockBounds; at: string }>;
}
export interface BlockBounds { minX: number; maxX: number; minZ: number; maxZ: number }
export interface FacilityConstraintRef {
  facilityId: string; name: string; facilityType: string;
  geometryMode: 'point' | 'area'; source: 'cityFacilities' | 'cityObjects';
  geometryRef: string; blockIds: string[];
  rule: 'exclude-area' | 'reserve-before-fill' | 'preserve-anchor';
  position?: Point; scaleHint?: string; requirements: string;
}
export interface FillableSpace {
  blockId: string; boundaryRef: string; excludedFacilityIds: string[]; excludedObjectIds: string[];
  roadSetbacks: Array<{ roadId: string; halfWidth: number }>;
  areaFacilitySqm: number; estimatedAreaSqm: number; sampleResolution: number;
  /** Exact subtraction is deferred: references resolve to original geometry once. */
  expression: 'block-minus-road-corridors-minus-area-facilities-minus-exclusions';
}
