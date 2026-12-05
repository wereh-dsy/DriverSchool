import { createSpecialScenario, SPECIAL_SCENARIO_NAMES } from './SpecialScenarios';
import type { SpecialTrafficManager } from './SpecialTrafficManager';
import { DIFFICULTIES, type Difficulty, type SpecialScenario, type SpecialScenarioId } from './SpecialTypes';

/** Map-owned DOM controller. Uses the same floating-panel pattern as ScenarioDebugger,
 * with no global hotkey or dependency on Agent/Driving Lab tools. */
export class SpecialScenarioHUD {
  readonly root=document.createElement('div');
  private readonly panel=document.createElement('section');
  private readonly toggle=document.createElement('button');
  private readonly status=document.createElement('div');
  private readonly details=document.createElement('p');
  private readonly list=document.createElement('div');
  private readonly scenario=document.createElement('select');
  private readonly difficulty=document.createElement('select');
  private readonly fields=new Map<string,HTMLInputElement>();
  private manager?:SpecialTrafficManager;
  private clock=0;
  isOpen=false;
  onVisibilityChange?: (open:boolean)=>void;
  constructor(host:HTMLElement,private readonly startScenario:(scenario:SpecialScenario)=>void,private readonly freeDrive:()=>void) {
    this.root.style.cssText='position:absolute;left:16px;top:105px;z-index:45;max-width:calc(100vw - 32px);font:13px system-ui;color:#e8eef3;pointer-events:auto';
    this.toggle.textContent='专项场景 · S01–S10 / S13';this.toggle.onclick=()=>this.setOpen(!this.isOpen);
    this.toggle.style.cssText='background:#172c38;color:#e8eef3;border:1px solid #65808d;border-radius:7px;padding:8px 12px;cursor:pointer';
    this.status.style.cssText='background:#172c38dc;border-radius:5px;padding:5px 9px;margin-top:5px;max-width:380px';
    this.panel.style.cssText='display:none;width:410px;max-width:calc(100vw - 50px);max-height:70vh;overflow:auto;margin-top:6px;padding:14px;border-radius:9px;background:#14232bf5;border:1px solid #65808d;box-shadow:0 6px 25px #0008';
    const heading=document.createElement('strong');heading.textContent='复杂路况专项测试 · 配置时暂停仿真';this.panel.append(heading);
    const close=document.createElement('button');close.textContent='关闭';close.style.float='right';close.onclick=()=>this.setOpen(false);this.panel.append(close);
    for(const [id,name]of Object.entries(SPECIAL_SCENARIO_NAMES)){const option=document.createElement('option');option.value=id;option.textContent=`${id} ${name}`;this.scenario.append(option);}
    for(const value of DIFFICULTIES){const option=document.createElement('option');option.value=value;option.textContent=value;this.difficulty.append(option);}
    this.difficulty.value='Normal';this.label('场景',this.scenario);this.label('难度',this.difficulty);
    this.panel.append(this.details);this.number('seed','随机种子',20261124,0,4294967295,1);
    this.number('x','自车 X / m',0,-215,215,.1);this.number('z','自车 Z / m',0,-270,110,.1);
    this.number('yaw','自车朝向 / °',0,-180,180,.01);this.number('speed','初始速度 / km/h',0,0,54,.1);
    const buttons=document.createElement('div');buttons.style.cssText='display:flex;gap:7px;flex-wrap:wrap;margin:12px 0';
    const button=(text:string,action:()=>void)=>{const b=document.createElement('button');b.textContent=text;b.style.cssText='padding:6px 9px;cursor:pointer';b.onclick=()=>{try{action();}catch(error){this.details.textContent=String(error);}};buttons.append(b);};
    button('开始场景',()=>{
      const s=this.selection(),value=(id:string)=>this.fields.get(id)!.valueAsNumber;
      for(const field of this.fields.values())if(!field.checkValidity()||!Number.isFinite(field.valueAsNumber))throw Error('请填写有效的配置数值');
      s.seed=value('seed')>>>0;s.ego.position.x=value('x');s.ego.position.z=value('z');s.ego.yaw=value('yaw')*Math.PI/180;s.ego.speed=value('speed')/3.6;
      this.startScenario(s);this.setOpen(false);
    });
    button('重置场景',()=>{this.manager?.reset();this.setOpen(false);});
    button('清空实体',()=>{this.manager?.clear();this.update(1);});
    button('返回自由驾驶',()=>{this.manager?.clear();this.freeDrive();this.setOpen(false);});
    this.panel.append(buttons,this.list);
    const note=document.createElement('p');note.textContent='S10 无信号路口抢行；S13 从居民街到混合交通区连续触发多组混杂险情。S11 / S12 仍预留。完成只判断到达区域，不限定驾驶路线或谁必须让行。';note.style.cssText='color:#b2c4ce;line-height:1.5';this.panel.append(note);
    this.scenario.onchange=this.difficulty.onchange=()=>this.loadDefaults();
    this.panel.addEventListener('keydown',event=>event.stopPropagation());this.panel.addEventListener('keyup',event=>event.stopPropagation());
    this.root.append(this.toggle,this.status,this.panel);host.append(this.root);this.loadDefaults();this.root.hidden=true;
  }
  private label(text:string,input:HTMLElement):void {
    const label=document.createElement('label');label.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:9px';
    label.append(document.createTextNode(text),input);input.style.cssText='min-width:130px;max-width:245px;background:#253c48;color:#eff4f7;border:1px solid #65808d;border-radius:4px;padding:4px';this.panel.append(label);
  }
  private number(id:string,label:string,value:number,min:number,max:number,step:number):void {
    const input=document.createElement('input');input.type='number';input.value=String(value);input.min=String(min);input.max=String(max);input.step=String(step);this.fields.set(id,input);this.label(label,input);
  }
  private selection():SpecialScenario{return createSpecialScenario(this.scenario.value as SpecialScenarioId,this.difficulty.value as Difficulty);}
  private loadDefaults():void {const s=this.selection();this.details.textContent=`${s.area} 区 · ${s.description}`;
    for(const [id,value]of Object.entries({x:s.ego.position.x,z:s.ego.position.z,yaw:s.ego.yaw*180/Math.PI,speed:s.ego.speed*3.6}))this.fields.get(id)!.value=String(Number(value.toFixed(2)));}
  bind(manager:SpecialTrafficManager|undefined):void {this.manager=manager;this.setOpen(false);this.update(1);}
  setAvailable(available:boolean):void {this.root.hidden=!available;if(!available)this.setOpen(false);}
  setOpen(open:boolean):void {if(open===this.isOpen)return;this.isOpen=open;this.panel.style.display=open?'block':'none';this.onVisibilityChange?.(open);this.update(1);}
  update(dt:number):void {
    this.clock+=dt;if(this.clock<.2)return;this.clock=0;
    const manager=this.manager,s=manager?.scenario;
    this.status.textContent=manager?`${s?`${s.id} ${s.difficulty} · `:''}${manager.status} · ${manager.participants.length} 个参与者 · ${manager.waveProgress} · ${manager.elapsed.toFixed(1)}s`:'';
    if(!this.isOpen)return;this.list.replaceChildren();
    const title=document.createElement('strong');title.textContent='当前物理交通参与者';this.list.append(title);
    for(const a of manager?.participants??[]) {
      const row=document.createElement('p');const s=a.snapshot;
      row.textContent=`${a.config.id} [${a.config.type}] · ${a.behavior.state} · ${(s.speed*3.6).toFixed(1)} km/h · (${s.x.toFixed(1)}, ${s.z.toFixed(1)})`;
      row.style.cssText='margin:6px 0;border-bottom:1px solid #47606d;padding-bottom:6px';this.list.append(row);
    }
  }
  dispose():void {this.onVisibilityChange=undefined;this.manager=undefined;this.root.remove();}
}
