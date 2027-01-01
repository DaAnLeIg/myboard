"use client";
import {useEffect,useRef,useState} from "react";
import {createSecureRoomApi} from "../utils/secureRoomApi";
import {supabase} from "../utils/supabaseClient";
import type {RoomRole} from "../utils/roomAccess";
const api=createSecureRoomApi(supabase);
export function useWorkroom(room:string,role:RoomRole,enabled:boolean){
 const [copyAllowed,setCopyAllowed]=useState(role==="owner");
 const [resume,setResume]=useState(false);
 const [connected,setConnected]=useState(false);
 const [ownerAway,setOwnerAway]=useState(false);
 const prior=useRef<{ownerOnline:boolean;guestCount:number}|null>(null);
 useEffect(()=>{
  if(!enabled||!room)return;
  let active=true,failed=false,busy=false,hadGuests=false;prior.current=null;
  const key="myboard.session.v1:"+room;
  let previouslyOpened=false;try{previouslyOpened=!!localStorage.getItem(key);if(localStorage.getItem("myboard.owner-pending.v1:"+room)&&role==="owner")setResume(true);}catch{}
  const pulse=async()=>{
   if(busy||!active)return;busy=true;
   try{
    const x=await api.workroom(room,"pulse") as {copyAllowed?:unknown;ownerOnline?:unknown;guestCount?:unknown};
    if(!active||typeof x?.ownerOnline!=="boolean"||typeof x?.guestCount!=="number")return;
    const next={ownerOnline:x.ownerOnline,guestCount:x.guestCount};
    const old=prior.current;
    if(previouslyOpened||failed||old&&(!old.ownerOnline&&next.ownerOnline||role==="owner"&&hadGuests&&old.guestCount===0&&next.guestCount>0))setResume(true);
    if(next.guestCount>0)hadGuests=true;previouslyOpened=false;failed=false;prior.current=next;setConnected(true);
    setOwnerAway(role!=="owner"&&!next.ownerOnline);setCopyAllowed(role==="owner"||x.copyAllowed===true);
    try{localStorage.setItem(key,"1");}catch{}
   }catch{if(active){if(prior.current)failed=true;setConnected(false);setCopyAllowed(role==="owner");}}
   finally{busy=false;}
  };
  const offline=()=>{failed=true;setConnected(false);if(role!=="owner")setCopyAllowed(false);};
  const outbox=()=>setResume(true);
  void pulse();const timer=setInterval(()=>void pulse(),5000);
  window.addEventListener("online",pulse);window.addEventListener("offline",offline);
  window.addEventListener("myboard-resume-required",outbox);
  return()=>{active=false;clearInterval(timer);window.removeEventListener("online",pulse);window.removeEventListener("offline",offline);window.removeEventListener("myboard-resume-required",outbox);};
 },[room,role,enabled]);
 const continueSession=()=>{setResume(false);window.dispatchEvent(new CustomEvent("myboard-resume-room",{detail:room}));};
 return {copyAllowed,resume,connected,ownerAway,continueSession};
}
