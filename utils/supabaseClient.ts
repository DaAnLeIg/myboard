import { createClient } from "@supabase/supabase-js";

/** Должны совпадать с проектом в dashboard Supabase (Anon / public). */
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error("Missing Supabase environment variables.");
}

// Один инстанс на `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
// 403 при корректном id чаще из‑за RLS, чем из‑за «не той» anon_key — сначала проверь политики для `drawings`.
const clientFetch: typeof fetch = async (input, init) => {
  const headers = new Headers(init?.headers ?? {});
  if (typeof window !== "undefined") {
    const ownerToken = localStorage.getItem("myboard_owner_token");
    if (ownerToken) {
      headers.set("x-owner-token", ownerToken);
    }
  }
  return fetch(input, { ...init, headers });
};

const connect = () => createClient(supabaseUrl, supabaseAnonKey, {
  global: { fetch: clientFetch },
});

// Do not initialize auth, storage or realtime while a local notebook is open.
let client: ReturnType<typeof connect> | undefined;
let allowed=false;
export function allowOnline(){allowed=true;}
export const supabase = new Proxy({} as ReturnType<typeof connect>,{
  get(_target,key){
    if(!allowed) throw new Error("Online access is off");
    const active=client??=connect();
    const value=Reflect.get(active,key,active);
    return typeof value==="function"?value.bind(active):value;
  }
});
