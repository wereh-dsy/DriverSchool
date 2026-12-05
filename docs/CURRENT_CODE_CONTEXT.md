# DriverGame 当前代码说明

更新日期：2026-11-06（同步 17 辆车、P2 插混、v494 地图与完整验证规则）。面向接手代码的开发者与 Chat；功能、标定和测试结果均以当前源码及实际运行结果为准。本文不是原厂车辆规格或完整仿真认证。历史 `*_REPORT.md` 和 `artifacts/` 报告保留为各轮实现记录；最新整理见 [一致性、性能与清理记录](RUNTIME_CLEANUP_2026-10-15.md)，早期修复见 [修复与验证记录](FIXES_2026-10-13.md)。

相关文档：[操作与启动](../README.md)、[代理约束](../AGENTS.md)、[审阅报告](CODE_REVIEW_2026-10-12.md)、[可复制的 Chat 指示文本](CHAT_HANDOFF.md)、[地图作者指南](../src/world/city/AGENT_GUIDE.md)。

运行时增补（2026-11-16）：静态世界已接入 Runtime V2 Phase 2 的空间簇、批处理、实例化与共享几何租约，见 [实现、数据与限制](RUNTIME_V2_PHASE2_2026-11-16.md)。下文车型/地图目录仍保留 11 月 6 日快照；当前批准地图为 v507，车辆目录已包含秦 PLUS 共 18 辆，以源码为准。

Runtime-First 增补（2026-11-17）：[Phase 2.1](RUNTIME_V2_PHASE21_2026-11-17.md) 增加精确顶点去重、位置/辅助属性双流、加载期唯一模型与共享代理准备、闲置 FIFO、增量页面填充，以及逐材质阴影预热。没有更换调度器、缩短 LOD/视距或修改物理。

Render Runtime 增补（2026-11-17）：[Phase 3](RUNTIME_V2_PHASE3_2026-11-17.md) 将静态绘制记录、矩阵及资源句柄接入 RenderWorld，专用 Worker 生成版本化多视图/阴影可见列表、LOD 和提交排序。统一 WebGL Render Graph 与资源驻留登记，Three Object3D 保留构建/动态场景/提交适配。完整 OffscreenCanvas 未迁移，融合透明/座舱顺序保留；性能改善须以有效激活窗口对照为准。

Independent Rendering 增补（2026-11-18）：[Phase 4](RUNTIME_V2_PHASE4_2026-11-18.md) 正式驾驶默认使用独立 Renderer Worker，拥有 OffscreenCanvas/WebGL2、RenderWorld、车辆/座舱/天气、镜面、Graph 和 GPU 资源。主线程通过版本化 Transferable 状态发布，保留120Hz物理、输入、音频、DOM及模拟合同。菜单展示在驾驶前释放主线程上下文；旧解析式训练场仍有加载期兼容构造。电池供电对照显示主线程 CPU 明显下降，但渲染/GPU 长尾尚未全面改善，详见报告的测量边界。

性能记录约定：每次标明 AC/电池/未知、电源计划、窗口激活状态、分辨率、DPR、画质、车辆、出生点和路线。历史未记录的电源不能补推为接电或断电；不同电源、失焦和遮挡限频数据不得直接用于因果结论。独立样本使用新渲染进程，避免前一页面延迟回收污染 Heap；不以强制 GC 清理结果。CPU 提交、GPU Query 时间线和实际呈现是不同测量。测试窗口不得置顶、锁定移动或自动恢复用户的最小化操作。

## 工程与入口

专项地图增补：[复杂路况专项测试地图](SPECIAL_DRIVING_CONDITIONS.md) 提供 `special-driving-conditions` 独立入口、六区连通道路、S01–S10 / S13 的 33 个配置、复用车辆平台的 AI、等效关节行人/两轮物理及地图专属面板。V3 包含无信号抢行、五段重复混合险情街道及统一路缘曲面；密集车流增补将 S13 违停提高到 30 辆，加入四处起步并入、三辆纵向对向车、两辆同向慢车（困难档累计 60 个参与者、同时上限 40），并为两轮车增加有间隙才通过的局部绕行。普通地图没有新增常驻交通；下文历史快照中“尚未实现 AI 交通/行人”不再适用于该专项地图。

