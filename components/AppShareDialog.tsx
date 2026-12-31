"use client";
import {useEffect,useId,useRef,useState} from "react";
import {MessageCircle,Camera,Users,Mail,Send,Copy,Share2,X} from "lucide-react";
import {useLocale} from "../contexts/LocaleContext";
import {cn} from "../utils/cn";

// Stable address of the current test branch; switch to the production address only after release.
// Do not include the current room, document id, invite token or access role.
const TEST_APP_URL="https://myboard-git-myboard-invitations-daanleigs-projects.vercel.app/";
const PRODUCTION_APP_URL="https://myboard-fawn.vercel.app/";
export function getAppShareUrl(origin?:string){
  return origin===new URL(PRODUCTION_APP_URL).origin?PRODUCTION_APP_URL:TEST_APP_URL;
}
export function AppShareDialog({dark,ivory,onClose}:{dark:boolean;ivory:boolean;onClose:()=>void}){
  const {t}=useLocale();
  const [appUrl,setAppUrl]=useState(TEST_APP_URL);
  useEffect(()=>setAppUrl(getAppShareUrl(window.location.origin)),[]);
  const titleId=useId(),closeRef=useRef(onClose);closeRef.current=onClose;
  const [notice,setNotice]=useState(""),[qr,setQr]=useState("");
  const message=t("appShare.message");
  useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==="Escape")closeRef.current();};document.addEventListener("keydown",key);return()=>document.removeEventListener("keydown",key);},[]);
  const copy=async()=>{
    try{await navigator.clipboard.writeText(appUrl);setNotice(t("appShare.copied"));}
    catch{setNotice(t("appShare.manual"));}
  };
  const native=async()=>{
    if(navigator.share){
      try{await navigator.share({title:"MyBoard",text:message,url:appUrl});return;}
      catch(e){if((e as Error)?.name==="AbortError")return;}
    }
    await copy();
  };
  const open=(url:string)=>window.open(url,"_blank","noopener,noreferrer");
  const links=[
    {label:"WhatsApp",Icon:MessageCircle,action:()=>open("https://wa.me/?text="+encodeURIComponent(message+" "+appUrl))},
    {label:"Telegram",Icon:Send,action:()=>open("https://t.me/share/url?url="+encodeURIComponent(appUrl)+"&text="+encodeURIComponent(message))},
    {label:"Facebook",Icon:Users,action:()=>open("https://www.facebook.com/sharer/sharer.php?u="+encodeURIComponent(appUrl))},
    {label:"Instagram",Icon:Camera,action:()=>{void native();}},
    {label:t("invite.email"),Icon:Mail,action:()=>{window.location.href="mailto:?subject="+encodeURIComponent("MyBoard")+"&body="+encodeURIComponent(message+"\n"+appUrl);}},
  ];
  const button="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-start text-sm font-medium hover:bg-black/5 dark:hover:bg-white/10";
  return <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
    <button type="button" className="absolute inset-0 cursor-default bg-black/50 backdrop-blur-[2px]" aria-label={t("dialog.closeBg")} onClick={onClose}/>
    <section role="dialog" aria-modal="true" aria-labelledby={titleId} className={cn("relative w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-2xl border p-4 shadow-2xl",dark?"border-zinc-600 bg-zinc-800 text-zinc-100":ivory?"border-stone-300 bg-[#f4efe4] text-stone-900":"border-zinc-200 bg-white text-zinc-900")}>
      <div className="flex items-center justify-between gap-3">
        <h2 id={titleId} className="text-lg font-semibold">{t("appShare.title")}</h2>
        <button type="button" className="rounded-full p-2" aria-label={t("dialog.close")} onClick={onClose}><X className="h-4 w-4"/></button>
      </div>
      <p className="mt-1 text-sm opacity-75">{t("appShare.body")}</p>
      <p className="mt-3 text-sm">{message}</p>
      <input readOnly value={appUrl} onFocus={e=>e.target.select()} aria-label={t("appShare.link")} className="mt-1 w-full rounded-lg border border-current/20 bg-transparent px-2 py-2 text-xs"/>
      <div className="mt-2">
        {links.map(({label,Icon,action})=><button key={label} type="button" className={button} onClick={action}><Icon className="h-4 w-4 shrink-0"/>{label}</button>)}
        <button type="button" className={button} onClick={()=>void native()}><Share2 className="h-4 w-4"/>{t("appShare.other")}</button>
        <button type="button" className={button} onClick={()=>void copy()}><Copy className="h-4 w-4"/>{t("share.copyLink")}</button>
        <button type="button" className={button} onClick={async()=>{try{const {toDataURL}=await import("qrcode");setQr(await toDataURL(appUrl,{width:220,margin:4,errorCorrectionLevel:"M"}));}catch{setNotice(t("appShare.manual"));}}}>{t("appShare.qr")}</button>
      </div>
      {qr&&<img src={qr} alt={t("appShare.qr")} width={220} height={220} className="mx-auto mt-2 max-w-full rounded bg-white"/>}
      {notice&&<p role="status" className="mt-2 text-xs">{notice}</p>}
      <p className="mt-2 text-xs opacity-70">{t("appShare.instagramHint")}</p>
    </section>
  </div>;
}
