const {app,BrowserWindow}=require('electron');
const {writeFileSync,mkdirSync}=require('node:fs');const {resolve,join}=require('node:path');
const out=resolve('artifacts/mountain-road');mkdirSync(out,{recursive:true});app.setPath('userData',resolve('.tmp-mountain-road-game-profile'));
for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
const delay=ms=>new Promise(r=>setTimeout(r,ms)),errors=[],runs=[];
const timeout=setTimeout(()=>{writeFileSync(join(out,'game-smoke.json'),JSON.stringify({passed:false,errors:['timeout',...errors],runs},null,2));app.exit(1);},300000);
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,width:1440,height:960,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message);});
 const js=s=>win.webContents.executeJavaScript(s);
 try{
  for(let cycle=0;cycle<2;cycle++){
   const started=Date.now();await win.loadURL(process.argv[2]||'http://127.0.0.1:5197/?ground=mountain-road');
   for(let i=0;i<600;i++){if(await js(`!!document.querySelector('[data-action="start"]:not(:disabled)')`))break;await delay(200);if(i===599)throw Error('Menu did not become ready');}
   const selected=await js(`(()=>{const option=document.querySelector('[data-map="mountain-road"]');if(!option)return false;option.click();const picker=document.querySelector('[data-vehicle-picker]');picker.value='mazda-mx5-club-softtop-2026';picker.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('[data-action="start"]').click();return true;})()`);if(!selected)throw Error('Independent Mountain Road entry missing');
   let state;
   for(let i=0;i<900;i++){state=await js(`({phase:document.querySelector('#app')?.dataset.uiPhase,message:document.querySelector('[data-screen="loading"]')?.textContent,map:document.querySelector('[data-current-map]')?.textContent})`);if(state.phase==='driving')break;if(state.message?.includes('场景暂时无法载入'))throw Error(state.message);await delay(200);if(i===899)throw Error('Driving entry timed out: '+JSON.stringify(state));}
   await delay(1500);const screenshot=await win.webContents.capturePage();writeFileSync(join(out,`game-cockpit-${cycle}.png`),screenshot.toPNG());runs.push({cycle,loadMs:Date.now()-started,...state});console.log(JSON.stringify(runs.at(-1)));
  }
  writeFileSync(join(out,'game-smoke.json'),JSON.stringify({passed:!errors.length,runs,errors},null,2));clearTimeout(timeout);win.destroy();app.exit(errors.length?1:0);
 }catch(error){errors.push(String(error));writeFileSync(join(out,'game-smoke.json'),JSON.stringify({passed:false,runs,errors},null,2));console.error(error);clearTimeout(timeout);app.exit(1);}
});
