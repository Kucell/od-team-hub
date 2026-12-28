import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync,mkdtempSync,rmSync,existsSync,readFileSync} from 'node:fs';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {openStore,secret,hash,check} from '../../../src/store.mjs';
import {controller} from '../../../src/api.mjs';
import {projectService} from '../../../src/projects.mjs';
import {safePath,sniffAsset,sanitizeContent,wrapUntrusted,caseConflict,contentType} from '../../../src/file-ops.mjs';
import {buildProjectContext} from '../../../src/context-assembly.mjs';

const project='demo',origin='https://team.example:7457';
const config={project,modules:{M07:'报警',M11:'脚本'},capabilities:{'M07-01':'报警规则与状态','M07-02':'报警历史与查询'},expected:null};

async function fixture(t,options={origin,previewProject:project}){
  mkdirSync('.test-tmp/debug/temp',{recursive:true});
  const dir=mkdtempSync(resolve('.test-tmp/debug/temp/w-')),socket=dir+'/s';
  const files=new Map(),folders=new Set(),calls={mkdir:0,remove:0,upload:0,rename:0};
  const keyOf=path=>project+'/'+path;
  const text=p=>/.(?:html?|css|md|svg|txt|tsx?|jsx?|json)$/i.test(p);
  const list=()=>[...files.keys()].map(k=>({path:k.slice(project.length+1),name:k.split('/').pop(),size:Buffer.byteLength(files.get(k)),mtime:1}));
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url,'http://x');
    const parts=url.pathname.split('/').filter(Boolean);
    const id=parts[2],op=parts[3],rest=parts.slice(4);
    const send=(code,body)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(body===undefined?'':JSON.stringify(body));};
    if(!id)return send(200,{projects:[{id:project,name:'演示项目'}]});
    const key=path=>id+'/'+path;
    if(op==='raw'){const p=rest.map(decodeURIComponent).join('/');const v=files.get(key(p));return v==null?send(404):res.end(Buffer.from(v));}
    if(op==='files'&&rest.length===1&&rest[0]==='rename'&&req.method==='POST'){
      let raw='';for await(const c of req)raw+=c;const {from,to}=JSON.parse(raw);calls.rename++;
      if(!files.has(key(from)))return send(404);if(files.has(key(to)))return send(409);
      files.set(key(to),files.get(key(from)));files.delete(key(from));return send(200,{});
    }
    if(op==='folders'){
      if(req.method==='GET')return send(200,{folders:[...folders].map(p=>({path:p,type:'dir',size:0,mtime:1}))});
      let raw='';for await(const c of req)raw+=c;
      if(req.method==='POST'){const {name}=JSON.parse(raw);calls.mkdir++;check(name&&!name.includes('..'),400);const segs=name.split('/');for(let i=1;i<=segs.length;i++)folders.add(segs.slice(0,i).join('/'));return send(200,{});}
      if(req.method==='DELETE'){const {path}=JSON.parse(raw);for(const f of [...folders])if(f===path||f.startsWith(path+'/'))folders.delete(f);for(const k of [...files.keys()])if(k===key(path)||k.startsWith(key(path)+'/'))files.delete(k);return send(200,{});}
    }
    if(op==='files'){
      if(req.method==='GET')return send(200,{files:list()});
      if(req.method==='POST'){
        let raw=Buffer.alloc(0);for await(const c of req)raw=Buffer.concat([raw,c]);
        const type=req.headers['content-type']||'';
        if(type.startsWith('multipart/form-data')){
          const bnd=Buffer.from('--'+type.split('boundary=')[1]);
          const parts=[];let pos=0;
          while(true){
            const s=raw.indexOf(bnd,pos);if(s<0)break;
            const e=raw.indexOf(bnd,s+bnd.length);if(e<0)break;
            const part=raw.subarray(s+bnd.length+2,e-2),h=part.indexOf('\r\n\r\n');
            if(h>=0)parts.push({headers:part.subarray(0,h).toString('utf8'),body:part.subarray(h+4)});
            pos=e;
          }
          const fieldName=p=>/name="([^"]+)"/.exec(p.headers)?.[1];
          const filePart=parts.find(p=>/filename=/.test(p.headers));
          const name=parts.find(p=>fieldName(p)==='name')?.body.toString('utf8').trim()||filePart?.headers.match(/filename="([^"]+)"/)?.[1];
          calls.upload++;files.set(key(name),filePart?.body||Buffer.alloc(0));return send(200,{});
        }
        const b=JSON.parse(raw.toString());
        if(files.has(key(b.name))&&b.overwrite===false)return send(409,{});
        files.set(key(b.name),Buffer.from(b.content||'',b.encoding==='base64'?'base64':'utf8'));return send(200,{});
      }
      if(rest[0]&&req.method==='DELETE'){const p=decodeURIComponent(rest[0]);if(!files.has(key(p)))return send(404);files.delete(key(p));calls.remove++;return send(200,{});}
    }
    if(op==='search'){const q=(url.searchParams.get('q')||'').toLowerCase();const matches=[];for(const [k,v] of files)if(k.startsWith(id+'/')&&text(k)){const lines=v.toString().split('\n');lines.forEach((line,i)=>{if(line.toLowerCase().includes(q))matches.push({file:k.slice(id.length+1),line:i+1,snippet:line.slice(0,80)});});}return send(200,{matches});}
    send(404);
  });
  server.listen(socket);await once(server,'listening');
  const store=openStore(dir);
  for(const [name,role] of [['平台管理员','admin'],['林晓','editor'],['陈晨','editor'],['王宁','viewer']]){
    const uid=store.run('INSERT INTO users(name,email,role) VALUES(?,?,?)',name,name+'@example.invalid',role).lastInsertRowid;
    store.run('UPDATE users SET pass=? WHERE id=?',secret(),uid);
  }
  const space=store.spaces.mutate(1,'newteam',{name:'演示团队',owner:2}).space;
  store.run("INSERT INTO memberships VALUES(?,3,'editor'),(?,4,'viewer')",space,space);
  store.spaces.bind(2,space,project,'shared');
  const sessions=[null,secret(),secret(),secret(),secret()];
  for(let i=1;i<5;i++)store.run('INSERT INTO web VALUES(?,?,?)',hash(sessions[i]),i,Date.now()+3600000);
  const service=projectService(store,socket,dir,options);
  const web=controller(store,service,{publicHost:'sample',hostFingerprint:'SHA256:sample'},{host:'127.0.0.1',sshPort:7458});
  const as=uid=>(action,params={})=>web(action,params,sessions[uid],{});
  files.set(keyOf('M07业务模块/报警业务模块候选.html'),'<html><body><script>alert(1)</script><div onclick="x()">报警规则</div></body></html>');
  files.set(keyOf('M07业务模块/报警历史.html'),'<html><body>报警历史</body></html>');
  files.set(keyOf('M11脚本/other.html'),'<html><body>其他</body></html>');
  files.set(keyOf('M99-01_未知.html'),'<html><body>未知模块</body></html>');
  t.after(async()=>{store.db.close();server.close();await once(server,'close');rmSync(dir,{recursive:true});assert.ok(!existsSync(dir));});
  return {store,service,web,as,files,folders,calls,space};
}

