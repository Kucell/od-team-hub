import {designReviews} from './design-reviews.mjs';
import {designPages} from './design-pages.mjs';
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {check,hash} from './store.mjs';
import {componentLocks,regions,region,replaceRegion} from './components.mjs';
import {revisionStore} from './revisions.mjs';
import {fileManager,safePath} from './file-ops.mjs';
import {buildProjectContext} from './context-assembly.mjs';

const projectId=/^[a-zA-Z0-9_-]{1,100}$/;
function safeFile(file) {
  return typeof file==='string' && file.length<=220 && file.split('/').every(part=>
    /^[\p{L}\p{N}_-][\p{L}\p{N} _.()-]{0,89}$/u.test(part) && !/[. ]$/.test(part)) &&
    /\.(?:html?|css|md|svg|txt|tsx?|jsx?|json)$/i.test(file);
}
function request(socketPath,path,body,raw=false,options={}) {
  const {timeout=10000,contentType='application/json',method,payload:rawPayload,maxBytes=2097152}=options;
  const payload=rawPayload!==undefined?rawPayload:(body===undefined||body===null?undefined:Buffer.from(JSON.stringify(body)));
  const verb=method||(payload?'POST':'GET');
  return new Promise((resolve,reject)=>{
    const req=http.request({socketPath,path,method:verb,agent:false,
      headers:{Host:'127.0.0.1:7456','Content-Type':contentType,Authorization:'Bearer '+process.env.OD_API_TOKEN,...(payload?{'Content-Length':payload.length}:{})}},res=>{
      const chunks=[];let size=0;
      res.on('error',reject);
      res.on('data',chunk=>{
        size+=chunk.length;
        if(size>maxBytes)res.destroy(Object.assign(Error('内容过大'),{status:413}));
        else chunks.push(chunk);
      });
      res.on('end',()=>{
        try {
          check(res.statusCode===200||res.statusCode===201,[404,409].includes(res.statusCode)?res.statusCode:502,'OpenDesign 请求失败');
          const buffer=Buffer.concat(chunks);
          if(raw==='buffer')return resolve(buffer);
          const text=new TextDecoder('utf-8',{fatal:true}).decode(buffer);
          resolve(raw?text:JSON.parse(text));
        }catch(e){reject(e);}
      });
    });
    req.on('error',reject);
    req.setTimeout(timeout,()=>req.destroy(Error('upstream timeout')));
    req.end(payload);
  });
}
export function listProjectFiles(socket,id,options){return request(socket,'/api/projects/'+id+'/files',undefined,false,options);}
export function readProjectFile(socket,id,file,options={}){
  return request(socket,'/api/projects/'+id+'/raw/'+file.split('/').map(encodeURIComponent).join('/'),undefined,options.binary?'buffer':true,options);
}
function multipart(fields,file){
  const boundary='----odteam'+randomBytes(12).toString('hex');
  const parts=[];
  for(const [name,value] of Object.entries(fields))if(value!==undefined&&value!==null)
    parts.push(Buffer.from('--'+boundary+'\r\nContent-Disposition: form-data; name="'+name+'"\r\n\r\n'+String(value)+'\r\n'));
  parts.push(Buffer.from('--'+boundary+'\r\nContent-Disposition: form-data; name="'+file.field+'"; filename="'+String(file.name).replace(/["\r\n]/g,'')+'"\r\nContent-Type: application/octet-stream\r\n\r\n'));
  parts.push(file.data);parts.push(Buffer.from('\r\n--'+boundary+'--\r\n'));
  return {boundary,body:Buffer.concat(parts)};
}
function stable(value){
  if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
const requestIdPattern=/^(?:[A-Za-z0-9_-]{43}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
const fileTools={
  list_folders:{write:false,kind:'folder'},
  create_folder:{write:true,kind:'folder'},
  rename_path:{write:true,kind:'file'},
  delete_path:{write:true,kind:'file'},
  restore_path:{write:true,kind:'trash'},
  search_files:{write:false,kind:'query'},
  get_artifact:{write:false,kind:'artifact'},
  suggest_associations:{write:false,kind:'query'},
  upload_asset:{write:true,kind:'asset'},
  download_file:{write:false,kind:'file'},
  list_trash:{write:false,kind:'trash'}
};
export function projectService(store,socket,root,options) {
  const pages=designPages(store,options),reviews=designReviews(store,pages,options);
  const {run,one,level,audit,member,spaces,tx}=store;
  const api=(...args)=>request(socket,...args);
  const locks=componentLocks(store);
  const historyFor=revisionStore(store);
  const queues=new Map();
  // Keep the daemon manifest single-writer. A waiting save must re-read the latest page.
  async function serialized(project,operation){
    const queue=queues.get(project)??{tail:Promise.resolve(),size:0};
    check(queue.size<24,429,'项目保存队列已满，请稍后重试');
    queues.set(project,queue);
    queue.size++;
    const result=queue.tail.then(operation);
    queue.tail=result.catch(()=>{});
    try{return await result;}
    finally{if(--queue.size===0)queues.delete(project);}
  }
  async function projects(uid,management=false) {
    const {projects}=await api('/api/projects');
    const admin=member(uid).role==='admin';
    return projects.flatMap(p=>{
      if(!projectId.test(p.id))return [];
      const access=spaces.access(uid,p.id);
      const legacy=management&&admin&&access.space===null&&one('SELECT 1 FROM grants WHERE project=?',p.id);
      return access.level||legacy?[{id:p.id,name:p.name,...access}]:[];
    });
  }
  async function create(uid,name,space,visibility='shared') {
    spaces.canCreate(uid,space);
    const id='team-'+crypto.randomUUID();
    audit(uid,'创建项目',id,'请求');
    await api('/api/projects',{id,name,skipDiscoveryBrief:true});
    // An interrupted creation stays inaccessible until explicitly reconciled.
    tx(()=>spaces.bind(uid,space,id,visibility));
    audit(uid,'创建项目',id);return {id};
  }
  // The daemon is isolated, with this process as the sole team writer.
  async function guardPath(id,file) {
    let current=root;
    for(const part of [id,...file.split('/')]) {
      current=join(current,part);
      try {
        const stat=await lstat(current);
        check(!stat.isSymbolicLink()&&(stat.isDirectory()||stat.isFile()&&stat.nlink===1));
      } catch(e) {if(e.code==='ENOENT')return;throw e;}
    }
  }
  // Daemon adapter for team file management; all writes go through this process.
  const encodePath=file=>file.split('/').map(encodeURIComponent).join('/');
  const daemon={
    list:project=>api('/api/projects/'+project+'/files'),
    listFolders:project=>api('/api/projects/'+project+'/folders'),
    mkdir:(project,path)=>api('/api/projects/'+project+'/folders',{name:path}),
    rename:(project,from,to)=>api('/api/projects/'+project+'/files/rename',{from,to}),
    remove:(project,path)=>api('/api/projects/'+project+'/files/'+encodeURIComponent(path),undefined,false,{method:'DELETE'}),
    deleteFolder:(project,path)=>api('/api/projects/'+project+'/folders',{path},false,{method:'DELETE'}),
    readText:(project,path)=>readProjectFile(socket,project,path),
    readBinary:(project,path,{maxBytes=4*1024*1024}={})=>readProjectFile(socket,project,path,{binary:true,maxBytes}),
    writeText:(project,path,content,{overwrite=true}={})=>api('/api/projects/'+project+'/files',{name:path,content,encoding:'utf8',overwrite}),
    writeAsset:(project,path,bytes)=>{
      const {boundary,body}=multipart({name:path}, {field:'file',name:path.split('/').at(-1),data:bytes});
      return api('/api/projects/'+project+'/files',undefined,false,{method:'POST',contentType:'multipart/form-data; boundary='+boundary,payload:body,timeout:30000});
    },
    search:(project,query)=>api('/api/projects/'+project+'/search?q='+encodeURIComponent(query)+'&max=200')
  };
  const fm=fileManager({store,daemon,pages,reviews,locks,guardPath,serialized});
  async function assemble(uid,id,args,{statsOnly=false,allowProject=false}={}){
    const scope=args.scope??'none',path=args.path??args.file??'',query=args.query??'',budget=args.budget;
    if(scope==='project'&&!statsOnly&&!allowProject)check(false,403,'整项目装配仅允许本机 CLI 提交');
    const live=()=>level(uid,id)>=1;
    return await buildProjectContext({project:id,scope,path,query,...(budget?{budget}:{}),statsOnly,
      list:async()=>{
        const {files=[]}=await listProjectFiles(socket,id);
        return files.map(f=>({path:f.path||f.name,size:f.size??null}));
      },
      guard:async p=>{await guardPath(id,p);},
      read:async p=>{check(live(),403,'项目权限不足');return await readProjectFile(socket,id,p);},
      search:async q=>{
        const result=await daemon.search(id,q);
        return (result.matches||[]).map(m=>m.file).filter(Boolean);
      },
      catalog:async list=>{
        const catalog=pages.list(id,list);
        return {pages:catalog.pages};
      }
    });
  }
  async function call(uid,tool,args,alive=()=>true) {
    const {project:id,content,version}=args;
    const action=tool;
    const workingRead=tool==='get_working_file',workingSave=tool==='save_working_file';
    if(workingRead)tool='get_file';
    if(workingSave)tool='write_file';
    let file=args.path;
    const pageLookup=['get_design_page','submit_design_review','get_design_review','decide_review'].includes(tool);
    const pageAction=pageLookup||tool==='associate_design_page';
    const writing=['assign_lead','decide_review','set_design_catalog','associate_design_page','submit_design_review','create_artifact','write_file','write_component','lock_component','restore'].includes(tool);
    const isFileTool=Object.hasOwn(fileTools,tool);
    const extended=['unbind_design_page','associate_design_pages','assemble_context','context_stats'].includes(tool);
    const writeTool=isFileTool?fileTools[tool].write:(writing||['unbind_design_page','associate_design_pages'].includes(tool));
    const historical=['history','compare','restore'].includes(tool);
    const componentTool=['list_components','get_component','write_component','lock_component'].includes(tool);
    const component=componentTool||tool==='restore'?args.component:undefined;
    const fileKey=[id,file].filter(Boolean).join('/');
    const target=component?fileKey+'#'+component:fileKey;
    const authorize=()=>{
      check(alive(),403,'会话已关闭');
      member(uid);
      if(tool!=='list_projects'&&tool!=='list_workspaces') {
        check(projectId.test(id)&&level(uid,id)>=(writeTool?2:1),403,'项目权限不足');
      }
    };
    async function extendedTool(){
      const requestId=args.requestId;
      if(requestId!=null)check(typeof requestId==='string'&&requestIdPattern.test(requestId),400,'requestId 格式无效');
      const {requestId:ignored,...rest}=args;
      const digest=hash(stable(rest));
      const idempotent=(exec,lockCheck)=>store.idempotent(uid,tool,requestId,digest,lockCheck,async()=>{
        authorize();
        return await exec();
      });
      if(tool==='list_folders'){
        authorize();const result=await fm.list(uid,id,{dir:args.dir});
        return {project:id,dir:result.dir,folders:result.folders,files:result.files};
      }
      if(tool==='search_files'){authorize();return await fm.search(uid,id,args);}
      if(tool==='list_trash'){authorize();return await fm.trashList(uid,id);}
      if(tool==='download_file'){
        authorize();safePath(args.path,{kind:'any'});await guardPath(id,args.path);
        return await fm.download(uid,id,args.path);
      }
      if(tool==='suggest_associations'){
        authorize();
        const {files=[]}=await api('/api/projects/'+id+'/files');
        const paths=files.map(f=>f.path||f.name).filter(p=>{try{safePath(p,{kind:'text'});return true;}catch{return false;}});
        const result=pages.suggest(id,paths);audit(uid,tool,id);return result;
      }
      if(tool==='get_artifact'){
        authorize();
        if(!file){
          const {files=[]}=await listProjectFiles(socket,id);
          const list=files.map(f=>({path:f.path||f.name,bytes:f.size??null})).filter(f=>{try{safePath(f.path,{kind:'text'});return true;}catch{return false;}});
          audit(uid,tool,id);return {project:id,files:list};
        }
        safePath(file,{kind:'text'});await guardPath(id,file);
        const text=await readProjectFile(socket,id,file);
        const lines=text.split('\n'),totalLines=lines.length;
        const offset=Number.isInteger(args.offset)&&args.offset>=0?args.offset:0;
        const limit=Number.isInteger(args.limit)&&args.limit>0?Math.min(args.limit,2000):2000;
        const slice=lines.slice(offset,offset+limit),truncated=offset+limit<totalLines;
        const content=slice.join('\n')+(truncated?'\n[od:file-window offset='+offset+' limit='+limit+' totalLines='+totalLines+']':'');
        audit(uid,tool,id+'/'+file);
        return {path:file,page:pages.byPath(id,file)??null,totalLines,offset,limit,truncated,content};
      }
      if(tool==='assemble_context'){authorize();return await assemble(uid,id,args);}
      if(tool==='context_stats'){authorize();return await assemble(uid,id,{scope:'project',...args},{statsOnly:true});}
      if(tool==='create_folder'){
        safePath(args.path,{kind:'folder'});await guardPath(id,args.path);
        return await idempotent(()=>serialized(id,()=>{authorize();return fm.createFolder(uid,id,{path:args.path});}));
      }
      if(tool==='rename_path'){
        safePath(args.from,{kind:'any'});safePath(args.to,{kind:'any'});
        await guardPath(id,args.from);await guardPath(id,args.to);
        return await idempotent(()=>serialized(id,()=>{authorize();return fm.rename(uid,id,{from:args.from,to:args.to});}));
      }
      if(tool==='delete_path'){
        safePath(args.path,{kind:'any'});await guardPath(id,args.path);
        return await idempotent(()=>serialized(id,()=>{authorize();return fm.remove(uid,id,{path:args.path,confirm:args.confirm});}));
      }
      if(tool==='restore_path'){
        const row=one('SELECT path FROM file_trash WHERE project=? AND id=? AND restoredAt IS NULL',id,args.id);
        check(row,404,'回收站记录不存在');await guardPath(id,row.path);
        return await idempotent(()=>serialized(id,()=>{authorize();return fm.restore(uid,id,{id:args.id});}));
      }
      if(tool==='upload_asset'){
        safePath(args.path,{kind:'asset'});await guardPath(id,args.path);
        return await idempotent(()=>fm.upload(uid,id,{path:args.path,base64:args.base64}));
      }
      if(tool==='unbind_design_page'){
        const resolveRow=()=>args.pageId
          ? one('SELECT * FROM design_pages WHERE project=? AND pageId=?',id,args.pageId)
          : one('SELECT * FROM design_pages WHERE project=? AND path=? AND unbound=0',id,args.path);
        const row=resolveRow();check(row&&!row.unbound,404,'该项目没有此设计页');
        await guardPath(id,row.path);
        return await idempotent(()=>serialized(id,()=>{
          authorize();locks.assertUnlocked([id,row.path].join('/'));
          return pages.unbind(uid,id,{...args,pageId:row.pageId});
        }),()=>{const current=resolveRow();return !!current&&!current.unbound&&current.bindingRevision===args.expected;});
      }
      if(tool==='associate_design_pages'){
        check(Array.isArray(args.items)&&args.items.length,400,'请提供待关联页面清单');
        for(const item of args.items){check(item&&typeof item.path==='string',400,'页面路径无效');safePath(item.path,{kind:'text'});await guardPath(id,item.path);}
        return await idempotent(()=>serialized(id,()=>{
          authorize();return pages.bindBulk(uid,id,{items:args.items,catalogRevision:args.catalogRevision});
        }),()=>{
          const cat=pages.catalog(id);
          if(args.catalogRevision!=null&&args.catalogRevision!==cat.catalogRevision)return false;
          for(const item of args.items){
            if(item.expected==null)continue;
            const row=one('SELECT bindingRevision,unbound FROM design_pages WHERE project=? AND path=?',id,item.path);
            if(!row||row.unbound||row.bindingRevision!==item.expected)return false;
          }
          return true;
        });
      }
      check(false,400,'未登记的工具');
    }
    try {
      authorize();
      if(tool==='list_workspaces'){
        audit(uid,tool,'我的空间');
        return {workspaces:spaces.list(uid).map(({id,name,role})=>({id,name,role}))};
      }
      if(tool==='list_projects') {
        const data=await projects(uid);authorize();audit(uid,tool,'授权项目');
        return {projects:data.filter(p=>(args.space==null||p.space===args.space)&&level(uid,p.id)>0)};
      }
      const prefix='/api/projects/'+id;
      if(isFileTool||extended)return await extendedTool();
      if(tool==='assign_lead')return await serialized(id,()=>{authorize();return reviews.assign(uid,id,args);});
      if(tool==='set_design_catalog')return await serialized(id,()=>{
        authorize();return pages.configure(uid,id,args);
      });
      if(tool==='list_files'||tool==='list_design_catalog') {
        await guardPath(id,'index.html');authorize();
        const {files}=await api(prefix+'/files');
        authorize();audit(uid,tool,id);
        const paths=files.map(f=>f.path||f.name).filter(safeFile);
        if(tool==='list_files')return {files:paths};
        const catalog=pages.list(id,paths);
        for(const page of catalog.pages)page.state=reviews.summary(page);
        return catalog;
      }
      if(pageLookup)file=pages.byId(id,args.pageId).path;
      check((pageAction||tool==='get_file'||writing||componentTool||historical)&&safeFile(file),400,'仅支持安全相对路径的设计文本文件');
      const html=/\.html?$/i.test(file);
      check(!(componentTool||historical||pageAction||args.binding)||html,400,'仅 HTML 页面支持组件编辑和历史');
      const history=html?historyFor(id,file):null;
      await guardPath(id,file);authorize();
      const read=()=>api(prefix+'/raw/'+file.split('/').map(encodeURIComponent).join('/'),undefined,true);
      function workingContext(current){
        const {catalogRevision}=html?pages.catalog(id):{catalogRevision:null};
        const association=html?one('SELECT pageId,bindingRevision,unbound FROM design_pages WHERE project=? AND path=?',id,file):null;
        const state=(association&&reviews.workingState(id,association.pageId,current))??(association?.unbound?'unbound':'draft');
        const context={pageId:association?.pageId??null,bindingRevision:association?.bindingRevision??null,catalogRevision,state};
        return {...context,token:hash(stable({project:id,path:file,...context})),locked:locks.forFile(fileKey).length>0};
      }
      if(pageAction)return await serialized(id,async()=>{
        authorize();
        const text=await read();authorize();
        const current=history.reconcile(text);
        if(tool==='associate_design_page'){
          check(version===current.version,409,'文件版本已更新，请重新读取');
          return {page:pages.bind(uid,id,file,args),version};
        }
        const page=pages.byId(id,args.pageId);
        if(tool==='submit_design_review')return reviews.submit(uid,page,text,current,args);
        if(tool==='decide_review')return reviews.decide(uid,page,current,args);
        if(tool==='get_design_review')return reviews.read(uid,page,current);
        audit(uid,tool,id+'/'+file);
        return {page,version:current.version};
      });
      if(!writing)return await serialized(id,async()=>{
        authorize();
        const text=await read();authorize();
        const current=history?.reconcile(text);
        const digest=current?.version??hash(text);
        if(tool!=='list_components'||args.known!==digest)audit(uid,action,target);
        if(tool==='history')return history.list(args.before);
        if(tool==='compare')return history.compare(args,current,text);
        if(componentTool){
          const list=regions(text);
          locks.prune();
          if(tool==='get_component'){
            const item=region(list,component);
            return {path:file,component,content:text.slice(item.start,item.end),version:current.token(item),lock:locks.describe(fileKey,component)};
          }
          return {path:file,version:digest,...(args.includePage&&args.known!==digest?{content:text}:{}),
            components:list.map(c=>({name:c.name,start:c.start,end:c.end,version:current.token(c),lock:locks.describe(fileKey,c.name)}))};
        }
        return {path:file,version:digest,content:text,...(workingRead?{workingContext:workingContext(current)}:{})};
      });
      if(tool!=='lock_component'&&tool!=='restore')check(typeof content==='string'&&Buffer.byteLength(content)<=512*1024,400,'内容超过 512 KiB');
      return await serialized(id,async()=>{
        authorize();
        const creating=tool==='create_artifact';
        if(creating&&args.binding){
          pages.validate(id,args.binding);
          check(!pages.byPath(id,file),409,'该文件已经关联，请先查询现有设计页');
        }
        let previous;
        try {previous=await read();}
        catch(e){if(!creating||e.status!==404)throw e;}
        authorize();
        const current=history?.reconcile(previous);
        if(workingSave){
          const context=workingContext(current);
          check(args.expectedContext===context.token,409,'目录关联或评审状态已更新，请重新复查');
          check(!['pending','final'].includes(context.state),409,'在途评审或已定稿的当前版本不能通过同步覆盖');
        }
        if(tool==='lock_component'){
          region(regions(previous),component);
          const result=locks.change(fileKey,uid,args,alive);
          audit(uid,tool,target+' / '+args.action);
          return result;
        }
        locks.assertWrite(fileKey,uid,component,args.lease);
        const restoring=tool==='restore';
        let next=restoring?history.restore(args,current):content;
        if(component){
          const original=region(regions(previous),component);
          check(restoring||current.token(original)===version,409,'该组件已被修改，请读取最新版本后合并');
          next=replaceRegion(previous,{component,content:next,version:original.version}).text;
        }else{
          check(creating?previous===undefined:(current?.version??hash(previous))===version,409,'目标已存在或版本已更新，请重新读取');
          if(html)regions(next);
        }
        check(Buffer.byteLength(next)<=524288,413,'合并后页面超过 512 KiB');
        const result=state=>{
          const page=html&&(creating&&args.binding?pages.bind(uid,id,file,args):pages.byPath(id,file));
          return {path:file,...(page?{page}:{}),...(component?
            {component,version:state.token(region(regions(next),component)),pageVersion:state.version}:
            {version:state?.version??hash(next)})};
        };
        if(previous===next)return result(current);
        authorize();
        const op=history?.begin(current,previous,next,{uid,source:args.source||'MCP',component,action,restoredFrom:restoring?args.id:null});
        if(!history){
          if(!creating)run('INSERT INTO versions(at,uid,project,file,digest,content) VALUES(?,?,?,?,?,?)',Date.now(),uid,id,file,hash(previous),previous);
          audit(uid,action,target,'请求');
        }
        let failure;
        try{
          await api(prefix+'/files',{name:file,content:next,encoding:'utf8',overwrite:!creating,
            ...(creating&&html?{artifact:true}:{})});
        }catch(e){failure=e;}
        // Even if the session expired mid-write, record what actually reached disk.
        let saved;
        try{saved=await read();}catch(e){if(e.status!==404)throw e;}
        if(saved!==next){
          if(saved===previous&&[404,409].includes(failure?.status))history?.reject(op);
          authorize();
          throw failure||Object.assign(Error('写入后复核不一致，请重新读取'),{status:502});
        }
        if(history)history.confirm(op);
        else{
          spaces.fileEvent(uid,id,action,file);
          audit(uid,action,target);
        }
        authorize();
        return result(history?.reconcile(saved));
      });
    }catch(e) {
      audit(uid,action,target,e.status===403?'拒绝':'失败');
      throw e;
    }
  }
  return {projects,create,call,assemble,pruneLocks:locks.prune};
}
