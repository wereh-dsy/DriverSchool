# 街区填充工作空间

## 使用

顶部点击「街区填充」。这里使用当前城市项目的简化只读底图，不能修改道路。

1. 放大到需要处理的城区，点击「识别/刷新当前区域」。首次进入且没有街区时自动识别当前局部。
2. 单击选中街区；Shift 点击多选，Shift 拖动框选。拖动地图平移，滚轮缩放。
3. 为选中街区设置填充方向和备注；相邻街区可组成命名片区。可以移出街区或拆散片区，原有意图保留。
4. 外围未闭合区域用「圈选补充区域」逐点绘制，或「自由套索」拖绘，Enter 完成。选中单个区域后用「拖动边界」调整黄色控制点。右键/Esc 取消绘制。
5. 点击「导出 Agent 工程包」，生成统一工程协议 ZIP。任务出现在本工作空间任务列表，可删除和撤销。
6. Agent 返回统一结果 ZIP 或 `{files:{...}}` JSON 后，点击「导入成果 ZIP / JSON」。审查新增/修改/删除和问题，勾选变更，接受选中项。依赖的设施预留必须同时或提前接受。成果进入独立街区规划层，不能写正式地图。
7. 本工作空间提供独立的撤销/重做，包括分组、边界、任务删除和部分接受成果。离开模式会释放临时撤销栈；已经保存的设计、任务和接受成果仍保留。顶部保存或 Ctrl+S 手动保存；没有短间隔自动保存。

## 模块与数据

- `BlockPlanningTypes.ts`：版本为 1 的 `BlockPlanningState`、District、FillableSpace、FacilityConstraintRef、任务记录。用户意图在 `project.blockPlanning`，可重算的多边形在已有 `project.cityBlocks`，来源签名和局部扫描记录在 `project.blockDetectionCache`。
- `BlockDetection.ts`：复用原有空间索引、半边遍历、死端修剪和街区匹配，补充真实拓扑/实际高程判断、局部范围、分段预算及预计算结果合并。没有闭合边界就不造街区、不补公共道路。稳定签名优先，面积/位置匹配次之；不能可靠恢复的已规划边界保留并提示冲突。
- `BlockDetection.worker.ts`：在 Worker 中按局部分区识别，不占用道路画布刷新链。
- `BlockPlanning.ts`：按需迁移旧街区意图、局部来源失效、相邻街区、片区、设施关联、空间排除引用和面积估算。道路、设施只读取，不改写。
- `BlockWorkspace.ts`：独立画布、交互、图层、任务列表、成果审查和规划层撤销。复用既有相机坐标转换。返回道路模式后终止 Worker、移除监听、释放画布/缓存，不重建道路。
- `BlockPlanningExport.ts`：统一协议任务/结果适配，不调用全城 `builderSnapshot`。
- `CityBuilder.ts`：动态加载入口、道路渲染暂停、快捷键隔离；道路撤销不丢弃独立街区意图。旧「识别街区」入口也进入工作空间。
- `CityBuilderRenderer.ts`：道路模式不再绘制或命中街区多边形。
- `BlockPlanningStorage.ts`：街区层在道路模式以 `blockPlanningArchive` 文本存放，不展开街区多边形和成果对象；进入街区模式或显式导出时才解析。退出时只封装本图层，不复制城市。沿用项目存储 schema v1，旧版展开数据也可读取。
- `ProjectStore.ts`：道路历史借用只通过替换方式更新的街区意图/成果层，避免复制建筑数据；继续使用原项目保存机制。
- `CityPackageExport.ts`：原 `spatial/blocks.json` 增加可选 `blockPlanning` / `blockDetectionCache`，既有格式和旧字段保留。
- `cityengineering/Protocol.ts`：公开已有几何相交查询供此适配器复用；协议版本及标准结果格式不变。
- `types.ts` / `citybuilder.css`：项目的可选街区层及延迟存档字段、独立工作空间布局与状态样式。
- `scripts/run-citybuilder-block-planning-selftests.mjs`：有限路网、设施、统一协议和工作空间/存档生命周期检查；样例输出位于文末所列 artifacts 目录。

## 识别与性能边界

识别只在用户进入工作空间或主动刷新时运行。每次请求最多处理视野中心 4 km × 4 km，分为 2 km 局部块，每块带 1 km 周边上下文。不会用分区边框人为闭合道路。每分区最多 18,000 个边界段，超限会提示缩小范围，已有设计不受影响。分区之间逐个处理，可退出工作空间取消。

