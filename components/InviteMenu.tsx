"use client";
import {useEffect,useRef,useState,type ReactElement} from "react";
import {MessageCircle,Camera,Users,Mail,Send,Copy,UserPlus} from "lucide-react";
import {useLocale} from "../contexts/LocaleContext";
import {Popover,PopoverTrigger,PopoverContent} from "./ui/popover";
import {buildInviteUrl,type GuestRole,type RoomRole} from "../utils/roomAccess";
import {readInvitations,writeInvitations,markJoined,connectedInviteIds,invitationStatus,type Invitation,type RoomPresence} from "../utils/invitationPresence";
import {cn} from "../utils/cn";
import {createSecureRoomApi,buildSecureInviteUrl} from "../utils/secureRoomApi";
import {supabase} from "../utils/supabaseClient";
const secureEnabled=process.env.NEXT_PUBLIC_MYBOARD_SECURE_ROOMS==="1";
const secureApi=createSecureRoomApi(supabase);
const CHANNELS=[["whatsapp","WhatsApp",MessageCircle],["instagram","Instagram",Camera],["facebook","Facebook",Users],["email","Email",Mail],["telegram","Telegram",Send]] as const;
type Channel=typeof CHANNELS[number][0];
export function InviteMenu({children,room,role,presence,dark,ivory,canSaveCopy,onWorkroomProjects}:{children:ReactElement;room:string;role:RoomRole;presence:RoomPresence[];dark:boolean;ivory:boolean;canSaveCopy?:boolean;onWorkroomProjects?:()=>void}){
  const {t,isUiRtl}=useLocale();
  const [access,setAccess]=useState<GuestRole>("editor");
  const [open,setOpen]=useState(false);
  const [composer,setComposer]=useState<{href:string;label:string;email?:string}|null>(null);
  const [preparing,setPreparing]=useState(false);
  const [blocked,setBlocked]=useState<Channel|null>(null);
  const sending=useRef(false);
  const [message,setMessage]=useState("");
  const [manualLink,setManualLink]=useState("");
  const feedback=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(open&&(blocked||message||manualLink))feedback.current?.scrollIntoView?.({block:"nearest"});
  },[blocked,message,manualLink,open]);
  const [name,setName]=useState("");
  const [records,setRecords]=useState<Invitation[]>([]);
  const [copySetting,setCopySetting]=useState<boolean|null>(null);
  const [copyBusy,setCopyBusy]=useState(false);
  const [managing,setManaging]=useState<string|null>(null);
  const managingRef=useRef(false);
  const online=connectedInviteIds(presence);
  const secureLinks=useRef(new Map<string,string>());
  useEffect(()=>{
    if(role!=="owner")return;
    if(secureEnabled){
      let active=true;
      const refresh=async()=>{
        try{
          const labels=readInvitations(room,localStorage);
          const actual=await secureApi.listInvites(room);
          if(!active)return;
          setRecords(actual.filter(r=>!r.revokedAt).map(r=>{
            const saved=labels.find(l=>l.id===r.inviteId)?.name;
            const alias=saved&& !/^(Guest|Гость|אורח|ضيف|Host|Invitado|访客|ゲスト|来宾|Vendég|Gast|अतिथि)\s*\d+$/iu.test(saved)?saved:"";
            const label=r.guestName||(r.guestNumber?t("invite.guestNumber",{n:r.guestNumber}):"");
            return {id:r.inviteId,name:alias&&r.guestName&&alias!==label?alias+" · "+label:alias||label||(r.joined?t("invite.nameHint"):t("share.inviteLabel")),role:r.role,createdAt:Date.parse(r.createdAt),...(r.joined?{joinedAt:Date.parse(r.createdAt)}:{})};
          }));
        }catch{if(active)setMessage(t("invite.manageFailed"));}
      };
      void refresh();const id=setInterval(()=>{if(open)void refresh();},3000);
      return()=>{active=false;clearInterval(id);};
    }
    const refresh=()=>{
      const prior=readInvitations(room,localStorage),next=markJoined(prior,presence);
      if(next.some((r,i)=>r.joinedAt!==prior[i]?.joinedAt)){try{writeInvitations(room,next,localStorage);}catch{}}
      setRecords(next);
    };
    refresh();
    window.addEventListener("storage",refresh);window.addEventListener("myboard-invites-changed",refresh);
    return()=>{window.removeEventListener("storage",refresh);window.removeEventListener("myboard-invites-changed",refresh);};
  },[room,role,presence,open,t]);
  useEffect(()=>{
    if(!secureEnabled||role!=="owner"||!open)return;
    let active=true;void secureApi.workroom(room,"copy_setting").then(v=>{if(active&&typeof v==="boolean")setCopySetting(v);}).catch(()=>{if(active)setCopySetting(null);});
    return()=>{active=false;};
  },[room,role,open]);
  const toggleCopy=async()=>{if(copyBusy||copySetting===null)return;setCopyBusy(true);try{
    const next=!copySetting;const outcome=await secureApi.workroom(room,"set_copy",{allowed:next});if(outcome!==next)throw Error();setCopySetting(next);
  }catch{setMessage(t("invite.manageFailed"));}finally{setCopyBusy(false);}};
  const invite=async(named:boolean)=>{
    const prior=readInvitations(room,localStorage);
    if(secureEnabled){
      try{
        const created=await secureApi.makeInvite(room,access,named);
        const record:Invitation={id:created.inviteId,name:name.trim().slice(0,80),role:access,createdAt:Date.now()};
        try{writeInvitations(room,[...prior,record],localStorage);}catch{/* Local labels are optional; authorization stays on server. */}
        const url=buildSecureInviteUrl(window.location.origin,room,created.token);
        secureLinks.current.set(record.id,url);setRecords(old=>[...old.filter(r=>r.id!==record.id),record]);setName("");return url;
      }catch(e){setMessage(t(typeof e==="object"&&e!==null&&"code" in e&&e.code==="22023"?"invite.capacity":"invite.storageFailed"));return null;}
    }
    const id=crypto.randomUUID(),record:Invitation={id,name:name.trim().slice(0,80)||t("invite.guestNumber",{n:prior.length+1}),role:access,createdAt:Date.now()};
    try{writeInvitations(room,[...prior,record],localStorage);}
    catch{setMessage(t("invite.storageFailed"));return null;}
    setRecords([...prior,record]);setName("");
    window.dispatchEvent(new Event("myboard-invites-changed"));
    return buildInviteUrl(window.location.origin,room,access,id);
  };
  const manage=async(record:Invitation,action:GuestRole|"revoke")=>{
    if(!secureEnabled||role!=="owner"||managingRef.current)return;
    if(action==="revoke"&&!window.confirm(t("invite.disconnectConfirm",{name:record.name})))return;
    managingRef.current=true;setManaging(record.id);setMessage("");
    try{
      await secureApi.manageInvite(room,record.id,action);
      if(action==="revoke"){
        secureLinks.current.delete(record.id);setComposer(null);setManualLink("");
        setRecords(old=>old.filter(r=>r.id!==record.id));
      }else setRecords(old=>old.map(r=>r.id===record.id?{...r,role:action}:r));
      setMessage(t("invite.manageSaved"));
    }catch{setMessage(t("invite.manageFailed"));}
    finally{managingRef.current=false;setManaging(null);}
  };
  const copy=async(url:string)=>{
    try{await navigator.clipboard.writeText(url);setMessage(t("invite.copied"));return true;}
    catch{setManualLink(url);setMessage(t("invite.copyManual"));return false;}
  };
  const sharePrepared=async(url:string)=>{
    try{
      await navigator.share({text:t("share.joinText",{url})});
      setMessage(t("invite.confirmSend"));
    }catch{setMessage(t("invite.openManually"));}
  };
  const send=async(channel:Channel|"copy",manual=false,system=false)=>{
    if(sending.current||role!=="owner")return;
    setBlocked(null);sending.current=true;setPreparing(true);setMessage("");setManualLink("");setComposer(null);
    const native=secureEnabled&&navigator.userAgent.includes("MyBoardAndroid/")&&location.origin==="https://myboard-fawn.vercel.app";
    const mobile=/Android|iPhone|iPad/i.test(navigator.userAgent);
    const mailApp=channel==="email"&&mobile;
    const chat=channel==="facebook"||channel==="instagram";
    // Reserve the browsing context synchronously, before waiting for the room RPC.
    let tab:Window|null=null;
    let copied:Promise<boolean>|null=null;
    let resolveLink:((value:string|null)=>void)|undefined;
    // Start the clipboard request while the board still has focus. Only supply
    // the invitation after the popup and server have both succeeded.
    if(!system&&channel==="facebook"&&!native&&navigator.clipboard?.write&&typeof ClipboardItem!=="undefined"){
      const link=new Promise<string|null>(resolve=>{resolveLink=resolve;});
      const data=link.then(url=>{
        if(!url)throw new Error("Invitation cancelled");
        return new Blob([url],{type:"text/plain"});
      });
      void data.catch(()=>{}); // Clipboard access may fail before consuming the promise.
      try{copied=navigator.clipboard.write([new ClipboardItem({"text/plain":data})]).then(()=>true,()=>false);}catch{}
    }
    try{
      if(!system&&!manual&&!native&&!mailApp&&channel!=="copy"){
        try{tab=window.open("about:blank","_blank");}catch{/* Blocked by browser. */}
        if(!tab||tab.closed){
          setBlocked(channel);
          setMessage(t("invite.blocked"));
          return; // No invitation or room slot until the owner explicitly proceeds.
        }
        tab.opener=null;
        try{tab.document.title="MyBoard";if(tab.document.body)tab.document.body.textContent=t("invite.preparing");}catch{/* A loading label is optional. */}
      }
      const pending=invite(channel!=="copy");
      if(channel==="instagram"&&!native&&navigator.clipboard?.write&&typeof ClipboardItem!=="undefined"){
        try{
          const blob=pending.then(url=>{if(!url)throw Error("No invitation");return new Blob([url],{type:"text/plain"});});
          copied=navigator.clipboard.write([new ClipboardItem({"text/plain":blob})]).then(()=>true,()=>false);
        }catch{}
      }
      const url=await pending;
      resolveLink?.(url);
      if(!url){tab?.close();return;}
      if(channel==="copy"){await copy(url);return;}
      const subject=encodeURIComponent(t("share.subject")),body=encodeURIComponent(t("share.joinText",{url}));
      const email="mailto:?subject="+subject+"&body="+body;
      const gmail="https://mail.google.com/mail/?view=cm&fs=1&su="+subject+"&body="+body;
      const href=channel==="email"?(mailApp?email:gmail):
        channel==="facebook"?"https://www.facebook.com/messages/":
        channel==="instagram"?"https://www.instagram.com/direct/inbox/":
        channel==="whatsapp"?"https://wa.me/?text="+body:
        "https://t.me/share/url?url="+encodeURIComponent(url)+"&text="+subject;
      const label=channel==="email"?(mailApp?t("invite.email"):"Gmail"):channel==="facebook"?"Messenger":CHANNELS.find(c=>c[0]===channel)![1];
      setComposer({href,label,...(channel==="email"?{email:mailApp?gmail:email}:{})});
      setManualLink(url);
      if(system){await sharePrepared(url);return;}
      if(native){window.location.assign("myboard-share://invite?"+new URLSearchParams({channel,link:url}));setMessage(t("invite.confirmSend"));return;}
      setMessage(t(chat?"invite.pasteInbox":"invite.confirmSend"));
      if(mailApp){window.location.assign(email);return;}
      // Never wait on a clipboard permission prompt before navigating.
      if(tab&&!tab.closed)tab.location.replace(href);
      else if(!chat)setMessage(t("invite.openManually"));
      if(chat){
        const attempt=copied??navigator.clipboard?.writeText(url).then(()=>true,()=>false);
        const ok=attempt&&await Promise.race([attempt,new Promise<boolean>(resolve=>setTimeout(()=>resolve(false),900))]);
        setMessage(t(ok?"invite.copied":"invite.copyManual")+" "+t("invite.pasteInbox"));
      }
    }catch{try{tab?.close();}catch{}setMessage(t("invite.openManually"));}
    finally{resolveLink?.(null);sending.current=false;setPreparing(false);}
  };
  const known=new Set(records.map(r=>r.id));
  const untracked=presence.filter(p=>p.role!=="owner"&&(!p.inviteId||!known.has(p.inviteId)));
  const drafts=records.filter(r=>invitationStatus(r,online)==="pending");
  const connected=records.filter(r=>invitationStatus(r,online)!=="pending");
  const renderRecord=(r:Invitation,index:number)=>{const status=invitationStatus(r,online);return <li key={r.id} data-testid={status==="pending"?"pending-link":"invited-user"} data-invite-status={status} className={cn("rounded-lg border p-1.5",status==="online"?"border-emerald-500/40 text-emerald-700 dark:text-emerald-300":"border-blue-500/35 text-blue-700 dark:text-blue-300")}>
                <div className="flex items-start gap-1"><span className={cn("mt-1 h-2 w-2 shrink-0 rounded-full",status==="online"?"bg-emerald-500":"bg-blue-500")}/><span className="min-w-0 break-words text-xs font-medium"><bdi>{r.name===t("share.inviteLabel")||!r.name?t("share.inviteLabel")+" "+(index+1):r.name}</bdi></span></div>
                <p className="mt-0.5 text-[10px]">{t("invite.role."+r.role)} · {t("invite.status."+status)}</p>
                {secureEnabled&&<div className="mt-1 flex flex-wrap gap-1">
                  <button type="button" disabled={managing!==null} className="rounded border border-current/30 px-1.5 py-1 text-[11px] disabled:opacity-50" onClick={()=>void manage(r,r.role==="viewer"?"editor":"viewer")}>{t(r.role==="viewer"?"invite.allowEditing":"invite.viewOnly")}</button>
                  <button type="button" disabled={managing!==null} className="rounded border border-red-500/50 px-1.5 py-1 text-[11px] text-red-600 dark:text-red-300 disabled:opacity-50" onClick={()=>void manage(r,"revoke")}>{t("invite.disconnect")}</button>
                </div>}
                <button type="button" className="mt-1 flex items-center gap-1 text-[10px] underline" onClick={()=>{if(secureEnabled){const url=secureLinks.current.get(r.id);if(url)void copy(url);else setMessage(t("invite.storageFailed"));}else void copy(buildInviteUrl(window.location.origin,room,r.role,r.id));}}><Copy className="h-3 w-3"/>{t("share.copyLink")}</button>
              </li>};
  return <Popover open={open} onOpenChange={v=>{setOpen(v);if(!v){setBlocked(null);setMessage("");setManualLink("");setComposer(null);}}}>
    <PopoverTrigger asChild>{children}</PopoverTrigger>
    <PopoverContent align={isUiRtl?"start":"end"} side="bottom" collisionPadding={8} className={cn("z-[150] w-[min(540px,calc(100vw-16px))] max-h-[72dvh] overflow-auto rounded-xl p-2.5 sm:p-3",dark&&"border-zinc-600 bg-zinc-900 text-zinc-100",ivory&&"border-stone-300 bg-[#f5f1e6] text-stone-900")}>
      <div className="mb-2 text-xs opacity-75">{t("invite.role."+role)} · {t((role==="owner"&&copySetting===true||role!=="owner"&&canSaveCopy)?"workroom.copyAllowed":"invite.ownerSave")}</div>
      {role==="owner"?<>
        {secureEnabled&&<label className="mb-2 flex items-center gap-2 rounded border border-current/20 p-2 text-xs"><input type="checkbox" checked={copySetting===true} disabled={copyBusy||copySetting===null} onChange={()=>void toggleCopy()}/>{t("workroom.allowCopy")}</label>}
        <div ref={feedback} aria-live="polite" className="mb-2 empty:hidden rounded border border-current/20 p-2">
        {preparing&&<p className="text-xs">{t("invite.preparing")}</p>}
        {blocked&&<button type="button" className="rounded bg-blue-600 px-3 py-2 text-xs text-white" onClick={()=>void send(blocked,true)}>{t("invite.prepareLink")} · {blocked==="email"?t("invite.email"):CHANNELS.find(c=>c[0]===blocked)?.[1]}</button>}
        {message&&<p role="status" className="mt-2 text-xs">{message}</p>}
        {manualLink&&<div className="mt-2 space-y-2">
          <input readOnly value={manualLink} onFocus={e=>e.target.select()} className="w-full rounded border border-current/20 bg-transparent p-1 text-xs" aria-label={t("share.inviteLabel")}/>
          <div className="flex flex-wrap gap-3 text-xs">
            <button type="button" className="underline" onClick={()=>void copy(manualLink)}>{t("share.copyLink")}</button>
            {composer?.label==="Messenger"&&typeof navigator.share==="function"&&<button type="button" className="underline" disabled={preparing} onClick={()=>void sharePrepared(manualLink)}>{t("file.systemChooser")}</button>}
            {composer&&<a data-testid="invite-compose" href={composer.href} target="_blank" rel="noopener noreferrer" className="inline-flex rounded-md bg-blue-600 px-3 py-2 font-semibold text-white">{composer.label} ↗</a>}
            {composer?.email&&<a href={composer.email} target="_blank" rel="noopener noreferrer" className="underline">{composer.label==="Gmail"?t("invite.email"):"Gmail"} ↗</a>}
          </div></div>}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:gap-3">
          <section className="min-w-0" aria-label={t("invite.title")}>
            <h3 className="mb-2 flex items-center gap-1 text-sm font-semibold"><UserPlus className="h-4 w-4 shrink-0"/>{t("invite.title")}</h3>
            <label className="mb-2 block text-xs">{t("invite.name")}<input value={name} onChange={e=>setName(e.target.value)} maxLength={80} placeholder={t("invite.nameHint")} className="mt-1 w-full rounded-md border border-current/20 bg-transparent px-2 py-1.5 text-xs"/></label>
            <fieldset className="mb-2 rounded-lg border border-current/15 p-1.5">
              <legend className="px-1 text-xs">{t("invite.access")}</legend>
              <div className="flex flex-col gap-1.5 text-xs">{(["editor","viewer"] as const).map(r=><label key={r} className="flex items-center gap-1.5"><input type="radio" name="invite-access" checked={access===r} onChange={()=>{setAccess(r);setBlocked(null);setComposer(null);setManualLink("");setMessage("");}}/>{t("invite.role."+r)}</label>)}</div>
            </fieldset>
            <div className="flex flex-col gap-0.5">
              {secureEnabled&&open&&typeof navigator.share==="function"&&!navigator.userAgent.includes("MyBoardAndroid/")&&<button type="button" disabled={preparing} onClick={()=>void send("facebook",false,true)} className="flex items-center gap-1.5 rounded-md px-1.5 py-2 text-start text-xs hover:bg-black/5"><Send className="h-4 w-4 shrink-0"/>Messenger · {t("file.systemChooser")}</button>}
              {CHANNELS.map(([key,label,Icon])=><button type="button" key={key} disabled={preparing} className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-2 text-start text-xs sm:text-sm hover:bg-black/5 dark:hover:bg-white/10" onClick={()=>void send(key)}><Icon className="h-4 w-4 shrink-0"/><span className="break-words min-w-0">{key==="email"?t("invite.email"):label}</span></button>)}
              <button type="button" disabled={preparing} onClick={()=>void send("copy")} className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-2 text-start text-xs sm:text-sm hover:bg-black/5 dark:hover:bg-white/10"><Copy className="h-4 w-4 shrink-0"/>{t("share.copyLink")}</button>
            </div>
          </section>
          <section className="min-w-0 border-s border-current/15 ps-2 sm:ps-3" aria-label={t("invite.list")}>
            <h3 className="mb-2 flex items-center gap-1 text-sm font-semibold"><Users className="h-4 w-4 shrink-0"/>{t("invite.list")}</h3>
            <div className="mb-2 space-y-1 text-[11px]">
              <div className="flex items-center gap-1"><span className="h-2 w-2 shrink-0 rounded-full bg-blue-500"/>{t("invite.status.pending")}</div>
              <div className="flex items-center gap-1"><span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500"/>{t("invite.status.online")}</div>
            </div>
            {!connected.length&&!untracked.length&&<p className="text-xs opacity-60">{t("invite.noJoined")}</p>}
            <ul className="space-y-1.5">
              {connected.map(renderRecord)}
              {untracked.map(p=><li key={p.clientId} className="rounded-lg border border-emerald-500/40 p-1.5 text-xs text-emerald-700 dark:text-emerald-300"><span className="break-words">{p.name||t("invite.untracked")}</span><p className="text-[10px]">{t("invite.status.online")} · {t("invite.untracked")}</p></li>)}
            </ul>
            {!!drafts.length&&<details className="mt-2 text-xs"><summary className="cursor-pointer">{t("invite.drafts")} ({drafts.length})</summary><ul className="mt-1 space-y-1">{drafts.map(renderRecord)}</ul></details>}
          </section>
        </div>
        <p className="mt-2 text-[11px] opacity-70">{t("invite.trackingHint")}</p>
        <p className="mt-1 text-[11px] opacity-70">{t("invite.liveHint")}</p>
      </>:<p className="text-xs">{t(canSaveCopy?"workroom.copyAllowed":"invite.guestHint")}</p>}
      {onWorkroomProjects&&<button type="button" className="mt-2 w-full rounded border border-current/20 p-2 text-xs font-medium" onClick={()=>{setOpen(false);onWorkroomProjects();}}>{t("workroom.title")}</button>}
    </PopoverContent>
  </Popover>;
}
