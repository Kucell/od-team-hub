import test from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {teamMcp} from '../../../src/gateway.mjs';
import {previewStore} from '../../../src/preview-store.mjs';
import {fixture} from '../../fixtures/history-fixture.mjs';

const project='demo',path='M07业务模块/报警业务模块候选.html',file={project,path};
const origin='https://team.example:7457';
const content='<!doctype html><html><head></head><body><button onclick="this.textContent=1">新建规则</button></body></html>';
const config={project,modules:{M07:'报警',M11:'脚本'},capabilities:{'M07-01':'报警规则与状态','M07-02':'报警历史与查询','M11-01':'Lua 脚本'},expected:null};
async function start(t){
  const f=await fixture({origin,previewProject:project});
  const clients=[];
  t.after(async()=>{for(const c of clients)await c.close();await f.close()});
  async function connect(uid){
    const [a,b]=InMemoryTransport.createLinkedPair();
    const c=new Client({name:'test',version:'1'});
    await teamMcp(uid,f.service,()=>true).connect(a);await c.connect(b);clients.push(c);
    return async(name,args,err)=>{
      const res=await c.callTool({name,arguments:args});
      const msg=res.content[0].text;
      if(err){assert.ok(res.isError,msg);assert.match(msg,err);return;}
      assert.ok(!res.isError,msg);return JSON.parse(msg);
    };
  }
  const owner=await connect(2),editor=await connect(3),viewer=await connect(4);
  const {catalogRevision}=await owner('set_design_catalog',config);
  const binding={capabilityId:'M07-01',catalogRevision,title:'报警规则'};
  return {...f,owner,editor,viewer,binding};
}

test('MCP 新建即关联，网页和另一账号读回同一项目目录、文件和稳定链接',async t=>{
  const {as,editor,viewer,binding,make,store}=await start(t);
  const made=await editor('create_artifact',{...file,binding,content});
  const {pageId,url}=made.page;
  assert.equal(url,origin+'/#design=demo&page='+pageId);
  assert.equal(made.page.moduleName,'报警');
  assert.equal((await viewer('list_design_catalog',{project})).pages[0].pageId,pageId);
  assert.equal((await as(4)('designpage',{project,pageId})).page.path,path);
  assert.equal((await make().call(3,'get_design_page',{project,pageId})).page.pageId,pageId);
  await viewer('get_design_page',{project:'second',pageId},/^404/);
  await viewer('associate_design_page',{...file,binding,version:made.version},/^403/);
  const save=await editor('write_file',{...file,content:content+'!',version:made.version});
  assert.equal(save.page.url,url);
  assert.equal((await viewer('get_design_page',{project,pageId})).version,save.version);
  store.run('DELETE FROM memberships WHERE uid=4');
  await viewer('get_design_page',{project,pageId},/^403/);
});
test('已有稿只修改关联，重复请求幂等，跨人修改要求明确的关联版本',async t=>{
  const {as,owner,editor,binding,fault}=await start(t);
  const {version}=await editor('create_artifact',{...file,content});
  assert.deepEqual((await editor('list_design_catalog',{project})).unassigned,[path]);
  const args={...file,version,binding};
  const [first,second]=await Promise.all([editor('associate_design_page',args),as(2)('associatepage',args)]);
  assert.deepEqual(first,second);
  const move={...args,binding:{...binding,capabilityId:'M07-02'}};
  await owner('associate_design_page',move,/^409/);
  const changed=await owner('associate_design_page',{...move,expected:1});
  assert.equal(changed.page.bindingRevision,2);
  assert.equal(changed.page.url,first.page.url);
  await editor('associate_design_page',{...args,expected:1},/^409/);
  assert.equal(fault.writes,1);
});

