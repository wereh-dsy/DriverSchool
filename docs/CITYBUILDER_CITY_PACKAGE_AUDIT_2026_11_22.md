# City Builder 完整城市工程包体积与 Token 审计

2026-11-22。仅优化完整城市工程 ZIP；未读取桌面 a.json，未改 Builder 项目存储、道路/路口/高程编辑、车辆或正式地图。审计源为桌面真实“新城市.city-package.zip”，并从当前 Builder 导出按钮重新生成了同体积 ZIP。固定输入项目 ID `city:mwp5w24g:u690b`，revision 1574。

## 结论和实际体积

原 ZIP **没有压缩**，32 个成员全部使用 ZIP Store（method 0）。四份 SVG 预览包含重复道路/环境采样坐标，合计 **2,004,141 字节**，占解压总量 37.56%。道路文件与手动路口几何是其余大头，均保留。不存在把正式地图或 EngineeringWorkspace 整包再复制进这个城市工程包的现象。

优化示例由真实 ZIP 的模块数据调用与新 Builder 导出相同的 `prepareCityPackageReading`、`buildCompressedCityExportZipBytes` 生成，保留相同项目 ID、revision 和规划内容以控制变量。它不是模拟城市，也没有读内部项目文件重建城市。新导出入口已接入该流程；有手绘参考线的样例另通过完整 `buildCityExportPackage` 入口生成。

| 指标 | 优化前真实 ZIP | 优化后同一规划示例 |
| --- | ---: | ---: |
| ZIP 实际字节 | 5,340,229 | 580,477 |
| 解压总字节 | 5,335,347 | 2,459,794 |
| 文本字符数 | 5,306,661 | 2,431,447 |
| 文件数量 | 32 | 28 |
| 所有文本 Token 估算 | 3,102,575 | 1,514,832 |
| 概览 Token 估算 | 4,338 | 5,066 |
| 全城索引 Token 估算 | 57,656 | 27,111 |
| 普通快速路读取 Token 估算 | 859,086 | 27,521 |
| 复杂立交详细模块/查询 Token 估算 | 54,678 | 67,140 |

最后一行查询含参与道路、桥隧、邻接路口、环境和设施约束，原包一列仅统计 interchanges / movements / reference-lines 三份立交模块；原包对应邻接上下文另为 663,530 Token。不能把口径不同的一行理解为“立交查询比原包更贵”。完整工作流采用下方统一累计口径。

**Token 均为估算，不能当作账单值。** 本环境没有对应模型 tokenizer，未安装新依赖。统一采用 lexical-v1：中文/标点约每字符 1 piece，英文连续字符约每 4 字符一 piece，数字约每 3 位一 piece，空白单独计入；没有把字节数直接当 Token。UTF-8 字节、字符、Token 三项独立统计。ZIP 压缩只减少传输/磁盘体积，本身不会降低解压后 Token。

## 逐文件统计和冗余口径

[逐文件 CSV](../artifacts/citybuilder-package-audit/file-metrics.csv) 完整列出两个阶段每个文件的原字节、压缩后字节、压缩方法、字符数、JSON 对象数、数组数、Token 估算及几何量；原始 [before-metrics.json](../artifacts/citybuilder-package-audit/before-metrics.json)、[after-metrics.json](../artifacts/citybuilder-package-audit/after-metrics.json) 包含全部记录和最大重复子树。下表按文件列出体积变化：

| 文件 | 原字节 | 新字节 | 新 ZIP 内压缩字节 |
| --- | ---: | ---: | ---: |
| CITY_OVERVIEW.md | 新增 | 11,984 | 4,213 |
| PLAN_INDEX.json | 新增 | 52,464 | 8,981 |
| agent-instructions.md | 3,848 | 4,451 | 2,725 |
| base/base-reference.json | 170 | 153 | 131 |
| city-overview.md | 10,091 | 移除/合并 | — |
| design-principles.md | 1,298 | 移除/合并 | — |
| environment/building-zones.json | 32,591 | 20,455 | 4,781 |
| environment/rivers.json | 60,550 | 33,787 | 8,452 |
| environment/terrain-zones.json | 17,589 | 9,771 | 2,696 |
| infrastructure/markings.json | 54 | 45 | 42 |
| infrastructure/signals.json | 305,434 | 180,629 | 16,588 |
| infrastructure/signs.json | 22 | 17 | 17 |
| intersections/interchanges.json | 45,255 | 29,958 | 4,955 |
| intersections/junctions.json | 783,874 | 407,300 | 67,676 |
| intersections/movements.json | 64,902 | 50,494 | 3,050 |
| manifest.json | 7,502 | 5,204 | 2,103 |
| planning/annotations.json | 3,841 | 3,067 | 1,201 |
| planning/completeness-audit.json | 5,636 | 4,855 | 981 |
| planning/constraints.json | 22,218 | 18,740 | 1,635 |
| planning/delegated-regions.json | 3,687 | 2,141 | 688 |
| planning/derived-cache-summary.json | 6,925 | 移除/合并 | — |
| planning/global-index.json | 114,693 | 移除/合并 | — |
| planning/intent-rules.json | 70,126 | 1,183 | 739 |
| planning/reference-lines.json | 33 | 28 | 28 |
| preview/city-overview.svg | 666,166 | 666,166 | 238,847 |
| preview/layer-previews/environment-and-delegation.svg | 651,990 | 移除/合并 | — |
| preview/layer-previews/intersections-and-elevation.svg | 347,102 | 移除/合并 | — |
| preview/layer-previews/roads-and-corridors.svg | 338,883 | 移除/合并 | — |
| query-plan.mjs | 新增 | 9,336 | 2,905 |
| roads/corridors.json | 1,632 | 1,112 | 439 |
| roads/expressway-system.json | 12,006 | 9,394 | 2,610 |
| roads/road-names.json | 3,991 | 2,949 | 832 |
| roads/road-network.json | 1,702,304 | 899,657 | 192,385 |
| roads/road-sections.json | 22,257 | 14,279 | 2,992 |
| roads/road-structures.json | 28,677 | 20,175 | 3,697 |

