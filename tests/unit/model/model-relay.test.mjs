import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {openStore} from '../../../src/store.mjs';
import {controller} from '../../../src/api.mjs';

function fixture(t,fetchImpl){
  mkdirSync('.test-tmp/debug/temp',{recursive:true});
  const dir=mkdtempSync('.test-tmp/debug/temp/unit-');
  const store=openStore(dir);
  const original=globalThis.fetch;
  if(fetchImpl)globalThis.fetch=fetchImpl;
  t.after(()=>{if(fetchImpl)globalThis.fetch=original;store.db.close();rmSync(dir,{recursive:true});});
  const od={projects:async()=>[{id:'sample'}]};
  const ssh={closeWhere(){},live:new Map()};
  const handle=controller(store,od,ssh,{});
  let token='';
  const client=(action,body={})=>handle(action,body,token,{setHeader(_,cookie){token=cookie.split(';')[0].split('=')[1];}});
  return {client,store};
}
const status=n=>e=>e.status===n;
test('modelproxy 要求登录，并拒绝 http、本机与内网接口地址',async t=>{
  const {client,store}=fixture(t);
  const anon=client;
  await assert.rejects(anon('modelproxy',{op:'models',base:'https://api.example.com/v1',key:'k'}),status(401));
  const admin=client;
  await admin('register',{...store.invite('relay@example.org','Relay','admin'),password:randomBytes(18).toString('base64url')});
  for(const base of ['http://api.example.com/v1','https://127.0.0.1/v1','https://192.168.1.4/v1','https://localhost:8443/v1','https://foo.local/v1','https://user:pass@api.example.com/v1','https://10.0.0.5/v1'])
    await assert.rejects(admin('modelproxy',{op:'models',base,key:'k'}),status(400));
});
test('modelproxy 经服务端转发拉取模型列表并去重排序，不回显上游原文与密钥',async t=>{
  const seen=[];
  const {client,store}=fixture(t,async(url,opts)=>{
    seen.push({url,method:opts.method,headers:opts.headers,redirect:opts.redirect});
    if(url.startsWith('https://down.example.com/'))throw new TypeError('fetch failed');
    if(url==='https://api.example.com/v1/models')return Response.json({object:'list',data:[{id:'b'},{id:'a'},{id:'b'},{id:''}]});
    if(url==='https://api.example.com/v1/chat/completions')return Response.json({choices:[{message:{content:'secret upstream text'}}]});
    return Response.json({error:'sensitive upstream body'},{status:401});
  });
  const admin=client;
  await admin('register',{...store.invite('relay@example.org','Relay','admin'),password:randomBytes(18).toString('base64url')});
  const list=await admin('modelproxy',{op:'models',base:'https://api.example.com/v1/',key:'sk-test-only'});
  assert.deepEqual(list,{ok:true,models:['a','b']});
  assert.equal(seen[0].url,'https://api.example.com/v1/models');
  assert.equal(seen[0].method||'GET','GET');
  assert.equal(seen[0].headers.Authorization,'Bearer sk-test-only');
  assert.equal(seen[0].redirect,'error');
  const probe=await admin('modelproxy',{op:'probe',base:'https://api.example.com/v1',key:'sk-test-only',model:'m'});
  assert.equal(probe.ok,true);assert.equal(probe.content,'secret upstream text');
  assert.doesNotMatch(JSON.stringify(list)+JSON.stringify(probe),/sk-test-only|sensitive/);
  const chat=await admin('modelproxy',{op:'chat',base:'https://api.example.com/v1',key:'sk-test-only',model:'m',messages:[{role:'user',content:'hi'}]});
  assert.equal(chat.ok,true);assert.equal(chat.content,'secret upstream text');
  const upstream=await admin('modelproxy',{op:'models',base:'https://other.example.com/v1',key:'sk-test-only'});
  assert.deepEqual(upstream,{ok:false,status:401});
  const network=await admin('modelproxy',{op:'probe',base:'https://down.example.com/v1',key:'sk-test-only',model:'m'});
  assert.equal(network.ok,false);assert.equal(network.network,'error');
});

