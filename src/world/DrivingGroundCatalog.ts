import type { DrivingGround, DrivingGroundDescriptor } from './DrivingGround';
import { SpecialDrivingGround } from './special/SpecialDrivingGround';
import { PARKING_METADATA, ParkingGround } from './parking/ParkingGround';
import { MixedSurfaceGround } from './surface/MixedSurfaceGround';
import { DrivingTestTrack } from './DrivingTestTrack';
import { CircuitGround } from './circuit';
import { TsukubaGround } from './tsukuba/TsukubaGround';
import { MountainProvingGround } from './mountain/MountainProvingGround';
import { Subject2Ground } from './subject2';
import { Subject3Ground } from './subject3';
import { CityGround } from './city/CityGround';
import { CITY_EDITOR_STORAGE_KEY, loadCityMap } from './city/CityMapLoader';
import cityAlpha from './city/maps/city-alpha.json';
import cityTest from './city/maps/city-test.json';
import mountainRoad from './mountain-road/mountain-road.json';
import { cityMainRuntime, prepareCityMain } from './city/CityMainResource';
import type { CityResourceTiming, CityRuntimeData } from './city/CityRuntimeData';
import presetShowcase from './city/maps/preset-showcase.json';
import {releaseSimulationVisuals} from '../game/render/SimulationGroundVisuals';

export const DRIVING_GROUND_IDS = [
  'road-course',
  'mixed-surface-proving-ground',
  'subject-2-training-ground',
  'subject-3-shared-city-map',
  'simple-circuit',
  'tsukuba-tc2000',
  'mountain-proving-ground',
  'mountain-road',
  'city-alpha',
  'city-main',
  'city-test',
  'preset-showcase',
  'city-editor-map',
  'special-driving-conditions',
  PARKING_METADATA.id,
] as const;
export type DrivingGroundId = (typeof DRIVING_GROUND_IDS)[number];

export const DEFAULT_DRIVING_GROUND_ID: DrivingGroundId = 'road-course';

export interface RegisteredDrivingGroundDescriptor extends DrivingGroundDescriptor {
  readonly id: DrivingGroundId;
  readonly version: number;
}

