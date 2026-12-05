# 立交方向规划

# 立交设计意图
立交方向规划
预设：涡轮；完成模式：按预设补全剩余方向。
以图 2 的涡轮式转向为参考，读取图中箭头和上下跨关系，避免画成苜蓿叶回环。

## 用户原始参考图
本任务随附用户提供的全部七张原始 PNG，名称、顺序、来源及文件指纹见 interchange-reference-catalog.json。所选类型：涡轮。优先参考 interchange-reference:turbine。 图片为布局软参考，不是精确尺寸、车道或标高；不得替代实际有向接口、禁用方向及手绘参考线。
## 已有连接
- movement:main:forward:entry:30000>main:forward:exit:70000：main · 东向 [id=main:forward:entry:30000, vec=(1.000,0.000)] → main · 东向 [id=main:forward:exit:70000, vec=(1.000,0.000)]
- movement:main:reverse:entry:70000>main:reverse:exit:30000：main · 西向 [id=main:reverse:entry:70000, vec=(-1.000,0.000)] → main · 西向 [id=main:reverse:exit:30000, vec=(-1.000,0.000)]
- movement:cross:forward:entry:30000>cross:forward:exit:70000：cross · 南向 [id=cross:forward:entry:30000, vec=(0.000,1.000)] → cross · 南向 [id=cross:forward:exit:70000, vec=(0.000,1.000)]
- movement:cross:reverse:entry:70000>cross:reverse:exit:30000：cross · 北向 [id=cross:reverse:entry:70000, vec=(0.000,-1.000)] → cross · 北向 [id=cross:reverse:exit:30000, vec=(0.000,-1.000)]

## 已指定参考线


## 由预设补全
- movement:main:forward:entry:30000>cross:forward:exit:70000：main · 东向 [id=main:forward:entry:30000, vec=(1.000,0.000)] → cross · 南向 [id=cross:forward:exit:70000, vec=(0.000,1.000)]
- movement:main:forward:entry:30000>cross:reverse:exit:30000：main · 东向 [id=main:forward:entry:30000, vec=(1.000,0.000)] → cross · 北向 [id=cross:reverse:exit:30000, vec=(0.000,-1.000)]
- movement:main:reverse:entry:70000>cross:forward:exit:70000：main · 西向 [id=main:reverse:entry:70000, vec=(-1.000,0.000)] → cross · 南向 [id=cross:forward:exit:70000, vec=(0.000,1.000)]
- movement:main:reverse:entry:70000>cross:reverse:exit:30000：main · 西向 [id=main:reverse:entry:70000, vec=(-1.000,0.000)] → cross · 北向 [id=cross:reverse:exit:30000, vec=(0.000,-1.000)]
- movement:cross:forward:entry:30000>main:forward:exit:70000：cross · 南向 [id=cross:forward:entry:30000, vec=(0.000,1.000)] → main · 东向 [id=main:forward:exit:70000, vec=(1.000,0.000)]
- movement:cross:forward:entry:30000>main:reverse:exit:30000：cross · 南向 [id=cross:forward:entry:30000, vec=(0.000,1.000)] → main · 西向 [id=main:reverse:exit:30000, vec=(-1.000,0.000)]
- movement:cross:reverse:entry:70000>main:forward:exit:70000：cross · 北向 [id=cross:reverse:entry:70000, vec=(0.000,-1.000)] → main · 东向 [id=main:forward:exit:70000, vec=(1.000,0.000)]
- movement:cross:reverse:entry:70000>main:reverse:exit:30000：cross · 北向 [id=cross:reverse:entry:70000, vec=(0.000,-1.000)] → main · 西向 [id=main:reverse:exit:30000, vec=(-1.000,0.000)]

## 明确禁用


## 尚未决定

## 硬约束
工程范围、起终点道路及实际行驶方向、显式分叉汇入、禁用方向及已有连接不得更改。不得补回禁用方向，不得重复生成已有或参考线覆盖的连接。共享 ReferenceEdge 表示共用有向路径；二维相交不表示连通。
## 软约束
曲线形状、长度、预设几何和 Builder 估算高程可以为工程合理性调整；遇到硬约束冲突必须报告。实际匝道、高程过渡、桥隧、车道和设施由 Agent 设计，以变更补丁返回供用户审查。


用户提供的七张原始 PNG 全部随包附带，详见 interchange-reference-catalog.json。选中类型：涡轮；不得以之前简笔示意替代原图，不得用附图覆盖接口、禁用方向、已有连接或手绘参考线。

来源：builder；协议 v1；任务 task:b5211a22-97a2-4925-b2e0-d21933843f98 r1。
底图 city:mwsq3n5k:cm860 v1；SHA-256 f3dd3ed1ea12f5dec7a4927a057d643b9a1b905626d86fb72ce9c3d76e52cc40。

所有精确 XYZ、曲线控制点、断面、高程及对象关系以 task/context/operations/constraints JSON 为准，不能从 SVG 反推。区域外对象默认只读。先校验任务版本和当前对象哈希；过期必须重新绑定，不能静默执行。

支持 add, update, delete, split, merge, connect, disconnect, replace, generate, preserve, annotate。split/merge 等工程操作须在 changes.json 中展开为明确 add/update/delete，标明 operationId、来源对象和依赖；不得整体覆盖地图。新增对象稳定 ID 并记录 sourceTaskId；修改对象必须有 originalObjectId 和 beforeHash。native 保存完整原生数据，geometry 必须与之匹配。

返回 result.json、changes.json、preview.svg、validation.json、manifest.json，并提供 result-snapshot.json；若交付真实地图，再提供 mapFile 指向的地图文件及 SHA-256。可用共享 buildResultPackage 生成 ZIP，或把文件内容封装为 {files:{...}} 单个 JSON。所有结果必须导入并审查，两个工具都不会直接写正式地图。
