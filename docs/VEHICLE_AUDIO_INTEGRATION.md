# Full Vehicle Audio Integration — ICE / Electric V1.1

日期：2026-12-04。已实施正式游戏接入并更新 dist；未提交 git commit。以下为本次实际运行结果。

## 覆盖与明确回退

VehicleCatalog 动态枚举 27 辆：ICE 16、EV 5、Hybrid 6。完整新版声库 21 辆，部分电机安全回退 6 辆，未映射 0、整车 unsupported 0。

22 辆含内燃机车辆全部匹配现有 V1.1 家族；5 辆 EV 的 9 个单元全部匹配电驱 V1.1。总计识别 18 个电驱单元，其中 11 个有采样家族，7 个单元明确回退。混动只要有一个单元回退，整车即标为 fallback，绝不算完整接入。

| 回退车型 | 单元及原因 |
|---|---|
| mercedes-e300l-v214 | isg: No declared motor acoustic type/effective order |
| tank-500-hi4-t | p2: No V1.1 bank for declared PMSM_EFFECTIVE_ORDER_6 |
| byd-qin-plus-dmi-210-2026 | generator: No V1.1 bank for declared PMSM_EFFECTIVE_ORDER_6 |
| hongqi-h9-qixiang-2025 | isg: No declared motor acoustic type/effective order |
| cadillac-xt5-platinum-2027 | isg: No declared motor acoustic type/effective order |
| denza-z9gt-dm-2026 | generator: No V1.1 bank for declared PMSM_EFFECTIVE_ORDER_6; rear: No declared motor acoustic type/effective order |

P2 和 EHS 发电机的 effectiveOrder=6 没有现成 V1.1 家族，复用既有 V2 电机计算。三个 MHEV ISG、腾势的聚合后驱单元缺少声学类型，采用低成本的 Estimated 回退；不猜真实极对数、不借错家族。秦及腾势 P3 仍使用 PMSM effectiveOrder=4 素材。腾势两个实体后电机在现有物理模型中是一个聚合单元，本次没有虚构独立遥测。

完整逐车表：[JSON](../artifacts/vehicle-audio-integration/vehicle-audio-mapping.json)、[Markdown](../artifacts/vehicle-audio-integration/vehicle-audio-mapping.md)。Actual 表示代码声明，并非独立实测；家族声学、齿比插值为 Estimated，未声明的结构为 Unknown。

## 实际数据与播放链路

玩家：VehicleDynamics snapshot → populateAcousticTelemetry → 原 EngineAudio.updateAcoustic（事件即时、连续控制25Hz）→ 独立 SampledEngineVoice / SampledElectricVoice → 原 engineBus / motorBus → 原座舱滤波、Master、压缩器。

AcousticTelemetry 预分配 front / rear / p2 / generator / isg 五个槽位，逐单元传递 RPM、Torque、Mechanical Power、Ratio、Connection、Gear、Shifting、Recovering。ElectricDriveUnit.getState 仅补投影已有状态，没有修改任何动力计算。EV 直接使用物理 mechanicalPower/recovering，倒车推进仍是 Drive，倒车回收为 Regen；P2/EHS 用各自轴功率，ISG 用实际 T×ω，不使用油门或整包回充功率代替逐轴负载。

电驱播放器：相邻 RPM / 实际能力归一化 Torque 锚点插值，Drive/Coast/Regen 连续权重；三声部分开，按单元实际功率分配贡献。循环由同一转子相位积分和各素材 cycleCount 的共同相位周期同步，启动偏移包括原始 guard；播放率随实际 RPM 连续变化。Taycan 后轴独立读取变速与齿比，按既有齿比素材连续混合，前轴独立。新目标全就绪才替换，预取期间保留旧循环；损坏或不支持则交叉转入逐单元 V2 回退。

纯电静止不发持续电机音；停止9个无用ICE连续源（含进气噪声），切回燃油/混动时在原滤波图上重建这9个一次性源。旧程序化电驱不与新声重复；备用逐单元声源直接复用原 evaluateElectricMachine，避免另造一套正常声音算法。

