# City Engineering Protocol v1

City Builder 与 CityMap Studio 共用任务、成果、校验和工程包协议；保留各自的原生设计模型与界面。Builder 修改自己的 CityPlan，Studio 修改 Scenario 规划层，真实底图只读。两者均不写正式游戏地图。

## 从工具使用

两个工具顶部的 **工程协作** 提供相同的流程：

1. 选中对象或区域，填写任务名称、设计意图，可附加参考图片和结构化约束。
2. 创建并导出统一任务 ZIP。Builder 的原区域工程任务导出、Studio 的原方案导出也使用相同协议。
3. 实施前导出“当前版本上下文”，核对任务是否过期。Studio 还必须核对真实源地图文件。
4. Agent 返回成果 ZIP、完整 `{ "files": { ... } }` JSON，或同时选择包内全部文件。
5. 审查新增、修改、删除、精确前后数据、保持对象、未完成事项和问题。接受全部、接受所选或拒绝剩余成果。

接受所选是一笔现有编辑历史事务，可一次撤销。任务、成果、接受记录随 Builder 项目或 Studio 方案保存，刷新可恢复。未接受成果不会改变设计。Builder 旧版 DesignPatch 入口保留兼容；统一成果从“工程协作”导入。

## 入口与版本

- 类型：[`src/cityengineering/types.ts`](../src/cityengineering/types.ts)
- 可编程 API：[`src/cityengineering/index.ts`](../src/cityengineering/index.ts)
- Builder 适配器：[`EngineeringProtocolAdapter.ts`](../src/citybuilder/EngineeringProtocolAdapter.ts)
- Studio 适配器：[`EngineeringProtocolAdapter.ts`](../src/citymap/EngineeringProtocolAdapter.ts)
- Harness/Codex CLI：[`scripts/city-engineering.mjs`](../scripts/city-engineering.mjs)

`schemaVersion: 1`；任务 `protocol: "driverschool.city-engineering.task"`；成果 `protocol: "driverschool.city-engineering.result"`；包 `protocol: "driverschool.city-engineering.package"`。

未知协议版本拒绝导入。JSON 为精确设计来源，SVG 仅用于参考。所有坐标保留 JavaScript 双精度数值，不四舍五入；单位 `metres`，坐标约定 `right-handed:+X-right,+Y-up,-Z-forward`。

## 任务包

| 文件 | 内容 |
| --- | --- |
| manifest.json | 协议版本、来源、任务 ID、底图身份，以及每个文件的 UTF-8 字节数与 SHA-256 |
| task.json | 独立、完整的任务主体 |
| context.json | 精确对象、完整原生数据、关系、道路预设、原生写法示例、底图身份 |
| constraints.json | 与任务一致的结构化约束 |
| operations.json | 与任务一致的预期操作 |
| references.json | 有来源的参考资料；用户图片以内嵌 MIME/base64 存储 |
| preview.svg | 从精确对象生成的示意图 |
| instructions.md | 设计意图、权限、实施和返回说明 |

允许附加本工具的兼容文件，但全部必须纳入 manifest；不允许未登记文件、子目录、同名文件或路径跳转。ZIP 支持 store/deflate，校验 CRC 与解压大小。图片内嵌 JSON，无需外部二进制资源或编辑器内存。

任务主体包含：

- 基本信息：`taskId/taskRevision/taskType/sourceTool/createdAt/taskName/description`。
- `base`：`mapId/mapVersion/baseMapVersion/baseMapHash/projectId/designHash` 及坐标约定。Studio 的 baseMapHash 绑定真实源文件 SHA-256；Builder 绑定规划项目快照。
- `scope`：精确多边形 `boundary`、包围区域 `region`、目标及相关对象 ID、工程接口 `ports`。接口含道路 ID、位置、朝向、宽度、等级、高程、原路保留和局部允许调整半径。
- `operations`：唯一 ID、操作种类、目标、精确操作范围、对象类别、预期结果、原生规划参数。
- `permissions`：允许修改的对象 ID、操作集合、是否可新增。区域外对象默认只读，接口附近只能在授权半径内调整。
- `constraints/references`：设计约束和来源明确的资料。
- `baseline`：上下文对象哈希与约束哈希；`rebindings` 记录人工换绑的旧底图、任务版本、说明和 ID 映射。

支持 `add/update/delete/split/merge/connect/disconnect/replace/generate/preserve/annotate`。复杂操作由 Agent 设计，然后展开为明确的增改删；协议不会自行生成复杂立交。

## 精确对象与原生格式

`EngineeringObject` 包含 `id/kind/label/geometry/relations/nativeFormat/native/locked`，并保留 `sourceTaskId/originalObjectId`。

`geometry` 支持点、折线、曲线控制点、多边形、道路中心线、区段、边界、高程曲线。`relations` 显式列出关联 ID 及是否必须存在。原生道路、断面、路口、设施参数完整保存在 `native`，不能只返回渲染形状。

- Builder：`nativeFormat: "citybuilder.v1"`，`native` 为 CityPlan RoadPath、RoadSection、Junction、CityObject 等原生对象；道路中心线来自实际采样，另保留控制点和纵断面。
- Studio：`nativeFormat: "citymap.v1"`，`native` 为实际 CityMap 的道路、路口、设施、链接等；原生字段与控制点完整保留。

这是统一协议包裹两种明确的原生模型，不是暗中互换地图格式。Agent 使用任务上下文内的 `presets.nativeExamples` 及源模型定义。导入时适配器重新计算原生对象几何与关系，拒绝“申报几何在区域内、实际 native 越界”的成果。

## 约束

