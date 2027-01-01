import type {CanvasSnapshot} from "./drawingsApi";
import type {createSecureRoomApi,SecureLayer} from "./secureRoomApi";
import {freshBoardIdentity,projectObjects,validatePortableBoard,makePortableBoard} from "./portableBoard";
import {importPdfSnapshot} from "./pdfImport";
import * as fabric from "fabric";
import {prepareRoomPhoto,imageDataUrl} from "./roomPhoto";
type Api=Pick<ReturnType<typeof createSecureRoomApi>,"uploadMedia"|"workroom">;
export const MAX_PROPOSAL_BYTES=5*1024*1024;
export function projectForProposal(name:string,snapshot:CanvasSnapshot){
 const project=JSON.parse(makePortableBoard(name,snapshot));
 if(new Blob([JSON.stringify(project)]).size>MAX_PROPOSAL_BYTES)throw Error("Proposal exceeds 5 MB");
 return project as Record<string,unknown>;
}
export async function readProposalFile(file:File){
 if(!file.type.startsWith("image/")&&file.size>MAX_PROPOSAL_BYTES)throw Error("Proposal exceeds 5 MB");
 if(file.name.toLowerCase().endsWith(".myboard"))return validatePortableBoard(JSON.parse(await file.text()));
 if(file.type==="application/pdf"||file.name.toLowerCase().endsWith(".pdf"))return {name:file.name,snapshot:await importPdfSnapshot(file)};
 if(!/^image\/(png|jpeg|webp|gif)$/.test(file.type))throw Error("Unsupported file");
 const preview=await prepareRoomPhoto(file);
 const src=await imageDataUrl(preview.blob);
 const image=await fabric.FabricImage.fromURL(src);if(!image.width||!image.height||image.width*image.height>16_000_000)throw Error("Image dimensions");
 image.scale(Math.min(1,620/image.width));image.set({left:10,top:10});
 const snapshot:CanvasSnapshot={canvasWidth:640,canvasHeight:Math.max(840,Math.ceil(image.getScaledHeight()+20)),savedAt:new Date().toISOString(),imgLayer:{objects:[image.toObject()]},textLayer:{objects:[]},drawLayer:{objects:[]}};
 return {name:file.name,snapshot};
}
export async function acceptProject(api:Api,room:string,proposal:string,raw:unknown,offsetY:number,boardWidth:number){
 const {snapshot}=validatePortableBoard(raw);
 const factor=Math.min(1,Math.max(1,boardWidth-20)/(snapshot.canvasWidth??640));
 if((offsetY+snapshot.canvasHeight*factor)*boardWidth>16_000_000)throw Error("Merged board exceeds safe size");
 const fresh=freshBoardIdentity(snapshot,()=>crypto.randomUUID());
 const objects:{id:string;layer:SecureLayer;payload:Record<string,unknown>}[]=[];
 for(const [key,layer] of [["imgLayer","img"],["textLayer","text"],["drawLayer","draw"]] as const){
  for(const item of projectObjects(fresh[key])){
   const payload={...item,left:Number(item.left??0)*factor+10,top:Number(item.top??0)*factor+offsetY,scaleX:Number(item.scaleX??1)*factor,scaleY:Number(item.scaleY??1)*factor} as Record<string,unknown>;
   if(layer==="img"){
    const blob=await (await fetch(String(payload.src))).blob();
    payload.mbStoragePath=await api.uploadMedia(room,blob);
    delete payload.src;delete payload.crossOrigin;
   }
   objects.push({id:String(payload.mbCollabId),layer,payload});
  }
 }
 if(await api.workroom(room,"accept",{id:proposal,objects})!==true)throw Error("Merge failed");
}
