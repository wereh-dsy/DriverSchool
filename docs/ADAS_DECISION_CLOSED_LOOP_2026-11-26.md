# DriverSchool ADAS 决策闭环修复报告

交付日期：2026 年 11 月 26 日。范围是当前工作区的 ADAS 决策、轨迹、控制仲裁、异常恢复及诊断链路。

C01–C11 的实现已接入执行链。原 Scenario 45、66、73 均通过原有断言；新增 20 项策略专项及 ADAS Correctness 的 27 项检查通过。原 80 个场景中 78 个通过，另外两个及 Visualization 的一条旧期望与本次要求冲突，原断言均予以保留，因此整体回归退出码仍为 1。

详细结果、场景指标和本次源码 SHA256 记录在 [validation.json](D:/dsy/drivergame/artifacts/adas-driving-strategy-2026-11-26/validation.json)。本次未启动游戏，未执行 Production Release、Electron 打包、构建或发布。

## C01 至 C11 的实际修复

| 项目 | 修复结果 | 执行位置 |
|---|---|---|
| C01 局部障碍封锁全走廊 | 有限设施不再收紧整个前视区域的 hardLeft/hardRight；保留各自纵向作用区间，逐条轨迹进行完整 OBB 扫掠。增加跨越纵向错开障碍的两段连续轨迹候选。 | LocalTrajectoryPlanner.update，ADASRoadSurfaceBounds.prepare/contains |
| C02 临时阻塞与永久失败混用 | 预检失败进入临时等待，周期重评估；障碍消失或前向方案可执行时恢复。普通等待经正常制动链保持，不请求双闪、EPB 或关闭 ADAS。已确认的倒车准备及执行仍保留警示。 | ExceptionRecoveryController.stepBlockedRecovery/enterWaiting，ADASController.step |
| C03 人工输入关闭整个 ADAS | 油门边沿触发新规划；转向、制动、油门和换挡可取消当前脱困机动，保持 ADAS 请求。取消后同轮从真实位置、航向和速度重建。人工转向时清理旧局部轨迹的 blocked 标记，避免旧方案继续制动。 | ADASController.step，DrivingStrategyCoordinator.observeDriver，VehicleControlAdapter.apply |
| C04 部分借道依赖整条邻道空闲 | 部分借道独立进入候选，不再以完整邻道 safe 标记作为必要条件；用实际占用宽度、目标预测及完整车身检测裁决。必要的普通实线借道与中央隔离、道路边缘分开处理。 | LocalTrajectoryPlanner.update |
| C05 单一导航候选阻塞后续选择 | 驾驶员灯光意图、车道结束、障碍绕行、超车返回和导航进入有界候选池。局部车身校验失败会回传仲裁，短时拒绝该目标并取消无效变道意图，让下一轮尝试其他方案。 | RouteLanePlanner.update/cancelRejectedLaneChange，DrivingStrategyCoordinator.selectLane/rejectLaneTarget |
| C06 只有横向搜索，没有速度闭环 | 四档速度与横向形状联合评估；以实际初始速度和加速度建立到达时间。SpeedController 与预测共用普通速度误差映射。保留原曲线时重新验证其剩余部分的 v(s)/a(s)，不再被旧几何速度永久限住。 | ADASTravelTimeProfile，fitTimedLocalTrajectoryLimits，timedLocalTrajectoryFeasible，SpeedController.update |
| C07 松手运动状态丢失 | 用连续道路投影统一承接位置、速度切向、横向速度和实际曲率；取消旧验证速度，重新校验 C2 曲线。人工控制期间的车身预测纳入偏航和侧滑；无完整通行解时寻找经车身校验的制动专用轨迹。 | ADASPathMath.physicalPathSlope/physicalPathSecondDerivative/predictADASManualMotion，LocalTrajectoryPlanner.notifyDriverSteeringReleased |
| C08 倒车超时当作完成 | 实际位移、无进展、总超时、后方危险及驾驶员取消分开处理。仅测得目标倒车距离达到要求时提示挂 D；超时或无进展进入明确的失败和接管状态。 | ExceptionRecoveryController.stepBlockedRecovery |
| C09 缺少瓶颈协调 | 基于前视道路宽度、静态占用、双方车身尺寸及到达时间识别单车可通行但双车不可并行的区段，选择通行次序、等待位置和后方错车点。对向车在瓶颈内停车仍保留冲突；在外部停让后重评估。新危险时间窗口可打断迟滞保持。 | BottleneckCoordinator.update/freeWidth，DrivingStrategyCoordinator.beginCycle/selectTrajectory |
| C10 制动归因只看速度命令 | 贯通决策原因、ADAS/驾驶员/异常请求、适配器最终输出及物理执行。记录液压尾压、Auto Hold、EPB、再生和轮端驱动/制动力，保留时间与机动编号。 | VehicleControlAdapter.recordOutput，ADASExecutionDiagnostics.recordADASPhysicalExecution，DrivingGame.frame 中的固定物理步 |
| C11 HUD 与执行轨迹不同 | 路径带从发布的 LocalTrajectoryState 按距离采样。变道计时意图不再独立生成一条冒充执行路径的曲线；等待、重规划、人工接管及残余制动可以显示对应状态。 | ADASVisualizationExtractor，ADASHudOverlay |