const GROUND_BY_ID: Readonly<Record<DrivingGroundId, RegisteredDrivingGroundDescriptor>> =
  Object.freeze({
    'mountain-road': Object.freeze({ id: 'mountain-road', version: mountainRoad.version, navigation: true,
      displayName: '岚岭山路 · Mountain Road',
      description: '沿山脊与深沟展线的独立盘山公路，连接陡窄水泥旧路、碎石林场道与山间观景点。',
      create: (): DrivingGround => new CityGround(mountainRoad, {spawnId:new URLSearchParams(runtimeSearch()).get('spawn')??undefined}) }),
    'special-driving-conditions': Object.freeze({
      id:'special-driving-conditions',version:3,navigation:true,displayName:'复杂路况专项测试地图',
      description:'六区连通；S01–S10 / S13 三档难度，含无信号抢行与连续混合险情街道。',
      create:():DrivingGround=>new SpecialDrivingGround(),
    }),
    [PARKING_METADATA.id]: Object.freeze({
      ...PARKING_METADATA,
      create: (): DrivingGround => new ParkingGround(),
    }),
    'mixed-surface-proving-ground': Object.freeze({
      id: 'mixed-surface-proving-ground', version: 1,
      displayName: 'Mixed Surface Proving Ground · 混合路面试验场',
      description: '600 × 460 米独立试验场：九类路面、并排比较道、三档松软深度、冰面圆盘、雪地短环线与分离附着制动道。',
      create: (): DrivingGround => new MixedSurfaceGround(),
    }),
    'tsukuba-tc2000': Object.freeze({
      id: 'tsukuba-tc2000', version: 2, displayName: 'Tsukuba Circuit TC2000 · 筑波赛道',
      description: '现实筑波 TC2000 四轮路线：2,045 米顺时针闭环、S 弯、双发夹、80R、高速末弯与贯通维修道。',
      create: (): DrivingGround => new TsukubaGround(),
    }),
    'city-main': Object.freeze({ id: 'city-main', navigation: true, version: 22, displayName: '清江市 · City Main',
      description: '无缝城市与区域高速网，包含机场、山谷桥隧、服务区和移动区域加载。', create: (): DrivingGround => new CityGround(cityMainRuntime().map,{runtime:cityMainRuntime(),spawnId:typeof location==='undefined'?undefined:new URLSearchParams(location.search).get('regionalSpawn')??undefined}) }),
    'preset-showcase': Object.freeze({ id:'preset-showcase',version:presetShowcase.version,displayName:'道路设施体验场',
      description:'独立道路、匝道、路口和立交的道路设施体验场；高架端口配有地面接入坡道。',
      create:():DrivingGround=>new CityGround(presetShowcase,{spawnId:typeof location==='undefined'?undefined:new URLSearchParams(location.search).get('preset')??undefined}) }),
    'city-alpha': Object.freeze({ id: 'city-alpha', version: cityAlpha.version, displayName: '城市道路',
      description: '基于 City 城市道路系统的综合驾驶环境，包含主干道、住宅街区、老城弯路、商业区、高架与互通连接。', create: (): DrivingGround => new CityGround(cityAlpha) }),
    'city-test': Object.freeze({ id: 'city-test', version: cityTest.version, displayName: 'city-test',
      description: '根据新城市工程包生成的可驾驶地图，包含城市道路、双幅快速路、六处立交、桥隧与简化城市地标。',
      create: (): DrivingGround => new CityGround(cityTest, { spawnId: new URLSearchParams(runtimeSearch()).get('spawn') ?? undefined }) }),
    'city-editor-map': Object.freeze({ id: 'city-editor-map', version: 1, displayName: '自定义城市道路',
      description: '加载城市编辑器通过 Play 保存的地图；没有可用保存时使用城市道路。', create: (): DrivingGround => {
        try { const saved = typeof localStorage === 'undefined' ? null : localStorage.getItem(CITY_EDITOR_STORAGE_KEY); if (saved) return new CityGround(JSON.parse(saved)); }
        catch (error) { console.warn('Unable to load editor map; using City Alpha.', error); }
        return new CityGround(cityAlpha);
      } }),
    'mountain-proving-ground': Object.freeze({
      id: 'mountain-proving-ground', version: 1, displayName: '山地综合试验场',
      description: '山地连续环线，包含铺装、碎石、土路、渐进爬坡、山脊起伏、自然冲沟、长下坡与低附着湿土谷地。',
      create: (): DrivingGround => new MountainProvingGround({ shadows: true }),
    }),
    'road-course': Object.freeze({
      id: 'road-course',
      version: 2,
      displayName: '综合道路测试场',
      description: '长直道、连续弯道、坡道与停车区，适合综合驾驶和车辆测试。',
      create: (): DrivingGround => new DrivingTestTrack({ treeCount: 88, shadows: true }),
    }),
    'subject-2-training-ground': Object.freeze({
      id: 'subject-2-training-ground',
      version: 1,
      displayName: '科目二训练场',
      description: '候考、倒库、侧方、直角、S 弯、坡起与结束区的一条连续路线。',
      create: (): DrivingGround => new Subject2Ground({ shadows: true }),
    }),
    'subject-3-shared-city-map': Object.freeze({
      id: 'subject-3-shared-city-map',
      version: 1,
      displayName: '科目三道路训练',
      description: '面向道路驾驶流程的训练路网，包含两条长直主路、十字与丁字路口、信号灯、学校、公交站与商业区。',
      create: (): DrivingGround => new Subject3Ground({ shadows: true }),
    }),
    'simple-circuit': Object.freeze({
      id: 'simple-circuit',
      version: 3,
      displayName: '基础环形测试场',
      description: '宽阔主直道、少量流畅弯和一个明显制动弯，适合连续跑圈试车。',
      create: (): DrivingGround => new CircuitGround({ shadows: true }),
    }),
  });

export const DRIVING_GROUND_CATALOG: readonly RegisteredDrivingGroundDescriptor[] =
  Object.freeze(DRIVING_GROUND_IDS.map((id) => GROUND_BY_ID[id]));

export function isDrivingGroundId(value: string): value is DrivingGroundId {
  return Object.prototype.hasOwnProperty.call(GROUND_BY_ID, value);
}

export function getDrivingGroundDescriptor(
  id: DrivingGroundId,
): RegisteredDrivingGroundDescriptor {
  return GROUND_BY_ID[id];
}

/** Prepares only external resources. Synchronous grounds and their API remain unchanged. */
export async function prepareDrivingGround(id: DrivingGroundId, supplied?: CityRuntimeData,runtimeRole?:'simulation'|'visual'): Promise<CityResourceTiming | undefined> {
  return id === 'city-main' ? prepareCityMain(supplied,runtimeRole!=='simulation') : undefined;
}

