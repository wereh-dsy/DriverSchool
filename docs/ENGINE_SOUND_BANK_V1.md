# Vehicle Audio V2 离线发动机声库

运行 `pnpm run audio:generate` 从 VehicleCatalog 批量更新声库。运行 `pnpm run audio:generate --check` 会重新做离线计算并逐字节校验。普通更新按生成器、代表车型和声学配置指纹跳过未变化的家族，并检查原文件的完整性。

Engine Simulator 上游提供测功机和 RPM Hold。第三方的 [Engine Sim Exporter](https://github.com/Talhasarac/engine-sim-sound-exporter) 支持无界面批量导出，使用独立的发动机脚本、节气门工况和混合单轨。项目的生成器直接读取车型声学配置。当前配置没有实测点火角和歧管长度，声库记录了均匀点火、缸组路由和管路几何的近似假设。

| 家族 | 当前用途 |
|---|---|
| NA I4 | 海腾、CX-4、两代轩逸、MX-5、秦 PLUS 的内燃机 |
| Turbo I4 | A6L、530Li、E 300 L、GTI、速腾、迈腾、H9、Tank 500 的内燃机 |
| I6 | GT 3.0 Turbo、M4 |
| V6 | 途锐 |
| Flat-plane V8 | Ferrari 458、Jesko |
| V12 | Maybach S 680 |
| Cross-plane V8、V10 | 分类和生成规则已支持，当前没有对应量产配置 |

每个家族按排量排序选取一个代表配置，生成五个转速行。每行包括 0.1、0.5、0.95 三个声学负载和一个收油工况。第一行另含怠速。每个工况包含单声道排气和进气，每段长度为 12 个四冲程周期，起点对应首缸点火的 720° 周期原点。两个短素材用于着火和熄火。32 kHz、16 位 PCM 的 WAV 按转速行打包，时长、段偏移、字节数、校验和和家族参考数据见 `src/audio/generatedEngineSoundBank.json`。资源位于 `public/engine-sound/v1/`。

声库修订版 1.1 经由各缸管路延迟、集气段反射、阻尼共振和消音器的不同频段路径渲染燃烧声。压力曲线在起点和峰值平滑衔接，衰减由两段时间常数组成。基于已有排气特征频率和工况，开放排气的高转重载会增加上部共振。离线以 128 kHz 计算，并经 225 抽头有限冲激响应滤波器降到 32 kHz。每段循环两侧各复制 64 样本的循环上下文，给浏览器解码重采样留边。循环长度、播放相位原点和运行时总线保持兼容。

游戏在现有 25 Hz 声学更新中用 `smoothedLoad` 和 `overrunFactor` 混合负载与收油。车型自己的怠速和红线决定转速插值，播放速率追踪曲轴转速。新循环按 AudioContext 时间和共享周期相位选择播放偏移，再由原生 AudioParam 做平滑。排气和进气接进原有发动机总线和座舱 EQ。机械、涡轮、启动机以及其余瞬态仍由 V2 处理。着火和熄火可以在同一个事件播放器中使用已就绪的离线短音。

正式游戏在 `DrivingGame` 内配置带发行相对路径的独立玩家实例。配置时优先异步加载 catch 和 shutdown。每次起动在起动边沿选定 V1.1 或 V2，直到下一次起动保持这次选择。已就绪时，着火播放完整 0.48 秒素材，并停用旧离散起动声、旧起动机连续层和 RPM rise 补充声。熄火播放完整 0.65 秒素材。启动取消和新启动通过原有 ignition 类别取消机制处理。资源完成回调只填缓存。切车或销毁递增配置代次，使之前排队的手动事件失效。

P2/EHS 通电由 READY 事件负责，内燃机起停由各自实际 phase 边沿负责。手动兼容回调仅用于传统瞬时启动。首次观测到已运行车辆会建立事件基线。菜单恢复和场景配置重建均通过这条基线避免重放启动事件。

播放器优先读取当前上下转速行，再预取下一行。每辆车最多有两个在途资源请求，串行做原生 WAV 解码。解码缓存上限为 8 MiB，激活中的节点可短暂持有已淘汰的缓冲。播放循环最多 32 条，等淡出后停止。切车会取消请求、清理旧源并校验配置指纹，迟到的解码会被丢弃。缺失、损坏或暂未就绪的行使用 V2 作为连续声源。纯电车型不读取燃油声库。

专项场景交通用两路近车声和一路远处低频声，在 10 Hz 下按距离选取和衰减。交通声借用已存在的车辆状态，与玩家共享输出 Context。

运行 `node scripts/engine-sound/check.mjs --integration-only` 验证所有注册车型的声音映射、真实浏览器启动/熄火、READY、迟到加载、切车取消、暂停恢复和 AI 固定声源池。报告写入 `artifacts/engine-sound-integration/integration.json`。发行构建逐个校验声库素材的长度和校验和，再将清单引用的 WAV 打包至 `dist/engine-sound/v1/`。

运行 `pnpm run selftest:audio-lab` 做现有 V2 回归。运行 `node scripts/engine-sound/check.mjs` 在本机 Chromium 录制实际播放。对照结果写入 `artifacts/engine-sound-v1.1-continuity/`，包含 MX-5、Ferrari 458、A6L 在 44.1 kHz 和 48 kHz 的负载阶跃、扫转、收油和怠速录音，以及固定 3000 RPM、50% 负载的录音。可用 `ENGINE_SOUND_CHROMIUM` 指定浏览器。控制线程耗时仅包括 `updateAcoustic`。

旧录音用 `ScriptProcessorNode` 回调的输出播放时间定位输入数据。相邻回调的定位间隔会跳变，留下未写入的区段。现在仅在测试页面用 `AudioWorklet` 顺序读取 PCM，通过独立输入上的逐样本计数核对顺序和长度。计数信号不进入录音或扬声器。采集缺帧或重复帧会使测试失败。加 `--legacy-probe` 会单独录制 A6L 的固定工况，同时用两种方式读取同一总线并核对旧空档两侧的样本。首次 V1.1 对照保存在 `artifacts/engine-sound-v1.1/`，原始 V1 对照保存在 `artifacts/engine-sound-upgrade/`。

声库含 42 个 WAV，共 13.25 MB。252 段循环检查直流偏移、峰值、能量和接缝，再用浏览器在 44.1 kHz 和 48 kHz 解码检查循环两端的波形。Chromium 专项覆盖 20 个内燃机映射、5 个纯电排除、75 次快速切车和损坏素材回退。固定 3000 RPM 时录音的主点火阶次分别为 MX-5 100 Hz、458 200 Hz、A6L 100 Hz。
