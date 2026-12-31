import { APP_BUILD_ID } from "../../../../utils/appVersion";
export const dynamic="force-dynamic";
export function GET(){
  return Response.json({buildId:APP_BUILD_ID},{headers:{"Cache-Control":"no-store, no-cache, must-revalidate","CDN-Cache-Control":"no-store","Vercel-CDN-Cache-Control":"no-store"}});
}
