import { test, expect } from "@playwright/test";
test("mobile invitation opens the original room on MyBoard", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/125.0 Mobile Safari/537.36" });
  const page = await context.newPage();
  await page.route("https://example.supabase.co/**", route => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.goto("/room/76de590c-8fe3-4a5a-bf9b-de1c95af3067");
  await expect(page).toHaveURL(/\?room=76de590c-8fe3-4a5a-bf9b-de1c95af3067/);
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  await context.close();
});
test("independent home visits generate distinct room identifiers", async ({ browser }) => {
  const a = await browser.newPage(), b = await browser.newPage();
  await Promise.all([a.goto("/"), b.goto("/")]);
  await expect(a).toHaveURL(/\?room=[\da-f-]{36}/);
  await expect(b).toHaveURL(/\?room=[\da-f-]{36}/);
  expect(new URL(a.url()).searchParams.get("room")).not.toBe(new URL(b.url()).searchParams.get("room"));
  await a.close(); await b.close();
});

test("app share dialog generates an app QR locally", async ({ page }) => {
  await page.route("https://example.supabase.co/**", route => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.goto("/");
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  await page.getByRole("button", { name: "More: share, privacy, save, download" }).click();
  await page.getByRole("menuitem", { name: "Share", exact: true }).click();
  await page.getByRole("button", { name: "App QR code" }).click();
  await expect(page.getByRole("img", { name: "App QR code" })).toHaveAttribute("src", /^data:image\/png;base64,/);
});
test("editable project import opens a separate local room", async ({ page }) => {
  await page.route("https://example.supabase.co/**", route => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.goto("/");
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  const original = new URL(page.url()).searchParams.get("room");
  const data = { format: "myboard", version: 1, name: "QA import", snapshot: {
    canvasWidth: 653, canvasHeight: 800, imgLayer: { objects: [] }, textLayer: { objects: [] },
    drawLayer: { objects: [{ type: "Path", path: [["M", 40, 50], ["L", 350, 500]], stroke: "#FF0000", strokeWidth: 6, fill: "transparent" }] },
  }};
  page.on("dialog", dialog => dialog.accept());
  await page.locator('input[accept=".myboard,application/json"]').setInputFiles({
    name: "test.myboard", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)),
  });
  await expect.poll(() => new URL(page.url()).searchParams.get("room")).not.toBe(original);
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  // The new room persists on reload.
  const newRoom = new URL(page.url()).searchParams.get("room");
  await page.reload();
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  expect(new URL(page.url()).searchParams.get("room")).toBe(newRoom);
});

test("mobile text starts inside the board, wraps and document pan scrolls only the viewport", async ({ browser }) => {
  const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const page = await context.newPage();
  await page.route("https://example.supabase.co/**", route => route.fulfill({status:200,contentType:"application/json",body:"[]"}));
  await page.goto("/");
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  await page.getByRole("button",{name:"Insert new text",exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>document.activeElement?.tagName)).toBe("TEXTAREA");
  await page.keyboard.insertText(Array.from({length:50},(_,i)=>String(i+1)).join(" "));
  const textCanvas=page.locator("canvas.lower-canvas").nth(1);
  await expect.poll(()=>textCanvas.evaluate(el=>{
    const c=el as HTMLCanvasElement,ctx=c.getContext("2d")!,pixels=ctx.getImageData(0,0,c.width,c.height).data;
    let top=c.height,bottom=-1,left=c.width;
    for(let y=0;y<c.height;y++) for(let x=0;x<c.width;x++){const k=(y*c.width+x)*4;if(pixels[k+3]>100&&pixels[k]<100&&pixels[k+1]<100&&pixels[k+2]<100){top=Math.min(top,y);bottom=Math.max(bottom,y);left=Math.min(left,x);}}
    return left>0 && bottom-top>20;
  })).toBe(true);
  // Import a deliberately wider and taller document so both pan axes have content.
  const originalRoom=new URL(page.url()).searchParams.get("room");
  page.on("dialog",dialog=>dialog.accept());
  const data={format:"myboard",version:1,name:"Pan QA",snapshot:{
    canvasWidth:960,canvasHeight:1600,imgLayer:{objects:[]},textLayer:{objects:[]},
    drawLayer:{objects:[{type:"Path",path:[["M",40,50],["L",900,1500]],stroke:"#0000ff",strokeWidth:3,fill:"transparent"}]}
  }};
  await page.locator('input[accept=".myboard,application/json"]').setInputFiles({
    name:"pan.myboard",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(data))
  });
  await expect.poll(()=>new URL(page.url()).searchParams.get("room")).not.toBe(originalRoom);
  const vp=page.locator("[data-myboard-viewport]");
  await expect.poll(()=>vp.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeGreaterThan(100);
  await page.getByRole("button",{name:"Pan document",exact:true}).click();
  const surface=page.getByTestId("document-pan-surface");
  await expect(surface).toBeVisible();
  const bounds=await surface.boundingBox();
  if(!bounds)throw new Error("No pan surface");
  const viewport=page.locator("[data-myboard-viewport]");
  await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height*.7);
  await page.mouse.down();
  await page.mouse.move(bounds.x+bounds.width*.15,bounds.y+bounds.height*.25,{steps:8});
  await page.mouse.up();
  await expect.poll(()=>viewport.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await expect.poll(()=>viewport.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0);
  expect(await page.evaluate(()=>window.scrollX)).toBe(0);
  await page.getByRole("button",{name:"Pan document",exact:true}).click();
  await expect(surface).toHaveCount(0);
  await context.close();
});