JSON 对象/数组从 18,687/2,044 变为 17,946/2,121，这是索引行格式与冗余字段的变化，不能等同于规划实体删除。30 条路、65 个路口、93 个交叉、15 个当前桥隧结构、6 个立交、72 个 Movement、1 个 Corridor、34 个环境对象全部保留。

几何以 controls / points / polygon / boundary / elevationKeys / anchors 下互不嵌套的最大数组测量，紧凑 JSON 几何字节前后均为 **1,060,707**；占紧凑 JSON 从 57.02% 变为 60.00%。本项目 **10,075 个道路控制点全部保留**，未降精度。SVG 坐标字符从 1,953,052 降为 644,543，仅因默认移除三份重复分层预览；保留的全城 SVG 原文完全相同。

精确重复 JSON 子树（至少 64 紧凑字节、重复父节点内子树不再叠加、跨文件与文件内都计）从 **160,415 字节 / 8.62%** 变为 **102,761 字节 / 5.81%**。这是测量指标，包含必要的重复约束与标识，不能全部视作可删除冗余。Road/Corridor 以稳定 ID 关联；Junction 没有嵌入整条 Road；Bridge/Tunnel 没有嵌入整条 Road；工程包没有 EngineeringWorkspace。底图引用仅 170 字节，sourceKind=blank，没有假设 Agent 能读取本机正式地图。

## 新的读取组织与权威来源

- `CITY_OVERVIEW.md`：保留原全城概览，合并完整用户设计原则，明确坐标、主要路网、走廊、功能区、水系地理、立交、授权边界和未决问题入口。首次阅读无需 SVG 和完整几何。
- `PLAN_INDEX.json`：有列名的紧凑行表；列出全部道路 ID/名称/类型/走廊/数据位置、路口道路关系、桥隧决定、立交参与道路与方向、区域；`collections` 指向其余全部模块集合。每个对象位置均为稳定 `文件#JSON-pointer`。
- 精确数据仍按 roads / intersections / infrastructure / environment / planning 批量组织。没有把每条道路机械拆成文件。控制点权威来源仍是 road-network；手工 laneConnections、结构决定、净空、高程键与锚点、备注和约束原样保存。
- `query-plan.mjs` 使用 Node 内置模块，无需安装依赖。按 ID 查普通道路、邻路、立交、区域，或通过 `at` 读取任意精确 JSON 指针；默认邻路/密集手动路口曲线提供明确的 exactAt，而非把概要冒充精确数据。`--exact --context` 可返回整个局部的全部精确几何，施工代码也可直接加载 JSON，模型无需阅读所有数值。
- `intent-rules` 集中保留 fixed / reference / agent_design 定义和权威位置；逐对象重复意图由原实体 planningIntent 承载。旧包若有不一致的意图映射，会保留到 overrides，查询同时返回覆盖，不静默丢弃。
- delegatedObjects 的重复边界仅在逐值完全相同后替换为原对象 boundaryRef。正样例参考线将共享的完整 nodes / edges 保存一次，各条匝道保留稳定 edgeIds、来源/目标、关联、备注与约束；仅在原 points 与原边序列逐值相同时去掉展开副本。旧包缺少原边图时保留其已有 points，不猜测拆边。
- 默认去掉派生统计和三份分层 SVG。显式 includeDerivedSummary 仍可导出调试摘要，但正常 UI 不再请求它。完整预览仍随包提供。

新生产导出还补足此前选择式 DTO 未覆盖的道路原生属性、sectionCuts、connectionPorts、手动/锁定路口 polygon，以及 source=auto 但 lanePlanSource=manual 的用户曲线；不把用户编辑当作可删除派生缓存。本次固定真实旧 ZIP 的对比不虚构这些旧包从未包含的字段；这些补足由新 Builder 导出路径和针对性样例验证。

