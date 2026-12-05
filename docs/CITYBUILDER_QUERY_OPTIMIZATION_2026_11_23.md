# CityBuilder 工程包分级读取与导出优化

2026-11-23。固定输入为已审计的 revision 2365、schema 3 工程包；比较的是同一规划的读取组织，不比较正在继续制作的城市。未读取项目 JSON 或操作浏览器，未改内部存储、正式地图、游戏构建产物。

## 交付与修改范围

工程包 schema 升到 **4**，PLAN_INDEX schema 为 **2**，queryReadingVersion 为 **2**。CityProject 格式及统一工程协作协议不变。验证器保留 schema 1/2/3 的读取能力；新脚本也能查询旧 tuple PLAN_INDEX 模块。

修改文件：

- `src/citybuilder/CityPackageQuerySource.ts`：道路与立交分级读取、分类发现、局部快速路筛选、旧完整命令兼容。
- `src/citybuilder/CityPackageReading.ts`：入口索引、交付备用几何精确去重、单次解析与未变化紧凑 JSON 复用、随包说明。
- `src/citybuilder/CityPackageExport.ts`：设施 DTO 接入、道路长度/宽度标量、schema 与索引验证。
- `scripts/run-citybuilder-query-modes-selftests.mjs`：仅本轮 A–E；含单次 ZIP 写出保护。
- 两个已有测试调用者 `run-citybuilder-package-reading-selftests.mjs`、`run-citybuilder-full-city-export-selftests.mjs` 仅适配入口格式及显式完整参数，本轮未运行这些全量测试。
- 本报告及 `CITYBUILDER_AGENT_GUIDE.md` 的新版本入口链接。

[优化后完整 ZIP](../artifacts/citybuilder-query-optimization-2026-11-23/city-package.zip)；[详细验证与读取量](../artifacts/citybuilder-query-optimization-2026-11-23/validation.json)。

## 入口索引

| 指标 | 原入口 | 新入口 |
| --- | ---: | ---: |
| PLAN_INDEX 字节 | 121,469 | 8,558 |
| lexical-v1 Token 估算 | 62,498 | 4,162 |

新入口只包含城市基本信息、模块路径、对象分类计数、关系/权威来源、查询说明与可选视觉资料位置。不再有全部道路、路口、Movement 的逐对象记录，也没有新增重复对象索引文件。查询脚本在本地按稳定 ID 查找原模块，位置用文件加 JSON 指针表达。

用 `list roads --type expressway`、`list interchanges` 等按需发现对象 ID；`index` 只返回入口。分类还覆盖路口、交叉、结构、走廊、环境/区域、设施、开发区、街区、路线、收费站和环岛。

首读为 CITY_OVERVIEW 与 PLAN_INDEX；SVG 路径被明确标为可选视觉参考。全城 SVG 原文完整保留，不随入口自动加载。

## 命令与兼容

```sh
node query-plan.mjs list roads --type expressway
node query-plan.mjs road ROAD_ID
node query-plan.mjs road ROAD_ID --summary
node query-plan.mjs road ROAD_ID --context
node query-plan.mjs road ROAD_ID --geometry
node query-plan.mjs road ROAD_ID --full

node query-plan.mjs list interchanges
node query-plan.mjs interchange INTERCHANGE_ID --summary
node query-plan.mjs interchange INTERCHANGE_ID --movements
node query-plan.mjs interchange INTERCHANGE_ID --references
node query-plan.mjs interchange INTERCHANGE_ID --geometry
node query-plan.mjs interchange INTERCHANGE_ID --full
```

道路默认 Summary：ID/名称/等级/路线编号、长度、车道与宽度/限速/方向、起终点、高程及结构摘要、路口数量、关键关联、规划意图和精确位置；没有完整控制点。

Context：Summary 加直接路口、邻路摘要、相关 Movement/桥隧/约束及必要快速路、高速公路信息。密集路口曲线、障碍物边界和环岛几何不自动展开，均提供精确位置；手工车道流向关系不因曲线延迟读取而消失。

Geometry：指定道路全部原始 controls（含 XYZ、mode、strength 等原字段）、高程键/模型、几何相关断面/结构范围与转换信息，无抽样、截断、降精度。长度和宽度只是独立摘要标量，不替换任何坐标。

Full：完整道路及局部上下文，邻路和手工路口几何也完整可得。立交各模式分别提供基本类型/参与道路/方向与状态、原始 Movement、用户参考线与工程要求、相关精确几何、完整立交及上下文；禁用方向和自主设计权限保持原值。

默认行为已按要求变轻。原先依赖 `road ID` 的完整坐标时，改用 `--geometry` 或 `--full`；旧 `--exact --context` 保持完整读取语义。已有 `at`、`neighbors`、`facility`、`area`、`block`、`region`、`route`、`toll`、`roundabout`、`spatial` 命令保留。泛化 `at "file.json#/pointer"` 仍返回权威原对象。

旧模块若未提供道路长度标量，复制新脚本查询时会把长度依据明确标为 legacy-control-polyline；新导出使用既有中心线采样实现计算长度标量，精确几何始终读取原控制点。

## 道路读取量

全部 Token 继续用 **lexical-v1 估算**，不是模型 tokenizer 或计费值。以下固定使用同一 revision 的上海路（10 控制点）与临江快速路（2,299 控制点）。旧列来自审计中真实 `road ID --context` 输出；旧版本没有独立 Summary/Geometry 模式。