- TypeScript strict、Three.js、Vite、pnpm；没有前端框架、后端服务或网络多人系统。
- `package.json`：Three.js `^0.180.0`、TypeScript `^5.9.2`、Vite `^7.1.7`，声明 `pnpm@11.19.0` 和 Node `^20.19.0 || >=22.12.0`。依赖版本范围不是锁文件中的精确解析版本。
- `src/main.ts`：`?editor=city` 动态导入 CityMapEditor，否则创建 DrivingGame；顶层有启动错误提示。
- 游戏：`pnpm start` / `pnpm dev`。编辑器：`start-editor.cmd` / `pnpm run editor`。已有构建：`start-game.cmd` 通过 PowerShell HTTP 服务运行 `dist/`，不应以 file:// 打开。
- `pnpm run build` 调用 Windows PowerShell checkpoint 脚本。`tsconfig.json` 检查 `src`；`scripts/*.ts` 不属于该工程类型检查范围，esbuild 打包也不能替代其类型检查。
- `vite.config.ts` 禁用整目录 publicDir 复制，只额外发布编辑器 Reload 所需 `city-alpha.json`；内置地图由目录导入，生产包不含地图 recipe/selftest 源码。开发预览工具通过 `/src/world/city/maps/...json` 读取作者数据。

## 更新链路与真实边界

```mermaid
flowchart TD
  Input[键盘 / 手柄] --> Unified[VehicleInputSystem / VehicleInputState]
  Unified --> Game[DrivingGame 固定步编排]
  Ground[DrivingGround 地面 / 碰撞 / 逻辑路网] --> Contact[VehicleContactSystem]
  Ground --> Shared[SharedVehicleData / LaneObservation]
  Shared --> Lateral[LDW / LKA / LCC]
  Game --> Cruise[CruiseControlController]
  Lateral --> Controls[受限转向和正常踏板请求]
  Cruise --> Controls
  Game --> Controls
  Controls --> Contact
  Contact --> Dynamics[VehicleDynamics 底盘 / 轮胎 / 悬架]
  Dynamics <--> Powertrain[Powertrain: ICE / EV / P2 PHEV]
  Dynamics --> Snapshot[VehicleRuntimeSnapshot]
  Snapshot --> Presentation[VehicleVisual / HUD / Audio / Haptics / Camera]
  Shared --> Presentation
```

物理固定步长 `1/120 s`，帧 dt 上限 0.1 s，累计步数上限 16，慢帧不无限追赶。SI 单位；`+X` 右、`+Y` 上、`-Z` 前。车速显示 km/h，地图 speedLimit 也用 km/h。地图 JSON/API 旋转用弧度，CLI `--rotation` 用度。

物理底盘以纵向/横向速度与偏航积分，结合四角轻量弹簧阻尼、四轮接触和静态 OBB 碰撞；不是完整六自由度刚体/飞行模型。碰撞修正属于接触系统，驾驶辅助不能直接改位置/速度。F3 屏蔽驾驶指令但不完全暂停物理，车辆仍可能滑行；圈速、巡航、车道控制和震动有各自暂停/取消门控。

## 模块地图与阅读起点

