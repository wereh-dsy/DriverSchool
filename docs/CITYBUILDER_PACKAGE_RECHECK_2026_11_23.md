# 当前 Agent 完整城市工程包复核

2026-11-23。只审计用户指定 `C:/Users/dsy/Downloads/新城市.city-package.zip` 的固定快照及当前导出/查询代码，不作工程制作前后比较。项目 revision **2365**，工程包 schema **3**。用户停止浏览器检查后未再操作浏览器，后续检查直接读取给定 ZIP。

## 结论

**未发现当前 ZIP 存在整城重复导出、历史快照泄漏或反复追加导致的异常膨胀；存在局部查询的上下文冗余，以及少量编辑器备用几何进入交付包的问题。** 较大的道路与路口数组不直接判为可删冗余。当前 12,278 个道路控制点和用户手工路口曲线都应保留精度。

| 当前快照指标 | 实测 |
| --- | ---: |
| ZIP 字节 | 937,772 |
| 解压字节 | 4,271,481 |
| 文件数 | 34 |
| 全部文本 Token 估算 | 2,566,559 |
| CITY_OVERVIEW Token 估算 | 9,680 |
| PLAN_INDEX Token 估算 | 62,498 |
| JSON 最大嵌套深度 | 7 |
| 紧凑 JSON 几何数组字节 | 1,584,292 |
| 精确重复 JSON 子树字节 | 252,737（7.63%） |

Token 使用现有 lexical-v1 估算，非实际模型 tokenizer，不能当作计费值。重复子树统计排除重复父节点内的重复计数，但包含必要重复模板、约束与 ID，不等于全部可删除空间。

当前规划：67 条道路、169 个路口、225 个交叉、16 个立交、192 个 Movement、24 个道路结构、26 个设施、4 条路线、2 个收费站、4 个环岛；当前没有匝道参考线。ZIP 中仍保留完整精确模块，未发现原始正式地图、EngineeringWorkspace、undo/redo、previousUnits 或渲染缓存被打进包。只保留一份全城 SVG；JSON 采用紧凑序列化。ZIP 同时使用 DEFLATE 与对不值得压缩的小文件使用 Store，属于正常行为。

## 主要占用

| 文件 | 解压字节 | ZIP 内字节 |
| --- | ---: | ---: |
| roads/road-network.json | 1,184,617 | 247,070 |
| intersections/junctions.json | 1,007,136 | 197,799 |
| preview/city-overview.svg | 919,528 | 324,302 |
| infrastructure/signals.json | 422,747 | 40,525 |
| intersections/movements.json | 133,012 | 7,711 |
| PLAN_INDEX.json | 121,469 | 20,216 |
| intersections/interchanges.json | 78,080 | 10,873 |
| planning/constraints.json | 53,104 | 4,552 |
| spatial/facilities.json | 49,706 | 8,511 |
| intersections/roundabouts.json | 47,639 | 6,140 |

SVG 预览占 ZIP 内 324,302 字节，约 34.58%，是目前最大的单文件压缩载荷；它是明确隔离的可选阅读材料，不应计入 Agent 首轮必读上下文。道路控制点和手工路口曲线仍是精确 JSON 的主要载荷，不能为缩小体积擅自删点或减精度。

## 当前代码中的具体问题

### 1 局部查询仍注入整份快速路系统

位置：`src/citybuilder/CityPackageQuerySource.ts:79`，shared 的 `expresswaySystem: read('roads/expressway-system.json')` 没有按所选道路过滤。

真实“上海路”查询返回完整快速路字段 **16,576 字节 / 9,330 估算 Token**。其中工程排除记录为 **67 条 / 14,363 字节 / 8,160 估算 Token**，67 条的 roadId 都不属于所选道路。这里的 9,330 是整个字段成本，不能把所有全局规则也算成无用数据；但明确存在没有做局部筛选的额外上下文。

建议仅在查询投影中筛选与当前道路、相关道路/障碍物有关的排除记录和结构 ID；全局 mainlineRules 保留。权威文件继续完整存放，不删除规划决定。此项是最直接的代码改进点。

### 2 道路查询缺少不展开坐标的轻量入口

