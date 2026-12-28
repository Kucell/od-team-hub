import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {createServer} from 'node:http';
import {openStore,hash,secret} from '../../../src/store.mjs';
import {controller} from '../../../src/api.mjs';
import {projectService} from '../../../src/projects.mjs';

function fixture(t){
  mkdirSync('.test-tmp/debug/temp',{recursive:true});
  const dir=mkdtempSync('.test-tmp/debug/temp/ws-');
  const db=openStore(dir);
  t.after(()=>{db.db.close();rmSync(dir,{recursive:true});});
  const users=['admin@opendesign.local','a@example.org','b@example.org','c@example.org','d@example.org','m@example.org'];
  for(const [i,email] of users.entries()){
    db.run('INSERT INTO users(name,email,role) VALUES(?,?,?)','u'+(i+1),email,i===0?'admin':i===3?'viewer':'editor');
    db.run('UPDATE users SET pass=? WHERE email=?',secret(),email);
  }
  const {spaces:s}=db;
  const team=()=>s.mutate(1,'newteam',{name:'示例团队',owner:2}).space;
  const scope=space=>({space,revision:db.one('SELECT revision FROM spaces WHERE id=?',space).revision});
  function invite(space,uid,role='editor'){
    s.mutate(2,'teaminvite',{...scope(space),email:users[uid-1],role});
    return db.one("SELECT id FROM team_invites WHERE space=? AND uid=? AND status='pending'",space,uid).id;
  }
  const join=(space,uid,role)=>s.mutate(uid,'answer',{id:invite(space,uid,role),accept:true});
  return {dir,db,s,team,scope,invite,join};
}
const denied=e=>e.status===403;
const conflict=e=>e.status===409;

test('邀请链接只对应收件人待处理记录，重复使用、撤回和转发均不授权',t=>{
  const {s,team,scope,invite}=fixture(t);
  const space=team(),id=invite(space,3);
  const pending=()=>s.state(2,[]).spaces.find(s=>s.id===space).sent;
  assert.equal(pending()[0].id,id);
  assert.equal(s.state(3,[]).inbox[0].id,id);
  assert.deepEqual(s.state(1,[]).inbox,[]);
  assert.throws(()=>s.mutate(1,'answer',{id,accept:true}),conflict);
  s.mutate(2,'cancelinvite',{...scope(space),id});
  assert.deepEqual(s.state(3,[]).inbox,[]);
  const next=invite(space,3);
  assert.notEqual(id,next);
  assert.throws(()=>s.mutate(3,'answer',{id,accept:true}),conflict);
  s.mutate(3,'answer',{id:next,accept:true});
  assert.deepEqual(pending(),[]);
  assert.deepEqual(s.state(3,[]).inbox,[]);
  assert.throws(()=>s.mutate(3,'answer',{id:next,accept:true}),conflict);
});

test('邀请绑定用户、防重放、预览版本冲突、过期、撤回、只读上限',t=>{
  const {db,s,team,scope,invite}=fixture(t);
  const space=team();
  const stale=scope(space);
  const id=invite(space,3);
  assert.throws(()=>s.mutate(5,'answer',{id,accept:true}),conflict);
  assert.throws(()=>s.mutate(2,'cancelinvite',{...stale,id}),conflict);
  s.mutate(3,'answer',{id,accept:true});
  assert.throws(()=>s.mutate(3,'answer',{id,accept:true}),conflict);
  assert.throws(()=>invite(space,4),e=>e.status===400);
  const viewer=invite(space,4,'viewer');
  db.run('UPDATE team_invites SET expires=0 WHERE id=?',viewer);
  assert.throws(()=>s.mutate(4,'answer',{id:viewer,accept:true}),conflict);
  const next=invite(space,4,'viewer');
  s.mutate(2,'cancelinvite',{...scope(space),id:next});
  assert.throws(()=>s.mutate(4,'answer',{id:next,accept:true}),conflict);
  assert.throws(()=>s.mutate(3,'teamrole',{...scope(space),id:3,role:'manager'}),denied);
});
test('两位管理者审批共享，强制限制保留，退出重入不复活受限权限',t=>{
  const {db,s,team,scope,join}=fixture(t);
  const space=team();
  join(space,3);join(space,6,'manager');
  const project='design';
  s.bind(2,space,project,'shared');
  const change=(actor,mode,keep=[])=>s.mutate(actor,'visibility',{...scope(space),project,mode,keep});
  const set=(kind,level)=>s.mutate(2,'exception',{...scope(space),id:3,project,kind,level});
  change(2,'restrict',[6]);
  assert.equal(db.level(3,project),0);
  set('grant',2);set('cap',1);
  assert.equal(db.level(3,project),1);
  s.mutate(3,'teamrole',{...scope(space),id:3,role:'remove'});
  join(space,3);
  assert.equal(db.level(3,project),0);
  change(2,'propose');
  assert.throws(()=>change(2,'approve'),denied);
  change(6,'approve');
  assert.equal(db.level(3,project),1);
  set('cap',-1);
  assert.equal(db.level(3,project),2);
  s.disable(2,1);
  assert.equal(db.level(3,project),1);
  assert.throws(()=>s.canCreate(3,space),conflict);
  s.mutate(1,'recover',{space,owner:6});
  assert.equal(db.level(3,project),2);
});

