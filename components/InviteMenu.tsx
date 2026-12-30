"use client";
import {useState,type ReactElement} from "react";
import {MessageCircle,Instagram,Facebook,Mail,Send,Copy,UserPlus} from "lucide-react";
import {useLocale} from "../contexts/LocaleContext";
import {Popover,PopoverTrigger,PopoverContent} from "./ui/popover";
import {buildInviteUrl,type GuestRole,type RoomRole} from "../utils/roomAccess";
import {cn} from "../utils/cn";

const CHANNELS=[["whatsapp","WhatsApp",MessageCircle],["instagram","Instagram",Instagram],["facebook","Facebook",Facebook],["email","Email",Mail],["telegram","Telegram",Send]] as const;
type Channel=typeof CHANNELS[number][0];
export function InviteMenu({children,room,role,dark,ivory}:{children:ReactElement;room:string;role:RoomRole;dark:boolean;ivory:boolean}){
  const {t,isUiRtl}=useLocale();
  const [access,setAccess]=useState<GuestRole>("editor");
  const [open,setOpen]=useState(false);
  const [message,setMessage]=useState("");
  const [manualLink,setManualLink]=useState("");
  const invite=()=>buildInviteUrl(window.location.origin,room,access);
  const copy=async(url:string)=>{
    try{await navigator.clipboard.writeText(url);setMessage(t("invite.copied"));return true;}
    catch{setManualLink(url);setMessage(t("invite.copyManual"));return false;}
  };
  const send=async(channel:Channel)=>{
    const url=invite(),text=t("share.joinText",{url});
    setMessage("");setManualLink("");
    if(channel==="whatsapp"){window.open("https://wa.me/?text="+encodeURIComponent(text),"_blank","noopener,noreferrer");return;}
    if(channel==="telegram"){window.open("https://t.me/share/url?url="+encodeURIComponent(url)+"&text="+encodeURIComponent(t("share.subject")),"_blank","noopener,noreferrer");return;}
    if(channel==="email"){window.location.href="mailto:?subject="+encodeURIComponent(t("share.subject"))+"&body="+encodeURIComponent(text);return;}
    // Instagram and Facebook do not offer a universal direct-recipient web
    // share URL for arbitrary links. Prefer the native share chooser.
    if(navigator.share){
      try{await navigator.share({title:t("share.subject"),text:t("share.subject"),url});return;}
      catch(e){if((e as Error)?.name==="AbortError")return;}
    }
    // Copy first, then offer a direct inbox link (no popup activation race).
    setManualLink(url);
    await copy(url);
    setMessage(t("invite.pasteInbox"));
  };
  return <Popover open={open} onOpenChange={v=>{setOpen(v);if(!v){setMessage("");setManualLink("");}}}>
    <PopoverTrigger asChild>{children}</PopoverTrigger>
    <PopoverContent align={isUiRtl?"start":"end"} side="bottom" collisionPadding={8} className={cn("z-[150] w-[min(300px,calc(100vw-16px))] max-h-[65dvh] overflow-auto rounded-xl p-3",dark&&"border-zinc-600 bg-zinc-900 text-zinc-100",ivory&&"border-stone-300 bg-[#f5f1e6] text-stone-900")}>
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold"><UserPlus className="h-4 w-4"/>{t("invite.title")}</div>
      <div className="mb-2 text-xs opacity-75">{t("invite.role."+role)} · {t("invite.ownerSave")}</div>
      {role==="owner"?<>
        <fieldset className="mb-2 rounded-lg border border-current/15 p-2">
          <legend className="px-1 text-xs">{t("invite.access")}</legend>
          <div className="flex flex-col gap-2 text-sm">
            {(["editor","viewer"] as const).map(r=><label key={r} className="flex items-center gap-2"><input type="radio" name="invite-access" checked={access===r} onChange={()=>{setAccess(r);setManualLink("");setMessage("");}}/>{t("invite.role."+r)}</label>)}
          </div>
        </fieldset>
        <div className="flex flex-col gap-0.5">
          {CHANNELS.map(([key,label,Icon])=><button type="button" key={key} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-start text-sm hover:bg-black/5 dark:hover:bg-white/10" onClick={()=>void send(key)}><Icon className="h-4 w-4 shrink-0"/>{key==="email"?t("invite.email"):label}</button>)}
          <button type="button" onClick={()=>void copy(invite())} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-start text-sm hover:bg-black/5 dark:hover:bg-white/10"><Copy className="h-4 w-4"/>{t("share.copyLink")}</button>
        </div>
        {message&&<p role="status" className="mt-2 text-xs">{message}</p>}
        {manualLink&&<div className="mt-2 space-y-2"><input readOnly value={manualLink} onFocus={e=>e.target.select()} className="w-full rounded border border-current/20 bg-transparent p-1 text-xs" aria-label={t("share.inviteLabel")}/><div className="flex gap-3 text-xs"><a href="https://www.instagram.com/direct/inbox/" target="_blank" rel="noopener noreferrer" className="underline">Instagram</a><a href="https://www.messenger.com/" target="_blank" rel="noopener noreferrer" className="underline">Messenger</a></div></div>}
        <p className="mt-2 text-xs opacity-70">{t("invite.liveHint")}</p>
      </>:<p className="text-xs">{t("invite.guestHint")}</p>}
    </PopoverContent>
  </Popover>;
}
