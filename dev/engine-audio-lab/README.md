# Engine Audio Lab — Phase 1

开发专用实验室，当前仅提供从 VehicleCatalog 读取的 MX-5 V2 后端。

## 运行

Windows 下双击项目根目录的 `start-engine-audio-lab.cmd`，自动启动服务并打开实验页。重复启动会复用已运行的实验室；端口被其他程序占用时会自动寻找可用端口。页面仍需点击 Play 激活音频。

```powershell
pnpm run audio:lab
```

命令行启动也会自动打开页面，默认地址为 <http://127.0.0.1:5196/dev/engine-audio-lab/>。使用 `--no-open` 可只启动服务，`--port 5198` 可指定起始端口。
关闭音频按钮会释放实例；再次实验请刷新页面。开发服务器用 Ctrl+C 退出。

```powershell
pnpm run selftest:audio-lab
# 开发服务器运行时，真实 Chromium/Web Audio 专项：
node node_modules/electron/cli.js scripts/smoke-engine-audio-lab.cjs
```

没有改变正式 Vite 构建入口。独立配置仅允许 serve，不导入游戏 Vite 配置、地图编译器或 DrivingGame；发行流程只复制正式 dist 和桌面运行时，不包含 dev 工具。

## 控制与重放

- 八个预设：Idle、Rev Sweep、Throttle Blip、Load Step、Overrun、Gear Shift、Startup、Shutdown。
- Play 从起点开始；Pause 冻结 Context 与时间线；Resume 继续；Reset 暂停并返回起点。
- Loop 在边界重置后端事件状态，Playback Speed 为 0.25–4 倍。
- 手动输入将当前状态变为 30 秒恒定 Manual 工况，不自动改变其他输入。运行开关与点火阶段也分别控制，允许试验非典型组合。
- Load Step 固定 3000 RPM 和 10% throttle，仅改变负载。V2 原有的负载整形保持不变，右侧显示其有效负载。
- MX-5 是自然吸气车型，Boost 可作为输入记录，但不会产生涡轮声。

LabTimeline v1 保存车型 ID、descriptor 版本、声学配置 ID、完整配置的非加密指纹、时长与完整状态关键帧。状态包含 RPM、throttle、engineLoad、boostPressureBar、挡位/目标挡位、车速、加速度、运行/点火阶段、换挡状态和座舱视角。不保存车辆物理状态。导入检查版本/配置匹配、有限值、范围、帧顺序及首尾时间，并丢弃额外字段；配置变化后旧实验需重新建立基线。

数值线性插值；挡位、运行开关、点火阶段等在关键帧切换。LabTimelineScheduler 合并 120 Hz 采样网格和精确关键帧时间，向 LabInputSink 广播同一 time/dt/keyframe/AcousticTelemetry。后端同步消费输入；异步后端应自行复制。该协议与 EngineAudio 无依赖；当前只有真实 V2 实现，没有产品假后端或 A/B 混音。

唯一时钟是实验室 AudioContext.currentTime；8 ms 控制泵与约 30 Hz 可视化独立。主线程停顿超过 250 ms 时暂停并提示，不补播成串的过期事件。时间线输入和事件顺序可重复，当前 V2 不提供未来事件的采样级调度，也不保证跨 Context 的逐样本 PCM 一致。

## 音频隔离

V2LabBackend 独占 EngineAudio 和 AudioContext。通过既有 contextFactory 注入一个绑定原生方法的 Context 代理，仅把该实例的 destination 指向 AnalyserNode，然后接至真实 destination；生产图代码未改动。2048 点 FFT 同时提供 waveform、对数频率谱和短窗 RMS dBFS。波形显示自动缩放，仅改变画图倍率，不改变音量。

EngineAudio 没有 stop()；实验室使用 Context.suspend() 实现暂停，使用既有 start()/resume(true) 处理用户手势激活。代理阻止内部可见性恢复逻辑自动唤醒已暂停的实例。没有激活时不创建 Context、不运行控制泵；隐藏页面自动暂停，pagehide/HMR/关闭按钮执行 dispose。实例不读取或修改正在驾驶的音频状态。

## 验证边界

Lab.selftest.ts 验证八个预设、不同控制泵间隔下的确定性、双接收端一致性、JSON 往返/非法输入、离散切换、实际 V2 状态事件、暂停/恢复/循环/倍速/卡顿及释放。已有 VehicleAudioV2 专项同时回归。

浏览器 smoke 验证真实输出及频谱、独立参数、固定 RPM 负载响应、快速恢复、启动事件、实际文件下载/导入和生命周期。结果与界面截图写入 artifacts/engine-audio-lab/。音色与连续 Sweep 的主观听感仍由用户评估；不以自动测试代替试听。本阶段没有新声源算法、录音导出、其他车型切换或 Phase 2 后端。
