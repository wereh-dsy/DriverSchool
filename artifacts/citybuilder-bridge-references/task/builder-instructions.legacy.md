# City Builder 区域工程任务

立交方向规划

## 用户设计意图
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


## 任务契约
- schema: DesignPatch，taskId=task:b5211a22-97a2-4925-b2e0-d21933843f98，baseRevision=1。
- 区域边界、权限、锁定对象和 Connection Ports 以 engineering-context.json 为准。区域外默认未授权。
- 允许的修改权限：modify-local。接口只允许在 adjustmentRadius 范围内接入；preserveRoad=true 的现有道路不得修改。
- 自主设计工程层数、匝道、桥隧、曲线、纵坡、接入与设施，不要求用户指定每条匝道。不要直接修改正式地图。
- 每条生成道路必须是完整、独立可编辑的 RoadPath，新增内容作为草案。角色与 environmentStyle 描述沿线环境设计意图。
- road/connection/crossing/junction/engineering/marking/signal/streetlight/cityObject/sign/port 均可通过增改删补丁交付。
- value 必须是完整实体，id 必须与 objectId 一致，使用有限 XYZ 米制坐标；道路预设：highway, expressway, arterial, secondary, service, local, ramp, special。
- 对存在先后依赖的修改，用 dependencies 引用修改项 id；部分接受时缺少依赖会拒绝应用。
- 所有接口必须核对位置、方向、高程、宽度与道路身份；未解决的问题放入 issues。
- 所有输出必须先经过导入、权限校验和用户差异审查，不能直接覆盖 CityPlan。

## 实体写法
engineering-values.example.json 提供完整实体写法，示例坐标不是设计结果，请根据实际区域替换。heading 是弧度，0 朝 -Z。道路 controls.y 是基础高程，elevationKeys.y 是附加高程；人工多层工程可直接使用连续 controls.y，避免与 crossing 的自动抬升重复。连接端点需 XYZ 重合；中途道路接入可由工具生成同层 Junction；既有道路端点接入必须增加 explicit connection。只需提供手工工程和特殊设施，常规路口、标线和路灯可由工具派生。
