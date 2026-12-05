import { createAudiRS72025PhysicsConfig } from './config/audiRS72025PhysicsConfig';
import { AUDI_RS7_2025_VISUAL_CONFIG } from './visual/AudiRS72025VisualConfig';
import { createMiata2026PhysicsConfig } from './config/miata2026PhysicsConfig';
import { createCadillacXT52027PhysicsConfig } from './config/cadillacXT52027PhysicsConfig';
import { CADILLAC_XT5_2027_VISUAL_CONFIG } from './visual/CadillacXT52027VisualConfig';
import { createBMWM42026PhysicsConfig } from './config/bmwM42026PhysicsConfig';
import { BMW_M4_2026_VISUAL_CONFIG } from './visual/BMWM42026VisualConfig';
import { MIATA_2026_VISUAL_CONFIG } from './visual/Miata2026VisualConfig';
import { MIATA_2026_AUDIO_PROFILE } from '../audio/Miata2026AudioProfile';
import { createHongqiH9PhysicsConfig } from './config/hongqiH9PhysicsConfig';
import { HONGQI_H9_VISUAL_CONFIG } from './visual/HongqiH9VisualConfig';
import { createMaybachS680PhysicsConfig } from './config/maybachS680PhysicsConfig';
import { createMagotanB9PhysicsConfig } from './config/magotanB9PhysicsConfig';
import { MAGOTAN_B9_VISUAL_CONFIG } from './visual/MagotanB9VisualConfig';
import { MAGOTAN_B9_AUDIO_PROFILE } from '../audio/MagotanB9AudioProfile';
import { createSylphy2026PhysicsConfig } from './config/sylphy2026PhysicsConfig';
import { SYLPHY_2026_VISUAL_CONFIG } from './visual/Sylphy2026VisualConfig';
import { SYLPHY_2026_AUDIO_PROFILE } from '../audio/Sylphy2026AudioProfile';
import { createTank500Hi4TPhysicsConfig } from './config/tank500Hi4TPhysicsConfig';
import { createQinPlusDmiPhysicsConfig } from './config/qinPlusDmiPhysicsConfig';
import { createDenzaZ9GTDmPhysicsConfig } from './config/denzaZ9GTDmPhysicsConfig';
import { DENZA_Z9GT_DM_VISUAL_CONFIG } from './visual/DenzaZ9GTDmVisualConfig';
import { DENZA_Z9GT_DM_AUDIO_PROFILE } from '../audio/DenzaZ9GTDmAudioProfile';
import { isEhsHybridConfig } from './config/EhsHybridConfig';
import { QIN_PLUS_DMI_VISUAL_CONFIG } from './visual/QinPlusVisualConfig';
import { QIN_PLUS_DMI_AUDIO_PROFILE } from '../audio/QinPlusAudioProfile';
import { isP2HybridConfig } from './config/P2HybridConfig';
import { TANK500_HI4T_VISUAL_CONFIG } from './visual/Tank500VisualConfig';
import { TANK500_HI4T_AUDIO_PROFILE } from '../audio/Tank500AudioProfile';
import { MAYBACH_S680_VISUAL_CONFIG } from './visual/MaybachS680VisualConfig';
import { MAYBACH_S680_AUDIO_PROFILE } from '../audio/MaybachS680AudioProfile';
import { createTeslaModel3PhysicsConfig } from './config/teslaModel3PhysicsConfig';
import { createTeslaModelYPhysicsConfig } from './config/teslaModelYPhysicsConfig';
import { createLiI9PhysicsConfig } from './config/liI9PhysicsConfig';
import { createJeskoAttackPhysicsConfig } from './config/jeskoAttackPhysicsConfig';
import { JESKO_ATTACK_VISUAL_CONFIG } from './visual/JeskoAttackVisualConfig';
import { JESKO_ATTACK_AUDIO_PROFILE } from '../audio/JeskoAttackAudioProfile';
import { createSU7MaxPhysicsConfig } from './config/su7MaxPhysicsConfig';
import { SU7_MAX_VISUAL_CONFIG } from './visual/su7MaxVisualConfig';
import { SU7_MAX_AUDIO_PROFILE } from '../audio/SU7MaxAudioProfile';
import { createGolfGTIPhysicsConfig } from './config/golfGTIPhysicsConfig';
import { GOLF_GTI_VISUAL_CONFIG } from './visual/golfGTIVisualConfig';
import { createTaycan4SPhysicsConfig } from './config/taycan4SPhysicsConfig';
import { TAYCAN_4S_VISUAL_CONFIG } from './visual/taycan4SVisualConfig';
import { createBMW530LiPhysicsConfig } from './config/bmw530LiPhysicsConfig';
import { BMW_530LI_VISUAL_CONFIG } from './visual/BMW530LiVisualConfig';
import { createMercedesE300LPhysicsConfig } from './config/mercedesE300LPhysicsConfig';
import { MERCEDES_E300L_VISUAL_CONFIG } from './visual/MercedesE300LVisualConfig';
import { isElectricConfig, type ElectricVehiclePhysicsConfig } from './config/ElectricVehiclePhysicsConfig';
import { TESLA_MODEL_3_VISUAL_CONFIG } from './visual/teslaModel3VisualConfig';
import { TESLA_MODEL_Y_VISUAL_CONFIG } from './visual/teslaModelYVisualConfig';
import { LI_I9_VISUAL_CONFIG } from './visual/liI9VisualConfig';
import { validateVehiclePlatformConfig } from './config/validateVehiclePlatformConfig';
import { AUDI_A6L_AUDIO_PROFILE, BMW_530LI_AUDIO_PROFILE, MERCEDES_EXECUTIVE_AUDIO_PROFILE, type VehicleAudioProfile } from '../audio/VehicleAudioProfile';
import type { VehicleAcousticProfile } from '../audio/VehicleAcousticProfile';
import { getVehicleAcousticProfile } from '../audio/profiles';
import { resolveVehicleCapabilities, type VehicleCapabilities, type VehicleFeatureDeclarations } from './VehicleCapabilities';
import {
  cloneVehiclePhysicsConfig,
  DEFAULT_VEHICLE_PHYSICS_CONFIG,
  SPORTS_COUPE_PHYSICS_CONFIG,
  createTest6ATVehiclePhysicsConfig,
  createTest7DCTVehiclePhysicsConfig,
  createCVTSedanPhysicsConfig,
  createExecutiveSedanPhysicsConfig,
  createRoadSUVPhysicsConfig,
  createFerrari458PhysicsConfig,
  type VehiclePhysicsConfig,
} from './config';
import {
  DEFAULT_SEDAN_VISUAL_CONFIG,
  SPORTS_COUPE_VISUAL_CONFIG,
  TEST_6AT_VISUAL_CONFIG,
  TEST_7DCT_VISUAL_CONFIG,
  CVT_SEDAN_VISUAL_CONFIG,
  EXECUTIVE_SEDAN_VISUAL_CONFIG,
  ROAD_SUV_VISUAL_CONFIG,
  type VehicleVisualConfig,
} from './visual/VehicleVisualConfig';
import { FERRARI_458_VISUAL_CONFIG } from './visual/Ferrari458VisualConfig';
import { withSuspensionStance } from './visual/VehicleVisualConfig';

