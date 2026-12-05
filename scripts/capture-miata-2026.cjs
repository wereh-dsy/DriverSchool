const {app,BrowserWindow}=require('electron');
const {mkdirSync,writeFileSync}=require('node:fs');const {resolve,join}=require('node:path');
const root=resolve(__dirname,'..'),out=join(root,'artifacts/miata-2026');mkdirSync(out,{recursive:true});
app.setPath('userData',join(root,'.tmp-miata-preview-profile'));
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
const deadline=setTimeout(()=>{console.error('MX-5 capture timeout');app.exit(1);},90000);
app.whenReady().then(async()=>{
  console.log("MX-5 capture: Electron ready");
  const win=new BrowserWindow({show:false,width:1240,height:900,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  const errors=[];win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message);});
  try{
    await win.loadURL('http://127.0.0.1:5195/preview.html'); console.log('MX-5 preview loaded');
    const data=[];
    for(const [view,f,name] of [['front',0,'closed-front'],['rear',0,'closed-rear'],['side',0,'closed-side'],['front',1,'open-front'],['rear',1,'open-rear'],['cockpit',0,'cockpit-closed'],['cockpit',1,'cockpit-open'],['overhead',1,'open-cabin'],['rear',.42,'roof-folding']]){
      const result=await win.webContents.executeJavaScript(`window.captureMiata(${JSON.stringify(view)},${f})`);
      writeFileSync(join(out,name+'.png'),Buffer.from(result.png.split(',')[1],'base64'));delete result.png;data.push({name,...result});
    }
    const wet=await win.webContents.executeJavaScript("window.captureMiata('cockpit',1,.85)");
    writeFileSync(join(out,'cockpit-open-rain.png'),Buffer.from(wet.png.split(',')[1],'base64'));
    await win.webContents.executeJavaScript("window.captureMiata('rear',0,0)");
    const movie=await win.webContents.executeJavaScript('window.recordMiata()');writeFileSync(join(out,'soft-top-cycle.webm'),Buffer.from(movie.split(',')[1],'base64'));
    const audio=await win.webContents.executeJavaScript('window.audioMiata()');
    await win.webContents.executeJavaScript('window.disposeMiata()');
    writeFileSync(join(out,'preview-results.json'),JSON.stringify({data,audio,errors},null,2));
    if(errors.length)throw Error(errors.join('\n'));console.log(JSON.stringify({captures:data.length,audio,errors}));clearTimeout(deadline);app.exit(0);
  }catch(error){console.error(error);writeFileSync(join(out,'preview-error.json'),JSON.stringify({error:String(error),errors},null,2));clearTimeout(deadline);app.exit(1);}
});
