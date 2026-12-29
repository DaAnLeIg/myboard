export const SHAPES_2D = ["line", "arrow", "circle", "oval", "rectangle", "triangle", "polygon:5", "curve", "wave", "dashed"] as const;
export const SHAPES_3D = ["sphere", "cube", "cuboid", "cone", "cylinder", "prism:3", "pyramid", "tetrahedron", "octahedron", "decahedron", "dodecahedron", "icosahedron"] as const;
export type ShapeTool = (typeof SHAPES_2D)[number] | (typeof SHAPES_3D)[number] | `polygon:${number}` | `prism:${number}`;
export function isShapeTool(tool: string): tool is ShapeTool {
  return (SHAPES_2D as readonly string[]).includes(tool) || (SHAPES_3D as readonly string[]).includes(tool) || /^(polygon|prism):([3-9]|1[0-2])$/.test(tool);
}
type XY = { x: number; y: number };
type V = [number, number, number];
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
export function solidEdges(vertices: V[]): Edge[] {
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
  return Array.from(pairs.values()).filter(p=>p.normals.length>=2).map(p=>({a:p.a,b:p.b,hidden:p.normals.every(n=>dot(n,view)<-eps)}));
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
function projectedSolid(tool:ShapeTool,a:XY,b:XY):string|null{
  const size=Math.hypot(b.x-a.x,b.y-a.y);
  const center={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
  const vertices=solidVertices(tool);
  if(vertices.length){
    const projected=vertices.map(p=>({x:dot(p,right),y:-dot(p,up)}));
    const minX=Math.min(...projected.map(p=>p.x)),maxX=Math.max(...projected.map(p=>p.x)),minY=Math.min(...projected.map(p=>p.y)),maxY=Math.max(...projected.map(p=>p.y));
    const scale=size/Math.max(maxX-minX,maxY-minY);
    const pts=projected.map(p=>({x:center.x+(p.x-(minX+maxX)/2)*scale,y:center.y+(p.y-(minY+maxY)/2)*scale}));
    return solidEdges(vertices).sort((u,v)=>Number(v.hidden)-Number(u.hidden)).map(e=>e.hidden?dashedPath([pts[e.a],pts[e.b]],Math.min(5,size/16),Math.min(4,size/20)):pointsPath([pts[e.a],pts[e.b]])).filter(Boolean).join(" ");
  }
  const r=size/2;
  const project=(p:V):XY=>({x:center.x+r*dot(p,right),y:center.y-r*dot(p,up)});
  const circle=(cx:number,cy:number,rx:number,ry:number)=>`M ${cx-rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx+rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx-rx} ${cy}`;
  // Split sampled curves at exact front/back crossings by interpolating the zero.
  function splitCurve(fn:(t:number)=>V,visibility:(p:V)=>number):string{
    const result:string[]=[]; const first=fn(0); let state=visibility(first)>=0,run=[project(first)];
    for(let i=1;i<=128;i++){
      const t=i*2*Math.PI/128,p=fn(t),next=visibility(p)>=0;
      if(next!==state){
        let lo=(i-1)*2*Math.PI/128,hi=t;
        for(let j=0;j<24;j++){const m=(lo+hi)/2;if((visibility(fn(m))>=0)===state)lo=m;else hi=m;}
        const at=project(fn((lo+hi)/2));run.push(at);
        result.push(state?pointsPath(run):dashedPath(run,Math.min(5,size/16),Math.min(4,size/20)));run=[at];state=next;
      }
      run.push(project(p));
    }
    result.push(state?pointsPath(run):dashedPath(run));return result.filter(Boolean).join(" ");
  }
  if(tool==="sphere"){
    return [circle(center.x,center.y,r,r),splitCurve(t=>[Math.cos(t),0,Math.sin(t)],p=>dot(p,view)),splitCurve(t=>[0,Math.cos(t),Math.sin(t)],p=>dot(p,view))].join(" ");
  }
  if(tool==="cylinder"||tool==="cone"){
    // Use an elevated orthographic view; top rim faces viewer, bottom rear rim is hidden.
    const rr=0.65,h=0.75;
    const base=(t:number):V=>[rr*Math.cos(t),-h,rr*Math.sin(t)];
    const radial=(p:V)=>p[0]*view[0]+p[2]*view[2];
    const angle=Math.atan2(view[2],view[0]);
    const tangent=tool==="cone"?Math.acos(Math.max(-1,-rr*view[1]/(2*h*Math.hypot(view[0],view[2])))):Math.PI/2;
    const edges=[angle+tangent,angle-tangent].map(t=>pointsPath([project(base(t)),project(tool==="cone"?[0,h,0]:[rr*Math.cos(t),h,rr*Math.sin(t)])]));
    const lower=splitCurve(base,p=>tool==="cone"?radial(p)+rr*rr*view[1]/(2*h):radial(p));
    const upper=tool==="cylinder"?pointsPath(Array.from({length:129},(_,i)=>project([rr*Math.cos(i*2*Math.PI/128),h,rr*Math.sin(i*2*Math.PI/128)]))):"";
    return [lower,upper,...edges].filter(Boolean).join(" ");
  }
  return null;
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
