import { BMW_M4_2026_DIMENSIONS as dimensions } from '../VehicleDimensions';
import { SPORTS_COUPE_VISUAL_CONFIG, type VehicleVisualConfig } from './VehicleVisualConfig';

export const BMW_M4_FRONT_OVERHANG = .867;
export const BMW_M4_REAR_OVERHANG = 1.077;
export const BMW_M4_VISIBLE_ARCH_CLEARANCE = .040;

export const BMW_M4_2026_VISUAL_CONFIG: VehicleVisualConfig = {
  ...SPORTS_COUPE_VISUAL_CONFIG,
  name: '2026 BMW M4 Competition M xDrive', dimensions,
  collisionDimensions: { ...dimensions, centerOffsetZ: (BMW_M4_REAR_OVERHANG - BMW_M4_FRONT_OVERHANG) / 2 },
  vehicleWidth: dimensions.width, vehicleLength: dimensions.length,
  wheelBase: dimensions.wheelBase, trackWidth: dimensions.frontTrackWidth, wheelRadius: dimensions.wheelRadius,
  driverEyePosition: [-.39, 1.185, .30],
  instrumentCluster: { displayStyle: 'bmw-m-digital', maximumSpeedKmh: 330, maximumRPM: 8000,
    redlineRPM: 7200, needleResponse: 15, featureClass: 'advanced' },
  instrumentClusterTransform: { position: [-.388, .928, -.583], rotation: [-.12, 0, 0] },
  steeringWheelPosition: [-.39, .907, -.238], steeringColumnMountPosition: [-.39, .827, -.565],
  steeringWheelRotation: [-.24, 0, 0], steeringWheelRadius: .173, steeringWheelRimTubeRadius: .018,
  steeringWheelLockDegrees: 31 * 14.6 * 2,
  gearLeverPosition: [-.035, .485, -.02], gearLeverRotation: [-.10, 0, 0],
  dashboard: { position: [0, .775, -.75], dimensions: [1.62, .128, .37], tiltRadians: -.08 },
  cabin: { width: 1.62, dashboardTopY: .84, windshieldBottomY: .876, windshieldTopY: 1.343,
    windshieldBottomZ: -.970, windshieldTopZ: -.272, roofY: dimensions.height },
  body: { profile: 'sport-coupe', design: 'bmw-g82', groundClearance: .121, wheelArchClearance: BMW_M4_VISIBLE_ARCH_CLEARANCE,
    sillY: .183, hoodTopY: .913, hoodLength: 1.44, trunkDeckY: .923, trunkLength: .56,
    roofWidth: 1.34, roofLength: 1.37, roofCenterZ: .33,
    color: 0x16191e, trimColor: 0x0b0d10, interiorColor: 0x7e2b1b },
  windowGlass: { color: 0x233644, windshieldOpacity: .27, windowOpacity: .48 },
  parkingCamera: { surroundView: false },
  mirrorSystem: { left: true, right: true, interior: 'planar' },
  leftMirrorTransform: { position: [-.94, .938, -.70], mountPosition: [-.774, .877, -.72],
    rotation: [-.052, .26, 0], size: [.188, .094], housingDepth: .047 },
  rightMirrorTransform: { position: [.94, .938, -.70], mountPosition: [.774, .877, -.72],
    rotation: [-.043, -.44, 0], size: [.188, .094], housingDepth: .047 },
  centerMirrorTransform: { position: [0, 1.225, -.400], rotation: [.105, -.19, 0],
    size: [.223, .061], housingDepth: .026, reflection: 'planar' },
  exteriorLighting: { signature: 'authored-led', color: 0xf1f4fa, beamPattern: 'right-hand-traffic-led',
    low: { intensity: 480, distance: 90, angle: .60, targetY: -.31, targetZ: -40 },
    high: { intensity: 1050, distance: 165, angle: .26, targetY: .15, targetZ: -110 },
    penumbra: .72, decay: 1.22, retainLowBeamOnHigh: true, autoOffWithIgnition: true,
    turnColor: 0xff9b30, lowLensIntensity: .86, positionLensIntensity: .50,
    highLensIntensity: 1.28, turnLensIntensity: 2.4 },
  lampLayout: { frontHeight: .70, frontLateral: .62, frontIndicatorHeight: .70,
    rearTailHeight: .823, rearBrakeHeight: .796, rearIndicatorHeight: .805, rearReverseHeight: .783 },
  interiorAmbientLighting: { color: 0x4a83df, dayIntensity: .006, nightIntensity: .70,
    fadeResponse: 5, footwellIntensity: .024, backlightScale: .75 },
};
