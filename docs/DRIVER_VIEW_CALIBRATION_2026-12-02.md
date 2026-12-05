# 驾驶位视野校准（2026-12-02）

## 修改范围

- [DriverCamera](../src/camera/DriverCamera.ts)、[DrivingGame](../src/game/DrivingGame.ts)：提供路面俯仰参考，视线默认跟随 35% 的悬架相对俯仰，颈部抵消量限制为 ±6°，沿用座椅弹簧平滑。保持眼位随真实车身运动，保留坡度、偏航、侧倾及手动转头；不改变车身物理。
- [VehicleVisualConfig](../src/vehicle/visual/VehicleVisualConfig.ts)：GT 眼位提高 30 mm、速腾提高 25 mm。
- [458](../src/vehicle/visual/Ferrari458VisualConfig.ts) 提高 50 mm、[Taycan](../src/vehicle/visual/taycan4SVisualConfig.ts) 提高 75 mm、[BMW](../src/vehicle/visual/BMW530LiVisualConfig.ts) 提高 40 mm、[迈巴赫](../src/vehicle/visual/MaybachS680VisualConfig.ts) 提高 40 mm。
- [坦克 500](../src/vehicle/visual/Tank500VisualConfig.ts) 提高 65 mm、[Miata](../src/vehicle/visual/Miata2026VisualConfig.ts) 提高 15 mm、[秦 PLUS](../src/vehicle/visual/QinPlusVisualConfig.ts) 提高 55 mm、[Model 3](../src/vehicle/visual/teslaModel3VisualConfig.ts) 提高 30 mm。
- 秦 PLUS 仪表降低 25 mm、[中控和安装座](../src/vehicle/visual/QinPlusCabin.ts)降低 30 mm并关联现有配置锚点；Model 3 中控降低 20 mm。
- 新增[真实几何视线回归](../src/vehicle/visual/DriverSightline.selftest.ts)，接入[原驾驶位测试](../src/vehicle/visual/DriverView.selftest.ts)，更新 [BMW 眼位断言](../src/vehicle/visual/BMW530FrontCabin.selftest.ts)，提供[必要测试入口](../scripts/run-driver-view-selftests.ts)。

## 必要测试

入口：`pnpm exec esbuild scripts/run-driver-view-selftests.ts --bundle --platform=node --format=esm --outfile=.tmp-driver-view-selftests.mjs`，然后 `node .tmp-driver-view-selftests.mjs`。

- 23 辆车，两个偏航角、平路及 ±0.16 rad 坡度、0/±0.05 rad 车身相对俯仰、20/35/65 m 路面目标、三条横向视线，共 3,726 条真实不透明几何射线全部通过，且路面在相机默认画面内。
- 校验头部净空、中控上沿余量、60/120 FPS 平滑一致性、坡度保留、制动及加速的补偿边界、实际眼位不被颈部补偿移动。
- 原有基础车及 GT 仪表投影、后视镜光学、BMW 前舱和关键读数、Taycan 显示、秦 PLUS 座舱和屏幕可读性全部通过。
- [原始结果](../artifacts/driver-view-calibration-2026-12-02/necessary-tests.json)。

此前单独尝试座舱整体结构测试时，在既有迈腾测试的目录顺序断言失败：它要求迈腾之后直接循环到基础车，但当前目录已有后续车型。未修改该无关断言。用户随后明确要求仅做必要测试、轻量 build 和 Release 发布，因此没有运行全量核心或 systems 自测。

## 轻量构建

- `pnpm run build -BasicValidation`：通过。类型检查、区域基线校验、Vite 暂存构建和正常 dist 发布完成；按用户指示跳过全量核心自测。
- 保留 Vite 原有大包体积提示。
- [构建日志](../artifacts/driver-view-calibration-2026-12-02/light-build.log)。

## Release 发布

- `pnpm run desktop:build`：通过。
- `node scripts/desktop-package.mjs`：通过，整包发布到 `D:/DriverSchoolRelease/DriverSchool-win32-x64`。
- 正式 `DriverSchool.exe` 启动检查通过，包内 dist 入口与本次构建一致；秦 PLUS 在科目二训练场进入驾驶，约 8 秒加载完成，未捕获运行异常或失败资源请求。
- [发布日志](../artifacts/driver-view-calibration-2026-12-02/release-package.log)、[启动检查](../artifacts/driver-view-calibration-2026-12-02/release-smoke.json)、[正式包驾驶截图](../artifacts/driver-view-calibration-2026-12-02/release-qin-driver-view.png)。

射线回归是上述有限坡度、姿态和距离的几何检查；最终坐姿、画面与驾驶感受由用户评估。
