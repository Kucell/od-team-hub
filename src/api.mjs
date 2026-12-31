import {pageBytes} from './page-limits.mjs';
import {assignmentFields,decisionFields} from './design-reviews.mjs';
import {binding,catalogFields,associateFields,pageId,reviewFields} from './design-pages.mjs';
import {z} from 'zod';
import {check,hash,minPasswordLength,password,publicKey,secret} from './store.mjs';
import {workspaceSchemas} from './workspaces.mjs';
import {componentFields} from './components.mjs';
import {buildTaxonomy} from './product-taxonomy.mjs';

const id=z.number().int().positive();
const role=z.enum(['admin','editor','viewer']);
const label=z.string().trim().min(1).max(48).regex(/^[^\p{Cc}\p{Cf}]+$/u);
const email=z.string().trim().email().max(180).toLowerCase();
const pass=z.string().min(minPasswordLength).max(128);
const code=z.string().regex(/^[a-zA-Z0-9_-]{43}$/);
const project=z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const htmlFile={project,path:z.string().max(220).regex(/\.html?$/i)};
const {component,action:lockAction,version,lease}=componentFields;
const revision=z.number().int().safe().refine(n=>n!==0);
const pageTools={reviewstatus:'get_design_review',reviewdecision:'decide_review',designlead:'assign_lead',
  designcatalog:'list_design_catalog',setcatalog:'set_design_catalog',designpage:'get_design_page',
  associatepage:'associate_design_page',reviewpage:'submit_design_review',pageinfo:'list_components',editcomponent:'write_component',componentlock:'lock_component',newpage:'create_artifact',studionew:'create_artifact',studiowrite:'write_file',
  history:'history',compare:'compare',restore:'restore'};
const fileActions={filelist:'list_folders',createdir:'create_folder',renamepath:'rename_path',deletepath:'delete_path',
  restorepath:'restore_path',trashlist:'list_trash',searchfiles:'search_files',uploadasset:'upload_asset',
  suggestassociations:'suggest_associations',associatebulk:'associate_design_pages',unbind:'unbind_design_page',
  assemblecontext:'assemble_context',contextstats:'context_stats'};
