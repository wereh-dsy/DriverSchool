# 2025 Audi RS 7 4.0T Sportback performance

稳定 ID：`audi-rs7-performance-2025`。采用中国市场 2025 年规格、纳多灰车漆、标准 21 英寸十辐星刃轮圈、红色钢制动钳、钛灰外饰及黑色灰缝线运动座舱。程序化网格和合成音频均为本项目制作。

## 资料与采用规格

主要依据 [奥迪中国 2025.Q2 官方车型册](https://www.audichina.cn/content/dam/OneWeb/faw_vw/pdf/2025/rs/RS_7_Sportback_performance_%E8%BD%A6%E5%9E%8B%E6%8A%98%E9%A1%B5.pdf)。该车型册明确区分标准配置和选装；中国版标准最高车速为 250 km/h，德国版标准动态套件的 280 km/h、后轮转向及运动差速器不能直接套入中国标准版。

| 项目 | 采用数据 |
| --- | --- |
| 发动机 | 3996 cm³ 4.0T V8 双涡轮，463 kW（630 PS）@ 6000 rpm，850 N·m @ 2300–4500 rpm |
| 尺寸 | 5008 × 1951 × 1424 mm，轴距 2930 mm |
| 整备质量 / 油箱 | 2185 kg / 73 L；游戏默认 90% 燃油，配置干重扣除相应燃油质量 |
| 轮胎 | 275/35 R21，10.5J × 21；有效负载滚动半径估值 354 mm |
| 底盘 | 前后五连杆、RS 自适应空气悬架、渐进转向、电子驻车 |
| 传动 | 液力变矩器锁止式 8 速 tiptronic，quattro 全时四驱 |

齿比、轮距、制动盘和空气动力学数据补充自 [Audi 官方 performance 技术数据表（2024-06-13，德规）](https://uploads.audi-mediacenter.com/system/production/car_motorizations/1371/file_en/7aec02a9f1cabe15f8d39f349a157b591647bf7e/eTD-Audi-RS7-Sportback-Performance-463kW_240613.pdf)：1–8 挡 4.714 / 3.143 / 2.106 / 1.667 / 1.285 / 1.000 / 0.839 / 0.667，倒挡 −3.317，主减速比 3.204；前后轮距 1668/1650 mm；钢制动盘 420/370 mm；Cd 0.32、迎风面积 2.35 m²。这些机械数据用于同代中国车型的模拟，未将德国车重替代中国车重。

四驱名义前后 40:60，前轴最多 70%、后轴最多 85%；参考 [Audi performance 动力说明](https://www.audi.com/en/high-performance-at-its-most-beautiful-the-audi-rs-7-sportback-and-the-rs-7-sportback-performance-12082/dynamic-power-meets-expressive-design-the-rs-7-sportback-performance-12083)。现有共享 AWD 控制器近似自锁中央差速器，不新增车辆 ID 物理分支；前后轴采用开放式差速器，不默认安装选装的后轴运动差速器。

## 外观、座舱与功能

依据 [Audi 外观说明](https://www.audi.com/en/high-performance-at-its-most-beautiful-the-audi-rs-7-sportback-and-the-rs-7-sportback-performance-12082/exterior-design-12086)，制作宽扁蜂窝 Singleframe、宽轮拱、四门无框侧窗、连续溜背车顶、贯穿尾灯、双侧大椭圆排气和伸缩尾翼。尾翼在 100 km/h 升起，80 km/h 以下回收，回收门限和动作速率为游戏估值。车身、物理轮位与碰撞框共用尺寸；原厂前后悬数据未确认，采用对称包络。灯具接入现有灯光控制器，包含近远光、位置灯、制动、转向、倒车及后雾灯；并非真实矩阵灯自适应遮蔽或激光光学模拟。

依据 [Audi 座舱说明](https://www.audi.com/en/high-performance-at-its-most-beautiful-the-audi-rs-7-sportback-and-the-rs-7-sportback-performance-12082/interior-12098)，制作黑色运动座椅及蜂窝缝线、碳纤维饰件、平底三辐方向盘、随轮转动的拨片、倾斜 MMI 上下触屏和氛围灯。RS virtual cockpit 独立皮肤读取真实转速、车速、挡位、燃油、行程、冷却液及告警；上屏借用 SharedVehicleData 的现有导航、泊车雷达和全景相机，不新建传感器。下屏为空调装饰画面，不提供真实 HVAC 交互。

`T` 通过游戏既有驾驶模式切换 efficiency / auto / RS 1 / RS 2 四套固定预设，联动油门、转向、自动换挡、阻尼、车高与排气声。方向盘 RS MODE 键及上屏 drive select 可直接切换运动预设，VIEW 键切换仪表布局。RS 1/RS 2 为游戏预设，尚无原车完整六模式及自定义功能。空气悬架在运动模式降低 10 mm，普通模式超过 120 km/h 延时降低 10 mm；参考 [Audi 悬架说明](https://www.audi.com/en/high-performance-at-its-most-beautiful-the-audi-rs-7-sportback-and-the-rs-7-sportback-performance-12082/suspension-12093)。使用现有连续 rest geometry 和阻尼模型，未实现低速手动抬升。

启停、Auto Hold、EPB、ABS/TCS/ESC、胎压和普通定速巡航均走原有系统。48V BSG、闭缸、熄火滑行、专用 Launch Control、ACC/BSD、后轮转向、电子最高车速限制均未模拟。渐进齿条用固定等效转向比 15.8 近似。悬架弹簧/阻尼、重心/惯量、涡轮与扭矩曲线插值、胎压 260 kPa 基准、制动扭矩、车漆 RGB、声学泛音和隔音为工程估值。

## 本次验证与交付

用户明确要求不跑全量验证，采用新车专项、类型检查、`pnpm run build -BasicValidation`、桌面构建和完整 release 包发布。没有运行完整 core、systems 或全车平台测试。

专项入口：`scripts/run-audi-rs7-2025-selftest.ts`，使用 esbuild 的 `.png` / `.ttf` dataurl loader 打包后运行。覆盖注册/规格、起动、四驱、自动/拨片换挡、制动/倒挡保护、空气悬架、模型有限值/尺寸/轮位、仪表中控视线、灯光/尾翼与释放。

按用户追加要求校准涡轮瞬态、变矩器锁止、运动油门、换挡衔接与 TCS 请求延迟；保持 463 kW / 850 N·m 上限、2185 kg 默认整备质量及既有轮胎抓地标定。120 Hz 干燥平地、RS 1、静止全油门专项样本为 **3.4667 秒到 100 km/h**，原厂标称 3.4 秒。没有修改速度、位姿或人工增加抓地力。

车身采用连续纵向截面，保险杠、格栅、进气口和长条灯沿同一包络贴合，A 柱下段保持直线、顶部通过连续切线过渡到车顶。风挡、侧窗、B 柱饰板、顶衬和内侧柱盖共用轮廓；同步修复 M4 的 A 柱弯曲。车体采用适量曲面保留肩线与折角，不靠大量细分抹平外形。

仪表补充参考 [2025 RS7 实车座舱近照](https://www.caranddriver.com/photos/g64432161/2025-audi-rs7-performance-test-interior-gallery/) 和 [Audi MY25 官方价目表的仪表说明](https://emea-dam.audi.com/adobe/assets/urn%3Aaaid%3Aaem%3A816e71a0-2de0-4dcb-9a16-8fab3221c0b7/original/as/preisliste_rs-7-sportback_rs-7-sportback-performance.pdf)：RS Sport 双圆表；RS Performance 中央上升转折的转速带、右侧功率/扭矩百分比和增压条，手动挡接近红线时带换挡提示。功率、扭矩、增压直接读取 ICEPowertrain 的实际遥测；G 表读取真实纵横向加速度，缺失数据以横线显示。仪表为独立 RS7 实现，未套用已有 Audi 皮肤。

内饰重做平底方向盘、气囊盖、拇指按键、下辐、拨片、横贯出风口、双触屏、掌托式挡杆、门卡与座椅缝线。仪表 1920×720、MMI 1536×900、共享按键图集 2048×1024；皮革、碳纤维、蜂窝格栅使用可重复程序纹理，未将参考照片直接贴进模型。仪表最多 18 Hz 且按数据变化重绘，drive select 静态页面只在模式或图片就绪状态变化时重绘；静态物件按材质合批；氛围灯以透明渐隐纹理和一个低亮度点光源制作，未给每条装饰灯增加实时光源。

必要专项已通过：RS7 注册/规格、动力及变速箱、制动/倒挡保护、空气悬架、真实模型构造、屏幕视线、RS MODE/VIEW 与 MMI 模式入口、灯光/尾翼/资源释放；M4 原专项通过；两车左右 A 柱直线段最大数值偏差 2.72×10⁻¹⁶ m，顶端切线连续检查通过。最终整车 191 个网格、83,544 个三角面，低于本车专项设定的 200 / 90,000 预算。最终几何统计与渲染检查见 `artifacts/audi-rs7-2025/`，不是整场景帧率基准。

发布与实际 EXE 启动结果记录在 `artifacts/audi-rs7-2025/release-smoke.json`；构建与发布完成前不以本段文字声明通过。

## 按原图再次精校

移除仪表上不属于原图的大幅 RS 标题，按 2025 近照重新安排转速带、数字车速/挡位和功率/扭矩表；使用独立绘制的方形数字与曲线刻度，补齐 C/H、E/F 和底部信息线。上屏改为左侧菜单与原厂风格 drive select 列表；提供高清透明静态车辆示意图，替换粗糙的 Canvas 车辆多边形，不增加实时车辆渲染。

车机示意素材：`src/vehicle/visual/assets/audi-rs7/mmi-car.png`（内置 image_gen 生成，非实车照片或游戏三维模型截图），完整提示词记录在 `artifacts/audi-rs7-2025/mmi-artwork-provenance.txt`。

根据 [Audi 官方静态正前侧照片 A233031](https://www.audi.com/de/bilder/detail/audi-rs-7-sportback-performance-bis-2025-117773)，调整宽六边形格栅、三角外侧进气口、连续折线日行灯、狭窄上部灯片和保险杠包角；重新塑造肩线与门板内凹，固定肩线截面，避免轮拱剪裁引起波纹法线。下包围补齐封闭返回面。车漆、皮革、Alcantara、碳纤维、拉丝饰条和钢琴漆分开校准；皮革与绒面使用共享 512×512 纹理提供表面/粗糙度/凹凸变化，门把手增加真实遮蔽口袋。窗玻璃内外侧保持不同透明度，避免外部观察时座椅像直接暴露在外。

最终轻量构建：`pnpm run build -BasicValidation` 通过（包含类型检查与既有地图基线核验），Vite 24.32 秒，已更新 playable dist；保留项目现有的大 chunk 提示。桌面入口构建通过。完整 release 与 EXE 冒烟以 `release-smoke.json` 的实际记录为准。

真实 EXE 的首轮检查发现车机图片直接创建 DOM img 与 Renderer Worker 的 Canvas-only 边界不兼容，导致场景 4% 处失败。已改为 fetch + createImageBitmap，解码后写入 VehicleAssetRegistry 的共享静态 Canvas；车辆安装在显示资产就绪后才继续预热，释放过程处理解码期间的销毁。专项增加禁止创建 DOM 图片的断言。最终发布结果以下次 EXE 检查为准，首轮失败不算通过。