位置：`src/citybuilder/CityPackageQuerySource.ts:121–123`，road 命令无条件把完整 road 放到结果中；`--exact` 只影响部分其他对象，不能控制本路坐标。

当前“临江快速路”有 **2,299 个控制点**。真实 `road <ID> --context` 输出 **334,238 字节 / 192,877 估算 Token**，其中 road 字段本身约 120,251 Token。坐标是当前规划数据，不是 stringify 又生成的采样点，不能直接视为错误或删除。

建议增加显式的道路摘要读取方式，保留精确数据定位和完整读取命令。这样 Agent 获取限速、车道、结构、连接与约束时不必同时接收全部坐标；施工代码再直接读取 JSON。现有完整命令的语义可以保留，避免破坏已有调用。

### 3 设施导出把切换形态的备用几何一并带入

位置：`src/citybuilder/CityPackageExport.ts:694–697` 的 `...f`；来源为 `SpatialPlanning.ts:284–306` 为点/面切换保留的 savedPoint / savedPolygon。

当前有 **14 份 savedPolygon**，逐值均与其当前 geometry.points 相同，总计 **6,593 紧凑值字节**。这是已经确认的重复备用几何，但规模很小，不是大文件主因。Builder 内部需要它恢复形态，本轮没有清理内部存储。

如后续修复，应只处理工程包 DTO，并仅在与权威几何完全相同时用引用或省略重复值；不能不分当前/历史内容就删除所有 savedPoint / savedPolygon。

## 其余代码检查

buildCityExportPackage 为保护源规划使用 structuredClone(source)，随后创建模块 JSON、索引并计算清单；没有发现把新包回写到项目或向已有 files 累积追加的逻辑。它仍会克隆最终不交付的项目字段，可能有额外内存开销，但未读取内部 CityProject、未测可靠峰值，不能把这个潜在开销报告成当前已证实的内存故障。

重复子树中较多是信号相位模板与设施备用边界，未发现完整 Road 被 Corridor、Junction 或 Bridge/Tunnel 再嵌入。结构合并历史仅输出元数据，未输出嵌套 previousUnits。索引使用 ID 和 JSON 指针，新增收费站/环岛/路线数据也可独立查询。

## 当前读取实测

| 命令对象 | 输出字节 | Token 估算 |
| --- | ---: | ---: |
| 临江快速路及上下文（2,299 控制点） | 334,238 | 192,877 |
| 上海路及上下文（10 控制点） | 98,212 | 53,296 |
| 临江快速路邻接摘要 | 12,298 | 6,315 |
| 选定立交及上下文 | 240,655 | 130,482 |

首读概览加索引约 **72,178 Token**，另加实际所选局部输出；不需要读所有 2,566,559 Token。即便 ZIP 不大，某些默认查询依然很重，应与压缩文件大小分别评价。

## 验证及范围

- 对收到的实际 ZIP 校验 CRC，验证 33 个清单成员的字节数和 SHA-256；包验证器通过，索引实体/集合指针通过。
- 执行包内查询脚本前，确认它逐字等于当前仓库生成脚本；道路、邻接、立交、设施、路线、收费站、环岛查询通过。所选道路的完整坐标与原模块逐值一致。
- 固定当前包内容调用压缩函数三次，均 **937,772 字节**，SHA-256 完全一致。这只验证打包阶段稳定，不等同于测试编辑、保存、重新导出整个生命周期。
- 本次未修改任何生产代码、项目数据或正式地图；没有执行游戏构建、全量测试或地图诊断。仅新增审计证据和本报告。

输入 ZIP SHA-256：`d8c49a69ad1f8046475d96f8a3423f35b63ca9d801be42eff59f11565d4da0d6`。

逐文件统计：[files.csv](../artifacts/citybuilder-package-recheck-2026-11-23/files.csv)；原始测量：[metrics.json](../artifacts/citybuilder-package-recheck-2026-11-23/metrics.json)；查询与打包校验：[validation-and-queries.json](../artifacts/citybuilder-package-recheck-2026-11-23/validation-and-queries.json)；局部字段占用：[query-field-analysis.json](../artifacts/citybuilder-package-recheck-2026-11-23/query-field-analysis.json)。