test('文件路径、资产魔数、内容净化与不可信包装',()=>{
  assert.equal(safePath('a/b.html',{kind:'text'}),'a/b.html');
  assert.equal(safePath('img/a.png',{kind:'asset'}),'img/a.png');
  for(const bad of ['../x.html','a/.file-versions/x','a/.live-artifacts/y.html','a.png.exe','a/'])assert.throws(()=>safePath(bad,{kind:'any'}),/路径|资产/);
  assert.throws(()=>safePath('a.svg',{kind:'asset'}),/资产/);
  assert.throws(()=>safePath('a.html',{kind:'asset'}),/资产/);
  assert.equal(caseConflict(['A/B.html'],'a/b.html'),'A/B.html');
  assert.equal(caseConflict(['A/B.html'],'A/B.html','A/B.html'),null);
  assert.throws(()=>sniffAsset('a.png',Buffer.from('not png')),/不匹配/);
  assert.ok(sniffAsset('a.png',Buffer.from([0x89,0x50,0x4e,0x47,0,0])));
  const clean=sanitizeContent('<div onclick="x()">a</div><script>evil()</script><a href="javascript:alert(1)">b</a>');
  assert.doesNotMatch(clean,/script|onclick|javascript:/i);
  assert.equal(wrapUntrusted('a.html','x'),'<<<OD_UNTRUSTED path="a.html">>>\nx\n<<<END_OD_UNTRUSTED>>>');
  assert.equal(contentType('a.PNG'),'image/png');
});