| 范围 | 主要入口/职责 | 修改时跟进 |
| --- | --- | --- |
| 游戏编排 | `src/game/DrivingGame.ts` | 输入消费、固定步、显示/附件、切车/切图、持久化和生命周期 |
| 车型平台 | `VehicleCatalog.ts`、`VehicleCapabilities.ts`、`config/validateVehiclePlatformConfig.ts` | 注册 ID、配置副本、已安装结构能力；不能按品牌硬编码物理 |
| 统一几何 | `vehicle/VehicleDimensions.ts`、`visual/VehicleVisualConfig.ts` | 轮距/轴距/外观/碰撞/镜面/驾驶眼位一致性 |
| 底盘与接触 | `physics/VehicleDynamics.ts`、`VehicleContactSystem.ts`、`WheelContact.ts`、`CollisionSystem.ts` | 实际路面、质量布局、轮胎力、轴荷、静态碰撞 |
| 轮胎与制动 | `WheelRotationSystem.ts`、`TyreGripModel.ts`、`TyreThermalPressureSystem.ts`、`BrakeSystem.ts`、`BrakeTorqueCoordinator.ts` | 轮速、联合滑移、压力刚度/滚阻、ABS 最终权限 |
| ICE | `powertrain/ICEPowertrain.ts` 与 `physics/{Engine,FuelSystem,Clutch,Turbocharger}.ts` | 点火序列、启停、传动、燃油质量和消耗 |
| EV | `powertrain/{ElectricPowertrain,ElectricDriveUnit,ElectricMotor,BatteryPack,Inverter,EVPowerCoordinator,EVThermalState,EVLaunchControl}.ts` | 共用电池预算、轴级输出、回收/制动融合和热降额 |
| 传动 | `transmission/TransmissionSystem.ts`、MT/AT/DCT/CVT 后端、`FixedReductionTransmission.ts`、`EVTwoSpeedTransmission.ts` | PRND 与机械挡位独立；驾驶员选挡脚刹联锁 |
| 驾驶功能 | `control/{CruiseControlController,LateralAssistController,LaneDepartureWarningController,LaneAssistState,ElectronicParkingBrake,AutoHoldController,TripComputer}.ts` | 能力、偏好、实时状态及命令仲裁 |
| 感知/显示数据 | `SharedVehicleData.ts`、`TPMSState.ts`、`world/navigation/LaneObservation.ts`、`ui/LocalRoadMap.ts` | 共享源、逻辑车道采样、地图瓦片缓存；显示皮肤不新增检测器 |
| 可视与加载 | `visual/{VehicleVisual,Cockpit,InstrumentCluster,VehicleExterior,VehicleAssetRegistry}.ts`、`VehicleLoadingLifecycle.ts` | 专用 BMW/Tesla/Taycan 显示、资源所有权、暖机与失败态 |
| 相机 | `camera/{DriverCamera,MirrorSystem,MirrorMath,InteriorMirror,ParkingCamera,WindshieldRain}.ts` | 眼位/物理镜面投影、渲染层、状态恢复、R 挡影像 |
| 输入/反馈/音频 | `input/`、`vehicle/feedback/`、`audio/` | 统一输入边沿、改键、标准手柄、震动节奏和合成音 |
| 世界 | `DrivingGround.ts` / `DrivingGroundCatalog.ts` | ground 生命周期、spawn、surface、colliders、roadNetwork、lapCourse |
| City/区域世界 | `world/city/`、`world/regional/` | 数据验证、路口路面、边链、标线/路牌、地形、视觉扇区加载 |
| 静态世界渲染 | `world/render/{WorldRenderClusters,StaticBatchBuilder,WorldRenderResources,WorldLODPolicy,WorldLODProxies}.ts` | Sector 所有权、空间剔除、合批/实例、HLOD、几何租约与增量释放；沿用 RuntimeCoordinator |
| 编辑与工具 | `editor/CityMapEditor.ts`、`CityEditorHistory.ts`、`city/MapAPI.ts`、`scripts/map-cli.ts` | 浏览器草稿、事务回滚、显式拓扑、导入导出/安全写入 |

上表中车辆局部文件均在 `src/vehicle/` 下。改具体系统时读取入口与调用者/配置/自测即可；除用户要求整体审阅外，不默认扫描全仓库。

## 当前目录

VehicleCatalog 的 17 辆正式车辆按以下顺序用于 F5；默认 `family-sedan`：