test("floating toolbar keeps shape selection and long press T selects typography without creating a block", async ({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:"en-US"});
  const page=await context.newPage();
  await page.route("https://example.supabase.co/**",route=>route.fulfill({status:200,contentType:"application/json",body:"[]"}));
  await page.goto("/");
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  const toolbar=page.getByRole("toolbar");
  await expect(toolbar.getByRole("button",{name:"Pencil",exact:true})).toHaveCount(1);
  await page.getByRole("button",{name:"2D shapes",exact:true}).click();
  await page.getByRole("button",{name:"Wave",exact:true}).click();
  const widthGroup=toolbar.getByRole("group",{name:/width/i});
  await expect(widthGroup.locator("button").first()).toHaveAttribute("aria-pressed","true");
  const heights=await widthGroup.locator("button span").evaluateAll(els=>els.map(el=>parseFloat(getComputedStyle(el).height)));
  expect(heights[0]).toBeLessThan(heights[1]);
  expect(heights[1]).toBeLessThan(heights[2]);
  await toolbar.getByRole("group",{name:/color/i}).getByRole("button").nth(3).click();
  await page.getByRole("button",{name:"2D shapes",exact:true}).click();
  await expect(page.getByRole("button",{name:"Wave",exact:true})).toHaveAttribute("aria-pressed","true");
  await page.keyboard.press("Escape");
  const textButton=toolbar.getByRole("button",{name:"Insert new text",exact:true});
  const bounds=await textButton.boundingBox();
  if(!bounds)throw new Error("No text button");
  await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
  await page.mouse.down();
  await expect(page.getByRole("button",{name:"Verdana",exact:true})).toBeVisible();
  await page.mouse.up();
  await expect(page.locator("textarea")).toHaveCount(0);
  await page.getByRole("button",{name:"Verdana",exact:true}).click();
  await expect(page.getByRole("button",{name:"Verdana",exact:true})).toHaveAttribute("aria-pressed","true");
  await page.keyboard.press("Escape");
  await textButton.click();
  await expect.poll(()=>page.evaluate(()=>document.activeElement?.tagName)).toBe("TEXTAREA");
  await page.keyboard.insertText("Typography QA");
  await context.close();
});