test('事务嵌套与异常整体回滚，幂等缓存、摘要冲突与截断',async t=>{
  const {store,service,files,calls}=await fixture(t);
  store.run('CREATE TABLE IF NOT EXISTS t1(v TEXT)');
  assert.throws(()=>store.tx(()=>{store.run("INSERT INTO t1 VALUES('a')");store.tx(()=>{store.run("INSERT INTO t1 VALUES('b')");throw Error('boom')});}),/boom/);
  assert.equal(store.one('SELECT COUNT(*) n FROM t1').n,0);
  store.tx(()=>{store.tx(()=>store.run("INSERT INTO t1 VALUES('c')"));});
  assert.equal(store.one('SELECT COUNT(*) n FROM t1').n,1);
  const rid='A'.repeat(43);
  const first=await service.call(2,'create_folder',{project,path:'x',requestId:rid});
  const second=await service.call(2,'create_folder',{project,path:'x',requestId:rid});
  assert.deepEqual(second,first);
  assert.equal(calls.mkdir,1);
  await assert.rejects(()=>service.call(2,'create_folder',{project,path:'y',requestId:rid}),/请求内容不同/);
  const big=await store.idempotent(2,'big',rid,'d',null,async()=>({s:'x'.repeat(70000)}));
  assert.equal(big.s.length,70000);
  const cached=await store.idempotent(2,'big',rid,'d',null,async()=>{throw Error('should not run');});
  assert.equal(cached.truncated,true);
  assert.match(cached.resultHash,/^[0-9a-f]{64}$/);
  store.run('UPDATE idempotency SET at=?',Date.now()-25*3600000);
  const cleaned=store.cleanup();
  assert.ok(cleaned.idempotency>0);
  assert.ok(files.size>0);
});