包协议名不变，工程包 schemaVersion 从 1 升到 **2**；Builder CityProject schema 和存储保持原样。验证器同时接受 v1/v2。v2 入口改为 CITY_OVERVIEW 与 PLAN_INDEX，旧文件移动/合并关系如上表；Agent 协作的约束优先级不变。

优先级：用户 fixed、locked、must-preserve、no-connect 必须遵守；reference 保留基本意图；agent_design 仅在明确授权内发挥；Builder 自动近似几何只可在这些约束内精调；未决问题完整保存在 completeness-audit 并纳入局部查询。数据文件和所有精确对象都在 ZIP 内，不依赖外部数据库或本机路径。

## 典型工作流实测

真实选择：普通快速路“临江快速路”（`road:mwrm4lvt:l2ty`，10 个控制点）；复杂工程“丰城大道立交”（`interchange:96080a84-ca70-4528-9bef-ad2770cff977`）。本项目立交参考线为 0，不能编造真实参考线读取收益；另有 2 条共享边参考线正样例，参考线模块估算 1,992 Token，已通过真实导出与查询。

| 读取步骤 | 内容 | Token 估算 |
| --- | --- | ---: |
| 1 全城概览 | CITY_OVERVIEW.md，含全局设计原则 | 5,066 |
| 2 全城索引 | PLAN_INDEX.json | 27,111 |
| 3 快速路建设 | node query-plan.mjs road "road:mwrm4lvt:l2ty" | 27,521 |
| 4 邻路与桥隧 | node query-plan.mjs neighbors "road:mwrm4lvt:l2ty" | 2,021 |
| 5 复杂立交及参考线 | node query-plan.mjs interchange "interchange:96080a84-ca70-4528-9bef-ad2770cff977" --context | 67,140 |
| 可选 全部精确局部几何 | 同一立交 --context --exact | 528,806 |

步骤 1–5 合计 **128,859** Token。原包按既有说明全文读取相关模块的同流程口径为 **1,673,501** Token；[workflow-token-costs.json](../artifacts/citybuilder-package-audit/workflow-token-costs.json) 列出每步文件、实际命令、输出字节、字符和 Token，重复输出仍重复计数。原包若由 Agent 自写 JSON 筛选工具也可降低读取量，所以这个对比不是理论最少 Token，也不是“原包所有任务必需读完整 ZIP”。

长路或复杂区域完整坐标输出仍然会很大；可选 exact 模式实测也明确列出，而不隐瞒成本。使用精确文件位置让施工代码直接加载几何，可避免把几十万坐标 Token 填入模型上下文。

## 完整性与验证

真实 ZIP 的 20 份权威 JSON 全字段、浮点数和数组顺序逐项一致；意图重定位和自主区边界重定位分别重建后逐值比较，用户备注、结构合并/独立决定和约束完整。所有索引对象与集合位置可解引用；检查 **1175 条实体关系引用**，当前数据 0 条失效。历史 previousUnitIds 为历史身份，不错误要求已合并对象仍在活动集合中。

原包、优化包、正样例包均由 Python zipfile 实际解压并校验 CRC；优化包使用标准 DEFLATE（method 8），保留 Store 回退。SHA-256 清单与数据位置验证通过；篡改数据的负测试能够拒绝。正式地图 SHA-256 前后一致。

通过：专项真实 ZIP 转换/查询/精度/旧包兼容/正负样例自测、17 项共享工程协议自测、pnpm run typecheck。工程包通用自测 A/B/C 场景通过；D/E 在 buildExpressway → planningTransaction 阶段出现既有重复 Crossing ID（cross:road_binhe:road_zhongzhou:500:500），发生在调用本轮导出函数之前，未修改道路系统去规避。该自测原先还存在缺少 changed 参数的调用，本轮仅将测试调用适配现有签名，并适配 v2 文件名/索引；未弱化断言或跳过失败。日志随审计目录保留。

没有运行游戏 build/发布或全量地图 diagnose。完整性细节见 [integrity-report.json](../artifacts/citybuilder-package-audit/integrity-report.json)，测试脚本为 scripts/run-citybuilder-package-reading-selftests.mjs；逐文件审计脚本为 scripts/audit-city-package.py。

修改模块：CityPackageExport（v2 数据及导出）、CityPackageReading（索引/去重/概览）、CityPackageQuerySource（随包脚本）、CityBuilder（仅 ZIP 调用和提示）、Archive（可选压缩载荷；原默认 API 不变），以及对应测试和本报告。未加入依赖。

交付：[优化后的完整城市 ZIP](../artifacts/citybuilder-package-audit/after.city-package.zip)、[共享参考线正样例 ZIP](../artifacts/citybuilder-package-audit/reference-fixture.city-package.zip)。
