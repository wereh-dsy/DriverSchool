# 立交方向规划

# 立交设计意图
立交方向规划
预设：苜蓿叶式；完成模式：按预设补全剩余方向。
采用苜蓿叶交通组织，核查交织与集散道需求。
## 已有连接
- movement:main:forward:entry:33333>main:forward:exit:66667：main:forward:entry:33333 → main:forward:exit:66667
- movement:main:reverse:entry:66667>main:reverse:exit:33333：main:reverse:entry:66667 → main:reverse:exit:33333
- movement:cross:forward:entry:33333>cross:forward:exit:66667：cross:forward:entry:33333 → cross:forward:exit:66667
- movement:cross:reverse:entry:66667>cross:reverse:exit:33333：cross:reverse:entry:66667 → cross:reverse:exit:33333

## 已指定参考线
- movement:main:forward:entry:33333>cross:forward:exit:66667：main:forward:entry:40000 → cross:forward:exit:60000

## 由预设补全
- movement:main:reverse:entry:66667>cross:forward:exit:66667：main:reverse:entry:66667 → cross:forward:exit:66667
- movement:main:reverse:entry:66667>cross:reverse:exit:33333：main:reverse:entry:66667 → cross:reverse:exit:33333
- movement:cross:forward:entry:33333>main:forward:exit:66667：cross:forward:entry:33333 → main:forward:exit:66667
- movement:cross:forward:entry:33333>main:reverse:exit:33333：cross:forward:entry:33333 → main:reverse:exit:33333
- movement:cross:reverse:entry:66667>main:forward:exit:66667：cross:reverse:entry:66667 → main:forward:exit:66667
- movement:cross:reverse:entry:66667>main:reverse:exit:33333：cross:reverse:entry:66667 → main:reverse:exit:33333

## 明确禁用
- movement:main:forward:entry:33333>cross:reverse:exit:33333：main:forward:entry:33333 → cross:reverse:exit:33333

## 尚未决定

## 硬约束
工程范围、起终点道路及实际行驶方向、显式分叉汇入、禁用方向及已有连接不得更改。不得补回禁用方向，不得重复生成已有或参考线覆盖的连接。共享 ReferenceEdge 表示共用有向路径；二维相交不表示连通。
## 软约束
曲线形状、长度、预设几何和 Builder 估算高程可以为工程合理性调整；遇到硬约束冲突必须报告。实际匝道、高程过渡、桥隧、车道和设施由 Agent 设计，以变更补丁返回供用户审查。


来源：builder；协议 v1；任务 task:814c1730-5339-4ab2-985f-aa84c9c1fbb9 r1。
底图 city:mwraiwy3:gw6ue v1；SHA-256 ae1ee1bb2515d4b498506b73f725653a9b7c3b2d31db46c170bb119090fc4a3a。

所有精确 XYZ、曲线控制点、断面、高程及对象关系以 task/context/operations/constraints JSON 为准，不能从 SVG 反推。区域外对象默认只读。先校验任务版本和当前对象哈希；过期必须重新绑定，不能静默执行。

支持 add, update, delete, split, merge, connect, disconnect, replace, generate, preserve, annotate。split/merge 等工程操作须在 changes.json 中展开为明确 add/update/delete，标明 operationId、来源对象和依赖；不得整体覆盖地图。新增对象稳定 ID 并记录 sourceTaskId；修改对象必须有 originalObjectId 和 beforeHash。native 保存完整原生数据，geometry 必须与之匹配。

返回 result.json、changes.json、preview.svg、validation.json、manifest.json，并提供 result-snapshot.json；若交付真实地图，再提供 mapFile 指向的地图文件及 SHA-256。可用共享 buildResultPackage 生成 ZIP，或把文件内容封装为 {files:{...}} 单个 JSON。所有结果必须导入并审查，两个工具都不会直接写正式地图。