test('文件管理工具：列表、目录、改名、软删除/恢复、硬删除、上传与下载',async t=>{
  const {service,as,files,folders,calls}=await fixture(t);
  const listed=await as(4)('filelist',{project});
  assert.equal(listed.files.length,4);
  assert.ok(listed.files.every(f=>f.kind==='text'));
  await assert.rejects(()=>as(4)('createdir',{project,path:'newdir'}),/项目权限不足/);
  await as(3)('createdir',{project,path:'sub/newdir'});
  assert.ok(folders.has('sub')&&folders.has('sub/newdir'));
  await assert.rejects(()=>as(3)('createdir',{project,path:'SUB'}),/同名路径/);
  await as(3)('renamepath',{project,from:'M11脚本/other.html',to:'M11脚本/renamed.html'});
  assert.ok(files.has(project+'/M11脚本/renamed.html')&&!files.has(project+'/M11脚本/other.html'));
  await assert.rejects(()=>as(3)('renamepath',{project,from:'M11脚本/other.html',to:'x.html'}),/不存在/);
  const del=await as(3)('deletepath',{project,path:'M07业务模块/报警历史.html'});
  assert.ok(del.trashId);
  assert.ok(!files.has(project+'/M07业务模块/报警历史.html'));
  assert.equal(calls.remove,1);
  const trash=await as(4)('trashlist',{project});
  assert.equal(trash.items.length,1);
  const restored=await as(3)('restorepath',{project,id:del.trashId});
  assert.equal(restored.path,'M07业务模块/报警历史.html');
  assert.ok(files.has(project+'/M07业务模块/报警历史.html'));
  assert.equal((await as(4)('trashlist',{project})).items.length,0);
  await assert.rejects(()=>as(3)('deletepath',{project,path:'M07业务模块/报警历史.html',confirm:'M07业务模块/报警历史.html'}),/硬删除/);
  await as(2)('deletepath',{project,path:'M07业务模块/报警历史.html',confirm:'M07业务模块/报警历史.html'});
  assert.ok(!files.has(project+'/M07业务模块/报警历史.html'));
  const trashed=await as(3)('deletepath',{project,path:'M11脚本/renamed.html'});
  await assert.rejects(()=>as(3)('deletepath',{project,path:'M11脚本/renamed.html'}),/回收站/);
  await assert.rejects(()=>as(3)('deletepath',{project,path:'M11脚本/renamed.html',confirm:'M11脚本/renamed.html'}),/硬删除/);
  const purged=await as(2)('deletepath',{project,path:'M11脚本/renamed.html',confirm:'M11脚本/renamed.html'});
  assert.equal(purged.hard,true);
  assert.equal(purged.trashId,trashed.trashId);
  assert.equal((await as(4)('trashlist',{project})).items.length,0);
  const png=Buffer.from([0x89,0x50,0x4e,0x47,1,2,3,4]);
  await assert.rejects(()=>as(3)('uploadasset',{project,path:'img/bad.png',base64:Buffer.from('nope').toString('base64')}),/不匹配|扩展名|路径/);
  const up=await as(3)('uploadasset',{project,path:'M07业务模块/icon.png',base64:png.toString('base64')});
  assert.equal(up.bytes,png.length);
  assert.equal(calls.upload,1);
  const dl=await service.call(4,'download_file',{project,path:'M07业务模块/icon.png'});
  assert.equal(dl.type,'image/png');
  assert.deepEqual(Buffer.from(dl.body),png);
  assert.equal(dl.filename,'icon.png');
  const found=await as(4)('searchfiles',{project,q:'报警规则'});
  assert.ok(found.matches.some(m=>m.file.endsWith('报警业务模块候选.html')));
  files.set('demo/sub/newdir/item.html','<html><body>item</body></html>');
  const nested=await as(3)('deletepath',{project,path:'sub/newdir/item.html'});
  assert.ok(nested.trashId);
  assert.ok((await as(4)('trashlist',{project})).items.some(x=>x.path==='sub/newdir/item.html'));
  await assert.rejects(()=>as(3)('deletepath',{project,path:'sub/newdir',confirm:'sub/newdir'}),/硬删除/);
  const dirPurged=await as(2)('deletepath',{project,path:'sub/newdir',confirm:'sub/newdir'});
  assert.equal(dirPurged.hard,true);
  assert.ok(!(await as(4)('trashlist',{project})).items.some(x=>x.path==='sub/newdir/item.html'));
});

test('目录关联：解绑保留 pageId、批量事务回滚、建议候选与只读入口',async t=>{
  const {as,files}=await fixture(t);
  const {catalogRevision}=await as(2)('setcatalog',{...config,expected:null});
  const file={project,path:'M07业务模块/报警业务模块候选.html'};
  const version=hash(files.get('demo/'+file.path));
  const bound=await as(3)('associatepage',{...file,version,binding:{catalogRevision,capabilityId:'M07-01',title:'报警规则'}});
  const pageId=bound.page.pageId;
  const rebind=await as(3)('associatepage',{...file,version,binding:{catalogRevision,capabilityId:'M07-02',title:'报警规则'},expected:bound.page.bindingRevision});
  assert.equal(rebind.page.pageId,pageId);
  const unbound=await as(3)('unbind',{project,pageId,expected:rebind.page.bindingRevision});
  assert.equal(unbound.unbound,true);
  const pageRead=await as(4)('designpage',{project,pageId});
  assert.equal(pageRead.page.unbound,true);
  await assert.rejects(()=>as(3)('unbind',{project,pageId,expected:rebind.page.bindingRevision}),/没有此设计页/);
  const again=await as(3)('associatepage',{...file,version,binding:{catalogRevision,capabilityId:'M07-02',title:'报警规则'},expected:unbound.bindingRevision});
  assert.equal(again.page.pageId,pageId);
  assert.equal(again.page.unbound,false);
  await assert.rejects(()=>as(3)('associatebulk',{project,catalogRevision,items:[
    {path:'M07业务模块/报警历史.html',binding:{catalogRevision,capabilityId:'M07-02',title:'报警历史'}},
    {path:'M11脚本/other.html',binding:{catalogRevision,capabilityId:'M99-01',title:'不存在'}}]}),/不在项目目录内/);
  assert.equal((await as(4)('designcatalog',{project})).pages.length,1);
  const bulk=await as(3)('associatebulk',{project,catalogRevision,items:[
    {path:'M07业务模块/报警历史.html',binding:{catalogRevision,capabilityId:'M07-02',title:'报警历史'}}]});
  assert.equal(bulk.items.length,1);
  assert.equal((await as(4)('designcatalog',{project})).pages.length,2);
  const suggested=await as(4)('suggestassociations',{project});
  assert.ok(Array.isArray(suggested.items)&&Array.isArray(suggested.unresolved));
  assert.ok(suggested.unresolved.some(u=>u.path==='M99-01_未知.html'&&u.conflict==='unknown-prefix'));
  assert.ok(suggested.unresolved.some(u=>u.path==='M11脚本/other.html'&&u.conflict==='no-capability'));
  const cat=await as(4)('designcatalog',{project});
  await as(2)('setcatalog',{...config,modules:{M07:'报警',M11:'脚本',M02:'设备'},capabilities:{...config.capabilities,'M02-01':'设备列表'},expected:cat.catalogRevision});
});

