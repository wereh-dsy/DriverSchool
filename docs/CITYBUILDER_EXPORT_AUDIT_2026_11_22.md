# City Builder JSON 导出体积审计与局部修复

审计日期：2026-11-22。按用户要求，未读取桌面 a.json，也未读取其内容进行统计。本文的 207 MB 数据来自修复前的真实 Builder JSON 下载入口复现；不能据此宣称已确认原文件的具体组成或复现其约 600 万行。

## 结论与入口

确认桥隧连续合并存在指数增长错误：RoadStructures.ts 的 mergeRoadStructures 同时展开 a/b.mergeHistory 的完整旧快照，并在新记录 previousUnits 中再次保存包含相同历史的 a/b。下次合并又复制这两套内容。1 条路、16 个手动结构、15 次合并已产生 **207,138,530 字节、2,392,157 行**。最后三次合并分别为 47,004,811、98,787,556、207,138,530 字节。

实际下载链路：CityBuilder.ts 的 export-raw-json → exportProject → JSON.stringify(project) → Blob → object URL 下载。此前 stringify 使用两空格缩进。导入链路为 importProject → normalizeProject → applyProject → store.save。项目导入一直会生成新的 CityProject ID；Road、Corridor、Junction 等规划实体 ID 不因本次修复改变。

存储位于 ProjectStore.ts：IndexedDB drivergame.citybuilder / projects，keyPath=id，save 使用 put 覆盖同 ID；失败时写 localStorage 的 drivergame.citybuilder.projects，先过滤同 ID 再加入。没有每次保存追加整座城市的逻辑。Builder 的 history/future、geometryPreview 属于实例，未挂入 CityProject。几何与高程采样位于 geometry.ts 的两个 WeakMap 中，也不会随项目 stringify 导出。

完整城市工程包走独立的 buildCityExportPackage / stableJson 链路。本轮未修改工程包格式、Agent 协作或正式地图。

## 字节定位与对象统计

复现数据的顶层 roadStructures 占用格式化字段成员 **207,135,253 字节，99.9984%**；其紧凑值为 46,129,957 字节。整份紧凑 JSON 为 **46,132,379 字节**，两空格格式化额外产生 **161,006,151 字节，约 77.73%**。深层快照既重复保存数据，又放大每行缩进。

复现项目修复前后：1 条 Road、1 个 RoadSection、0 个 Junction、0 个 Corridor、1 个当前桥梁结构、0 条参考线；2 个真实几何控制点、0 个采样点数组、0 个高程键/锚点。16 个合并前结构仍在恢复树中。顶层规划集合条目计数为 4（Road、RoadSection、Engineering、RoadStructure）；对象数量指 JSON object，不含数组，不等于规划实体数量。

| 复现项目指标 | 修复前同操作序列 | 修复后同操作序列 |
| --- | ---: | ---: |
| 下载 JSON 字节 | 207,138,530 | 59,419 |
| JSON 行数 | 2,392,157 | 1 |
| 紧凑 JSON 字节 | 46,132,379 | 59,419 |
| 道路 / 路口 | 1 / 0 | 1 / 0 |
| 顶层规划条目 | 4 | 4 |
| JSON 对象 / 数组数量 | 196,615 / 147,486 | 313 / 214 |
| JSON.stringify 耗时 ms | 1495.61 | 0.30 |
| stringify 加 Blob 创建 ms | 1825.44 | 0.36 |

耗时是 Node v26.12.0 环境该次导出实测，未作浏览器帧耗时结论；不是统计基准。修复后的同一份模型即使继续两空格格式化也只有 216,752 字节，说明主要收益来自修复重复快照，不能只归功于压缩空白。

前十个最大集合如下（紧凑值字节，父子集合重叠，不能相加；M 表示 roadStructures[0].mergeHistory）：

| 集合路径 | 字节 |
| --- | ---: |
| roadStructures | 46,129,957 |
| M | 46,126,792 |
| M[14].previousUnits | 23,065,067 |
| M[14].previousUnits[0].mergeHistory | 23,061,548 |
| M[13].previousUnits | 11,532,358 |
| M[14].previousUnits[0].mergeHistory[13].previousUnits | 11,532,358 |
| M[13].previousUnits[0].mergeHistory | 11,529,013 |
| M[14].previousUnits[0].mergeHistory[13].previousUnits[0].mergeHistory | 11,529,013 |
| M[12].previousUnits | 5,766,005 |
| M[13].previousUnits[0].mergeHistory[12].previousUnits | 5,766,005 |

