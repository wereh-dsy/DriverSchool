import type {CityPoint} from '../src/world/city/CityMapData';

/** Offline road-authoring search on the immutable terrain. This emits ordinary
 * XYZ control points; no search/index is installed in the playable game. */
export function alignMountainRoad(height:(x:number,z:number)=>number,waypoints:{x:number;z:number}[],maximumGrade=.115,avoid:CityPoint[]=[]):CityPoint[]{
 const cell=14,minX=-2700,minZ=-2300,nx=370,nz=305,size=nx*nz;
 const heights=new Float64Array(size);for(let z=0;z<nz;z++)for(let x=0;x<nx;x++)heights[z*nx+x]=height(minX+x*cell,minZ+z*cell);
 const index=(p:{x:number;z:number})=>Math.round((p.z-minZ)/cell)*nx+Math.round((p.x-minX)/cell);
 const point=(i:number):CityPoint=>({x:minX+i%nx*cell,y:heights[i]!,z:minZ+Math.floor(i/nx)*cell});
 const directions:{dx:number;dz:number;length:number}[]=[];
 for(let x=-3;x<=3;x++)for(let z=-3;z<=3;z++){if(!x&&!z)continue;const gcd=(a:number,b:number):number=>b?gcd(b,a%b):a;if(gcd(Math.abs(x),Math.abs(z))!==1)continue;directions.push({dx:x,dz:z,length:Math.hypot(x,z)*cell});}
 const occupied=new Uint8Array(size),result:CityPoint[]=[];
 const inBounds=(x:number,z:number)=>x>=1&&z>=1&&x<nx-1&&z<nz-1;
 const existing=new Uint8Array(size);
 for(const p of avoid){const id=index(p),x=id%nx,z=Math.floor(id/nx);for(let dx=-2;dx<=2;dx++)for(let dz=-2;dz<=2;dz++)if(inBounds(x+dx,z+dz)&&dx*dx+dz*dz<=4)existing[(z+dz)*nx+x+dx]=1;}
 for(let leg=1;leg<waypoints.length;leg++){
  const from=index(waypoints[leg-1]!),to=index(waypoints[leg]!),start=point(from),end=point(to),g=new Float64Array(size),parents=new Int32Array(size),closed=new Uint8Array(size);g.fill(Infinity);parents.fill(-1);g[from]=0;
  const heap:{id:number;score:number}[]=[];
  const push=(row:{id:number;score:number})=>{let i=heap.length;heap.push(row);while(i){const p=(i-1)>>1;if(heap[p]!.score<=row.score)break;heap[i]=heap[p]!;i=p;}heap[i]=row;};
  const pop=()=>{const top=heap[0]!,last=heap.pop()!;if(heap.length){let i=0;while(i*2+1<heap.length){let c=i*2+1;if(c+1<heap.length&&heap[c+1]!.score<heap[c]!.score)c++;if(heap[c]!.score>=last.score)break;heap[i]=heap[c]!;i=c;}heap[i]=last;}return top;};
  const heuristic=(id:number)=>{const p=point(id);return Math.max(Math.hypot(p.x-end.x,p.z-end.z),Math.abs(p.y!-end.y!)/maximumGrade);};push({id:from,score:heuristic(from)});
  let expanded=0;
  while(heap.length){const {id}=pop();if(closed[id])continue;closed[id]=1;if(id===to)break;if(++expanded>size)throw Error('Alignment search exceeded terrain grid');
   const x=id%nx,z=Math.floor(id/nx),p=point(id),prev=parents[id]>=0?point(parents[id]!):undefined;
   for(const dir of directions){const xx=x+dir.dx,zz=z+dir.dz;if(!inBounds(xx,zz))continue;const next=zz*nx+xx;if(closed[next])continue;const q=point(next),grade=Math.abs(q.y!-p.y!)/dir.length;if(grade>maximumGrade)continue;
    let blocked=false;
    for(const f of [.25,.5,.75,1]){const sx=Math.round(x+dir.dx*f),sz=Math.round(z+dir.dz*f),key=sz*nx+sx,px=minX+sx*cell,pz=minZ+sz*cell;
     if(occupied[key]&&Math.hypot(px-start.x,pz-start.z)>75&&Math.hypot(px-end.x,pz-end.z)>75||existing[key]&&Math.hypot(px-waypoints[0]!.x,pz-waypoints[0]!.z)>55&&Math.hypot(px-waypoints.at(-1)!.x,pz-waypoints.at(-1)!.z)>55){blocked=true;break;}}
    if(blocked)continue;
    const turn=prev?1-((p.x-prev.x)*dir.dx+(p.z-prev.z)*dir.dz)/(Math.hypot(p.x-prev.x,p.z-prev.z)*Math.hypot(dir.dx,dir.dz)):0;
    const cost=g[id]!+dir.length*(1+.1*(grade/.1)**4+2*turn*turn);
    if(cost>=g[next]!)continue;g[next]=cost;parents[next]=id;push({id:next,score:cost+heuristic(next)});
   }
  }
  if(!Number.isFinite(g[to]))throw Error(`No grade-feasible natural alignment for leg ${leg}: ${JSON.stringify(start)} to ${JSON.stringify(end)}`);
  const ids:number[]=[];for(let id=to;id>=0;id=parents[id]!)ids.push(id);ids.reverse();const path=ids.map(point);
  for(const p of result.length?path.slice(1):path){let repeat=-1;for(let i=Math.max(1,result.length-100);i<result.length;i++)if(result[i]!.x===p.x&&result[i]!.z===p.z){repeat=i;break;}if(repeat>=0)result.splice(repeat+1);else result.push(p);}
  for(const id of ids){const x=id%nx,z=Math.floor(id/nx);for(let dx=-2;dx<=2;dx++)for(let dz=-2;dz<=2;dz++)if(inBounds(x+dx,z+dz)&&dx*dx+dz*dz<=4)occupied[(z+dz)*nx+x+dx]=1;}
 }
 return result;
}