export function createDrivingGround(id: DrivingGroundId, resourceTiming?: CityResourceTiming): DrivingGround {
  const descriptor = getDrivingGroundDescriptor(id);
  const ground = descriptor.create();
  if (ground instanceof CityGround) ground.resourceTiming = resourceTiming;
  // Keep authored route metadata and concrete methods, while the loading entry
  // owns the stable player-facing identity (including editor-map fallback).
  Object.defineProperty(ground, 'metadata', {
    value: Object.freeze({ ...ground.metadata, id: descriptor.id,
      displayName: descriptor.displayName, description: descriptor.description }),
  });
  return ground;
}

/** Async play entry; synchronous authoring/selftest APIs retain their exact output. */
export async function createDrivingGroundAsync(id: DrivingGroundId, timing?: CityResourceTiming,signal?:AbortSignal,runtimeRole?:'simulation'|'visual'): Promise<DrivingGround> {
  if(id==='special-driving-conditions')return new SpecialDrivingGround(runtimeRole!=='simulation');
  if (id === PARKING_METADATA.id) return new ParkingGround(runtimeRole !== 'simulation');
  if (id !== 'city-main') {
    if(runtimeRole&&['city-alpha','city-test','preset-showcase','city-editor-map','mountain-road'].includes(id)){
      let source:unknown=id==='mountain-road'?mountainRoad:id==='city-test'?cityTest:id==='preset-showcase'?presetShowcase:cityAlpha;
      if(id==='city-editor-map'&&typeof localStorage!=='undefined')try{const saved=localStorage.getItem(CITY_EDITOR_STORAGE_KEY);if(saved)source=loadCityMap(JSON.parse(saved));}catch(error){console.warn('Unable to load editor map; using City Alpha.',error);}
      const ground=new CityGround(source,{deferred:true,runtimeRole,spawnId:new URLSearchParams(runtimeSearch()).get(id==='city-test'||id==='mountain-road'?'spawn':'preset')??undefined});try{await ground.prepare(signal);}catch(error){ground.dispose();throw error;}const descriptor=getDrivingGroundDescriptor(id);Object.defineProperty(ground,'metadata',{value:Object.freeze({...ground.metadata,id,displayName:descriptor.displayName,description:descriptor.description})});return ground;
    }
    const ground=createDrivingGround(id,timing);if(runtimeRole==='simulation')releaseSimulationVisuals(ground);return ground;
  }
  const runtime = cityMainRuntime();
  const ground = new CityGround(runtime.map, { runtime, deferred: true,runtimeRole,
    spawnId: new URLSearchParams(runtimeSearch()).get('regionalSpawn') ?? undefined });
  ground.resourceTiming = timing;
  try { await ground.prepare(signal); } catch (error) { ground.dispose(); throw error; }
  const descriptor = getDrivingGroundDescriptor(id);
  Object.defineProperty(ground, 'metadata', {value: Object.freeze({...ground.metadata, id, displayName:descriptor.displayName, description:descriptor.description})});
  return ground;
}
function runtimeSearch():string {return (globalThis as unknown as {__driverSchoolRenderSearch?:string}).__driverSchoolRenderSearch??(typeof location==='undefined'?'':location.search);}

/** Existing URL shortcuts and saved IDs share the same catalog resolution. */
export function getInitialDrivingGroundId(storedId: string | null, search: string): DrivingGroundId {
  const params = new URLSearchParams(search);
  const ground = params.get('ground');
  if (ground && isDrivingGroundId(ground)) return ground;
  const city = params.get('city');
  if (city === 'editor') return 'city-editor-map';
  if (city === 'main' || city === 'city-main') return 'city-main';
  if (city === 'preset-showcase') return 'preset-showcase';
  return storedId !== null && isDrivingGroundId(storedId) ? storedId : DEFAULT_DRIVING_GROUND_ID;
}

export function getNextDrivingGroundId(currentId: DrivingGroundId): DrivingGroundId {
  const currentIndex = DRIVING_GROUND_IDS.indexOf(currentId);
  return DRIVING_GROUND_IDS[(currentIndex + 1) % DRIVING_GROUND_IDS.length]
    ?? DEFAULT_DRIVING_GROUND_ID;
}