ICE 保留已验收循环、相位、负载与事件流程。启动选择当前就绪素材；未就绪用旧V2，并锁定本次启动选择，加载迟到不补播。启动/熄火去重、快速取消、READY与燃烧启动的区分沿用原控制器。仅把采样已接管的旧燃烧/启动增益设为真正0。腾势原继承秦的NA配置，与现有2.0T物理配置不符；本次补齐涡轮声明，共享已有Estimated I4涡轮声学标定，修复错误家族选择。

## AI 与共享资源

AI 保留10Hz调度、两近景位置与一个远景声底。近景 ICE 简化振荡器；EV 使用实际最主要工作单元的一路 motor-body 采样；Hybrid 按真实 ICE/电机状态分别启用。READY或停转不发驱动音。远景统一低频、低带宽声底，从实际轴速取音高，不按每车加载。纯电不再被 engine.isRunning 筛掉。

固定5个持续AI源（2个ICE、2个EV备用、1个远景），最多4个AI缓冲源；移交衰减中的声源仍计入容量。车辆离开时取消订阅、释放租约，旧源在短衰减后结束；没有按车辆总量扩展节点池。

SoundBankResources 为同一 AudioContext 的 ICE、EV、AI 共用：最多2个请求、串行解码，字节长度+ICE校验/EV SHA-256验证，LRU与活动缓冲区租约，取消无订阅请求，拒绝迟到结果。解码前预留输出PCM，缓存与活动集合去重计数；源停止后的租约等 onended 才释放。旧启动PCM也有租约。旧程序化启动缓存有4个profile上限，另统计活动瞬态持有的PCM。

## 专项测试

- 现有 V2：46,195 条断言，27辆、54次切车；实验室15,435条断言、8个预设。新增九个ICE源随车型停用/恢复断言，没有跳过旧检查。
- 原ICE浏览器专项：22个映射、5个EV排除、81次快切、504个解码循环边界、损坏素材回退；44次采样启动、27辆事件回归。
- 44100Hz：27辆玩家测试，819条专项断言；5辆EV AI输出非静音，15个混动AI状态，300轮AI生命周期，81次快速切车。腐损EV回退RMS=0.006601，迟到取消通过。
- 48000Hz：27辆玩家测试，819条专项断言；5辆EV AI输出非静音，15个混动AI状态，300轮AI生命周期，81次快速切车。腐损EV回退RMS=0.006608，迟到取消通过。
- 项目类型检查、测试入口及依赖的定向类型检查、git diff --check 通过。没有运行全量测试或全图diagnose。

日志与机器结果：[selftests.log](../artifacts/vehicle-audio-integration/selftests.log)、[runtime.json](../artifacts/vehicle-audio-integration/runtime.json)、[ICE日志](../artifacts/vehicle-audio-integration/ice-regression.log)。

## 实际内存与控制耗时

单位MiB。以下覆盖全车型轮换、混动和AI，活动缓冲与缓存重复引用只计一次；解码数值为基于实际采样率的输出预留，并非只看LRU。

| Rate | 共享PCM+解码预留峰值 | 活动PCM峰值 | 单次解码预留峰值 | 在途编码字节峰值 | 旧系统PCM峰值 | 全部已知PCM观测峰值 | 保守PCM上界 | 玩家P50/P95 ms | AI P50/P95 ms |
|---|---|---|---|---|---|---|---|---|---|
| 44100 | 7.992 | 3.734 | 3.734 | 1.355 | 1.095 | 9.032 | 9.087 | 0.1/0.5 | <0.1/0.1 |
| 48000 | 7.975 | 4.152 | 4.064 | 2.304 | 1.192 | 9.134 | 9.167 | 0.1/0.5 | <0.1/0.1 |

共享声库的8MiB预算通过；整个音频系统并非8MiB。包括旧噪声/启动回退后，已知PCM约9.1MiB，此外还有编码WAV在途数据、节点及Chromium内部解码/重采样和GC的不可直接归因空间。保守上界为共享预留峰值+旧PCM峰值，两峰未必同时出现。不能把这份计数当作浏览器进程RSS。AI耗时为27个候选的混合生命周期压力场景；浏览器计时精度约0.1ms，0不代表没有开销。

