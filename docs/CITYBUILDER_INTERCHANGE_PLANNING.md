# City Builder 快速路、高程与立交规划交付

本轮在现有 CityPlan、RoadPath、RoadSection、PlanningWorkbench、工程任务包、版本冲突审查和事务撤销上扩展，没有重建编辑器，没有修改正式地图或驾驶游戏模块。Builder 负责绘路、简单交汇、方向需求和二维参考意图；Agent 负责实际互通、匝道、复杂高程及桥隧工程。

## 快速路与辅路

1. 顶部“新建道路”选择快速路，使用普通点击/拖动绘路，Enter 完成。
2. 画路栏选择地面、高架或隧道，高架参考高度和隧道深度相对局部地形；可勾选双幅。
3. 选中道路，在道路属性修改等级、名称、限速和车道；结构与高程在独立卡片中调整。
4. 快速路快捷卡可一键生成双侧辅路。道路建设中的组合道路支持单侧或双侧，间距和初始预设可选；不点击生成即无辅路。
5. 两侧辅路分别为正向和反向单行，并保存 `serviceRoad.corridorId/mainRoadId/side`。道路、名称、限速和断面独立，关联记录 `follow=false`，主线之后改形不会覆盖辅路。
6. 双侧地面辅路和横向城市道路通过 `ServiceJunctionGroup` 统一管理，保留两个底层 Junction；共享信号配时，宽中央区域不重复布置内部停止线。主线同高也参与的特殊复合场景仍交给 Agent。

## 高程与交汇管理

- 新道路的 `elevationModel` v1 保存结构、相对参考高度与少量锚点，实际道路高程为当地地形面与平滑相对高度叠加；结构标签不参与同高判断。
- 规划底面默认 0m，可为地形多边形指定面标高；已有 XYZ 地形顶点用局部平滑插值。这里只表达规划地形，不声称读取真实游戏地形网格。
- 未调整的旧 RoadPath 保留其原始世界坐标和高程键，避免迁移时抬高/压低旧设计；选定结构后启用相对地形模型。
- 在结构卡点击添加锚点，再点道路；侧栏可拖动锚点高度滑块、删除锚点。地图显示选中道路的锚点，折叠纵向高度示意可对照地形；高程提示图层用于局部空间检查。
- 交汇先进行二维几何检测，再逐交叉点比较实际纵断面高度，使用 1.2m 同高容差。不同高度自动保持分离，不创建平面 Junction，也不弹窗。净空不足在局部设计提示中警告。
- 按最新反馈取消全部交汇弹窗。新建道路的所有同高交叉默认 `decision=pending`，不建立交通连接。选中道路后，顶部“交汇管理”列出每一个交叉，可选择不连接、普通平交、A/B 上跨或下穿、Agent 立交；之后可以再改，包括改回不连接。每处独立保存。
- 简单上跨优先只抬高一条道路，保留另一条道路；空间不足导致纵坡明显过大时改为 Agent 工程需求。修改和撤销继续使用现有事务。

## 立交方向与参考线

1. 用已有矩形、多边形或套索圈定区域，点“立交规划”；已有方案可重新打开，也可从当前选区新建。参与道路可在侧栏勾选。
2. 按道路真实单/双向属性提取区域进口、出口，生成有向 Movement。连续主线及已有连接显示“已有连接”，不重复要求匝道。
3. 点击方向列表可定位并高亮地图接口。每个方向可禁用或恢复；禁用优先于参考线和预设。
4. 点“选起点画线”，选择行驶方向并点起点道路；按住 F 移动鼠标自由画线，松开后点目标道路。也可按住鼠标拖画，或用“结束轨迹，选出口”按钮。绘制键可改为 B/Q，避开已有工具键；输入表单时不捕获这些键。
5. 采样点自动简化，参考线用细虚线、曲线和箭头表示。中途经过任何道路均不会吸附、建 Junction、产生车道或设施。
6. 点击参考线选择并拖动控制点调整；也可用“参考线”列表选择。每条参考线都有独立删除按钮，不必先在图上选中。删除只清理该路线不再使用的 ReferenceEdge/ReferenceNode；共享边保留给其他路线。方向恢复“尚未决定”，不会被标成禁用。
7. “从参考线分叉”后点明确分叉位置，再绘制并选新出口；新路线共享原路线前缀。绘制新线后点“汇入现有参考线”并点汇入位置，共享原路线后缀。二维相交不会自动连接。
8. 道路删除、方向或接口位置/高度变化时，原参考线保留，显示接口失效；可以选择失效参考线并重新绑定两端，保留中间轨迹。
9. 所有路线在 `InterchangePlan` 中保存；不是 RoadPath，不进入正式道路集合。支持现有保存、JSON 导入导出、撤销和重做。

## 预设与补全

图库按用户指定顺序展示七张原始 PNG：异性苜蓿叶、涡轮、喇叭、菱形、苜蓿叶、x型、四芒星。可放大查看，保留原比例与署名。原来的部分苜蓿叶、定向、多层和 Y 形 ID 仅用于旧方案兼容。

- “按预设补全”：既有连接不重复建设，手绘覆盖对应预设需求，禁用方向绝不补回，剩余方向由预设组织。
- “完全自定义”：仅实现明确参考线；未决定方向不补充。
- 切换预设保留手绘线与禁用状态。删除参考线后保持未决定；用户重新应用预设可再次将该方向纳入补全。

## Agent 工程包