重复对象指纹检测发现相同结构快照重复上百到上万次，而不是大量用户道路。例如某份 179,321 字节快照出现 128 次，另一份 89,209 字节快照出现 256 次；这些结果仍有父子重叠。全顶层字段字节/比例、全部对象数量、重复对象、重复几何和前十集合保存在 [before.json](../artifacts/citybuilder-export-audit/before.json) 与 [after.json](../artifacts/citybuilder-export-audit/after.json)。没有把整个 200 MB 文件打印到聊天。

## 既有项目与数据分类

| 仓库既有项目 | 原字节 / 行数 | 紧凑导出字节 | Road / Junction / Corridor / 参考线 | 控制点 / 高程键 / 锚点 |
| --- | ---: | ---: | --- | --- |
| citybuilder-expressway/project.json | 386,212 / 12,785 | 127,118 | 3 / 0 / 1 / 0 | 172 / 0 / 0 |
| citybuilder-interchange/project.json | 26,454 / 911 | 16,637 | 2 / 0 / 0 / 1 | 4 / 0 / 0 |

两个既有文件分别包含 2,185 / 122 个 JSON 对象、185 / 48 个数组；原始文件均未改写。逐项完整 JSON 导出后解析等于原对象。

快速路既有项目的 engineeringWorkspace 为 348,172 格式化成员字节（90.15%），紧凑值 106,875 字节；其中 bindings[0].context.objects 为 82,950 字节。builderSnapshot / builderProtocolObject 确实持久化任务基线、native 对象和道路中心线/左右边界采样，并与当前规划重复几何。这个项目共有 1,360 个 points/polygon 数组条目，1,970 个带 XZ 的对象（包括控制点与各类位置），不是全部渲染采样点。另一个项目的 scope.ports 与 connectionPorts 各为 2,602 紧凑字节。这些属于任务绑定、冲突检查和成果审查协议；不是本轮可随意移除的缓存。保留，未重新设计 Agent 工程包。

| 类别 | 发现与处理 |
| --- | --- |
| 用户规划 | 道路控制点、名称、属性、拓扑、分段规格、结构范围、合并/独立决定、锚点、参考线、Movement、区域、备注及 Agent 结果全部保留 |
| 自动生成的必要规划 | Junction 进口道、laneConnections、连接接口、结构原因等仍原样保存；不能用 source=auto 一概删除 |
| 可重新计算的派生信息 | roadSections、engineering、structureRanges 有兼容视图重复；体积很小，未删除；WeakMap 几何/高程缓存本来就不在原始项目中 |
| 合并恢复数据 | 最新记录 previousUnits 的完整树必须保留；祖先快照在平铺历史索引中的再次嵌入是本次确认的冗余 |
| 临时状态与历史 | Builder 实例上的撤销、重做、预览、渲染状态未导出；不会随无操作下载增长 |
| 原始底图 | 当前空白项目无底图载荷；baseMapReference 是引用元数据，未发现导出入口复制正式地图；未对用户原文件作断言 |

道路分割/偏移会将几何采样转为独立道路的 controls（例如既有项目某道路 127 个控制点）。这可能比手绘点更多，但当前代码对直线再次采样已避免每段固定三倍增长。本轮没有删点、重采样或降低精度。分段转换、高程计算、结构范围修改的增长实测见下表，未发现采样数组不断追加。

## 局部修复与兼容策略

仅修改两个生产模块：

- RoadStructures.ts / mergeRoadStructures：平铺 mergeHistory 保留原有时间顺序、revision、previousUnitIds、备注；旧快照由最新 previousUnits 中的完整子树承载，避免两条路径重复存储。恢复仍使用现有 restoreMergedRoadStructure。增加拒绝同一结构与自身合并的校验。
- CityBuilder.ts / exportProject：改用一次紧凑 JSON.stringify，不深拷贝、不筛字段，继续导出完整 CityProject。

schemaVersion 仍为 1。previousUnits 本来就是可选字段；现有恢复函数只读取最后记录的 previousUnits。新的平铺历史索引与旧读取器兼容，旧完整快照继续可读。

**不会自动清理已经膨胀的旧项目。** 将修复前生成的同一 207,138,530 字节项目交给新导出入口，仅去格式化空白，实际输出 46,132,379 字节、1 行；原始紧凑语义 SHA-256 完全相同，仍可逐层恢复 16 个原结构。不能将它描述成“旧项目自动变成 59 KB”。旧项目残留的重复恢复树保留在内存、自动保存和新导出中；若今后需要专项清理，应先单独备份和验证恢复语义。本轮没有改写 IndexedDB 旧数据、桌面文件或仓库既有项目。