test("mobile language picker stays visible, translates navigation and privacy, and persists",async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:"en-US"});
  const page=await context.newPage();
  await page.route("https://example.supabase.co/**",route=>route.fulfill({status:200,contentType:"application/json",body:"[]"}));
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang","en");
  await page.getByRole("button",{name:"Language",exact:true}).click();
  await expect(page.getByRole("listbox")).toBeVisible();
  for(const label of ["English","עברית","Русский","العربية","简体中文","日本語","Čeština","Español (Argentina)"])await expect(page.getByRole("option",{name:label,exact:true})).toBeVisible();
  await page.getByRole("option",{name:"简体中文",exact:true}).click();
  await expect(page.locator("html")).toHaveAttribute("lang","zh-CN");
  await page.getByRole("button",{name:"更多：分享、隐私、保存、下载",exact:true}).click();
  await page.getByRole("menuitem",{name:"隐私政策",exact:true}).click();
  await expect(page.getByRole("heading",{name:"隐私政策",exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading",{name:"隐私政策",exact:true})).toBeVisible();
  await page.getByRole("link",{name:"← 返回画板",exact:true}).click();
  await page.getByRole("button",{name:"语言",exact:true}).click();
  await page.getByRole("option",{name:"עברית",exact:true}).click();
  await expect(page.locator("html")).toHaveAttribute("dir","rtl");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang","he");
  await context.close();
});

test("participant counter offers invitation channels and separates viewer, editor, owner controls",async({browser})=>{
  const owner=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:"en-US"});
  const page=await owner.newPage();
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async(s:string)=>sessionStorage.setItem("qa-invite",s)}});
    window.open=((url?:string|URL)=>{sessionStorage.setItem("qa-open",String(url));return null;}) as typeof window.open;
  });
  await page.route("https://example.supabase.co/**",route=>route.fulfill({status:200,contentType:"application/json",body:"[]"}));
  await page.goto("/");
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  await page.getByRole("button",{name:/Users online:/}).click();
  const dialog=page.getByRole("dialog");
  await expect(dialog.getByText("Invite users",{exact:true})).toBeVisible();
  for(const channel of ["WhatsApp","Instagram","Facebook","Email","Telegram"])await expect(dialog.getByRole("button",{name:channel,exact:true})).toBeVisible();
  await expect(dialog.getByRole("region",{name:"Invited users"})).toBeVisible();
  await dialog.getByRole("textbox",{name:"Recipient name (optional)"}).fill("Viewer QA");
  await dialog.getByRole("radio",{name:"View only"}).check();
  await dialog.getByRole("region",{name:"Invite users",exact:true}).getByRole("button",{name:"Copy link",exact:true}).click();
  const viewerUrl=await page.evaluate(()=>sessionStorage.getItem("qa-invite"));
  expect(viewerUrl).toMatch(/\/room\/[\da-f-]+\?access=viewer&invite=[\da-f-]+$/);
  await expect(dialog.getByTestId("pending-link").filter({hasText:"Viewer QA"})).toHaveAttribute("data-invite-status","pending");
  await dialog.getByRole("button",{name:"WhatsApp",exact:true}).click();
  expect(await page.evaluate(()=>sessionStorage.getItem("qa-open"))).toContain("https://wa.me/?text=");
  await dialog.getByRole("radio",{name:"Can edit"}).check();
  await dialog.getByRole("region",{name:"Invite users",exact:true}).getByRole("button",{name:"Copy link",exact:true}).click();
  const editorUrl=await page.evaluate(()=>sessionStorage.getItem("qa-invite"));
  expect(editorUrl).toMatch(/\?access=editor&invite=[\da-f-]+$/);
  expect(new URL(editorUrl!).searchParams.get("invite")).not.toBe(new URL(viewerUrl!).searchParams.get("invite"));
  await expect(dialog.getByTestId("pending-link")).toHaveCount(3);
  await expect(dialog.getByTestId("invited-user")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"More: share, privacy, save, download"}).click();
  await expect(page.getByRole("button",{name:"Save to app library: set title"})).toBeVisible();
  for(const [role,url] of [["viewer",viewerUrl],["editor",editorUrl]] as const){
    if(!url)throw Error("Missing invite");
    const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:"en-US"});
    const guest=await ctx.newPage();
    await guest.route("https://example.supabase.co/**",route=>route.fulfill({status:200,contentType:"application/json",body:"[]"}));
    await guest.goto(url);
    await expect(guest).toHaveURL(new RegExp("access="+role));
    expect(new URL(guest.url()).searchParams.get("invite")).toBe(new URL(url).searchParams.get("invite"));
    await expect(guest.locator("canvas.upper-canvas")).toHaveCount(3);
    await expect(guest.getByTestId("read-only-board")).toHaveCount(role==="viewer"?1:0);
    await expect(guest.getByRole("toolbar")).toHaveCount(role==="viewer"?0:1);
    await guest.getByRole("button",{name:/Users online:/}).click();
    await expect(guest.getByRole("dialog").getByText("You joined as a guest.")).toBeVisible();
    await expect(guest.getByRole("button",{name:"WhatsApp",exact:true})).toHaveCount(0);
    await guest.keyboard.press("Escape");
    await guest.getByRole("button",{name:"More: share, privacy, save, download"}).click();
    await expect(guest.getByRole("button",{name:"Save to app library: set title"})).toHaveCount(0);
    await expect(guest.getByText("Only the owner saves the document.",{exact:true})).toBeVisible();
    await ctx.close();
  }
  await owner.close();
});