test('guarded working sync requires the same file, binding and review state at save time',async t=>{
  const {as,owner,editor,viewer,binding,fault,store,space}=await start(t);
  const {page,version}=await editor('create_artifact',{...file,binding,content});
  const read=()=>editor('get_working_file',file);
  const save=(draft,next)=>({...file,version:draft.version,expectedContext:draft.workingContext.token,content:next});
  const before=await read();
  assert.equal(before.workingContext.state,'draft');
  await viewer('save_working_file',save(before,content+'!'),/^403/);
  const alternate=await owner('associate_design_page',{...file,version,binding:{...binding,capabilityId:'M07-02'},expected:page.bindingRevision});
  await editor('save_working_file',save(before,content+'!'),/^409/);

  const draft=await read();
  assert.equal(draft.version,before.version);
  const id=page.pageId;
  const {reviewId,digest}=await editor('submit_design_review',{
    project,pageId:id,version:draft.version,bindingRevision:alternate.page.bindingRevision,catalogRevision:binding.catalogRevision,
    ...proposal
  });
  await editor('save_working_file',save(draft,content+'!'),/^409/);
  const pending=await read();
  assert.equal(pending.workingContext.state,'pending');
  await editor('save_working_file',save(pending,content+'!'),/^409/);
  const review={project,pageId:id,reviewId,digest};
  store.run("INSERT INTO memberships VALUES(?,1,'editor')",space);
  const passed=await as(1)('reviewdecision',{...review,expectedEvent:0,decision:'pass',meeting});
  const approved=await as(1)('reviewdecision',{...review,expectedEvent:passed.event,decision:'approve'});
  const final=await read();
  assert.equal(final.workingContext.state,'final');
  await editor('save_working_file',save(final,content+'!'),/^409/);
  await as(1)('setcatalog',{...config,expected:binding.catalogRevision,modules:{...config.modules,M07:'报警业务'}});
  const relocated=await read();
  assert.equal(relocated.workingContext.state,'final');
  await editor('save_working_file',save(relocated,content+'!'),/^409/);
  await as(1)('reviewdecision',{...review,expectedEvent:approved.event,decision:'revoke',reason:'修订'});

  const revised=await read();
  const saved=await editor('save_working_file',save(revised,content+'!'));
  const confirmed=await read();
  assert.equal(confirmed.version,saved.version);
  assert.equal(confirmed.content,content+'!');
  await editor('save_working_file',save(revised,content+'?'),/^409/);
  assert.equal(fault.writes,2);
  assert.equal(store.one('SELECT action FROM design_history WHERE project=? AND file=? ORDER BY id DESC LIMIT 1',project,path).action,'save_working_file');
});

