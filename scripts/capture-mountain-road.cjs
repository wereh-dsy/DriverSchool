const {app,BrowserWindow}=require('electron');
const {mkdirSync,writeFileSync,readFileSync}=require('node:fs');const {resolve,join}=require('node:path');
const scenic=process.argv.includes('--scenic'),quick=scenic||process.argv.includes('--quick');
const out=resolve(scenic?'artifacts/mountain-road-v5':quick?'artifacts/mountain-road-v2':'artifacts/mountain-road');mkdirSync(out,{recursive:true});
app.setPath('userData',resolve('.tmp-mountain-road-preview-profile'));
for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows','enable-precise-memory-info'])app.commandLine.appendSwitch(flag);
const deadline=setTimeout(()=>{console.error('Mountain Road inspection timeout');app.exit(1);},480000);
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,width:1680,height:1050,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}}),errors=[];
 win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message);});
 try{
  const port=Number(process.env.MOUNTAIN_PREVIEW_PORT??5197);
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid mountain preview port');
  await win.loadURL(`http://127.0.0.1:${port}/scripts/mountain-road-preview.html`);
  for(let i=0;i<1200;i++){if(await win.webContents.executeJavaScript('!!window.mountainReady'))break;await new Promise(r=>setTimeout(r,150));if(i===1199)throw Error('Map preview did not become ready');}
  const data=[];
  const map=JSON.parse(readFileSync('src/world/mountain-road/mountain-road.json','utf8')),main=map.roads.filter(r=>r.id.startsWith('regional:mountain-')),points=main.flatMap((r,i)=>i?r.centerline.slice(1):r.centerline);let along=0,best=Infinity,hairpin=0;
  for(let i=0;i<points.length;i++){const p=points[i];if(i)along+=Math.hypot(p.x-points[i-1].x,p.z-points[i-1].z);const d=Math.hypot(p.x+120,p.z-950);if(d<best){best=d;hairpin=along;}}
  const views=scenic?[
   ['山脊沟谷',5000,true],['盘山主路',4290,false],['迎云隧道',3358,false],['青石坡观景点',273,false,'foothill-view'],
  ]:quick?[['山脊沟谷全景',5000,true],['盘山主路',4400,false],['水泥旧岭',1800,false,'old-pass'],['碎石林道',550,false,'forest-track']]:[['全景',8900,true],['山脚入口',40,false],['连续发卡弯',hairpin-40,false],['叠翠挡墙',3900,false],['迎云隧道',7180,false],['山脊观景',8900,false],['清涧桥',10500,false],['背坡组合弯',12300,false]];
  for(const [name,station,overview,group] of views){
   if(process.argv.includes('--main-only')&&name!=='盘山主路')continue;
   if(process.argv.includes('--landscape-only')&&name!=='青石坡观景点'&&name!=='山脊沟谷')continue;
   console.log('Capturing '+name);const result=await win.webContents.executeJavaScript(`window.captureMountain(${JSON.stringify(name)},${station},${overview},${JSON.stringify(group)})`);
   writeFileSync(join(out,`${scenic?views.findIndex(view=>view[0]===name):data.length}-${name}.png`),Buffer.from(result.png.split(',')[1],'base64'));delete result.png;data.push(result);
  }
  writeFileSync(join(out,'capture-data.json'),JSON.stringify({data,errors},null,2));
  const performance=quick?null:await win.webContents.executeJavaScript('window.measureMountain(30)');
  const disposal=await win.webContents.executeJavaScript('window.disposeMountain()');
  writeFileSync(join(out,'visual-validation.json'),JSON.stringify({data,performance,disposal,errors},null,2));
  if(errors.length)throw Error(errors.join('\n'));console.log(JSON.stringify({captures:data.length,performance,disposal}));clearTimeout(deadline);app.exit(0);
 }catch(error){writeFileSync(join(out,'visual-error.json'),JSON.stringify({error:String(error),errors},null,2));console.error(error);clearTimeout(deadline);app.exit(1);}
});
