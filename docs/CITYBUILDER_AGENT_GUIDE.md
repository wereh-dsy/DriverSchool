# DriverSchool City Builder — Agent 数据与任务包指南

本文档面向接收 City Builder 任务包的外部设计 Agent。City Builder 是独立的二维城市规划工具，不是正式游戏地图格式。

## 1. 启动与保存

双击仓库根目录的：

```text
start-citybuilder.cmd
```

或运行：

```bash
pnpm citybuilder
```

默认地址：

```text
http://127.0.0.1:5198/citybuilder.html
```

City Builder 的项目保存在当前浏览器的 IndexedDB 中，键名：

```text
drivergame.citybuilder
```

项目也可以通过顶部“项目…”或“导出”保存为 `.citybuilder.json`。该 JSON 是 CityPlan 的原始设计源。

**City Builder 不会写入正式游戏地图。** Agent 结果同样不能直接写正式地图。

## 2. CityPlan 核心数据

坐标单位：米。

```text
X  = 东/西
Z  = 南/北
Y  = 高度
```

二维对象使用 `{ x, y, z }`，当前设计阶段通常 `y = 0`。道路纵断面通过道路高程控制点和交叉关系计算。

CityPlan 主要字段：

```json
{
  "schemaVersion": 1,
  "id": "city:...",
  "name": "新城市",
  "revision": 12,
  "origin": { "x": 0, "z": 0 },
  "bounds": { "minX": -1200, "maxX": 1200, "minZ": -900, "maxZ": 900 },
  "roads": [],
  "junctions": [],
  "crossings": [],
  "markings": [],
  "signals": [],
  "streetlights": [],
  "engineering": [],
  "cityObjects": [],
  "waterCrossings": [],
  "agentTasks": [],
  "agentResults": []
}
```

### 2.1 RoadPath

```json
{
  "id": "road:...",
  "name": "未命名道路 1",
  "presetId": "arterial",
  "controls": [
    { "x": 0, "y": 0, "z": 0, "mode": "corner", "strength": 0.65 }
  ],
  "speedLimit": 60,
  "travelDirection": "two-way",
  "lanes": 4,
  "laneWidth": 3.5,
  "medianType": "double-yellow",
  "medianWidth": 1.2,
  "nameRanges": [],
  "speedRanges": [],
  "elevationKeys": [],
  "locked": false,
  "constraints": []
}
```

- `controls` 是完整逻辑道路的控制点，不是工程分段。
- `mode`: `corner` 折线控制点，`smooth` 曲线控制点。
- `travelDirection`: `two-way`、`forward`、`reverse`。
- `medianType`: `double-yellow`、`single-yellow`、`barrier`、`none`。
- `lanes` 是道路总车道数；双向道路通常左右各一半。
- 不要修改 `id`。

### 2.2 Junction

```json
{
  "id": "junction:...",
  "crossingIds": ["crossing:..."],
  "point": { "x": 0, "y": 0, "z": 0 },
  "type": "cross",
  "roadIds": ["road:..."],
  "radius": 17.8,
  "polygon": [],
  "approaches": [],
  "laneConnections": [],
  "signalized": true,
  "source": "auto",
  "locked": false,
  "agentTask": false
}
```

`JunctionApproach` 中包含每个进口道的车道功能：

```json
{
  "roadId": "road:...",
  "t": 0.5,
  "incoming": true,
  "point": { "x": 0, "y": 0, "z": 0 },
  "heading": 1.57,
  "width": 22.8,
  "laneCount": 2,
  "laneMovements": ["left-straight", "straight-right"]
}
```

`laneMovements` 可选值：

```text
left | straight | right | uturn | left-straight | straight-right | all
```

### 2.3 CityObject

```json
{
  "id": "terrain:...",
  "type": "terrain",
  "name": "北山生态山体",
  "geometry": { "kind": "polygon", "points": [] },
  "region": { "minX": 0, "maxX": 100, "minZ": 0, "maxZ": 100 },
  "note": "保留山谷，允许主干路穿越。",
  "status": "confirmed",
  "source": "user",
  "locked": false,
  "constraints": [],
  "agentTaskIds": [],
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z"
}
```

支持类型：

```text
river | terrain | building | landmark | public | custom
```

几何类型：

```text
point | polyline | polygon
```

河流额外字段：

```json
{
  "width": 26,
  "smooth": true,
  "widthProfile": [{ "t": 0.6, "width": 40 }]
}
```

建筑额外字段：

```json
{
  "buildingMode": "point",
  "buildingType": "高层住宅",
  "scaleHint": "large",
  "heightHint": "high",
  "style": "现代",
  "requirements": "底层沿街商业"
}
```

### 2.4 锁定和约束