```json
[
  {"id":"keep:road","kind":"must-preserve","objectIds":["road:main"],"note":"主路保持不变"},
  {"id":"height:ramp","kind":"elevation","objectIds":["road:ramp"],"note":"限制匝道高度","data":{"minY":0,"maxY":16}},
  {"id":"connect:port","kind":"must-connect","objectIds":["road:main"],"note":"接入北侧接口","data":{"portId":"port:north"}}
]
```

支持 `must-preserve/no-modify/no-intrusion/allow-modify/avoid/must-connect/no-connect/elevation/note/agent-discretion`。`objectIds` 关联对象；`boundary` 关联空间。区域保留约束会保守拒绝触及区域的修改。禁入区域的 `objectIds` 是该受保护区域自身的对象，其他工程不得侵入。`avoid` 是审查警告，不强制改设计。

连接约束可指定两个对象，或 `data.portId` 指定接口；接口要求接到相同 XYZ 高程附近的道路端点。禁止连接在部分接受时也立即检查；必须连接可以在后续依赖完成时满足。`elevation.data.minY/maxY` 执行高度范围检查；上跨/下穿等工程意图保存在原生对象、约束备注与 data 中，由 Agent 设计和自检，并在成果审查中确认。

局部修改横跨区域边界的整条道路时，区域外几何必须保持 XYZ 重合，不能顺带改整路限速、等级等属性。锁定对象、必须保留对象和 preserveRoad 接口道路不可修改。所有必需关联必须在接受后的设计中存在。

## 成果包

必需：`manifest.json/result.json/changes.json/preview.svg/validation.json/result-snapshot.json`。可附加真实地图 `map-result.json`，由 `result.output.mapFile` 指向。

`result.json` 包含任务 ID/版本/哈希、实际底图身份、成果 ID/创建日期/总结、修改后版本/快照哈希/地图文件 SHA-256、`changes/preservedIds/unmetRequirements/questions/validation`。

每项修改：

```json
{
  "id":"change:stable-id",
  "operationId":"引用任务中已授权的操作ID",
  "action":"update",
  "objectId":"road:main",
  "kind":"road",
  "beforeHash":"引用该对象的baseline SHA-256",
  "after":"完整 EngineeringObject；实际使用对象而非此示意字符串",
  "originObjectIds":["road:main"],
  "dependencies":[],
  "note":"实际完成的工程修改"
}
```

`after` 在新增/修改时为完整对象，删除时省略。新增对象使用稳定的新 ID 和 `sourceTaskId`；修改对象还必须有 `originalObjectId`。拆分/合并明确列出来源对象。`preservedIds` 必须完整列出保持不变的原对象，不能用整体覆盖隐藏删除。

`buildResultPackage` 或 CLI `make-result` 负责生成清单、完整快照和文件哈希。修改后的版本必须区别于原版本。UI 使用本地生成的差异图，不执行 Agent 提供的 SVG。

Studio 若附真实地图，逐项核对所有道路、路口、设施、链接、接口、名称以及地图级只读信息，拒绝未声明的新增、删除或修改。附件是审查产物，不会被写入正式文件。

## CLI 实施流程

CLI 接受 ZIP、包目录或完整 `{files}` JSON。相对路径以仓库根目录为基准。失败输出 `{passed:false,error:...}` 并返回非零退出码。

```text
pnpm city-engineering validate-task artifacts/task.zip
pnpm city-engineering preflight artifacts/task.zip --current artifacts/current-context.json --source-map src/world/city/maps/city-main.json
pnpm city-engineering make-result artifacts/task.zip artifacts/changes.json --map-version 8 --summary "完成道路修改" --out artifacts/result.zip
pnpm city-engineering validate-result artifacts/task.zip artifacts/result.zip --current artifacts/current-context.json --source-map src/world/city/maps/city-main.json
pnpm city-engineering diff artifacts/task.zip artifacts/result.zip --out artifacts/diff.json
pnpm city-engineering apply artifacts/task.zip artifacts/result.zip --current artifacts/current-context.json --source-map src/world/city/maps/city-main.json --out artifacts/draft.json
```

Studio 的 `--source-map` 必须指向任务引用的**实际源文件**，不一定是上述示例路径。开始实施、验证、执行和换绑均核对其实际字节哈希与版本。Builder 可省略 source-map；current 也支持完整 Builder 项目。工具顶部可另导出 `current-context.json`；不要把旧任务自带的 context 当作更新后的状态。

`validate-task` 只检查包格式与完整性，不等同于当前底图核对；`preflight` 才执行当前版本检查。`apply` 只生成带回执的 EngineeringSnapshot 草案副本；原生项目应用由两个工具的适配器执行。CLI 只允许在 `artifacts/` 创建新产物，拒绝覆盖已有文件及正式地图。

过期任务保留设计意图，在工具内填写人工确认说明并换绑，或：

```text
pnpm city-engineering rebind artifacts/task.zip --current artifacts/current-context.json --source-map src/world/city/maps/city-main.json --note "人工确认新底图，保留原意图" --out artifacts/task-rebound.zip
```

目标 ID 变化时可加 `--targets artifacts/id-map.json`，内容为旧 ID → 新 ID。换绑增加 taskRevision、记录历史并使旧成果失效；缺失目标没有替代对象时拒绝换绑。部分接受后的成果可继续审查；重新委托前必须显式换绑，避免重复实施已接受内容。

## 验证

`pnpm selftest:city-engineering`：两个工具包结构、坐标精度、ZIP/SHA、导入、原子应用、撤销、持久化、版本冲突、换绑、锁定与越界、部分接受依赖、真实地图附件一致性和正式文件保护。

可加 `--artifacts` 生成合成底图的独立验收包到 `artifacts/city-engineering-protocol/`，不使用或修改正式地图作为测试目标。
