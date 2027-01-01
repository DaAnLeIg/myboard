"use client";
import {useEffect,useRef,useState} from "react";
import {Download,Cloud,Share2,X,Loader2} from "lucide-react";
import {useLocale} from "../contexts/LocaleContext";
import {cn} from "../utils/cn";

export type DocumentFileFormat="png"|"jpeg"|"pdf"|"myboard";
export const DOCUMENT_FILE_FORMATS:DocumentFileFormat[]=["png","jpeg","pdf","myboard"];
export const FORMAT_LABEL:Record<DocumentFileFormat,string>={png:"PNG",jpeg:"JPG",pdf:"PDF",myboard:".myboard"};
const CLOUDS=[{name:"Google Drive",url:"https://drive.google.com/"},{name:"OneDrive",url:"https://onedrive.live.com/"},{name:"Dropbox",url:"https://www.dropbox.com/"}] as const;

export function FileActionDialog({file,format,mode,busy,error,onClose,dark,ivory,onAuthorize}:{file:File|null;format:DocumentFileFormat;mode:"download"|"share";busy:boolean;error:boolean;onClose:()=>void;dark:boolean;ivory:boolean;onAuthorize?:()=>Promise<void>}){
  const {t}=useLocale();
  const [provider,setProvider]=useState<string>(CLOUDS[0].name);
  const [notice,setNotice]=useState("");
  const [sending,setSending]=useState(false);
  const closeRef=useRef(onClose);closeRef.current=onClose;
  useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==="Escape")closeRef.current();};window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);},[]);
  const download=async()=>{
    if(!file)return;
    try{
      if(onAuthorize)await onAuthorize();
      const url=URL.createObjectURL(file),a=document.createElement("a");
      a.href=url;a.download=file.name;document.body.appendChild(a);a.click();a.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),30000);
      setNotice(t("file.downloadStarted"));
    }catch{setNotice(t("file.failed"));}
  };
  const systemShare=async()=>{
    if(!file||sending)return;
    setNotice("");
    try{
      if(!navigator.share||!navigator.canShare?.({files:[file]})){setNotice(t("file.shareUnavailable"));return;}
      setSending(true);
      if(onAuthorize)await onAuthorize();
      // The file was generated before this click; retain transient user activation.
      await navigator.share({files:[file],title:file.name});
      setNotice(t("file.shareHandedOff"));
    }catch(e){if((e as Error)?.name!=="AbortError")setNotice(t("file.shareUnavailable"));}
    finally{setSending(false);}
  };
  const selected=CLOUDS.find(c=>c.name===provider)??CLOUDS[0];
  const button="flex w-full items-center justify-center gap-2 rounded-lg border border-current/20 px-3 py-2.5 text-sm font-medium disabled:opacity-40";
  return <div className="fixed inset-0 z-[210] flex items-center justify-center p-4">
    <button className="absolute inset-0 bg-black/45" aria-label={t("dialog.closeBg")} onClick={onClose}/>
    <section role="dialog" aria-modal="true" aria-label={t(mode==="share"?"file.shareFormat":"file.destination")} className={cn("relative w-full max-w-sm max-h-[85dvh] overflow-auto rounded-2xl border p-4 shadow-xl",dark?"bg-zinc-900 border-zinc-600 text-zinc-100":ivory?"bg-[#f5f1e6] border-stone-300 text-stone-900":"bg-white border-zinc-200 text-zinc-900")}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{t(mode==="share"?"file.shareFormat":"file.destination")} — {FORMAT_LABEL[format]}</h2>
        <button aria-label={t("dialog.close")} onClick={onClose} className="rounded p-1"><X className="h-4 w-4"/></button>
      </div>
      {busy?<p role="status" className="my-4 flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin"/>{t("file.preparing")}</p>:error?<p role="alert" className="my-4 text-sm">{t("file.failed")}</p>:file&&<div className="mt-4 space-y-3">
        <p className="break-all text-xs opacity-70">{file.name} · {Math.max(1,Math.round(file.size/1024))} KB</p>
        {mode==="share"&&<button className={button} disabled={sending} onClick={()=>void systemShare()}><Share2 className="h-4 w-4"/>{t("file.send")}</button>}
        <button className={button} onClick={()=>void download()}><Download className="h-4 w-4"/>{t("file.device")}</button>
        {mode==="download"&&<fieldset className="space-y-2 rounded-lg border border-current/15 p-3">
          <legend className="flex items-center gap-1 px-1 text-sm font-medium"><Cloud className="h-4 w-4"/>{t("file.cloud")}</legend>
          <select aria-label={t("file.cloud")} value={provider} onChange={e=>setProvider(e.target.value)} className="w-full rounded border border-current/20 bg-transparent p-2 text-sm">{CLOUDS.map(c=><option className="text-black" key={c.name}>{c.name}</option>)}</select>
          <p className="text-xs opacity-75">{t("file.cloudHint",{provider})}</p>
          <button className={button} disabled={sending} onClick={()=>void systemShare()}>{t("file.systemChooser")}</button>
          <a href={selected.url} target="_blank" rel="noopener noreferrer" className="block text-center text-xs underline">{t("file.openCloud",{provider})}</a>
        </fieldset>}
        {notice&&<p role="status" className="text-xs">{notice}</p>}
      </div>}
    </section>
  </div>;
}
