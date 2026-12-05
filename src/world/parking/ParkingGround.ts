import { Group, Vector2, Vector3, type Vector2Like } from 'three';
import { createStaticOBBCollider } from '../../vehicle/physics/CollisionSystem';
import type { DrivingGround } from '../DrivingGround';
import {
  SURFACE_MATERIALS, surfaceResponseAliases, type RoadSurfaceSample, type SurfaceReference, type SurfaceSupportHint,
} from '../SurfaceMaterial';
import {
  GARAGE, GARAGE_CEILING_Y, GARAGE_Y, PARKING_BOUNDS, PARKING_GROUND_ID, PARKING_GROUND_VERSION,
  PARKING_LOT, PARKING_SOLIDS, PARKING_SPACES, inParkingBounds, rampAt, rampGrade, rampHeight,
} from './ParkingLayout';
import { ParkingVisuals } from './ParkingVisuals';

export const PARKING_METADATA = Object.freeze({
  id: PARKING_GROUND_ID,
  version: PARKING_GROUND_VERSION,
  displayName: '自动泊车测试场',
  description: '露天与地下 B1 双层场地，含左右侧方、垂直和斜列车位，独立出入坡道及多种障碍场景。',
});

const ASPHALT = surfaceResponseAliases(SURFACE_MATERIALS.asphalt);
const CONCRETE = surfaceResponseAliases(SURFACE_MATERIALS.concrete);
const GRASS = surfaceResponseAliases(SURFACE_MATERIALS.grass);
const OUTDOORS: SurfaceReference = { surfaceId: 'parking-outdoor', kind: 'road' };
const BASEMENT: SurfaceReference = { surfaceId: 'parking-B1', kind: 'road' };
const ENTRY: SurfaceReference = { surfaceId: 'parking-entry-ramp', kind: 'road' };
const EXIT: SurfaceReference = { surfaceId: 'parking-exit-ramp', kind: 'road' };
const TERRAIN: SurfaceReference = { surfaceId: 'terrain', kind: 'terrain' };
const FORWARD = { x: 0, y: -1 };

export class ParkingGround implements DrivingGround {
  public readonly root = new Group();
  public readonly metadata = PARKING_METADATA;
  public readonly spawnPose = { position: new Vector3(-4, .04, 61), yawRadians: 0 };
  public readonly worldBounds = PARKING_BOUNDS;
  /** Authored ground truth for repeatable parking scenarios on either level. */
  public readonly parkingSpaces = PARKING_SPACES;
  public readonly colliders = [
    ...PARKING_SOLIDS.map(solid => createStaticOBBCollider({
      ...solid, minHeight: solid.y, maxHeight: solid.y + solid.height,
      type: solid.appearance === 'wall' || solid.appearance === 'pillar' ? 'wall' : 'obstacle',
    })),
    createStaticOBBCollider({
      id: 'B1-ceiling-slab', x: (GARAGE.minX + GARAGE.maxX) / 2, z: (GARAGE.minZ + GARAGE.maxZ) / 2,
      width: GARAGE.maxX - GARAGE.minX, length: GARAGE.maxZ - GARAGE.minZ,
      minHeight: GARAGE_CEILING_Y, maxHeight: 0, type: 'building',
    }),
  ];
  private readonly visuals?: ParkingVisuals;
  private referenceHeight = 0;

  public constructor(visuals = true) {
    this.root.name = PARKING_METADATA.displayName;
    if (visuals) this.visuals = new ParkingVisuals(this.root);
  }

  public setSurfaceReferenceHeight(height: number): void {
    this.referenceHeight = height;
    this.visuals?.setBelowDeck(height < GARAGE_Y + 1.4);
  }

  private isBasement(x: number, z: number, reference: number): boolean {
    return reference < GARAGE_Y / 2 && inParkingBounds(x, z, GARAGE);
  }

  public getRoadHeightAt(x: number, z: number): number {
    if (rampAt(x, z)) return rampHeight(z);
    return this.isBasement(x, z, this.referenceHeight) ? GARAGE_Y : 0;
  }

  public sampleRoadSurface(x: number, z: number, direction: Vector2Like = FORWARD): RoadSurfaceSample {
    return this.sample(x, z, this.referenceHeight, direction);
  }

  public sampleRoadSurfaceForSupport(x: number, z: number, hint: SurfaceSupportHint): RoadSurfaceSample {
    // At overlapping XZ coordinates the wheel prediction selects the slab;
    // across a ramp there is one continuous, physically reachable surface.
    return this.sample(x, z, hint.height, FORWARD);
  }

  private sample(x: number, z: number, referenceHeight: number, direction: Vector2Like): RoadSurfaceSample {
    const ramp = rampAt(x, z);
    const basement = this.isBasement(x, z, referenceHeight);
    const paved = inParkingBounds(x, z, PARKING_LOT);
    const slope = ramp ? rampGrade(z) : 0;
    return {
      ...(ramp || basement ? CONCRETE : paved ? ASPHALT : GRASS),
      height: ramp ? rampHeight(z) : basement ? GARAGE_Y : 0,
      reference: ramp ? ramp.id === 'entry' ? ENTRY : EXIT : basement ? BASEMENT : paved ? OUTDOORS : TERRAIN,
      referenceHeight,
      normal: new Vector3(0, 1, -slope).normalize(),
      gradient: new Vector2(0, slope),
      grade: slope * direction.y / (Math.hypot(direction.x, direction.y) || 1),
    };
  }

  public getRoadPitchAt(x: number, z: number, yaw: number): number {
    return rampAt(x, z) ? Math.atan(-Math.cos(yaw) * rampGrade(z)) : 0;
  }

  public dispose(): void {
    this.visuals?.dispose();
    this.root.removeFromParent();
    this.root.clear();
  }
}