test('changing catalog labels or binding does not clear sync protection on the same revision',async t=>{
  const {editor,as,binding,store,space,fault}=await start(t);
  store.run("INSERT INTO memberships VALUES(?,1,'editor')",space);
  const {page,version}=await editor('create_artifact',{...file,binding,content});
  const ref={project,pageId:page.pageId};
  const submit={...ref,version,bindingRevision:page.bindingRevision,catalogRevision:binding.catalogRevision,...proposal};
  await editor('submit_design_review',submit);
  const {catalogRevision}=await as(1)('setcatalog',{...config,expected:binding.catalogRevision,
    capabilities:{...config.capabilities,'M07-02':'历史记录'}});
  const {page:moved}=await editor('associate_design_page',{...file,version,expected:page.bindingRevision,
    binding:{...binding,catalogRevision,capabilityId:'M07-02'}});
  const pending=await editor('get_working_file',file);
  assert.equal(pending.version,version);
  assert.equal(pending.workingContext.state,'pending');
  const sync={...file,version,content:content+'!',expectedContext:pending.workingContext.token};
  await editor('save_working_file',sync,/^409/);
  assert.equal(fault.writes,1);
  const {reviewId,digest}=await editor('submit_design_review',{...submit,catalogRevision,bindingRevision:moved.bindingRevision});
  await as(1)('reviewdecision',{...ref,reviewId,digest,expectedEvent:0,decision:'return',meeting,reason:'按新目录修订'});
  const revised=await editor('get_working_file',file);
  assert.equal(revised.workingContext.state,'returned');
  await editor('save_working_file',{...sync,expectedContext:revised.workingContext.token});
});
test('未知分类、过期目录和权限不足均在写入文件前拦截，写入失败无空页面',async t=>{
  const {owner,editor,binding,fault,files}=await start(t);
  await editor('set_design_catalog',config,/^403/);
  await editor('create_artifact',{...file,content,binding:{...binding,capabilityId:'M07-88'}},/^400/);
  await owner('set_design_catalog',{...config,modules:{...config.modules,M02:'设备'},expected:binding.catalogRevision});
  await editor('create_artifact',{...file,content,binding},/^409/);
  assert.equal(files.size,0);
  const {catalogRevision}=await editor('list_design_catalog',{project});
  fault.reject=true;
  await editor('create_artifact',{...file,content,binding:{...binding,catalogRevision}},/^409/);
  assert.deepEqual((await editor('list_design_catalog',{project})).pages,[]);
});
test('评审固定原内容和目录，可重复提交，不得激活为项目基线',async t=>{
  const {editor,viewer,binding,store}=await start(t);
  const {page,version}=await editor('create_artifact',{...file,binding,content});
  const {pageId,bindingRevision,catalogRevision,routeKey}=page;
  const args={project,pageId,version,bindingRevision,catalogRevision,proposal:'P-07',proposalRevision:'r3',changes:'新增报警规则'};
  await viewer('submit_design_review',args,/^403/);
  const review=await editor('submit_design_review',args);
  assert.deepEqual(await editor('submit_design_review',args),review);
  assert.equal(review.reviewUrl,origin+'/#preview=demo&digest='+review.digest+'&file='+routeKey);
  const repo=previewStore(store);
  assert.throws(()=>repo.activate(project,2,null,review.digest),/单页评审/);
  assert.equal(repo.list(project).active,null);
  const saved=await editor('write_file',{...file,content:'<script src="missing.js"></script>',version});
  await editor('submit_design_review',args,/^409/);
  await editor('submit_design_review',{...args,version:saved.version},/^422/);
  assert.equal(repo.read(project,review.digest,'interactive/'+routeKey).toString(),content);
  assert.equal(JSON.parse(repo.read(project,review.digest,'static/page.json')).capabilityId,'M07-01');
});

