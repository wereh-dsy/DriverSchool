# DriverSchool City Builder — Agent 数据与任务包指南

本文档面向接收 City Builder 任务包的外部设计 Agent。City Builder 是独立的二维城市规划工具，不是正式游戏地图格式。

完整城市工程包 schema 4 的入口索引、道路/立交分级查询及旧完整命令迁移，见 [读取命令与兼容说明](CITYBUILDER_QUERY_OPTIMIZATION_2026_11_23.md)。默认查询现在返回摘要；需要原始坐标时使用 `--geometry`，需要完整局部数据时使用 `--full`，旧 `--exact --context` 保留。CityProject 保存格式与统一工程协作原则不变。

快速路走廊、上下桥/落地、真实共用区段、连续路径命名、跨河/跨铁路桥隧与双线铁路，见 [操作与数据说明](CITYBUILDER_EXPRESSWAY_AND_NAMING.md)。常规道路由 Builder 生成草案；桥隧具体结构和复杂互通交给 Agent 完善。

**统一工程协议 v1**：新任务导出和顶部“工程协作”使用与 CityMap Studio 相同的结构化任务/成果协议、SHA-256 清单、版本冲突检查和差异审查。接口、CLI 与原生模型说明见 [City Engineering Protocol](CITY_ENGINEERING_PROTOCOL.md)。本文后续的旧版 DesignPatch 示例保留兼容，不替代统一成果包。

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
http://127.0.0.1:5173/citybuilder.html
```

默认从 5173 选择空闲端口，以启动器打印的网址为准；识别到同端口已运行的 City Builder 时直接复用。`start-citybuilder.cmd` 直接运行本地 Node，使用独立的 `vite.citybuilder.config.ts`，不加载车辆目录或编译正式城市地图。

City Builder 的项目保存在当前浏览器的 IndexedDB 中，键名：

```text
drivergame.citybuilder
```

项目也可以通过顶部“项目…”或“导出”保存为 `.citybuilder.json`。该 JSON 是 CityPlan 的原始设计源。

编辑时默认手动保存：点击顶部“保存”或按 Ctrl+S。修改后只显示“未保存”，不再停顿一秒就自动写入整份项目；关闭或刷新页面时，有未保存修改会提醒。新建、导入、复制及切换项目仍保留其必要的保存步骤。

恢复时只按 ID 读取当前项目。`infrastructureVersion` 标记已生成设施的版本；旧项目升级后标记为未保存，由用户保存，当前版本再次打开时直接复用设施，不重新生成整张路网。

**City Builder 不会写入正式游戏地图。** Agent 结果同样不能直接写正式地图。

画路和延伸时，画布左上角可选择 15°、30°、45°、90° 的角度吸附步长，默认 45°。接近水平、垂直或所选步长方向时自动吸附；Shift 锁定最近的步长方向并绘制直线，Alt 临时关闭道路与角度吸附。已有道路端点/中心线在普通绘制时优先，锁角时只吸附该方向上的真实交点，不伪造连接。黄色辅助线显示当前吸附角度和长度。

选中、悬停或修路时，道路显示中点、等距离辅助点和米/千米刻度，密度随缩放调整。浅蓝空心菱形是临时计算的吸附辅助点，不写入 `controls` 或其他项目节点集合；只有用户实际绘制新路时，所选落点才成为新路的真实控制点。刻度距离沿道路中心线累计，弯路也按实际平面弧长计算。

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
- `src/citybuilder/JunctionPresets.ts`
- `src/citybuilder/SignalTiming.ts`

## 8. 路口预设与信号联动

项目 `junctionPresetId` 决定新路口的默认预设；项目面板也可将其批量应用到未锁定路口。路口的 `layout` 支持标准、紧凑、渠化和环岛，配置、岛体和连接线随项目 JSON 保存。

`junction.signalConfig.headStyle` 只支持 `circular`（直行、左转共用圆饼）和 `arrows`（直行、左转各自独立箭头）。旧 `mixed` 数据在读取时转为 `arrows`。配置包含倒计时显示开关、自动时长倍率、黄灯与全红间隔；可按方向组在 `timings` 中覆盖圆饼、直行和左转的绿灯秒数，方向组使用排序后的道路 ID 数组 JSON 作为稳定 `key`。

默认时长依据道路 `presetId` 和车道数生成，已缩短为规划工具的短周期：主干路直行约 16 秒、次干路约 12 秒、支路约 9 秒，左转约为直行的 45%。手动时长必须保持直行长于左转。所有灯由同一个路口相位表驱动；箭头分阶段放行直行与左转，圆饼按方向组统一放行，每次换相均有黄灯和全红间隔。红灯倒计时表示距该灯下次绿灯的剩余时间。界面实时预览此配时，不在 120 Hz 游戏物理中运行。

停止线沿真实道路中心线寻找 `junction.polygon` 的出口并退让，放在进口车道尽头、铺装路口外；斑马线允许在路口内，来车先到停止线、再到斑马线。方向随当地道路切线调整。停止线只覆盖来车机动车道，斑马线覆盖车行铺装，不覆盖两侧人行道；出口单行道也生成斑马线。拖动与旋转时检查整个标线矩形与道路进口的关系。绘制使用米制实际宽度，缩小时不强制加粗挤掉标线间隔。自动信号灯放在路口对侧并面向来车。信号组由进口方向确定，手工移动灯的位置不改变其联动组。

## 9. 道路整体与可编辑区段

底部“道路建设”打开组合、断面、曲线与纵坡工作台。选中整条路可生成一条或两条平行路、双幅道路、主辅路或非机动车路，设置方向、间距和长度。`roadAssociations` 保存来源与跟随关系；子路控制点或高程被独立编辑后停止自动跟随，保留人工修改。生成道路均为独立 `RoadPath` 草案。

`RoadPath` 是逻辑道路身份，`RoadSection` 是系统维护的连续可编辑范围，不是底层几何 Segment。`roadSections` 根据道路端点、路口、`sectionCuts` 和 `sectionSpecs` 自动维护。`start/end` 是沿中心线归一化的拓扑范围，路口处以中心定位；`visibleStart/visibleEnd` 缩进到道路与路口铺装边界，用于只高亮所选路段。截短后路口参数会按新路径重新映射，空间位置和不受影响的设施身份保持不变。

- “区段选择”：点击路口间道路；“拖选范围”：沿道路拖动；“点击两个分割位置”：任意指定范围。
- “保存区段边界”只增加逻辑分界，不拆散整条道路。“在起点拆分”创建两条可独立编辑且显式连接的路径。
- “仅删除选中区段”“从此截断”“仅断开此端路口连接”含义不同。删除中段生成两个不连接的剩余路径，继承名称、限速、预设、角色与 `parentRoadId`，不会按端点距离自动重连。
- 区域面板“仅删除区域内道路”按多边形裁剪并保留外部部分。锁定道路阻止整次删除，避免部分成功。
- 所有删除均按完整项目事务记录历史：一次撤销恢复道路、路口、设施、接口和关联。自动设施更新；失去关联的人工/锁定设施保留并加入 `orphanFacilities` 提示。

整路或局部替换预设保留中心线、名称、限速与有效连接。`sectionSpecs` 保存局部断面和过渡长度；几何绘制、点击命中、路口车道与配时使用当地断面。曲线优化、端点切线优化和纵坡衔接复用现有 CityMap Studio 的几何基础。参考线、延长线、长度/角度、间距、临时网格和纵断面预览均为辅助，不强制规整道路。

`role` 支持商业、居住、物流、滨水和交通性道路，`environmentStyle` 保存环境意图，不改变道路等级。`guideSigns` 通过 `roadId/targetRoadId` 关联道路；显示名称按当前道路数据解析，重命名不会留下旧目的地文本。

## 10. 区域规划与真实 Agent 工程工作流

底部支持矩形、多边形（Enter/双击完成）、自由套索，以及原有多对象选择。选中路口后可直接打开“区域 Agent 任务”。规则网格、偏移网格、自由街巷和混合路网使用轻量规则填充，设置间距、方向并可指定连接接口；每条草案路可独立编辑。复杂立交不使用预制生成算法。

1. 圈定区域，点击周边道路放置多个 `ConnectionPort`。接口包含道路 ID、弧长参数、XYZ、方向、宽度、等级和调整半径。默认保持原路，可取消保持并明确局部调整范围；锁定道路不可取消。
2. 选择立交、复杂路口、出入口/特殊连接、桥隧、区域路网、沿线环境、建筑或地形任务，填写自然语言意图。权限为 `add-only`、`replace-selection`、`connect-only` 或 `modify-local`。
3. 创建 `AgentTask` 并导出 ZIP。此版本不直接调用模型；导出/导入是可实际执行的协作流程。
4. 外部 Agent 按任务包生成 `DesignPatch` JSON，回到工具导入。界面显示新增/修改/删除、高程、前后数据、接口问题和依赖，逐项勾选后接受；也可拒绝剩余修改。
5. 修改过设计后应更新任务并重新导出。旧版本、摘要不匹配、区域越界、锁定对象、失效引用、ID 冲突和未勾选依赖均阻止应用。完整接受前要求所有接口实际同高程接入；部分接受保留未完成接口提示。

新增任务包文件：

| 文件 | 内容 |
| --- | --- |
| `engineering-context.json` | 精确边界、周边完整道路、端点、路口、连接、设施、桥隧、水系/地形及锁定清单 |
| `engineering-contract.json` | 修改权限、接口及补丁契约 |
| `engineering-values.example.json` | 完整道路、连接、工程与设施写法示例；示例坐标必须替换 |
| `engineering-instructions.md` / `instructions.md` | 用户意图、单位、高程、权限及交付要求 |
| `design-patch.example.json` / `result.example.json` | `DesignPatch` 外层格式 |

```json
{
  "id": "patch:unique",
  "taskId": "task:来自任务包",
  "baseRevision": 12,
  "summary": "工程说明",
  "issues": [],
  "changes": [
    { "id": "change:1", "entity": "road", "action": "add", "objectId": "road:unique", "value": {}, "dependencies": [], "note": "value 应替换为完整 RoadPath" }
  ]
}
```

支持 `road/junction/connection/crossing/engineering/marking/signal/streetlight/cityObject/sign/port`。`value` 必须是完整实体且 ID 一致；普通路口与自动设施可以由工具派生。道路以 `controls.y` 描述基础高程，`elevationKeys.y` 是附加高程；避免与 crossing 自动抬升重复。端点连接必须 XYZ 重合并提供显式 connection，接口只授权指定圆形局部范围，绝不授权改写整条区域外道路。凹多边形按线段交界检查，不能以“两端在内”为理由越过边界。

工作台只检查当前选中道路/圈定区域的有限对象。曲线、路口间距、断面突变、纵坡/引道、交叉等级、水系地形与小三角地块均给出提示；可直接接受可计算的修复、把复杂提示采纳为设计约束、保持现状或创建 Agent 任务。不会自动改写用户设计。

## 11. 本轮针对性验收

`pnpm run selftest:citybuilder`：原有路口、信号、吸附、保存与撤销检查。

`pnpm run selftest:citybuilder:planning`：覆盖道路组合、局部升级、四种路网、曲线/纵坡、路口间删除、单进口断开、中段拆分、设施保护、事务撤销、区域任务/接口/ZIP、补丁权限/依赖/部分接受、存储恢复、ID/版本，以及正式地图文件哈希保护。仅验证 City Builder，不运行驾驶系统或构建游戏。

主要新增实现：`PlanningWorkbench.ts`、`RoadSections.ts`、`RoadEditing.ts`、`RoadSpecifications.ts`、`NetworkPlanning.ts`、`LocalDesignReview.ts`、`EngineeringTasks.ts`、`PlanningGeometry.ts`（均位于 `src/citybuilder/`）。

## 12. 大量对象时的编辑性能

画布仅提交当前可见范围的道路、路口、设施和城市对象，平移/缩放后重新计算可见范围，完整设计数据始终保留。道路曲线、弧长、高程以及河流形状使用可回收缓存；原位拖动控制点、曲线模式/强度、高程或交叉关系变化都会使相关缓存失效。标线复用采样切线并按样式批量提交；选择、吸附和交叉检测先检查空间包围范围，再进行精确计算。连续重绘请求每帧合并一次，拖选时不反复重建右侧表单。

本次涉及 `geometry.ts`、`RoadDrawingSnap.ts`、`CityBuilderRenderer.ts`、`CityBuilder.ts`、`CityObjects.ts` 和 `PlanningWorkbench.ts`，不改变项目存储格式或道路拓扑。

`pnpm run selftest:citybuilder:performance` 检查可见范围绘制、标线批处理、缓存随编辑失效和重绘合并。固定场景含 100 条曲线道路、700 盏路灯，其中 20 条道路位于视图内；同机脚本绘制计算的中位数由约 1638 ms 降至约 5 ms。该脚本使用替代绘图上下文统计计算与绘图提交，不包含真实浏览器栅格化，不应作为实际帧率承诺。本次独立类型检查、35 项原有检查、30 项规划检查和 5 项性能正确性检查通过；未构建游戏或改写正式地图。


快速路高程、立交方向、参考线及最新交汇/删除操作见 [CITYBUILDER_INTERCHANGE_PLANNING.md](./CITYBUILDER_INTERCHANGE_PLANNING.md)。