export const VEHICLE_IDS = ['family-sedan', 'sport-coupe', 'test-6at-sedan', 'test-7dct-sedan', 'cvt-family-sedan',
  'executive-lwb-2t', 'road-suv-v6-8at', 'ferrari-458-italia', 'tesla-model-3-rwd', 'bmw-530li-g38', 'porsche-taycan-4s', 'volkswagen-golf-gti',
  'mercedes-e300l-v214', 'mercedes-maybach-s680-z223', 'xiaomi-su7-max-2026', 'koenigsegg-jesko-attack', 'tank-500-hi4-t', 'byd-qin-plus-dmi-210-2026', 'volkswagen-magotan-b9-2024', 'nissan-sylphy-2026', 'mazda-mx5-club-softtop-2026', 'tesla-model-y-long-range-awd-2027', 'li-i9-home-2026', 'hongqi-h9-qixiang-2025', 'bmw-m4-competition-xdrive-2026', 'cadillac-xt5-platinum-2027', 'denza-z9gt-dm-2026', 'audi-rs7-performance-2025'] as const;
export type VehicleId = (typeof VEHICLE_IDS)[number];
export type ICEVehicleId = Exclude<VehicleId, 'tesla-model-3-rwd' | 'tesla-model-y-long-range-awd-2027' | 'porsche-taycan-4s' | 'xiaomi-su7-max-2026' | 'li-i9-home-2026'>;
export type PlayerVehiclePhysicsConfig = VehiclePhysicsConfig | ElectricVehiclePhysicsConfig;

export type { VehicleCapabilities } from './VehicleCapabilities';

export interface VehicleDescriptor<C extends PlayerVehiclePhysicsConfig = PlayerVehiclePhysicsConfig> {
  /** Stable save/replay identifier. Never derive this from the display name. */
  readonly id: C extends VehiclePhysicsConfig ? ICEVehicleId : VehicleId;
  /** Schema/calibration revision for future replay compatibility checks. */
  readonly version: number;
  readonly displayName: string;
  readonly description: string;
  readonly capabilities: VehicleCapabilities;
  readonly physicsConfig: C;
  readonly visualConfig: VehicleVisualConfig;
  readonly audioProfile?: VehicleAudioProfile;
  readonly acousticProfile: VehicleAcousticProfile;
}