## 实际体积增长测试

通过 CityBuilder.prototype.exportProject 本身生成 Blob 并读取 UTF-8 文本测量，模型操作调用现有 Builder / RoadStructures / RoadGradeTransitions / ProjectStore 路径；测试宿主替代 DOM、计时器和下载动作，不依赖浏览器点击。所有字节均来自真实导出文本。

| 场景 | 修复前字节 | 修复后字节 |
| --- | ---: | ---: |
| 空白项目 | 1,704 | 1,412 |
| 新增一条道路 | 2,828 | 2,101 |
| 累计十条道路 | 12,927 | 8,366 |
| 同一路十次移点 | 12,927 | 8,366 |
| 创建桥梁 | 14,310 | 9,317 |
| 桥梁范围修改十次 | 14,316 | 9,323 |
| 再创建隧道 | 15,676 | 10,264 |
| 隧道范围修改十次 | 15,682 | 10,270 |
| 撤销 | 15,682 | 10,270 |
| 重做 | 15,682 | 10,270 |
| 删除含桥隧的道路 | 13,108 | 8,644 |
| 连续导出第一次 | 13,108 | 8,644 |
| 连续导出第二次 | 13,108 | 8,644 |
| 连续导出第三次 | 13,108 | 8,644 |
| 导入后导出 | 13,108 | 8,644 |
| 保存重开后导出 | 13,108 | 8,644 |
| 新建等级转换点 | 4,687 | 3,271 |
| 移动转换点十次 | 4,753 | 3,325 |

修复后首条普通道路增加 689 字节，后续每条约 696 字节；十次移点维持 8,366 字节。桥/隧范围修改的几字节变化来自数字文本长度，记录数量不增加。删除道路连同结构/区段清理，导出减小；保留的孤立设施记录是现有诊断元数据，不是完整道路副本。等级转换移动后体积仅增加 54 字节、转换点仍为 1，无追加采样。

导入会按既有行为改变项目 ID、更新时间，比较时仅排除这两个元数据，其他字段完全一致。连续三次无修改导出要求文本逐字节相同。合并树也单独验证三次导出相同、实际导入后结构完整、15 次递归恢复后的 ID、类型、范围、原因、用户决定和备注一致。

## 性能和验证边界

导出入口修复前后均为一次 JSON.stringify，没有额外整城 structuredClone。原问题在合并时制造庞大模型；它会连带拖慢后续 structuredClone、撤销快照与自动保存。删除重复生成的历史分支同时减少这些后续成本；本轮没有重构这些流程。完整工程包独立使用 structuredClone 和格式化 JSON，未调整。

修复前复现 JSON.stringify 同步耗时约 1.50 秒，包含 Blob 创建约 1.83 秒；浏览器主线程卡顿风险有代码与 Node 实测依据，但未测量真实浏览器冻结时长。审计记录 heapUsed 前后值，受 GC、基线文件审计和 Blob 解码影响，**不能视为导出峰值内存**；没有可靠浏览器峰值数据，未编造改善数字。

通过：专项 45 个导出测量点、基础 Builder 44 项、统一桥隧 9 场景、等级转换 19 项、pnpm run typecheck。专项包含实际下载入口、线性新增、十次拖点、桥隧修改、撤销重做、删除、导入导出、三次稳定导出、fallback 存储保存重开、合并恢复及正式地图 SHA-256 不变。

全城工程包自测未全通过：场景 A、D/E 调用 rebuildLocalEngineering(p) 时缺少当前签名要求的 changed 集合，报 Cannot read properties of undefined (reading 'has')；其余两个场景通过。通过 esbuild onLoad 在内存中还原本轮两处修改，重复运行得到相同失败（package-before-tests.log），确认不是本轮引入；未修改无关测试或 API。日志位于 artifacts/citybuilder-export-audit/。

按本次执行限制，未运行全量地图 diagnose、整包 build 或发布。IndexedDB 真实浏览器会话与用户原文件未操作；存储重开测试使用既有 localStorage fallback，基础 Builder 自测另验证 keyed read / DB 关闭契约。

新增验证脚本为 scripts/run-citybuilder-export-audit.mjs，默认运行修复后自测；若存在本次修复前生成的项目则额外验证旧大文件，否则仍可独立运行其他专项测试。--before 仅用于修复前实现，不允许用修复后的代码覆写本次历史基线。