复用 City Engineering Task Protocol v1，无另起一种包格式。示例：`artifacts/citybuilder-interchange/task.zip`，解包目录 `artifacts/citybuilder-interchange/task/`。

- `manifest.json`：文件 SHA-256、版本、底图绑定。
- `task.json`：工程边界、源工具、版本、参与道路和具体 XYZ Connection Ports。
- `context.json`：精确道路纵断面、原生数据、周边对象、地形、走廊、路口与整体辅路路口管理；`presets.interchangePlans` 保存完整规划快照。
- `operations.json`：`parameters.interchangePlan` 包含 Movement 状态、方向、节点/边/参考路径、分叉汇入和共享关系、预设 ID、补全模式及备注；`presetDefinition` 包含模板和默认方向 ID。
- `constraints.json`：起终点、方向、禁止连接、已有连接、工程边界为硬约束；参考形状和预设几何为软约束。Builder 原生导入执行器负责实际有向连接核验；通用协议不会以无向对象关系代替该领域校验。
- `instructions.md`：逐类列出已有、手绘、预设、禁用和未决定方向，强调不重复、不补回和冲突报告。
- `interchange-reference-catalog.json` 与七个 `interchange-reference-*.png`：全部原图随任务导出，索引明确选中类型、来源、尺寸和 SHA-256。ZIP 保存真实图片字节；完整包 JSON 用 base64 表达，完整性校验仍基于原始字节。图片内容只作参考，不能覆盖有向接口、禁用方向和其他硬约束。浏览器项目只存图片元数据，不把原图重复塞进每个方案。
- `preview.svg`：由原始几何和参考边生成的示意，精确几何仍以 JSON 为准。

任务仍需 Agent 实施并返回现有 Result Protocol 补丁，经过版本/哈希、区域权限和差异审查后接受。Builder 不直接调用模型，不覆盖正式地图。

## 参考线和任务删除

- 参考线列表支持直接删除、撤销、重做及保存恢复；不会删除真实道路，也不会误删仍被其他路线使用的共享边。
- 立交侧栏“已委托工程”、道路建设任务列表、原任务工作台和“工程协作”都能删除 Builder 工程任务。
- 删除通过同一个事务清理原生任务、待审查成果、统一协议绑定、相关方案中的任务引用和对象待委托状态，避免任务在另一处列表重新出现。
- 删除任务不删除参考线、接口、已接受的道路和历史变更收据。可撤销恢复任务及绑定；不自动回滚已接受的工程。

## 本轮文件

新增：
- `src/citybuilder/RoadElevation.ts`
- `src/citybuilder/InterchangeTypes.ts`
- `src/citybuilder/InterchangePlanning.ts`
- `src/citybuilder/InterchangeWorkbench.ts`
- `src/citybuilder/ServiceJunctions.ts`
- `src/citybuilder/AgentTaskManagement.ts`
- `scripts/run-citybuilder-interchange-selftests.mjs`
- 本说明。

修改：`CityBuilder.ts`、`CityBuilderRenderer.ts`、`types.ts`、`geometry.ts`、`RoadEditing.ts`、`NetworkPlanning.ts`、`ExpresswayBuilder.ts`、`JunctionBuilder.ts`、`SignalTiming.ts`、`PlanningWorkbench.ts`、`EngineeringProtocolAdapter.ts`、`AgentTasks.ts`、`citybuilder.css`；共享 `cityengineering/Protocol.ts` 与 `EngineeringReview.ts`；两份旧 City Builder 自测中按最新语义调整辅路跟随、黄灯 3s 的明确预期。没有修改驾驶、ADAS、HUD、物理和正式地图文件。

## 限制与职责边界

- 一个局部方向规划最多 12 条逻辑道路；更大区域请分区或直接使用区域 Agent 任务，避免二维编辑产生巨大 Movement 清单。
- 预设是交通组织模板，不包含立交实体算法。实际层数、匝道曲率、纵坡、桥隧、共享实体路段和复杂车道组织由 Agent 完成并审查。
- 规划地形面是轻量标高表达，不是完整地形建模或地质/净空工程校核。
- 整体辅路路口保留多个 Junction，协调信号与外侧标线，不支持全部主辅路同高的复杂复合平交自动工程。
- 旧底层快速路命令保留兼容已有数据和脚本；新匝道 UI 使用参考线，不从参考线生成真实道路。

## 验证

严格 TypeScript 检查通过；本轮相关自测共 105 项通过（立交 15、编辑交互 35、规划 30、绘图性能 8、共享协议 17）。针对性结果见 `artifacts/citybuilder-interchange/validation.json`。检查覆盖地形相对高程、绘路顺序、多层分离、同高决策、独立辅路、整体路口、方向识别、共享参考边、失效重绑、删除、版本与包完整性。
浏览器使用独立验收草案：绘线后道路仍为 2 条；参考方向从 1 增至 2，撤销回到 1、重做到 2；保存刷新后恢复 2 条参考与 1 个禁用方向。直接删除参考线、任务并撤销/重做，刷新后删除状态保持，统一工程列表不再显示已删除任务。多交汇侧栏操作的截图和结果同目录记录。
按要求不运行游戏构建、全量地图 diagnose 或无关测试。


## 验收截图

![多交汇默认不连接并在侧栏逐项编辑](../artifacts/citybuilder-interchange/browser-crossing-sidebar.jpg)

![立交方向与七类预设](../artifacts/citybuilder-interchange/browser-reference-planning.jpg)

![参考线删除后的独立草案](../artifacts/citybuilder-interchange/browser-deletion.jpg)
