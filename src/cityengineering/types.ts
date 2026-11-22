export const ENGINEERING_SCHEMA_VERSION = 1 as const;
export const TASK_PROTOCOL = 'driverschool.city-engineering.task' as const;
export const RESULT_PROTOCOL = 'driverschool.city-engineering.result' as const;
export type SourceTool = 'builder' | 'studio';
export type OperationKind = 'add' | 'update' | 'delete' | 'split' | 'merge' | 'connect' | 'disconnect' | 'replace' | 'generate' | 'preserve' | 'annotate';
export type EntityKind = 'road' | 'section' | 'junction' | 'connection' | 'port' | 'crossing' | 'engineering' | 'marking' | 'signal' | 'streetlight' | 'sign' | 'object' | 'annotation' | 'roadName';
export interface XYZ { x: number; y: number; z: number }
export interface EngineeringGeometry {
  kind: 'point' | 'polyline' | 'curve' | 'polygon' | 'centerline' | 'section' | 'boundary' | 'elevation';
  points: XYZ[];
  controls?: Array<XYZ & { mode: 'corner' | 'smooth'; strength: number }>;
  roadId?: string; start?: number; end?: number;
  elevation?: Array<{ t: number; y: number }>;
}
export interface ObjectRelation { kind: string; objectId: string; required: boolean }
/** Native data is authoritative and lossless; geometry is its exact spatial view. */
export interface EngineeringObject {
  id: string; kind: EntityKind; label: string; geometry: EngineeringGeometry[]; relations: ObjectRelation[];
  nativeFormat: 'citybuilder.v1' | 'citymap.v1'; native: Record<string, unknown>; locked: boolean;
  sourceTaskId?: string; originalObjectId?: string;
}
export interface MapIdentity {
  mapId: string; mapVersion: string; baseMapVersion: string; baseMapHash: string;
  coordinateSystem: 'right-handed:+X-right,+Y-up,-Z-forward'; coordinateUnits: 'metres'; projectId: string; designHash: string;
}
export interface EngineeringPort {
  id: string; roadId: string; position: XYZ; heading: number; width: number; roadClass: string;
  elevation: number; preserveRoad: boolean; adjustmentRadius: number; native?: Record<string, unknown>;
}
export interface EngineeringScope {
  boundary: XYZ[]; region: { minX: number; maxX: number; minZ: number; maxZ: number };
  targetObjectIds: string[]; relatedObjectIds: string[]; ports: EngineeringPort[];
}
export interface DesignConstraint {
  id: string;
  kind: 'must-preserve' | 'no-modify' | 'no-intrusion' | 'allow-modify' | 'avoid' | 'must-connect' | 'no-connect' | 'elevation' | 'note' | 'agent-discretion';
  objectIds: string[]; boundary?: XYZ[]; note: string; data?: Record<string, unknown>;
}
export interface EngineeringOperation {
  id: string; kind: OperationKind; targetIds: string[];
  scope: { boundary: XYZ[]; start?: number; end?: number; roadId?: string };
  expectedResult: string; objectKinds: EntityKind[]; parameters?: Record<string, unknown>;
}
export interface EngineeringReference {
  id: string; kind: 'svg' | 'image' | 'object' | 'preset' | 'task' | 'text' | 'map';
  source: { tool?: SourceTool; objectId?: string; taskId?: string; path?: string; description: string };
  file?: string; text?: string;
  sha256?: string; bytes?: number; mimeType?: string;
  embedded?: { mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; base64: string };
}
export interface EngineeringTask {
  protocol: typeof TASK_PROTOCOL; schemaVersion: typeof ENGINEERING_SCHEMA_VERSION;
  taskId: string; taskRevision: number; taskType: string; sourceTool: SourceTool; createdAt: string; taskName: string; description: string;
  base: MapIdentity; scope: EngineeringScope; operations: EngineeringOperation[]; constraints: DesignConstraint[]; references: EngineeringReference[];
  permissions: { objectIds: string[]; operations: OperationKind[]; allowNew: boolean };
  baseline: { objects: Record<string, string>; constraintsHash: string };
  rebindings: Array<{ at: string; previousBase: MapIdentity; previousTaskRevision: number; note: string; targetMap: Record<string, string> }>;
}
export interface EngineeringContext { schemaVersion: 1; sourceTool: SourceTool; base: MapIdentity; objects: EngineeringObject[]; presets: Record<string, unknown>; notes: string[] }
export interface EngineeringSnapshot extends EngineeringContext { }
export interface EngineeringChange {
  id: string; operationId: string; action: 'add' | 'update' | 'delete'; objectId: string; kind: EntityKind;
  beforeHash?: string; after?: EngineeringObject; originObjectIds: string[]; dependencies: string[]; note: string;
}
export interface EngineeringResult {
  protocol: typeof RESULT_PROTOCOL; schemaVersion: 1;
  resultId: string; taskId: string; taskRevision: number; sourceTool: SourceTool; createdAt: string; taskHash: string;
  base: MapIdentity;
  output: { mapId: string; mapVersion: string; mapHash: string; mapFile?: string; snapshotFile: string; designHash: string };
  summary: string; changes: EngineeringChange[]; preservedIds: string[]; unmetRequirements: string[]; questions: string[];
  validation: { passed: boolean; errors: string[]; warnings: string[] };
}
export interface EngineeringConflict { code: string; message: string; objectId?: string; rebindable: boolean }
export interface EngineeringReport { passed: boolean; errors: string[]; warnings: string[]; conflicts: EngineeringConflict[] }
export interface EngineeringBinding { task: EngineeringTask; context: EngineeringContext; appliedChangeIds: string[]; reviewBase?: MapIdentity }
export interface EngineeringReceipt { resultId: string; taskId: string; taskRevision: number; at: string; before: MapIdentity; after: MapIdentity; changes: EngineeringChange[] }
export interface EngineeringWorkspace { bindings: EngineeringBinding[]; results: EngineeringResult[]; receipts: EngineeringReceipt[] }
export interface EngineeringPackage { files: Record<string, string> }
export interface PackageManifest {
  protocol: 'driverschool.city-engineering.package'; schemaVersion: 1; kind: 'task' | 'result'; taskId: string; sourceTool: SourceTool; base: MapIdentity;
  files: Record<string, { sha256: string; bytes: number; encoding?: 'base64' }>;
}
