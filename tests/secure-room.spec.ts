import {test,expect,type BrowserContext} from "@playwright/test";
import {randomUUID} from "node:crypto";
import sharp from "sharp";
type Role="owner"|"viewer"|"editor"|"outsider";
type Item={id:string;layer:string;payload:Record<string,unknown>|null;revision:number;deleted:boolean};
test.describe("private room browser contract (isolated mock transport)",()=>{
 test.skip(process.env.NEXT_PUBLIC_MYBOARD_SECURE_ROOMS!=="1","Requires private-mode build");
 test("owner saves, invited viewer reads, outsider and revoked editor are denied",async({browser})=>{
  test.setTimeout(90000);
  const room=randomUUID(),invite=randomUUID(),secret="a".repeat(64),editSecret="b".repeat(64);
  const records=new Map<string,Item>();let revoked=false,joinedViewer=false,joinedEditor=false,legacyCalls=0;
  const contexts:BrowserContext[]=[];
  let copyAllowed=false,accepted=false;
  const media=new Map<string,{bytes:Buffer;type:string}>();let viewerDownloads=0;const proposalId=randomUUID();
  const proposal={format:"myboard",version:1,name:"Guest proposal",snapshot:{canvasWidth:640,canvasHeight:840,savedAt:new Date().toISOString(),imgLayer:{objects:[]},textLayer:{objects:[]},drawLayer:{objects:[{type:"rect",left:15,top:15,width:50,height:30,fill:"red"}]}}};
  async function client(who:Role){
   const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:"en-US"});
   contexts.push(ctx);const actor=randomUUID();
   const sessionUser={id:actor,aud:"authenticated",role:"authenticated",app_metadata:{provider:"anonymous"},user_metadata:{},created_at:new Date().toISOString(),is_anonymous:true};
   const jwt=[{alg:"HS256",typ:"JWT"},{sub:actor,role:"authenticated",aud:"authenticated",exp:Math.floor(Date.now()/1000)+3600}].map(x=>Buffer.from(JSON.stringify(x)).toString("base64url")).join(".")+".test";
   await ctx.route("https://example.supabase.co/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    const reply=(body:unknown,status=200)=>route.fulfill({status,json:body,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET, POST, OPTIONS"}});
    if(req.method()==="OPTIONS")return reply({});
    if(path.endsWith("/auth/v1/signup")||path.endsWith("/auth/v1/token"))return reply({access_token:jwt,token_type:"bearer",expires_in:3600,refresh_token:"mock",user:sessionUser});
    if(path.endsWith("/auth/v1/user"))return reply(sessionUser);
    const storageMatch=/\/storage\/v1\/object\/(?:authenticated\/)?myboard-room-media\/(.+)$/.exec(path);
    if(storageMatch){
     const key=storageMatch[1];if(!key.startsWith(room+"/")||who==="outsider"||who==="editor"&&(!joinedEditor||revoked)||who==="viewer"&&!joinedViewer)return reply({message:"Denied"},403);
     if(req.method()==="POST"&&who==="owner"){
      const raw=req.postDataBuffer();if(!raw)throw Error("Missing test upload");const type=req.headers()["content-type"]??"";
      let bytes=raw,mime=type;
      if(type.includes("multipart/form-data")){
       const form=await new Response(new Uint8Array(raw),{headers:{"content-type":type}}).formData();
       const file=Array.from(form.values()).find(v=>typeof v!=="string");if(!file||typeof file==="string")throw Error("Missing photo");bytes=Buffer.from(await file.arrayBuffer());mime=file.type;
      }
      media.set(key,{bytes,type:mime});return reply({Key:"myboard-room-media/"+key});
     }
     if(req.method()==="GET"){
      if(who==="viewer"&&++viewerDownloads===1)return reply({message:"Temporary media failure"},503);
      const item=media.get(key);if(!item)return reply({message:"Missing"},404);
      return route.fulfill({status:200,body:item.bytes,contentType:item.type,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"*"}});
     }
     return reply({message:"Denied"},403);
    }
    if(!path.includes("/rest/v1/rpc/")){legacyCalls++;return reply({code:"42501",message:"Unexpected legacy path"},403);}
    const fn=path.split("/").at(-1),args=req.postDataJSON()??{};
    const denial=()=>reply({code:"42501",message:"Room access denied",details:null,hint:null},403);
    if(fn==="mb_create_room")return who==="owner"?reply(room):denial();
    if(args.p_room!==room)return denial();
    if(fn==="mb_join_room"){
     if(who==="viewer"&&args.p_token===secret){joinedViewer=true;return reply("viewer");}
     if(who==="editor"&&args.p_token===editSecret){joinedEditor=true;return reply("editor");}
     return denial();
    }
    if(who==="outsider"||(who==="viewer"&&!joinedViewer)||(who==="editor"&&(!joinedEditor||revoked)))return denial();
    if(fn==="mb_workroom"){
     const action=args.p_action,d=args.p_data??{};
     if(action==="pulse")return reply({copyAllowed:who==="owner"||copyAllowed,ownerOnline:true,guestCount:joinedViewer?1:0});
     if(action==="copy_permission")return reply(who==="owner"||copyAllowed);
     if(action==="copy_setting")return who==="owner"?reply(copyAllowed):denial();
     if(action==="set_copy"&&who==="owner"){copyAllowed=d.allowed;return reply(copyAllowed);}
     if(action==="list")return reply(accepted?[]:[{id:proposalId,name:"Guest proposal",createdAt:new Date().toISOString(),mine:who==="viewer"}]);
     if(action==="view"&&d.id===proposalId&&!accepted)return reply(proposal);
     if(action==="accept"&&who==="owner"&&d.id===proposalId&&!accepted){for(const item of d.objects)records.set(item.id,{...item,revision:1,deleted:false});accepted=true;return reply(true);}
     return denial();
    }
    if(fn==="mb_read_room")return reply({role:who,objects:[...records.values()]});
    if((fn==="mb_make_invite"||fn==="mb_make_named_invite")&&who==="owner")return reply({inviteId:invite,token:secret});
    if(fn==="mb_list_invites"&&who==="owner")return reply([]);
    if(fn==="mb_write_object"&&who!=="viewer"){
     const revision=(records.get(args.p_id)?.revision??0)+1;
     records.set(args.p_id,{id:args.p_id,layer:args.p_layer,payload:args.p_payload,revision,deleted:args.p_delete});
     return reply(revision);
    }
    return denial();
   });
   const page=await ctx.newPage();page.setDefaultTimeout(10000);page.on("pageerror",e=>console.error(who,e.message));return page;
  }
  try{
   const owner=await client("owner");
   await owner.goto("/");await expect(owner).toHaveURL(new RegExp("room="+room));
   await expect(owner.locator("canvas.upper-canvas")).toHaveCount(3);
   // Mobile document width is 640 logical units and zoom is local CSS only.
   const dimensions=()=>owner.locator("canvas.lower-canvas").first().evaluate(el=>{
    const c=el as HTMLCanvasElement;return {logical:c.width,visible:c.getBoundingClientRect().width,rect:c.getBoundingClientRect().toJSON()};
   });
   await expect.poll(async()=>{const d=await dimensions();return Math.round(d.logical/(await owner.evaluate(()=>devicePixelRatio)));}).toBe(640);
   const before=await dimensions();
   const session=await owner.context().newCDPSession(owner);
   const x=before.rect.left+before.visible/2,y=before.rect.top+120;
   const point=(dx:number,id:number)=>({x:x+dx,y,id});
   await session.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[point(-35,1)]});
   await session.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[point(-35,1),point(35,2)]});
   await session.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[point(-64,1),point(64,2)]});
   await session.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
   await expect.poll(async()=>Math.round((await dimensions()).visible/before.visible*100)).toBeGreaterThan(160);
   expect((await dimensions()).logical).toBe(before.logical);
   // No drawing object may be created by the gesture.
   await owner.waitForTimeout(400);
   expect(records.size).toBe(0);
   await session.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[point(-64,1),point(64,2)]});
   await session.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[point(-35,1),point(35,2)]});
   await session.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
   await expect.poll(async()=>Math.round((await dimensions()).visible/before.visible*100)).toBeGreaterThan(95);
   await expect.poll(async()=>Math.round((await dimensions()).visible/before.visible*100)).toBeLessThan(105);
   await session.detach();
   await owner.getByRole("button",{name:"Insert new text",exact:true}).click();
   await expect.poll(()=>owner.evaluate(()=>document.activeElement?.tagName)).toBe("TEXTAREA");
   await owner.keyboard.insertText("Private browser QA");
   await expect.poll(()=>[...records.values()].some(r=>String(r.payload?.text).includes("Private browser QA"))).toBe(true);
   const visibleText=async(p:typeof owner)=>p.locator("canvas.lower-canvas").nth(1).evaluate(el=>{
    const c=el as HTMLCanvasElement,ctx=c.getContext("2d")!;
    if(!c.width||!c.height)return false;
    const pixels=ctx.getImageData(0,0,c.width,c.height).data;
    for(let k=0;k<pixels.length;k+=4)if(pixels[k+3]>100&&pixels[k]<100&&pixels[k+1]<100&&pixels[k+2]<100)return true;
    return false;
   });
   console.log('Reloading owner',records.size);await owner.reload({waitUntil:'domcontentloaded'});await expect(owner.locator("canvas.upper-canvas")).toHaveCount(3);
   await owner.getByRole("button",{name:"Continue",exact:true}).click();
   await expect.poll(()=>visibleText(owner)).toBe(true);
   const viewer=await client("viewer");
   await viewer.goto("/room/"+room+"#inviteToken="+secret);
   await expect(viewer.locator("canvas.upper-canvas")).toHaveCount(3);
   await expect(viewer).toHaveURL(new RegExp("/\\?room="+room+"$"));
   await expect(viewer.getByTestId("read-only-board")).toHaveCount(1);
   await expect(viewer.getByRole("toolbar")).toHaveCount(0);
   await expect.poll(()=>visibleText(viewer)).toBe(true);
   // Synthetic noisy photo, never a user's personal file. Only the derivative is uploaded.
   const pixels=Buffer.alloc(1600*1000*3);let seed=17;
   for(let i=0;i<pixels.length;i+=3){seed=(Math.imul(seed,1664525)+1013904223)>>>0;pixels[i]=160+(seed&95);pixels[i+1]=(seed>>>8)&63;pixels[i+2]=(seed>>>16)&63;}
   const png=await sharp(pixels,{raw:{width:1600,height:1000,channels:3}}).png().toBuffer();
   expect(png.length).toBeGreaterThan(180*1024);
   await owner.locator('input[type=file][accept="image/*"]').setInputFiles({name:"synthetic.png",mimeType:"image/png",buffer:png});
   await expect.poll(()=>media.size).toBe(1);
   await expect.poll(()=>[...records.values()].some(r=>r.layer==="img"&&!r.deleted)).toBe(true);
   const stored=[...media.values()][0];expect(stored.bytes.length).toBeLessThanOrEqual(180*1024);
   const meta=await sharp(stored.bytes).metadata();expect(Math.max(meta.width??0,meta.height??0)).toBeLessThanOrEqual(1280);
   const photo=[...records.values()].find(r=>r.layer==="img")!;expect(photo.payload?.src).toBeUndefined();
   // The first image leaves 5 mm on both sides and 10 mm above, at any zoom.
   const boardAfterPhoto=await dimensions();
   expect(boardAfterPhoto.logical).toBe(before.logical);
   const logicalWidth=before.logical/(await owner.evaluate(()=>devicePixelRatio));
   const left=Number(photo.payload?.left);
   expect(left).toBeCloseTo(logicalWidth*5/210,2);
   expect(Number(photo.payload?.top)).toBeCloseTo(logicalWidth*10/210,2);
   expect(left+Number(meta.width)*Number(photo.payload?.scaleX)).toBeCloseTo(logicalWidth-left,1);
   const visiblePhoto=async(p:typeof viewer)=>p.locator("canvas.lower-canvas").first().evaluate(el=>{
    const c=el as HTMLCanvasElement,ctx=c.getContext("2d")!;const a=ctx.getImageData(0,0,c.width,c.height).data;
    for(let i=0;i<a.length;i+=4)if(a[i]>150&&a[i+1]<100&&a[i+2]<100&&a[i+3]>200)return true;return false;
   });
   await expect.poll(()=>visiblePhoto(owner)).toBe(true);
   await expect.poll(()=>visiblePhoto(viewer),{timeout:15000}).toBe(true);expect(viewerDownloads).toBe(2);
   // A partial erasure reveals the white canvas below the red photo and is replicated, without deleting the photo.
   const photoPixel=async(page:typeof owner,x:number,y:number)=>page.locator("canvas.lower-canvas").first().evaluate((el,point)=>{
    const c=el as HTMLCanvasElement;const dpr=devicePixelRatio;
    const [r,g,b,a]=c.getContext("2d")!.getImageData(Math.round(point.x*dpr),Math.round(point.y*dpr),1,1).data;
    if(a>240&&r>235&&g>235&&b>235)return "paper";
    if(a>240&&r>120&&g<115&&b<115&&r-g>55)return "red";
    return [r,g,b,a].join(",");
   },{x,y});
   const at=async(page:typeof owner,x:number,y:number)=>{
    // Map the current backing store, including touch zoom.
    const pt=await page.locator("canvas.lower-canvas").first().evaluate((el,p)=>{
      const c=el as HTMLCanvasElement,r=c.getBoundingClientRect();
      return {x:r.x+p.x*r.width*devicePixelRatio/c.width,y:r.y+p.y*r.height*devicePixelRatio/c.height};
    },{x,y});
    await page.touchscreen.tap(pt.x,pt.y);
   };
   await expect.poll(()=>photoPixel(owner,180,200)).toBe("red");
   await owner.getByRole("button",{name:"Eraser",exact:true}).click();
   console.log('Tap eraser');await at(owner,180,200);
   await expect.poll(()=>typeof records.get(photo.id)?.payload?.mbEraseMask).toBe("string");
   await expect.poll(()=>photoPixel(owner,180,200)).toBe("paper");
   await expect.poll(()=>photoPixel(viewer,180,200)).toBe("paper");
   expect(await photoPixel(owner,220,200)).toBe("red");
   expect(await photoPixel(viewer,220,200)).toBe("red");
   await owner.getByRole("button",{name:/^Undo/}).filter({visible:true}).first().click();
   await expect.poll(()=>photoPixel(owner,180,200)).toBe("red");
   await expect.poll(()=>photoPixel(viewer,180,200)).toBe("red");
   await owner.keyboard.press("Control+Shift+z");
   await expect.poll(()=>photoPixel(viewer,180,200)).toBe("paper");
   console.log('Reloading owner',records.size);await owner.reload({waitUntil:'domcontentloaded'});await expect(owner.locator("canvas.upper-canvas")).toHaveCount(3);
   await owner.getByRole("button",{name:"Continue",exact:true}).click();
   await expect.poll(()=>photoPixel(owner,180,200)).toBe("paper");
   await expect.poll(()=>photoPixel(owner,220,200)).toBe("red");
   // The separate trash tool removes the entire image on contact.
   await owner.getByRole("button",{name:"Image remove mode",exact:true}).click();
   console.log('Tap trash');await at(owner,220,200);
   await expect.poll(()=>records.get(photo.id)?.deleted).toBe(true);
   await expect.poll(()=>visiblePhoto(viewer)).toBe(false);
   await owner.getByRole("button",{name:"Image remove mode",exact:true}).click();
   await viewer.waitForTimeout(1000);expect(viewerDownloads).toBe(2);
   // A guest who has not been granted copy permission has no persistent board snapshot.
   expect(await viewer.evaluate(async()=>{const dbs=await indexedDB.databases();return dbs.some(d=>d.name==="myboard-local");})).toBe(false);
   // Owner grants copy without giving the viewer editing rights.
   const participants=(p:typeof owner)=>p.getByRole("button",{name:/Users online: /}).filter({visible:true}).first();
   console.log('Checking participant permissions');await participants(owner).click();
   // Intercept both external composers. No real messages leave the test context.
   await owner.context().route(/^https:\/\/(www\.facebook\.com|mail\.google\.com)\//,route=>route.fulfill({status:200,contentType:"text/html",body:"<title>Mock composer</title>"}));
   for(const channel of ["Facebook","Email"]){
     const popup=owner.waitForEvent("popup");
     await owner.getByRole("button",{name:channel,exact:true}).click();
     const compose=await popup;
     await expect(compose).toHaveURL(channel==="Facebook"?/^https:\/\/www\.facebook\.com\/messages\/$/:/^https:\/\/mail\.google\.com\/mail\//);
     if(channel==="Email")expect(new URL(compose.url()).searchParams.get("body")).toContain("#inviteToken="+secret);
     else expect(compose.url()).not.toContain(secret);
     await expect(owner.getByTestId("invited-user")).toHaveCount(0);
     await expect(owner.getByTestId("invite-compose")).toBeVisible();
     await compose.close();
   }
   const grant=owner.getByRole("checkbox",{name:"Allow guests to save and copy"});
   await expect(grant).toBeEnabled();await grant.click();
   await expect.poll(()=>copyAllowed).toBe(true);await expect(grant).toBeChecked();
   await participants(owner).click();
   const more=viewer.getByRole("button",{name:"More: share, privacy, save, download"}).filter({visible:true}).first();
   await more.click();await expect(viewer.getByRole("button",{name:"Save a personal copy"})).toBeVisible({timeout:10000});
   await more.click();
   await participants(viewer).click();await viewer.getByRole("button",{name:"Shared work proposals"}).click();
   await viewer.getByRole("button",{name:"View",exact:true}).click();
   await expect(viewer.getByRole("button",{name:"Add to shared board"})).toHaveCount(0);
   await viewer.getByRole("button",{name:"Close",exact:true}).click();
   await participants(owner).click();await owner.getByRole("button",{name:"Shared work proposals"}).click();
   await owner.getByRole("button",{name:"View",exact:true}).click();
   owner.once("dialog",d=>void d.accept());await owner.getByRole("button",{name:"Add to shared board"}).click();
   await expect.poll(()=>accepted).toBe(true);
   await expect(owner.getByText("File added to the shared board.")).toBeVisible();
   await owner.getByRole("button",{name:"Close",exact:true}).click();
   await participants(owner).click();await expect(owner.getByRole("checkbox",{name:"Allow guests to save and copy"})).toBeChecked();await owner.getByRole("checkbox",{name:"Allow guests to save and copy"}).click();
   await expect.poll(()=>copyAllowed).toBe(false);
   const editor=await client("editor");
   await editor.goto("/room/"+room+"#inviteToken="+editSecret);
   await expect(editor.getByRole("toolbar")).toHaveCount(1);
   revoked=true;
   await expect(editor.getByRole("alert").filter({hasText:"Room access unavailable"})).toContainText("Room access unavailable",{timeout:10000});
   await expect(editor.locator("canvas.upper-canvas")).toHaveCount(0);
   const outsider=await client("outsider");
   await outsider.goto("/?room="+room+"&access=owner");
   await expect(outsider.getByRole("alert").filter({hasText:"Room access unavailable"})).toContainText("Room access unavailable");
   expect(legacyCalls).toBe(0);
  }finally{await Promise.all(contexts.map(c=>c.close()));}
 });
});
