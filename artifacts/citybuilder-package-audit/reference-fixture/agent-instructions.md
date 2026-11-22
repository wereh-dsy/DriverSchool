# Agent 全城工程实现指引 — 完整参考线验证

> **协作前提**：City Builder 已经完成整座 `完整参考线验证` 的整体规划。你现在接收的是**完整城市工程包**（而非孤立局部施工单），请在理解全城拓扑与总体设计原则的前提下统一施工与细化。

## 第一阅读顺序
1. 阅读 `manifest.json` 与 `CITY_OVERVIEW.md`，建立全城空间骨架与坐标系印象（`+X` 东、`-Z` 北、`+Y` 上，单位米）。
2. 全局设计原则已纳入 CITY_OVERVIEW.md；不要再次读取一份相同副本。
3. 阅读 PLAN_INDEX.json；按需查询实体的 planningIntent，planning/intent-rules.json 仅集中保存定义、来源及兼容覆盖。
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

## 快速路特殊强制断面规则
- **所有快速路/高速公路主线**（`presetId === 'expressway' || 'highway'` 且非 `serviceRoad`）：**严禁设置人行道和非机动车道**（`sidewalkWidth = 0`，`bikeWidth = 0`）。
- **辅路与普通城市道路**保持独立断面，按各自等级配置保留人行道和非机动车道。

## 按需读取命令
Node 20+，无需安装依赖，在解压目录执行：
```sh
node query-plan.mjs index
node query-plan.mjs road "Road ID" --context
node query-plan.mjs interchange "Interchange ID" --context
node query-plan.mjs at "roads/road-network.json#/roads/0"
```
road 返回所选道路的完整几何；邻路和手动路口密集曲线默认返回权威位置，--exact --context 可取得全部局部精确数据。所有环境、区域、参考线、约束、备注、未决问题及其他对象均可通过 PLAN_INDEX 的 collections / at 访问；施工代码可直接读取精确 JSON，无需把全部坐标放入模型上下文。