三轮切车后活动租约归零；退出时Context关闭。每次只保留当前车辆、最多两个近景AI的工作声源；没有全量解码声库。快速切车各轮数据与最终resident见runtime.json，没有将整个WAV资产规模当作运行内存。

## 真实输出录音

Model3、SU7、Taycan各有48/44.1kHz的5秒扫转/负载/收油/再生轨迹与固定工况；另有独立Model3 AI录音。Taycan 2.5–2.8秒模拟后轴齿比变换与相应轴速变化，前轴保持独立。轨迹是可重复音频夹具，不声称是完整驾驶物理试驾。

| File | Peak | RMS | DC | 最大相邻差 | 最长零值串 | Recorder clock mismatch |
|---|---|---|---|---|---|---|
| [tesla-model-3-rwd-sweep-regen-44100.wav](../artifacts/vehicle-audio-integration/tesla-model-3-rwd-sweep-regen-44100.wav) | 0.195571 | 0.065131 | 5.80e-6 | 0.026540 | 0 | 0 |
| [tesla-model-3-rwd-fixed-44100.wav](../artifacts/vehicle-audio-integration/tesla-model-3-rwd-fixed-44100.wav) | 0.137766 | 0.068636 | -1.37e-5 | 0.014586 | 0 | 0 |
| [xiaomi-su7-max-2026-sweep-regen-44100.wav](../artifacts/vehicle-audio-integration/xiaomi-su7-max-2026-sweep-regen-44100.wav) | 0.238996 | 0.072834 | -2.87e-6 | 0.040733 | 0 | 0 |
| [xiaomi-su7-max-2026-fixed-44100.wav](../artifacts/vehicle-audio-integration/xiaomi-su7-max-2026-fixed-44100.wav) | 0.195536 | 0.087911 | -2.47e-6 | 0.032412 | 0 | 0 |
| [porsche-taycan-4s-sweep-regen-44100.wav](../artifacts/vehicle-audio-integration/porsche-taycan-4s-sweep-regen-44100.wav) | 0.313572 | 0.082690 | -1.51e-5 | 0.044471 | 0 | 0 |
| [porsche-taycan-4s-fixed-44100.wav](../artifacts/vehicle-audio-integration/porsche-taycan-4s-fixed-44100.wav) | 0.233910 | 0.100898 | 2.19e-5 | 0.028126 | 0 | 0 |
| [tesla-model-3-rwd-ai-44100.wav](../artifacts/vehicle-audio-integration/tesla-model-3-rwd-ai-44100.wav) | 0.010966 | 0.004463 | -4.60e-7 | 0.001350 | 0 | 1 |
| [tesla-model-3-rwd-sweep-regen-48000.wav](../artifacts/vehicle-audio-integration/tesla-model-3-rwd-sweep-regen-48000.wav) | 0.195609 | 0.067836 | -1.44e-5 | 0.025741 | 0 | 1 |
| [tesla-model-3-rwd-fixed-48000.wav](../artifacts/vehicle-audio-integration/tesla-model-3-rwd-fixed-48000.wav) | 0.137723 | 0.068594 | 1.62e-5 | 0.015078 | 0 | 0 |
| [xiaomi-su7-max-2026-sweep-regen-48000.wav](../artifacts/vehicle-audio-integration/xiaomi-su7-max-2026-sweep-regen-48000.wav) | 0.256088 | 0.076868 | 1.49e-5 | 0.039709 | 0 | 0 |
| [xiaomi-su7-max-2026-fixed-48000.wav](../artifacts/vehicle-audio-integration/xiaomi-su7-max-2026-fixed-48000.wav) | 0.195558 | 0.088022 | -6.00e-6 | 0.029753 | 0 | 0 |
| [porsche-taycan-4s-sweep-regen-48000.wav](../artifacts/vehicle-audio-integration/porsche-taycan-4s-sweep-regen-48000.wav) | 0.318922 | 0.087301 | 2.26e-7 | 0.043304 | 0 | 0 |
| [porsche-taycan-4s-fixed-48000.wav](../artifacts/vehicle-audio-integration/porsche-taycan-4s-fixed-48000.wav) | 0.233926 | 0.101367 | 5.16e-6 | 0.025852 | 0 | 0 |
| [tesla-model-3-rwd-ai-48000.wav](../artifacts/vehicle-audio-integration/tesla-model-3-rwd-ai-48000.wav) | 0.010938 | 0.004468 | 1.76e-6 | 0.001243 | 0 | 0 |