所有候选均先过几何、道路边界、合法性、动态占用及动力学检查，再参与评分。候选得分不能抵消一次硬约束失败。

## Coordinator 的真实职责与调用链

DrivingStrategyCoordinator 保存有界的车道候选与轨迹候选，组织四档速度，比较已通过车身校验的具体曲线，执行意图、空间偏好及策略迟滞排序。selectTrajectory 返回的曲线由 LocalTrajectoryPlanner 原样发布，再由横向执行器跟踪；它不是只汇总控制器状态的诊断对象。

正常调用顺序如下：

1. RouteLanePlanner 在 10 Hz 更新道路参考和路线候选；车辆在 120 Hz 持续更新道路投影及机动进度。
2. 20 Hz 收集当前感知和邻道空间，Coordinator 组织意图、瓶颈策略和速度档。
3. LocalTrajectoryPlanner 构造并检验曲线，将可行曲线交给 Coordinator 选择，随后发布选中曲线。
4. ObstacleAvoidanceController 沿该发布曲线重新检查占用和 AEB；TrafficRuleController 产生本轮规则结果，Coordinator 提交规则硬上限。
5. ADASController 合并最终速度及停车约束；LaneFollowingController 和 SpeedController 在 120 Hz 输出正常控制请求。
6. VehicleControlAdapter 按驾驶员分轴控制权、真实碰撞及 AEB 优先级仲裁，进入原车辆输入和物理制动系统。
7. DrivingGame 在物理步后采集实际压力、保持状态和轮端扭矩，补齐诊断。

启用首轮增加一次同轮感知播种：先建立道路参考，再读取实际障碍，更新战略候选，最后发布轨迹。这样不会先用空感知启动局部偏移，再在下一轮用完整变道覆盖它。正常周期仍保留 10 Hz 规划、20 Hz 感知与 120 Hz 控制分层。

速度档最多四档、横向目标最多 16 个、每组形状最多六种，工作池预分配。降速到达时间表仅在上一速度档失败后计算，正常通行不计算未使用的蠕行预测。

## 驾驶策略与状态流转

候选支持 NORMAL_FOLLOW、IN_LANE_OFFSET、EDGE_PASS、PARTIAL_ENCROACH、FULL_LANE_CHANGE、OVERTAKE、LOW_SPEED_CREEP、YIELD_AND_WAIT、BOTTLENECK_COORDINATION、REVERSE_ESCAPE、DRIVER_GUIDED 和 SAFE_STOP。

普通无解会进入 TEMPORARILY_BLOCKED、WAITING_FOR_GAP 或 REPLAN_REQUIRED；原障碍消失、窗口打开或驾驶员输入变化会触发重新搜索。等待恢复每 0.6 秒复评，感知规划同时继续运行。它们不等于真实碰撞锁定，也不要求关闭 ADAS。

满足后方安全及前向脱困条件后，进入倒车准备并提示驾驶员踩刹车挂 R。确认真实挡位且刹车释放后才执行倒车。后方出现危险先停车再复评；只有真实位移达到目标才提示挂 D。四秒没有有效进展或十四秒总超时且距离未完成，会进入 RECOVERY_FAILED，必要时进入 DRIVER_HANDOVER。ADAS 不产生 R、D 或 P 的自动换挡命令。

真实碰撞继续由独立碰撞状态机控制，优先于策略仲裁；普通油门、转向或取消机动不能解除碰撞停车锁定。

驾驶员转向只让出横向控制，制动只让出纵向控制；油门表达继续前进意图，会推动候选重搜。取消机动后不沿用旧轨迹。AEB 和真实碰撞仍可压过人工加速请求。

## 窄路协调的具体边界

协调器沿前视距离计算有效空隙，识别入口、出口和最窄处，比较双方到达、通过及车尾清空时间。已经进入瓶颈的一方具有合理先行偏好；相近到达使用稳定的世界坐标次序，避免双方反复试探。

等待点从入口前的宽区选择，优先选择较宽的位置，等宽时靠近入口。已经在窄处相遇时，向后查找有足够宽度的错车点，将退让距离交给既有严格后方安全检查和人工 R/D 流程。先行决策仍须通过局部动态 OBB 检查，不假定对向车一定会让行。

## 45 66 73 的执行链修复

