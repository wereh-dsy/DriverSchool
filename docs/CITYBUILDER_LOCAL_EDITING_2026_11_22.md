# City Builder 局部编辑与工程参考图更新

## 道路与路口

- 新道路端点靠近已有路口时优先吸附路口中心，完成绘制后直接接入。已有 T 字路口更新为四臂或实际对应形式，保持原路口 ID、备注和手动配置；不会再生成一份重复的旧路口。
- 绘制途中穿过其他道路仍默认待处理，可在侧栏修改连接方式。不同高程保持立体分离。
- 单方向有两条以上车道且存在对应出口时，最左侧左转专用、最右侧直右、中间直行；单车道及没有相应出口的进口按实际可达方向调整。
- 直行根据实际进出切线判断，不按道路名称或 ID 判断；方向偏差不超过 45° 视为接近直行。显式车道配置继续保留，可恢复自动配置。
- 市区主干路、次干路及快速路参与的普通信号路口默认箭头灯；仅小路参与时默认圆饼。旧项目自动迁移一次，随后手动指定的灯型不会被道路几何更新覆盖。原有黄灯 3s、左转 10s、主干直行 30s、次干 20s、支路 15s、默认倒计时保持。
- 次干路是道路等级，辅路是明确的 `serviceRoad` 关系，二者独立。修复从辅路生成普通平行路时继承辅路身份的问题；侧栏分别展示道路等级和独立道路/快速路辅路身份。

## 环线、自交和局部删除

- 绘路时靠近起点点击即可闭合，仍是一条逻辑道路。平滑环线使用闭合切线，移动首尾公共控制点时两端同步。
- 同一道路可以自交，交点记录两个不同的道路位置；可在侧栏选择平交、立体分离或 Agent 工程。闭合接缝不生成多余路口。
- 待处理的同高交叉也建立可编辑区段边界。路口之间极短的区段保留可见高亮；精确边界采用一致的区段归属，避免选择闪变。
- 路口道路发生显式移动或删除后重新计算拓扑，锁定或已委托状态不会保留失效道路引用。手动设施失去关联时保留并提示。
- 拖动预览合并到动画帧、最多每秒更新十次，不在每个鼠标事件重算工程；预览使用隔离副本，松开后正式更新，取消拖动不丢失已有连接。水域/铁路桥隧只更新受影响道路，移动单个障碍物不再误清除同路其他工程。

## 桥隧操作

1. 选道路，在桥隧卡片直接调整范围、删除，或点击“地图上拆分”后选择分割位置。
2. 邻近或重叠区段可直接合并；混合形式先选整段桥梁或隧道。Builder 确定连续范围，Agent 负责实际工程。
3. 合并结果可“恢复合并前区段”，也可任意位置切开后分别删除。所有操作支持一次撤销。
4. 跨河、湖、铁路默认有桥隧意图。删除建立持久排除范围，刷新或移动道路不会静默补回；只提示缺少桥隧。需要时使用“主动恢复此路自动桥隧”。

## 原图与任务包

七张图片原样保存在 `public/citybuilder/interchange-references/`，顺序为异性苜蓿叶、涡轮、喇叭、菱形、苜蓿叶、x型、四芒星。图库使用原图并支持放大。所有立交任务同时附带七张 PNG，并标明当前选择。

任务继续使用统一工程协议。`interchange-reference-catalog.json` 记录来源、名称、选中类型、图片字节数及 SHA-256；`manifest.json` 校验原始 PNG 字节。浏览器项目中仅保存元数据。无浏览器的任务导出通过延迟加载的原始字节包支持，浏览器使用静态 PNG 资源。

示例：[带全部原图的任务 ZIP](../artifacts/citybuilder-bridge-references/agent-task-with-original-images.zip)。浏览器实际导出也已通过 CLI 完整性校验。

## 主要文件

| 范围 | 文件 |
| --- | --- |
| 道路、路口与交互 | `CityBuilder.ts`、`geometry.ts`、`JunctionBuilder.ts`、`RoadEditing.ts`、`RoadSections.ts`、`PlanningWorkbench.ts`、`SignalTiming.ts`、`SignalDefaults.ts`、`JunctionPresets.ts`、`types.ts` |
| 桥隧 | `CrossingEngineering.ts`、`EngineeringRangeOverrides.ts`、`CityObjects.ts`、`LocalDesignReview.ts` |
| 参考图库 | `InterchangeReferenceCatalog.json`、`InterchangeReferencePayloads.json`、`InterchangeReferences.ts`、`InterchangePlanning.ts`、`InterchangeTypes.ts`、`InterchangeWorkbench.ts`、`citybuilder.css`、七张 PNG、`vite.citybuilder.config.ts` |
| 协议与导出 | `AgentTasks.ts`、`EngineeringProtocolAdapter.ts`、共享 `cityengineering/PackageFiles.ts`、`Archive.ts`、`Protocol.ts`、`types.ts`、`EngineeringReview.ts`、`scripts/city-engineering.mjs` |
| 针对性检查 | `scripts/run-citybuilder-{selftests,planning-selftests,interchange-selftests,bridge-reference-selftests}.mjs` |

以上 Builder 文件路径均位于 `src/citybuilder/`；共享文件按表列目录。没有修改正式地图、驾驶、ADAS、HUD 或车辆物理。

## 验证与限制

本轮针对性检查结果在对应 artifacts 目录记录。严格 TypeScript 检查、道路编辑、规划、立交、桥隧/原图、共享协议与绘图性能检查分别运行。浏览器核对七图加载、真实任务导出，以及桥隧合并、恢复、拆分、独立删除和撤销。

完整游戏构建先因依赖文件访问受限中断；申请正常构建被自动审批拒绝（此前“不构建、仅针对性检查”的要求），因此没有发布可运行产物。不以局部检查声称全量构建通过。

Builder 只确定规划几何、结构范围和交通意图；实际立交、桥隧工程及复杂高程细节仍由 Agent 完成，并通过补丁审查应用。
