import {describe,it,expect,vi} from "vitest";
import {resolveSavedRoom} from "../utils/savedRoomAccess";
describe("saved private rooms",()=>{
 it("reopens the same room and keeps its invitations",async()=>{const readRoom=vi.fn(async()=>({role:"owner" as const}));expect(await resolveSavedRoom({readRoom},"original",null,true)).toBe("original");expect(readRoom).toHaveBeenCalledWith("original");});
 it("uses an existing recovered room",async()=>{const readRoom=vi.fn(async()=>({role:"owner" as const}));expect(await resolveSavedRoom({readRoom},"original","mapped",false)).toBe("mapped");});
 it("never duplicates a known private room after denial",async()=>{const readRoom=vi.fn().mockRejectedValue({code:"42501"});await expect(resolveSavedRoom({readRoom},"original",null,true)).rejects.toEqual({code:"42501"});await expect(resolveSavedRoom({readRoom},"original","mapped",false)).rejects.toEqual({code:"42501"});});
 it("only offers a new copy for an unmarked denied draft",async()=>{const readRoom=vi.fn().mockRejectedValue({code:"42501"});expect(await resolveSavedRoom({readRoom},"original",null,false)).toBeNull();});
 it("never creates a duplicate on a network error or guest access",async()=>{await expect(resolveSavedRoom({readRoom:vi.fn().mockRejectedValue(new Error("network"))},"original",null,false)).rejects.toThrow("network");await expect(resolveSavedRoom({readRoom:async()=>({role:"viewer"})},"original",null,false)).rejects.toThrow("owner");});
});
