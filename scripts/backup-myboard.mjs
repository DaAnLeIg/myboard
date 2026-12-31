#!/usr/bin/env node
// Operator-only read-only export. Never run in Vercel or GitHub Actions.
// Run from an npm ci checkout: node scripts/backup-myboard.mjs /absolute/private/directory
// Set MYBOARD_BACKUP_KEY in the local process environment, never in a repo or NEXT_PUBLIC_*.
// The output contains private board data. Keep it on an access-controlled encrypted drive.
// This is a data/object export, NOT a full PostgreSQL schema dump or tested restore.
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { mkdir, writeFile, readFile, realpath, rename } from 'node:fs/promises';
import { dirname, resolve, isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = 'nagwrfkfbihdjzxomlfj';
const bucket = 'images';
const pageSize = 100;
const sha256 = b => createHash('sha256').update(b).digest('hex');
const json = v => JSON.stringify(v, null, 2) + '\n';
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v !== null && typeof v === 'object') return Object.fromEntries(
    Object.keys(v).sort().map(k => [k, canonical(v[k])])
  );
  return v;
}
const stable = v => JSON.stringify(canonical(v));
function check(error, label) {
  if (error) throw new Error(label + ' failed (check local credentials, network and API permissions)');
}
async function main() {
  const key = process.env.MYBOARD_BACKUP_KEY;
  if (!key) throw new Error('Set MYBOARD_BACKUP_KEY locally to a server secret or service_role key.');
  if (!process.argv[2] || !isAbsolute(process.argv[2])) throw new Error('An absolute private output directory is required.');
  const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
  const outParent = await realpath(dirname(resolve(process.argv[2])));
  const out = resolve(outParent, process.argv[2].split(/[\\/]/).filter(Boolean).at(-1));
  const rel = relative(root, out);
  if (!rel || (!rel.startsWith('..'+sep) && rel !== '..' && !isAbsolute(rel))) throw new Error('Output must be outside the repository.');
  const client = createClient('https://' + project + '.supabase.co', key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const storage = client.storage.from(bucket);
  async function listObjects() {
    const files = [], visited = new Set(), names = new Set();
    async function walk(prefix) {
      if (visited.has(prefix)) throw new Error('Duplicate storage directory');
      visited.add(prefix);
      for (let offset = 0;; offset += pageSize) {
        const {data, error} = await storage.list(prefix, {
          limit: pageSize, offset, sortBy: {column:'name', order:'asc'}
        });
        check(error, 'Storage listing');
        if (!Array.isArray(data)) throw new Error('Invalid storage listing');
        for (const item of data) {
          if (typeof item.name !== 'string' || !item.name || item.name.includes('/')) throw new Error('Unexpected storage name');
          const path = prefix ? prefix + '/' + item.name : item.name;
          if (!item.id) { await walk(path); continue; }
          if (names.has(path)) throw new Error('Duplicate object in listing');
          names.add(path);
          const bytes = Number(item.metadata?.size);
          if (item.metadata?.size == null || !Number.isSafeInteger(bytes) || bytes < 0) throw new Error('Missing object size');
          files.push({path, id: item.id, bytes, updatedAt: item.updated_at ?? null, metadata: item.metadata});
        }
        if (data.length < pageSize) break;
      }
    }
    await walk('');
    return files.sort((a,b)=> a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  }
  async function rows(table) {
    const all = [];
    let expected;
    for (let offset=0;; offset+=pageSize) {
      const {data,error,count} = await client.from(table).select('*',{count:'exact'}).order('id').range(offset,offset+pageSize-1);
      check(error, 'Database export: '+table);
      if (!Array.isArray(data) || !Number.isInteger(count)) throw new Error('Missing exact row count');
      if (expected === undefined) expected=count;
      if (count !== expected) throw new Error('Database changed during export');
      all.push(...data);
      if (data.length < pageSize) break;
    }
    if (all.length !== expected || new Set(all.map(r=>r.id)).size !== expected) throw new Error('Incomplete database export');
    return all;
  }
  async function snapshot() {
    return {drawings:await rows('drawings'), canvas_documents:await rows('canvas_documents')};
  }
  // A new directory is mandatory: never overwrite an earlier backup.
  await mkdir(out,{mode:0o700});
  await mkdir(resolve(out,'objects'),{mode:0o700});
  const before=await listObjects(), dbBefore=await snapshot(), manifest=[];
  if (before.length===0) throw new Error('Unexpected empty images bucket; verify project and access.');
  for (const obj of before) {
    const {data,error}=await storage.download(obj.path);
    check(error,'Storage object download');
    if (!data) throw new Error('Missing object body');
    const bytes=Buffer.from(await data.arrayBuffer());
    if (bytes.length!==obj.bytes) throw new Error('Object size mismatch');
    // Hash filenames instead of trusting remote paths as local paths.
    const filename=sha256(Buffer.from(obj.path));
    const local=resolve(out,'objects',filename);
    await writeFile(local,bytes,{flag:'wx',mode:0o600});
    const digest=sha256(bytes);
    if (sha256(await readFile(local))!==digest) throw new Error('Local object readback mismatch');
    manifest.push({...obj,localFile:'objects/'+filename,sha256:digest});
  }
  const dbAfter=await snapshot(), after=await listObjects();
  if (stable(before)!==stable(after) || stable(dbBefore)!==stable(dbAfter)) {
    throw new Error('Source changed during backup. Keep the incomplete directory separate; retry with all writers stopped.');
  }
  const dbText=json(dbBefore);
  await writeFile(resolve(out,'board-data.json'),dbText,{flag:'wx',mode:0o600});
  const dbHash=sha256(Buffer.from(dbText));
  if (sha256(await readFile(resolve(out,'board-data.json')))!==dbHash) throw new Error('Local database export readback mismatch');
  const result={format:1,project,bucket,createdAt:new Date().toISOString(),counts:{
    drawings:dbBefore.drawings.length,canvas_documents:dbBefore.canvas_documents.length,
    objects:manifest.length,bytes:manifest.reduce((s,x)=>s+x.bytes,0)
  },databaseSha256:dbHash,objects:manifest,
  caveat:'Stable before/after reads and local SHA-256 checks, not an atomic database snapshot, schema dump or restore test.'};
  await writeFile(resolve(out,'manifest.pending.json'),json(result),{flag:'wx',mode:0o600});
  await rename(resolve(out,'manifest.pending.json'),resolve(out,'manifest.json'));
  console.log('Verified local export: '+JSON.stringify(result.counts));
}
main().catch(e=>{console.error('Backup incomplete: '+(e instanceof Error ? e.message : 'unknown error'));process.exitCode=1;});
