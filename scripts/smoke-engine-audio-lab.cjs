const { app, BrowserWindow } = require('electron');
const { mkdirSync, writeFileSync, readFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const output = resolve(__dirname, '../artifacts/engine-audio-lab');
mkdirSync(output, { recursive: true });
app.setPath('userData', join(output, 'browser-profile'));
const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms));
const deadline = setTimeout(() => { console.error('Lab smoke timed out'); app.exit(1); }, 60000);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1600, height: 1100,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false } });
  const errors = [], checks = [];
  const assert = (value, label, details = '') => { if (!value) throw new Error(`${label} ${details}`); checks.push(label); };
  win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  const js = code => win.webContents.executeJavaScript(code, true);
  const ready = async () => {
    for (let i=0;i<100;i++) { if (await js('!document.getElementById("play").disabled')) return; await delay(30); }
    throw new Error('Transport operation did not settle');
  };
  const click = async id => { await ready(); await js(`document.getElementById(${JSON.stringify(id)}).click()`); if(id !== 'dispose') await ready(); };
  const inspect = () => js(`(() => {
    const {backend:b,transport:t}=window.engineAudioLab, d=b.engine.getDiagnostics();
    const wave=new Float32Array(2048);b.analyser?.getFloatTimeDomainData(wave);
    const bins=new Float32Array(1024);b.analyser?.getFloatFrequencyData(bins);
    return {state:b.state,clock:b.currentTime,hidden:document.hidden,playing:t.playing,time:t.time,name:t.timeline.name,input:t.latest?.telemetry,
      mix:{...d.mixState},initialized:d.initialized,nodes:d.persistentNodeCount,events:b.events,
      rms:Math.sqrt(wave.reduce((s,v)=>s+v*v,0)/wave.length),spectralSignal:bins.some(v=>v>-95),warning:t.warning};
  })()`);
  try {
    await win.loadURL('http://127.0.0.1:5196/dev/engine-audio-lab/');
    await delay(200);
    const initial = await inspect(); assert(initial.state === 'inactive' && !initial.initialized, 'no context before user activation');
    await click('play'); await delay(450);
    for (let i=0;i<20 && (await inspect()).rms===0;i++) await delay(250);
    let state = await inspect(); assert(state.state === 'running' && state.rms > 0 && state.spectralSignal, 'real V2 waveform and frequency signal', JSON.stringify(state));
    const set = (id, value) => js(`(() => {const e=document.getElementById(${JSON.stringify(id)});e.value=${JSON.stringify(String(value))};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await set('rpm-number', 3000); await set('throttle-number', 10); await set('engineLoad-number', 10); await delay(450);
    const light = await inspect();
    await set('engineLoad-number', 90); await delay(600); const heavy = await inspect();
    assert(light.input.rpm === heavy.input.rpm && light.input.throttle === heavy.input.throttle && heavy.input.engineLoad === 0.9,
      'RPM / throttle / load controls independent');
    assert(light.mix.firingHz === heavy.mix.firingHz && heavy.mix.exhaustPrimaryGain > light.mix.exhaustPrimaryGain * 2,
      'fixed RPM load step changes actual V2 response');
    await click('pause'); const paused = await inspect(); await delay(180); state = await inspect();
    assert(state.time === paused.time && state.state === 'suspended', 'pause suspends context and freezes timeline');
    await click('resume'); await delay(100); state = await inspect();
    assert(state.playing && state.state === 'running' && state.time > paused.time, 'resume restores playback');
    await click('pause');
    await js(`document.querySelector('[data-preset="Startup"]').click()`); await ready();
    await click('play'); await delay(2900); state = await inspect();
    assert(state.events.some(e => e.type === 'ICE_STARTER') && state.events.some(e => e.type === 'ICE_IGNITION'), 'real startup events execute', JSON.stringify({time:state.time,events:state.events,warning:state.warning,playing:state.playing}));
    await click('pause');
    const exported = await js('window.engineAudioLab.exportTimeline()');
    let download;
    win.webContents.session.once('will-download', (_event, item) => {
      item.setSavePath(join(output, 'exported-timeline.json'));
      download = new Promise((resolveDownload, reject) => item.once('done', (_event, result) => result === 'completed' ? resolveDownload() : reject(new Error(result))));
    });
    await click('export'); await delay(100); await download;
    assert(JSON.stringify(JSON.parse(readFileSync(join(output, 'exported-timeline.json'), 'utf8'))) === JSON.stringify(JSON.parse(exported)), 'JSON download matches timeline');
    await js(`document.querySelector('[data-preset="Idle"]').click()`); await ready();
    await js(`(() => {const transfer=new DataTransfer();transfer.items.add(new File([${JSON.stringify(exported)}],'timeline.json',{type:'application/json'}));const e=document.getElementById('file');e.files=transfer.files;e.dispatchEvent(new Event('change',{bubbles:true}));})()`); await delay(100);
    assert((await inspect()).name === 'Startup', 'file import restores exported timeline');
    await click('reset'); assert((await inspect()).time === 0, 'Reset returns timeline to start');
    await click('play'); await delay(100);
    writeFileSync(join(output, 'lab.png'), (await win.webContents.capturePage()).toPNG());
    await js('window.labClosingContext = window.engineAudioLab.backend.analyser.context; window.engineAudioLab.dispose()'); state = await inspect();
    assert(state.state === 'disposed' && !state.initialized && state.nodes === 0 && await js('window.labClosingContext.state === "closed"'), 'explicit close releases native context and graph');
    // Navigate away with a playing instance and keep only the old inspection reference.
    await win.reload(); await delay(350); await click('play'); await delay(150);
    await js('window.retiredLab = window.engineAudioLab; window.dispatchEvent(new PageTransitionEvent("pagehide"))'); await delay(100);
    assert(await js('window.retiredLab.backend.state === "disposed" && !window.retiredLab.backend.engine.getDiagnostics().initialized'), 'pagehide releases active audio');
    assert(errors.length === 0, `no browser console errors: ${errors.join('; ')}`);
    const result = { status: 'PASS', checks, light: { rms: light.rms, gain: light.mix.exhaustPrimaryGain }, heavy: { rms: heavy.rms, gain: heavy.mix.exhaustPrimaryGain }, errors };
    writeFileSync(join(output, 'phase1-smoke.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2)); clearTimeout(deadline); win.destroy(); app.exit(0);
  } catch (error) {
    console.error(String(error)); writeFileSync(join(output, 'phase1-smoke.json'), JSON.stringify({ status: 'FAIL', checks, error: String(error), errors }, null, 2));
    clearTimeout(deadline); win.destroy(); app.exit(1);
  }
});
