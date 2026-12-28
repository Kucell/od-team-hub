import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdirSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import ssh2 from 'ssh2';
import {openStore,fingerprint} from '../../../src/store.mjs';
import {gateway} from '../../../src/gateway.mjs';

const {Client}=ssh2;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms=4000){
  const end=Date.now()+ms;
  while(Date.now()<end){if(fn())return;await sleep(20);}
  assert.ok(fn(),'等待条件超时');
}

async function setup(t){
  mkdirSync('.test-tmp/debug/temp',{recursive:true});
  const dir=mkdtempSync(resolve('.test-tmp/debug/temp/gw-'));
  const host=ssh2.utils.generateKeyPairSync('ed25519');
  const user=ssh2.utils.generateKeyPairSync('ed25519');
  const store=openStore(dir);
  const uid=store.run('INSERT INTO users(name,email,role) VALUES(?,?,?)','测试','gw@example.invalid','admin').lastInsertRowid;
  store.run("INSERT INTO keys(uid,label,pub,fp,state,created) VALUES(?,?,?,?,'active',?)",uid,'test',user.public,fingerprint(ssh2.utils.parseKey(user.public).getPublicSSH()),Date.now());
  const service={projects:async()=>[],call:async()=>({ok:true}),pruneLocks(){}};
  const gw=gateway(store,service,host.private);
  gw.server.listen(0,'127.0.0.1');await once(gw.server,'listening');
  const port=gw.server.address().port;
  t.after(async()=>{
    const closed=once(gw.server,'close');gw.server.close();await closed;
    store.db.close();
    rmSync(dir,{recursive:true});assert.ok(!existsSync(dir));
  });
  function connect(kind){
    return new Promise((resolveConn,reject)=>{
      const client=new Client();
      client.on('error',()=>{});
      client.on('ready',()=>{
        client.exec('mcp',(err,stream)=>{
          if(err)return reject(err);
          resolveConn({client,stream});
        });
      });
      client.connect({host:'127.0.0.1',port,username:'open-design',privateKey:user.private,hostVerifier:()=>true});
    });
  }
  return {gw,store,connect};
}

test('MCP 客户端意外断开不抛出未捕获异常，连接记录正常关闭',async t=>{
  const {gw,store,connect}=await setup(t);
  for(let i=0;i<8;i++){
    const {client}=await connect();
    await until(()=>gw.live.size>0);
    if(i%2)client.end();else client.destroy();
    await until(()=>gw.live.size===0);
    await until(()=>store.one('SELECT closed FROM connections ORDER BY id DESC LIMIT 1').closed!==null);
  }
  assert.equal(gw.live.size,0);
  assert.equal(store.one('SELECT COUNT(*) AS n FROM connections').n,8);
});

test('session.stop 幂等：重复调用不抛异常且只清理一次',async t=>{
  const {gw,store,connect}=await setup(t);
  const {client}=await connect();
  await until(()=>gw.live.size===1);
  const session=[...gw.live.values()][0];
  const closed=once(client,'close');
  session.stop();
  session.stop();
  await closed;
  const row=store.one('SELECT closed FROM connections WHERE id=?',session.id);
  assert.ok(row.closed!==null);
  const audits=store.all("SELECT * FROM audit WHERE action='关闭连接' AND target=?",'#'+session.id);
  assert.equal(audits.length,1);
});
