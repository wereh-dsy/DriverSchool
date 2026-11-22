/** Shared metre-scale envelope. +X right, +Y up, -Z forward; origin midway between axles. */
export interface VehicleDimensions {
  readonly length: number;
  readonly width: number;
  readonly height: number;
  readonly wheelBase: number;
  readonly frontTrackWidth: number;
  readonly rearTrackWidth: number;
  readonly wheelRadius: number;
  readonly wheelWidth: number;
  readonly frontWheelWidth?: number;
  readonly rearWheelWidth?: number;
}

/** China 2024 B9 380TSI 至尊版; 245/40 R19, effective loaded rolling radius. */
export const MAGOTAN_B9_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.990, width: 1.854, height: 1.487, wheelBase: 2.871,
  frontTrackWidth: 1.586, rearTrackWidth: 1.572, wheelRadius: .334, wheelWidth: .245,
});

/** Z223 V12, 20-inch 255/45 front and 285/40 rear touring tyres. */
export const MAYBACH_S680_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 5.469, width: 1.921, height: 1.510, wheelBase: 3.396,
  frontTrackWidth: 1.655, rearTrackWidth: 1.688, wheelRadius: .369,
  wheelWidth: .255, frontWheelWidth: .255, rearWheelWidth: .285,
});

/** 265/35 R20 front, 325/30 R21 rear. One .360 m effective rolling datum
 * is shared by the current four-wheel solver and visuals (free radii differ). */
export const JESKO_ATTACK_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.626, width: 2.030, height: 1.210, wheelBase: 2.700,
  frontTrackWidth: 1.670, rearTrackWidth: 1.680, wheelRadius: .360,
  wheelWidth: .325, frontWheelWidth: .265, rearWheelWidth: .325,
});

/** Mk7.5-inspired hot hatch envelope; simulation dimensions, body excludes mirrors. */
export const GOLF_GTI_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.268, width: 1.799, height: 1.442, wheelBase: 2.631,
  frontTrackWidth: 1.538, rearTrackWidth: 1.516, wheelRadius: .318, wheelWidth: .225,
});

/** China G38 LCI long-wheelbase saloon, 245/45 R18 road tyres. */
export const BMW_530LI_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 5.106, width: 1.868, height: 1.500, wheelBase: 3.105,
  frontTrackWidth: 1.605, rearTrackWidth: 1.630, wheelRadius: .339, wheelWidth: .245,
});

/**
 * 2026 Mercedes-Benz E 300 L (V214 China long wheelbase), 245/40 R20 front and
 * 275/35 R20 rear. One geometry datum shared by physics, arches, wheels and the
 * authored collision envelope; the rear axle carries the wider tyre.
 */
export const MERCEDES_E300L_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 5.092, width: 1.880, height: 1.493, wheelBase: 3.094,
  frontTrackWidth: 1.622, rearTrackWidth: 1.604,
  wheelRadius: .351, wheelWidth: .245, frontWheelWidth: .245, rearWheelWidth: .275,
});

/** Model 3 RWD (2024+), body width excludes mirrors. Tyre radius is a simulation datum. */
export const TESLA_MODEL_3_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.720, width: 1.850, height: 1.440, wheelBase: 2.875,
  frontTrackWidth: 1.584, rearTrackWidth: 1.584, wheelRadius: .335, wheelWidth: .235,
});

/** 2024 facelift Taycan saloon, 20-inch road tyre simulation datum. */
export const TAYCAN_4S_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.963, width: 1.966, height: 1.379, wheelBase: 2.900,
  frontTrackWidth: 1.710, rearTrackWidth: 1.694, wheelRadius: .350,
  wheelWidth: .285, frontWheelWidth: .245, rearWheelWidth: .285,
});

export const VEHICLE_WHEEL_IDS = ['frontLeft', 'frontRight', 'rearLeft', 'rearRight'] as const;
export type VehicleWheelId = typeof VEHICLE_WHEEL_IDS[number];
export interface LocalWheelPosition { readonly x: number; readonly y: number; readonly z: number }