地面边界依据道路采样处实际世界高程相对地形的位置；高架、隧道和局部桥隧段不作为地面围合边。不同道路只有已有平交记录、路口成员关系或明确端点连接，且局部高程相近时才在图中连接。河流、湖岸、铁路可以作为空间边界；它们与高架道路的投影交叉不会创建公共路口。道路宽度作为普通填充的退让约束，而不是把中心线围合的全部面积当成可建设空间。

来源签名在进入/刷新时比较，只提示局部失效，不参与道路每次编辑。分区刷新只替换该分区的派生街区，其他街区不重算。未变化的 ID、备注和片区关系保留；失配且已有意图的街区保留原边界并提示，用户可以明确保留或更新。

边界识别不是专业 GIS 土地核算。极窄中分带/小于 1,200 m² 的面会被过滤；立交内部区域、超大/开放街区、上下文不足的分区边缘和复杂重叠边界可能需要手动圈选。由中心线围合的基础 Block 不等于精确剩余建筑用地。

面积使用每街区 48×48 采样估算，按联合占用扣除区域设施、道路宽度和自然/禁建空间；点状设施不扣固定面积。导出保留减法表达式和原对象引用，Agent 必须据此精确裁剪，不能把估算面积作为施工边界。

## 设施和内部交通

区域设施使用原有完整多边形，只关联多个 Block，不拆设施，不删除整个 Block。约束记录通过设施 ID 和 `geometryRef` 引用 context 中的单份完整对象。公园、广场等既有公共对象按其原始区域排除。

点状设施保留原点位和类型。市政府、火车站、体育馆等以 `reserve-before-fill` 传递；普通点状地标为 `preserve-anchor`，不自动当成大型设施。Builder 不生成统一圆形/固定面积预留。Agent 先统一估算设施占地，预留允许跨选中街区；设施冲突不能通过移动点位消除，应报告用户判断。上下文包含已接受的邻接预留，避免其他任务重复施工。

`block-circulation` 是独立规划/游戏运行时交通意图。居住区只有必要的出入口、消防和停车通道；商业区少量服务/装卸连接；工业物流可按货运需求组织内部网络。它不是 `RoadPath`，不加入公共 Junction/Corridor/信号系统。必要的公共道路接口使用 `native.accessPorts` 单独记录，公共道路几何和路口仍只读。

## 工程包

仍使用 `driverschool.city-engineering.task` / `driverschool.city-engineering.result` v1，任务类型 `block-district-fill`，来源 `builder`。

标准文件包括 manifest、task、context、constraints、operations、references、preview、instructions。新增：

- `blocks.json`：稳定 ID、边界、邻接、周边道路、基础状态。
- `districts.json`：当前施工片区和填充意图。
- `facility-constraints.json`：设施 ID、类型、point/area、几何引用、跨 Block 关联、不同约束语义。
- `fillable-spaces.json`：基础边界引用、道路半宽、排除对象引用、面积估算及减法表达式。
- `block-circulation-intent.json`：禁止公共路网扩张及内部交通语义。

context 只提供选中片区、邻接空间和必要设施；公共道路只导出局部中心线片段及其断面/高程意图，不传整城几何。底图包含项目 ID、原始规划 revision、局部来源 SHA-256 和标准设计哈希。保存等纯元数据版本变化不会误判几何冲突；实际道路、设施、边界、填充意图或邻接预留变化会拒绝旧成果，保留原任务，允许重新导出。

结果只允许 `kind=object`、`action=add`，并要求 `native.blockId` 和 `native.fillKind`。fillKind 可为 building、courtyard、parking、green-space、facility-reservation、block-circulation。统一 `reserve-facilities` 操作允许跨选中 Block 预留，普通填充使用 `fill:<Block ID>`。结果必须有稳定新 ID、来源任务、必要依赖、版本及完整性数据。既有公共道路/设施的 update/delete，以及公共道路类新增会被拒绝。

Builder 只展示和记录规划成果，真实建筑、设施、内部交通及其可驾驶接入由 Agent 实施；不写任何正式游戏地图。

## 专项检查

运行 `node scripts/run-citybuilder-block-planning-selftests.mjs`，只用有限样例检查封闭/开放/立体道路、河流铁路边界、跨街区设施、点位语义、面积估算、稳定 ID/分组/备注、局部失效、统一包与模拟结果、越权/过期拦截及 JSON 持久化。

另使用小型 DOM 环境检查工作空间创建/释放、片区拆分/撤销、任务删除/撤销、部分接受/撤销，确认道路与设施对象引用不变。还检查延迟存档/恢复，以及存档不能覆盖公共道路；该检查不代表真实浏览器视觉体验已验收。

可读取实际样例：`artifacts/citybuilder-block-planning/task-example.json`、`task-example.zip`、`result-example.json` 和 `validation.json`。不运行完整 Builder 自测、全城导出/diagnose、游戏构建或发布。
