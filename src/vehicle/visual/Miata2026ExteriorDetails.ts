import * as T from 'three';

/** Authored procedural detail atlas, created once with the static exterior.
 * No downloaded photo, dynamic canvas redraw, extra renderer or shader pass. */
export function createMiataExteriorAtlas(): T.CanvasTexture {
  const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=1024;
  const c=canvas.getContext('2d');
  if(c){
    c.clearRect(0,0,1024,1024);
    // Fine hexagonal grille cells with recessed centres and lit upper edges.
    c.fillStyle='#080a0c';c.fillRect(0,0,1024,256);
    for(let row=-1;row<16;row++)for(let col=-1;col<55;col++){
      const x=col*20+(row%2)*10,y=row*19;
      c.beginPath();for(let i=0;i<6;i++){
        const a=i*Math.PI/3;const px=x+Math.cos(a)*10,py=y+Math.sin(a)*9;
        if(i===0)c.moveTo(px,py);else c.lineTo(px,py);
      }c.closePath();c.lineWidth=2;c.strokeStyle='#34383b';c.stroke();
      c.beginPath();c.moveTo(x-7,y-5);c.lineTo(x,y-9);c.lineTo(x+7,y-5);
      c.lineWidth=1;c.strokeStyle='#61686d';c.stroke();
    }
    const lamp=c.createLinearGradient(0,256,0,512);
    lamp.addColorStop(0,'#5b6670');lamp.addColorStop(.25,'#18202a');lamp.addColorStop(.65,'#090d13');lamp.addColorStop(1,'#303b43');
    c.fillStyle=lamp;c.fillRect(0,256,1024,256);
    for(let x=0;x<1024;x+=32){
      c.strokeStyle=x%64===0?'#61717d':'#2d3b47';c.lineWidth=2;
      c.beginPath();c.moveTo(x,282);c.lineTo(x-22,466);c.stroke();
    }
    c.strokeStyle='#a7b7c2';c.lineWidth=4;c.beginPath();c.moveTo(20,296);c.bezierCurveTo(300,270,680,290,1000,336);c.stroke();
    const tail=c.createLinearGradient(0,512,0,768);
    tail.addColorStop(0,'#8b2634');tail.addColorStop(.4,'#35050e');tail.addColorStop(1,'#120309');
    c.fillStyle=tail;c.fillRect(0,512,1024,256);
    for(let y=535;y<752;y+=13)for(let x=8;x<1024;x+=18){
      c.fillStyle='#b93648';c.fillRect(x,y,10,3);c.fillStyle='#4a101b';c.fillRect(x,y+4,10,3);
    }
    // Trim/badging region has a transparent background.
    c.fillStyle='#c6ccd1';c.textAlign='center';c.textBaseline='middle';
    c.font='italic 64px Arial';c.fillText('MX-5',256,838);
    c.font='24px Arial';c.fillText('SKYACTIV-G',768,838);
    c.fillStyle='#111318';c.fillRect(16,906,992,110);
    c.strokeStyle='#8b9299';c.lineWidth=3;c.strokeRect(25,914,974,94);
    c.fillStyle='#e2e3e5';c.font='54px Arial';c.fillText('MX-5',512,961);
  }
  const texture=new T.CanvasTexture(canvas);texture.name='ND static grille optics and badging atlas';
  texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=4;return texture;
}

export function atlasUV(geometry:T.BufferGeometry,x:number,y:number,w:number,h:number):void {
  const uv=geometry.getAttribute('uv');
  if(!uv)return;
  for(let i=0;i<uv.count;i++)uv.setXY(i,(x+uv.getX(i)*w)/1024,1-(y+(1-uv.getY(i))*h)/1024);
  uv.needsUpdate=true;
}

/** ShapeGeometry UVs are local metres, so map them through their actual bounds. */
export function shapeAtlasUV(geometry:T.BufferGeometry,x:number,y:number,w:number,h:number):void {
  geometry.computeBoundingBox();const b=geometry.boundingBox!,p=geometry.getAttribute('position');
  const uv=new T.Float32BufferAttribute(new Float32Array(p.count*2),2);
  for(let i=0;i<p.count;i++)uv.setXY(i,(p.getX(i)-b.min.x)/Math.max(.001,b.max.x-b.min.x),
    (p.getY(i)-b.min.y)/Math.max(.001,b.max.y-b.min.y));
  geometry.setAttribute('uv',uv);atlasUV(geometry,x,y,w,h);
}