| 道路 | 旧 Context Token | 新 Summary Token | 新 Context Token | 新 Geometry Token |
| --- | ---: | ---: | ---: | ---: |
| 上海路 | 53,296 | 664 | 25,134 | 808 |
| 临江快速路 | 192,877 | 821 | 56,994 | 120,850 |

临江快速路 Summary / Context / Geometry 输出分别为 1,539 / 110,290 / 200,952 字节。新 Full 为 456,886 Token，属于显式完整精确读取；不拿它和旧轻重口径不同的 Context 作降幅比较。

## 快速路局部过滤

全局 mainlineRules 原样保留。工程排除记录按选定道路、明确关联的交叉/障碍物及结构标识筛选，服务道路/主线及结构 ID 也作局部投影，原始快速路规划文件不改变。

上海路 Context 由全城 67 条收敛为 **7 条明确关联记录**，并非简单按 roadId 丢掉所有其他记录。整个快速路字段从审计中的 16,576 字节 / 9,330 Token，变为 **2,197 字节 / 1,192 Token**。

当前包另有 3 条归属道路无法在活动道路中解析的记录：轻量结果提供数量与权威位置，Full 完整保留。专项加入的未知归属记录也验证能在 Full 找到，未静默删除用户决定。

## 立交读取量

真实选定立交没有手绘参考线，References 的小结果不代表参考线被删。参考线正样例复用既有两条共享边测试文件，验证原参考对象、完整边/节点、备注与几何逐值相同，没有为此再生成 ZIP。

| 模式 | 字节 | Token 估算 |
| --- | ---: | ---: |
| Summary 默认 | 9,732 | 4,951 |
| Movements | 9,544 | 4,874 |
| References（实际为空） | 389 | 190 |
| Geometry | 284,144 | 170,946 |
| Full | 1,275,020 | 754,867 |

旧审计的该立交 Context 为 130,482 Token；新默认 Summary 只需 4,951。完整 Movement 及禁止连接关系仍可以独立读取。

## 设施 DTO 与导出内存

仅在 savedPolygon 与当前生效 polygon 的全部点/属性逐值相同，或 savedPoint 与当前单点几何完全相同时省略交付副本。当前包去掉 14 份相同 savedPolygon、12 份相同 savedPoint；其余 3 份备用 savedPoint 保留。设施模块由 49,706 字节变为 42,083 字节。

不同备用形状的负例（含 1e-9 的坐标差）完整保留；源设施对象及输入模块字符串不变。编辑器内部保存、点/面切换、撤销重做数据未修改。

保留 `structuredClone(source)`：后续 ensure/migrate/sync 函数会写名称注册表、规划意图、结构与旧数据迁移，直接在源对象执行会影响编辑器状态。本轮没有可靠原 CityProject 峰值数据，也未证实需要重构整个迁移链，因此不为代码形式删除隔离副本。

小范围优化是导出准备函数内单次解析、仅在 DTO 改变或旧格式需要紧凑化时重新序列化；已紧凑且未变更的大模块直接复用字符串。没有新增持久缓存、数据库、流式引擎或跨导出状态，未宣称未经测量的峰值内存降幅。

## 唯一一次完整 ZIP 与验证

实际输出 **923,161 字节**，解压 **4,163,828 字节**，仍为 **34 个文件**。输入 ZIP 为 937,772 字节；缩小 ZIP 不是本轮主要目标。完整 SVG 未变，所有原始权威规划字段（仅去重上述完全相同备用形状）、全部道路控制点/高程、路口曲线、Movement、桥隧/合并与独立决定、设施/区域和用户备注都经过原值比较。

完整样例以已给定的 revision 2365 工程包权威模块为输入，调用与生产导出相同的 DTO、prepare、索引、清单验证和 ZIP 压缩路径；没有重建或读取内部 CityProject，也没有再次在制作中的浏览器项目上导出。仅最终成功阶段写出一次 ZIP，脚本存在同路径重复导出保护；此前预检没有生成 ZIP。

通过的必要验证为 A–E：

- A：两条道路的 Summary/Context 不含完整几何数组；Geometry 与 Full 逐值恢复全部控制点及原属性。
- B：普通道路只包含明确关联的排除记录，保留通用规则；未知归属在 Full 保留。
- C：立交 Summary、Movements、References、Geometry、Full 可分别获取；已有共享参考线正样例完整。
- D：相同备用几何可省略，不同仍保留，输入设施不变。
- E：唯一 ZIP 正常解压和 CRC 校验；SHA-256/字节清单、模块路径、分类集合、关键实体 ID 引用有效；原规划精度不变，旧完整参数与旧 tuple 模块读取通过。

`pnpm run typecheck` 通过。正式地图 SHA-256 未变。未运行全量 Builder 自测、全量工程包导出测试、全城 diagnose、游戏 build 或发布。已有大测试仅更新明确受接口改变影响的调用，没有把未执行的测试描述为通过。

## 尚未处理及边界

Context 对贯穿很多路口的长道路仍会较大（本样例约 56,994 Token），但不展开密集几何，也没有人为截断有效连接/约束。Full/Geometry 明确按需且完整，输出可能很大；可让施工代码直接加载 JSON，避免把全部坐标放进模型上下文。

本轮不增加几何分段协议，现有完整 Geometry 与任意 JSON 指针已保证全部精确数据可访问。整项目克隆保留，未作真实浏览器峰值或保存/撤销生命周期的性能测试。
