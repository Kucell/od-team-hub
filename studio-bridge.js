// Adapter for the installed OpenDesign web build. This document has an opaque
// origin. Only its private channel to the console can read the selected project.
(()=>{
  'use strict';
  if(window===parent)return;
  const id=location.pathname.split('/')[2],prefix='/api/projects/'+id;
  const channel=new MessageChannel(),port=channel.port1;
  const waiting=new Map();
  let seq=0;
  function call(action,body={}){
    return new Promise((resolve,reject)=>{
      const request=++seq;
      waiting.set(request,{resolve,reject});
      port.postMessage({request,action,body});
    });
  }
  port.onmessage=({data})=>{
    if(data.event==='reload-preview'){if(selected===data.path)selectFile(data.path,true);return;}
    const task=waiting.get(data.request);
    if(!task)return;
    waiting.delete(data.request);
    if(data.error)task.reject(data);
    else task.resolve(data.value);
  };
  parent.postMessage('od-studio-ready',location.origin,[channel.port2]);
  const state=call('init');
  // Device selection and clipboard belong to the authenticated parent window.
  function teamSettings(body){
    if(body.querySelector('.team-mcp'))return;
    const card=document.createElement('section');
    card.className='team-mcp';
    card.innerHTML='<h3>将 OpenDesign 连接到编程助手</h3><p>在你的电脑上运行开发工具，使用个人订阅或 API Key。团队项目通过已授权的 SSH 设备接入。</p><p>支持 Codex、Claude Code、Qwen Code、Cursor 等客户端。在本机执行配置即可。</p><button type="button" class="primary">打开团队 MCP 配置</button><p role="status"></p>';
    card.querySelector('button').onclick=async()=>{
      try{await call('mcpdialog');}
      catch(e){card.querySelector('[role=status]').textContent=e.error||'请重新打开项目。';}
    };
    body.prepend(card);
  }
  const style=document.createElement('style');
  style.textContent='.mcp-client-body>:not(.team-mcp){display:none!important}.team-mcp{line-height:1.7;max-width:700px}.team-mcp p{margin:16px 0}';
  document.head.append(style);
  new MutationObserver(records=>{
    for(const record of records)for(const node of record.addedNodes){
      if(!(node instanceof Element))continue;
      if(node.matches('.mcp-client-body'))teamSettings(node);
      else node.querySelectorAll('.mcp-client-body').forEach(teamSettings);
    }
  }).observe(document,{subtree:true,childList:true});
  // The sandboxed Studio document keeps its own localStorage in window.name,
  // seeded by the console and written back through the studiosave bridge.
  const savedLocal=(()=>{try{const seed=window.name.startsWith('odstore:')?window.name.slice(8):'';const parsed=seed?JSON.parse(seed):{};return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:{};}catch{return {};}})();
  const localItems=Object.create(null);
  for(const [k,v] of Object.entries(savedLocal))if(typeof v==='string')localItems[k]=v;
  let localTimer=0;
  const flushLocal=()=>{localTimer=0;call('studiosave',{store:JSON.stringify(localItems)}).catch(()=>{});};
  const scheduleLocal=()=>{if(!localTimer)localTimer=setTimeout(flushLocal,120);};
  window.addEventListener('pagehide',()=>{if(localTimer){clearTimeout(localTimer);flushLocal();}});
  Object.defineProperty(window,'localStorage',{value:{
    get length(){return Object.keys(localItems).length;},key:i=>Object.keys(localItems)[i]??null,
    getItem:k=>Object.prototype.hasOwnProperty.call(localItems,String(k))?localItems[String(k)]:null,
    setItem:(k,v)=>{k=String(k);v=String(v);if(localItems[k]===v)return;localItems[k]=v;scheduleLocal();},
    removeItem:k=>{k=String(k);if(!(k in localItems))return;delete localItems[k];scheduleLocal();},
    clear:()=>{for(const k of Object.keys(localItems))delete localItems[k];scheduleLocal();}}});
  for(const key of ['sessionStorage']){
    const items=new Map();
    Object.defineProperty(window,key,{value:{get length(){return items.size;},key:i=>[...items.keys()][i]??null,
      getItem:k=>items.get(String(k))??null,setItem:(k,v)=>items.set(String(k),String(v)),
      removeItem:k=>items.delete(String(k)),clear:()=>items.clear()}});
  }
  localStorage.setItem('open-design:locale','zh-CN');
  localStorage.setItem('open-design:locale-source','manual');
  const agent={id:'team-browser',name:'个人模型（浏览器直连）',bin:'browser',available:true};
  const selectedDevice=new URLSearchParams(location.search).get('device');
  const activeAgent=/^[1-9]\d*$/.test(selectedDevice)?'team-device-'+selectedDevice:agent.id;
  const supported=id=>id===agent.id||/^team-device-[1-9]\d*$/.test(id);
  let storedConfig={};
  try{const raw=localStorage.getItem('open-design:config');const parsed=raw?JSON.parse(raw):null;if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))storedConfig=parsed;}catch{}
  localStorage.setItem('open-design:config',JSON.stringify({mode:'daemon',...storedConfig,onboardingCompleted:true,agentId:activeAgent,configMigrationVersion:3}));
  // The original viewer navigates an iframe to /raw/. Never serve design HTML
  // as a document under the authenticated console origin.
  // Render only the active HTML tab. File picker thumbnails stay static.
  const previews=new Map();
  let selected=routeFile();
  function selectFile(path,force=false){
    if(!force&&selected===path)return;
    selected=path;
    for(const [frame,item] of previews){
      if(!frame.isConnected){previews.delete(frame);continue;}
      if(item.file===path||item.interactive)render(frame,item);
    }
  }
  async function render(frame,item){
    const seq=++item.seq;
    const live=()=>frame.isConnected&&previews.get(frame)===item&&seq===item.seq;
    item.interactive=false;
    try{
      const html=await call('read',{path:item.file});
      if(!live())return;
      if(selected===item.file&&/<script\b|\son[a-z]+\s*=/i.test(html)){
        const url=await call('embed',{path:item.file});
        if(!live())return;
        if(url){
          // Studio owns the outer src and restores it during React updates. Keep it
          // untouched. The inert layout contains only a cross-site sandbox, never the draft.
          const view=document.createElement('iframe');
          view.title='交互预览';view.setAttribute('sandbox','allow-scripts');
          view.referrerPolicy='no-referrer';view.style.cssText='position:fixed;inset:0;width:100%;height:100%;border:0';
          view.src=url;
          item.interactive=true;
          frame.setAttribute('sandbox','allow-scripts');
          frame.srcdoc='<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src &apos;none&apos;; object-src &apos;none&apos;; base-uri &apos;none&apos;">'+view.outerHTML;
          return;
        }
      }
      frame.setAttribute('sandbox','');
      frame.srcdoc=`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">`+html;
    }catch{
      if(live()){frame.setAttribute('sandbox','');frame.srcdoc='无法加载设计页，请检查权限或重新打开项目。';}
    }
  }
  function preview(frame){
    const src=frame.getAttribute('src'),current=previews.get(frame);
    if(!src){previews.delete(frame);return;}
    const url=new URL(src,location.href);
    if(!url.pathname.startsWith(prefix+'/raw/'))return;
    if(current?.src===src&&frame.hasAttribute('srcdoc'))return;
    const file=decodeURIComponent(url.pathname.slice((prefix+'/raw/').length));
    const item={file,src,seq:0};
    previews.set(frame,item);
    frame.setAttribute('sandbox','');
    render(frame,item);
  }
  new MutationObserver(records=>{
    for(const {target,addedNodes} of records){
      for(const [frame] of previews)if(!frame.isConnected)previews.delete(frame);
      if(target instanceof HTMLIFrameElement)preview(target);
      for(const node of addedNodes){
        if(node instanceof HTMLIFrameElement)preview(node);
        else if(node instanceof Element)node.querySelectorAll('iframe').forEach(preview);
      }
    }
  }).observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['src']});
  const chats=new Map();
  const runs=new Map();
  const event=(type,data)=>'event: '+type+'\ndata: '+JSON.stringify(data)+'\n\n';
  const stream=body=>new Response(body,{headers:{'Content-Type':'text/event-stream'}});
  const cid=crypto.randomUUID();
  chats.set(cid,{meta:{id:cid,projectId:id,title:'设计对话',createdAt:Date.now(),updatedAt:Date.now()},messages:new Map()});
  function routeFile(){
    const match=/^\/projects\/[\w-]+\/(?:conversations\/[^/]+\/)?files\/(.+)$/.exec(location.pathname);
    try{return match?decodeURIComponent(match[1]):null;}catch{return null;}
  }
  const initialFile=routeFile();
  let tabs=initialFile?{tabs:[initialFile],active:initialFile,hasSavedState:true,openFiles:[initialFile],activeFile:initialFile}:null;
  function notifyPath(path){
    call('previewpath',{path}).catch(()=>{});
    selectFile(path);
  }
  const syncPath=()=>notifyPath(routeFile());
  for(const name of ['pushState','replaceState']){
    const original=history[name];
    history[name]=function(...args){
      const old=location.pathname;
      const result=original.apply(this,args);
      if(location.pathname!==old)syncPath();
      return result;
    };
  }
  window.addEventListener('popstate',syncPath);
  const json=(v,status=200)=>Response.json(v,{status});
  const original=window.fetch.bind(window);
  window.fetch=async(input,options={})=>{
    const url=new URL(input instanceof Request?input.url:input,location.href);
    const path=url.pathname;
    if(!path.startsWith('/api/'))return original(input,options);
    const method=options.method||input.method||'GET';
    try{
      const body=typeof options.body==='string'?JSON.parse(options.body):{};
      const {project,editable}=await state;
      if(path==='/api/test/connection'&&method==='POST'){
        const failed=detail=>json({ok:false,kind:'unknown',latencyMs:0,detail});
        if(!editable)return failed('只读成员无法调用模型。');
        if(body.mode==='provider'){
          if(!['anthropic','openai','ollama','aihubmix','senseaudio'].includes(body.protocol))
            return failed('团队模式原生 API 提供商支持 Anthropic 与 OpenAI 兼容协议；其他协议请在顶部「个人模型设置」中选择「自定义（OpenAI 兼容）」填写。');
          try{return json(await call('providertest',{protocol:body.protocol,baseUrl:body.baseUrl,apiKey:body.apiKey,model:body.model}));}
          catch(e){return failed(e.error||'无法完成测试，请重新打开项目。');}
        }
        if(body.mode!=='agent'||!supported(body.agentId))
          return failed('团队模式请在顶部「个人模型设置」填写服务商、模型 ID 和 API Key，再测试「个人模型」。');
        const testId=crypto.randomUUID(),signal=options.signal;
        if(signal?.aborted)return failed('已取消测试。');
        const stop=()=>call('stoptest',{testId}).catch(()=>{});
        signal?.addEventListener('abort',stop,{once:true});
        try{return json(await call('modeltest',{testId,agentId:body.agentId}));}
        catch(e){return failed(e.error||'无法完成测试，请重新打开项目。');}
        finally{signal?.removeEventListener('abort',stop);}
      }
      if(path==='/api/mcp/install-info'&&method==='GET'){
        const spec=await call('mcpspec');
        return spec?json({...spec,platform:/^Win/i.test(navigator.platform)?'win32':/^Mac/i.test(navigator.platform)?'darwin':'linux'}):json({error:'请先授权设备'},403);
      }
      if(path==='/api/mcp/install/codex/status'&&method==='GET')return json({available:false,installed:false});
      if(path.startsWith('/api/mcp/install/'))return json({error:'请在个人电脑配置客户端'},403);
      if(path==='/api/health')return json({ok:true});
      if(path==='/api/runs'&&method==='GET')return json({runs:[...runs.values()].map(r=>r.meta)});
      if(path==='/api/agents'){
        const agents=editable?[...await call('localagents'),agent]:[];
        return url.searchParams.has('stream')?stream(agents.map(a=>event('agent',a)).join('')+event('done',{})):json({agents});
      }
      if(path===prefix+'/folders')return json({folders:[]});
      if(path===prefix+'/collab/status')return json({enabled:false});
      if(path==='/api/app-config')return json({config:{onboardingCompleted:true,installationId:null,telemetry:{metrics:false,content:false},privacyDecisionAt:Date.now()}});
      if(path==='/api/provider/models'&&method==='POST'){
        if(!editable)return json({ok:false,models:[],detail:'只读成员无法调用模型。'});
        try{return json(await call('providermodels',{protocol:body.protocol,baseUrl:body.baseUrl,apiKey:body.apiKey}));}
        catch(e){return json({ok:false,models:[],detail:e.error||'无法拉取模型列表，请重新打开项目。'});}
      }
      if(path==='/api/runs'&&method==='POST'&&editable&&body.projectId===id&&(supported(body.agentId)||(body.byokProvider&&typeof body.byokProvider==='object'))){
        const scope=body.scope==null?'none':String(body.scope);
        if(!['none','current','module'].includes(scope))return json({error:'上下文范围无效'},400);
        if(body.query!=null&&(typeof body.query!=='string'||body.query.length>200))return json({error:'检索关键词无效'},400);
        const runId=crypto.randomUUID();
        const file=location.pathname.split('/files/')[1];
        const meta={id:runId,projectId:id,agentId:body.agentId,conversationId:body.conversationId,
          assistantMessageId:body.assistantMessageId,status:'running',createdAt:Date.now()};
        const result=call('generate',{agentId:body.agentId,message:body.message,path:file?decodeURIComponent(file):null,provider:body.byokProvider||null,scope,query:body.query||''}).then(
          chunk=>event('stdout',{chunk})+event('end',{status:'succeeded',code:0}),
          e=>event('error',{message:e.error})+event('end',{status:'failed',code:1}));
        runs.set(runId,{meta,result});
        return json({runId});
      }
      if(path.startsWith('/api/runs/')){
        const [, , ,rid,op]=path.split('/');
        const run=runs.get(rid);
        if(!run)return json({},404);
        if(op==='cancel'&&method==='POST'){await call('cancel');return json({ok:true});}
        if(op==='events'){
          const output=await run.result;
          runs.delete(rid);
          return stream(output);
        }
        return json({run:run.meta});
      }
      if(path==='/api/projects')return method==='GET'?json({projects:[project]}):json({},403);
      if(path===prefix&&method==='GET')return json({project});
      if(path===prefix+'/workspace-scope')return json({scope:{projectId:id,kind:'unbound',workspaceId:null,context:null}});
      if(path===prefix+'/tabs'){
        if(method==='PUT'){
          tabs=body;
          if(Object.hasOwn(body,'active')||Object.hasOwn(body,'activeFile')){
            const path=Object.hasOwn(body,'active')?body.active:body.activeFile;
            notifyPath(path);
          }
        }
        return json(tabs||{tabs:[],active:null,openFiles:[],activeFile:null});
      }
      if(path===prefix+'/files'){
        if(method==='GET')return json({files:await call('list')});
        if(method==='POST'&&editable&&typeof body.content==='string'&&body.encoding!=='base64')
          return json({file:await call('save',{path:body.name,content:body.content})});
      }
      if(path.startsWith(prefix+'/raw/')&&method==='GET'){
        const file=decodeURIComponent(path.slice((prefix+'/raw/').length));
        return new Response(await call('read',{path:file}),{headers:{'Content-Type':'text/plain;charset=utf-8'}});
      }
      if(path===prefix+'/conversations'){
        if(method==='GET')return json({conversations:[...chats.values()].map(c=>c.meta)});
        if(method==='POST'){
          const meta={id:crypto.randomUUID(),projectId:id,title:body.title||'新对话',createdAt:Date.now(),updatedAt:Date.now()};
          chats.set(meta.id,{meta,messages:new Map()});
          return json({conversation:meta});
        }
      }
      if(path.startsWith(prefix+'/conversations/')){
        const [cid,sub,mid]=path.slice((prefix+'/conversations/').length).split('/');
        const chat=chats.get(cid);
        if(!chat)return json({},404);
        if(sub==='comments'&&method==='GET')return json({comments:[]});
        if(!sub&&method==='PATCH'){chat.meta.title=body.title||chat.meta.title;return json({conversation:chat.meta});}
        if(!sub&&method==='DELETE'){chats.delete(cid);return json({ok:true});}
        if(sub==='messages'){
          if(method==='GET')return json({messages:[...chat.messages.values()]});
          if(mid&&method==='PUT'){chat.messages.set(mid,body.message||body);return json({ok:true});}
        }
      }
      return json({error:'团队模式未开放此接口'},404);
    }catch(e){return json({error:e.error||'无法完成请求'},e.status||400);}
  };
})();
