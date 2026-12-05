# Electric Drive Sound Bank V1.1 对照报告

V1 清单、循环和试听的 SHA-256 核验一致。

主试听使用相同的 32 秒输入和固定输出系数。每个版本均保留实际 PCM 动态。

| 车型 | 版本 | RMS | Peak | 峰均比 dB | 最大相邻采样差 | 最大 50 ms RMS 变化 dB |
|---|---|---|---|---|---|---|
| tesla-model-3-rwd | V1 | 0.05722 | 0.19565 | 10.68 | 0.06985 | 13.66 |
| tesla-model-3-rwd | V1.1 | 0.05768 | 0.22125 | 11.68 | 0.04745 | 13.59 |
| xiaomi-su7-max-2026 | V1 | 0.09646 | 0.37915 | 11.89 | 0.20428 | 11.34 |
| xiaomi-su7-max-2026 | V1.1 | 0.06795 | 0.29459 | 12.74 | 0.10049 | 11.46 |
| porsche-taycan-4s | V1 | 0.07275 | 0.33826 | 13.35 | 0.06354 | 13.67 |
| porsche-taycan-4s | V1.1 | 0.04778 | 0.21976 | 13.25 | 0.03134 | 13.70 |

## 循环素材

| 版本 | 去重 WAV | 字节数 | 最大峰值 | 最大绝对 DC | 最大带外 RMS dBFS |
|---|---|---|---|---|---|
| V1 | 490 | 11334540 | 0.269104 | 0.00000066 | -106.69 |
| V1.1 | 525 | 12162500 | 0.310852 | 0.00000057 | -106.71 |

弱电气层接近 PCM16 量化底，带外相对比例会升高。绝对带外能量和相对值分别保留在 JSON 中。

## 重点过渡

| 车型与时间窗 | 版本 | Peak | 最大相邻采样差 | 最大 50 ms RMS 变化 dB |
|---|---|---|---|---|
| xiaomi-su7-max-2026 / SU7 high load | V1 | 0.36221 | 0.20428 | 0.03 |
| xiaomi-su7-max-2026 / SU7 high load | V1.1 | 0.29459 | 0.10049 | 0.03 |
| porsche-taycan-4s / Taycan shift | V1 | 0.33826 | 0.06354 | 1.74 |
| porsche-taycan-4s / Taycan shift | V1.1 | 0.21976 | 0.03134 | 1.96 |

## 固定工况，使用相同 V1.1 混合器

| 车型 | 工况 | V1 素材 RMS | V1.1 素材 RMS |
|---|---|---|---|
| tesla-model-3-rwd | fixed-light | 0.03898 | 0.03224 |
| tesla-model-3-rwd | fixed-heavy | 0.08701 | 0.08668 |
| xiaomi-su7-max-2026 | fixed-light | 0.04618 | 0.03873 |
| xiaomi-su7-max-2026 | fixed-heavy | 0.10506 | 0.10583 |
| xiaomi-su7-max-2026 | front-light | 0.08599 | 0.09086 |
| xiaomi-su7-max-2026 | rear-light | 0.08276 | 0.07431 |
| porsche-taycan-4s | fixed-light | 0.03909 | 0.03340 |
| porsche-taycan-4s | fixed-heavy | 0.08770 | 0.09166 |
| porsche-taycan-4s | front-light | 0.08231 | 0.08851 |
| porsche-taycan-4s | rear-light | 0.07003 | 0.06338 |

完整阶段 RMS、独立声部、重点时间窗、短时曲线及前后轴轻载测试见 comparison.json。整体最大短时变化包含起步和文件结束包络，运行段指标另存。

固定文件名中的 v1-same-mix 表示保留的 V1 素材通过 V1.1 混合器渲染，输入和混合权重相同，用于隔离声学模型变化。原始 V1 主试听仍完整保留。

[波形与频谱](comparison-waveform-spectrum.png) · [完整时频图](comparison-spectrograms.png)

共振、机械纹理和调制参数均为 Estimated。主观听感等待验收。