test("app update menu checks the build and preserves the owner's draft before reloading",async({browser})=>{
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:"en-US",serviceWorkers:"block"});
  const page=await ctx.newPage();
  await page.route("https://example.supabase.co/**",route=>route.fulfill({status:200,contentType:"application/json",body:"[]"}));
  await page.goto("/");
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  const room=new URL(page.url()).searchParams.get("room");
  const v=await page.request.get("/api/version");
  expect(v.ok()).toBe(true);
  expect(v.headers()["cache-control"]).toContain("no-store");
  const {buildId}=await v.json();
  await page.route("**/api/version",route=>route.fulfill({json:{buildId}}));
  await page.getByRole("button",{name:"More: share, privacy, save, download"}).click();
  await page.getByRole("menuitem",{name:"Update app"}).click();
  await expect(page.getByTestId("app-update-status")).toHaveText("You have the latest version.");
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Insert new text",exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>document.activeElement?.tagName)).toBe("TEXTAREA");
  await page.keyboard.insertText("Update recovery QA");
  await page.unroute("**/api/version");
  await page.route("**/api/version",route=>route.fulfill({json:{buildId:buildId+"-new"}}));
  await page.getByRole("button",{name:"More: share, privacy, save, download"}).click();
  page.once("dialog",dialog=>dialog.accept());
  await Promise.all([page.waitForEvent("domcontentloaded"),page.getByRole("menuitem",{name:"Update app"}).click()]);
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  expect(new URL(page.url()).searchParams.get("room")).toBe(room);
  const restored=await page.evaluate(async(id)=>{
    return new Promise<boolean>((resolve,reject)=>{
      const req=indexedDB.open("myboard-local");
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{const db=req.result;const read=db.transaction("canvas_snapshots").objectStore("canvas_snapshots").get("draft:"+id);read.onsuccess=()=>{resolve(JSON.stringify(read.result?.snapshot).includes("Update recovery QA"));db.close();};read.onerror=()=>reject(read.error);};
    });
  },room);
  expect(restored).toBe(true);
  await ctx.close();
});

test("save stays in app library; downloads choose a destination and app sharing is separate",async({browser})=>{
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:"en-US",serviceWorkers:"block"});
  const page=await ctx.newPage();
  await page.route("https://example.supabase.co/**",route=>route.fulfill({status:200,contentType:"application/json",body:"[]"}));
  await page.goto("/");
  await expect(page.locator("canvas.upper-canvas")).toHaveCount(3);
  await page.getByRole("button",{name:"More: share, privacy, save, download"}).click();
  await expect(page.getByRole("menuitem",{name:"Terms of use",exact:true})).toBeVisible();
  await expect(page.getByRole("menuitem",{name:"Save a copy",exact:true})).toHaveCount(0);
  await expect(page.getByRole("menuitem",{name:"Import PDF to annotate",exact:true})).toHaveCount(0);
  await page.getByRole("button",{name:"Save to app library: set title"}).click();
  await page.getByRole("textbox",{name:"Work title"}).fill("Local save QA");
  await page.getByRole("button",{name:"Confirm save",exact:true}).click();
  await expect.poll(()=>page.evaluate(async()=>new Promise<string|undefined>((resolve,reject)=>{
    const room=new URL(location.href).searchParams.get("room"),req=indexedDB.open("myboard-local");
    req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result;const get=db.transaction("canvas_snapshots").objectStore("canvas_snapshots").get("draft:"+room);get.onsuccess=()=>{resolve(get.result?.savedName);db.close();};get.onerror=()=>reject(get.error);};
  }))).toBe("Local save QA");
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"More: share, privacy, save, download"}).click();
  await page.getByRole("menuitem",{name:"Download PNG"}).click();
  const modal=page.getByRole("dialog",{name:"Choose where to save"});
  await expect(modal.getByRole("button",{name:"Device storage"})).toBeVisible();
  await expect(modal.getByRole("combobox",{name:"Cloud storage"})).toBeVisible();
  await modal.getByRole("combobox",{name:"Cloud storage"}).selectOption("Dropbox");
  await expect(modal.getByRole("link",{name:"Open Dropbox"})).toHaveAttribute("href","https://www.dropbox.com/");
  const [download]=await Promise.all([page.waitForEvent("download"),modal.getByRole("button",{name:"Device storage"}).click()]);
  expect(download.suggestedFilename()).toBe("Local save QA.png");
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"More: share, privacy, save, download"}).click();
  await page.getByRole("menuitem",{name:"Share",exact:true}).click();
  const appShare=page.getByRole("dialog",{name:"Share MyBoard"});
  await expect(appShare.getByRole("textbox",{name:"App link"})).toHaveValue("https://myboard-git-myboard-invitations-daanleigs-projects.vercel.app/");
  await expect(appShare.getByRole("button",{name:"PDF",exact:true})).toHaveCount(0);
  for(const name of ["WhatsApp","Telegram","Facebook","Instagram","Email","More sharing options"])await expect(appShare.getByRole("button",{name,exact:true})).toBeVisible();
  await page.evaluate(()=>{window.open=((url?:string|URL)=>{sessionStorage.setItem("app-share-url",String(url));return null;}) as typeof window.open;});
  await appShare.getByRole("button",{name:"WhatsApp",exact:true}).click();
  const target=await page.evaluate(()=>sessionStorage.getItem("app-share-url"));
  expect(decodeURIComponent(target??"")).toContain("https://myboard-git-myboard-invitations-daanleigs-projects.vercel.app/");
  expect(decodeURIComponent(target??"")).not.toMatch(/room=|access=|invite=|\/room\//);
  await ctx.close();
});
