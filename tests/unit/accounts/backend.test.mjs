import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,symlinkSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {openStore,publicKey,secret} from '../../../src/store.mjs';
import {controller} from '../../../src/api.mjs';
import {projectService} from '../../../src/projects.mjs';
import ssh2 from 'ssh2';

function fixture(t){
  mkdirSync('.test-tmp/debug/temp',{recursive:true});
  const dir=mkdtempSync('.test-tmp/debug/temp/unit-');
  const store=openStore(dir);
  t.after(()=>{store.db.close();rmSync(dir,{recursive:true});});
  const od={projects:async()=>[{id:'sample'}]};
  const ssh={closeWhere(){},live:new Map()};
  const handle=controller(store,od,ssh,{});
  function client(){
    let token='';
    return (action,body={})=>handle(action,body,token,{setHeader(_,cookie){token=cookie.split(';')[0].split('=')[1];}});
  }
  return {dir,store,client};
}
const status=n=>e=>e.status===n;
async function invitationFixture(t){
  const {store,client}=fixture(t),admin=client();
  await admin('register',{...store.invite('root@example.org','Root','admin'),password:secret()});
  const {space}=await admin('newteam',{name:'Example',owner:1});
  const email='new@example.org',registration={name:'New',role:'editor'};
  const request=()=>({space,revision:store.one('SELECT revision FROM spaces WHERE id=?',space).revision,email,role:'editor',registration});
  return {store,client,admin,request};
}
test('联合邀请必须由本人激活并确认，已注册成员只复用原团队邀请',async t=>{
  const {admin,client,request,store}=await invitationFixture(t),newcomer=client();
  const first=await admin('teaminvite',request());
  await assert.rejects(admin('teaminvite',request()),status(409));
  await newcomer('register',{code:first.code,password:secret()});
  const state=await newcomer('state');
  assert.equal(state.inbox[0].id,first.id);
  assert.equal(state.spaces.length,1);
  const body=request();delete body.registration;
  const again=await admin('teaminvite',body);
  assert.equal(again.code,undefined);assert.equal(again.id,first.id);assert.equal(again.expires,first.expires);
  await assert.rejects(admin('answer',{id:first.id,accept:true}),status(409));
  await newcomer('answer',{id:first.id,accept:true});
  assert.equal(store.one('SELECT role FROM memberships WHERE uid=?',state.me.id).role,'editor');
  await assert.rejects(newcomer('answer',{id:first.id,accept:true}),status(409));
});
test('联合邀请检查双重授权，冲突时回滚账号、审计和注册邀请',async t=>{
  const {admin,request,store,client}=await invitationFixture(t);
  const before=store.one('SELECT count(*) n FROM audit').n;
  await assert.rejects(admin('teaminvite',{...request(),registration:{name:'New',role:'admin'}}),status(400));
  await assert.rejects(admin('teaminvite',{...request(),registration:{name:'New',role:'viewer'}}),status(400));
  assert.equal(store.one('SELECT count(*) n FROM audit').n,before);
  assert.equal(store.one('SELECT count(*) n FROM users').n,1);
  const other=client();
  await other('register',{...await admin('invite',{name:'Owner',email:'other@example.org',role:'editor'}),password:secret()});
  const second=await admin('newteam',{name:'Team 2',owner:2});
  const b={...request(),space:second.space,revision:1};
  await assert.rejects(admin('teaminvite',b),status(403));
  await assert.rejects(other('teaminvite',b),status(403));
  assert.equal(store.one('SELECT count(*) n FROM users').n,2);
});
test('重发注册链接需显式匹配未激活账号，不能变更角色或延长团队邀请',async t=>{
  const {admin,request,client}=await invitationFixture(t);
  const first=await admin('teaminvite',request());
  const {id,until}=(await admin('state')).people.find(p=>p.email===request().email);
  const b=request();b.registration.replace={id,until};
  await assert.rejects(admin('teaminvite',{...b,registration:{...b.registration,role:'viewer'}}),status(409));
  await assert.rejects(admin('teaminvite',{...b,role:'viewer'}),status(409));
  assert.equal((await admin('state')).people.find(p=>p.id===id).until,until);
  const next=await admin('teaminvite',b);
  assert.equal(next.id,first.id);assert.equal(next.expires,first.expires);
  const person=client();
  await assert.rejects(person('register',{code:first.code,password:secret()}),status(400));
  await person('register',{code:next.code,password:secret()});
  await assert.rejects(admin('teaminvite',b),status(409));
});
test('激活、修改与登录支持 8 位密码，拒绝 7 位且兼容 12 位',async t=>{
  const {store,client}=fixture(t),account=client();
  const email='activation@example.org',invite=store.invite(email,'Admin','admin');
  const short=secret().slice(0,7),eight=secret().slice(0,8),long=secret().slice(0,12);
  await assert.rejects(account('register',{...invite,password:short}),status(400));
  await account('register',{...invite,password:eight});
  await account('logout',{});
  await account('login',{email,password:eight});
  await assert.rejects(account('password',{old:eight,password:short}),status(400));
  await account('password',{old:eight,password:long});
  await account('logout',{});
  await account('login',{email,password:long});
  await account('password',{old:long,password:eight});
  await account('logout',{});
  await account('login',{email,password:eight});
});
test('持久身份，邀请单次消费，拒绝自授权，禁用清退',async t=>{
  const {store,client}=fixture(t),root=client(),editor=client();
  const password=secret();
  const invitation=store.invite('a@example.org','Admin','admin');
  await root('register',{...invitation,password});
  await assert.rejects(editor('register',{...invitation,password}),status(400));
  const {me}=await root('state');
  await assert.rejects(root('grant',{id:me.id,project:'sample',level:2}),status(403));
  const invite=await root('invite',{name:'Editor',email:'e@example.org',role:'editor'});
  await editor('register',{...invite,password:secret()});
  const {id}=(await editor('state')).me;
  await assert.rejects(editor('invite',{name:'X',email:'x@example.org',role:'admin'}),status(403));
  await root('grant',{id,project:'sample',level:2});
  assert.equal(store.level(id,'sample'),2);
  await root('member',{id,role:'viewer',disabled:false});
  assert.equal(store.level(id,'sample'),1);
  await assert.rejects(root('grant',{id,project:'sample',level:2}),status(400));
  await root('member',{id,role:'viewer',disabled:true});
  await assert.rejects(editor('state'),status(401));
  assert.equal(store.all('SELECT * FROM grants').length,0);
  await assert.rejects(root('member',{id:me.id,role:'admin',disabled:true}),status(403));
});
test('公钥解析拒绝私钥及附加选项，重复和过期验证不能审批',async t=>{
  const {store,client}=fixture(t),root=client(),owner=client();
  await root('register',{...store.invite('a@example.org','Admin','admin'),password:secret()});
  const invite=await root('invite',{email:'owner@example.org',role:'editor',name:'Owner'});
  await owner('register',{...invite,password:secret()});
  const pair=ssh2.utils.generateKeyPairSync('ed25519');
  assert.throws(()=>publicKey(pair.private),status(400));
  assert.throws(()=>publicKey('command="x" '+pair.public),status(400));
  assert.throws(()=>publicKey(pair.public+'\n'+pair.public),status(400));
  const {id}=await owner('submit',{key:pair.public,label:'dev'});
  await assert.rejects(root('submit',{key:pair.public,label:'other'}),status(409));
  store.run('UPDATE keys SET until=0 WHERE id=?',id);
  await assert.rejects(root('review',{id,approve:true,reason:''}),status(403));
  assert.equal(store.one('SELECT state FROM keys WHERE id=?',id).state,'proof');
  await owner('challenge',{id});
  assert.ok(store.one('SELECT until FROM keys WHERE id=?',id).until>Date.now());
  await assert.rejects(root('review',{id,approve:true,reason:''}),status(403));
  await root('revoke',{id});
  await assert.rejects(owner('challenge',{id}),status(403));
});
test('未授权项目、路径穿越、符号链接、未知工具均不触发上游调用',async t=>{
  const {store,dir}=fixture(t);
  store.run("INSERT INTO users(email,name,role,pass) VALUES('test','test','editor',?)",randomBytes(20).toString('hex'));
  store.run("INSERT INTO grants VALUES(1,'sample',2)");
  mkdirSync(dir+'/sample');
  symlinkSync('..',dir+'/sample/link');
  const api=projectService(store,dir+'/absent.sock',dir);
  for(const path of ['../x.html','a/%2e%2e/x.html','/x.html','a\\x.html','.env','a//b.css']){
    await assert.rejects(api.call(1,'get_file',{project:'sample',path}),status(400));
  }
  await assert.rejects(api.call(1,'get_file',{project:'sample',path:'link/x.html'}),status(403));
  await assert.rejects(api.call(1,'get_file',{project:'other',path:'a.html'}),status(403));
  await assert.rejects(api.call(1,'start_run',{project:'sample'}),status(400));
});
