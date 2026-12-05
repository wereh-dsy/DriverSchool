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
export type InterchangePresetId =
  | 'asymmetric-cloverleaf'
  | 'turbine'
  | 'x'
  | 'four-point-star'
  | 'cloverleaf'
  | 'partial-cloverleaf'
  | 'diamond'
  | 'trumpet'
  | 'single-trumpet-t'
  | 'double-trumpet'
  | 'single-trumpet-roundabout'
  | 'trumpet-to-branch-end'
  | 'directional'
  | 'multilevel'
  | 'y';

export type HighwayInterchangeConnectorKind =
  | 'highway-highway'
  | 'double-trumpet'
  | 'trumpet-to-branch-end'
  | 'single-trumpet-t'
  | 'single-trumpet-roundabout';

export interface HighwayInterchangeAnchor {
  roadId: string;
  t: number;
  point: Point;
}

export interface HighwayBranchEndpointRef {
  roadId: string;
  end: 'start' | 'end';
  point: Point;
  connectedKind?: 'roundabout' | 't-junction' | 'junction' | 'standalone';
}

export interface HighwayInterchangeConnectorSpec {
  kind: HighwayInterchangeConnectorKind;
  highwayRoadIds: string[];
  localRoadIds: string[];
  highwayAnchor?: HighwayInterchangeAnchor;
  localAnchor?: HighwayInterchangeAnchor;
  branchEndpoint?: HighwayBranchEndpointRef;
  connectorRoadId?: string;
  localEndpointKind?: 't-junction' | 'trumpet' | 'roundabout' | 'branch-end';
  localJunctionId?: string;
  roundaboutId?: string;
  tollPlazaId?: string;
  crossTollBoundary?: boolean;
  connectorNotes?: string;
}

export interface InterchangePlan {
  schemaVersion: 1; id: string; name: string; region: RegionSelection; roadIds: string[];
  ports: PlanningPort[]; movements: InterchangeMovement[];
  nodes: ReferenceNode[]; edges: ReferenceEdge[]; references: RampReference[];
  presetId?: InterchangePresetId; completion: 'preset' | 'custom'; note: string; taskIds: string[];
  crossingId?: string;
  preferredUpperRoadId?: string;
  highwayConnector?: HighwayInterchangeConnectorSpec;
  planningIntent?: PlanningIntentSpec;
}
export interface ServiceJunctionGroup {
  id: string; corridorId: string; junctionIds: string[]; serviceRoadIds: string[]; crossingRoadId: string;
  wideMedian: number; signalLeaderId: string;
    schemaVersion?: 2;
    syncKey?: string;
    laneContinuities?: Array<{ id:string; roadId:string; direction:'forward'|'reverse'; lane:number; fromJunctionId:string; toJunctionId:string; fromMovementIds:string[]; toMovementIds:string[]; points:Point[] }>;
    issues?: string[];
}
