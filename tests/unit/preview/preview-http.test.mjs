import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {Readable} from 'node:stream';
import {openStore,hash,secret} from '../../../src/store.mjs';
import {createPreview,previewConfig} from '../../../src/preview.mjs';
import {previewUpload} from '../../../src/preview-upload.mjs';

function uploadPayload({blobs,...head}){
  return [JSON.stringify(head),...Object.entries(blobs).map(pair=>JSON.stringify(pair)),''].join('\n');
}
const project='team-preview',origin='https://preview.example:7457',management='https://admin.example:7457';
const status=n=>e=>e.status===n;
function fixture(t){
  mkdirSync('.test-tmp',{recursive:true});
  const dir=mkdtempSync('.test-tmp/preview-spec-');
  let store=openStore(dir);
  t.after(()=>{store.db.close();rmSync(dir,{recursive:true});});
  let time=Date.now();
  const users=[secret(),secret(),secret()];
  for(const [i,token] of users.entries()){
    store.run("INSERT INTO users(name,email,role,pass) VALUES('team',?,?,'test')",i+'@example.invalid',i===0?'admin':'editor');
    store.run('INSERT INTO web VALUES(?,?,?)',hash(token),i+1,time+3600000);
  }
  const {space}=store.spaces.newTeam(1,'test',1);
  store.spaces.bind(1,space,project,'shared');
  store.run("INSERT INTO memberships VALUES(?,2,'viewer')",space);
  let api=createPreview(store,{origin,management,project},()=>time);
  const restart=()=>{
    store.db.close();store=openStore(dir);
    api=createPreview(store,{origin,management,project},()=>time);
  };
  const loginAgain=()=>{
    users[1]=secret();
    store.run('INSERT INTO web VALUES(?,?,?)',hash(users[1]),2,time+3600000);
  };
  const call=(name,body={},user=1)=>api.request('preview'+name,{project,...body},users[user]);
  const publish=(version='r1',text='value')=>{
    const blobs={};
    const files=['interactive/index.html','static/index.html','static/DEV-01.html','interactive/Help.html'].map(path=>{
      const data=Buffer.from('<head></head><h1>'+text+'</h1>'),sha256=hash(data);
      blobs[sha256]=data.toString('base64');return {path,bytes:data.length,sha256};
    });
    return call('publish',{manifest:{version,entry:'index.html',routes:{'index.html':''},files},blobs,expected:null},0).digest;
  };
  const digest=publish();
  async function get(url,cookie='',opts={}){
    const headers={host:new URL(origin).host,cookie,origin:management,'content-type':'application/x-www-form-urlencoded',...opts.headers};
    const req=Object.assign(Readable.from(opts.form?[Buffer.from(opts.form)]:[]),{headers,method:opts.form?'POST':'GET',url});
    const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},end(b){this.body=b?.toString();}};
    await api.serve(req,res);return res;
  }
  const ticket=(file='index.html',id=digest)=>'ticket='+call('launch',{file,digest:id}).ticket;
  const launch=async form=>{
    const res=await get('/launch','',{form});assert.equal(res.statusCode,303);
    const view=res.headers.Location;
    return {view,asset:view.replace('/view/','/asset/'),cookie:res.headers['Set-Cookie'].split(';')[0]};
  };
  const draft=(path,content,embed=false)=>api.draft({project,path},users[1],{
    call:async(uid,tool,body,alive)=>{
      assert.equal(uid,2);assert.equal(tool,'get_file');assert.equal(body.path,path);assert.ok(alive());
      return {content,version:hash(content)};
    }
  },embed);
  return {get,ticket,launch,call,draft,publish,digest,restart,loginAgain,advance:ms=>time+=ms,revoke:()=>store.run('DELETE FROM memberships WHERE uid=2')};
}

