import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import ssh2 from 'ssh2';
const {utils}=ssh2;
import path from 'node:path';
import {workspaceService} from './workspaces.mjs';

export function check(ok,status=403,message='无权执行此操作') {
  if (!ok) throw Object.assign(new Error(message),{status});
}
export const secret=()=>randomBytes(32).toString('base64url');
export const hash=value=>createHash('sha256').update(value).digest('hex');
export const fingerprint=bytes=>'SHA256:'+createHash('sha256').update(bytes).digest('base64').replace(/=+$/,'');
export function publicKey(raw) {
  const match=/^ssh-ed25519[ \t]+([A-Za-z0-9+/]{68})(?:[ \t]+[^\r\n]*)?$/.exec(raw.trim());
  check(match,400,'仅接受单行 Ed25519 公钥');
  const canonical='ssh-ed25519 '+match[1];
  const key=utils.parseKey(canonical);
  check(!(key instanceof Error) && key.type==='ssh-ed25519' && key.getPublicSSH().toString('base64')===match[1],400,'无效公钥');
  return {pub:canonical,fp:fingerprint(key.getPublicSSH())};
}
export const minPasswordLength=8;
let busy=0;
export async function password(input,stored) {
  check(typeof input==='string'&&input.length>=minPasswordLength&&input.length<=128,400,`密码需为 ${minPasswordLength} 到 128 个字符`);
  check(busy<3,429,'请稍后重试');
  const salt=stored?stored.split('.')[0]:secret();
  busy++;
  try {
    const derived=await promisify(scrypt)(input,salt,64,{N:65536,r:8,p:1,maxmem:96*1024*1024});
    return stored?timingSafeEqual(derived,Buffer.from(stored.split('.')[1],'hex')):salt+'.'+derived.toString('hex');
  } finally {busy--;}
}

