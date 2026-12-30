export const SHAPES_2D = ["line", "arrow", "circle", "oval", "rectangle", "triangle", "polygon:5", "curve", "wave", "dashed"] as const;
export const SHAPES_3D = ["sphere", "cube", "cuboid", "cone", "cylinder", "prism:3", "pyramid", "tetrahedron", "octahedron", "decahedron", "dodecahedron", "icosahedron"] as const;
export type ShapeTool = (typeof SHAPES_2D)[number] | (typeof SHAPES_3D)[number] | `polygon:${number}` | `prism:${number}`;
export function isShapeTool(tool: string): tool is ShapeTool {
  return (SHAPES_2D as readonly string[]).includes(tool) || (SHAPES_3D as readonly string[]).includes(tool) || /^(polygon|prism):([3-9]|1[0-2])$/.test(tool);
}
type XY = { x: number; y: number };
type V = [number, number, number];
export type Quaternion = [number,number,number,number];
export const IDENTITY_ROTATION: Quaternion = [0,0,0,1];
export function isSolidTool(tool:string): boolean { return (SHAPES_3D as readonly string[]).includes(tool)||/^prism:([3-9]|1[0-2])$/.test(tool); }
type Edge = { a: number; b: number; hidden: boolean };
const sub = (a: V, b: V): V => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const dot = (a: V, b: V) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a: V,b: V): V => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const length = (a: V) => Math.hypot(...a);
const unit = (a: V): V => { const n = length(a); return [a[0]/n,a[1]/n,a[2]/n]; };
// Avoid an exactly edge-on face in the tetrahedron projection.
const view = unit([3, 2, 5.4]);
const right = unit(cross([0,1,0],view));
const up = cross(view,right);
const signs = [-1,1];
const phi = (1+Math.sqrt(5))/2;
function ring(n:number,y:number,r=1):V[] {
  return Array.from({length:n},(_,i)=>[r*Math.cos(2*Math.PI*i/n+0.19),y,r*Math.sin(2*Math.PI*i/n+0.19)] as V);
}
export function solidVertices(tool: ShapeTool): V[] {
  if(tool==="tetrahedron") return [[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]];
  if(tool==="octahedron") return [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
  if(tool==="cube"||tool==="cuboid") return signs.flatMap(x=>signs.flatMap(y=>signs.map(z=>[x*(tool==="cuboid"?1.5:1),y,z] as V)));
  if(tool==="pyramid") return [...ring(4,-0.8),[0,1.2,0]];
  if(tool==="decahedron") return [...ring(5,0),[0,1.2,0],[0,-1.2,0]];
  if(tool.startsWith("prism:")) {const n=Number(tool.split(":")[1]);return [...ring(n,-1),...ring(n,1)];}
  if(tool==="icosahedron"||tool==="dodecahedron"){
    const v: V[]=[];
    if(tool==="dodecahedron") for(const x of signs) for(const y of signs) for(const z of signs) v.push([x,y,z]);
    const a=tool==="dodecahedron"?1/phi:1,b=phi;
    for(const s of signs) for(const t of signs) {
      if(tool==="dodecahedron") v.push([0,s*a,t*b],[s*a,t*b,0],[t*b,0,s*a]);
      else v.push([0,s*a,t*b],[s*a,t*b,0],[t*b,0,s*a]);
    }
    return v;
  }
  return [];
}
/** Convex hull planes, with coplanar triangles merged into one polygonal face. */
export function solidEdges(vertices: V[], camera: V = view): Edge[] {
  const faces = new Map<string,{ids:number[];normal:V}>();
  const eps=1e-6;
  for(let i=0;i<vertices.length;i++) for(let j=i+1;j<vertices.length;j++) for(let k=j+1;k<vertices.length;k++){
    let n=cross(sub(vertices[j],vertices[i]),sub(vertices[k],vertices[i]));
    if(length(n)<eps)continue;
    n=unit(n);
    const ds=vertices.map(p=>dot(n,sub(p,vertices[i])));
    if(ds.some(d=>d>eps)&&ds.some(d=>d< -eps))continue;
    if(ds.some(d=>d>eps))n=[-n[0],-n[1],-n[2]];
    const ids=ds.flatMap((d,index)=>Math.abs(d)<eps?[index]:[]);
    faces.set(ids.join(","),{ids,normal:n});
  }
  // Two vertices form an edge only if they are shared by two hull faces.
  const pairs=new Map<string,{a:number;b:number;normals:V[]}>();
  for(const {ids,normal} of faces.values()) for(let i=0;i<ids.length;i++) for(let j=i+1;j<ids.length;j++){
    const a=ids[i],b=ids[j],key=a+":"+b;
    const p=pairs.get(key)??{a,b,normals:[]};p.normals.push(normal);pairs.set(key,p);
  }
  return Array.from(pairs.values()).filter(p=>p.normals.length>=2).map(p=>({a:p.a,b:p.b,hidden:p.normals.every(n=>dot(n,camera)<-eps)}));
}
function pointsPath(points:XY[],closed=false):string{
  return points.length===0?"": "M "+points.map((p,i)=>(i?"L ":"")+p.x+" "+p.y).join(" ")+(closed?" Z":"");
}
function dashedPath(points:XY[],dash=5,gap=4):string{
  let out="",phase=0;
  const period=dash+gap;
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],d=Math.hypot(b.x-a.x,b.y-a.y);
    if(d<1e-8)continue;
    let at=0;
    while(at<d-1e-8){
      const visible=phase<dash-1e-8;
      const step=Math.min(d-at,(visible?dash:period)-phase);
      if(step<1e-8){phase=0;continue;}
      if(visible)out+=" M "+(a.x+(b.x-a.x)*at/d)+" "+(a.y+(b.y-a.y)*at/d)+" L "+(a.x+(b.x-a.x)*(at+step)/d)+" "+(a.y+(b.y-a.y)*(at+step)/d);
      at+=step;phase=(phase+step)%period;
    }
  }
  return out.trim();
}
function normalizeQ(q:Quaternion):Quaternion {
  const n=Math.hypot(...q);
  return n>1e-9?q.map(x=>x/n) as Quaternion:[...IDENTITY_ROTATION];
}
function multiplyQ(a:Quaternion,b:Quaternion):Quaternion {
  const [x,y,z,w]=a,[X,Y,Z,W]=b;
  return normalizeQ([w*X+x*W+y*Z-z*Y,w*Y-x*Z+y*W+z*X,w*Z+x*Y-y*X+z*W,w*W-x*X-y*Y-z*Z]);
}
function rotateV(p:V,q:Quaternion):V {
  const v:V=[q[0],q[1],q[2]],t=cross(v,p).map(x=>2*x) as V,c=cross(v,t);
  return p.map((x,i)=>x+q[3]*t[i]+c[i]) as V;
}
function screenVector(x:number,y:number,z:number):V {
  return right.map((r,i)=>r*x+up[i]*y+view[i]*z) as V;
}
function ball(p:XY):V {
  const d=Math.hypot(p.x,p.y);
  return d>=1?screenVector(p.x/d,-p.y/d,0):screenVector(p.x,-p.y,Math.sqrt(1-d*d));
}
/** Incremental virtual trackball: horizontal/vertical drags tilt; curved drags roll. */
export function rotateTrackball(q:Quaternion,from:XY,to:XY,roll=false):Quaternion {
  if(roll){
    const a=(to.x-from.x)*Math.PI;
    return multiplyQ([view[0]*Math.sin(a/2),view[1]*Math.sin(a/2),view[2]*Math.sin(a/2),Math.cos(a/2)],q);
  }
  const a=ball(from),b=ball(to),c=cross(a,b),w=1+Math.max(-1,Math.min(1,dot(a,b)));
  if(w<1e-8){const axis=unit(cross(a,Math.abs(a[0])<.9?[1,0,0]:[0,1,0]));return multiplyQ([...axis,0],q);}
  return multiplyQ(normalizeQ([c[0],c[1],c[2],w]),q);
}
function modelCenter(tool:ShapeTool):V {
  if(tool==="pyramid")return [0,-.3,0];
  if(tool==="cone")return [0,-.375,0];
  return [0,0,0];
}
export function rotatedSolidEdges(tool:ShapeTool,q:Quaternion):Edge[] {
  const inverse:Quaternion=[-q[0],-q[1],-q[2],q[3]];
  return solidEdges(solidVertices(tool),rotateV(view,inverse));
}
/** Orthographic projection of a rigid solid: fixed geometric center and scale. */
export function solidPath(tool:ShapeTool,center:XY,size:number,rotation:Quaternion=IDENTITY_ROTATION):string|null {
  if(!isSolidTool(tool)||![center.x,center.y,size,...rotation].every(Number.isFinite)||size<3||size>32768)return null;
  const q=normalizeQ(rotation),inverse:Quaternion=[-q[0],-q[1],-q[2],q[3]];
  const camera=rotateV(view,inverse),origin=modelCenter(tool);
  const vertices=solidVertices(tool);
  const dash=Math.min(5,size/16),gap=Math.min(4,size/20);
  if(vertices.length){
    const initial=vertices.map(p=>({x:dot(p,right),y:-dot(p,up)}));
    const scale=size/Math.max(Math.max(...initial.map(p=>p.x))-Math.min(...initial.map(p=>p.x)),Math.max(...initial.map(p=>p.y))-Math.min(...initial.map(p=>p.y)));
    const pts=vertices.map(p=>{const v=rotateV(sub(p,origin),q);return{x:center.x+scale*dot(v,right),y:center.y-scale*dot(v,up)};});
    return solidEdges(vertices,camera).sort((u,v)=>Number(v.hidden)-Number(u.hidden)).map(e=>e.hidden?dashedPath([pts[e.a],pts[e.b]],dash,gap):pointsPath([pts[e.a],pts[e.b]])).filter(Boolean).join(" ");
  }
  const r=size/2;
  const project=(p:V):XY=>{const v=rotateV(sub(p,origin),q);return{x:center.x+r*dot(v,right),y:center.y-r*dot(v,up)};};
  const circle=(cx:number,cy:number,rx:number,ry:number)=>`M ${cx-rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx+rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx-rx} ${cy}`;
  function splitCurve(fn:(t:number)=>V,visibility:(p:V)=>number):string {
    const result:string[]=[];const first=fn(0);let state=visibility(first)>=0,run=[project(first)];
    for(let i=1;i<=128;i++){
      const t=i*2*Math.PI/128,p=fn(t),next=visibility(p)>=0;
      if(next!==state){
        let lo=(i-1)*2*Math.PI/128,hi=t;
        for(let j=0;j<20;j++){const m=(lo+hi)/2;if((visibility(fn(m))>=0)===state)lo=m;else hi=m;}
        const at=project(fn((lo+hi)/2));run.push(at);result.push(state?pointsPath(run):dashedPath(run,dash,gap));run=[at];state=next;
      }
      run.push(project(p));
    }
    result.push(state?pointsPath(run):dashedPath(run,dash,gap));return result.filter(Boolean).join(" ");
  }
  if(tool==="sphere")return [circle(center.x,center.y,r,r),splitCurve(t=>[Math.cos(t),0,Math.sin(t)],p=>dot(p,camera)),splitCurve(t=>[0,Math.cos(t),Math.sin(t)],p=>dot(p,camera))].join(" ");
  if(tool==="cylinder"||tool==="cone"){
    const rr=.65,h=.75,radial=(p:V)=>p[0]*camera[0]+p[2]*camera[2],rho=Math.hypot(camera[0],camera[2]);
    const base=(t:number):V=>[rr*Math.cos(t),-h,rr*Math.sin(t)];
    const top=(t:number):V=>[rr*Math.cos(t),h,rr*Math.sin(t)];
    const side=(p:V)=>radial(p)+(tool==="cone"?rr*rr*camera[1]/(2*h):0);
    const lower=splitCurve(base,p=>Math.max(-camera[1],side(p)));
    const upper=tool==="cylinder"?splitCurve(top,p=>Math.max(camera[1],radial(p))):"";
    const edges:string[]=[];
    const threshold=tool==="cone"?-rr*camera[1]/(2*h):0;
    if(rho>1e-8&&Math.abs(threshold)<rho){
      const a=Math.atan2(camera[2],camera[0]),theta=Math.acos(threshold/rho);
      for(const t of [a+theta,a-theta])edges.push(pointsPath([project(base(t)),project(tool==="cone"?[0,h,0]:top(t))]));
    }
    return [lower,upper,...edges].filter(Boolean).join(" ");
  }
  return null;
}
function projectedSolid(tool:ShapeTool,a:XY,b:XY):string|null {
  return solidPath(tool,{x:(a.x+b.x)/2,y:(a.y+b.y)/2},Math.hypot(b.x-a.x,b.y-a.y));
}
export function shapePath(tool: ShapeTool,a:XY,b:XY):string|null{
  if(![a.x,a.y,b.x,b.y].every(Number.isFinite)||!isShapeTool(tool))return null;
  const dx=b.x-a.x,dy=b.y-a.y,distance=Math.hypot(dx,dy);
  if(distance<3)return null;
  const line=pointsPath([a,b]);
  if(tool==="line")return line;
  if(tool==="dashed")return dashedPath([a,b]);
  if(tool==="rectangle")return pointsPath([a,{x:b.x,y:a.y},b,{x:a.x,y:b.y}],true);
  if(tool==="circle"||tool==="oval"){
    const x=(a.x+b.x)/2,y=(a.y+b.y)/2;
    const rx=tool==="circle"?distance/2:Math.max(1,Math.abs(dx)/2),ry=tool==="circle"?distance/2:Math.max(1,Math.abs(dy)/2);
    return `M ${x-rx} ${y} A ${rx} ${ry} 0 1 0 ${x+rx} ${y} A ${rx} ${ry} 0 1 0 ${x-rx} ${y} Z`;
  }
  if(tool==="triangle"||tool.startsWith("polygon:")){
    const n=tool==="triangle"?3:Number(tool.split(":")[1]),r=distance/2,x=(a.x+b.x)/2,y=(a.y+b.y)/2;
    return pointsPath(Array.from({length:n},(_,i)=>({x:x+r*Math.sin(i*2*Math.PI/n),y:y-r*Math.cos(i*2*Math.PI/n)})),true);
  }
  if(tool==="curve")return `M ${a.x} ${a.y} Q ${(a.x+b.x)/2-dy*.4} ${(a.y+b.y)/2+dx*.4} ${b.x} ${b.y}`;
  if(tool==="wave")return pointsPath(Array.from({length:65},(_,i)=>{const t=i/64,w=Math.sin(t*6*Math.PI)*.09;return{x:a.x+dx*t-dy*w,y:a.y+dy*t+dx*w};}));
  if(tool==="arrow"){
    const head=Math.min(18,distance/3),theta=Math.atan2(dy,dx);
    const p=(angle:number):XY=>({x:b.x-head*Math.cos(theta+angle),y:b.y-head*Math.sin(theta+angle)});
    return line+" "+pointsPath([p(Math.PI/6),b,p(-Math.PI/6)]);
  }
  return projectedSolid(tool,a,b);
}
