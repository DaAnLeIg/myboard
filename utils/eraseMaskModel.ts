/** Serializable object-local erasures. Coordinates are relative to the object's center.
 * No executable SVG, external URLs or Fabric clip-path objects are accepted from storage. */
export const ERASE_MASK_KEY="mbEraseMask";
export type XY={x:number;y:number};
type Pair=[number,number];
export type EraseStroke={p:Pair[];u:Pair;v:Pair};
const LIMIT=4096;
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=1_000_000;
const pair=(v:unknown):v is Pair=>Array.isArray(v)&&v.length===2&&v.every(finite);
export function parseEraseMask(value:unknown):EraseStroke[]|null{
 if(typeof value!=="string"||value.length>180000)return null;
 try{
  const v:unknown=JSON.parse(value);
  if(!Array.isArray(v)||v.length>LIMIT)return null;
  let count=0;
  for(const s of v){if(!s||typeof s!=="object"||!pair(s.u)||!pair(s.v)||!Array.isArray(s.p)||!s.p.length||!s.p.every(pair))return null;count+=s.p.length;if(count>LIMIT)return null;}
  return v as EraseStroke[];
 }catch{return null;}
}
const round=(n:number)=>Math.round(n*100)/100;
export function localEraseStroke(points:XY[],radius:number,inverse:readonly number[]):EraseStroke{
 const [a,b,c,d,e,g]=inverse;
 return {p:points.map(({x,y})=>[round(a*x+c*y+e),round(b*x+d*y+g)]),u:[round(a*radius),round(b*radius)],v:[round(c*radius),round(d*radius)]};
}
export function appendErasePoint(points:XY[],p:XY,minDistance=4){
 const last=points.at(-1);
 if(!last||Math.hypot(p.x-last.x,p.y-last.y)>=minDistance)points.push(p);
}
/** Each filled capsule is a union of disks and connecting rectangles with consistent winding. */
export function eraseMaskPath(strokes:EraseStroke[]):string{
 const paths:string[]=[];
 const poly=(p:Pair[])=>{
  let area=0;for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length];area+=a[0]*b[1]-a[1]*b[0];}
  if(area<0)p.reverse();
  paths.push("M"+p.map(a=>round(a[0])+" "+round(a[1])).join("L")+"Z");
 };
 for(const s of strokes){
  const [ux,uy]=s.u,[vx,vy]=s.v;
  // The basis maps a scene-space unit disk to this object's local ellipse.
  const det=ux*vy-uy*vx;
  if(!Number.isFinite(det)||Math.abs(det)<1e-8)continue;
  for(let i=0;i<s.p.length;i++){
   const [x,y]=s.p[i],ring:Pair[]=[];
   for(let k=0;k<12;k++){const angle=k*Math.PI/6;ring.push([x+ux*Math.cos(angle)+vx*Math.sin(angle),y+uy*Math.cos(angle)+vy*Math.sin(angle)]);}
   poly(ring);
   if(!i)continue;
   const [px,py]=s.p[i-1],dx=x-px,dy=y-py;
   const a=(vy*dx-vx*dy)/det,b=(-uy*dx+ux*dy)/det,len=Math.hypot(a,b);
   if(len<1e-8)continue;
   const nx=(-b*ux+a*vx)/len,ny=(-b*uy+a*vy)/len;
   poly([[px+nx,py+ny],[x+nx,y+ny],[x-nx,y-ny],[px-nx,py-ny]]);
  }
 }
 return paths.join("");
}