| ID | 显示名 | 已安装动力链 |
| --- | --- | --- |
| `family-sedan` | Haiteng S1 Driving School | 1.6 NA I4 / FWD / 5MT |
| `sport-coupe` | GT 3.0 Turbo | 3.0T I6 / RWD / 7MT / 后 LSD |
| `test-6at-sedan` | Mazda CX-4 2.0L 6AT | 2.0 NA I4 / FWD / 液力 6AT |
| `test-7dct-sedan` | Volkswagen Sagitar 280TSI DSG | 1.4T I4 / FWD / 7DCT |
| `cvt-family-sedan` | Nissan Sylphy 2.0L CVT | 2.0 NA I4 / FWD / CVT |
| `executive-lwb-2t` | Audi A6L 45 TFSI quattro | 2.0T I4 / 适时 AWD / 7DCT |
| `road-suv-v6-8at` | Volkswagen Touareg 3.0 TSI 4MOTION | 3.0T V6 / 适时 AWD / 8AT |
| `ferrari-458-italia` | Ferrari 458 Italia | 4.5 NA V8 / 中置 RWD / 7DCT / 后 LSD |
| `tesla-model-3-rwd` | Tesla Model 3 RWD | 单后轴 PSM / 固定减速 / 60 kWh 可用电池 |
| `bmw-530li-g38` | BMW 530Li | 2.0T I4 / RWD / 8AT |
| `porsche-taycan-4s` | Porsche Taycan 4S | 双 PSM AWD / 前单速后两速 / 105 总量、97 可用 kWh |
| `volkswagen-golf-gti` | Volkswagen Golf GTI | 2.0T L4 / FWD / 7DCT / 前轴制动式 eDiff |
| `mercedes-e300l-v214` | Mercedes-Benz E 300 L | 2.0T L4 / RWD / 9AT |
| `mercedes-maybach-s680-z223` | Mercedes-Maybach S 680 | 6.0T V12 / 全时 AWD / 9AT / 后轮转向 |
| `xiaomi-su7-max-2026` | Xiaomi SU7 Max (2026) | 双电机 AWD / 双轴单速 / 101.7 kWh |
| `koenigsegg-jesko-attack` | Koenigsegg Jesko Attack | 5.0T V8 / RWD / 9LST / 主动气动 |
| `tank-500-hi4-t` | Tank 500 Hi4-T | 2.0T + 单 P2 电机 / 机械四驱 / 9HAT / 37.1 kWh |

Golf 是连续大形 + UV 表面细节的车辆制作样板，详见 [Golf 实现与专项验证](GOLF_GTI_2026-10-14.md)。新车的仪表与四页中控借用 SharedVehicleData / TPMS；Volkswagen 徽标使用本地保存的现成 SVG，未迁移旧车皮肤。

Capabilities 从已安装配置/拓扑推导支持；用户偏好另存；运行中的 SET/CANCEL、介入/接管是第三层。现实名称是原型，游戏标定不是原厂数据。测试 AWD fixture 不进菜单。

DrivingGroundCatalog 有 11 个入口，默认 `road-course`：`road-course`、`mixed-surface-proving-ground`、`subject-2-training-ground`、`subject-3-shared-city-map`、`simple-circuit`、`tsukuba-tc2000`、`mountain-proving-ground`、`city-alpha`、`city-main`、`preset-showcase`、`city-editor-map`。科目二/三、赛道、山地与公路测试场保留各自手工实现；City 入口使用数据地图。自定义编辑器入口读取同源 localStorage，没有有效保存时回退 City Alpha。筑波含连续高程与维修道，混合路面场含逐轮附着、松软深度与分离附着制动带。

环形赛道当前布局 version 3：约 1,536 m、11.5 m 宽，远端回头弯半径 90 m（旧版 45 m），相邻左弯顶点移到 z=-90 以留出连接直道。铺装摩擦保持标准沥青 1.0。计时门总宽约 25.9 m，包含路肩/近侧缓冲区；圈时存储增加可选布局 revision，保留旧键但新版不混用旧成绩。详见 [赛道修复](CIRCUIT_FIXES_2026-10-13.md)。

### 必须区分的两份 City Main

| 使用者 | 文件 | 当前 version | 道路/路口/物件/路牌数 |
| --- | --- | --- | --- |
| 游戏菜单 `city-main`；CLI `regional-main` | `src/world/regional/regional-main.json` | 494 | 3290 / 306 / 7153 / 3399 |
| CLI `city-main-city` 或兼容的 `city-main` | `src/world/city/maps/city-main.json` | 11 | 623 / 155 / 2436 / 677 |

v494 修复两段 S26 主线缺段、西部 G65 出生点和延伸段决策牌，详见 [2026-11-05 修复](REVIEW_FIXES_2026-11-05.md)。下文 v493 历史扩展见 [2026-10-24 长距离高速与加载专项](HIGHWAY_EXTENSION_STREAMING_2026-10-24.md)：从 G17/G42 现有东侧终点增加约 32.34/30.40km 延伸，并由新 S32 联络高速连接（11.64km）；静态覆盖 71/75/25 个 500m sector，新增 4 个互通/出口。轻量海岸和水面 tile 复用现有地形/Worker 生命周期。10 组速度/方向加载焦点测试、370 处道路 seam、实际地形共享边及长距离导航通过；最大冷准备单步约 218.9ms、F10 绘制 29.1–89.3ms 和 CPU/远景缓存增长仍需留意。本轮只更新 Browser dist，外部正式 EXE 保持 v492。