export type VehicleDefinition = VehicleDescriptor;
type AuthoredVehicleDescriptor = Omit<VehicleDescriptor, 'capabilities' | 'acousticProfile'> & { readonly capabilities: VehicleFeatureDeclarations };

export const DEFAULT_VEHICLE_ID: ICEVehicleId = 'family-sedan';

const FAMILY_SEDAN_DESCRIPTOR: AuthoredVehicleDescriptor = Object.freeze({
  id: 'family-sedan',
  version: 2,
  displayName: 'Haiteng S1 Driving School',
  description: '1.6 NA INLINE4 / 5MT / FWD。海腾 S1 驾校版：虚构家用轿车，动力温和、离合接合宽容、转向可预期，适合基础驾驶与驾校训练。',
  capabilities: Object.freeze({ cruiseControl: false }),
  physicsConfig: DEFAULT_VEHICLE_PHYSICS_CONFIG,
  visualConfig: DEFAULT_SEDAN_VISUAL_CONFIG,
});

const SPORTS_COUPE_DESCRIPTOR: AuthoredVehicleDescriptor = Object.freeze({
  id: 'sport-coupe',
  version: 2,
  displayName: 'GT 3.0 Turbo',
  description: '3.0T INLINE6 / 7MT / RWD，约 269 kW。低矮宽体 GT，宽扭矩输出、后轴 LSD、performance 轮胎和更硬的运动底盘，油门仍易于控制；现实原型未唯一确认。',
  capabilities: Object.freeze({ cruiseControl: true }),
  physicsConfig: SPORTS_COUPE_PHYSICS_CONFIG,
  visualConfig: SPORTS_COUPE_VISUAL_CONFIG,
});

const TEST_6AT_DESCRIPTOR: AuthoredVehicleDescriptor = Object.freeze({
  id: 'test-6at-sedan', version: 2, displayName: 'Mazda CX-4 2.0L 6AT',
  description: '2.0 NA INLINE4 / 6AT / FWD。线性自然吸气响应、平顺液力自动变速、低车身姿态、灵活转向与适度运动悬挂。以 CX-4 仪表为原型，保留游戏当前简化轿车车身和标定。',
  capabilities: Object.freeze({ cruiseControl: true }),
  physicsConfig: createTest6ATVehiclePhysicsConfig(),
  // Central-tachometer face with information wings; see VehicleVisualConfig.
  visualConfig: TEST_6AT_VISUAL_CONFIG,
});

const TEST_7DCT_DESCRIPTOR: AuthoredVehicleDescriptor = Object.freeze({
  id: 'test-7dct-sedan', version: 2, displayName: 'Volkswagen Sagitar 280TSI DSG',
  description: '1.4T INLINE4 / 7DCT / FWD，250 Nm 游戏标定。紧凑三厢轿车，低中转速涡轮响应有力、双离合换挡快、阻尼较紧致、制动响应直接；车身与参数沿用当前游戏实现。',
  capabilities: Object.freeze({ cruiseControl: true }),
  physicsConfig: createTest7DCTVehiclePhysicsConfig(),
  // Traditional twin-dial face with a monochrome centre display.
  visualConfig: TEST_7DCT_VISUAL_CONFIG,
});

