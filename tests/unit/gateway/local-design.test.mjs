import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {localDesign} from '../../../src/local-design.mjs';
import {cliArgs,sshArgs} from '../../../src/design-client.mjs';

function setup(timeout=1000){
  let live=true,allowed=true;
  const audit=[],sent=[];
  const broker=localDesign({level:(uid,project)=>allowed&&project==='p'?2:1,audit:(...args)=>audit.push(args)},{timeout});
  const stream=Object.assign(new EventEmitter(),{write:line=>sent.push(JSON.parse(line)),setEncoding(){}});
  const session={id:8,uid:10,stop(){live=false;session.detach();}};
  broker.attach(session,{label:'设备'},stream,()=>live);
  const reply=msg=>stream.emit('data',JSON.stringify(msg)+'\n');
  reply({type:'ready',cli:'codex'});
  const response=new EventEmitter();
  const ask=(b={},uid=10)=>broker.submit(uid,{device:8,project:'p',test:true,...b},()=>true,response);
  return {broker,ask,reply,sent,session,response,audit,revoke:()=>{allowed=false;}};
}
test('设备仅归本人，拒绝跨账号、只读、注入测试内容及重复调用',async()=>{
  const {broker,ask,sent,reply,audit}=setup();
  assert.equal(broker.list(10).length,1);
  assert.deepEqual(broker.list(11),[]);
  assert.throws(()=>ask({},11),{status:403});
  assert.throws(()=>ask({project:'private'}),{status:403});
  assert.throws(()=>ask({message:'not permitted'}),{status:400});
  const run=ask();
  assert.deepEqual(Object.keys(sent[1]).sort(),['id','type']);
  assert.throws(()=>ask(),{status:409});
  reply({type:'result',id:'wrong',text:'bad'});
  assert.equal(broker.list(10)[0].busy,true);
  reply({type:'result',id:sent[1].id,text:'OK'});
  assert.deepEqual(await run,{ok:true,cli:'codex'});
  const second=ask({test:false,message:'confidential-prompt'});
  reply({type:'result',id:sent[2].id,text:'confidential-text'});
  assert.equal((await second).text,'confidential-text');
  assert.doesNotMatch(JSON.stringify(audit),/confidential/);
});
test('断连、撤权、网页关闭、拒绝和超时都不向网页返回模型内容',async()=>{
  for(const action of ['disconnect','revoke','close','decline','timeout']){
    const f=setup(50),run=f.ask();
    if(action==='disconnect')f.session.stop();
    if(action==='close')f.response.emit('close');
    if(action==='revoke'){f.revoke();f.reply({id:f.sent[1].id,type:'result',text:'not allowed'});}
    if(action==='decline')f.reply({id:f.sent[1].id,type:'decline'});
    await assert.rejects(run,e=>[403,408,409].includes(e.status));
    assert.equal(f.broker.list(10).some(d=>d.busy),false);
  }
});
test('本机连接仅接受固定工具和经验证的 SSH 地址',()=>{
  assert.throws(()=>cliArgs('bash','out'));
  for(const host of ['-X','$(x)','a\nb','host;id'])assert.throws(()=>sshArgs({host,port:'7458'}));
  const args=sshArgs({host:'127.0.0.1',port:'7458',identity:'~/.ssh/Dev A'});
  assert.ok(args.includes('StrictHostKeyChecking=yes'));
  assert.equal(args.at(-1),'studio-design');
  assert.ok(cliArgs('codex','out').includes('read-only'));
  assert.ok(cliArgs('claude').includes('--strict-mcp-config'));
});
