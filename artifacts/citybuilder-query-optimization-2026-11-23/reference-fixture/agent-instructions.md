# Agent 全城工程实现指引 — 完整参考线验证

> **协作前提**：City Builder 已经完成整座 `完整参考线验证` 的整体规划。你现在接收的是**完整城市工程包**（而非孤立局部施工单），请在理解全城拓扑与总体设计原则的前提下统一施工与细化。

## 第一阅读顺序
1. 阅读 `manifest.json` 与 `CITY_OVERVIEW.md`，建立全城空间骨架与坐标系印象（`+X` 东、`-Z` 北、`+Y` 上，单位米）。
2. 全局设计原则已纳入 CITY_OVERVIEW.md；不要再次读取一份相同副本。
3. 阅读 PLAN_INDEX.json 的模块和查询说明，用 list 命令发现对象；按需获取实体 planningIntent。
4. 按需载入 `roads/*`、`intersections/*`、`infrastructure/*`、`environment/*` 及 `planning/*` 中的稳定 ID 数据；`preview/*.svg` 仅供视觉辅助参考，**所有精确几何必须以 JSON 为准**。

## 必须严格遵守的 10 项工程准则
1. **先读全城再施工**：理解整座城市的功能布局、主要走廊与水系山体格局后，再进行任何路段或立交工程。
2. **先读整体交通拓扑**：结合 `intersections/junctions.json`、`intersections/movements.json`、`roads/corridors.json` 理解每条道路的身份（主线 / 辅路 / 匝道 / 转换分段）与连贯行驶关系（以指南针地理方位 `北/东北/东/东南/南/西南/西/西北向` 为准）。
3. **严格区分三类规划意图**：
   - `fixed`（已确定规划）：**必须忠实执行**。不得擅自篡改道路名称、走向、连接关系、已选择的平交/立体分离方案、已禁用的立交方向、锁定对象或强制保留设施。
   - `reference`（参考性规划）：**必须作为主要依据**。尽可能保留用户的走廊趋势、匝道参考线意图、河道大致形态和建筑大纲，仅在工程几何衔接或坡度/曲率平滑需要时作合理细化，绝不允许随意推翻重来。
   - `agent_design`（Agent 自主设计）：**仅在用户明确标记为 `agent_design` 的对象和区域内允许自由发挥**，且仍须遵守区域边界、设计要求与相邻道路/水系/地标约束。
4. **普通城市道路以 Builder 规划为准**：不要随意重构或改线已规划好的普通城市道路。
5. **复杂工程在全城语境中实现**：桥梁、隧道、高架引道及立交匝道需兼顾相邻路口间距、净空和过渡段（见 `roads/road-sections.json` 的 `gradeTransitions`）。
6. **区分「用户没有精细设计」与「允许自主发挥」**：立交或地块未画全每条匝道/每栋单体时，请核对 `completion`（`preset` vs `custom`）及 `planningIntent.mode`——`undecided` 状态在完全自定义下不得越权补建。
7. **禁止擅自修改用户明确的道路连接与禁用方向**：`movements.json` 中 `disabled: true` 或 `no-connect` 约束属于硬红线。
8. **局部细化必须顾及周边环境**：任何山体生成、河道景观或建筑群设计均须尊重 `environment/*` 与 `delegated-regions.json` 中的邻近道路、视野和防侵入边界，不得产生孤岛。
9. **局部优化不得破坏全城结构**：保证全城 Road ID、Corridor ID、Junction ID 及命名注册表一致。
10. **如遇不可调和冲突**：优先保证硬约束（`locked` / `fixed` / `must-preserve` / `no-connect`），并在返回结果中明确列出未能满足的具体约束及原因。

## 快速路与高速公路专属断面及衔接规则
- **所有快速路/高速公路主线**（`presetId === 'expressway' || 'highway'` 且非 `serviceRoad`）：**严禁设置人行道和非机动车道**（`sidewalkWidth = 0`，`bikeWidth = 0`）；高速主线严禁平面交叉。
- **辅路与普通城市道路**保持独立断面，按各自等级配置保留人行道和非机动车道。
- **路线编号与收费属性**：普通国省道（如 G107）保持普通道路等级，不得强行升级为高速；高速收费站 (`roads/highway-routes-and-tolls.json`) 为独立规划对象，保持关联连接线原有普通车道数，由 Agent 实现收费广场渐变段、收费岛与 ETC 门架。
- **高速出入口与支路末端衔接**：若指定 `double-trumpet`，须在用户指定的 `highwayAnchor` 与 `localAnchor` 分别布设双喇叭；若指定 `trumpet-to-branch-end`，高速侧从 `highwayAnchor` 引出喇叭并经收费站将全部上下匝道集中接入用户指定的 `branchEndpoint` 城市支路末端。
- **复合环岛** (`intersections/roundabouts.json`)：严格遵循中国右手通行**逆时针环行 (`ccw`)**，按用户指定的 `ringLanes`、各进口 `entryLaneMovements`、中心岛用途及允许/禁用流向构造环形车道，严禁将封闭高速主线直接接入环岛。

## 城市空间规划、设施与道路命名协作规则
- **空间优先级**：已有道路 > 自然水系/铁路/地形 > 城市设施 (`spatial/facilities.json`) > 广场/公园等公共空间 > 城市开发区 (`spatial/development-areas.json`)。不得侵占既有道路或水系，不得因设施包含在开发区内而忽略其中任何一方。
- **设施表达**：无论是点位还是区域模式，设施本体建筑群、出入口、停车与配套广场均由 Agent 统筹建设。
- **道路命名**：`planning/road-naming-policy.json` 中标记为 `user_confirmed` 的道路名称属于硬约束禁止修改；Agent 新增城市道路需按分区命名主题批量输出命名建议清单，而校园/园区/机场/社区内部通道只允许内部标识，不得占用正式城市道路名录。

## 按需读取命令
Node 20+，无需安装依赖：
```sh
node query-plan.mjs list roads --type expressway
node query-plan.mjs road "Road ID"
node query-plan.mjs road "Road ID" --context
node query-plan.mjs road "Road ID" --geometry
node query-plan.mjs road "Road ID" --full
node query-plan.mjs list interchanges
node query-plan.mjs interchange "Interchange ID" --movements
node query-plan.mjs interchange "Interchange ID" --references
node query-plan.mjs interchange "Interchange ID" --geometry
node query-plan.mjs interchange "Interchange ID" --full
node query-plan.mjs at "roads/road-network.json#/roads/0"
```
默认 road / interchange 为 summary，--context 也不展开完整道路或密集曲线。--geometry 返回完整精确几何，不抽样；--full 返回完整对象与局部上下文。旧 --exact --context 保持完整读取语义；原来依赖默认 road 完整控制点的调用改用 --geometry 或 --full。所有既有 facility / area / block / roundabout / toll / route / region / spatial / neighbors / at 命令保留。queryReadingVersion=2 标识此次默认行为变化。
权威数据仍完整保存在原模块，PLAN_INDEX 只提供定位入口；施工代码可直接加载 JSON，不能拿摘要代替精确规划。无归属且无法判断相关性的工程排除记录在 --full 中保留，并在轻量上下文中提供数量和精确位置。SVG 为可选参考，非权威几何、非首读必需文件。