const AUTHORED_VEHICLE_BY_ID: Readonly<Record<VehicleId, AuthoredVehicleDescriptor>> = Object.freeze({
  'audi-rs7-performance-2025': Object.freeze({ id: 'audi-rs7-performance-2025', version: 1,
    displayName: 'Audi RS 7 2025款 4.0T Sportback performance',
    description: '中国版 C8 · 纳多灰 · 4.0T V8 双涡轮 / 463 kW（630 PS）/ 850 N·m · 8速 tiptronic / quattro 全时四驱。21英寸十辐星刃轮圈、红色制动钳、钛灰饰件、伸缩尾翼、RS自适应空气悬架与平底方向盘双触屏座舱；未公开底盘参数为游戏估值，48V轻混和ACC未模拟。',
    capabilities: Object.freeze({ cruiseControl: true, advancedInstrument: true, navigation: true, laneDisplay: true,
      parkingRadar: true, parking360: true, tpms: true }),
    physicsConfig: createAudiRS72025PhysicsConfig(), visualConfig: AUDI_RS7_2025_VISUAL_CONFIG }),
  'denza-z9gt-dm-2026': Object.freeze({ id: 'denza-z9gt-dm-2026', version: 1,
    displayName: '腾势 Z9GT 2026款 DM 2.0T 易三方闪充尊荣型',
    description: '中国市场 2026款 易三方闪充尊荣型 · 2.0T 152 kW + 易三方三电机（前 200 kW / 后双 2×220 kW）AWD · 63.8 kWh 二代刀片闪充电池 / 50 L 油箱。5.195 m 峡湾绿猎装车身、车顶激光雷达、20 英寸轮圈、电动尾翼、云辇-A 双腔空悬与 ±10° 后轮转向；2026 款三辐运动方向盘、电子怀挡与三屏熔岩红座舱。',
    capabilities: Object.freeze({ cruiseControl: true, advancedInstrument: true, navigation: true, laneDisplay: true,
      parkingRadar: true, parking360: true, tpms: true }),
    physicsConfig: createDenzaZ9GTDmPhysicsConfig(), visualConfig: DENZA_Z9GT_DM_VISUAL_CONFIG,
    audioProfile: DENZA_Z9GT_DM_AUDIO_PROFILE }),
  'cadillac-xt5-platinum-2027': Object.freeze({ id: 'cadillac-xt5-platinum-2027', version: 1,
    displayName: '凯迪拉克 XT5 2027款 2.0T 铂金型',
    description: '中国市场五座 SUV · 2.0T 直列四缸 / 48V 轻混 / 9AT · 174 kW / 350 N·m。蜂鸟 MAX 底盘、21 英寸双色轮圈、垂直灯组和 33 英寸曲面座舱。舒适、四驱、运动、越野四种模式，支持拨片选挡。',
    capabilities: Object.freeze({ cruiseControl: true, advancedInstrument: true, navigation: true, laneDisplay: true,
      parkingRadar: true, parking360: true, tpms: true }),
    physicsConfig: createCadillacXT52027PhysicsConfig(), visualConfig: CADILLAC_XT5_2027_VISUAL_CONFIG }),
  'bmw-m4-competition-xdrive-2026': Object.freeze({ id: 'bmw-m4-competition-xdrive-2026', version: 1,
    displayName: 'BMW M4 Competition M xDrive (2026)',
    description: 'G82 LCI 双门四座 · 宝石青金属黑 · S58 3.0T INLINE6 双涡轮 · 390 kW / 650 N·m · M Steptronic 8AT / 后偏置 M xDrive AWD。19/20 英寸前后配轮组、碳纤维车顶、M 运动座舱。支持自动换挡及拨片选挡，含标准、运动和运动增强驾驶模式。',
    capabilities: Object.freeze({ cruiseControl: true, navigation: true, laneDisplay: true, parkingRadar: true, tpms: true }),
    physicsConfig: createBMWM42026PhysicsConfig(), visualConfig: BMW_M4_2026_VISUAL_CONFIG }),
  'hongqi-h9-qixiang-2025': Object.freeze({ id: 'hongqi-h9-qixiang-2025', version: 1,
    displayName: '红旗 H9 2025款 2.0T 两驱旗享豪华商务版',
    description: '中国市场五座版 · CA4GC20TD-38 2.0T INLINE4 / 48V 轻混 / 采埃孚 8AT / RWD · 185 kW / 380 N·m。前双叉臂、后梯形连杆，245/40 R20。提供标准、经济、运动及雪地模式，轻混及底盘未公开参数为游戏估值。',
    capabilities: Object.freeze({ cruiseControl: true, navigation: true, laneDisplay: true, parkingRadar: true, parking360: true, tpms: true }),
    physicsConfig: createHongqiH9PhysicsConfig(), visualConfig: HONGQI_H9_VISUAL_CONFIG }),
  'mazda-mx5-club-softtop-2026': Object.freeze({ id: 'mazda-mx5-club-softtop-2026', version: 1,
    displayName: '2026 Mazda MX-5 Miata Club Soft Top 6MT',
    description: '美规 ND 软顶双座 · 2.0 NA INLINE4 / 181 hp @ 7000 rpm / 205 N·m / 7500 rpm · 6MT / RWD / 机械非对称 LSD · Bilstein 双叉臂/多连杆底盘。停车按分号键手动解锁、折叠或复位黑色织物软顶；开篷风噪、阻力和座舱雨水联动。未公开标定为工程估值。',
    capabilities: Object.freeze({ cruiseControl: true, tpms: true }),
    physicsConfig: createMiata2026PhysicsConfig(), visualConfig: MIATA_2026_VISUAL_CONFIG, audioProfile: MIATA_2026_AUDIO_PROFILE }),
  'nissan-sylphy-2026': Object.freeze({ id: 'nissan-sylphy-2026', version: 1,
    displayName: 'Nissan Sylphy 1.6L CVT (2026 第十五代 旗舰版)',
    description: '2026 中国市场第十五代日产轩逸 1.6L CVT 旗舰版 · HR16DE 1.6 NA INLINE4 / CVT / FWD · 99 kW @ 6300 rpm · 159 N·m @ 4000 rpm。4.656 m 全新 V-Motion 3.0 车身、双 12.3 英寸一体式联屏与平底双辐方向盘座舱；XTRONIC CVT 连续速比、舒适取向麦弗逊前/扭力梁后悬架与 EPS；未公开底盘及传动参数采用工程估值。',
    capabilities: Object.freeze({ cruiseControl: true, advancedInstrument: true, navigation: true, laneDisplay: true, parkingRadar: true, parking360: true, tpms: true }),
    physicsConfig: createSylphy2026PhysicsConfig(), visualConfig: SYLPHY_2026_VISUAL_CONFIG, audioProfile: SYLPHY_2026_AUDIO_PROFILE }),
  'volkswagen-magotan-b9-2024': Object.freeze({ id:'volkswagen-magotan-b9-2024',version:1,
    displayName:'Volkswagen 迈腾 B9 380TSI (2024 至尊版)',
    description:'中国市场 B9 · EA888 DTJ 2.0T INLINE4 / 7DCT / FWD · 162 kW / 350 N·m · 前置前驱 / 7速湿式 DSG。4.990 m 三厢车身、独立三屏与电子怀挡座舱，舒适取向底盘、EPB / Auto Hold / 启停与现有车道辅助；未公开底盘和传动参数采用工程估值。',
    capabilities:Object.freeze({cruiseControl:true,advancedInstrument:true,navigation:true,laneDisplay:true,parkingRadar:true,parking360:true,tpms:true}),
    physicsConfig:createMagotanB9PhysicsConfig(),visualConfig:MAGOTAN_B9_VISUAL_CONFIG,audioProfile:MAGOTAN_B9_AUDIO_PROFILE }),
  'tank-500-hi4-t': Object.freeze({ id: 'tank-500-hi4-t', version: 1, displayName: 'Tank 500 Hi4-T',
    description: '2.0T 米勒循环 · P2单电机 · 纵置9HAT · 37.1 kWh · 机械四驱。EV / Hybrid / Sport / 保电 / 发电，2H / AWD / 4H / 4L。独立非承载式越野SUV标定；中央锁止为等比分配简化，无完整桥锁。',
    capabilities: Object.freeze({ cruiseControl: true, tpms: true, parkingRadar: true, parking360: true }),
    physicsConfig: createTank500Hi4TPhysicsConfig(), visualConfig: TANK500_HI4T_VISUAL_CONFIG,
    audioProfile: TANK500_HI4T_AUDIO_PROFILE }),
  'mercedes-maybach-s680-z223': Object.freeze({ id: 'mercedes-maybach-s680-z223', version: 1,
    displayName: 'Mercedes-Maybach S 680 4MATIC V12',
    description: 'Z223 · 6.0T V12 / 9AT / AWD · 5.980L 双涡轮 · 450 kW / 900 N·m · 9G-TRONIC · 31:69 全时四驱。独立长轴四座座舱、双拼车漆、AIRMATIC 真实空气悬架简化模型与 4.5° 后轮转向；Comfort / Sport / Maybach 三模式，旗舰静谧标定。',
    capabilities: Object.freeze({ cruiseControl: true, navigation: true, laneDisplay: true, parkingRadar: true, parking360: true, tpms: true }),
    physicsConfig: createMaybachS680PhysicsConfig(), visualConfig: MAYBACH_S680_VISUAL_CONFIG,
    audioProfile: MAYBACH_S680_AUDIO_PROFILE }),
  'koenigsegg-jesko-attack': Object.freeze({ id: 'koenigsegg-jesko-attack', version: 1, displayName: 'Koenigsegg Jesko Attack',
    description: '5.0T V8 · 5.0L flat-plane twin-turbo · 1280 hp / 1500 N·m 工程标定 · RWD · 独立 9LST 简化模型 · 主动前翼/大型双层尾翼，250/290 km/h 约 700/1000 kgf 下压力。',
    capabilities: Object.freeze({ advancedInstrument: true }), physicsConfig: createJeskoAttackPhysicsConfig(),
    visualConfig: JESKO_ATTACK_VISUAL_CONFIG, audioProfile: JESKO_ATTACK_AUDIO_PROFILE }),
  'xiaomi-su7-max-2026': Object.freeze({ id: 'xiaomi-su7-max-2026', version: 1, displayName: 'Xiaomi SU7 Max (2026)',
    description: '2026 新一代小米 SU7 Max · 前异步/后永磁双电机 AWD · 双轴单速 · 508 kW / 866 N·m · 101.7 kWh。独立工程标定，舒适/运动响应、空气悬架和 CDC 简化模型，专属水滴前灯、光环尾灯与电动尾翼。',
    capabilities: Object.freeze({ cruiseControl: true, advancedInstrument: true, navigation: true, laneDisplay: true, parkingRadar: true, parking360: true, tpms: true }),
    physicsConfig: createSU7MaxPhysicsConfig(), visualConfig: SU7_MAX_VISUAL_CONFIG, audioProfile:SU7_MAX_AUDIO_PROFILE }),
  'volkswagen-golf-gti': Object.freeze({ id: 'volkswagen-golf-gti', version: 1, displayName: 'Volkswagen Golf GTI',
    description: 'Mk8 内外饰 · 2.0T INLINE4 (L4) / 7DCT / FWD，350 Nm、约 175 kW 游戏标定，尺寸沿用现有平台。紧凑型 hot hatch，运动化底盘与前轴制动式 eDiff，轻快紧致、出弯前轴负担鲜明；Eco / Normal / Sport，非 Golf R。',
    capabilities: Object.freeze({ cruiseControl: true, navigation: true, laneDisplay: true, parkingRadar: true, tpms: true }),
    physicsConfig: createGolfGTIPhysicsConfig(), visualConfig: GOLF_GTI_VISUAL_CONFIG }),
  'porsche-taycan-4s': Object.freeze({ id: 'porsche-taycan-4s', version: 2, displayName: 'Porsche Taycan 4S',
    description: '2024 facelift · Performance Battery Plus · 105/97 kWh · dual PSM AWD. 前单速/后两速，380 kW 常规峰值，Launch Control 440 kW，四驾驶模式、空气悬架与自适应阻尼。',
    capabilities: Object.freeze({ cruiseControl: true, advancedInstrument: true, navigation: true, laneDisplay: true, parkingRadar: true, parking360: true, tpms: true }),
    physicsConfig: createTaycan4SPhysicsConfig(), visualConfig: TAYCAN_4S_VISUAL_CONFIG }),
  'bmw-530li-g38': Object.freeze({ id: 'bmw-530li-g38', version: 2, displayName: 'BMW 530Li',
    description: 'G38 LCI 中国长轴版 · 2.0T INLINE4 / 8AT / RWD。3.105 m 轴距行政轿车，350 Nm 游戏标定、舒适且受控的独立悬架，支持手动选挡、EPB、Auto Hold 和定速巡航。',
    capabilities: Object.freeze({ cruiseControl: true, navigation: true, laneDisplay: true, parkingRadar: true, parking360: true, tpms: true }), audioProfile: BMW_530LI_AUDIO_PROFILE,
    physicsConfig: createBMW530LiPhysicsConfig(), visualConfig: BMW_530LI_VISUAL_CONFIG }),
  'mercedes-e300l-v214': Object.freeze({ id: 'mercedes-e300l-v214', version: 2, displayName: 'Mercedes-Benz E 300 L',
    description: '2026 V214 中国长轴版 尊贵型 · 2.0T INLINE4 / 9AT / RWD。3.094 m 轴距豪华行政轿车，190 kW / 400 Nm 游戏标定，标准立标前脸、星徽尾灯与独立 MBUX Superscreen 座舱；舒适取向自适应阻尼，支持手动选挡、EPB、Auto Hold、定速巡航与车道辅助。',
    capabilities: Object.freeze({ cruiseControl: true, navigation: true, laneDisplay: true, parkingRadar: true, parking360: true, tpms: true }),
    audioProfile: MERCEDES_EXECUTIVE_AUDIO_PROFILE,
    physicsConfig: createMercedesE300LPhysicsConfig(), visualConfig: MERCEDES_E300L_VISUAL_CONFIG }),
  'ferrari-458-italia': Object.freeze({ id: 'ferrari-458-italia', version: 1, displayName: 'Ferrari 458 Italia',
    description: '4.5 NA V8 · 7DCT · mid-engine RWD. High-revving road supercar with rear-biased weight distribution, rapid yaw response, strong rear traction and aggressive dual-clutch shifting.',
    capabilities: Object.freeze({ cruiseControl: true }),
    physicsConfig: createFerrari458PhysicsConfig(), visualConfig: FERRARI_458_VISUAL_CONFIG }),
  'road-suv-v6-8at': Object.freeze({ id: 'road-suv-v6-8at', version: 2, displayName: 'Volkswagen Touareg 3.0 TSI 4MOTION',
    description: '3.0T V6 / 8AT / AWD，450 Nm、2100 kg 游戏标定。厚重公路 SUV，低中转速扭矩强、液力变速平顺；较长悬架行程、自适应阻尼、空气悬架和适时四驱带来稳重车身控制与松散路面牵引力。',
    capabilities: Object.freeze({ cruiseControl: true, tpms: true }),
    physicsConfig: createRoadSUVPhysicsConfig(), visualConfig: ROAD_SUV_VISUAL_CONFIG }),
  'executive-lwb-2t': Object.freeze({ id: 'executive-lwb-2t', version: 3, displayName: 'Audi A6L 45 TFSI quattro',
    description: '2.0T INLINE4 / 7DCT / AWD，370 Nm、3.025 m 轴距游戏标定。长轴行政轿车，低中转速扭矩平顺、高速转向稳定、车身动作克制，自适应阻尼偏舒适；当前实现为适时四驱。',
    capabilities: Object.freeze({ cruiseControl: true, navigation: true, laneDisplay: true, parkingRadar: true, parking360: true, tpms: true }),
    audioProfile: AUDI_A6L_AUDIO_PROFILE, physicsConfig: createExecutiveSedanPhysicsConfig(), visualConfig: EXECUTIVE_SEDAN_VISUAL_CONFIG }),
  'cvt-family-sedan': Object.freeze({ id: 'cvt-family-sedan', version: 2, displayName: 'Nissan Sylphy 2.0L CVT',
    description: '2.0 NA INLINE4 / CVT / FWD。舒适家用轿车，钢带无级变速平顺且无模拟挡位，转向轻柔、悬挂偏软、制动渐进；车身与参数沿用当前游戏实现。',
    capabilities: Object.freeze({ cruiseControl: true }),
    physicsConfig: createCVTSedanPhysicsConfig(), visualConfig: CVT_SEDAN_VISUAL_CONFIG }),
  'tesla-model-3-rwd': Object.freeze({ id: 'tesla-model-3-rwd', version: 3, displayName: 'Tesla Model 3 RWD',
    description: '单后轴永磁电机 / 固定减速器 / 60 kWh 可用电池游戏标定。低重心电动轿车，松电门回收、制动融合、无怠速蠕行；电机功率与能耗为模拟参数。',
    capabilities: Object.freeze({ cruiseControl: true, advancedInstrument: true, navigation: true, laneDisplay: true, parkingRadar: true, parking360: true, tpms: true }),
    physicsConfig: createTeslaModel3PhysicsConfig(), visualConfig: TESLA_MODEL_3_VISUAL_CONFIG }),
  'tesla-model-y-long-range-awd-2027': Object.freeze({ id: 'tesla-model-y-long-range-awd-2027', version: 1,
    displayName: '2027 Tesla Model Y 长续航全轮驱动版',
    description: '美规五座 Premium AWD · EPA 327 英里 · 前异步 / 后永磁双电机 · 双轴单速 · 19 英寸 Crossflow 轮毂。贯穿式前灯、反射式尾灯、全景玻璃车顶和 16 英寸中控。可用电量 78 kWh、双电机峰值与底盘参数采用模拟标定。',
    capabilities: Object.freeze({ cruiseControl: true, advancedInstrument: true, navigation: true, laneDisplay: true, parkingRadar: true, tpms: true }),
    physicsConfig: createTeslaModelYPhysicsConfig(), visualConfig: TESLA_MODEL_Y_VISUAL_CONFIG }),
  'li-i9-home-2026': Object.freeze({ id: 'li-i9-home-2026', version: 1,
    displayName: '理想 i9 Home（2026）',
    description: '六座纯电旗舰 SUV · 前异步 150 kW / 后永磁 250 kW · 800 V 平台 / 101 kWh · 21 英寸轮圈 / CLTC 705 km。游戏内模拟后轮转向、可调空气悬架及双电机动能回收。',
    capabilities: Object.freeze({ cruiseControl: true, advancedInstrument: true, navigation: true, laneDisplay: true, parkingRadar: true, tpms: true }),
    physicsConfig: createLiI9PhysicsConfig(), visualConfig: LI_I9_VISUAL_CONFIG }),
  'byd-qin-plus-dmi-210-2026': Object.freeze({ id: 'byd-qin-plus-dmi-210-2026', version: 1,
    displayName: 'BYD 秦PLUS DM-i 210KM (2026 进取型)',
    description: '中国市场2026年1月款 · 1.5L 74 kW / P1发电机 / P3 120 kW 210 Nm / 25.28 kWh 磷酸铁锂 · 前驱EHS串并联。独立能量管理、发动机直驱、保电和外接充电；未公开P1/齿比等采用工程估值。',
    capabilities: Object.freeze({ cruiseControl: true, advancedInstrument: true, navigation: true, parkingRadar: true, parking360: true, tpms: true }),
    physicsConfig: createQinPlusDmiPhysicsConfig(), visualConfig: QIN_PLUS_DMI_VISUAL_CONFIG,
    audioProfile: QIN_PLUS_DMI_AUDIO_PROFILE }),
  'family-sedan': FAMILY_SEDAN_DESCRIPTOR,
  'sport-coupe': SPORTS_COUPE_DESCRIPTOR,
  'test-6at-sedan': TEST_6AT_DESCRIPTOR,
  'test-7dct-sedan': TEST_7DCT_DESCRIPTOR,
});

