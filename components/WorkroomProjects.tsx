"use client";
import {useEffect,useRef,useState,type ChangeEvent} from "react";
import {X} from "lucide-react";
import * as fabric from "fabric";
import {hydrateCanvasMasks} from "../utils/objectErase";
import {useLocale} from "../contexts/LocaleContext";
import {createSecureRoomApi} from "../utils/secureRoomApi";
import {supabase} from "../utils/supabaseClient";
import {listLocalDrafts,getLocalCanvasSnapshot,type LocalDraftInfo} from "../utils/localCanvasStore";
import {validatePortableBoard,projectObjects} from "../utils/portableBoard";
import {acceptProject,projectForProposal,readProposalFile} from "../utils/workroomProjects";
import type {RoomRole} from "../utils/roomAccess";
import type {CanvasSnapshot} from "../utils/drawingsApi";
const api=createSecureRoomApi(supabase);
type Proposal={id:string;name:string;createdAt:string;mine:boolean};
function Preview({snapshot}:{snapshot:CanvasSnapshot}){
 const ref=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
  if(!ref.current)return;
  const c=new fabric.StaticCanvas(ref.current,{width:snapshot.canvasWidth,height:snapshot.canvasHeight,enableRetinaScaling:false,backgroundColor:"#fff"});
  let active=true;
  void c.loadFromJSON({objects:[...projectObjects(snapshot.imgLayer),...projectObjects(snapshot.textLayer),...projectObjects(snapshot.drawLayer)]}).then(()=>{if(active){hydrateCanvasMasks(c);c.renderAll();}}).catch(()=>{});
  return()=>{active=false;void c.dispose();};
 },[snapshot]);
 return <div className="max-h-[45dvh] overflow-auto bg-white"><canvas ref={ref} style={{maxWidth:"100%",height:"auto"}}/></div>;
}
export function WorkroomProjects({room,role,onClose,offsetY,boardWidth}:{room:string;role:RoomRole;onClose:()=>void;offsetY:()=>number;boardWidth:()=>number}){
 const {t}=useLocale();const [items,setItems]=useState<Proposal[]>([]);
 const [drafts,setDrafts]=useState<LocalDraftInfo[]>([]);const [draft,setDraft]=useState("");
 const [preview,setPreview]=useState<{id:string;raw:unknown;name:string;snapshot:CanvasSnapshot}|null>(null);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const refresh=async()=>{const r=await api.workroom(room,"list");if(Array.isArray(r))setItems(r as Proposal[]);};
 useEffect(()=>{let active=true;const poll=async()=>{try{const r=await api.workroom(room,"list");if(active&&Array.isArray(r))setItems(r as Proposal[]);}catch{if(active)setMessage(t("workroom.failed"));}};
 void poll();void listLocalDrafts().then(r=>{if(active)setDrafts(r.filter(x=>x.id!=="draft:"+room));}).catch(()=>{});
 const timer=setInterval(()=>void poll(),5000);return()=>{active=false;clearInterval(timer);};},[room,t]);
 const run=async(fn:()=>Promise<void>)=>{if(busy)return;setBusy(true);setMessage("");try{await fn();await refresh();}catch{setMessage(t("workroom.failed"));}finally{setBusy(false);}};
 const submit=async(name:string,snapshot:CanvasSnapshot)=>{await api.workroom(room,"submit",{project:projectForProposal(name,snapshot)});setMessage(t("workroom.submitted"));};
 const fileSelected=(e:ChangeEvent<HTMLInputElement>)=>{const file=e.target.files?.[0];e.target.value="";if(file)void run(async()=>{const {name,snapshot}=await readProposalFile(file);await submit(name,snapshot);});};
 const view=(p:Proposal)=>void run(async()=>{const raw=await api.workroom(room,"view",{id:p.id});const checked=validatePortableBoard(raw);setPreview({id:p.id,raw,...checked});});
 const discard=(p:Proposal)=>void run(async()=>{await api.workroom(room,"discard",{id:p.id});if(preview?.id===p.id)setPreview(null);});
 const accept=()=>{if(!preview||role!=="owner"||!window.confirm(t("workroom.confirmMerge")))return;void run(async()=>{await acceptProject(api,room,preview.id,preview.raw,offsetY(),boardWidth());setPreview(null);setMessage(t("workroom.merged"));});};
 const btn="rounded border border-current/25 px-2 py-1.5 text-sm disabled:opacity-50";
 return <div className="fixed inset-0 z-[220] flex items-center justify-center p-3 bg-black/40"><section role="dialog" aria-modal="true" className="w-full max-w-xl max-h-[90dvh] overflow-auto rounded-xl bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100 p-4 shadow-xl">
  <header className="flex items-center justify-between"><h2 className="font-semibold">{t("workroom.title")}</h2><button aria-label={t("dialog.close")} onClick={onClose}><X/></button></header>
  <div className="mt-3 space-y-2"><label className="block text-sm">{t("workroom.submit")} (.myboard, PDF, PNG, JPG, WEBP; 5 MB)<input className="mt-1 block w-full text-xs" type="file" accept=".myboard,.pdf,image/png,image/jpeg,image/webp,image/gif" disabled={busy} onChange={fileSelected}/></label>
  <div className="flex gap-2"><select className="min-w-0 flex-1 rounded border p-1 bg-transparent" value={draft} onChange={e=>setDraft(e.target.value)} aria-label={t("workroom.saved")}><option value="">{t("workroom.saved")}</option>{drafts.map(d=><option key={d.id} value={d.id}>{d.savedName||new Date(d.updatedAt).toLocaleString()}</option>)}</select><button className={btn} disabled={!draft||busy} onClick={()=>void run(async()=>{const d=await getLocalCanvasSnapshot(draft);if(!d)throw Error();await submit(d.savedName||"MyBoard",d.snapshot);})}>{t("workroom.submit")}</button></div></div>
  <ul className="my-3 space-y-2">{items.map(p=><li key={p.id} className="flex items-center gap-2 rounded border p-2"><span className="min-w-0 flex-1 break-words text-sm">{p.name}</span><button className={btn} disabled={busy} onClick={()=>view(p)}>{t("workroom.view")}</button>{(p.mine||role==="owner")&&<button className={btn} disabled={busy} onClick={()=>discard(p)}>{t("workroom.discard")}</button>}</li>)}</ul>
  {preview&&<div className="space-y-2"><h3 className="text-sm font-medium">{preview.name}</h3><Preview snapshot={preview.snapshot}/>{role==="owner"&&<button className={btn} disabled={busy} onClick={accept}>{t("workroom.accept")}</button>}</div>}
  {message&&<p role="status" className="mt-2 text-sm">{message}</p>}
 </section></div>;
}
