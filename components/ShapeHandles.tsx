"use client";
import {useEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from "react";
import {Move,Rotate3D} from "lucide-react";
import {Path, type Canvas} from "fabric";
import {parseShapeModel,shapeModelIsSolid,SHAPE_MODEL_KEY,type ShapeModel} from "../utils/shapeModel";
import {solidPath,rotateTrackball} from "../utils/shapePath";

type Handle={id:string;left:number;top:number;rotate:boolean;object:Path};
type Drag={pointer:number;object:Path;mode:"move"|"rotate";original:ShapeModel;current:ShapeModel;x:number;y:number;last:{x:number;y:number};left:number;top:number;path:Path["path"];pathOffset:Path["pathOffset"];width:number;height:number;changed:boolean};
const read=(o:Path)=>parseShapeModel((o as unknown as Record<string,unknown>)[SHAPE_MODEL_KEY]);
const setModel=(o:Path,m:ShapeModel)=>o.set({[SHAPE_MODEL_KEY]:JSON.stringify(m)} as object);
function restore(d:Drag){
  if(!read(d.object))return;
  d.object.set({path:d.path,pathOffset:d.pathOffset,width:d.width,height:d.height,left:d.left,top:d.top});
  setModel(d.object,d.original);d.object.setCoords();
}
function updateRotation(object:Path,m:ShapeModel){
  const path=solidPath(m.tool,{x:m.x,y:m.y},m.size,m.q);
  if(!path)return false;
  const replacement=new Path(path,{stroke:object.stroke,strokeWidth:object.strokeWidth,fill:"transparent",originX:object.originX,originY:object.originY});
  object.set({path:replacement.path,pathOffset:replacement.pathOffset,width:replacement.width,height:replacement.height,left:replacement.left,top:replacement.top});
  object.setCoords();return true;
}
export function ShapeHandles({canvas,enabled,moveLabel,rotateLabel}:{canvas:Canvas|null;enabled:boolean;moveLabel:string;rotateLabel:string}){
  const [handles,setHandles]=useState<Handle[]>([]);
  const drag=useRef<Drag|null>(null);
  useEffect(()=>{
    if(!canvas)return;
    const refresh=()=>{
      const sx=canvas.getWidth(),sy=canvas.getHeight();
      if(!sx||!sy)return;
      const next:Handle[]=canvas.getObjects().flatMap((o)=>{
        if(!(o instanceof Path)||!o.visible)return [];
        const model=read(o),id=(o as unknown as Record<string,unknown>).mbCollabId;
        if(!model||typeof id!=="string")return [];
        const r=o.getBoundingRect();return [{id,left:100*r.left/sx,top:100*r.top/sy,rotate:shapeModelIsSolid(model),object:o}];
      });
      setHandles(prev=>prev.length===next.length&&prev.every((p,i)=>p.id===next[i].id&&p.object===next[i].object&&p.left===next[i].left&&p.top===next[i].top&&p.rotate===next[i].rotate)?prev:next);
    };
    const stop=()=>{const d=drag.current;if(d){restore(d);drag.current=null;canvas.requestRenderAll();}};
    const cancelRemoved=(e:{target?:unknown})=>{if(drag.current?.object===e.target)drag.current=null;refresh();};
    refresh();canvas.on("after:render",refresh);canvas.on("object:removed",cancelRemoved);window.addEventListener("blur",stop);
    return ()=>{canvas.off("after:render",refresh);canvas.off("object:removed",cancelRemoved);window.removeEventListener("blur",stop);stop();};
  },[canvas]);
  useEffect(()=>{
    if(enabled||!drag.current||!canvas)return;
    restore(drag.current);drag.current=null;canvas.requestRenderAll();
  },[enabled,canvas]);
  const begin=(e:ReactPointerEvent<HTMLButtonElement>,h:Handle,mode:Drag["mode"])=>{
    if(!canvas||!enabled||!e.isPrimary||e.button!==0||drag.current)return;
    const m=read(h.object);if(!m||(mode==="rotate"&&!shapeModelIsSolid(m)))return;
    e.preventDefault();e.stopPropagation();
    const o=h.object;
    drag.current={pointer:e.pointerId,object:o,mode,original:m,current:m,x:e.clientX,y:e.clientY,last:{x:0,y:0},left:o.left,top:o.top,path:o.path,pathOffset:o.pathOffset,width:o.width,height:o.height,changed:false};
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move=(e:ReactPointerEvent<HTMLButtonElement>)=>{
    const d=drag.current;if(!d||d.pointer!==e.pointerId||!canvas)return;
    if(!read(d.object)){drag.current=null;return;}
    e.preventDefault();e.stopPropagation();
    const r=canvas.upperCanvasEl.getBoundingClientRect();if(!r.width||!r.height)return;
    if(d.mode==="move"){
      const dx=(e.clientX-d.x)*canvas.getWidth()/r.width,dy=(e.clientY-d.y)*canvas.getHeight()/r.height;
      const left=Math.max(0,d.left+dx),top=Math.max(0,d.top+dy);
      // Clamp using the actual bounding rectangle, not Fabric's center origin.
      const bounds=d.object.getBoundingRect();
      const nextX=Math.max(-bounds.left,Math.min(canvas.getWidth()-bounds.left-bounds.width,left-d.object.left));
      const nextY=Math.max(-bounds.top,top-d.object.top);
      d.object.set({left:d.object.left+nextX,top:d.object.top+nextY});d.object.setCoords();
      d.current={...d.original,x:d.original.x+d.object.left-d.left,y:d.original.y+d.object.top-d.top};
    }else{
      const p={x:(e.clientX-d.x)/90,y:(e.clientY-d.y)/90};
      const next={...d.current,q:rotateTrackball(d.current.q,d.last,p,e.shiftKey)};
      if(updateRotation(d.object,next)){d.current=next;d.last=p;}
    }
    d.changed=true;setModel(d.object,d.current);canvas.requestRenderAll();
  };
  const end=(e:ReactPointerEvent<HTMLButtonElement>,commit:boolean)=>{
    const d=drag.current;if(!d||d.pointer!==e.pointerId||!canvas)return;
    e.stopPropagation();drag.current=null;
    if(!commit)restore(d);
    else if(d.changed&&read(d.object)){setModel(d.object,d.current);d.object.setCoords();canvas.fire("object:modified",{target:d.object});}
    canvas.requestRenderAll();
  };
  if(!enabled)return null;
  return <div className="pointer-events-none absolute inset-0 z-[27]" data-testid="shape-controls">
    {handles.map(h=><div key={h.id} className="absolute flex gap-1" style={{left:`${Math.max(0,h.left)}%`,top:`${Math.max(0,h.top)}%`,transform:h.top>5?"translateY(calc(-100% - 5px))":"translateY(0)"}}>
      {(["move",...(h.rotate?["rotate"]:[])] as const).map(mode=>{
        const rotating=mode==="rotate",label=rotating?rotateLabel:moveLabel,Icon=rotating?Rotate3D:Move;
        return <button key={mode} type="button" aria-label={label} title={label} data-shape-id={h.id} data-shape-action={mode}
          className="pointer-events-auto flex h-7 w-7 touch-none select-none items-center justify-center rounded-full border border-zinc-500/30 bg-white/80 text-zinc-800 opacity-50 shadow-sm hover:opacity-100 focus-visible:opacity-100 active:opacity-100"
          onPointerDown={e=>begin(e,h,rotating?"rotate":"move")} onPointerMove={move}
          onPointerUp={e=>end(e,true)} onPointerCancel={e=>end(e,false)} onLostPointerCapture={e=>end(e,false)}
          onContextMenu={e=>e.preventDefault()}><Icon className="h-4 w-4" strokeWidth={1.5} aria-hidden/></button>;
      })}
    </div>)}
  </div>;
}
