# 2026 Mazda MX-5 Miata Club Soft Top 6MT

交付范围：美规第四代 ND，标准 Club 黑色织物软顶、17 英寸轮毂，不含 RF 或 Brembo/BBS/Recaro 选装包。稳定 ID：`mazda-mx5-club-softtop-2026`。

## 参数与来源

资料核对日期：2026-11-29。优先采用 [Mazda USA 2026 配置表](https://www.mazdausa.com/vehicles/mx-5-miata/compare-vehicle-specs-and-trims)、[2026 发布说明](https://news.mazdausa.com/2026-01-27-2026-Mazda-MX-5-Miata-Pricing-and-Packaging)。官网新闻页的 Spec Deck 下载链接当次返回 404，因此未把它作为已读数据。未沿用早年车型的整备质量。

| 项目 | 本次实现 | 性质 |
| --- | --- | --- |
| 发动机 | Skyactiv-G 1.998 L NA I4；181 SAE hp（134.972 kW）@ 7000 rpm；205 N·m @ 4000 rpm；7500 rpm 红线 | 官方锚点；扭矩取用户指定整数 |
| 布局 | 前中置、后驱；前后配重 53:47 | 官方 2026 美规配置表；平台以 FRONT 与配重表达前中置 |
| 整备质量 | 2366 lb = 1073.200 kg | 官方；默认 34 L 燃油质量计入总质量，基础车重扣除燃油 |
| 尺寸 | 3.915 × 1.735 × 1.235 m；轴距 2.310 m；轮距 1.495 / 1.505 m | 公布尺寸的米制近似；与物理及外观共用 |
| 轮胎/轮圈 | 205/45 R17；17 × 7 标准黑色轮圈；负载半径 0.299 m | 规格为官方，负载半径为估值 |
| 变速箱 | 6MT：5.087 / 2.991 / 2.035 / 1.594 / 1.286 / 1.000；倒挡 4.696；主减速 2.866 | 官方配置表，非估算齿比 |
| 悬架 | 前双叉臂、后多连杆、Club Bilstein 与前塔顶拉杆装备基准 | 官方装备；现有轮端弹簧/阻尼/运动学近似 |
| 转向 | 14.5:1；最大路轮转角 31° | 比值为官方；转角与速敏响应为估值 |
| 差速器 | 非对称机械 LSD；驱动/滑行锁止系数 0.16 / 0.24，预载 24 N·m、偏置比 2.3 | 装备为官方；现有耗散式轮速耦合近似，不是原厂锥形离合器详细模型 |
| 油箱 | 45 L | 官方 11.9 美制加仑的米制近似 |

以下均为工程估值，不声称原厂数据：完整扭矩曲线肩部、0.19 kg·m² 发动机惯量、离合容量/结合曲线、换挡耗时/传动效率、CG 高度 0.435 m、偏航惯量 1120 kg·m²、弹簧/阻尼/防倾杆/定位、胎压 200 kPa 与轮胎模型、Cd 0.340（闭篷）/0.375（开篷）、迎风面积 1.84 m²、轴升力、所有合成声音/滤波/增益、5.5 秒手动动作及雨量限制。没有额外动力、抓地力或下压力倍率。

## 实现与操作

- 选车菜单选择唯一的 **2026 Mazda MX-5 Miata Club Soft Top 6MT**。发动机、6MT、离合器、LSD、ABS/TCS/ESC 继续走现有动力和制动协调系统。
- 默认 `;` 开合，设置 → 按键绑定 →「手动软顶开 / 合（停车）」可重新配置。车速必须不大于 0.25 m/s；中途起步暂停，停车继续；重复操作可反向。雨量大于 0.35 禁止新开篷，始终允许停车关篷。
- 解锁手柄、三段篷布、横弓、侧杆、关节、后窗和后侧织物连续运动，最终折叠到座后收纳槽。所有部件初始化预建，动画只改 Transform。座后有永久防滚结构与风挡，侧窗保持升起。
- 同一个物理开度通过 Runtime V2 遥测传入渲染端，并平滑驱动动画。现有静态碰撞系统使用随开度变化的保守整车高度包络，保留车身宽度、长度和接地几何；没有新增篷布局部碰撞或损伤求解。后视镜直接反射动态软顶。
- 开篷增加物理空气阻力，声音通过已有 EngineAudio/V2 图调整风噪、发动机/进气声的增益和隔音。风速、横向暴露和轻微脉动影响声学风感，不施加人工偏航力。当前天气雨线固定向世界 +X 漂移，风向标识与之对齐；没有引入可变全球风场。
- 雨量来自 WeatherSystem；原 WindshieldRain、水膜与雨刷继续工作。开篷座舱使用固定 72 条雨线和缓慢积累/干燥的座椅湿润层；闭篷停止进水，已湿座椅逐渐干燥。没有粒子碰撞或逐帧创建几何。
- 外观、双座座舱、三联中央转速仪表、8.8 英寸屏幕、圆形出风口、实体旋钮、三辐方向盘、六挡短挡杆、手刹和三踏板独立制作；选车菜单也包含闭篷与双座内饰。

## 本次修改文件

新增车型资源：

- [物理标定](../src/vehicle/config/miata2026PhysicsConfig.ts)
- [手动软顶状态机](../src/vehicle/control/ManualSoftTop.ts)
- [外观配置](../src/vehicle/visual/Miata2026VisualConfig.ts)、[曲面/细节/轮毂](../src/vehicle/visual/Miata2026Exterior.ts)、[几何工具](../src/vehicle/visual/Miata2026Geometry.ts)
- [独立座舱](../src/vehicle/visual/Miata2026Cabin.ts)、[独立仪表](../src/vehicle/visual/Miata2026Instruments.ts)、[折叠软顶与座舱雨线](../src/vehicle/visual/MiataSoftTopVisual.ts)
- [声音配置与开篷隔音](../src/audio/Miata2026AudioProfile.ts)、[V2 声音标定](../src/audio/profiles/miata2026Profile.ts)

接入现有文件：

- `src/vehicle/VehicleCatalog.ts`、`VehicleDimensions.ts`、`VehicleCatalog.selftest.ts`
- `src/vehicle/config/VehiclePhysicsConfig.ts`、`VehiclePlatformConfig.ts`、`defaultVehiclePhysicsConfig.ts`、`validateVehiclePlatformConfig.ts`
- `src/vehicle/physics/VehicleAerodynamics.ts`、`LimitedSlipDifferential.ts`、`VehicleContactSystem.ts`
- `src/vehicle/visual/VehicleVisualConfig.ts`、`VehicleStaticAssets.ts`、`VehicleVisual.ts`、`Cockpit.ts`、`CockpitLayout.ts`、`InstrumentCluster.ts`、`Sylphy2026.selftest.ts`（仅更新选车顺序断言）
- `src/audio/profiles/index.ts`、`src/input/KeyboardBindings.ts`、`src/game/DrivingGame.ts`、`src/game/startup/MenuScene.ts`、`src/world/environment/WeatherSystem.ts`

专项和预览脚本：`scripts/run-miata-2026-selftest.ts`、`miata-2026-preview.ts`、`miata-2026-preview.html`、`capture-miata-2026.cjs`、`smoke-miata-2026-release.mjs`；本文和 `artifacts/miata-2026/` 为交付记录。工作区其他预存修改保留，不 commit/push。

## 验证与性能

专项命令：

```powershell
pnpm exec esbuild scripts/run-miata-2026-selftest.ts --bundle --platform=node --format=esm --outfile=.tmp-miata-selftest.mjs
node .tmp-miata-selftest.mjs
```

专项覆盖冷启动/怠速、6 挡手动换挡与离合器分离、发动机制动、后桥 LSD 扭矩守恒、湿地 ABS/TCS 实际干预、低中高速连续转向、30 次软顶开合、停车/雨量/中途移动限制、Cd 差异、开闭声学滤波、原雨膜/雨刷、120 秒模拟怠速、Runtime V2 遥测传输、几何/实例复用和释放。

| 游戏数值检查（120 Hz，平面干燥路面，默认燃油） | 闭篷 | 开篷 |
| --- | --- | --- |
| 0–100 km/h，普通模式自动离合辅助，7150 rpm 请求升挡 | 7.947 s | 7.969 s |
| 20 秒末速度 | 174.654 km/h | 172.996 km/h |
| 100 km/h 静止空气阻力 | 295.664 N | 326.100 N |

这些是当前游戏模型的测量，不是实车加速成绩。未进行圈速、长时性能基准或主观驾驶调校。

真实 Electron/WebGL 预览检查输出 10 张 PNG、完整开合 WebM、实际 AudioContext/V2 节点运行结果；见 [预览记录](../artifacts/miata-2026/preview-results.json)。专项实际结果见 [selftest.json](../artifacts/miata-2026/selftest.json)。

最终验证（2026-11-29）：

- `pnpm run build -BasicValidation`：通过。类型检查、区域基线 revision 507 / SHA 校验、正式 Vite 暂存构建与源码指纹验证通过，dist 原子发布完成；按用户要求未运行全量核心测试。保留大包及动态/静态导入警告，没有构建错误。
- `pnpm run desktop:build`：通过。
- `node scripts/desktop-package.mjs`：完整运行库及 app.asar 已原子发布到 `D:/DriverSchoolRelease/DriverSchool-win32-x64/`。
- `node scripts/smoke-miata-2026-release.mjs`：正式 EXE 通过；归档 index 与 dist 一致，MX-5 选车、科目二进入驾驶和软顶按键通过；加载约 12.485 秒，运行异常 0、资源请求失败 0。使用独立 smoke 配置，不改用户存档。
- 车型专项 22473 项断言通过；真实 WebGL/AudioContext 预览无错误。最终 WebM 使用真实渲染帧录制，并通过本地 OpenCV 解码抽取 5 个不同时间帧确认动作变化；[视频核对记录](../artifacts/miata-2026/video-check.json)。浏览器隐藏窗口的 seek 抽样曾只返回首关键帧，故使用独立解码器核对。

正式入口：[DriverSchool.exe](D:/DriverSchoolRelease/DriverSchool-win32-x64/DriverSchool.exe)。完整发布冒烟记录见 [release-smoke.json](../artifacts/miata-2026/release-smoke.json)。

## 预览与人工验收

- [闭篷外观](../artifacts/miata-2026/closed-front.png)、[开篷外观](../artifacts/miata-2026/open-front.png)、[座后收纳与双座舱](../artifacts/miata-2026/open-cabin.png)
- [驾驶位闭篷](../artifacts/miata-2026/cockpit-closed.png)、[驾驶位开篷](../artifacts/miata-2026/cockpit-open.png)
- [完整软顶开合视频](../artifacts/miata-2026/soft-top-cycle.webm)；可交互预览页面为 `artifacts/miata-2026/preview.html`（经本地 HTTP 服务打开）。

人工验收：ND 外形与内饰比例、驾驶眼点和镜面视野、所有折叠中间姿态的视觉穿插、停车重复操作、雨天由开篷关篷、发动机/进气/风噪听感、离合器和高转换挡手感、连续弯与高速变线。外观为程序化几何工程模型；软顶为有铰链的运动学折叠近似，织物未做有限元/柔体仿真。声音为独立合成标定，无原厂录音。120 秒模拟稳定性与重复释放检查不能替代数小时人工驾驶验收。


## 车体轮廓精修（后续修订）

本轮仅修整本车外形，沿用原尺寸、轮位、物理、车顶机构与驾驶标定。参考 [Mazda 官方 ND 软顶外观图库](https://www.mazdausa.com/vehicles/mx-5-miata/gallery)。官方参考图片的本地读取超时，未将这些图片打入游戏；所有新增细节贴图为代码绘制。

- 重建向两侧回收的弧形车头/车尾，与侧围共用边界，消除原先方直的包围和分离的接缝。
- 修整发动机盖与前翼子板高低关系、门板收腰、圆顺肩部、后翼子板及尾部内收；补齐轮拱内衬。
- 重做细长前灯与圆形带翼尾灯的外壳和安装位置；前后灯继续由现有 VehicleLighting 控制。
- 使用一张 1024 × 1024 静态图集绘制蜂窝格栅、灯腔反射细节、尾灯矩阵和尾标；补齐局部 UV。图集初始化生成、缓存共享，动画时无重绘或上传，不新增渲染通道。
- 格栅采用内部细分曲面贴合凸起的车头，避免只有边界的多边形被车漆表面遮挡。

本轮改动文件：`src/vehicle/visual/Miata2026Exterior.ts`、`Miata2026Geometry.ts`、新增 `Miata2026ExteriorDetails.ts`、`scripts/run-miata-2026-selftest.ts`、本文；预览与结果位于 `artifacts/miata-2026/exterior-refinement/`。

[精修后前视图](../artifacts/miata-2026/exterior-refinement/after-front.png) · [侧面轮廓](../artifacts/miata-2026/exterior-refinement/after-side.png) · [后视图](../artifacts/miata-2026/exterior-refinement/after-rear.png) · [开篷](../artifacts/miata-2026/exterior-refinement/after-open.png) · [精修前对照](../artifacts/miata-2026/exterior-refinement/before-front.png)。原开发阶段的预览/视频保留其当时外形，当前外形以本修订的预览为准。

验证：本车专项通过（含新增包络、有限几何/UV、格栅可见性、贴图跨实例复用和释放检查）；6 个真实 WebGL 视角无错误，见 [render-check.json](../artifacts/miata-2026/exterior-refinement/render-check.json)。本轮 `pnpm run build -BasicValidation` 通过（类型检查、区域基线、正式暂存构建与指纹验证，按要求不跑全量核心）；release 已更新到原正式目录。正式 EXE 检查通过：归档与 dist 一致、进入驾驶及软顶按键正常，加载约 12.103 秒，运行异常/资源请求失败均为 0。见 [本轮发布记录](../artifacts/miata-2026/exterior-refinement/release-smoke.json)。构建保留既有大包和静态/动态导入警告。

本轮仅改上述外观及专项/说明文件，不 commit/push；主观外形精度和观感仍需人工确认。


## 挡风框、软顶与座舱再精修（2026-11-29）

本修订对应“适量几何面还原 A 柱—车顶—后侧布篷轮廓、参照实图细化仪表”的后续要求。参考实际查看的 [Mazda 2026 官方图库](https://www.mazdausa.com/vehicles/mx-5-miata/gallery)（含软顶侧面轮廓），以及 [美规 ND3 Club 座舱实拍](https://www.hagerty.com/media/new-car-reviews/2024-mazda-miata-club-review-nd3s-the-charm/) 和 [ND 仪表近照](https://www.autocar.co.uk/sites/autocar.co.uk/files/styles/gallery_slide/public/images/car-reviews/first-drives/legacy/new_mazda_mx-5_dials.jpg?itok=Rj5m00dn)。后两者用于共同的 ND 三圆仪表、层次和照明参考；美规读数采用 mph 主刻度和 km/h 副刻度。参考照片未打包为游戏贴图。

实现：

- 以一个 40 段、8 点倒角截面的连续扫掠框取代分离的柱状 A 柱和横杆；内侧饰件采用同一条曲线。
- 软顶各跨度用共切线的纵向曲线和浅横向拱度塑形；后侧布篷为收窄曲面，与后窗、腰线和侧窗收口衔接，并非独立硬质 B 柱。帆布、骨架和侧片均在初始化时建好，开合只更新变换，保留手动锁止和停车限制。
- 降低前盖、侧围、保险杠等原有曲面冗余分段。相同全车预览视角由上一版 115870 降到 82065 个渲染三角面（约少 29%）；绘制调用 296→298，贴图数量仍为 5。统计包括预览场景，不能等同于整张驾驶地图的开销。模型本身专项统计为 81765 个三角面。
- 座椅改成连续曲线截面的椅背、整体头枕和座垫，替换堆叠方块；缩薄出风口金属圈，补圆形内筒，调整方向盘轮毂和仪表罩的完整遮蔽。
- 仪表为中央较大且抬高的 0–8000 rpm 转速表，7500 rpm 起红区；两侧较低的小表盘为燃油/水温/信息和 0–160 mph 速度表。细刻度、白色指针、银色细圈和警示颜色在一个透明画布上绘制，20 Hz 更新；夜间降低亮度，熄火时仅保留暗的印刷刻度。没有额外光源或后期渲染任务。
- 显示真实挡位、数字 km/h、油量、水温、燃油续航、总里程/Trip A、灯光/转向/手刹/ABS/TCS/ESC/发动机/电瓶/胎压/巡航及车顶状态。续航直接借用 FuelSystem，里程借用 TripComputer。外温暂无实测来源，显示 `-- °F`，不使用假温度。
- 8.8 英寸中控屏接入车辆状态、Trip A/B 和胎压三页，以既有 `U` 操作切换，5 Hz 重绘，显示共享遥测，缺失项明确留空；这是游戏状态页，并非完整原厂 Mazda Connect 系统仿真。
- 本轮未改动力学/声音标定；工程近似与参数来源沿用前文。冷启动、6MT、LSD、雨刷和开篷天气接入保持原有实现。

本轮修改文件：

- `src/vehicle/visual/Miata2026Canopy.ts`（新增）、`Miata2026CenterDisplay.ts`（新增）
- `src/vehicle/visual/Miata2026Exterior.ts`、`MiataSoftTopVisual.ts`、`Miata2026Cabin.ts`、`Miata2026Instruments.ts`、`Miata2026VisualConfig.ts`
- `src/vehicle/visual/Cockpit.ts`（接入既有翻页操作）、`InstrumentCluster.ts`（可选续航读数）
- `src/game/DrivingGame.ts`（传递已有燃油续航）
- `scripts/run-miata-2026-selftest.ts`、`scripts/miata-2026-preview.ts`、本文

验证与预览：

- 本车专项通过：包含新增的车顶接缝位置/切线连续性、连续挡风框、缺失读数、英制换算、警示灯、熄火/夜间、共享行程/胎压读数、Runtime V2 续航传输、几何预算与既有开合/资源释放检查。[专项结果](../artifacts/miata-2026/selftest.json)。断言数包含逐顶点及逐步数值检查，不代表独立场景数量。
- 14 张真实 WebGL 视角/仪表/屏幕截图，运行错误 0；[渲染记录](../artifacts/miata-2026/canopy-cockpit-refinement/render-check.json)。仪表截图中的速度、里程等为明确的预览夹具，运行时由实际遥测提供。
- [侧面轮廓](../artifacts/miata-2026/canopy-cockpit-refinement/closed-side.png) · [前视](../artifacts/miata-2026/canopy-cockpit-refinement/closed-front.png) · [后侧布篷](../artifacts/miata-2026/canopy-cockpit-refinement/closed-rear.png) · [开篷座舱](../artifacts/miata-2026/canopy-cockpit-refinement/open-cabin.png)
- [驾驶眼点](../artifacts/miata-2026/canopy-cockpit-refinement/driver-view.png) · [仪表日间](../artifacts/miata-2026/canopy-cockpit-refinement/instruments-day.png) · [夜间光效](../artifacts/miata-2026/canopy-cockpit-refinement/instruments-night.png) · [警示状态](../artifacts/miata-2026/canopy-cockpit-refinement/instruments-warning.png)
- [新软顶开合视频](../artifacts/miata-2026/canopy-cockpit-refinement/soft-top-cycle.webm)。本地顺序解码按真实时间戳抽取五个不同动作帧，确认录像有实际变化；随机 seek 在本录像上不可靠，[核对记录](../artifacts/miata-2026/canopy-cockpit-refinement/video-check.json)。
- `pnpm run build -BasicValidation` 通过：类型检查、区域基线 revision 507 / SHA、正式暂存构建和 dist 原子发布通过，按要求跳过全量核心测试。保留原有大包和动态/静态导入警告。

人工验收：重点确认闭篷侧面轮廓和布篷后角、折叠中间姿态、不同驾驶视角的读数清晰度与夜间亮度；外形仍是适量几何的工程表达，软顶仍是预创建曲面与铰链的运动学近似。未进行数小时主观驾驶验收。

本轮 release 已原子更新到 `D:/DriverSchoolRelease/DriverSchool-win32-x64/DriverSchool.exe`，桌面构建/打包通过。正式 EXE 检查通过：归档 index 与 dist 一致、MX-5 选车和进入驾驶正常、软顶命令通过，进入驾驶约 6.110 秒；运行异常 0、资源失败 0。[本轮发布检查](../artifacts/miata-2026/canopy-cockpit-refinement/release-smoke.json)，[本轮专项结果快照](../artifacts/miata-2026/canopy-cockpit-refinement/selftest.json)。保留其他并行任务内容，未 commit/push。

补充正式版实机核对：按 `I` 启动后，中央转速表、挡位、续航/燃油/水温读数均实际出现；按 `U` 已切到行程页及胎压页，无新增运行异常。[点火后驾驶位](../artifacts/miata-2026/canopy-cockpit-refinement/release-engine-running.png) · [实际行程翻页](../artifacts/miata-2026/canopy-cockpit-refinement/release-center-trip.png)。


## 内饰装配与穿模修复（2026-12-01）

针对驾驶位及开篷可见的穿模重新检查了实际几何。修复前后使用相同的镜头、挡位和操纵状态，照片在 `artifacts/miata-2026/interior-fit-2026-12-01/before/` 与 `after/` 中保存。

确认并修复：

- 原两侧出风口被向前鼓出的仪表台端部、车门上饰板切住。调整安装平面及横向位置，补圆形安装座；仪表台为三圆表盘让位，保留完整的表圈。新增三角面射线检查覆盖四个出风口和三个表圈的圆周。
- 原空调旋钮悬空，后面没有中控面板。补齐与仪表台、中央通道衔接的弧形面板和侧封边，旋钮改为有深度的圆筒握持部；中控屏增加固定底座。仪表台端面、挡风下沿和副驾下侧补回接面。
- 原地板与前壁之间留有约 7.5 mm 的通缝，门板也未覆盖完整的侧边。调整地板、前壁和门板的覆盖范围，消除脚窝和两侧向车外漏面的接缝。
- 原座椅布料是不同分段、不同曲率的重叠贴片，有交叠闪烁风险。改成同一椅面网格的两组材质，共享边界顶点；椅背上下端封口。雨天湿润层使用座垫的同一组顶点及三角形，仅偏移 0.8 mm，不再悬着一块平板。
- 原手刹把已定向圆柱的欧拉角当动画角覆盖，释放后变成竖杆。改为围绕固定安装轴旋转，轴杆安装姿态保持；挡杆防尘套固定在中央通道，换挡只移动挡杆。
- 原防滚架上部穿过闭合软顶的后窗/布篷。前移并调整高度，风挡一起移入闭篷范围，补齐座后隔板和置物台。闭篷几何检查中，被测防滚架/风挡顶点距顶部最小约 10.19 mm；防滚架也保持在既有 1.11 m 开篷物理包络内。
- 原收纳槽底面高于折叠布篷的最低点。降低槽底并补侧壁、后壁；完整收起时，软顶与槽底和三面槽壁均保持几何间隙。车顶动画本身、停车限制、气动及声音标定未改。

本轮修改文件：

- `src/vehicle/visual/Miata2026Cabin.ts`
- `src/vehicle/visual/Miata2026Exterior.ts`（仅软顶收纳槽）
- `scripts/run-miata-2026-selftest.ts`
- `scripts/miata-2026-preview.ts`
- `docs/MIATA_2026.md`

专项验证通过，新增覆盖出风口/表圈完整可见、脚窝封闭、闭篷结构间隙、座椅材质共享边界/无重复面、湿润层贴合、手刹运动、1–6/R/N 挡杆与固定防尘套、手刹间隙、收纳槽间隙及开篷包络。[本轮专项结果](../artifacts/miata-2026/interior-fit-2026-12-01/selftest.json)。模型三角面 81765→85889（约增加 5%，用于接面和封口）；预览贴图数量仍为 5，不增加持续渲染任务，开合/操纵过程仍复用几何。专项的断言数含逐顶点检查，并非独立场景数量。

17 张实际 WebGL 图像检查无运行错误，含驾驶位、副驾、中央通道、三踏板、座椅、后向闭篷、湿座垫、手刹/挡位/转向变化和 5 个软顶中间姿态。[渲染结果](../artifacts/miata-2026/interior-fit-2026-12-01/after/render-check.json)。

- [副驾修复前](../artifacts/miata-2026/interior-fit-2026-12-01/before/passenger.png) · [修复后](../artifacts/miata-2026/interior-fit-2026-12-01/after/passenger.png)
- [驾驶位](../artifacts/miata-2026/interior-fit-2026-12-01/after/driver.png) · [出风口接合](../artifacts/miata-2026/interior-fit-2026-12-01/after/vent-left.png)
- [座椅和后部结构](../artifacts/miata-2026/interior-fit-2026-12-01/after/seats.png) · [闭篷后向视图](../artifacts/miata-2026/interior-fit-2026-12-01/after/roof-inside.png)
- [手刹拉起及一挡](../artifacts/miata-2026/interior-fit-2026-12-01/after/console-first.png) · [释放及六挡](../artifacts/miata-2026/interior-fit-2026-12-01/after/console-sixth.png)

人工验收仍需覆盖不同分辨率和自由观察角度下的接缝观感；上述检查针对已确认的问题及所列视角，不宣称穷举任意镜头、任意软顶姿态。车辆仍采用适量几何的工程模型。

本轮 `pnpm run build -BasicValidation` 已通过：类型检查、区域基线 revision 507 / SHA 校验、暂存构建及源码指纹验证后，dist 已原子更新。按用户要求未跑全量核心测试；构建保留既有大包和动态/静态导入警告。

发布过程：首次桌面打包已完成，但正式目录替换因运行中的 DriverSchool 被 Windows 以 EBUSY 阻止；未关闭用户程序。随后确认该游戏进程已退出，再重试原子发布。

第二次原子替换仍返回 EBUSY。用户确认已退出后，复用项目原有的路径校验、完整包检查和原子发布函数，直接发布已完成且 app.asar 内 index 与 dist 相符的包，正式目录更新成功。未修改发布脚本或终止用户进程。

最终正式版检查通过：`D:/DriverSchoolRelease/DriverSchool-win32-x64/DriverSchool.exe`；归档与 dist 一致、科目二进入 MX-5 驾驶约 7.180 秒，点火、软顶命令及两次 U 翻页正常，运行异常 0，资源失败 0。[正式 EXE 检查结果](../artifacts/miata-2026/interior-fit-2026-12-01/release-smoke.json) · [点火后真实驾驶位](../artifacts/miata-2026/interior-fit-2026-12-01/release-engine-running.png)。保留其他车辆、地图及并行任务修改，未 commit/push。
