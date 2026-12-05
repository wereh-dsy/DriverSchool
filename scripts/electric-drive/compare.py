"""Independent PCM/FFT inspection of preserved V1 and generated V1.1 assets.

Uses the existing local NumPy and Matplotlib analysis environment.
Run from the repository root after generate.mjs.
"""
import hashlib
import json
import wave
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

V1 = Path("assets/audio/electric-drive")
V11 = V1 / "v1.1"
EXPECTED_V1 = "0859787d4216f229f2b862742a68817c727f5abda40a20674429d949c3b793ef"


def read_pcm(path):
    with wave.open(str(path)) as source:
        assert source.getnchannels() == 1 and source.getsampwidth() == 2
        rate = source.getframerate()
        samples = np.frombuffer(source.readframes(source.getnframes()), "<i2").astype(float) / 32768
    assert rate == 32000
    return samples, rate


def zero_runs(samples):
    edges = np.diff(np.r_[False, samples == 0, False].astype(int))
    return [int(end - start) for start, end in zip(np.flatnonzero(edges == 1), np.flatnonzero(edges == -1))]


def metrics(samples, rate):
    rms = float(np.sqrt(np.mean(samples ** 2)))
    peak = float(np.max(np.abs(samples)))
    differences = np.abs(np.diff(samples))
    window = round(rate * 0.05)
    trimmed = samples[:len(samples) // window * window]
    levels = np.sqrt(np.mean(trimmed.reshape(-1, window) ** 2, axis=1))
    active = (levels[:-1] > .001) & (levels[1:] > .001)
    changes = np.abs(20 * np.log10(np.maximum(levels[1:], 1e-12) / np.maximum(levels[:-1], 1e-12)))
    moments = np.arange(1,len(levels))*.05
    working = active & (moments >= 5) & (moments <= len(samples)/rate-.20)
    isolated = []
    for index in np.flatnonzero(differences > .012):
        if index <= 12 or index + 13 >= len(differences):
            continue
        neighbour = max(np.max(differences[index-12:index]), np.max(differences[index+1:index+13]))
        if differences[index] > 3 * neighbour:
            isolated.append({"time": float((index+1)/rate), "step": float(differences[index])})
    spectrum = np.abs(np.fft.rfft(samples * np.hanning(len(samples)))) ** 2
    hz = np.fft.rfftfreq(len(samples), 1/rate)
    return {
        "RMS": rms, "peak": peak, "crestDb": float(20*np.log10(peak/rms)) if rms else 0,
        "dc": float(np.mean(samples)), "clippedSamples": int(np.count_nonzero(np.abs(samples) >= 32767/32768)),
        "maxAdjacentStep": float(np.max(differences)), "maxStepTime": float((np.argmax(differences)+1)/rate),
        "maxShortTimeChangeDb": float(np.max(changes[active])) if np.any(active) else 0,
        "maxWorkingShortTimeChangeDb": float(np.max(changes[working])) if np.any(working) else 0,
        "shortTimeWindowSeconds": .05, "shortTimeRMS": levels.tolist(), "isolatedSteps": isolated,
        "stageRMS": [float(np.sqrt(np.mean(samples[i:i+4*rate]**2))) for i in range(0, len(samples), 4*rate)],
        "relativePowerAbove4kDb": float(10*np.log10(max(spectrum[hz>=4000].sum()/max(spectrum.sum(),1e-30),1e-20))),
    }


def audit_loops(root, bank):
    unique = {clip["file"]: clip for clip in bank["clips"]}
    max_dc = max_peak = max_phase = 0.
    max_out = -200.
    max_out_rms = 0.
    for file, clip in unique.items():
        data = (root/file).read_bytes()
        assert hashlib.sha256(data).hexdigest() == clip["sha256"]
        samples, rate = read_pcm(root/file)
        count = clip["frames"]
        loop = samples[64:64+count]
        assert len(samples) == count+128
        assert np.array_equal(samples[:64], loop[-64:]) and np.array_equal(samples[-64:], loop[:64])
        dc, peak = abs(float(np.mean(loop))), float(np.max(np.abs(loop)))
        max_dc, max_peak = max(max_dc,dc), max(max_peak,peak)
        assert dc < 2e-6 and peak < .9
        steps = np.abs(np.diff(loop))
        assert abs(loop[0]-loop[-1]) <= np.max(steps)*1.02 + 1/32768
        power = np.abs(np.fft.rfft(loop))**2
        hz = np.fft.rfftfreq(count, 1/rate)
        out = float(10*np.log10(max(power[hz>=12500].sum()/power.sum(),1e-20)))
        max_out = max(max_out,out)
        out_rms = float(np.sqrt(2*power[hz>=12500].sum()/count**2))
        max_out_rms = max(max_out_rms,out_rms)
        # A weak, attenuated electrical stem can sit close to the PCM16 floor.
        # Bound absolute out-of-band energy by the quantizer's half-LSB error,
        # and retain the relative check wherever signal RMS is above .001.
        assert out_rms <= .5/32768
        if clip["RMS"] >= .001:
            assert out < -42, (file,out)
        if clip["soundLayer"] == "motor-body":
            phase = abs(float(np.angle(np.fft.rfft(loop)[clip["effectiveOrder"]*clip["cycleCount"]])+np.pi/2))
            max_phase = max(max_phase,phase)
    assert max_phase < .003, max_phase
    return {"uniqueWavs": len(unique), "logicalClips": len(bank["clips"]),
            "bytes": sum(clip["bytes"] for clip in unique.values()), "maxPeak": max_peak,
            "maxAbsDC": max_dc, "maxAbove12p5kHzRelativePowerDb": max_out,
            "maxAbove12p5kHzRMS": max_out_rms, "maxAbove12p5kHzDbFS": float(20*np.log10(max_out_rms)),
            "maxBodyFundamentalPhaseErrorRadians": max_phase}


def main():
    banks = {"V1": json.loads((V1/"manifest.json").read_text()), "V1.1": json.loads((V11/"manifest.json").read_text())}
    signature = hashlib.sha256()
    preserved = {"manifest.json", "quality.json"} | {clip["file"] for clip in banks["V1"]["clips"]}
    preserved |= {str(path.relative_to(V1)).replace("\\", "/") for path in (V1/"auditions").glob("*")}
    for file in sorted(preserved):
        signature.update(file.encode())
        signature.update((V1/file).read_bytes())
    assert signature.hexdigest() == EXPECTED_V1, "V1 assets changed"
    assert banks["V1"]["units"] == banks["V1.1"]["units"], "Registered unit inputs changed"
    report = {"preservedV1SHA256": signature.hexdigest(), "loops": {}, "auditions": {}, "fixed": {}}
    for label, root in [("V1",V1),("V1.1",V11)]:
        report["loops"][label] = audit_loops(root,banks[label])
        for family in {unit["familyId"] for unit in banks[label]["units"]}:
            row=[clip for clip in banks[label]["clips"] if clip["familyId"]==family and
                 clip["rpmAnchor"]==.35 and clip["soundLayer"]=="motor-body"]
            light=next(clip for clip in row if clip["operatingMode"]=="Drive" and clip["torqueAnchor"]==.1)
            heavy=next(clip for clip in row if clip["operatingMode"]=="Drive" and clip["torqueAnchor"]==.95)
            coast=next(clip for clip in row if clip["operatingMode"]=="Coast")
            regen=next(clip for clip in row if clip["operatingMode"]=="Regen" and clip["torqueAnchor"]==.95)
            assert heavy["RMS"]>light["RMS"]*1.4 and light["RMS"]>coast["RMS"]
            assert heavy["sha256"]!=regen["sha256"]
    quality = json.loads((V11/"quality.json").read_text())
    vehicles = [preview["vehicle"] for preview in quality["previews"]]
    fig, axes = plt.subplots(3,2,figsize=(12,9),dpi=150)
    fig.suptitle("Electric Drive V1 / V1.1 · actual PCM and normalized spectra",x=.08,ha="left",weight="bold")
    report_lines = ["# Electric Drive Sound Bank V1.1 对照报告", "", "V1 清单、循环和试听的 SHA-256 核验一致。", "",
                    "主试听使用相同的 32 秒输入和固定输出系数。每个版本均保留实际 PCM 动态。", "",
                    "| 车型 | 版本 | RMS | Peak | 峰均比 dB | 最大相邻采样差 | 最大 50 ms RMS 变化 dB |", "|---|---|---|---|---|---|---|"]
    for row, vehicle in enumerate(vehicles):
        report["auditions"][vehicle] = {}
        for label,root,color in [("V1",V1,"#b75635"),("V1.1",V11,"#187d90")]:
            a,rate = read_pcm(root/"auditions"/f"{vehicle}.wav")
            assert len(a) == 32*rate and not np.any(a[:4*rate])
            measured = metrics(a,rate)
            assert not measured["clippedSamples"] and not measured["isolatedSteps"]
            assert max(zero_runs(a[5*rate:-round(.15*rate)]),default=0) < 32
            measured["stems"] = {}
            for layer in ["motor-body","electrical-texture","reduction-gear"]:
                stem,_ = read_pcm(root/"auditions"/f"{vehicle}-{layer}.wav")
                measured["stems"][layer] = metrics(stem,rate)
            windows = {"SU7 high load":(15.90,16.03),"Taycan shift":(10.70,11.10)}
            measured["focusWindows"] = {name:metrics(a[round(lo*rate):round(hi*rate)],rate) for name,(lo,hi) in windows.items()}
            report["auditions"][vehicle][label] = measured
            report_lines.append(f"| {vehicle} | {label} | {measured['RMS']:.5f} | {measured['peak']:.5f} | {measured['crestDb']:.2f} | {measured['maxAdjacentStep']:.5f} | {measured['maxShortTimeChangeDb']:.2f} |")
            trace = json.loads((root/"auditions"/f"{vehicle}.json").read_text())
            if label == "V1":
                baseline_trace = trace
            else:
                assert trace["keys"] == baseline_trace["keys"]
                assert trace.get("shift") == baseline_trace.get("shift")
                assert len(trace["trace"]) == len(baseline_trace["trace"])
                for old,new in zip(baseline_trace["trace"],trace["trace"]):
                    for key in ["time","unit","rpm","torqueNm","mechanicalPowerW","mode","ratio"]:
                        assert old[key] == new[key], (vehicle,key)
            if "shift" in trace:
                assert all(t["ratio"]==8.05 for t in trace["trace"] if t["unit"].endswith("/front"))
            time = 10.8 if "taycan" in vehicle else 15.96
            low,high = round((time-.025)*rate),round((time+.035)*rate)
            axes[row,0].plot((np.arange(low,high)/rate-time)*1000,a[low:high],label=label,color=color,lw=.9)
            s=a[round(14*rate):round(16*rate)]
            q=np.abs(np.fft.rfft(s*np.hanning(len(s))))**2
            hz=np.fft.rfftfreq(len(s),1/rate)
            edges=np.geomspace(40,12000,130)
            bins=np.searchsorted(hz,edges)
            power=np.array([q[i:j].sum() for i,j in zip(bins[:-1],bins[1:])])
            axes[row,1].semilogx(np.sqrt(edges[:-1]*edges[1:]),10*np.log10(np.maximum(power/q.sum(),1e-12)),color=color,label=label,lw=1)
        for ax in axes[row]:
            ax.grid(alpha=.2)
            ax.spines[["top","right"]].set_visible(False)
        axes[row,0].set_title(vehicle,loc="left",fontsize=9)
        axes[row,0].set_xlabel(f"Milliseconds from {time:.2f} s")
        axes[row,1].set(xlabel="Hz · 14–16 s",ylabel="Relative band power dB",ylim=(-100,0))
        axes[row,0].legend(frameon=False,fontsize=8)
        fixed=json.loads((V11/"comparisons"/f"{vehicle}-fixed.json").read_text())
        report["fixed"][vehicle]=fixed
        if len(fixed)>2:
            by_name={case["name"]:case for case in fixed}
            assert by_name["front-light"]["axes"]["front"]["RMS"] < by_name["rear-light"]["axes"]["front"]["RMS"]
            assert by_name["rear-light"]["axes"]["rear"]["RMS"] < by_name["front-light"]["axes"]["rear"]["RMS"]
        assert fixed[1]["mixed"]["RMS"] > fixed[0]["mixed"]["RMS"]*1.4
    fig.tight_layout(rect=(0,0,1,.96))
    fig.savefig(V11/"comparison-waveform-spectrum.png")
    spectrograms,panels=plt.subplots(3,2,figsize=(13,9),dpi=150,sharex=True,sharey=True)
    spectrograms.suptitle("V1 / V1.1 · 32-second auditions · identical spectrogram scale",x=.08,ha="left",weight="bold")
    for row,vehicle in enumerate(vehicles):
        for column,(label,root) in enumerate([("V1",V1),("V1.1",V11)]):
            samples,rate=read_pcm(root/"auditions"/f"{vehicle}.wav")
            ax=panels[row,column]
            with np.errstate(divide="ignore"):
                ax.specgram(samples,NFFT=2048,Fs=rate,noverlap=1536,cmap="magma",vmin=-110,vmax=-35)
            ax.set_ylim(0,8000)
            ax.set_title(f"{vehicle} · {label}",fontsize=9,loc="left")
            ax.set_xlabel("Seconds")
            ax.set_ylabel("Hz")
            for time in [4,8,12,16,20,24,28]: ax.axvline(time,color="white",alpha=.3,lw=.6)
    spectrograms.tight_layout(rect=(0,0,1,.96))
    spectrograms.savefig(V11/"comparison-spectrograms.png")
    working={}
    unique={clip["file"]:clip for clip in banks["V1.1"]["clips"]}
    for vehicle in sorted({unit["vehicleId"] for unit in banks["V1.1"]["units"]}):
        files=set()
        for unit in [u for u in banks["V1.1"]["units"] if u["vehicleId"]==vehicle]:
            for clip in unique.values():
                if clip["familyId"]==unit["familyId"] and clip["rpmAnchor"] in [.04,.15] and clip["operatingMode"] in ["Drive","Coast"]:
                    if clip["soundLayer"]!="reduction-gear" or clip["gearRatio"] in unit["ratios"]:
                        files.add(clip["file"])
        working[vehicle]=sum((unique[file]["frames"]+128)*1.5*4 for file in files)
    report["estimated48kFloat32WorkingSetBytes"]=working
    for root,label in [(V1,"V1"),(V11,"V1.1")]:
        report["loops"][label]["familyBytes"] = {
            family:sum(clip["bytes"] for clip in {c["file"]:c for c in banks[label]["clips"]}.values() if clip["familyId"]==family)
            for family in sorted({unit["familyId"] for unit in banks[label]["units"]})}
        report["loops"][label]["auditionWavBytes"] = sum(path.stat().st_size for path in (root/"auditions").glob("*.wav"))
    report_lines += ["", "## 循环素材", "",
                     "| 版本 | 去重 WAV | 字节数 | 最大峰值 | 最大绝对 DC | 最大带外 RMS dBFS |", "|---|---|---|---|---|---|"]
    for label,values in report["loops"].items():
        report_lines.append(f"| {label} | {values['uniqueWavs']} | {values['bytes']} | {values['maxPeak']:.6f} | {values['maxAbsDC']:.8f} | {values['maxAbove12p5kHzDbFS']:.2f} |")
    report_lines += ["", "弱电气层接近 PCM16 量化底，带外相对比例会升高。绝对带外能量和相对值分别保留在 JSON 中。", "",
                     "## 重点过渡", "",
                     "| 车型与时间窗 | 版本 | Peak | 最大相邻采样差 | 最大 50 ms RMS 变化 dB |", "|---|---|---|---|---|"]
    for vehicle,window in [("xiaomi-su7-max-2026","SU7 high load"),("porsche-taycan-4s","Taycan shift")]:
        for label,take in report["auditions"][vehicle].items():
            measured=take["focusWindows"][window]
            report_lines.append(f"| {vehicle} / {window} | {label} | {measured['peak']:.5f} | {measured['maxAdjacentStep']:.5f} | {measured['maxShortTimeChangeDb']:.2f} |")
    report_lines += ["", "## 固定工况，使用相同 V1.1 混合器", "",
                     "| 车型 | 工况 | V1 素材 RMS | V1.1 素材 RMS |", "|---|---|---|---|"]
    for vehicle,cases in report["fixed"].items():
        for case in cases:
            report_lines.append(f"| {vehicle} | {case['name']} | {case['baselineV1SameMix']['RMS']:.5f} | {case['mixed']['RMS']:.5f} |")
    report_lines += ["", "完整阶段 RMS、独立声部、重点时间窗、短时曲线及前后轴轻载测试见 comparison.json。整体最大短时变化包含起步和文件结束包络，运行段指标另存。", "",
                     "固定文件名中的 v1-same-mix 表示保留的 V1 素材通过 V1.1 混合器渲染，输入和混合权重相同，用于隔离声学模型变化。原始 V1 主试听仍完整保留。", "",
                     "[波形与频谱](comparison-waveform-spectrum.png) · [完整时频图](comparison-spectrograms.png)", "",
                     "共振、机械纹理和调制参数均为 Estimated。主观听感等待验收。"]
    (V11/"comparison.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf8")
    (V11/"comparison-report.md").write_text("\n".join(report_lines)+"\n",encoding="utf8")
    print(json.dumps({"loops":report["loops"],"workingSetBytes":working,
        "auditions":{vehicle:{label:{key:data[key] for key in ["RMS","peak","crestDb","maxAdjacentStep","maxShortTimeChangeDb"]}
            for label,data in takes.items()} for vehicle,takes in report["auditions"].items()}},indent=2))


if __name__ == "__main__":
    main()
