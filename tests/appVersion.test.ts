import {describe,it,expect,vi} from "vitest";
import {APP_BUILD_ID,checkAppVersion} from "../utils/appVersion";
describe("app updates",()=>{
  it("checks the uncached build identifier and distinguishes an available update",async()=>{
    const f=vi.fn().mockResolvedValue(Response.json({buildId:APP_BUILD_ID}));
    expect(await checkAppVersion(f)).toBe("current");
    expect(f).toHaveBeenCalledWith("/api/version",expect.objectContaining({cache:"no-store"}));
    f.mockResolvedValue(Response.json({buildId:APP_BUILD_ID+"-new"}));
    expect(await checkAppVersion(f)).toBe("available");
  });
  it("rejects invalid or failed responses",async()=>{
    await expect(checkAppVersion(vi.fn().mockResolvedValue(Response.json({buildId:""})))).rejects.toThrow();
    await expect(checkAppVersion(vi.fn().mockResolvedValue(new Response("",{status:503})))).rejects.toThrow();
  });
});