采样由原测试专用AudioWorklet+私有逐采样计数通道采集，计数通道不进入声音。全部14条输出无128/256点零值块、无数字满幅削波；短时阶段RMS详见runtime.json。数值检查不能替代主观听感验收。

## 构建与发行

执行用户明确允许的轻量路径：powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File scripts/build-checkpoint.ps1 -BasicValidation。包含项目typecheck、现有baseline校验、正式Vite分阶段构建和发布，按要求跳过全量core测试；成功更新 dist/index.html 及依赖文件。启动仍为根目录 start-game.cmd。
发行SHA-256逐项通过：567 WAV（ICE 42 / EV 525，共25,412,960字节）及两份原始manifest、车型mapping与资源index；总计571个发行项。相同素材仅按唯一资源路径发一次，未将V1/V1.1对照试听打包。ICE、EV原始素材均未重生成或改写。
资源路径：dist/engine-sound/v1/（其revision=1.1）、dist/electric-drive/v1.1/、dist/audio/{vehicle-audio-mapping,sound-bank-index}.json。URL相对于document.baseURI，开发与发行使用一致目录层级。既有checkpoint发布保留旧哈希文件以兼容已打开页面，本次SHA报告核对当前资源索引所引用的发行集。
构建存在项目大chunk提示，未作为失败，也没有为此扩展到无关拆包。详见[build.log](../artifacts/vehicle-audio-integration/build.log)、[dist-assets.json](../artifacts/vehicle-audio-integration/dist-assets.json)。

## 本次修改文件

- 新增 src/audio/SoundBankResources.ts：共享验证、解码、LRU、租约、实际内存统计。
- 新增 src/audio/VehicleSoundMapping.ts：由当前Catalog与实际拓扑生成逐单元映射和置信度。
- 新增 src/audio/SampledElectricVoice.ts、ProceduralElectricUnit.ts：独立采样电驱、逐单元旧V2回退。
- src/audio/SampledEngineVoice.ts：复用资源管理；新注册同家族车型兼容校验，原采样算法保留。
- src/audio/EngineAudio.ts、AcousticTelemetry.ts、AcousticEventPlayer.ts：总线接入、逐轴投影、源与瞬态资源生命周期、诊断。
- src/audio/TrafficEngineAudio.ts：纯电/混动近远景接入与固定容量。
- src/audio/VehicleAcousticModel.ts：仅导出既有电机求值器和类型供回退复用，不改原计算。
- src/audio/profiles/denzaZ9GTDmProfile.ts：纠正实际涡轮拓扑声明。
- src/vehicle/powertrain/ElectricDriveUnit.ts：仅补快照字段；不改动力学算法。
- vite.config.ts、scripts/vehicle-audio/{assets.ts,report.mjs,check.mjs,check.html,runtime.ts}：验证、开发资源服务、发行打包、自动报告及专项浏览器实录。
- src/audio/VehicleAudioV2.selftest.ts、scripts/engine-sound/integration.ts：强化源生命周期断言，按固定池初始值验证增长。
- 本文和 artifacts/vehicle-audio-integration/：交付报告、机器结果、日志和试听。其他已有工作区修改未重置、未提交。

## 尚待验收

等待实际游戏驾驶、座舱/车外、多人交通场景的主观试听。六辆混动仍为明确的部分单元回退，需要后续声明缺失参数或制作相应家族才能完整采样化；本次未伪造数据或追加声库。未继续修改声学生成算法。
