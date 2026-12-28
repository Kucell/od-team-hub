import {randomBytes,timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {check,hash,secret} from './store.mjs';

const subject=z.string().uuid();
const revision=z.number().int().positive().safe();
const profile=z.object({subject,revision,name:z.string().trim().min(1).max(48).regex(/^[^\p{Cc}\p{Cf}]+$/u),
  email:z.string().trim().email().max(180).toLowerCase(),
  priorEmail:z.string().trim().email().max(180).toLowerCase().optional(),enabled:z.boolean()}).strict();
const opaque=z.string().regex(/^[a-zA-Z0-9_-]{43}$/);
const schema={sync:profile,link:profile.extend({proof:opaque}),ticket:z.object({subject,revision}).strict()};
const reject=()=>check(false,409,'账号资料冲突，请核对现有账号');
const base='/api/v1/accounts/';

export function provisioning(store,ssh,management,origin,keyDigest,preview,now=Date.now,sharedGateway=false){
  if(!origin&&!keyDigest)return null;
  const url=new URL(origin);
  const sameHost=url.hostname===new URL(management).hostname;
  check(url.protocol==='https:'&&url.origin===origin&&origin!==new URL(management).origin&&
    (sharedGateway===true?sameHost:sharedGateway===false&&!sameHost)&&
    (!preview||url.hostname!==new URL(preview).hostname)&&/^[a-f0-9]{64}$/.test(keyDigest),400,'外部账号配置无效');
  const {db,one,run,tx,audit,member}=store;
  db.exec(`CREATE TABLE IF NOT EXISTS external_accounts(
    issuer TEXT,subject TEXT,uid INTEGER UNIQUE REFERENCES users,revision INTEGER NOT NULL,
    managed INTEGER NOT NULL,enabled INTEGER NOT NULL,sourceDisabled INTEGER NOT NULL DEFAULT 0,
    digest TEXT NOT NULL,PRIMARY KEY(issuer,subject));
    CREATE TABLE IF NOT EXISTS external_web(
    token TEXT PRIMARY KEY REFERENCES web(token) ON DELETE CASCADE,uid INTEGER REFERENCES users);`);
  const codes=new Map();
  const account=id=>one('SELECT * FROM external_accounts WHERE issuer=? AND subject=?',origin,id);
  function issue(kind,data,ttl){
    for(const [key,item] of codes)if(item.until<=now())codes.delete(key);
    check(codes.size<1024,429);
    const code=secret();
    codes.set(hash(code),{kind,data,until:now()+ttl});
    return code;
  }
  function consume(kind,code){
    const k=hash(code),item=codes.get(k);
    check(item&&item.kind===kind&&item.until>now(),401,'授权已失效');
    codes.delete(k);return item.data;
  }
  function invalidate(uid,managed){
    if(managed)run('DELETE FROM web WHERE uid=?',uid);
    else run('DELETE FROM web WHERE token IN (SELECT token FROM external_web WHERE uid=?)',uid);
  }
  function update(b,proof){
    const digest=hash(JSON.stringify(b));
    const link=account(b.subject);
    if(!link){
      // A legacy address prevents duplicate provisioning. Only a native session
      // can prove ownership, even when both addresses have the same local part.
      const existing=one('SELECT id,disabled FROM users WHERE email=?',b.email)||
        (b.priorEmail&&one('SELECT id,disabled FROM users WHERE email=?',b.priorEmail));
      let uid;
      if(proof){
        const consent=consume('link',proof);
        check(existing&&!existing.disabled&&existing.id===consent.uid&&b.enabled&&
          one('SELECT uid FROM web WHERE token=? AND uid=? AND until>?',consent.session,existing.id,now()),403);
        check(!one('SELECT uid FROM external_accounts WHERE uid=?',existing.id),409,'账号已关联');
        uid=existing.id;
      }else{
        if(existing)reject();
        check(b.enabled,409,'未开通账号');
        uid=run("INSERT INTO users(name,email,role) VALUES(?,?,'viewer')",b.name,b.email).lastInsertRowid;
        // A random verifier with no corresponding password. The existing activation
        // trigger provisions the private workspace without importing any password.
        run('UPDATE users SET pass=? WHERE id=?',secret()+'.'+randomBytes(64).toString('hex'),uid);
      }
      run('INSERT INTO external_accounts(issuer,subject,uid,revision,managed,enabled,digest) VALUES(?,?,?,?,?,1,?)',
        origin,b.subject,uid,b.revision,proof?0:1,digest);
      audit(uid,proof?'本人关联外部账号':'外部开通账号',origin);
      return {revision:b.revision,managed:!proof};
    }
    if(link.revision===b.revision&&link.digest===digest)return {revision:b.revision,managed:!!link.managed};
    if(proof||b.revision<=link.revision)reject();
    let disabled=link.sourceDisabled;
    if(link.managed){
      const user=one('SELECT * FROM users WHERE id=?',link.uid);
      if(!b.enabled){
        if(!user.disabled){run('UPDATE users SET disabled=1 WHERE id=?',link.uid);disabled=1;}
      }else{
        if(one('SELECT id FROM users WHERE email=? AND id!=?',b.email,link.uid))reject();
        run('UPDATE users SET name=?,email=?,disabled=? WHERE id=?',b.name,b.email,disabled?0:user.disabled,link.uid);
        disabled=0;
      }
    }
    run('UPDATE external_accounts SET revision=?,enabled=?,sourceDisabled=?,digest=? WHERE uid=?',
      b.revision,+b.enabled,disabled,digest,link.uid);
    invalidate(link.uid,link.managed);
    audit(link.uid,b.enabled?'更新外部身份':'暂停外部身份',origin);
    return {revision:b.revision,managed:!!link.managed};
  }
  function service(action,body,authorization){
    check(/^Bearer [a-zA-Z0-9_-]{43,128}$/.test(authorization||'')&&
      timingSafeEqual(Buffer.from(hash(authorization.slice(7)),'hex'),Buffer.from(keyDigest,'hex')));
    check(Object.hasOwn(schema,action),404);
    const parsed=schema[action].safeParse(body);
    check(parsed.success,400,'请求格式错误');
    const {proof,...b}=parsed.data;
    if(b.priorEmail)check(b.priorEmail.split('@')[0]===b.email.split('@')[0],400);
    if(action==='ticket'){
      const a=account(b.subject);
      check(a?.enabled&&a.revision===b.revision);
      member(a.uid);
      return {ticket:issue('login',{...b,uid:a.uid},30000)};
    }
    const result=tx(()=>update(b,proof));
    if(!b.enabled&&result.managed)ssh.closeWhere(x=>x.uid===account(b.subject).uid);
    return result;
  }
  async function serve(req,res){
    check(req.method==='POST');
    const action=req.url.slice(base.length),type=req.headers['content-type']?.split(';')[0];
    const chunks=[];let bytes=0;
    for await(const chunk of req){bytes+=chunk.length;check(bytes<=4096,413);chunks.push(chunk);}
    const raw=Buffer.concat(chunks).toString('utf8');
    if(action==='enter'){
      check(req.headers.origin===origin&&type==='application/x-www-form-urlencoded');
      const ticket=new URLSearchParams(raw).get('ticket');
      check(opaque.safeParse(ticket).success,400);
      const x=consume('login',ticket),a=account(x.subject);
      check(a?.enabled&&a.uid===x.uid&&a.revision===x.revision);
      member(x.uid);
      const token=secret();
      tx(()=>{
        run('INSERT INTO web VALUES(?,?,?)',hash(token),x.uid,now()+3600000);
        run('INSERT INTO external_web VALUES(?,?)',hash(token),x.uid);
        audit(x.uid,'外部登录',origin);
      });
      res.setHeader('Set-Cookie','__Host-team='+token+'; Secure; HttpOnly; Path=/; SameSite=Strict; Max-Age=3600');
      res.writeHead(303,{Location:'/'});return res.end();
    }
    check(type==='application/json');
    if(['consent','unlink'].includes(action)){
      check(req.headers.origin===management);
      const token=/(?:^|; )__Host-team=([a-zA-Z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
      const session=hash(token||'');
      const u=one('SELECT uid FROM web WHERE token=? AND until>?',session,now());check(u,401);
      member(u.uid);
      check(!one('SELECT uid FROM external_web WHERE token=?',session));
      if(action==='unlink'){
        tx(()=>{
          check(run('DELETE FROM external_accounts WHERE uid=? AND issuer=? AND managed=0',u.uid,origin).changes,409);
          invalidate(u.uid,false);audit(u.uid,'取消外部关联',origin);
        });
        return res.end('{"ok":true}');
      }
      check(!one('SELECT uid FROM external_accounts WHERE uid=?',u.uid),409,'账号已关联');
      return res.end(JSON.stringify({proof:issue('link',{uid:u.uid,session},300000)}));
    }
    check(!req.headers.origin&&!req.headers.cookie);
    let body;
    try{body=JSON.parse(raw);}catch{check(false,400);}
    res.end(JSON.stringify(service(action,body,req.headers.authorization)));
  }
  return {origin,service,serve};
}