test('上下文装配：范围、预算截断、净化包装与外发边界',async t=>{
  const {as,service}=await fixture(t);
  const none=await as(4)('assemblecontext',{project,scope:'none'});
  assert.equal(none.text,'');
  await assert.rejects(()=>as(4)('assemblecontext',{project,scope:'project'}),/整项目装配仅允许本机 CLI 提交/);
  await assert.rejects(()=>as(4)('assemblecontext',{project,scope:'current'}),/需要 path/);
  const current=await as(4)('assemblecontext',{project,scope:'current',path:'M07业务模块/报警业务模块候选.html'});
  assert.match(current.text,/<<<OD_UNTRUSTED path="M07业务模块\/报警业务模块候选.html">>>/);
  assert.doesNotMatch(current.text,/script|onclick/i);
  assert.ok(current.bytes>0&&current.estimatedTokens>0);
  const module=await as(4)('assemblecontext',{project,scope:'module',path:'M07业务模块/报警业务模块候选.html'});
  assert.equal(module.pages.length,2);
  await assert.rejects(()=>service.call(2,'assemble_context',{project,scope:'project'}),/整项目装配仅允许本机 CLI 提交/);
  const projectScope=await service.assemble(2,project,{scope:'project'},{allowProject:true});
  assert.ok(projectScope.pages.length>=1);
  const clipped=await buildProjectContext({project,scope:'current',path:'a.html',budget:1000,
    list:async()=>[{path:'a.html',size:9000}],read:async()=>'x'.repeat(9000),guard:async()=>{}});
  assert.equal(clipped.truncated,true);
  assert.match(clipped.text,/内容已截断/);
  const stats=await service.call(4,'context_stats',{project});
  assert.ok(stats.planned>=1);
  await assert.rejects(()=>as(4)('modelproxy',{op:'chat',base:'https://example.invalid/v1',key:'k',model:'m',messages:[{role:'user',content:'<<<OD_UNTRUSTED path="a">>> hi'}]}),/装配上下文不可经中转发送/);
});

test('studio-bridge：scope 仅允许 none/current/module（源码级断言）',async()=>{
  const bridge=readFileSync(new URL('../../../web/studio-bridge.js',import.meta.url),'utf8');
  assert.match(bridge,/if\(!\['none','current','module'\]\.includes\(scope\)\)return json\(\{error:'上下文范围无效'\},400\)/);
  assert.match(bridge,/const scope=body\.scope==null\?'none':String\(body\.scope\);/);
});

test('team.js：文件管理根目录不发送空 dir（源码级断言）',()=>{
  const ui=readFileSync(new URL('../../../web/team.js',import.meta.url),'utf8');
  assert.match(ui,/api\('filelist',dir\?\{project,dir\}:\{project\}\)/);
  assert.doesNotMatch(ui,/api\('filelist',\{project,dir\}\)/);
});