export const FAMILY_SEDAN_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.5026, width: 1.8, height: 1.645,
  wheelBase: 2.7, frontTrackWidth: 1.55, rearTrackWidth: 1.54,
  wheelRadius: 0.315, wheelWidth: 0.215,
});

export const SPORT_COUPE_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.55, width: 1.88, height: 1.508,
  wheelBase: 2.64, frontTrackWidth: 1.6, rearTrackWidth: 1.62,
  wheelRadius: 0.335, wheelWidth: 0.255,
});

/** Independent automatic saloon envelopes, shared by physics and all visuals. */
export const FLOW_6AT_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.58, width: 1.795, height: 1.49, wheelBase: 2.7,
  frontTrackWidth: 1.555, rearTrackWidth: 1.555, wheelRadius: .318, wheelWidth: .215,
});
export const FORMAL_DCT_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.67, width: 1.8, height: 1.50, wheelBase: 2.73,
  frontTrackWidth: 1.54, rearTrackWidth: 1.535, wheelRadius: .316, wheelWidth: .205,
});
export const COMFORT_CVT_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.65, width: 1.82, height: 1.515, wheelBase: 2.71,
  frontTrackWidth: 1.585, rearTrackWidth: 1.585, wheelRadius: .316, wheelWidth: .215,
});

/** CG local +Z offset from the axle midpoint; frontWeightBias is the sole static mass truth. */
export function centerOfMassOffsetZ(dimensions: { wheelBase: number; frontWeightBias: number }): number {
  return dimensions.wheelBase * (0.5 - dimensions.frontWeightBias);
}

/** A wheel centre relative to the axle midpoint, not CG. Ground samples share its x/z. */
export function wheelLocalPosition(
  dimensions: Pick<VehicleDimensions, 'wheelBase' | 'frontTrackWidth' | 'rearTrackWidth'>
    & Partial<Pick<VehicleDimensions, 'wheelRadius'>>,
  id: VehicleWheelId,
): LocalWheelPosition {
  const front = id === 'frontLeft' || id === 'frontRight';
  const left = id === 'frontLeft' || id === 'rearLeft';
  return {
    x: (left ? -0.5 : 0.5) * (front ? dimensions.frontTrackWidth : dimensions.rearTrackWidth),
    y: dimensions.wheelRadius ?? 0,
    z: (front ? -0.5 : 0.5) * dimensions.wheelBase,
  };
}

export function localWheelPositions(
  dimensions: Parameters<typeof wheelLocalPosition>[0],
): Readonly<Record<VehicleWheelId, LocalWheelPosition>> {
  return {
    frontLeft: wheelLocalPosition(dimensions, 'frontLeft'),
    frontRight: wheelLocalPosition(dimensions, 'frontRight'),
    rearLeft: wheelLocalPosition(dimensions, 'rearLeft'),
    rearRight: wheelLocalPosition(dimensions, 'rearRight'),
  };
}

/** Long-wheelbase executive three-box saloon; all render/contact anchors share this. */
export const EXECUTIVE_LWB_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 5.05, width: 1.89, height: 1.50, wheelBase: 3.025,
  frontTrackWidth: 1.63, rearTrackWidth: 1.62, wheelRadius: .345, wheelWidth: .245,
});

/** Road SUV envelope shared by body, contact, camera and wheel anchors. */
export const ROAD_SUV_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.88, width: 1.985, height: 1.74, wheelBase: 2.895,
  frontTrackWidth: 1.67, rearTrackWidth: 1.67, wheelRadius: .376, wheelWidth: .255,
});

export const FERRARI_458_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.527, width: 1.937, height: 1.213, wheelBase: 2.65,
  frontTrackWidth: 1.672, rearTrackWidth: 1.606, wheelRadius: .337,
  wheelWidth: .235, frontWheelWidth: .235, rearWheelWidth: .295,
});