| 原场景 | 确认并修复的原因 | 最终原断言结果 |
|---|---|---|
| 45 高速静态障碍 | 120 Hz 已进入变道收尾，但 10 Hz 参考线尚未切换时，完整机动被短暂当成部分借道，错误套用蠕行速度上限；旧曲线多项式末端 jerk 还可能被延伸到恒定尾段。 | 通过。最低速度约 106.2 km/h；行车制动减速度 0；未归因制动 0；无 AEB。 |
| 66 超车并安全返回 | 路线规划选定的动力学上限未完整传给局部拟合，粗步长拟合又可能把一次小幅超限变成额外 12% 的长度增长。现在传递同一上限，并在已证实有效的上界内细化长度。 | 通过。完整超越和车尾清空后的返回完成。 |
| 73 人工绕行后松手 | 零停车距离使仍在行驶的车辆进入驻停保持，绕过正常减速；无通行解时横向还可能沿用无效延续。现在区分行驶制动与真实驻停，并校验制动专用轨迹。 | 通过。松手转向最大相邻指令变化约 0.003；新增离线物理测试逐步检查完整车身保持在道路内并继续通过。 |

## 制动诊断与 HUD

诊断对象分别记录决策来源、上一来源与切换时刻、ADAS 油门及制动、驾驶员输入、异常直接请求、最终输出、物理采样时刻、机动编号和实际轮端扭矩。液压压力与 Auto Hold/EPB 使用既有系统的实际状态，未另建制动或车辆传感系统。

当最终制动请求为零但液压尚未释放时，诊断可标为 RESIDUAL_HYDRAULIC；Auto Hold、EPB、再生、动力停车及稳定系统轮端制动分别识别。HUD 可以提示具体保持来源。旧诊断不会因普通等待而清空。

HUD 路径带采用实际发布曲线、实际距离进度及对应目标偏移。字号、高度及原有灯光控制接口保持兼容。

## 修改与新增文件

以下是本次代码范围；工作区原有的其他修改不计入本清单。

| 文件 | 本次内容 |
|---|---|
| [ADASTypes.ts](D:/dsy/drivergame/src/vehicle/adas/ADASTypes.ts) | 策略、恢复状态、轨迹时序及诊断契约，恒定尾段 jerk 语义。 |
| [ADASPathMath.ts](D:/dsy/drivergame/src/vehicle/adas/ADASPathMath.ts) | 运动投影、预测、SAT 净空、到达时间及动力学拟合。 |
| [DrivingStrategyCoordinator.ts](D:/dsy/drivergame/src/vehicle/adas/DrivingStrategyCoordinator.ts) | 新增实际候选仲裁及策略保持。 |
| [BottleneckCoordinator.ts](D:/dsy/drivergame/src/vehicle/adas/BottleneckCoordinator.ts) | 新增瓶颈、等待位置和退让决策。 |
| [ADASRoadSurfaceBounds.ts](D:/dsy/drivergame/src/vehicle/adas/ADASRoadSurfaceBounds.ts) | 新增避障时的道路车身边界校验。 |
| [LocalTrajectoryPlanner.ts](D:/dsy/drivergame/src/vehicle/adas/LocalTrajectoryPlanner.ts) | 连续绕行、独立部分借道、联合搜索、松手承接及制动前缀。 |
| [RouteLanePlanner.ts](D:/dsy/drivergame/src/vehicle/adas/RouteLanePlanner.ts) | 统一车道候选、失败回退、动力学上限传递。 |
| [ADASController.ts](D:/dsy/drivergame/src/vehicle/adas/ADASController.ts) | 调用顺序、重新规划、策略与分轴执行集成。 |
| [ExceptionRecoveryController.ts](D:/dsy/drivergame/src/vehicle/adas/ExceptionRecoveryController.ts) | 可恢复阻塞及真实倒车进度状态机。 |
| [ObstacleAvoidanceController.ts](D:/dsy/drivergame/src/vehicle/adas/ObstacleAvoidanceController.ts) | 同轨迹预测、人工运动、AEB 和已接受避让意图的一致性。 |
| [ADASVehicleDynamics.ts](D:/dsy/drivergame/src/vehicle/adas/ADASVehicleDynamics.ts) | 将真实横向加速度传入 ADAS 状态。 |
| [SpeedController.ts](D:/dsy/drivergame/src/vehicle/adas/SpeedController.ts) | 共享速度误差映射，纠正行驶中错误驻停保持。 |
| [VehicleControlAdapter.ts](D:/dsy/drivergame/src/vehicle/adas/VehicleControlAdapter.ts) | 分轴与异常仲裁、最终请求诊断。 |
| [ADASExecutionDiagnostics.ts](D:/dsy/drivergame/src/vehicle/adas/ADASExecutionDiagnostics.ts) | 新增物理步后制动归因。 |
| [BrakeSystem.ts](D:/dsy/drivergame/src/vehicle/physics/BrakeSystem.ts) | 只读压力与再生抵扣遥测接口。 |
| [DrivingGame.ts](D:/dsy/drivergame/src/game/DrivingGame.ts) | 实际控制输入和物理步后诊断采样。 |
| [ADASHudOverlay.ts](D:/dsy/drivergame/src/vehicle/adas/ADASHudOverlay.ts) | 等待、重规划及驾驶员交互提示。 |
| [ADASVisualizationExtractor.ts](D:/dsy/drivergame/src/vehicle/adas/visualization/ADASVisualizationExtractor.ts) | 实际执行轨迹及状态诊断提取。 |
| [ADASVisualization.selftest.ts](D:/dsy/drivergame/src/vehicle/adas/visualization/ADASVisualization.selftest.ts) | 仅导出现有测试输入工厂供新增测试复用；原断言未改。 |
| [DrivingStrategy.selftest.ts](D:/dsy/drivergame/src/vehicle/adas/DrivingStrategy.selftest.ts) | 新增 20 项闭环与离线物理专项。 |
| [run-driving-strategy-selftests.mjs](D:/dsy/drivergame/scripts/run-driving-strategy-selftests.mjs) | 新增专项运行入口。 |
| [run-driving-strategy-regressions.mjs](D:/dsy/drivergame/scripts/run-driving-strategy-regressions.mjs) | 独立执行每个原场景并保留失败，避免前一个失败遮蔽后续场景。 |
| [run-driving-strategy-performance.mjs](D:/dsy/drivergame/scripts/run-driving-strategy-performance.mjs) | 独立运行原有性能样本及原预算断言。 |