const filePath=z.string().min(1).max(220);
const requestId=z.string().regex(/^(?:[A-Za-z0-9_-]{43}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/).optional();
const contextScope=z.enum(['none','current','module','project']);
const schema={
  reviewstatus:{project,pageId},reviewdecision:{project,pageId,...decisionFields},designlead:{project,...assignmentFields},
  designcatalog:{project},setcatalog:{project,...catalogFields},designpage:{project,pageId},
  associatepage:{...htmlFile,version,...associateFields},reviewpage:{project,...reviewFields},
  localdevices:{},localdesign:{project,device:id,test:z.boolean(),message:z.string().max(524288).optional(),path:z.string().max(220).optional(),scope:contextScope.optional(),query:z.string().max(200).optional(),budget:z.number().int().min(1000).max(400000).optional()},
  history:{...htmlFile,before:revision.optional()},
  compare:{...htmlFile,id:revision,base:revision.optional()},
  restore:{...htmlFile,id:revision,version,head:id,component:component.optional()},
  studionew:{...htmlFile,content:z.string().max(pageBytes)},
  studiowrite:{...htmlFile,version,content:z.string().max(pageBytes)},
  pageinfo:{...htmlFile,known:version.optional()},newpage:{...htmlFile,content:z.string().max(pageBytes),binding:binding.optional()},
  editcomponent:{...htmlFile,component,version,content:z.string().max(pageBytes),lease:lease.optional()},
  componentlock:{...htmlFile,component,action:lockAction,lease:lease.optional()},
  ...workspaceSchemas,
  login:{email,password:pass},register:{code,password:pass},logout:{},state:{},password:{old:pass,password:pass},
  invite:{email,name:label,role},member:{id,disabled:z.boolean(),role},
  submit:{label,key:z.string().max(4096)},challenge:{id},review:{id,approve:z.boolean(),reason:z.string().trim().max(160)},
  revoke:{id},disconnect:{id},create:{name:label,space:id,visibility:z.enum(['shared','restricted']).default('shared')},grant:{id,project,level:z.number().int().min(0).max(2)},
  files:{project},read:{project,path:z.string().min(1).max(220)}
  ,filelist:{project,dir:filePath.optional()},createdir:{project,path:filePath,requestId},renamepath:{project,from:filePath,to:filePath,requestId},
  deletepath:{project,path:filePath,confirm:filePath.optional(),requestId},restorepath:{project,id,requestId},trashlist:{project},
  searchfiles:{project,q:z.string().trim().min(1).max(100)},uploadasset:{project,path:filePath,base64:z.string().min(1).max(4194400)},
  suggestassociations:{project},associatebulk:{project,items:z.array(z.strictObject({path:filePath,binding,expected:z.number().int().positive().optional()})).min(1).max(500),catalogRevision:z.string().regex(/^[0-9a-f]{64}$/).optional(),requestId},
  unbind:{project,pageId:pageId.optional(),path:filePath.optional(),expected:z.number().int().positive(),requestId},
  assemblecontext:{project,scope:contextScope,path:z.string().max(220).optional(),query:z.string().max(200).optional(),budget:z.number().int().min(1000).max(400000).optional()},
  contextstats:{project,scope:contextScope.optional(),path:z.string().max(220).optional(),query:z.string().max(200).optional(),budget:z.number().int().min(1000).max(400000).optional()}
  ,producttaxonomy:{project:project.optional()}
  ,modelproxy:{op:z.enum(['models','probe','chat']),protocol:z.enum(['openai','anthropic']).optional(),base:z.string().trim().min(8).max(240),key:z.string().min(1).max(4096),
    model:z.string().trim().max(160).optional(),messages:z.array(z.object({role:z.enum(['system','user','assistant']),content:z.string().max(600000)})).max(8).optional()}
};
// Same-origin relay for user-supplied OpenAI-compatible providers whose CORS
// policy rejects browser-direct calls (e.g. OPTIONS /models -> 405). The key
// is used only for this request, never logged, persisted or echoed back.
function modelBaseUrl(raw){
  let u;try{u=new URL(raw);}catch{check(false,400,'接口地址格式有误，请填写以 https:// 开头的 OpenAI 兼容接口地址');}
  const host=u.hostname.toLowerCase();
  const v4=/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)&&host.split('.').every(x=>+x<=255);
  const privateV4=v4&&(/^(?:10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host));
  check(u.protocol==='https:'&&!u.username&&!u.password&&!host.startsWith('[')&&host.includes('.')&&
    !/^(?:localhost|.*\.local|.*\.internal)$/i.test(host)&&!privateV4,400,'接口地址仅支持公网 https:// 地址');
  return raw.trim().replace(/\/+$/,'');
}
async function modelProxy(b){
  const base=modelBaseUrl(b.base),key=b.key;
  if(Array.isArray(b.messages))for(const m of b.messages)
    check(typeof m.content!=='string'||!/<<<OD_UNTRUSTED/.test(m.content),400,'装配上下文不可经中转发送');
  const anthropic=b.protocol==='anthropic';
  const root=anthropic&&!/\/v1$/i.test(base)?base+'/v1':base;
  const authHeaders=anthropic?{'x-api-key':key,'anthropic-version':'2023-06-01'}:{Authorization:'Bearer '+key};
  if(b.op==='models'){
    try{
      const r=await fetch((anthropic?root:base)+'/models',{headers:authHeaders,redirect:'error',signal:AbortSignal.timeout(15000)});
      if(!r.ok)return {ok:false,status:r.status};
      const answer=await r.json();
      const raw=Array.isArray(answer?.data)?answer.data:Array.isArray(answer?.models)?answer.models:null;
      if(!raw)return {ok:false,format:true};
      const models=[...new Set(raw.map(x=>typeof x==='string'?x:x?.id).filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim()))].sort((a,b)=>a.localeCompare(b));
      return models.length?{ok:true,models}:{ok:false,empty:true};
    }catch(err){return {ok:false,network:err?.name==='TimeoutError'?'timeout':'error'};}
  }
  check(b.model,400,'缺少模型 ID');
  const system=Array.isArray(b.messages)?b.messages.filter(m=>m.role==='system').map(m=>m.content).join('\n\n'):'';
  const turns=m=>m.filter(x=>x.role!=='system').map(x=>({role:x.role==='assistant'?'assistant':'user',content:x.content}));
  const payload=b.op==='probe'
    ?(anthropic?{model:b.model,max_tokens:128,messages:[{role:'user',content:'Reply only OK.'}]}
      :{model:b.model,stream:false,...(base==='https://api.openai.com/v1'?{max_completion_tokens:128}:{max_tokens:128}),messages:[{role:'user',content:'Reply only OK.'}]})
    :(check(Array.isArray(b.messages)&&b.messages.length,400,'缺少对话内容'),
      anthropic?{model:b.model,max_tokens:4096,...system?{system}:{},messages:turns(b.messages)}
      :{model:b.model,stream:false,messages:b.messages});
  try{
    const started=Date.now();
    const r=await fetch(anthropic?root+'/messages':base+'/chat/completions',{method:'POST',headers:{...authHeaders,'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(b.op==='probe'?30000:120000),body:JSON.stringify(payload)});
    if(!r.ok)return {ok:false,status:r.status};
    const answer=await r.json();
    const content=anthropic?(Array.isArray(answer?.content)?answer.content.map(x=>typeof x?.text==='string'?x.text:'').join(''):undefined):answer?.choices?.[0]?.message?.content;
    if(typeof content!=='string'||!content.trim())return {ok:false,badAnswer:true};
    return {ok:true,content,latencyMs:Date.now()-started};
  }catch(err){return {ok:false,network:err?.name==='TimeoutError'?'timeout':'error'};}
}
export function controller(store,od,ssh,settings){
  const {all,one,run,member,audit,tx,spaces}=store;
  const cookie=(res,value,ttl)=>res.setHeader('Set-Cookie','__Host-team='+value+'; Secure; HttpOnly; Path=/; SameSite=Strict; Max-Age='+ttl);
  function signIn(res,uid) {
    const token=secret();
    run('INSERT INTO web VALUES(?,?,?)',hash(token),uid,Date.now()+28800000);
    cookie(res,token,28800);audit(uid,'登录','网页');
    return {ok:true};
  }
  async function state(u){
    const admin=u.role==='admin';
    const projects=await od.projects(u.id,true);
    const current=member(u.id);
    check(current.role===u.role);
    const scope=admin?[]:[u.id];
    return {
      ...(settings.externalOrigin?{external:one('SELECT managed,enabled FROM external_accounts WHERE uid=? AND issuer=?',u.id,settings.externalOrigin)||null}:{}),
      me:current,projects,...spaces.state(u.id,projects),settings,hostKey:ssh.publicHost,hostFingerprint:ssh.hostFingerprint,
      people:all('SELECT id,name,email,role,disabled,until,pass IS NOT NULL AS joined FROM users'+(admin?'':' WHERE id=?'),...scope),
      keys:all('SELECT id,uid,label,fp,state,created,reviewer,reason,until FROM keys'+(admin?'':' WHERE uid=?')+' ORDER BY id DESC',...scope),
      sessions:all(`SELECT c.id,k.uid,k.id AS kid,k.label,c.opened FROM connections c JOIN keys k ON k.id=c.kid
        WHERE c.closed IS NULL ${admin?'':'AND k.uid=?'} ORDER BY c.id DESC`,...scope),
      grants:admin?all('SELECT uid,project,level FROM grants WHERE project NOT IN (SELECT project FROM bindings)'):[],
      audit:admin?all('SELECT * FROM audit ORDER BY id DESC LIMIT 300').map(e=>{
        const project=e.action==='项目权限'?e.target.split(' / ')[1]||'':e.target.split('/')[0];
        if(spaces.binding(project)&&!store.level(u.id,project))return {...e,target:'受保护的项目'};
        return e;
      }):[]
    };
  }
  return async (action,body,token,res)=>{
    check(Object.hasOwn(schema,action),404,'未知操作');
    const result=z.object(schema[action]).strict().safeParse(body);
    check(result.success,400,'输入格式有误，请核对字段和长度');
    const b=result.data;
    if(action==='login'){
      const record=one('SELECT * FROM users WHERE email=?',b.email);
      const ok=await password(b.password,record?.pass||('unknown.'+'0'.repeat(128)));
      if(!ok||!record?.pass||!one('SELECT 1 FROM users WHERE id=? AND pass=? AND disabled=0',record.id,record.pass)){
        audit(null,'登录','网页','拒绝');check(false,401,'账号或密码错误，或账号未启用');
      }
      return signIn(res,record.id);
    }
    if(action==='register'){
      const invitation=hash(b.code);
      const invited=()=>one('SELECT id FROM users WHERE invite=? AND until>? AND disabled=0 AND pass IS NULL',invitation,Date.now());
      check(invited(),400,'邀请已失效');
      const dig=await password(b.password);
      return tx(()=>{
        const user=invited();check(user,400,'邀请已失效');
        run('UPDATE users SET pass=?,invite=NULL,until=NULL WHERE id=?',dig,user.id);
        audit(user.id,'激活账号','邀请注册');
        return signIn(res,user.id);
      });
    }
    const session=one('SELECT uid FROM web WHERE token=? AND until>?',hash(token),Date.now());
    check(session,401,'请登录');
    const uid=session.uid,u=member(uid);
    if(action==='localdevices')return {devices:ssh.local.list(uid)};
    if(action==='localdesign'){
      const digest=hash(token);
      const alive=()=>!!one('SELECT 1 FROM web WHERE token=? AND uid=? AND until>?',digest,uid,Date.now());
      let payload=b;
      if(!b.test&&b.scope&&b.scope!=='none'){
        check(store.level(uid,b.project)===2,403,'项目权限不足');
        const assembled=await od.assemble(uid,b.project,{scope:b.scope,path:b.path||'',query:b.query||'',...(b.budget?{budget:b.budget}:{})},{allowProject:true});
        const merged=(b.message||'')+(assembled.text?'\n\n'+assembled.text:'');
        check(Buffer.byteLength(merged)<=524288,413,'装配后请求超过 512 KiB');
        payload={...b,message:merged};
      }
      return ssh.local.submit(uid,payload,alive,res);
    }
    if(Object.hasOwn(workspaceSchemas,action)){
      const result=spaces.mutate(uid,action,b);
      od.pruneLocks?.();
      return result;
    }
    if(Object.hasOwn(pageTools,action)){
      const digest=hash(token);
      return od.call(uid,pageTools[action],{...b,includePage:action==='pageinfo',source:action.startsWith('studio')?'Studio':action==='restore'?'恢复':'团队设计页'},
        ()=>!!one('SELECT 1 FROM web WHERE token=? AND until>?',digest,Date.now()));
    }
    if(Object.hasOwn(fileActions,action)){
      const digest=hash(token);
      return od.call(uid,fileActions[action],b,()=>!!one('SELECT 1 FROM web WHERE token=? AND uid=? AND until>?',digest,uid,Date.now()));
    }
    const admin=()=>check(member(uid).role==='admin');
    const key=()=>{const k=one('SELECT * FROM keys WHERE id=?',b.id);check(k,404,'密钥不存在');return k;};
    switch(action){
      case 'state':return state(u);
      case 'logout':
        run('DELETE FROM web WHERE token=?',hash(token));od.pruneLocks?.();cookie(res,'',0);audit(uid,'退出','网页');break;
      case 'password':{
        const old=one('SELECT pass FROM users WHERE id=?',uid).pass;
        check(await password(b.old,old),400,'当前密码错误');
        const dig=await password(b.password);
        check(run('UPDATE users SET pass=? WHERE id=? AND pass=? AND disabled=0',dig,uid,old).changes);
        run('DELETE FROM web WHERE uid=?',uid);audit(uid,'修改密码','网页');return signIn(res,uid);
      }
      case 'invite':admin();return store.invite(b.email,b.name,b.role,uid);
      case 'member':{
        admin();check(b.id!==uid);
        const p=one('SELECT * FROM users WHERE id=?',b.id);check(p);
        if(settings.externalOrigin&&!b.disabled)check(!one('SELECT uid FROM external_accounts WHERE uid=? AND managed=1 AND enabled=0',b.id),409,'须先由来源应用恢复账号');
        if(!b.disabled&&b.role==='viewer')check(!one("SELECT 1 FROM memberships WHERE uid=? AND role='owner'",b.id),409,'请先转交团队负责人');
        check(b.role===p.role||(b.role!=='admin'&&p.role!=='admin'),400,'管理员身份通过独立邀请分配');
        tx(()=>{
          run('UPDATE users SET role=?,disabled=? WHERE id=?',b.role,+b.disabled,b.id);
          if(b.disabled){
            if(settings.externalOrigin)run('UPDATE external_accounts SET sourceDisabled=0 WHERE uid=?',b.id);
            spaces.disable(b.id,uid);
            run('UPDATE users SET invite=NULL,until=NULL WHERE id=?',b.id);
            run("UPDATE keys SET state='revoked',proof=NULL WHERE uid=? AND state IN ('active','proof','pending')",b.id);
            run('DELETE FROM grants WHERE uid=?',b.id);
          }
          if(b.role==='viewer')run('UPDATE grants SET level=1 WHERE uid=?',b.id);
          run('DELETE FROM web WHERE uid=?',b.id);
          audit(uid,b.disabled?'禁用成员':'更新成员',p.email+' / '+b.role);
        });
        ssh.closeWhere(s=>s.uid===b.id);od.pruneLocks?.();break;
      }
      case 'submit':{
        const {pub,fp}=publicKey(b.key);
        check(!one('SELECT id FROM keys WHERE fp=?',fp),409,'该指纹已登记，请使用新密钥');
        const proof=secret();
        const kid=run("INSERT INTO keys(uid,label,pub,fp,state,proof,until,created) VALUES(?,?,?,?,'proof',?,?,?)",
          uid,b.label,pub,fp,hash(proof),Date.now()+600000,Date.now()).lastInsertRowid;
        audit(uid,'登记公钥',fp);return {id:kid,proof};
      }
      case 'challenge':{
        const k=key();check(k.uid===uid&&k.state==='proof');
        const proof=secret();
        run('UPDATE keys SET proof=?,until=? WHERE id=?',hash(proof),Date.now()+600000,k.id);
        audit(uid,'重新签发验证',k.fp);return {id:k.id,proof};
      }
      case 'review':{
        admin();const k=key();
        check(k.uid!==uid&&k.state==='pending');member(k.uid);
        check(b.approve||b.reason,400,'拒绝时请填写原因');
        run('UPDATE keys SET state=?,reviewer=?,reason=? WHERE id=?',b.approve?'active':'rejected',uid,b.reason,k.id);
        audit(uid,b.approve?'批准密钥':'拒绝密钥',k.fp);break;
      }
      case 'revoke':{
        const k=key();check((k.uid===uid||u.role==='admin')&&['pending','proof','active'].includes(k.state));
        run("UPDATE keys SET state='revoked',proof=NULL WHERE id=?",k.id);
        audit(uid,'撤销密钥',k.fp);ssh.closeWhere(s=>s.kid===k.id);break;
      }
      case 'disconnect':{
        const s=ssh.live.get(b.id);check(s&&(s.uid===uid||u.role==='admin'));
        audit(uid,'手动断开','#'+b.id);s.stop();break;
      }
      case 'create':return od.create(uid,b.name,b.space,b.visibility);
      case 'grant':{
        admin();check(b.id!==uid,403,'不能为自己分配项目');
        check((await od.projects(uid,true)).some(p=>p.id===b.project),404,'项目不存在');
        check(!spaces.binding(b.project),403,'空间项目请使用团队授权');
        admin();const target=member(b.id);
        check(target.role!=='viewer'||b.level<=1,400,'查看者不能编辑');
        tx(()=>{
          run('DELETE FROM grants WHERE uid=? AND project=?',b.id,b.project);
          if(b.level)run('INSERT INTO grants VALUES(?,?,?)',b.id,b.project,b.level);
          audit(uid,'项目权限',target.email+' / '+b.project+' / '+b.level);
        });
        ssh.closeWhere(s=>s.uid===b.id);break;
      }
      case 'files':case 'read':
        return od.call(uid,action==='files'?'list_files':'get_file',b,()=>!!one('SELECT 1 FROM web WHERE token=? AND until>?',hash(token),Date.now()));
      case 'producttaxonomy':{
        const target=b.project||settings?.previewProject;
        if(!settings?.previewProject||target!==settings.previewProject)
          return {ok:false,reason:'no-preview',fallback:'legacy',counts:null};
        check(store.level(uid,target)>=1,403,'项目权限不足');
        return buildTaxonomy(store,od,{project:target,uid,alive:()=>!!one('SELECT 1 FROM web WHERE token=? AND until>?',hash(token),Date.now())});
      }
      case 'modelproxy':return modelProxy(b);
      default:check(false);
    }
    return {ok:true};
  };
}
