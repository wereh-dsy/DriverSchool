const { app, BrowserWindow, powerMonitor } = require('electron');
const { resolve } = require('node:path');
const { writeFileSync } = require('node:fs');
app.setPath('userData', resolve('.tmp-startup-adas-profile'));
const timeout = setTimeout(() => { console.error('Startup/ADAS profile timeout'); app.exit(1); }, 240000);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1440, height: 900, show: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.webContents.on('console-message', event => { if(event.level==='error') console.error(event.message); });
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  try {
    await win.loadURL('http://127.0.0.1:5187/scripts/startup-adas-profile.html');
    for (let i=0;i<1800;i++) {
      const state = await win.webContents.executeJavaScript('({ready:!!window.startupAdasProfile?.ready,errors:window.startupAdasProfile?.errors??[]})');
      if(state.errors.length) throw Error(state.errors.join('\n'));
      if(state.ready) break;
      if(i%100===0) console.log('Loading: '+await win.webContents.executeJavaScript('document.body.innerText.slice(-320)'));
      await delay(100);
    }
    if(!await win.webContents.executeJavaScript('!!window.startupAdasProfile?.ready')) throw Error('Actual game loading did not reach ready');
    const result = await win.webContents.executeJavaScript('window.startupAdasProfile.run()', true);
    result.power = { onBattery: powerMonitor.isOnBatteryPower() };
    writeFileSync(resolve('.tmp-startup-adas-runtime.json'), JSON.stringify(result,null,2));
    if(result.errors.length) throw Error(result.errors.join('\n'));
    console.log(JSON.stringify(result,null,2)); clearTimeout(timeout); app.exit(0);
  } catch(error) {
    const partial = await win.webContents.executeJavaScript('({stages:window.startupAdasProfile?.stages,errors:window.startupAdasProfile?.errors,body:document.body.innerText.slice(-1000)})').catch(()=>null);
    writeFileSync(resolve('.tmp-startup-adas-error.json'),JSON.stringify({error:String(error),partial},null,2));
    console.error(error); clearTimeout(timeout); app.exit(1);
  }
});