对象可以 `locked: true`。

`constraints`：

```json
{
  "id": "constraint:...",
  "kind": "must-keep",
  "targetId": "road:...",
  "note": "不得侵入主干路红线"
}
```

`kind`：

```text
must-keep       必须保留
no-intrusion    不允许侵入
avoid           尽量避开
adjustable      可以适当调整
```

Agent 必须遵守锁定对象和 `no-intrusion` 约束。

## 3. 任务包

City Builder 的“任务”工作台导出 `.agent-task.zip`。

包含：

```text
task.json
context.json
preview.svg
instructions.md
manifest.json
result.example.json
```

### 3.1 task.json

主要字段：

- `taskId`
- `title`
- `type`
- `planRevision`
- `cityPlan`
- `targets.cityObjects`
- `targets.roads`
- `targets.junctions`
- `targetRange`
- `geometry`
- `relations.roads`
- `relations.junctions`
- `relations.elevation`
- `relations.waterCrossings`
- `notes`
- `locked`
- `constraints`
- `dependencies`

`task.json` 是结构化主依据。

### 3.2 context.json

只包含任务周边必要环境：

- 周边道路
- 周边路口
- 周边城市对象
- 桥隧工程
- 水系交叉
- 锁定对象
- 空间约束

不要把 context 中的周边对象当作任务目标随意修改。

### 3.3 preview.svg

辅助视觉参考。只用于理解空间关系，不应从 SVG 反推精确坐标。

### 3.4 instructions.md

自动整理的设计要求、锁定项、约束、可自主判断部分和待解决问题。

### 3.5 manifest.json

```json
{
  "version": 1,
  "taskId": "task:...",
  "taskType": "terrain",
  "planRevision": 8,
  "cityPlan": {
    "id": "city:...",
    "name": "新城市",
    "revision": 8,
    "updatedAt": "..."
  },
  "files": {
    "task.json": { "sha256": "...", "bytes": 3176 }
  },
  "dependencies": ["terrain:..."]
}
```

Agent 应检查 `planRevision` 与当前 CityPlan revision 是否一致。版本过期时任务包需要重新生成。

## 4. Agent 返回格式

Agent 返回一个 JSON 修改补丁，不返回整个 CityPlan。

```json
{
  "id": "result:...",
  "taskId": "task:...",
  "planRevision": 8,
  "createdAt": "2026-01-01T00:00:00.000Z",
  "summary": "生成分层山体，保留山谷，主干路两侧退让。",
  "resources": [],
  "issues": ["需要后续确认山体排水"],
  "validation": {
    "passed": true,
    "errors": [],
    "warnings": []
  },
  "changes": [
    {
      "id": "change:...",
      "action": "update",
      "objectId": "terrain:...",
      "object": {},
      "note": "更新山体边界与设计说明"
    }
  ]
}
```

`action`：

```text
add | update | delete
```

规则：

- `add` 必须提供完整 `object`，且 `object.id` 不能已存在。
- `update` 使用原对象 ID，可只提供变更字段和几何。
- `delete` 只能删除存在且未锁定的对象。
- 每个 change 必须有唯一 `id`。
- 所有几何坐标必须是有限数值。
- 修改范围必须在任务授权范围内。
- 不得修改锁定对象。
- 不得侵入锁定对象的“不允许侵入”范围。
- 建筑不得侵入锁定道路。
- `resources` 必须是字符串数组。
- 复杂内容可以写入 `issues`，不要伪造未实现的验证结果。

## 5. 审查和写回

导入结果后：

1. City Builder 校验结果。
2. 地图显示新增、修改、删除差异。
3. 用户逐项勾选修改。
4. 用户接受全部、部分接受或拒绝。
5. 接受后对象 `source` 变为 `agent`，`status` 变为 `agent-result`，并关联任务 ID。
6. 所有修改可通过撤销恢复。
7. 被拒绝的任务不会修改 CityPlan。

Agent 结果不会自动进入正式游戏地图。

## 6. 设计边界

- 不生成三维建筑模型。
- 不生成完整地形高度图。
- 不生成完整道路 CAD。
- 不生成河床、水文或护岸结构。
- 不生成复杂立交自动设计。
- 复杂工程可以整体标记给 Agent，由 Agent 进一步完成。

City Builder 的职责是：

```text
准确空间范围
+ 设计意图
+ 必要上下文
+ 空间约束
+ 可审查的修改补丁
```

## 7. 相关文件

- `src/citybuilder/types.ts`
- `src/citybuilder/AgentTasks.ts`
- `src/citybuilder/CityObjects.ts`
- `src/citybuilder/JunctionBuilder.ts`
- `src/citybuilder/CityBuilder.ts`