test('网页与 MCP 共用授权，旧项目与后建项目继承；私有项目、跨空间、撤权与同文件冲突',async t=>{
  const {dir,db,s,team,scope,join}=fixture(t);
  const files=new Map(),projects=[];
  const server=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const json=()=>JSON.parse(Buffer.concat(chunks));
    const [, , ,id,op,path]=req.url.split('/');
    const reply=value=>res.end(JSON.stringify(value));
    if(!id){
      if(req.method==='POST')projects.push(json());
      return reply({projects});
    }
    if(op==='raw'){
      const value=files.get(id+'/'+path);
      if(value===undefined){res.writeHead(404);return res.end();}
      return res.end(value);
    }
    if(req.method==='POST'){
      const {name,content}=json();files.set(id+'/'+name,content);return reply({});
    }
    reply({files:[...files.keys()].filter(k=>k.startsWith(id+'/')).map(k=>({path:k.split('/')[1]}))});
  });
  const socket=resolve(dir,'od.sock');
  server.listen(socket);await once(server,'listening');
  t.after(()=>server.close());
  const od=projectService(db,socket,dir);
  const api=controller(db,od,{closeWhere(){throw Error('Unexpected global disconnect');}},{});
  const browser=uid=>{
    const token=secret();
    db.run('INSERT INTO web VALUES(?,?,?)',hash(token),uid,Date.now()+60000);
    return (action,params={})=>api(action,params,token,{});
  };
  const a=browser(2),b=browser(3),admin=browser(1),space=team();
  const personal=s.list(2).find(x=>x.personal===2).id;
  const priv=await a('create',{space:personal,name:'同名项目'});
  const {id:project}=await a('create',{space,name:'同名项目'});
  const {id:hidden}=await a('create',{space,name:'另一个项目',visibility:'restricted'});
  join(space,3);join(space,4,'viewer');
  const future=await b('create',{space,name:'后建项目'});
  assert.deepEqual((await od.call(3,'list_projects',{space})).projects.map(p=>p.id),[project,future.id]);
  assert.equal((await admin('state')).projects.length,0);
  assert.equal((await admin('state')).audit.some(e=>e.target.includes(priv.id)),false);
  assert.equal(db.level(5,project),0);
  assert.equal(db.level(4,project),1);
  assert.equal(db.level(4,future.id),1);
  await assert.rejects(od.call(4,'write_file',{project,path:'file.html'}),denied);
  await assert.rejects(b('files',{project:hidden}),denied);
  await assert.rejects(b('read',{project:priv.id,path:'file.html'}),denied);
  await assert.rejects(admin('grant',{project,id:5,level:2}),e=>e.status===404);
  join(space,1);
  await assert.rejects(admin('grant',{project,id:5,level:2}),denied);
  const first={project,path:'a.html'},second={project,path:'b.html'};
  const v=await od.call(2,'create_artifact',{...first,content:'A'});
  await od.call(3,'create_artifact',{...second,content:'B'});
  assert.equal((await a('read',second)).content,'B');
  assert.equal((await b('read',first)).content,'A');
  const writes=await Promise.allSettled([2,3].map(uid=>od.call(uid,'write_file',{...first,content:'by '+uid,version:v.version})));
  const original=await a('read',second);
  const update={...second,content:'Studio save',version:original.version};
  await assert.rejects(browser(4)('studiowrite',update),denied);
  await assert.rejects(browser(5)('studiowrite',update),denied);
  await a('studiowrite',update);
  assert.equal((await b('read',second)).content,update.content);
  await assert.rejects(b('studiowrite',update),conflict);
  assert.equal(writes.filter(w=>w.status==='fulfilled').length,1);
  assert.equal(writes.find(w=>w.status==='rejected').reason.status,409);
  const page={project,path:'dashboard.html'};
  const content='<header data-od-component="Header">Welcome</header><div data-od-component="Body">Start</div>';
  await a('newpage',{...page,content});
  const initial=await b('pageinfo',page);
  const [head,body]=initial.components;
  const h={...page,component:head.name,version:head.version,content:'New header'};
  const main={...page,component:body.name,version:body.version,content:'New content'};
  await Promise.all([a('editcomponent',h),od.call(3,'write_component',main)]);
  const updated=await a('pageinfo',page);
  assert.equal(updated.content,content.replace('Welcome','New header').replace('Start','New content'));
  assert.equal((await a('pageinfo',{...page,known:updated.version})).content,undefined);
  await assert.rejects(b('editcomponent',h),conflict);
  await assert.rejects(browser(4)('editcomponent',main),denied);
  await assert.rejects(browser(5)('pageinfo',page),denied);
  const lock={...page,action:'acquire',component:head.name};
  const {lease}=await b('componentlock',lock);
  assert.equal((await a('pageinfo',page)).components[0].lock.holder,'u3');
  await assert.rejects(a('editcomponent',{...h,version:updated.components[0].version}),e=>e.status===423);
  await assert.rejects(od.call(2,'write_file',{...page,content,version:updated.version}),e=>e.status===423);
  await assert.rejects(a('studiowrite',{...page,content,version:updated.version}),e=>e.status===423);
  await b('componentlock',{...lock,action:'renew',lease});
  await a('exception',{...scope(space),id:3,project,kind:'cap',level:0});
  assert.equal((await a('pageinfo',page)).components[0].lock,null);
  await assert.rejects(od.call(3,'get_file',first),denied);
  assert.equal((await b('state')).spaces.find(w=>w.id===space).events.some(e=>e.project===project),false);
  assert.equal(db.level(3,future.id),2);
  await b('teamrole',{...scope(space),id:3,role:'remove'});
  await assert.rejects(od.call(3,'list_files',{project:future.id}),denied);
});
