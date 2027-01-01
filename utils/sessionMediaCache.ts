/** Ephemeral, room-scoped memory cache. No browser disk/cache APIs or public URLs. */
export function createSessionMediaCache(load:(path:string)=>Promise<string>,maxCharacters=12*1024*1024,maxEntries=64){
 const values=new Map<string,string>(),pending=new Map<string,Promise<string>>();
 let size=0,closed=false;
 function forget(path:string){const old=values.get(path);if(old!==undefined){size-=old.length;values.delete(path);}}
 return {
  async get(path:string){
   if(closed)throw Error("Media session closed");
   const prior=values.get(path);
   if(prior!==undefined){values.delete(path);values.set(path,prior);return prior;}
   const running=pending.get(path);if(running)return running;
   const task=load(path).then(value=>{
    if(closed)throw Error("Media session closed");
    if(value.length<=maxCharacters&&maxEntries>0){
     forget(path);values.set(path,value);size+=value.length;
     while(size>maxCharacters||values.size>maxEntries){const first=values.keys().next().value;if(first===undefined)break;forget(first);}
    }
    return value;
   }).finally(()=>{pending.delete(path);});
   pending.set(path,task);return task;
  },
  forget,
  close(){closed=true;values.clear();pending.clear();size=0;},
 };
}
