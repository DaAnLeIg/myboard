import type { NextConfig } from "next";
import { execFileSync } from "node:child_process";

function buildIdentifier(){
  // Vercel's deployment hostname is unique to the build, even if a commit is redeployed.
  const deployment=process.env.VERCEL_DEPLOYMENT_ID||process.env.VERCEL_URL||process.env.VERCEL_GIT_COMMIT_SHA;
  if(deployment)return deployment;
  try{return execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim()||"development";}
  catch{return "development";}
}
const nextConfig:NextConfig={
  env:{NEXT_PUBLIC_MYBOARD_BUILD_ID:buildIdentifier()},
  async headers(){
    return [{source:"/sw.js",headers:[{key:"Cache-Control",value:"no-cache, no-store, must-revalidate"}]}];
  },
};
export default nextConfig;