export function openStore(dir) {
  const db=new DatabaseSync(path.join(dir,'team.sqlite'));
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS users(
    id INTEGER PRIMARY KEY,email TEXT NOT NULL UNIQUE,name TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','editor','viewer')),
    pass TEXT,disabled INTEGER NOT NULL DEFAULT 0,invite TEXT,until INTEGER);
  CREATE TABLE IF NOT EXISTS web(token TEXT PRIMARY KEY,uid INTEGER REFERENCES users,until INTEGER);
  CREATE TABLE IF NOT EXISTS keys(
    id INTEGER PRIMARY KEY,uid INTEGER REFERENCES users,label TEXT NOT NULL,pub TEXT NOT NULL,fp TEXT UNIQUE NOT NULL,
    state TEXT NOT NULL,proof TEXT,until INTEGER,created INTEGER,reviewer INTEGER REFERENCES users,reason TEXT);
  CREATE TABLE IF NOT EXISTS grants(uid INTEGER REFERENCES users,project TEXT,level INTEGER CHECK(level IN (1,2)),PRIMARY KEY(uid,project));
  CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,at INTEGER,uid INTEGER,action TEXT,target TEXT,result TEXT);
  CREATE TABLE IF NOT EXISTS connections(id INTEGER PRIMARY KEY,kid INTEGER REFERENCES keys,opened INTEGER,closed INTEGER);
  CREATE TABLE IF NOT EXISTS versions(id INTEGER PRIMARY KEY,at INTEGER,uid INTEGER,project TEXT,file TEXT,digest TEXT,content TEXT);
  CREATE TABLE IF NOT EXISTS idempotency(
    uid INTEGER NOT NULL,tool TEXT NOT NULL,requestId TEXT NOT NULL,digest TEXT NOT NULL,
    result TEXT,at INTEGER NOT NULL,PRIMARY KEY(uid,tool,requestId));
  CREATE TABLE IF NOT EXISTS file_trash(
    id INTEGER PRIMARY KEY,project TEXT NOT NULL,path TEXT NOT NULL,digest TEXT NOT NULL,bytes INTEGER NOT NULL,
    deletedBy INTEGER,deletedAt INTEGER NOT NULL,restoredAt INTEGER,blob BLOB);
  CREATE UNIQUE INDEX IF NOT EXISTS file_trash_active ON file_trash(project,path) WHERE restoredAt IS NULL;
  `);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  let depth=0;
  function tx(fn) {
    if(depth>0)return fn();
    db.exec('BEGIN IMMEDIATE');
    depth++;
    try {
      const result=fn();
      db.exec('COMMIT'); return result;
    } catch(e) {db.exec('ROLLBACK');throw e;}
    finally {depth--;}
  }
  // Cache write results by (uid,tool,requestId). Callers validate optimistic locks first on a hit.
  async function idempotent(uid,tool,requestId,digest,lockCheck,execute) {
    if(!requestId)return execute();
    const row=one('SELECT digest,result FROM idempotency WHERE uid=? AND tool=? AND requestId=?',uid,tool,requestId);
    if(row){
      check(row.digest===digest,409,'同一 requestId 的请求内容不同');
      if(lockCheck&&!lockCheck())check(false,409,'数据已变化，请重新请求');
      return JSON.parse(row.result);
    }
    const result=await execute();
    const text=JSON.stringify(result);
    const stored=Buffer.byteLength(text)<=65536?text:JSON.stringify({truncated:true,resultHash:hash(text),summary:'结果较大，仅保留摘要'});
    run('INSERT OR REPLACE INTO idempotency(uid,tool,requestId,digest,result,at) VALUES(?,?,?,?,?,?)',uid,tool,requestId,digest,stored,Date.now());
    return result;
  }
  function cleanup(now=Date.now()) {
    const removed={trash:0,idempotency:0};
    try {
      removed.trash+=run('DELETE FROM file_trash WHERE deletedAt<=?',now-30*86400000).changes;
      for(const {project} of all('SELECT DISTINCT project FROM file_trash')){
        const extra=all('SELECT id FROM file_trash WHERE project=? ORDER BY deletedAt DESC,id DESC LIMIT -1 OFFSET 200',project);
        for(const row of extra)removed.trash+=run('DELETE FROM file_trash WHERE id=?',row.id).changes;
      }
    }catch(e){console.error('回收站清理失败',e?.message||e);}
    try {
      removed.idempotency+=run('DELETE FROM idempotency WHERE at<=?',now-86400000).changes;
    }catch(e){console.error('幂等记录清理失败',e?.message||e);}
    return removed;
  }
  function audit(uid,action,target,result='成功') {
    run('INSERT INTO audit(at,uid,action,target,result) VALUES(?,?,?,?,?)',Date.now(),uid,action,String(target).slice(0,480),result);
  }
  function member(uid) {
    const u=one('SELECT id,email,name,role FROM users WHERE id=? AND disabled=0 AND pass IS NOT NULL',uid);
    check(u,401,'登录已失效');return u;
  }
  // Shared by standalone and combined invitations inside the caller's transaction.
  function issueInvite(email,name,role,actor) {
    if(actor===null)check(!one('SELECT 1 FROM users WHERE pass IS NOT NULL'),409,'已有正式成员');
    const old=one('SELECT * FROM users WHERE email=?',email);
    check(!old?.pass&&!old?.disabled,409,'成员已存在或已停用');
    const code=secret();
    run(`INSERT INTO users(email,name,role,invite,until) VALUES(?,?,?,?,?)
      ON CONFLICT(email) DO UPDATE SET name=excluded.name,role=excluded.role,invite=excluded.invite,until=excluded.until`,
      email,name,role,hash(code),Date.now()+(actor===null?900000:86400000));
    audit(actor,'签发邀请',email+' · '+role);return {code};
  }
  const invite=(email,name,role,actor=null)=>tx(()=>issueInvite(email,name,role,actor));
  const spaces=workspaceService({db,run,one,all,tx,audit,member,check,issueInvite});
  const level=(uid,project)=>spaces.access(uid,project).level;
  return {db,run,one,all,tx,audit,member,invite,level,spaces,idempotent,cleanup};
}