匝道修复基线见 [2026-10-24 结构收尾与发布记录](FINAL_RAMP_CLEANUP_2026-10-24.md)：复用 v491 的 246 PASS，仅修复剩余 9 条并回归邻近道路及中央立交，累计 255 PASS，剩余 P0 / P1 / P2 均为 0。66 个接口及 9 个全匝道回放通过；未重跑全图审计。中央立交 8 条完整记录保持已修复基线；南立交一条既有 PASS 道路仅经授权调整桥墩间距 45→46m，其几何不变。南北快速路两处隧道 `structure.enclosure.branchOpenings` 显式引用支路，可视墙及碰撞墙共享开口；导流线按需启用 `gore.clipToPavement`。

两文件 id 都是 `city-main`，不是相互替换的同一数据。数量是本次盘点快照。`city-alpha.json` 为 43 道路/12 路口/288 物件；`preset-showcase.json` 为 133 道路/7 路口/15 物件。菜单区域地图包含保留城市、高速网络、机场、服务区、桥隧、近/中/远视觉调度和行进方向预加载。

标牌整理见 [2026-10-16 记录](ROAD_SIGNS_2026-10-16.md)：大型指路牌按同向阅读间距调整；限速与导向小牌复用既有流式、缓存和碰撞系统，限速取道路已有值。`scripts/optimize-road-signs.mjs` 默认预览，`--apply` 只改标牌数据；核心包含新增排布/限速/导向回归。

区域地图验证/修改可用 `pnpm map validate regional-main` 或完整路径；旧 `city-main` 别名会打印 city-only 提示，保持旧工具兼容。区域出生点通过 `regionalSpawn` 选择，调试通过 `regionalDebug=1`。`?city=preset-showcase&preset=<id>` 指向设施样本入口；边链和出口护栏已修复，具体验证结果见修复记录。

预设目录当前为 34 项：31 生产项和 3 兼容街区项。原 V1 的 16 项以外，已有 BackbonePresets、CompactInterchangePresets、隧道/下穿、侧接入、主辅路和渠化路口。PRESET_CATALOG.md 的原始尺寸表及 showcase 的 16 样本只覆盖 V1 子集。旧 V3 generator 默认拒绝覆盖当前城市，需 `--out <独立文件>` 或明确 `--revision-v3`；不是当前 V5/区域图的重建入口。

## 主要已实现功能与不可混淆的边界

**动力、制动与悬架。** ICEPowertrain 拥有燃油起动/熄火/自动启停；电驱不要求 Engine/FuelSystem/Clutch。ElectricPowertrain 提供前/后轴输出、真实电机回收、反射转子惯量和电量/能耗。双电机共用 BatteryPack，经功率协调器限制机械/端口功率与效率损失/辅助功率；SOC、低温、高温影响能力。Taycan 有四驾驶模式和受时间/能量/温度/SOC/冷却条件限制的 Launch Control。其后两速模型是扭矩退让与连续变比过渡，不是完整齿轮啮合机构。

BrakeTorqueCoordinator 对脚刹/hold/巡航/ESC/eDiff/动态 EPB 合并服务制动，ABS 保留最终权限；EV 回收也受同一步 ABS 限制，剩余需求走液压制动。AT 蠕行来自变矩器，DCT 来自离合滑差，EV 蠕行/松电门保持来自配置。A6L/Touareg/BMW 配置燃油 Start-Stop；这与人工 ignition off 不同。Tesla/Taycan 没有燃油启停。Air suspension 改真实 rest geometry，adaptive damping 改已有阻尼；悬架 camber/toe、anti-dive/anti-squat 为轴级线性标定，不是连杆求解。

**轮胎与 TPMS。** 四轮轮速与联合滑移、法向载荷、路面材质/湿度决定轮胎力；胎宽不是摩擦倍率。TyreThermalPressureSystem 在 120 Hz 积累滑移/滚动做功，在 20 Hz 积分热状态；固定空气量/体积，用绝对压力和温度推导表压。压力修正滚阻与刚度，不建立胎温峰值抓地曲线。TPMSSensor 2 Hz 采样、按时间滤波、1 kPa 分辨率，告警源自未滤波物理状态。没有磨损、漏气、爆胎或水滑模型。

