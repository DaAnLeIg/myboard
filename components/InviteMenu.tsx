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
  const [message,setMessage]=useState("");
  const [manualLink,setManualLink]=useState("");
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
          setRecords(actual.filter(r=>!r.revokedAt).map((r,i)=>({id:r.inviteId,name:labels.find(l=>l.id===r.inviteId)?.name??t("invite.guestNumber",{n:i+1}),role:r.role,createdAt:Date.parse(r.createdAt),...(r.joined?{joinedAt:Date.parse(r.createdAt)}:{})})));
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
  const invite=async()=>{
    const prior=readInvitations(room,localStorage);
    if(secureEnabled){
      try{
        const created=await secureApi.makeInvite(room,access);
        const record:Invitation={id:created.inviteId,name:name.trim().slice(0,80)||t("invite.guestNumber",{n:prior.length+1}),role:access,createdAt:Date.now()};
        try{writeInvitations(room,[...prior,record],localStorage);}catch{/* Local labels are optional; authorization stays on server. */}
        const url=buildSecureInviteUrl(window.location.origin,room,created.token);
        secureLinks.current.set(record.id,url);setRecords(old=>[...old,record]);setName("");return url;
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
        secureLinks.current.delete(record.id);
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
  const send=async(channel:Channel)=>{
    setMessage("");setManualLink("");
    const url=await invite();if(!url)return;
    const text=t("share.joinText",{url});
    if(channel==="whatsapp"){window.open("https://wa.me/?text="+encodeURIComponent(text),"_blank","noopener,noreferrer");return;}
    if(channel==="telegram"){window.open("https://t.me/share/url?url="+encodeURIComponent(url)+"&text="+encodeURIComponent(t("share.subject")),"_blank","noopener,noreferrer");return;}
    if(channel==="email"){window.location.href="mailto:?subject="+encodeURIComponent(t("share.subject"))+"&body="+encodeURIComponent(text);return;}
    if(navigator.share){
      try{await navigator.share({title:t("share.subject"),text:t("share.subject"),url});return;}
      catch(e){if((e as Error)?.name==="AbortError")return;}
    }
    setManualLink(url);await copy(url);setMessage(t("invite.pasteInbox"));
  };
  const known=new Set(records.map(r=>r.id));
  const untracked=presence.filter(p=>p.role!=="owner"&&(!p.inviteId||!known.has(p.inviteId)));
  return <Popover open={open} onOpenChange={v=>{setOpen(v);if(!v){setMessage("");setManualLink("");}}}>
    <PopoverTrigger asChild>{children}</PopoverTrigger>
    <PopoverContent align={isUiRtl?"start":"end"} side="bottom" collisionPadding={8} className={cn("z-[150] w-[min(540px,calc(100vw-16px))] max-h-[72dvh] overflow-auto rounded-xl p-2.5 sm:p-3",dark&&"border-zinc-600 bg-zinc-900 text-zinc-100",ivory&&"border-stone-300 bg-[#f5f1e6] text-stone-900")}>
      <div className="mb-2 text-xs opacity-75">{t("invite.role."+role)} · {t((role==="owner"&&copySetting===true||role!=="owner"&&canSaveCopy)?"workroom.copyAllowed":"invite.ownerSave")}</div>
      {role==="owner"?<>
        {secureEnabled&&<label className="mb-2 flex items-center gap-2 rounded border border-current/20 p-2 text-xs"><input type="checkbox" checked={copySetting===true} disabled={copyBusy||copySetting===null} onChange={()=>void toggleCopy()}/>{t("workroom.allowCopy")}</label>}
        <div className="grid grid-cols-2 gap-2 sm:gap-3">
          <section className="min-w-0" aria-label={t("invite.title")}>
            <h3 className="mb-2 flex items-center gap-1 text-sm font-semibold"><UserPlus className="h-4 w-4 shrink-0"/>{t("invite.title")}</h3>
            <label className="mb-2 block text-xs">{t("invite.name")}<input value={name} onChange={e=>setName(e.target.value)} maxLength={80} placeholder={t("invite.nameHint")} className="mt-1 w-full rounded-md border border-current/20 bg-transparent px-2 py-1.5 text-xs"/></label>
            <fieldset className="mb-2 rounded-lg border border-current/15 p-1.5">
              <legend className="px-1 text-xs">{t("invite.access")}</legend>
              <div className="flex flex-col gap-1.5 text-xs">{(["editor","viewer"] as const).map(r=><label key={r} className="flex items-center gap-1.5"><input type="radio" name="invite-access" checked={access===r} onChange={()=>{setAccess(r);setManualLink("");setMessage("");}}/>{t("invite.role."+r)}</label>)}</div>
            </fieldset>
            <div className="flex flex-col gap-0.5">
              {CHANNELS.map(([key,label,Icon])=><button type="button" key={key} className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-2 text-start text-xs sm:text-sm hover:bg-black/5 dark:hover:bg-white/10" onClick={()=>void send(key)}><Icon className="h-4 w-4 shrink-0"/><span className="break-words min-w-0">{key==="email"?t("invite.email"):label}</span></button>)}
              <button type="button" onClick={()=>{setMessage("");setManualLink("");void invite().then(url=>{if(url)void copy(url);});}} className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-2 text-start text-xs sm:text-sm hover:bg-black/5 dark:hover:bg-white/10"><Copy className="h-4 w-4 shrink-0"/>{t("share.copyLink")}</button>
            </div>
          </section>
          <section className="min-w-0 border-s border-current/15 ps-2 sm:ps-3" aria-label={t("invite.list")}>
            <h3 className="mb-2 flex items-center gap-1 text-sm font-semibold"><Users className="h-4 w-4 shrink-0"/>{t("invite.list")}</h3>
            <div className="mb-2 space-y-1 text-[11px]">
              <div className="flex items-center gap-1"><span className="h-2 w-2 shrink-0 rounded-full bg-blue-500"/>{t("invite.status.pending")}</div>
              <div className="flex items-center gap-1"><span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500"/>{t("invite.status.online")}</div>
            </div>
            {!records.length&&!untracked.length&&<p className="text-xs opacity-60">{t("invite.empty")}</p>}
            <ul className="space-y-1.5">
              {records.map(r=>{const status=invitationStatus(r,online);return <li key={r.id} data-testid="invited-user" data-invite-status={status} className={cn("rounded-lg border p-1.5",status==="online"?"border-emerald-500/40 text-emerald-700 dark:text-emerald-300":"border-blue-500/35 text-blue-700 dark:text-blue-300")}>
                <div className="flex items-start gap-1"><span className={cn("mt-1 h-2 w-2 shrink-0 rounded-full",status==="online"?"bg-emerald-500":"bg-blue-500")}/><span className="min-w-0 break-words text-xs font-medium">{r.name}</span></div>
                <p className="mt-0.5 text-[10px]">{t("invite.role."+r.role)} · {t("invite.status."+status)}</p>
                {secureEnabled&&<div className="mt-1 flex flex-wrap gap-1">
                  <button type="button" disabled={managing!==null} className="rounded border border-current/30 px-1.5 py-1 text-[11px] disabled:opacity-50" onClick={()=>void manage(r,r.role==="viewer"?"editor":"viewer")}>{t(r.role==="viewer"?"invite.allowEditing":"invite.viewOnly")}</button>
                  <button type="button" disabled={managing!==null} className="rounded border border-red-500/50 px-1.5 py-1 text-[11px] text-red-600 dark:text-red-300 disabled:opacity-50" onClick={()=>void manage(r,"revoke")}>{t("invite.disconnect")}</button>
                </div>}
                <button type="button" className="mt-1 flex items-center gap-1 text-[10px] underline" onClick={()=>{if(secureEnabled){const url=secureLinks.current.get(r.id);if(url)void copy(url);else setMessage(t("invite.storageFailed"));}else void copy(buildInviteUrl(window.location.origin,room,r.role,r.id));}}><Copy className="h-3 w-3"/>{t("share.copyLink")}</button>
              </li>})}
              {untracked.map(p=><li key={p.clientId} className="rounded-lg border border-emerald-500/40 p-1.5 text-xs text-emerald-700 dark:text-emerald-300"><span className="break-words">{p.name||t("invite.untracked")}</span><p className="text-[10px]">{t("invite.status.online")} · {t("invite.untracked")}</p></li>)}
            </ul>
          </section>
        </div>
        {message&&<p role="status" className="mt-2 text-xs">{message}</p>}
        {manualLink&&<div className="mt-2 space-y-2"><input readOnly value={manualLink} onFocus={e=>e.target.select()} className="w-full rounded border border-current/20 bg-transparent p-1 text-xs" aria-label={t("share.inviteLabel")}/><div className="flex gap-3 text-xs"><a href="https://www.instagram.com/direct/inbox/" target="_blank" rel="noopener noreferrer" className="underline">Instagram</a><a href="https://www.messenger.com/" target="_blank" rel="noopener noreferrer" className="underline">Messenger</a></div></div>}
        <p className="mt-2 text-[11px] opacity-70">{t("invite.trackingHint")}</p>
        <p className="mt-1 text-[11px] opacity-70">{t("invite.liveHint")}</p>
      </>:<p className="text-xs">{t(canSaveCopy?"workroom.copyAllowed":"invite.guestHint")}</p>}
      {onWorkroomProjects&&<button type="button" className="mt-2 w-full rounded border border-current/20 p-2 text-xs font-medium" onClick={()=>{setOpen(false);onWorkroomProjects();}}>{t("workroom.title")}</button>}
    </PopoverContent>
  </Popover>;
}
