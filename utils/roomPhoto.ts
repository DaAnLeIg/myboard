/** Shared-board photo previews: resize and re-encode locally, before upload.
 * Original files are never modified. The shared representation is intentionally lossy. */
export const ROOM_PHOTO_MAX_EDGE=1280;
export const ROOM_PHOTO_TARGET_BYTES=100*1024;
export const ROOM_PHOTO_MAX_BYTES=180*1024;
export const ROOM_PHOTO_MAX_INPUT_BYTES=30*1024*1024;
const MIME=new Set(["image/jpeg","image/png","image/webp","image/gif"]);
export function previewDimensions(width:number,height:number,maxEdge=ROOM_PHOTO_MAX_EDGE){
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1||!Number.isFinite(maxEdge)||maxEdge<1)throw Error("Invalid image dimensions");
 const ratio=Math.min(1,maxEdge/Math.max(width,height));
 return {width:Math.max(1,Math.round(width*ratio)),height:Math.max(1,Math.round(height*ratio))};
}
export function imageDataUrl(blob:Blob):Promise<string>{
 return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=()=>reject(r.error??Error("Image read failed"));r.readAsDataURL(blob);});
}
function decode(blob:Blob):Promise<HTMLImageElement>{
 const url=URL.createObjectURL(blob);
 return new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>{URL.revokeObjectURL(url);resolve(image);};image.onerror=()=>{URL.revokeObjectURL(url);reject(Error("Image decode failed"));};image.src=url;});
}
function encode(canvas:HTMLCanvasElement,quality:number):Promise<Blob>{
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error("Image encoding failed")),"image/webp",quality));
}
export async function prepareRoomPhoto(source:Blob):Promise<{blob:Blob;width:number;height:number}>{
 if(!MIME.has(source.type)||!source.size||source.size>ROOM_PHOTO_MAX_INPUT_BYTES)throw Error("Unsupported or oversized photo");
 const image=await decode(source);
 const w=image.naturalWidth,h=image.naturalHeight;
 if(!w||!h||w*h>64_000_000)throw Error("Photo dimensions exceed safe limit");
 const canvas=document.createElement("canvas");
 try{
  let edge=ROOM_PHOTO_MAX_EDGE;
  for(let attempt=0;attempt<8;attempt++){
   const dims=previewDimensions(w,h,edge);canvas.width=dims.width;canvas.height=dims.height;
   const context=canvas.getContext("2d");if(!context)throw Error("Image encoding unavailable");
   context.imageSmoothingEnabled=true;context.imageSmoothingQuality="high";
   context.drawImage(image,0,0,dims.width,dims.height);
   let smallest:Blob|null=null;
   for(const quality of [0.72,0.55,0.40]){
    const blob=await encode(canvas,quality);
    if(!smallest||blob.size<smallest.size)smallest=blob;
    if(blob.size<=ROOM_PHOTO_TARGET_BYTES)return {blob,...dims};
    if(blob.type!=="image/webp")break; // PNG fallback preserves transparency; downscale instead.
   }
   if(smallest&&smallest.size<=ROOM_PHOTO_MAX_BYTES)return {blob:smallest,...dims};
   edge=Math.floor(edge*0.72);
  }
  throw Error("Could not create a sufficiently small photo");
 }finally{canvas.width=1;canvas.height=1;image.src="";}
}