**Cruise 与车道辅助。** Cruise 是实时 SET/CANCEL，走正常油门和服务制动，不是 ACC。A6L/Touareg/BMW/Tesla/Taycan/Golf 安装 lateralAssist。SharedVehicleData 在 5 Hz 做局部查询、30 Hz 更新逻辑车道几何；120 Hz 控制器消费缓存。LKA 在临近边界时纠偏，LCC 有 request、override、lane-change override、reacquire；约 50 km/h 起可用，LCC 配置上限 180 km/h。路口、歧义、低置信度、缺失车道和菜单状态抑制介入。没有相机/视觉神经网络感知。

`LaneAssistState` 统一运行时 OFF/LDW/LKA/LCC 权限与请求，`applyTo` 将模式送到现有 `LateralAssistController`。Y 跳过不支持或被 F3 持久偏好禁用的模式；OFF/LDW 不产生转向，LCC 选择实际请求居中。G/F3 SET/CANCEL 修改同一模式；打开菜单取消居中，复位/主动断电回 OFF。初次加载支持且允许 LKA 的车型默认 LKA 待命。能力、持久偏好、运行模式与实际介入仍分层，选择 LCC 不代表条件已满足；I 仍只点火。

**显示与相机。** 显示皮肤只借用 SharedVehicleData、powertrain snapshot 和 TPMS；BMW/Tesla/Taycan 的专用绘制不拥有物理拓扑。区域高速网现已支持地图选点、A* 路线规划与 5 Hz 行驶引导，游戏级 NavigationController 的状态经 SharedVehicleData 同步到车机与配套仪表。F10 展开地图时暂停仿真；沉浸模式隐藏独立导航 UI。其他地图保留原有行为，详见 [导航说明](NAVIGATION.md)。八区 proximity、HUD 后方五区提示与后方/俯视影像是不同输出；没有自动泊车/避障制动。真实左右镜采用 DriverEye 反射、物理镜面 aperture 和斜裁剪；支持的中央内镜可显示后舱，俯视 360 是简化场景相机，不是四相机拼接。

运行时镜面由 `AdaptiveMirrorRendering` 选择视图：可见实体镜面逐帧渲染，只跳过视野外的非关键视图；转头、转向灯、转向输入、泊车/R/P、匝道/路口和车道辅助状态保留关键渲染。右上角独立视图仅在绝对车速低于 30 km/h 或 R 挡显示，不因高速转头/转向灯恢复。缓存纹理随移动镜面重定位，不修改物理眼位或镜面几何。

区域 City 地图的浏览器视觉 streaming 使用原生模块 Worker 编译既有道路、地形和中景道路条带，通过 typed-array transfer 交付主线程；逻辑路网、物理路面与碰撞体常驻。主线程按约 3 ms/最多两步的软预算分阶段发布，单个纹理上传等原子步骤仍可能超预算。远景地形按空间分组追加缓冲，避免每次推进永久增加 Mesh。首次进入/地图切换等待当前近景完成，之后移动 streaming 不暂停物理；编辑器和 Node 验证保持原同步路径。

扇区现在先完成异步 shader 预热再可见，切图/取消时延迟释放预热借用的资源；路牌绘制与上传分开推进，支架按共享几何/材质合批。EnvironmentVisual 按视觉节点增删维护材质与灯位，避免每次发布全图重扫和湿路面重复变暗。区域选择签名包含实际 sector key，跨扇区不会被 100 m 缓存桶漏掉；Worker 近景请求可提优先级并避免重复在途任务。ContactSystem 常规无碰撞步减少两次完整 snapshot，碰撞后仍重采样/同步支撑。

静态扇区按包围球与主相机/实际镜面相机视锥并集筛选可见性，雾判断使用相机空间深度；近 400 m 边界保留阴影与泊车资源，非雾材质和调试视角保留。该筛选不卸载逻辑路网、物理路面或碰撞体。混合路面地图登记湿路/标线材质，复用统一环境系统。