const VEHICLE_BY_ID = Object.freeze(Object.fromEntries(VEHICLE_IDS.map(id => {
  const descriptor = AUTHORED_VEHICLE_BY_ID[id];
  const physicsConfig = { ...descriptor.physicsConfig,
    capabilities: { ...descriptor.physicsConfig.capabilities, ...descriptor.capabilities } };
  validateVehiclePlatformConfig(physicsConfig, descriptor.visualConfig);
  const capabilities = resolveVehicleCapabilities(physicsConfig, descriptor.visualConfig);
  const visualConfig = { ...descriptor.visualConfig,
    assetCache: capabilities.navigation && capabilities.laneDisplay,
    navigationDisplay: capabilities.navigation,
    automaticMirrorFold: capabilities.foldingMirrors ? descriptor.visualConfig.automaticMirrorFold : undefined,
    interiorAmbientLighting: capabilities.ambientLighting ? descriptor.visualConfig.interiorAmbientLighting : undefined,
    parkingCamera: capabilities.parkingCamera ? descriptor.visualConfig.parkingCamera : undefined };
  return [id, Object.freeze({ ...descriptor, physicsConfig, capabilities,
    acousticProfile: getVehicleAcousticProfile(id),
    visualConfig: withSuspensionStance(visualConfig, descriptor.physicsConfig.suspension) })];
}))) as Readonly<Record<VehicleId, VehicleDescriptor>>;

