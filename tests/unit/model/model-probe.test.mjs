import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const script=readFileSync(new URL('../../../web/team.js',import.meta.url),'utf8');
const config={key:'fixture-only',base:'https://example.invalid/v1',model:'sample-model',label:'Example'};
function fixture(send,timeout=AbortSignal.timeout){
  const document={querySelector:()=>document,addEventListener(){}};
  return runInNewContext(script+'\n({probeModel,modelTestPanel,listModels,modelFetchPanel,chatAnswer,modelEndpoint})',{
    document,window:{...document,isSecureContext:true},location:{hash:''},setTimeout,clearTimeout,
    AbortController,AbortSignal:{any:AbortSignal.any,timeout},
    fetch:(url,...args)=>url==='/api/state'?new Promise(()=>{}):send(url,...args)
  });
}
test('模型测试只有收到有效文本才成功，不回传用户内容、凭据或上游原文',async()=>{
  const {probeModel}=fixture(async(url,opts)=>{
    assert.equal(url,config.base+'/chat/completions');
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers.Authorization,'Bearer '+config.key);
    assert.deepEqual(JSON.parse(opts.body),{model:config.model,stream:false,max_tokens:128,messages:[{role:'user',content:'Reply only OK.'}]});
    return Response.json({choices:[{message:{content:'private reply'}}]});
  });
  const result=await probeModel(config,new AbortController().signal);
  assert.equal(result.ok,true);
  assert.doesNotMatch(JSON.stringify(result),/private reply|fixture-only/);
});
test('模型服务错误、网络故障、超时、取消与无效 200 均不返回成功',async()=>{
  const probe=(send,signal=new AbortController().signal,timeout)=>fixture(send,timeout).probeModel(config,signal);
  for(const status of [400,401,403,404,429,503]){
    const result=await probe(()=>Response.json({error:'sensitive provider details'},{status}));
    assert.equal(result.ok,false);
    assert.match(result.detail,new RegExp('HTTP '+status));
    assert.doesNotMatch(result.detail,/sensitive|Daemon/);
  }
  const network=()=>{throw Error('network');};
  for(const send of [network,()=>new Response('bad json'),()=>Response.json({choices:[]}),()=>Response.json({choices:[{message:{content:'  '}}]})])
    assert.equal((await probe(send)).ok,false);
  assert.equal((await probe(network,undefined,()=>AbortSignal.abort())).kind,'timeout');
  assert.match((await probe(network,AbortSignal.abort())).detail,/取消/);
});
test('未配置、取消、未确认、权限复核失败都不调用服务商，确认后只发送一次',async()=>{
  let calls=0,allowed=true;
  const {modelTestPanel}=fixture(()=>{calls++;return Response.json({choices:[{message:{content:'OK'}}]});});
  const fields=new Map();
  function field(id){
    if(!fields.has(id))fields.set(id,{value:'',focus(){},addEventListener(){}});
    return fields.get(id);
  }
  const panel={isConnected:true,querySelector:q=>field(q.slice(1))};
  const testUI=modelTestPanel(panel,async()=>{if(!allowed)throw Object.assign(Error('denied'),{status:403});});
  field('provider').value='0';field('model').value='test';
  assert.match((await testUI.test('missing')).detail,/个人模型设置/);
  assert.equal(panel.open,true);field('credential').value='test-only';
  const cancelled=testUI.test('cancel');
  assert.equal(calls,0);assert.equal(testUI.busy,true);
  field('model-stop').onclick();assert.equal((await cancelled).ok,false);
  allowed=false;
  const denied=testUI.test('deny');field('model-check').onclick();
  await assert.rejects(denied,{status:403});assert.equal(calls,0);
  allowed=true;
  const pending=testUI.test('ok');assert.equal(calls,0);field('model-check').onclick();
  assert.equal((await pending).ok,true);assert.equal(calls,1);assert.equal(testUI.busy,false);
});
test('自定义提供方只接受 https 接口地址，确认后请求填写的地址',async()=>{
  const urls=[];
  const {modelTestPanel}=fixture((url)=>{urls.push(url);return Response.json({choices:[{message:{content:'OK'}}]});});
  const fields=new Map();
  function field(id){
    if(!fields.has(id))fields.set(id,{value:'',focus(){},addEventListener(){}});
    return fields.get(id);
  }
  const panel={isConnected:true,querySelector:q=>field(q.slice(1))};
  const testUI=modelTestPanel(panel,async()=>{});
  field('provider').value='5';field('model').value='my-model';field('credential').value='test-only';
  assert.match((await testUI.test('empty')).detail,/https:\/\//);
  field('baseurl').value='http://api.example.invalid/v1';
  assert.match((await testUI.test('http')).detail,/https:\/\//);
  field('baseurl').value='https://api.example.invalid/v1/chat?x=1';
  assert.match((await testUI.test('query')).detail,/https:\/\//);
  assert.equal(urls.length,0);assert.equal(testUI.busy,false);
  field('baseurl').value='https://api.example.invalid/v1/';
  const pending=testUI.test('custom');assert.equal(urls.length,0);field('model-check').onclick();
  assert.equal((await pending).ok,true);
  assert.deepEqual(urls,['https://api.example.invalid/v1/chat/completions']);assert.equal(testUI.busy,false);
});
test('listModels 用接口地址和 Key 拉取模型列表并去重排序，错误不回传上游原文',async()=>{
  const {listModels}=fixture(async(url,opts)=>{
    assert.equal(url,config.base+'/models');
    assert.equal(opts.method,'GET');
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers.Authorization,'Bearer '+config.key);
    return Response.json({object:'list',data:[{id:'b-model'},{id:'a-model'},{id:'b-model'},{id:''},{}]});
  });
  const good=await listModels({base:config.base,key:config.key},new AbortController().signal);
  assert.deepEqual(JSON.parse(JSON.stringify(good)),{ok:true,models:['a-model','b-model'],detail:''});
  assert.doesNotMatch(JSON.stringify(good),/fixture-only/);
  const bad=(send,signal=new AbortController().signal)=>fixture(send).listModels({base:config.base,key:config.key},signal);
  for(const status of [400,401,403,404,405,429,503]){
    const result=await bad(()=>Response.json({error:'sensitive provider details'},{status}));
    assert.equal(result.ok,false);
    assert.match(result.detail,new RegExp('HTTP '+status));
    assert.doesNotMatch(result.detail,/sensitive|fixture-only/);
  }
  const network=()=>{throw Error('network');};
  for(const send of [network,()=>new Response('bad json'),()=>Response.json({data:[]}),()=>Response.json({})])
    assert.equal((await bad(send)).ok,false);
  assert.match((await bad(network,AbortSignal.abort())).detail,/取消/);
});
test('modelFetchPanel：Key 变更自动拉取模型、选择写入模型 ID，重置清空列表',async()=>{
  let calls=0;
  const {modelFetchPanel}=fixture(async(url,opts)=>{
    if(url!=='https://api.example.invalid/v1/models')throw Error('unexpected '+url);
    assert.equal(opts.headers.Authorization,'Bearer test-only');
    calls++;
    return Response.json({data:[{id:'m-2'},{id:'m-1'}]});
  });
  const fields=new Map();
  const el=id=>{
    if(!fields.has(id))fields.set(id,{value:'',disabled:false,innerHTML:'',textContent:'',className:'',focus(){},addEventListener(type,fn){this['on'+type]=fn;}});
    return fields.get(id);
  };
  const settings={isConnected:true,querySelector:s=>el(s.slice(1))};
  const fetchUI=modelFetchPanel(settings);
  el('provider').value='5';el('baseurl').value='https://api.example.invalid/v1';el('model').value='manual-model';
  const noKey=await fetchUI.load(true);
  assert.equal(noKey.ok,false);assert.equal(calls,0);assert.equal(el('model-fetch-status').textContent,'');
  el('credential').value='test-only';
  const answer=await fetchUI.load(true);
  assert.equal(answer.ok,true);assert.deepEqual(JSON.parse(JSON.stringify(answer.models)),['m-1','m-2']);assert.equal(calls,1);
  assert.equal(el('model-select').disabled,false);
  assert.match(el('model-select').innerHTML,/m-1/);assert.match(el('model-select').innerHTML,/选择模型（2 个）/);
  assert.match(el('model-fetch-status').textContent,/已获取 2 个模型/);
  el('model-select').value='m-2';el('model-select').onchange();
  assert.equal(el('model').value,'m-2');
  el('credential').onchange();
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(calls,2);
  fetchUI.reset();
  assert.equal(el('model-select').disabled,true);
  assert.match(el('model-select').innerHTML,/填写 API Key 后拉取模型…/);
});

test('团队控制台 CSP 的 connect-src 允许自定义 https 模型接口',()=>{
  const server=readFileSync(new URL('../../../src/server.mjs',import.meta.url),'utf8');
  const directive=(server.match(/connect-src [^"]+/)||[''])[0];
  assert.match(directive,/connect-src 'self' https:$/);
});
test('浏览器直连被跨域策略拦截时，listModels/probeModel 自动经同源 /api/modelproxy 中转',async()=>{
  const relayCalls=[];
  const send=(url,opts)=>{
    if(url==='/api/modelproxy'){
      const body=JSON.parse(opts.body);relayCalls.push(body);
      assert.equal(opts.method,'POST');
      return Response.json(body.op==='models'?{ok:true,models:['b-model','a-model','b-model']}:{ok:true,content:'OK',latencyMs:12});
    }
    throw new TypeError('Failed to fetch');
  };
  const {listModels,probeModel}=fixture(send);
  const list=await listModels({base:config.base,key:config.key},new AbortController().signal);
  assert.deepEqual(JSON.parse(JSON.stringify(list)),{ok:true,models:['a-model','b-model'],detail:''});
  assert.deepEqual(relayCalls[0],{op:'models',base:config.base,key:config.key});
  const probe=await probeModel(config,new AbortController().signal);
  assert.equal(probe.ok,true);assert.match(probe.detail,/测试通过/);
  assert.deepEqual(relayCalls[1],{op:'probe',base:config.base,key:config.key,model:config.model});
  assert.doesNotMatch(JSON.stringify(list)+JSON.stringify(probe),/fixture-only/);
});
test('中转返回的上游状态码按既有文案映射，上游原文与密钥不回显',async()=>{
  const {listModels,probeModel}=fixture(async(url,opts)=>{
    if(url==='/api/modelproxy'){
      const body=JSON.parse(opts.body);
      return Response.json(body.op==='models'?{ok:false,status:401}:{ok:false,status:429,error:'sensitive upstream body'});
    }
    throw new TypeError('Failed to fetch');
  });
  const list=await listModels({base:config.base,key:config.key},new AbortController().signal);
  assert.equal(list.ok,false);assert.match(list.detail,/HTTP 401/);assert.match(list.detail,/鉴权失败/);
  const probe=await probeModel(config,new AbortController().signal);
  assert.equal(probe.ok,false);assert.match(probe.detail,/HTTP 429/);
  assert.doesNotMatch(JSON.stringify(list)+JSON.stringify(probe),/sensitive|fixture-only/);
});
test('chatAnswer 直连成功不走中转，跨域失败经中转取回正文，HTTP 错误不重试',async()=>{
  const payload={model:config.model,stream:false,messages:[{role:'user',content:'hi'}]};
  let relay=0;
  const directOk=fixture(async(url,opts)=>{
    assert.equal(url,config.base+'/chat/completions');
    assert.deepEqual(JSON.parse(opts.body),payload);
    return Response.json({choices:[{message:{content:'direct answer'}}]});
  });
  assert.equal(await directOk.chatAnswer(config,payload,new AbortController().signal),'direct answer');
  const fallback=fixture(async(url,opts)=>{
    if(url==='/api/modelproxy'){
      relay++;const body=JSON.parse(opts.body);
      assert.deepEqual(body,{op:'chat',base:config.base,key:config.key,model:config.model,messages:payload.messages});
      return Response.json({ok:true,content:'relay answer'});
    }
    throw new TypeError('Failed to fetch');
  });
  assert.equal(await fallback.chatAnswer(config,payload,new AbortController().signal),'relay answer');
  assert.equal(relay,1);
  const upstream=fixture(async(url)=>{
    if(url==='/api/modelproxy'){relay++;return Response.json({ok:true,content:'should not happen'});}
    return Response.json({error:'sensitive upstream details'},{status:500});
  });
  await assert.rejects(()=>upstream.chatAnswer(config,payload,new AbortController().signal),/HTTP 500/);
  assert.equal(relay,1);
});
test('chatAnswer 含装配标记的上下文不回退中转，并给出明确提示',async()=>{
  const payload={model:config.model,stream:false,messages:[{role:'user',content:'<<<OD_UNTRUSTED path="a.html">>>\nhi\n<<<END_OD_UNTRUSTED>>>'}]};
  let relay=0;
  const refused=fixture(async(url)=>{if(url==='/api/modelproxy'){relay++;return Response.json({ok:true,content:'no'});}throw new TypeError('Failed to fetch');});
  await assert.rejects(()=>refused.chatAnswer(config,payload,new AbortController().signal),/不能经中转发送.*本机 CLI/);
  assert.equal(relay,0);
});
test('浏览器直连未附带上下文时不弹确认卡片，附带上下文或本机 CLI 仍保留确认',()=>{
  const start=script.indexOf('async function generate(message,path,agentId');
  const end=script.indexOf('const versions=new Map(),stamp=Date.now();',start);
  assert.ok(start>0&&end>start);
  const body=script.slice(start,end);
  const direct=body.indexOf("if(!local&&scope==='none'){");
  const confirm=body.indexOf('setModelOpen(true);box.hidden=false;');
  const confirmEnd=body.indexOf('pending=null;box.hidden=true;');
  assert.ok(direct>0&&confirm>direct&&confirmEnd>confirm);
  assert.doesNotMatch(body.slice(direct,confirm),/new Promise|approve-model|#model-send|#model-skip|等待确认发送/);
  assert.match(body.slice(direct,confirm),/request=\{.\.\.target,attach:false,save:'new',scope:'none',query:''\}/);
  assert.match(body.slice(confirm,confirmEnd),/new Promise/);
  assert.match(body.slice(confirmEnd),/#model-send|pending=null;box\.hidden=true;/);
  assert.match(body,/scopeField\.querySelector\('option\[value="project"\]'\)\.disabled=!local/);
  assert.match(body,/if\(current==='none'\)\{facts\.innerHTML/);
  assert.match(script,/function contextFacts\(info\)/);
});
test('控制台个人模型设置持久化到浏览器本地，刷新后恢复且文案如实说明',()=>{
  assert.match(script,/localStorage\.setItem\('odTeamModel'/);
  assert.match(script,/localStorage\.getItem\('odTeamModel'\)/);
  assert.match(script,/\['model','credential','baseurl'\].*storedModel\[id\]/);
  assert.match(script,/<p class="model-note">.*localStorage.*刷新后仍保留/s);
  assert.doesNotMatch(script,/密钥仅保留在本次打开的页面内存中/);
  assert.match(script,/settings\.addEventListener\('change',\(\)=>saveModel\(\)\)/);
});
test('沙箱 Studio 的本地存储经 window.name 种子恢复并回写控制台 studiosave',()=>{
  const bridge=readFileSync(new URL('../../../web/studio-bridge.js',import.meta.url),'utf8');
  assert.match(bridge,/window\.name\.startsWith\('odstore:'\)/);
  assert.match(bridge,/call\('studiosave',\{store:JSON\.stringify\(localItems\)\}\)/);
  assert.match(bridge,/\{mode:'daemon',\.\.\.storedConfig,onboardingCompleted:true,agentId:activeAgent,configMigrationVersion:3\}/);
  assert.match(script,/if\(action==='studiosave'\)/);
  assert.match(script,/store\.length>131072/);
  assert.match(script,/frame\.name='odstore:'\+\(localStorage\.getItem\('odStudioStore'\)\|\|''\)/);
});