Phase 2 在 Sector 发布前按 500m 空间单元和垂向边界合批兼容静态几何、按空间单元实例化共享模型，最终边界交给 `WorldRenderClusters` 联合剔除；动态灯头、透明和自定义绘制对象保持独立。`WorldRenderResources` 租用不可变几何，闲置目标 12MiB，受 Coordinator 增量淘汰；活跃资源不计入闲置上限。远景页面接入同一索引和租约，按 2km 空间桶追加约 1MiB 页面。模型代理在准备阶段生成，道路安全几何不简化。镜面保留并恢复主视图阴影失效状态；没有另建静态阴影缓存或改换渲染后端。性能取舍、测量条件和未验证项见增补报告，不能据 Draw Calls 下降推断 GPU 时间或内存同步下降。

混合路面 V1 的 SurfaceProfile / SurfaceInteraction 复用四轮接触和联合滑移预算，松软地面附加阻力反向于实际接触速度；不变形、不永久陷车。加速测试与被动诊断、两秒轨迹预测均为可选工具，未开启时不记录常驻遥测。Taycan 的 UI/shift/input 选挡统一经 Powertrain 同步所有轴，保留脚刹/速度/方向安全门。详见 [路面](SURFACE_INTERACTION_V1.md) 与 [动力修复](PERFORMANCE_TCS_2026-10-15.md)。

**资源、状态与持久化。** VehicleAssetRegistry 共享不可变几何/静态纹理，实例克隆可变材质、保留独立轮子/显示/状态。VehicleLoadingLifecycle 分帧准备→实例→动态状态→纹理/shader/镜面预热→Ready；未 Ready 时抑制输入/物理。Trip 距离按速度绝对值乘 dt，倒车/滑行计入；FuelSystem 提供实际燃油增量。ODO、Trip A/B、燃油/SOC 按车型每约 10 仿真秒及生命周期保存到 localStorage；纯电能量累计在 ElectricPowertrain 中，不能承诺它与 Trip A/B 同步持久化。所有浏览器保存都按 origin 隔离，存储不可用时降级。

**地图与编辑器。** CityMap schema 2 保留道路/路口/物件、显式 XYZ endpoint links、端口、出生点；现有扩展含 roadNames、signs、regional、高速 transition、围护与不规则路口。渲染扇区可以卸载，逻辑路网/地面索引/碰撞常驻。上下层按 support reference height 区分，投影相交不会自动联通。地面道路 Y 可为 `elevation` 非零平台，不再一律为 0。生产预设展开为普通编辑元素；复杂设施优先用现有预设。GUI 草稿/导出不覆盖源码文件，Play 存同源地图。桥隧是程序化简化几何/碰撞/照明，不是工程 CAD/通用地形开挖。服务区 `fuel`/`charging` 仅为设施元数据。

2026-11-02 新增通用 P2 插混与 `tank-500-hi4-t`：单 P2 电机位于 K0 解耦离合器后、9HAT 前，复用 Engine/FuelSystem/电池电机组件；独立能量管理、AC/DC 充电、同一步 ABS 回收和机械分动的等效模型。原厂目标版本齿比尚未确认，中央/桥锁与整体后桥有明确简化；详见 [架构、参数与专项](TANK500_HI4T.md)。

仍未实现：AI 交通、行人、考试评分、比赛多人、ACC/BSD、完整六自由度或车辆损伤、轮胎损伤/磨损/水滑。不要根据旧报告再建议“首次引入 EV/LKA/胎压”，也不要因为已有能力字段就推断未实现功能已存在。

## 验证入口

