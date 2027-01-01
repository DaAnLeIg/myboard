import {describe,it,expect,vi} from "vitest";
import {createSessionMediaCache} from "../utils/sessionMediaCache";
describe("temporary private photo cache",()=>{
 it("deduplicates concurrent and repeated reads and clears when leaving",async()=>{
  const loader=vi.fn(async(path:string)=>path+"-data");const cache=createSessionMediaCache(loader);
  expect(await Promise.all([cache.get("a"),cache.get("a")])).toEqual(["a-data","a-data"]);await cache.get("a");expect(loader).toHaveBeenCalledTimes(1);cache.close();await expect(cache.get("a")).rejects.toThrow();
 });
 it("retries failures and bounds retained bytes",async()=>{
  const loader=vi.fn(async(path:string)=>path.repeat(4));loader.mockRejectedValueOnce(Error("offline"));const cache=createSessionMediaCache(loader,5,2);
  await expect(cache.get("a")).rejects.toThrow();expect(await cache.get("a")).toBe("aaaa");await cache.get("b");await cache.get("a");expect(loader).toHaveBeenCalledTimes(4);cache.close();
 });
 it("does not retain a download completed after closing",async()=>{
  let finish:(value:string)=>void=()=>{};const cache=createSessionMediaCache(()=>new Promise<string>(resolve=>{finish=resolve;}));const task=cache.get("a");cache.close();finish("image");await expect(task).rejects.toThrow();
 });
});
