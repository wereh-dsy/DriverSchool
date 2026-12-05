import { TESLA_MODEL_Y_DIMENSIONS as dimensions } from '../VehicleDimensions';
import { TESLA_MODEL_3_VISUAL_CONFIG as model3 } from './teslaModel3VisualConfig';
import type { VehicleVisualConfig } from './VehicleVisualConfig';

/** US Premium five-seat cabin and 19-inch Crossflow wheels. */
export const TESLA_MODEL_Y_VISUAL_CONFIG: VehicleVisualConfig = {
  ...model3,
  name: '2027 Tesla Model Y Premium AWD',
  dimensions, collisionDimensions: dimensions,
  vehicleWidth: dimensions.width, vehicleLength: dimensions.length,
  wheelBase: dimensions.wheelBase, trackWidth: dimensions.frontTrackWidth, wheelRadius: dimensions.wheelRadius,
  // Nominal seated eye, aligned to the cushion, lower windshield and wheel.
  driverEyePosition: [-.405, 1.363, .410],
  steeringWheelPosition: [-.405, 1.032, -.223],
  steeringColumnMountPosition: [-.405, .927, -.527],
  instrumentCluster: { ...model3.instrumentCluster, maximumSpeedKmh: 201,
    evPowerBarScale: { dischargeKW: 334, regenKW: 100 }, evCenterBezelRadius: .011 },
  instrumentClusterTransform: { position: [.025, 1.105, -.462], rotation: [-.107, -.035, 0], scale: 1.008 },
  gearLeverPosition: [0, .675, .38],
  dashboard: { position: [0, .955, -.680], dimensions: [1.68, .125, .43], tiltRadians: 0 },
  cabin: { width: 1.70, dashboardTopY: 1.028, windshieldBottomY: 1.033, windshieldTopY: 1.554,
    windshieldBottomZ: -.980, windshieldTopZ: -.27, roofY: 1.624 },
  leftMirrorTransform: { ...model3.leftMirrorTransform,
    position: [-1.010, 1.050, -.716], mountPosition: [-.882, .988, -.743], size: [.187, .103], housingDepth: .076 },
  rightMirrorTransform: { ...model3.rightMirrorTransform,
    position: [1.010, 1.050, -.716], mountPosition: [.882, .988, -.743], size: [.187, .103], housingDepth: .076 },
  centerMirrorTransform: { position: [0, 1.418, -.419], rotation: [0, 0, 0],
    size: [.174, .044], housingDepth: .024, reflection: 'planar' },
  automaticMirrorFold: { angleRadians: 1.05, response: 5 },
  lampLayout: { frontHeight: .600, frontIndicatorHeight: .739, frontLateral: .65,
    rearTailHeight: .891, rearBrakeHeight: .907, rearIndicatorHeight: .829, rearReverseHeight: .769 },
  body: { ...model3.body, exterior: 'tesla-model-y', profile: 'suv',
    groundClearance: .167, wheelArchClearance: .074, sillY: .424, hoodTopY: 1.033, hoodLength: 1.354,
    trunkDeckY: .970, trunkLength: .216, roofWidth: 1.414, roofLength: 1.47, roofCenterZ: .485,
    color: 0x8ea9bb, trimColor: 0x24282e, interiorColor: 0x282a2d },
  windowGlass: { color: 0x354852, windshieldOpacity: .14, windowOpacity: .35 },
  exteriorLighting: { ...model3.exteriorLighting!, color: 0xf4f7ff },
  interiorAmbientLighting: { color: 0x95cfe2, dayIntensity: .045, nightIntensity: .46,
    fadeResponse: 5, footwellIntensity: .025, steeringBadge: 'tesla' },
};
