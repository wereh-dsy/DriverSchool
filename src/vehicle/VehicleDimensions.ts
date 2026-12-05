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

/** China MY2025 RS 7 performance, standard 275/35 R21; effective loaded radius estimated. */
export const AUDI_RS7_2025_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 5.008, width: 1.951, height: 1.424, wheelBase: 2.930,
  frontTrackWidth: 1.668, rearTrackWidth: 1.650, wheelRadius: .354, wheelWidth: .275,
});

/** China-market MY27 XT5 Platinum on 265/45 R21, with estimated loaded rolling radius. */
export const CADILLAC_XT5_2027_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.888, width: 1.957, height: 1.688, wheelBase: 2.863,
  frontTrackWidth: 1.672, rearTrackWidth: 1.668, wheelRadius: .377, wheelWidth: .265,
});

/** China-market 2025 Hongqi H9, 245/40 R20 at both axles. Loaded rolling radius estimated. */
export const HONGQI_H9_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 5.137, width: 1.904, height: 1.498, wheelBase: 3.060,
  frontTrackWidth: 1.633, rearTrackWidth: 1.629, wheelRadius: .351, wheelWidth: .245,
});

/** China 2026 15th-Gen Nissan Sylphy 1.6L CVT Flagship; 205/60 R16, loaded rolling datum. */
export const SYLPHY_2026_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.656, width: 1.825, height: 1.448, wheelBase: 2.712,
  frontTrackWidth: 1.588, rearTrackWidth: 1.593, wheelRadius: .318, wheelWidth: .205,
});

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

/** G82 LCI M4 Competition M xDrive, with a common loaded rolling radius. */
export const BMW_M4_2026_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.801, width: 1.887, height: 1.398, wheelBase: 2.857,
  frontTrackWidth: 1.617, rearTrackWidth: 1.605, wheelRadius: .337,
  wheelWidth: .275, frontWheelWidth: .275, rearWheelWidth: .285,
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

/** US Model Y Premium 5-seat, 255/45 R19; loaded rolling radius is estimated. */
export const TESLA_MODEL_Y_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 4.790, width: 1.920, height: 1.624, wheelBase: 2.890,
  frontTrackWidth: 1.636, rearTrackWidth: 1.636, wheelRadius: .350, wheelWidth: .255,
});

/** China 2026 Li i9 Home with 265/45 R21 tyres and an estimated loaded rolling radius. */
export const LI_I9_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 5.225, width: 1.970, height: 1.752, wheelBase: 3.168,
  frontTrackWidth: 1.682, rearTrackWidth: 1.707, wheelRadius: .377, wheelWidth: .265,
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

/** 2026 US ND soft top; loaded radius estimated from 205/45 R17. */
export const MIATA_2026_DIMENSIONS: VehicleDimensions = Object.freeze({
  length: 3.915, width: 1.735, height: 1.235, wheelBase: 2.310,
  frontTrackWidth: 1.495, rearTrackWidth: 1.505, wheelRadius: .299, wheelWidth: .205,
});
