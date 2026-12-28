import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {Readable} from 'node:stream';
import {openStore,hash,secret} from '../../../src/store.mjs';
import {provisioning} from '../../../src/provisioning.mjs';
import {controller} from '../../../src/api.mjs';
const site='https://design.example.invalid',origin='https://client.example.invalid';
function fixture(t){
  mkdirSync('.test-tmp/debug/temp',{recursive:true});
  const dir=mkdtempSync('.test-tmp/debug/temp/accounts-');
  const store=openStore(dir);
  t.after(()=>{store.db.close();rmSync(dir,{recursive:true,force:true});});
  const key=secret();
  let time=Date.now();
  const ssh={closeWhere(){}},svc=provisioning(store,ssh,site,origin,hash(key),null,()=>time);
  const account={subject:randomUUID(),email:'test@example.org',name:'Test',enabled:true,revision:1};
  function call(action,body=account){return svc.service(action,body,'Bearer '+key);}
  async function web(action,body,source,cookie){
    const req=Readable.from([Buffer.from(body)]);
    req.method='POST';req.url='/api/v1/accounts/'+action;
    req.headers={origin:source,cookie,'content-type':action==='enter'?'application/x-www-form-urlencoded':'application/json'};
    const res={setHeader(k,v){res.cookie=v.split(';')[0];},writeHead(code){res.status=code;},end(text){res.result=text?JSON.parse(text):null;}};
    await svc.serve(req,res);return res;
  }
  const ticket=revision=>call('ticket',{subject:account.subject,revision}).ticket;
  const enter=(code,source=origin)=>web('enter','ticket='+code,source);
  return {store,svc,call,account,ticket,web,enter,tick:()=>time+=31000};
}
test('共用主机须显式启用网关，拒绝同源和共用预览主机',t=>{
  const {store}=fixture(t);
  const client=site+':7744';
  const open=(enabled,from=client,preview)=>provisioning(store,{},site,from,hash(secret()),preview,Date.now,enabled);
  assert.throws(()=>open(false));
  assert.throws(()=>open('1'));
  assert.throws(()=>open(true,site));
  assert.throws(()=>open(true,client,site+':7999'));
  assert.equal(open(true).origin,client);
});
test('未启用不注册同步；拒绝伪造来源、未知密钥、越权字段和邮箱抢占',t=>{
  const {store,svc,call,account}=fixture(t);
  assert.equal(provisioning(store,{},site),null);
  assert.throws(()=>provisioning(store,{},site,site,hash(secret())));
  assert.throws(()=>svc.service('sync',account,'Bearer '+secret()));
  assert.throws(()=>call('sync',{...account,role:'admin'}));
  call('sync');
  assert.throws(()=>call('sync',{...account,subject:randomUUID()}));
  assert.throws(()=>call('sync',{...account,name:'changed'}));
  assert.equal(store.one('SELECT count(*) n FROM users').n,1);
});
test('新建即开通个人空间，免二次登录、幂等重试、改名、禁用与过期',async t=>{
  const {call,store,account,ticket,web,enter,tick}=fixture(t);
  assert.deepEqual(call('sync'),call('sync'));
  const u=store.one('SELECT id,role FROM users');
  assert.equal(u.role,'viewer');
  assert.equal(store.spaces.list(u.id).length,1);
  assert.equal(store.one('SELECT count(*) n FROM memberships').n,0);
  const code=ticket(1);
  await assert.rejects(enter(code,site));
  const entered=await enter(code);
  assert.equal(entered.status,303);
  await assert.rejects(enter(code));
  await assert.rejects(web('consent','{}',site,entered.cookie));
  const old=ticket(1);
  call('sync',{...account,revision:2,email:'updated@example.org',name:'Updated'});
  assert.equal(store.member(u.id).name,'Updated');
  assert.equal(store.one('SELECT count(*) n FROM web').n,0);
  await assert.rejects(enter(old));
  assert.throws(()=>call('sync'));
  const expired=ticket(2);tick();await assert.rejects(enter(expired));
  call('sync',{...account,revision:3,enabled:false});
  assert.throws(()=>store.member(u.id));
  assert.throws(()=>ticket(3));
  call('sync',{...account,revision:4});
  assert.equal(store.member(u.id).role,'viewer');
});
test('原登录保留，已注册邮箱须本人同意，关联和源停用均不修改原权限',async t=>{
  const {store,web,call,account,ticket,enter}=fixture(t);
  const password=secret();
  const native=controller(store,{projects:async()=>[]},{closeWhere(){}},{externalOrigin:origin});
  let cookie;
  const res={setHeader(k,v){cookie=v.split(';')[0];}};
  await native('register',{...store.invite(account.email,'Original','admin'),password},'',res);
  const original=store.one('SELECT * FROM users');
  assert.throws(()=>call('sync'));
  const {proof}=(await web('consent','{}',site,cookie)).result;
  assert.equal(call('link',{...account,proof}).managed,false);
  assert.equal((await enter(ticket(1))).status,303);
  call('sync',{...account,enabled:false,revision:2});
  assert.equal(store.one('SELECT count(*) n FROM web').n,1);
  assert.deepEqual(store.one('SELECT * FROM users'),original);
  assert.throws(()=>ticket(2));
  await web('unlink','{}',site,cookie);
  assert.throws(()=>call('link',{...account,proof}));
  await native('login',{email:account.email,password},'',res);
  assert.equal(store.member(original.id).role,'admin');
});
