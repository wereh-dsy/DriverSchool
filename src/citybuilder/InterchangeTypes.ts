import type { PlanningIntentSpec, Point, RegionSelection } from './types';

export type TravelDirection = 'forward' | 'reverse';
export interface PlanningPort {
  id: string; roadId: string; t: number; direction: TravelDirection; role: 'entry' | 'exit';
  position: Point; tangent: { x: number; z: number }; valid: boolean;
}
export type MovementStatus = 'existing' | 'reference' | 'preset' | 'disabled' | 'undecided';
export interface InterchangeMovement {
  id: string; fromPortId: string; toPortId: string; status: MovementStatus; disabled: boolean;
  referencePathId?: string; continuous: boolean; unplanned?: boolean;
  planningIntent?: PlanningIntentSpec;
}
export interface ReferenceNode { id: string; point: Point }
export interface ReferenceEdge { id: string; from: string; to: string; points: Point[] }
export interface RampReference {
  id: string; movementId: string; edgeIds: string[]; source: PlanningPort; target: PlanningPort;
  invalid?: string;
  note?: string;
  planningIntent?: PlanningIntentSpec;
  association?: {
    interchangePlanId?: string;
    roadId?: string;
    regionId?: string;
    engineeringNote?: string;
  };
}
export type InterchangePresetId = 'asymmetric-cloverleaf' | 'turbine' | 'x' | 'four-point-star' | 'cloverleaf' | 'partial-cloverleaf' | 'diamond' | 'trumpet' | 'directional' | 'multilevel' | 'y';
export interface InterchangePlan {
  schemaVersion: 1; id: string; name: string; region: RegionSelection; roadIds: string[];
  ports: PlanningPort[]; movements: InterchangeMovement[];
  nodes: ReferenceNode[]; edges: ReferenceEdge[]; references: RampReference[];
  presetId?: InterchangePresetId; completion: 'preset' | 'custom'; note: string; taskIds: string[];
  planningIntent?: PlanningIntentSpec;
}
export interface ServiceJunctionGroup {
  id: string; corridorId: string; junctionIds: string[]; serviceRoadIds: string[]; crossingRoadId: string;
  wideMedian: number; signalLeaderId: string;
}
