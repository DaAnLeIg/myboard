import {test,expect,type BrowserContext} from "@playwright/test";
import {randomUUID} from "node:crypto";
type Role="owner"|"viewer"|"editor"|"outsider";
type Item={id:string;layer:string;payload:Record<string,unknown>|null;revision:number;deleted:boolean};
test.describe("private room browser contract (isolated mock transport)",()=>{
 test.skip(process.env.NEXT_PUBLIC_MYBOARD_SECURE_ROOMS!=="1","Requires private-mode build");
 test("owner saves, invited viewer reads, outsider and revoked editor are denied",async({browser})=>{
  const room=randomUUID(),invite=randomUUID(),secret="a".repeat(64),editSecret="b".repeat(64);
  const records=new Map<string,Item>();let revoked=false,joinedViewer=false,joinedEditor=false,legacyCalls=0;
  const contexts:BrowserContext[]=[];
  let copyAllowed=false,accepted=false;const proposalId=randomUUID();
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
    if(fn==="mb_make_invite"&&who==="owner")return reply({inviteId:invite,token:secret});
    if(fn==="mb_list_invites"&&who==="owner")return reply([]);
    if(fn==="mb_write_object"&&who!=="viewer"){
     const revision=(records.get(args.p_id)?.revision??0)+1;
     records.set(args.p_id,{id:args.p_id,layer:args.p_layer,payload:args.p_payload,revision,deleted:args.p_delete});
     return reply(revision);
    }
    return denial();
   });
   const page=await ctx.newPage();return page;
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
   await owner.reload();await expect(owner.locator("canvas.upper-canvas")).toHaveCount(3);
   await expect.poll(()=>visibleText(owner)).toBe(true);
   const viewer=await client("viewer");
   await viewer.goto("/room/"+room+"#inviteToken="+secret);
   await expect(viewer.locator("canvas.upper-canvas")).toHaveCount(3);
   await expect(viewer).toHaveURL(new RegExp("/\\?room="+room+"$"));
   await expect(viewer.getByTestId("read-only-board")).toHaveCount(1);
   await expect(viewer.getByRole("toolbar")).toHaveCount(0);
   await expect.poll(()=>visibleText(viewer)).toBe(true);
   // Owner grants copy without giving the viewer editing rights.
   const participants=(p:typeof owner)=>p.getByRole("button",{name:/Users online: /}).filter({visible:true}).first();
   await participants(owner).click();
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