test('预览默认关闭，拒绝同主机、无项目和 IP 别名',()=>{
  assert.equal(previewConfig({},'.',management),null);
  for(const host of ['admin.example','192.168.1.1','127.1','host/other','sample.']){
    assert.throws(()=>previewConfig({TEAM_PREVIEW_HOST:host,TEAM_PREVIEW_PROJECT:project},'.',management),status(400));
  }
});
test('短票据只能兑换一次，资源独立鉴权，过期与撤权拒绝读取',async t=>{
  const f=fixture(t);
  assert.throws(()=>f.call('list',{},2),status(403));
  assert.throws(()=>f.call('launch',{file:'index.html',digest:f.digest,project:'unknown'}),status(400));
  const old=f.ticket();f.advance(31000);
  assert.equal((await f.get('/launch','',{form:old})).statusCode,401);
  const form=f.ticket(),a=await f.launch(form),b=await f.launch(f.ticket('DEV-01.html'));
  assert.equal((await f.get('/launch','',{form})).statusCode,401);
  const iframe={headers:{'sec-fetch-dest':'iframe'}};
  assert.equal((await f.get(a.view,b.cookie)).statusCode,401);
  assert.equal((await f.get(a.asset,a.cookie)).statusCode,403);
  assert.equal((await f.get(a.asset,a.cookie,iframe)).statusCode,200);
  assert.match((await f.get(b.asset,b.cookie,iframe)).headers['Content-Security-Policy'],/script-src 'none'/);
  assert.equal((await f.get(b.asset.replace('static/DEV-01','interactive/Help'),b.cookie,iframe)).statusCode,404);
  f.revoke();
  assert.equal((await f.get(a.asset,a.cookie,iframe)).statusCode,403);
  f.advance(1800001);
  assert.equal((await f.get(b.view,b.cookie)).statusCode,401);
});
test('两版同时打开，回退不能污染页面，拒绝同名不同内容',async t=>{
  const f=fixture(t);
  assert.throws(()=>f.publish('r1','different'),status(409));
  const newer=f.publish('r2','newer');
  const a=await f.launch(f.ticket()),b=await f.launch(f.ticket('index.html',newer));
  f.call('activate',{expected:null,digest:newer},0);
  f.call('activate',{expected:newer,digest:f.digest},0);
  for(const [s,pattern] of [[a,/value/],[b,/newer/]]){
    const res=await f.get(s.asset,s.cookie,{headers:{'sec-fetch-dest':'iframe'}});
    assert.equal(res.statusCode,200);assert.match(res.body,pattern);
  }
});
test('增量上传按行读取，拒绝截断与重复哈希',async()=>{
  const payload=uploadPayload({project,expected:null,manifest:{version:'测试'},blobs:{[hash('demo')]:'ZGVtbw=='}});
  const parse=text=>{
    const bytes=Buffer.from(text);
    return previewUpload(Object.assign(Readable.from([...bytes].map(b=>Buffer.of(b))),{headers:{'content-length':bytes.length}}));
  };
  assert.equal((await parse(payload)).manifest.version,'测试');
  await assert.rejects(parse(payload.slice(0,-1)),status(400));
  await assert.rejects(parse(payload+payload.slice(payload.indexOf('\n')+1)),status(400));
});

test('固定预览地址跨会话重新鉴权，版本切换和撤权均不改变其指向',async t=>{
  const f=fixture(t),file='DEV-01.html',first=await f.launch(f.ticket(file));
  const locator='/p/'+project+'/'+f.digest+'/'+file;
  const page=await f.get(first.view,first.cookie);
  assert.equal(page.statusCode,200);
  assert(page.body.includes('/p/'+project+'/'+f.digest+'/'));
  assert(!page.body.includes(first.cookie));
  f.advance(1800001);
  assert.equal((await f.get(first.view,first.cookie)).statusCode,401);
  const second=f.publish('r2','changed');
  f.call('activate',{digest:second,expected:null},0);
  async function locate(){
    const res=await f.get(locator);
    assert.equal(res.statusCode,303);
    assert.equal(res.headers.Location,management+'/#preview='+project+'&digest='+f.digest+'&file='+file);
    assert(!res.headers['Set-Cookie']&&!res.body);
  }
  await locate();
  const fresh=await f.launch(f.ticket(file,f.digest));
  assert.notEqual(first.view,fresh.view);
  assert((await f.get(fresh.asset,fresh.cookie,{headers:{'sec-fetch-dest':'iframe'}})).body.includes('value'));
  f.revoke();await locate();
  assert.throws(()=>f.ticket(file),status(403));
  for(const suffix of ['..%2Ffile.html','https%3A%2F%2Fexample.invalid','x%00.html','x.html?q=1','%ZZ.html'])
    assert((await f.get(locator.replace(file,suffix))).statusCode>=400);
  assert.equal((await f.get(locator.replace(project,'another-project'))).statusCode,404);
});