| 修改范围 | 已有检查入口 |
| --- | --- |
| 类型/常规核心 | `pnpm run typecheck`、`pnpm run selftest` |
| 新增整合回归 | `pnpm run selftest:systems`：平台/EV V2/TPMS/HMI/加载/车道与实际转向/区域高速；不改 artifacts 基线 |
| 近期新增整合 | 同一 systems 入口另含 Golf、TCS/牵引性能、路面、加速计时/被动诊断与轨迹预测，另包含近期车型整合 |
| 镜面/流式生命周期 | `scripts/run-runtime-rendering-selftests.ts`，核心也包含实际 Worker 调度/预热与延迟释放回归 |
| 目录/场地/车辆体验 | `pnpm run selftest:vehicles`、`selftest:grounds`、`selftest:experience` |
| 平台资源与共享显示 | `scripts/run-vehicle-platform-foundation-selftests.ts` |
| EV / EV V2 | `scripts/run-electric-selftests.ts`、`run-ev-platform-v2-selftests.ts` |
| 胎热/胎压/TPMS | `scripts/run-tyre-thermal-pressure-selftests.ts` |
| BMW / Tesla / Taycan | `scripts/run-bmw-530li-selftest.ts`、`run-bmw-530li-front-cabin-selftest.ts`、`run-tesla-experience-selftests.ts`、`run-taycan-hmi-selftests.ts` |
| 输入快捷键/加载 | `scripts/run-assist-shortcut-selftests.ts`、`run-vehicle-loading-selftests.ts` |
| 车道观测/控制/LDW | `scripts/run-lateral-assist-selftests.ts`、`run-adas-controller-selftests.ts` |
| 传动需求回归 | `scripts/run-transmission-demand-selftests.ts`、`transmission-review.validation.ts` |
| 地图 API/生产预设 | `pnpm map validate <实际文件>`、`pnpm map validate-presets`、`node scripts/validate-city-toolchain.mjs` |
| 区域/高速 | `node scripts/test-regional-world.mjs`、`node scripts/test-highway-system.mjs`、`node scripts/validate-regional-double-c.mjs` |
| 正常可玩交付 | 相关专项、所需系统/车辆回归 → `pnpm run build`；桌面交付另运行 `pnpm run desktop:package` 及正式 EXE smoke |

独立 TS runner 一般通过项目已有 esbuild 打包后运行，例如：

```powershell
pnpm exec esbuild scripts/run-vehicle-loading-selftests.ts --bundle --platform=node --format=esm --outfile=.tmp-vehicle-loading-selftests.mjs
node .tmp-vehicle-loading-selftests.mjs
```

部分 runner 会改写 `artifacts/` 下的历史 JSON 结果；先读脚本，整体审阅可用忽略目录中的临时 runner 直接调用现有自测函数，把新结果保留在本次审阅记录中。不要误运行生成/升级地图的脚本来“验证”，不要静默覆盖地图或历史基线。旧 City V3/V4/V5 检查面向对应版本，不应盲目要求所有历史版本同时成立。

`build` 记录源码指纹→typecheck→完整核心 selftest→暂存 Vite 产物→校验指纹→资源复制→原子替换 `dist/index.html`。只有用户明确授权才能传入 `-BasicValidation`；不能跳过失败检查或把轻量构建写成完整通过。P2、迈巴赫、SU7、Golf 车门和坦克 HMI 的近期专项通过 `RecentVehicleSystems.selftest.ts` 同时纳入核心及 systems，默认不改写历史报告。

`desktop:package` 内含一次完整 Browser 构建、desktop 构建及完整 Windows 包发布。项目内 `release/` 仅为中间目录，正式入口为 `D:\DriverSchoolRelease\DriverSchool-win32-x64\DriverSchool.exe`；整目录替换并保留 runtime/resources，不单拷 EXE、不改 ACL、不关闭 Electron sandbox/Defender/SmartScreen。最终同时确认 dist、外部包及正式 EXE 的基本启动 smoke。

`node scripts/clean-generated.mjs` 预览，`pnpm run clean:generated` 执行清理。仅清理可重新生成的旧暂存目录、临时 bundle/log、过期发布资源和误复制的地图源码；递归确认当前与 last-good 入口的 JS/CSS/Worker/动态编辑器依赖，保留最近两份暂存构建。历史 artifacts、生成器源码、作者地图与附件保留；旧标签页清理后应刷新。

2026-10-13 修复后实测：正常 build（类型检查 + 66 组核心 + 正式发布）通过，18 组 systems 及车辆体验/巡航专项通过。三份地图 CLI validate 均 0 errors；保留端口/独立网络警告与打包体积提示，详见修复记录。这是该次源码快照的结果，后续修改仍需重验。

## 交付与后续指导约束

只改用户授权范围；保留现有行为、稳定 ID、存储兼容与物理/显示/输入/编排分层。不新增依赖、不按车型名加物理分支、不加假抓地/假胎压、不放宽验证以隐藏错误。新增标定优先扩展已有配置；120 Hz 路径避免新增遍历全地图/大量分配。代码修改先相关专项，车辆系统改动运行完整核心及平台/车辆回归，最后完整 build；桌面发布按需要另行执行 desktop:package 和正式 EXE smoke。未授权不 commit/push/reset/discard；主观手感与最终视觉由用户判断。
