# 2024 中国市场迈腾 B9 380TSI 至尊版

实现日期：2026-11-21。稳定 ID：`volkswagen-magotan-b9-2024`；配置版本 1。

开发阶段只改源码并运行 CLI 局部检查。2026-11-21 用户后续明确授权“轻量构建并发布”，已通过现有 `build-checkpoint.ps1 -BasicValidation` 更新本地浏览器可玩版本 `dist`；用户追问正式发布后，复用该构建完成 Windows x64 桌面整目录发布，入口为 `D:\DriverSchoolRelease\DriverSchool-win32-x64\DriverSchool.exe`。未启动游戏。工作区原有 ADAS、音频和 CityBuilder 改动保留；本报告的车型实现内容只覆盖迈腾新增部分。

## 车型依据

参考对象是 2024 年 7 月上市的中国一汽大众 B9 **380TSI 至尊版**。资料中的正式顶配名称为“至尊版”，不是上一代的“旗舰型”。未使用 B8/B8.5、上汽帕萨特或海外 Passat 的车身/座舱建造器。

资料链接（2026-11-21 查阅）：

- [大众中国迈腾车型页](https://www.vw.com.cn/BrandCarModel.html?source=NewMagotan)：搜索索引仍提供 162 kW / 4900–6700 rpm、350 N·m / 1600–4300 rpm；当前页面正文无法稳定读取，不能单独作为完整的 2024 装备表。
- [新华网 2024-04-26 车型首发报道](https://www.xinhuanet.com/auto/20240426/98174c0b836341c3b4fc3981d2d5959d/c.html)：中国 B9 车身尺寸、灯带与三屏布局。
- [汽车之家 2024-07-09 上市报道](https://www.autohome.com.cn/news/202407/1298319.html?from=m&platform-key=pc)：B9 与同期销售 B8 的区分、DTJ 动力与湿式七速传动。
- [懂车帝 2024 380TSI 至尊版参数表](https://www.dongchedi.com/auto/params-carIds-95882)：质量、轮距、轮胎及版本参数；与 [太平洋汽车版本对比参数](https://pocket.pcauto.com.cn/buyer/compare/param/s47043/r1/?mIds=126643%2C136017)交叉核对顶配轮胎。
- [汽车之家 B9 实测与座舱说明](https://www.autohome.com.cn/drive/202407/1298099.html?from=m&platform-key=pc)：旋转怀挡与副驾屏布局。

| 参数 | 采用值 | 性质 |
| --- | --- | --- |
| 长 × 宽 × 高 | 4.990 × 1.854 × 1.487 m | 公开车型规格；宽度不含后视镜 |
| 轴距、前/后轮距 | 2.871 / 1.586 / 1.572 m | 公开车型规格 |
| 整备质量参考 | 1684 kg | 公开车型规格 |
| 发动机 | EA888 DTJ，横置直列四缸，1.984 L，涡轮增压 | 公开车型规格 |
| 峰值扭矩 | 350 N·m，1600–4300 rpm | 公开车型规格；两侧曲线插值为估值 |
| 峰值功率 | 162 kW，4900–6700 rpm | 公开车型规格；曲线按功率换算扭矩 |
| 传动、驱动 | 七速湿式双离合、前驱 | 公开车型规格 |
| 前/后悬架 | 麦弗逊 / 多连杆 | 公开结构；游戏采用现有线性运动学简化 |
| 轮胎 | 四轮 245/40 R19 | 至尊版公开规格；游戏有效负载半径 0.334 m 为估值 |
| 油箱、参考油耗 | 69 L、6.71 L/100 km | 公开规格；不是本轮测试所得油耗 |
| 屏幕对角线 | 10.25 / 15 / 11.6 英寸 | 仪表 / 中控 / 副驾；几何布局为估算 |

质量处理遵守现有 `VehicleDynamics` 将基准质量与实际燃油质量相加的合同。底盘基准为 `1684 - 48 × 0.745 = 1648.24 kg`，默认装油 48 L 时运行总质量为 1684 kg，油量改变由 `FuelSystem` 正常改变质量。**48 L 参考油量、0.745 kg/L 密度及上述整备质量参考状态是游戏工程约定，不是已查证的原厂称重条件。**没有把整备质量再重复叠加一次燃油质量。

以下均为工程估值，未称为原厂数据：前轴静载 60%、重心高 0.515 m、偏航惯量 3270 kg·m²；转向比 15.2；前/后弹簧 33700 / 29500 N/m；压缩阻尼 2350 / 2150、回弹阻尼 3550 / 3250 N·s/m；空气阻力系数 0.28、迎风面积 2.24 m²；制动力及轮胎刚度、250 kPa 冷态参考压力、离合响应和扭矩容量。油门与转向标定保持日常轿车取向，未使用 GTI 的制动式差速器或 A6L 的 AWD。

等效挡位比 `3.19 / 2.19 / 1.52 / 1.06 / 0.74 / 0.60 / 0.49`，统一终传 `4.17`，倒挡 `-2.75`。这是对现有单终传 DCT 接口的道路传动估算，**未查证该版本的逐挡齿数、多终传分组或确切变速箱子型号**。没有为新增车辆重写 DSG。Eco / Normal / Sport 通过原有换挡策略和离合滑差路径工作，Normal 换挡时间 0.24 s。

## 外观与内饰

- 独立 B9 三厢车身：连续侧围、拱形轮口、独立发动机盖/车顶/尾厢曲面，立体前后包围。上下分层前脸、窄上格栅和贯穿灯桥、三组矩阵投射单元、下进气横片与 C 形侧饰。尾部贯穿灯带、制动棱镜、倒车/后雾灯、MAGOTAN 与 380TSI 字样；隐藏排气。
- 19 英寸双色空气动力学双辐轮毂、成形胎肩、制动盘与固定在转向节上的卡钳。轮心/轮距/轴距与物理共用 `VehicleDimensions`。
- 独立完整座舱：横向仪表台、贯通风口、三辐平底多功能方向盘、转向柱电子怀挡、储物区与杯架、前排包覆座椅、后排长座椅/头枕、中央扶手、四门门板/拉手/窗键区、后排出风口、顶棚和脚部闭合面。
- 三块屏幕分别拥有 canvas、texture、material。仪表显示实际速度/RPM/挡位、灯光与制动告警、巡航和现有车道辅助状态；中控提供导航、车辆、TPMS、泊车页，支持已有翻页/射线点击接口及 R 挡切换；副驾屏提供独立娱乐待机画面。缺失地图或传感器数据明确显示不可用，不编造数据。
- 显示器亮度随点火/日夜调整；氛围灯走既有日夜响应。外后视镜与内后视镜沿用光学镜面接口。

几何是本地程序化制作，不是原厂 CAD/扫描资源。前后悬长度分配、眼位、内饰安装尺寸、轮辐与灯内细节属于参照图片后的近似。当前外观和内饰仍需用户实际观察，未作像素级还原验收。

## 声音与系统接入

独立 Audio V2 配置包含四缸谐波、怠速/低中高转存在感、两组排气共振、负载开度变化、机械噪声、物理增压对应的涡轮层、平顺收油和湿式 DSG 换挡声。与 GTI 的运动排气配置不同，未加入换挡爆鸣/收油放炮。车内外分别调整低通、棚式滤波及发动机/进气/排气/风噪/路噪比例。频率、音色和隔音均为合成估值，没有实车录音或主观听感认证。

车型追加到统一目录末尾，保留原车 ID 和顺序；菜单、F5、生成/销毁、渲染 Worker、存档选择与配置复制使用原入口。HUD 由新车几何锚点生成。ABS/TCS/ESC、EPB、Auto Hold、Start/Stop、定速巡航、LDW/LKA/LCC 使用已安装配置与既有控制链路。ADAS 动力适配读取 162 kW / ICE / 阶梯变速箱，无车型 ID 特判；没有修改 ADAS 控制器或存档 schema。

静态车身、轮组、内饰与方向盘使用 `VehicleAssetRegistry`；显示和动态材质属于实例。基础 VW 图形使用仓库既有矢量 mark，铭牌使用一张本地静态 atlas，无新增网络纹理、依赖或每物理步的建模工作。

## 本轮局部验证

可复现命令（第一条只打包 Node 专项脚本，不是游戏构建）：

```powershell
pnpm exec esbuild scripts/run-magotan-b9-selftest.ts --bundle --platform=node --format=esm --outfile=.tmp-magotan-b9-selftest.mjs
node .tmp-magotan-b9-selftest.mjs
pnpm exec tsc -p scripts/tsconfig.magotan-b9.json
```

最新结果：**1589 个断言通过**。覆盖正常冷启动、离合蠕行、Auto Hold 捕获/释放、前驱加速及自动换挡、收油减速、服务制动、倒挡联锁/倒车、转向、物理 TPMS、ADAS 参数适配、LDW 不转向、LCC 请求与驾驶员接管、HUD 锚点。另对 A6L、E300L、530Li 做了各一步的配置/动力拓扑回归，并非这些车型的完整回归测试。

几何/生命周期检查包括 27 条三屏视线、64 条不同方向盘角度的间隙视线、包络/轮心、所有顶点有限性、三屏显示/翻页/点火熄屏、灯光通道绑定、双实例材质与纹理隔离、共享几何和销毁顺序。当前单车 109 个 Mesh，遍历顶点 100525（轮组重复实例计入）。这不是实测 Draw Call、帧率或性能承诺。

专项输入为 75% 油门 12 秒，末速约 90.24 km/h、3 次自动换挡；仅验证功能稳定，不是 0–100 km/h 标定、加速认证或道路调校结论。

类型检查：使用原 `tsconfig.json` 的严格选项、Vite 声明及专项入口依赖图进行局部 `tsc -p`，通过。开发期间完整检查曾失败于本任务未编辑的 `src/citybuilder/` 工作区改动，主要为 `EngineeringWorkspace` 与旧数组用法/重复 `engineering` 声明冲突；本任务未修改这些其他任务文件。后续授权发布时重新执行的 **全项目 `pnpm run typecheck` 已通过**，该历史阻塞未在发布时重现。`git diff --check` 无空白错误。

按用户限制，未执行全量 core/systems/audio 回归、全图诊断、基准测试或浏览器/游戏启动。

后续授权发布：执行 `powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File scripts/build-checkpoint.ps1 -BasicValidation`，全项目类型检查、v507 地图基线校验、Vite 暂存构建及构建前后源码指纹检查全部通过，原子发布 `dist/index.html`。按用户“轻量”要求跳过 core 全量自测。发布后确认 manifest 的 24 个资源引用存在、线上入口与暂存入口哈希一致，且目录包和 RendererRuntime 包分别包含迈腾 ID 与 B9 车身实现。Vite 留有 `cityengineering/Protocol.ts` 同时静态/动态导入的非阻塞分包提示。

正式桌面发布：`pnpm run desktop:build` 通过桌面壳类型检查和编译，随后执行 `node scripts/desktop-package.mjs`，使用 Electron 45.0.0 生成完整 Windows x64 目录包，并由现有脚本替换外部正式目录。静态核验通过：正式包内入口与已验证 `dist/index.html` 哈希一致，24 个 manifest 资源引用齐全，车型目录与 RendererRuntime 中均包含迈腾实现，桌面 main/preload 与本次编译结果一致，运行时文件及 locales 齐全。正式 `app.asar` SHA256：`a0f54c88578ab0f64121823a2a3f9da9c7b6e8862ae0f1c52d430e9a2520331f`。未启动 EXE，未进行运行时 smoke。

## 未完成与已知边界

- 未进行实际 WebGL/Worker 首次加载、音频输出、游戏菜单操作及主观驾驶/日夜视觉验收；CLI 构造与射线检查不能替代这些检查。
- 无原厂录音/CAD；齿比、动力响应、底盘参数与建模细节仍有上述工程估值。未验证原厂公布加速、最高车速和 WLTC 油耗能在游戏复现。
- 副驾娱乐目前为待机展示，无视频/音乐播放、联网应用或防窥光学模拟。内饰窗键/多功能按键为造型，驾驶命令使用现有统一输入；未新增独立空调、座椅按摩或全门开启系统。
- 本车未单独制作可开启驾驶门/车窗，也未仿制大众完整 IQ.Pilot、ACC/BSD 或所有矩阵灯自适应功能。仅支持当前游戏已有并声明的功能。
- 浏览器 `dist` 和外部正式 Windows EXE 目录包均已更新；桌面入口为 `D:\DriverSchoolRelease\DriverSchool-win32-x64\DriverSchool.exe`，必须保留其完整目录。

## 文件清单

新增：

- `src/vehicle/config/magotanB9PhysicsConfig.ts`
- `src/vehicle/visual/MagotanB9VisualConfig.ts`
- `src/vehicle/visual/MagotanB9Geometry.ts`
- `src/vehicle/visual/MagotanB9Exterior.ts`
- `src/vehicle/visual/MagotanB9Wheels.ts`
- `src/vehicle/visual/MagotanB9Cabin.ts`
- `src/vehicle/visual/MagotanB9Displays.ts`
- `src/audio/MagotanB9AudioProfile.ts`
- `src/audio/profiles/magotanB9Profile.ts`
- `src/vehicle/visual/MagotanB9.selftest.ts`
- `scripts/run-magotan-b9-selftest.ts`
- `scripts/tsconfig.magotan-b9.json`：继承项目原有全部严格选项，仅选择专项入口和其真实依赖；不替代全项目检查。
- `docs/MAGOTAN_B9_2024.md`

修改：

- `src/vehicle/VehicleCatalog.ts`：稳定 ID、名称、描述、物理/视觉/音频注册。
- `src/vehicle/VehicleDimensions.ts`：统一 B9 尺寸。
- `src/vehicle/visual/VehicleVisualConfig.ts`：增加 B9 外观类型。
- `src/vehicle/visual/VehicleStaticAssets.ts`：静态车身/轮组构建路由。
- `src/vehicle/visual/VehicleVisual.ts`：排除通用占位座椅。
- `src/vehicle/visual/Cockpit.ts`：独立座舱、显示更新/翻页/点击。
- `src/vehicle/visual/CockpitLayout.ts`：结构锚点标定。
- `src/vehicle/visual/InstrumentCluster.ts`：数字仪表类型与更新路由。
- `src/audio/profiles/index.ts`：独立 V2 音色注册。
- `src/vehicle/VehicleCatalog.selftest.ts`：目录明确增至 19 辆。
- `src/audio/VehicleAudioV2.selftest.ts`：仅同步目录 19 辆、ICE/MHEV 14 辆的数量断言和说明；保留文件中既有未提交音频测试改动。