本报告及 validation.json 为新增交付文档。未改地图、车型参数、依赖、Renderer Worker 或加载优化文件。

## 验证结果与旧断言冲突

| 检查 | 实际结果 |
|---|---|
| pnpm run typecheck | 通过，退出码 0。 |
| 新增策略专项 | 20/20，通过。包含居中及错开障碍、部分借道、候选回退、降速窗口、等待复评、人工输入、倒车无进展、瓶颈停车、物理制动和实际 HUD 曲线。 |
| 原 ADAS 80 个场景 | 78/80；06 和 69 为以下保留的旧策略冲突。 |
| ADAS Correctness | 27/27，通过；包括独立完整车身扫掠、真实碰撞和人工 R/D 到完整脱困。 |
| VehicleInputSystem | 168 项断言通过。 |
| ScenarioDebugger | 34 项断言通过。 |
| 原 Visualization | 未通过：在第 3 组信号准备阶段，旧断言要求没有已发布轨迹也绘制 3.5m 横移；后续组不据此宣称全部通过。 |
| 原 ADAS 性能样本 | 1200 步；平均 0.264ms，原平均预算为 0.5ms，断言通过。 |

保留的三项冲突依据如下：

- **06 solid line**：原测试要求普通实线场景绝不借道并停车；本次 C04 明确允许经过完整车身与动态安全校验的必要普通实线借道。失败发生在右侧普通分道线 x=3.40，并非放行中央隔离设施。原断言没有改为接受新行为。
- **69 highway recovery**：原测试要求后方危险时进入永久 BLOCKED_RECOVERY_FAILED；C02 明确要求临时等待与重新评估。后方危险禁止倒车的断言仍通过，未放松后方安全检查。
- **Visualization 第 3 组**：旧输入只有 signaling 意图，未提供已发布局部轨迹，却要求路径带远端偏移 3.5m；C11 禁止用该意图冒充执行路径。新增 C11 专项分别验证真实曲线采样和无曲线时不伪造偏移。

整个综合回归运行器退出码为 1；未删除、放宽原断言或跳过失败场景。未以类型检查、新增专项或历史报告代替完整成功结论。

## 已知限制和后续体验重点

瓶颈协调使用现有道路与参与者预测，没有车辆间通信，不控制或假定对向车主动让行。候选搜索有数量上限，不等于对任意几何场景的全局最优求解；每轮都会以最新数据重新验证。

性能样本的单步峰值约 26.41ms；原断言只约束平均开销，平均通过不构成每个物理步都无峰值的保证。实际浏览器负载下的表现仍需运行体验确认。

旧断言的三项语义冲突需要按本次业务要求更新测试基线，当前交付保留其失败。除这些已识别冲突，最终执行的 ADAS 专项未发现其他失败。原 Visualization 在冲突处停止，其后续组仍需在旧基线调整后完整复核。

后续实机体验应优先观察：居中与纵向错开的障碍、邻道有车时部分借道、松手且带横向运动的承接、油门取消等待后的重新搜索、对向车在瓶颈内外停车、人工 R/D 脱困，以及制动已释放但 Auto Hold/EPB 或尾压仍存在时的提示。导航出口、车型间动力响应和灯光归还也应在这些场景中一并观察。