test('次日重新打开同一个收藏地址，重建预览服务后只允许本人重新登录查看原版本',async t=>{
  const f=fixture(t), file='index.html';
  const path='/p/'+project+'/'+f.digest+'/'+file;
  const saved=(await f.get(path)).headers.Location;
  const first=await f.launch(f.ticket(file));
  f.advance(24*3600*1000);
  f.restart();
  assert.equal((await f.get(first.view,first.cookie)).statusCode,401);
  assert.equal((await f.get(path)).headers.Location,saved);
  assert.throws(()=>f.ticket(file),status(401));
  f.loginAgain();
  const fresh=await f.launch(f.ticket(file));
  assert.notEqual(fresh.view,first.view);
  assert.equal((await f.get(fresh.view,first.cookie)).statusCode,401);
  const page=await f.get(fresh.view,fresh.cookie);
  assert.equal(page.statusCode,200);
  assert(page.body.includes('/p/'+project+'/'+f.digest+'/'));
  assert.equal((await f.get(path)).headers.Location,saved);
});

test('工作稿直接作为新标签文档打开，单独授权，不能替换路径或变更确认版',async t=>{
  const f=fixture(t);
  const path='M07业务模块/报警.html',html='<button onclick="this.textContent=1">报警</button>';
  await assert.rejects(f.draft('source.js',html),status(400));
  await assert.rejects(f.draft(path,'<script src="missing.js"></script>'),status(422));
  const {ticket}=await f.draft(path,html);
  const {view,asset,cookie}=await f.launch('ticket='+ticket);
  assert.ok(decodeURIComponent(view).endsWith('/draft/'+path));
  const response=await f.get(view,cookie);
  assert.equal(response.body,html);
  assert.match(response.headers['Content-Security-Policy'],/sandbox allow-scripts;/);
  assert.equal((await f.get(view+'2',cookie)).statusCode,404);
  assert.equal((await f.get(asset,cookie)).statusCode,404);
  assert.equal((await f.get(view)).statusCode,401);
  assert.equal((await f.get(view,cookie,{headers:{'sec-fetch-dest':'iframe'}})).statusCode,404);
  assert.equal(f.call('list').versions.length,1);
  assert.equal(f.call('list').active,null);
  f.revoke();
  assert.equal((await f.get(view,cookie)).statusCode,403);
});

test('内嵌加载器只提供空壳，文档经当前查看权核验，与新标签共用资源约束',async t=>{
  const f=fixture(t),path='工作区/编辑.html',content='<script>document.title="probe"</script>';
  const view=await f.draft(path,content,true);
  assert.deepEqual(view,{content,version:hash(content)});
  assert.equal(f.call('list').versions.length,1);
  await assert.rejects(f.draft(path,'<img src="external.jpg">',true),status(422));
  for(const kind of ['team','studio']){
    const url='/embed?'+kind+'=11e8e05b-fc20-4c40-9d6b-cd0048bb827d';
    assert.equal((await f.get(url)).statusCode,403);
    const r=await f.get(url,'',{headers:{'sec-fetch-dest':'iframe'}});
    assert.equal(r.statusCode,200);
    assert.equal(r.headers['Set-Cookie'],undefined);
    assert.equal(r.headers['Cache-Control'],'no-store');
    assert.ok(!r.body.includes('probe')&&!r.body.includes(path));
    assert.ok(r.body.includes('top.postMessage')&&r.body.includes(management));
    assert.ok(r.body.includes('parent!==top'));
    const csp=r.headers['Content-Security-Policy'];
    assert.match(csp,/sandbox allow-scripts; default-src 'none'/);
    assert.doesNotMatch(csp,/allow-same-origin|allow-forms|allow-popups|allow-top-navigation|unsafe-eval/);
    if(kind==='team')assert.ok(csp.includes('frame-ancestors '+management));
  }
  f.revoke();
  await assert.rejects(f.draft(path,content,true),status(403));
});