/** Ordered list used by a keyboard cycle command or a future garage UI. */
export const VEHICLE_CATALOG: readonly VehicleDescriptor[] = Object.freeze(
  VEHICLE_IDS.map((id) => VEHICLE_BY_ID[id]),
);

export function isVehicleId(value: string): value is VehicleId {
  return Object.prototype.hasOwnProperty.call(VEHICLE_BY_ID, value);
}

export function getVehicleDescriptor(id: ICEVehicleId): VehicleDescriptor<VehiclePhysicsConfig>;
export function getVehicleDescriptor(id: VehicleId): VehicleDescriptor;
export function getVehicleDescriptor(id: VehicleId): VehicleDescriptor {
  return VEHICLE_BY_ID[id];
}

export function getNextVehicleId(currentId: VehicleId): VehicleId {
  const currentIndex = VEHICLE_IDS.indexOf(currentId);
  return VEHICLE_IDS[(currentIndex + 1) % VEHICLE_IDS.length] ?? DEFAULT_VEHICLE_ID;
}

/**
 * Physics gets a detached copy for each spawned car.  Visual configs are
 * declarative and readonly, so renderers can safely share their descriptor.
 */
export function createVehiclePhysicsConfig(id: ICEVehicleId): VehiclePhysicsConfig;
export function createVehiclePhysicsConfig(id: 'tesla-model-3-rwd' | 'tesla-model-y-long-range-awd-2027'): ElectricVehiclePhysicsConfig;
export function createVehiclePhysicsConfig(id: 'porsche-taycan-4s'): ElectricVehiclePhysicsConfig;
export function createVehiclePhysicsConfig(id: 'xiaomi-su7-max-2026'): ElectricVehiclePhysicsConfig;
export function createVehiclePhysicsConfig(id: 'li-i9-home-2026'): ElectricVehiclePhysicsConfig;
export function createVehiclePhysicsConfig(id: VehicleId): PlayerVehiclePhysicsConfig;
export function createVehiclePhysicsConfig(id: VehicleId): PlayerVehiclePhysicsConfig {
  const descriptor = getVehicleDescriptor(id);
  if (isElectricConfig(descriptor.physicsConfig) || isEhsHybridConfig(descriptor.physicsConfig)) return structuredClone(descriptor.physicsConfig);
  return { ...cloneVehiclePhysicsConfig(descriptor.physicsConfig), capabilities: { ...descriptor.physicsConfig.capabilities } };
}

/** ICE regression fixtures retain their combustion-specific type. */
export const ICE_VEHICLE_CATALOG = VEHICLE_CATALOG.filter((v): v is VehicleDescriptor<VehiclePhysicsConfig> =>
  !isElectricConfig(v.physicsConfig) && !isP2HybridConfig(v.physicsConfig) && !isEhsHybridConfig(v.physicsConfig));
