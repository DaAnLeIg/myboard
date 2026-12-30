/** The identifier is compiled into both the browser bundle and server route. */
export const APP_BUILD_ID=process.env.NEXT_PUBLIC_MYBOARD_BUILD_ID||"development";
export async function checkAppVersion(fetcher:typeof fetch=fetch):Promise<"current"|"available">{
  const response=await fetcher("/api/version",{cache:"no-store",headers:{"Accept":"application/json"},signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw new Error("Version check failed");
  const data:unknown=await response.json();
  const build=data&&typeof data==="object"&&"buildId" in data?data.buildId:null;
  if(typeof build!=="string"||!build.trim()||build.length>256)throw new Error("Invalid version response");
  return build===APP_BUILD_ID?"current":"available";
}
export async function refreshAppWorker(){
  if(!("serviceWorker" in navigator))return;
  try{
    const registration=await navigator.serviceWorker.getRegistration();
    if(registration)await Promise.race([registration.update(),new Promise<void>(resolve=>setTimeout(resolve,4000))]);
  }catch{/* A normal network-first navigation can still obtain the newer app. */}
}
