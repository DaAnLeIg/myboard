"use client";
import {Suspense,useEffect,useState,type ReactNode} from "react";
import {usePathname} from "next/navigation";
import {ShieldCheck,ChevronLeft,ChevronRight,Plus,LockKeyhole} from "lucide-react";
import {useLocale} from "../contexts/LocaleContext";
import {LanguagePicker} from "./LanguagePicker";
import {allowOnline,supabase} from "../utils/supabaseClient";
import Canvas from "./Canvas";
import LibraryModal from "./LibraryModal";
import {familyText} from "../lib/familyText";

const pill="inline-flex min-h-10 min-w-10 items-center justify-center rounded-full border border-stone-300 bg-[#faf8f1] px-2 text-stone-900 shadow-sm disabled:opacity-40";
const primary="w-full rounded-xl bg-teal-800 p-3 font-semibold text-white";
const blockedKey=(room:string)=>"mb.family.block:"+room;
function notebook(){
 try{
  const [p,n]=JSON.parse(localStorage.getItem("mb.family.pages")||"[1,1]");
  if(Number.isSafeInteger(p)&&Number.isSafeInteger(n)&&p>0&&p<=n)return [p,n];
 }catch{}
 return [1,1];
}
export function adultDate(value:string,now=new Date()){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const [y,m,d]=value.split("-").map(Number);
 const birth=new Date(y,m-1,d);
 if(y<now.getFullYear()-120||birth.getFullYear()!==y||birth.getMonth()!==m-1||birth.getDate()!==d)return false;
 return new Date(y+18,m-1,d)<=now;
}
function RoomSafety({close}:{close:()=>void}){
 const {locale}=useLocale(), s=familyText[locale];
 const [status,setStatus]=useState("");
 const room=new URLSearchParams(location.search).get("room");
 const leave=()=>location.replace("/");
 const report=async(kind:string)=>{
  if(!room||status==="…")return;
  setStatus("…");
  try{
   const {error}=await supabase.rpc("mb_safety_report",{p_room:room,p_reason:kind});
   if(error)throw error;
   setStatus(s[12]);
  }catch{setStatus("yourandreyday@gmail.com");}
 };
 return <div className="fixed inset-0 z-[400] grid overflow-auto bg-black/40 p-4" role="dialog" aria-modal="true">
  <section className="m-auto grid w-full max-w-md gap-3 rounded-2xl bg-white p-5 text-stone-900">
   <h2 className="font-bold">{s[1]}</h2><p>{s[3]}</p>
   <button className={primary} onClick={leave}>{s[7]}</button>
   {room&&<>
    <button className={pill} onClick={()=>{try{localStorage.setItem(blockedKey(room),"1");leave()}catch{setStatus(s[13])}}}>{s[8]}</button>
    <button className={pill} onClick={()=>void report("content")}>{s[9]}</button>
    <button className={pill} onClick={()=>void report("conduct")}>{s[10]}</button>
    <p className="text-xs">{s[11]}</p><output>{status}</output>
   </>}
   <a href="/privacy" className="underline">{s[6]}</a>
   <button className={pill} onClick={close}>{s[5]}</button>
  </section>
 </div>;
}
function BoardBoundary({children}:{children:ReactNode}){
 const {locale,t}=useLocale(),s=familyText[locale];
 const [[page,count],setPages]=useState(notebook);
 const [online,setOnline]=useState(false),[gate,setGate]=useState(()=>location.pathname==="/library"||new URLSearchParams(location.search).has("room")||!!location.hash);
 const [notice,setNotice]=useState(false),[locked,setLocked]=useState(()=>{try{return Number(sessionStorage.getItem("mb.family.retry"))>Date.now()}catch{return true}}),[panel,setPanel]=useState(false);
 const [storageError,setStorageError]=useState(false);
 useEffect(()=>{
  if(!online)return;
  let hidden=0;
  const check=()=>{if(document.hidden)hidden=Date.now();else if(hidden&&Date.now()-hidden>120000)location.reload()};
  const back=(event:PageTransitionEvent)=>{if(event.persisted)location.reload()};
  document.addEventListener("visibilitychange",check);window.addEventListener("pageshow",back);
  return()=>{document.removeEventListener("visibilitychange",check);window.removeEventListener("pageshow",back)};
 },[online]);
 const move=(p:number)=>{
  if(p<1||p>count+1)return;
  window.dispatchEvent(new Event("myboard-family-flush"));
  const next=[p,Math.max(p,count)];
  try{localStorage.setItem("mb.family.pages",JSON.stringify(next));setPages(next)}catch{setStorageError(true)}
 };
 const picker=<LanguagePicker className={pill} labelAria={t("locale.title")} labelTitle={t("locale.title")} dark={false} ivory/>;
 if(online)return <>{children}<LibraryModal/>
  <button aria-label={s[1]} title={s[1]} className={pill+" fixed bottom-2 end-2 z-[175]"} onClick={()=>setPanel(true)}><ShieldCheck size={19}/></button>
  {panel&&<RoomSafety close={()=>setPanel(false)}/>}</>;
 const local=()=>{if(location.search||location.hash||location.pathname!=="/"){location.replace("/");return}setGate(false);setNotice(false)};
 if(gate)return <main className="fixed inset-0 z-[100] grid overflow-auto bg-[#eae5d6] p-4 text-stone-900">
  <section className="m-auto grid w-full max-w-md gap-4 rounded-3xl bg-[#faf8f3] p-6 shadow-lg">
   <header className="flex items-center justify-between"><strong>MyBoard</strong>{picker}</header>
   <h1 className="text-xl font-semibold">{s[1]}</h1>
   {locked?<p role="alert">{s[13]}</p>:!notice?
    <form autoComplete="off" className="grid gap-4" onSubmit={e=>{
     e.preventDefault();const input=e.currentTarget.querySelector("input")!;
     const ok=adultDate(input.value);input.value="";
     if(!ok){setLocked(true);try{sessionStorage.setItem("mb.family.retry",String(Date.now()+300000))}catch{}return}
     try{const room=new URLSearchParams(location.search).get("room");if(room&&localStorage.getItem(blockedKey(room))){setLocked(true);return}}catch{setLocked(true);return}
     setNotice(true);
    }}>
     <label>{s[2]}<input className="mt-2 block w-full rounded-lg border border-stone-300 bg-white p-3" autoComplete="off" type="date" required/></label>
     <button className={primary}>{s[14]}</button>
    </form>:
    <div className="grid gap-4">
     <p>{s[3]}</p><p className="text-sm">{s[15]}</p>
     <button className={primary} onClick={()=>{allowOnline();setOnline(true)}}>{s[4]}</button>
    </div>}
   <button onClick={local} className={pill}>{s[0]}</button>
   <a className="text-center text-sm underline" href="/privacy">{s[6]}</a>
  </section>
 </main>;
 return <>
  <Canvas key={page} localPage={page} roomRole="owner"/>
  <header className="fixed inset-x-0 top-2 z-[75] flex items-center justify-center gap-1 text-sm text-stone-900" dir="ltr">
   <span className={pill+" font-semibold"} title={s[0]}><LockKeyhole size={14}/>MyBoard</span>
   {picker}
   <button className={pill} aria-label={String(page-1)} disabled={page===1} onClick={()=>move(page-1)}><ChevronLeft size={16}/></button>
   <span className="rounded bg-[#faf8f3] px-1">{page}/{count}</span>
   <button className={pill} aria-label={String(page+1)} onClick={()=>move(page+1)}>{page===count?<Plus size={16}/>:<ChevronRight size={16}/>}</button>
   <button className={pill} aria-label={s[1]} title={s[1]} onClick={()=>{window.dispatchEvent(new Event("myboard-family-flush"));setGate(true)}}><ShieldCheck size={19}/></button>
  </header>
  <div className="fixed bottom-0 start-1 z-[71] bg-[#faf8f3] px-1 text-xs text-stone-700">{storageError?s[13]:s[0]} · <a href="/privacy" className="underline">{s[6]}</a></div>
 </>;
}
export function FamilyBoundary({children}:{children:ReactNode}){
 const path=usePathname();
 const [mounted,setMounted]=useState(false);
 useEffect(()=>setMounted(true),[]);
 if(path==="/privacy"||path?.startsWith("/room/"))return <>{children}</>;
 return <Suspense fallback={null}>{mounted&&<BoardBoundary>{children}</BoardBoundary>}</Suspense>;
}
