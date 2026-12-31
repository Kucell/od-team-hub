import {pageBytes} from './page-limits.mjs';
import {randomUUID} from 'node:crypto';
import {parse} from 'parse5';
import {z} from 'zod';
import {check,hash} from './store.mjs';
import {proposalFields} from './design-reviews.mjs';
import {previewStore} from './preview-store.mjs';

const label=z.string().trim().min(1).max(100).regex(/^[^\p{Cc}\p{Cf}]+$/u);
const key=z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,47}$/);
const entries=z.record(key,label);
const revision=z.string().regex(/^[0-9a-f]{64}$/);
export const binding=z.strictObject({catalogRevision:revision,capabilityId:key,title:label});
export const catalogFields={modules:entries,capabilities:entries,expected:revision.nullable()};
export const associateFields={binding,expected:z.number().int().positive().optional()};
export const pageId=z.uuid();
export const reviewFields={...proposalFields,pageId,version:revision,bindingRevision:z.number().int().positive(),catalogRevision:revision};

export function designPages(store,{origin='',previewProject}={}){
  const {db,one,all,run,tx,audit}=store;
  db.exec(`CREATE TABLE IF NOT EXISTS design_catalog(
    project TEXT PRIMARY KEY,revision TEXT NOT NULL,definition TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS design_pages(
    project TEXT NOT NULL,pageId TEXT NOT NULL,path TEXT NOT NULL,title TEXT NOT NULL,
    capabilityId TEXT NOT NULL,bindingRevision INTEGER NOT NULL,
    PRIMARY KEY(project,pageId),UNIQUE(project,path));`);
  if(!db.prepare('PRAGMA table_info(design_pages)').all().some(c=>c.name==='unbound'))
    db.exec('ALTER TABLE design_pages ADD COLUMN unbound INTEGER NOT NULL DEFAULT 0');
  const repo=previewProject?previewStore(store):null;
  function catalog(project){
    const row=one('SELECT * FROM design_catalog WHERE project=?',project);
    return row?{catalogRevision:row.revision,...JSON.parse(row.definition)}:{catalogRevision:null,modules:{},capabilities:{}};
  }
  const parent=code=>code.slice(0,code.lastIndexOf('-'));
  function configure(uid,project,{modules,capabilities,expected}){
    const space=store.spaces.binding(project)?.space;
    check(store.member(uid).role==='admin'||store.spaces.list(uid).some(s=>s.id===space&&['owner','manager'].includes(s.role)),403,'请由项目所属团队负责人或管理员配置目录');
    const sorted=obj=>Object.fromEntries(Object.keys(obj).sort().map(k=>[k,obj[k]]));
    const keys=Object.keys(capabilities);
    check(keys.length&&keys.length<=500&&Object.keys(modules).length<=100&&keys.every(k=>
      k.includes('-')&&!k.endsWith('-')&&Object.hasOwn(modules,parent(k))),400,'请提供有效的模块和二级分类，例如 M07 和 M07-01');
    const definition=JSON.stringify({modules:sorted(modules),capabilities:sorted(capabilities)});
    return tx(()=>{
      const old=catalog(project);
      if(old.catalogRevision===hash(definition))return old;
      check(old.catalogRevision===expected,409,'项目目录已更新，请重新查询');
      check(all('SELECT DISTINCT capabilityId FROM design_pages WHERE project=? AND unbound=0',project)
        .every(r=>Object.hasOwn(capabilities,r.capabilityId)),409,'请先转移仍在使用的分类下的页面');
      run('INSERT OR REPLACE INTO design_catalog VALUES(?,?,?)',project,hash(definition),definition);
      audit(uid,'配置设计目录',project+'/'+hash(definition));
      return catalog(project);
    });
  }
  function describe(row,cat=catalog(row.project)){
    const {project,capabilityId,pageId}=row,moduleId=parent(capabilityId);
    return {...row,unbound:!!row.unbound,moduleId,moduleName:cat.modules[moduleId],capabilityName:cat.capabilities[capabilityId],
      catalogRevision:cat.catalogRevision,routeKey:'page-'+pageId+'.html',
      url:origin+'/#'+new URLSearchParams({design:project,page:pageId}),
      ...(project===previewProject?{previewUrl:origin+'/#'+new URLSearchParams({draft:project,path:row.path})}:{})};
  }
  function list(project,files){
    const cat=catalog(project);
    const pages=all('SELECT * FROM design_pages WHERE project=? AND unbound=0 ORDER BY capabilityId,title,path',project).map(r=>describe(r,cat));
    const paths=new Set(pages.map(p=>p.path));
    return {...cat,pages,unassigned:files.filter(p=>/\.html?$/i.test(p)&&!paths.has(p))};
  }
  function byId(project,id){
    const row=one('SELECT * FROM design_pages WHERE project=? AND pageId=?',project,id);
    check(row,404,'该项目没有此设计页');
    return describe(row);
  }
  function byPath(project,path){
    const row=one('SELECT * FROM design_pages WHERE project=? AND path=? AND unbound=0',project,path);
    return row?describe(row):null;
  }
  function validate(project,info){
    const cat=catalog(project);
    check(info.catalogRevision===cat.catalogRevision,409,'目录已变化，请重新选择分类');
    check(Object.hasOwn(cat.capabilities,info.capabilityId),400,'该二级分类不在项目目录内');
  }
  function bindCore(uid,project,path,{binding:info,expected}){
    validate(project,info);
    const raw=one('SELECT * FROM design_pages WHERE project=? AND path=?',project,path);
    const old=raw?describe(raw):null;
    if(old&&!old.unbound&&old.capabilityId===info.capabilityId&&old.title===info.title)return old;
    check(old?.bindingRevision===expected,409,'页面已关联或目录位置已变更，请重新读取后确认');
    if(old)run('UPDATE design_pages SET unbound=0,capabilityId=?,title=?,bindingRevision=bindingRevision+1 WHERE project=? AND path=?',
      info.capabilityId,info.title,project,path);
    else run('INSERT INTO design_pages(project,pageId,path,title,capabilityId,bindingRevision,unbound) VALUES(?,?,?,?,?,1,0)',
      project,randomUUID(),path,info.title,info.capabilityId);
    audit(uid,'关联设计页',project+'/'+path+' → '+info.capabilityId);
    return byPath(project,path);
  }
  function bind(uid,project,path,args){
    return tx(()=>bindCore(uid,project,path,args));
  }
  function bindBulk(uid,project,{items,catalogRevision}){
    check(Array.isArray(items)&&items.length&&items.length<=500,400,'请提供待关联页面清单（1–500 项）');
    return tx(()=>{
      const cat=catalog(project);
      if(catalogRevision!=null)check(catalogRevision===cat.catalogRevision,409,'目录已变化，请重新查询');
      const results=items.map(item=>{
        check(item&&typeof item.path==='string',400,'页面路径无效');
        if(item.version!=null)check(typeof item.version==='string',400,'页面版本无效');
        return {path:item.path,page:bindCore(uid,project,item.path,{binding:item.binding,expected:item.expected})};
      });
      return {items:results};
    });
  }
  function unbind(uid,project,{pageId,path,expected}){
    check(store.level(uid,project)===2,403,'项目权限不足');
    check(pageId||path,400,'请提供 pageId 或 path');
    return tx(()=>{
      const row=pageId?one('SELECT * FROM design_pages WHERE project=? AND pageId=?',project,pageId)
        :one('SELECT * FROM design_pages WHERE project=? AND path=? AND unbound=0',project,path);
      check(row&&!row.unbound,404,'该项目没有此设计页');
      check(expected===row.bindingRevision,409,'页面关联已变化，请重新读取后确认');
      const review=one('SELECT id FROM design_reviews WHERE project=? AND pageId=? ORDER BY id DESC LIMIT 1',project,row.pageId);
      if(review){
        const last=one('SELECT action FROM design_decisions WHERE reviewId=? ORDER BY id DESC LIMIT 1',review.id);
        const state=last?.action==='approve'?'final':last?.action==='return'?'returned':last?.action==='revoke'?'revoked':'pending';
        check(state!=='pending',409,'页面存在在途评审，请先处理后再解除关联');
      }
      run('UPDATE design_pages SET unbound=1,bindingRevision=bindingRevision+1 WHERE project=? AND pageId=?',project,row.pageId);
      audit(uid,'解除设计页关联',project+'/'+row.path);
      return {pageId:row.pageId,path:row.path,unbound:true,bindingRevision:row.bindingRevision+1};
    });
  }
  // Read-only deterministic scoring. Never writes; candidates require explicit human confirmation.
  function suggest(project,files){
    const cat=catalog(project),bound=all('SELECT * FROM design_pages WHERE project=? AND unbound=0',project);
    const boundPaths=new Set(bound.map(p=>p.path));
    const html=files.filter(p=>/\.html?$/i.test(p)&&!boundPaths.has(p));
    const dir=p=>p.includes('/')?p.slice(0,p.lastIndexOf('/')):'';
    const titleOf=p=>{const base=p.split('/').at(-1);return base.replace(/^M\d{2}-\d{2}_/,'').replace(/\.html?$/i,'');};
    const bigrams=s=>{const out=new Set();const clean=s.replace(/[\s_\-./]/g,'');for(let i=0;i<clean.length-1;i++)out.add(clean.slice(i,i+2));return out;};
    const hits=(title,name)=>{if(!title||!name)return false;if(name.includes(title)||title.includes(name))return title.length>=2;const a=bigrams(title),b=bigrams(name);let n=0;for(const g of a)if(b.has(g))n++;return n>=2;};
    const items=[],unresolved=[];
    for(const path of html){
      const base=path.split('/').at(-1),title=titleOf(path);
      const prefix=/^(M\d{2}-\d{2})_/.exec(base)?.[1];
      const scores=new Map();let conflict;
      const add=(cap,score,source)=>{if(!scores.has(cap))scores.set(cap,{score:0,sources:[]});const s=scores.get(cap);s.score+=score;if(!s.sources.includes(source))s.sources.push(source);};
      if(prefix){
        if(Object.hasOwn(cat.capabilities,prefix)){
          add(prefix,0.6,'prefix');
          const moduleId=prefix.slice(0,prefix.indexOf('-')),top=dir(path).split('/')[0]||'';
          if(top&&/^M\d{2}/.test(top)){
            if(top.startsWith(moduleId))add(prefix,0.3,'directory');
            else conflict='prefix-directory-mismatch';
          }else if(top&&top.startsWith(moduleId))add(prefix,0.3,'directory');
        }else conflict='unknown-prefix';
      }else{
        const parent=dir(path),group=new Map();
        for(const row of bound)if(dir(row.path)===parent)group.set(row.capabilityId,(group.get(row.capabilityId)||0)+1);
        const top=[...group.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))[0];
        if(top)add(top[0],0.5,'same-dir');
      }
      for(const [cap,name] of Object.entries(cat.capabilities))if(hits(title,name))add(cap,0.3,'keyword');
      const candidates=[...scores.entries()].map(([capabilityId,v])=>({path,capabilityId,score:Math.min(1,Number(v.score.toFixed(2))),sources:v.sources}))
        .filter(c=>c.score>=0.5).sort((a,b)=>b.score-a.score||a.capabilityId.localeCompare(b.capabilityId));
      if(!candidates.length){unresolved.push({path,...(conflict?{conflict}:{conflict:'no-capability'})});continue;}
      for(const c of candidates.slice(0,3))items.push({...c,...(conflict?{conflict}:{})});
    }
    return {project,items,unresolved};
  }
  // A standalone review is never eligible for activation as a project baseline.
  function review(uid,page,text,version,args,record){
    const {project,routeKey}=page;
    check(project===previewProject&&repo,409,'该项目尚未配置独立交互预览站');
    check(page.bindingRevision===args.bindingRevision&&page.catalogRevision===args.catalogRevision&&version===args.version,
      409,'目录或页面已更新，请核对最新版本');
    check(Buffer.byteLength(text)<=pageBytes,413,'单页评审上限为 8 MiB');
    checkStandalone(text);
    const meta=JSON.stringify({...page,url:undefined,previewUrl:undefined,version,proposal:args.proposal,proposalRevision:args.proposalRevision,changes:args.changes});
    const name='单页评审 · '+hash(meta).slice(0,24);
    const entry='index.html',files=[],blobs={};
    for(const [path,value] of [['static/'+entry,text],['interactive/'+entry,text],['static/'+routeKey,text],
      ['interactive/'+routeKey,text],['static/page.json',meta]]){
      const sha256=hash(value);
      files.push({path,bytes:Buffer.byteLength(value),sha256});
      blobs[sha256]=Buffer.from(value).toString('base64');
    }
    const active=one('SELECT digest FROM preview_active WHERE project=?',project)?.digest??null;
    return repo.publish(project,uid,active,{version:name,entry,routes:{[entry]:'',[routeKey]:routeKey},files},blobs,
      ({digest})=>record({page,version,digest,reviewUrl:origin+'/#'+new URLSearchParams({preview:project,digest,file:routeKey})}));
  }
  return {catalog,configure,list,byId,byPath,validate,bind,bindBulk,unbind,suggest,review};
}

// Reject ordinary external dependencies up front. Runtime isolation remains the preview site's CSP.
export function checkStandalone(text){
  const nodes=[parse(text)];
  const message='独立预览仅支持自包含 HTML。请内联资源或使用完整项目交互包评审。';
  const css=s=>check(!/@import\b|url\(\s*["']?(?!data:|#)[^"')\s]/i.test(s),422,message);
  while(nodes.length){
    const n=nodes.pop();
    if(n.childNodes)nodes.push(...n.childNodes);
    if(n.content)nodes.push(n.content);
    if(n.tagName==='style')css(n.childNodes.map(c=>c.value).join(''));
    for(const {name,value} of n.attrs||[]){
      if(name==='style')css(value);
      if(['src','srcset','poster'].includes(name)||name==='href'&&n.tagName!=='a')
        check(/^(data:|#)/i.test(value.trim()),422,message);
    }
  }
}
