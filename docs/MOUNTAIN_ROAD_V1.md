# Mountain Road V1 — 岚岭山路

独立入口：地图菜单 **岚岭山路 · Mountain Road**，稳定 ID `mountain-road`。
源码：[mountain-road.json](../src/world/mountain-road/mountain-road.json)。不覆盖现有城市地图，不修改车辆物理参数。

## 路网与工程

| 项目 | 数值 |
| --- | ---: |
| 总可驾驶道路（含停车区连接环路） | 15,404.50 m |
| 主环线 | 14,680.24 m |
| 主爬升 / 山脊段 | 8,919.00 m |
| 背坡回程 | 5,761.23 m |
| 道路高程 | 24–300 m；高差 276 m |
| 最大主路纵坡 | 7.791% |
| 最小主路中心线半径 | 37.49 m |
| 主路宽度 | 6.50 m 车道 + 两侧各 0.25 m 铺装路肩 |
| 超高 | 连续渐变，最大 4.5%；停车段平坡 |
| 停车 / 观景区 | 山脚驿站、松风休息区、云海观景台 |
| 道路 / 植被 / 路牌 | 70 段 / 2,102 棵 / 273 块 |

主路采用正式连续道路几何与 ribbon 接地面；两条白色边缘线和连续双实黄中心线投影到实际路面。限速按弯道半径分级为 20–60 km/h，停车连接路为 10 km/h。三处发卡弯分别位于西坡折返序列，另有中高速组合弯、S 弯和独立背坡线形。

特殊结构：179.61 m 迎云隧道、101.26 m 清涧桥、两段合计 472.18 m 的叠翠挡墙及连续 U 型排水沟。主路金属护栏、实例化立柱及反光轮廓标沿正式道路边缘布置；停车连接路通过道路净空系统形成护栏开口。

## 实现与文件

- 地图与复现：[地图数据](../src/world/mountain-road/mountain-road.json)、[生成入口](../scripts/build-mountain-road.mjs)、[程序化配方](../scripts/mountain-road-recipe.ts)。配方通过现有 mapctl preview / apply / brush / diagnose / validate 写入普通 CityMap 数据。
- 地图注册：[DrivingGroundCatalog.ts](../src/world/DrivingGroundCatalog.ts)、[目录检查](../src/world/DrivingGroundCatalog.selftest.ts)。沿用 CityGround、SectorManager、Runtime V2 / RenderWorld 的正常集成。
- 有界数据扩展：CityMapData / CityMapValidation / MapAPI / CityEditingKernel 接入显式高程范围；RoadCrossfall / RoadEdgeChain 接入横坡；RoadGeometry / RoadBuilder 接入挡墙段排水沟。
- 山地地形：RegionalData / RegionalTerrain 使用独立 authored 配置、道路协同土方、桥台过渡和三档地形共用边界。旧城市地图保留原有地形路径。
- 设施：RoadSignData / RoadSignTemplates / RoadSignValidation / RoadSignRenderer / citymap/types 增加禁止超车、连续弯道标志。
- 车道连接：LaneGraphBuilder 按双向端点契约生成两个方向的通行连接。

## 已完成的检查

[专项结果](../artifacts/mountain-road/validation.json)、[工程指标](../artifacts/mountain-road/engineering.json)、[完整诊断](../artifacts/mountain-road/diagnose.json)、[mapctl validate 日志](../artifacts/mountain-road/validate.log)。

- 主环线闭合，所有停车连接路均有入口和出口；全部双向车道可达；没有主环线意外交叉。
- 导航含有序途经点的完整一圈可达，导航状态推进至 `arrived`。
- 7,714 个道路三角面采样的渲染 / 接地最大误差约 0.015 mm；主路跨段横坡接缝为 0；开放路段无采样地形侵入。
- 近、中、远三档扇区边界高程一致；地图卸载及重新创建保持出生点和接地。
- 轩逸、MX-5、Taycan 各以正常转向、油门和制动输入，在原有 120 Hz 物理中连续完成主环线，均 0 碰撞；最大路线横向偏差分别为 0.637 / 0.575 / 0.574 m。车辆参数未改动。
- Schema / mapctl full validate：0 错误、0 警告。工程诊断：0 错误，4 项停车铺装与连接车道重叠的预期告警；其余信息项包括洞口外观复核、树冠临近连接路。停车铺装非实体障碍物。
- 加载专项检查通过。此前运行的全局 road-quality / navigation / mapctl 工程流程仍分别受旧道路 ID、城市路口夹具和额外审计 stdout 影响；未弱化断言或修改城市地图绕过这些问题。

最终按用户要求执行 `pnpm run build -BasicValidation`，通过类型检查、v507 区域基线核对和正式 Vite 发布；不再增加验证。桌面发布使用现有 `scripts/desktop-package.mjs`，目标为 `D:/DriverSchoolRelease/DriverSchool-win32-x64`。

## 已采集的资源记录与截图

[原始视觉 / 资源记录](../artifacts/mountain-road/visual-validation.json)。独立地图检查窗口 1680×1050，在八处视角加载后，以 15 m/s 连续推进约 450 m、记录 30 秒：渲染提交及更新工作 p95 约 4.8 ms、最大 8.5 ms，记录期无加载错误；该窗口包含固定计时回调，不能当作完整座舱、镜面和独立 Renderer Worker 的游戏 FPS 基准。

该次窗口记录约 380k 三角形、412 次绘制调用、JS 堆约 225 MiB、地形数据缓存约 58.8 MiB。当前被显示或异步准备借用的地形可使缓存暂时超过 48 MiB 配额；没有进一步扩展性能测试。逻辑道路及接地不随可视扇区卸载；272 个扇区的路线抽样中，近景最多 25 个、方向预备道路最多 10 段。

![全景](../artifacts/mountain-road/0-全景.png)

[入口](../artifacts/mountain-road/1-山脚入口.png) · [发卡弯](../artifacts/mountain-road/2-连续发卡弯.png) · [挡墙](../artifacts/mountain-road/3-叠翠挡墙.png) · [隧道](../artifacts/mountain-road/4-迎云隧道.png) · [山脊](../artifacts/mountain-road/5-山脊观景.png) · [桥梁](../artifacts/mountain-road/6-清涧桥.png) · [背坡](../artifacts/mountain-road/7-背坡组合弯.png)

V1 仍使用现有低多边形资源。后续视觉精修可补充阔叶树种、岩壁 / 土层材质、挡墙表面和观景区小品；现有版本已提供完整可驾驶道路与工程结构。