const proposal={proposal:'P-07',proposalRevision:'r3',changes:'调整报警表格'};
const meeting={topic:'报警页评审',participants:'设计、研发',minutes:'https://example.invalid/meeting/1'};
const denied=status=>e=>e.status===status;
async function ready(t){
  const f=await start(t),{editor,as,store,space,binding}=f;
  const {page,version}=await editor('create_artifact',{...file,binding,content});
  const {pageId,bindingRevision,catalogRevision}=page;
  const ref={project,pageId},args={...ref,version,bindingRevision,catalogRevision,...proposal};
  const assigned={project,moduleId:'M07',catalogRevision,assignee:2,expected:null};
  await assert.rejects(as(1)('designlead',assigned),denied(403));
  store.run("INSERT INTO memberships VALUES(?,1,'editor')",space);
  const {reviewId,digest}=await editor('submit_design_review',args);
  const pass={...ref,reviewId,digest,expectedEvent:0,decision:'pass',meeting};
  return {...f,args,assigned,ref,pass,decide:(uid,b)=>as(uid)('reviewdecision',b)};
}
test('平台和空间角色不越权，会议先行，审批并发只产生一个定稿，后续保存保持旧版',async t=>{
  const {store,as,editor,viewer,ref,pass,args,assigned,decide,make}=await ready(t);
  await assert.rejects(as(2)('designlead',assigned),denied(403));
  await assert.rejects(as(1)('designlead',{...assigned,assignee:4}),denied(403));
  await as(1)('designlead',{...assigned,moduleId:'M11'});
  for(const uid of [2,3,4])await assert.rejects(decide(uid,pass),denied(403));
  await as(1)('designlead',assigned);
  await assert.rejects(as(1)('designlead',assigned),denied(409));
  await as(1)('designlead',{...assigned,expected:2,assignee:3});
  await assert.rejects(decide(3,pass),denied(403));
  await as(1)('designlead',{...assigned,expected:3});
  const approve={...pass,decision:'approve',meeting:undefined};
  await assert.rejects(decide(2,approve),denied(409));
  await assert.rejects(decide(2,{...pass,decision:'return'}),denied(400));
  const deferred=await decide(2,{...pass,decision:'defer',reason:'补材料'});
  assert.equal(deferred.state,'pending');
  await assert.rejects(decide(2,pass),denied(409));
  const ok=await decide(2,{...pass,expectedEvent:deferred.event});
  approve.expectedEvent=ok.event;
  await assert.rejects(decide(2,{...approve,digest:'0'.repeat(64)}),denied(409));
  const results=await Promise.allSettled([decide(1,approve),decide(2,approve)]);
  assert.equal(results.filter(r=>r.value?.number===1).length,1);
  assert.equal(results.filter(r=>r.reason?.status===409).length,1);
  assert.equal((await viewer('list_design_catalog',{project})).pages[0].state,'final');
  const {version}=await editor('write_file',{...file,version:args.version,content:content+' v2'});
  const state=await make().call(4,'get_design_review',ref);
  assert.equal(state.state,'draft');assert.equal(state.final,1);
  assert.equal(state.records[0].events[1].meeting.minutes,meeting.minutes);
  assert.equal(state.records[0].canRevoke,false);
  assert.equal(previewStore(store).list(project).active,null);
  const next=await editor('submit_design_review',{...args,version});
  const b={...pass,reviewId:next.reviewId,digest:next.digest};
  const passed=await decide(1,b);
  const final=await decide(1,{...b,decision:'approve',expectedEvent:passed.event});
  assert.equal(final.number,2);
  const revoke={...b,decision:'revoke',expectedEvent:final.event};
  await assert.rejects(decide(1,revoke),denied(409));
  await decide(1,{...revoke,reason:'误批'});
  const history=await viewer('get_design_review',ref);
  assert.equal(history.state,'revoked');assert.equal(history.records[0].events.at(-1).reason,'误批');
  assert.equal(history.final,1);
});
test('提交幂等且与快照原子落库，退回后仅新修订可送审',async t=>{
  const {editor,store,ref,args,pass,decide}=await ready(t);
  await editor('submit_design_review',{...args,changes:'篡改'},/^409/);
  assert.equal(previewStore(store).list(project).versions.length,1);
  await decide(1,{...pass,decision:'return',reason:'修改行高'});
  assert.equal((await editor('submit_design_review',args)).state,'returned');
  const {version}=await editor('write_file',{...file,version:args.version,content:content+' v2'});
  store.db.exec("CREATE TRIGGER interrupt BEFORE INSERT ON design_reviews BEGIN SELECT RAISE(ABORT,'stop'); END");
  await editor('submit_design_review',{...args,version},/暂不可用/);
  assert.equal(previewStore(store).list(project).versions.length,1);
  assert.equal((await editor('get_design_review',ref)).state,'draft');
});
test('申请人和负责人权限漂移、绑定变更、修订漂移均拒绝旧审批',async t=>{
  const {editor,store,as,pass,assigned,decide,binding,args}=await ready(t);
  await as(1)('designlead',assigned);
  store.run("UPDATE users SET role='viewer' WHERE id=2");
  await assert.rejects(decide(2,pass),denied(403));
  store.run("UPDATE users SET role='viewer' WHERE id=3");
  await assert.rejects(decide(1,pass),denied(403));
  store.run("UPDATE users SET role='editor' WHERE id=3");
  const {version}=await editor('write_file',{...file,version:args.version,content:content+'2'});
  await assert.rejects(decide(1,pass),denied(409));
  const next=await editor('submit_design_review',{...args,version});
  await editor('associate_design_page',{...file,version,binding:{...binding,capabilityId:'M11-01'},expected:1});
  await assert.rejects(decide(1,{...pass,reviewId:next.reviewId,digest:next.digest}),denied(409));
});
