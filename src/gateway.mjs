import {binding,catalogFields,associateFields,pageId,reviewFields} from './design-pages.mjs';
import ssh2 from 'ssh2';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {hash,fingerprint,check} from './store.mjs';
import {componentFields} from './components.mjs';
import {localDesign} from './local-design.mjs';

export function teamMcp(uid,service,alive) {
  const mcp=new McpServer({name:'open-design-team',version:'1.0.0'});
  const project=z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
  const file={project,path:z.string().min(1).max(220)};
  const content=z.string().max(524288);
  let inflight=0;
  const tool=(name,description,inputSchema)=>{
    mcp.registerTool(name,{description,inputSchema},async(args)=>{
      inflight++;
      try {
        check(inflight<=4,429,'请求过多');
        const result=await service.call(uid,name,args,alive);
        return {content:[{type:'text',text:JSON.stringify(result)}]};
      }catch(e){
        return {isError:true,content:[{type:'text',text:e.status?e.status+' '+e.message:'OpenDesign 暂不可用'}]};
      } finally {inflight--;}
    });
  };
  tool('list_workspaces','列出本人的工作空间、ID 和成员角色。',{});
  tool('list_projects','列出当前用户有权访问的项目及空间，1 查看，2 编辑。可按空间 ID 过滤。',{space:z.number().int().positive().optional()});
  tool('list_files','按明确的项目 ID 列出设计文本文件。',{project});
  tool('get_file','读取设计文件与用于后续更新的 version。',file);
  tool('get_working_file','读取现有工作稿、文件版本和同步条件。用于提交前复查和写后回读。',file);
  tool('list_design_catalog','设计前先查询项目目录、已关联页面和待关联 HTML。按 capabilityId 选择二级分类，不按文件名推断。',{project});
  tool('set_design_catalog','仅所属团队负责人、管理员可配置经确认的模块和二级分类。expected 使用刚查询的 catalogRevision，首次为 null。',{project,...catalogFields});
  tool('associate_design_page','将已有 HTML 关联到项目二级目录，version 来自 get_file。调整已有归属须提供 expected=bindingRevision。返回 page.url。',{...file,version:componentFields.version,...associateFields});
  tool('get_design_page','按稳定 pageId 回读当前目录、源文件路径、版本和协作 URL。',{project,pageId});
  tool('get_design_review','读取单页审核记录、当前修订状态和定稿版本。审批只在团队站办理。',{project,pageId});
  tool('submit_design_review','仅收到明确送审指令后提交。先核实页面和修订，提供主提案、提案修订与变更清单，回读 get_design_review 确认。',{project,...reviewFields});
  tool('create_artifact','创建新设计文件，不覆盖已有文件。模块设计页传 binding 自动关联目录并返回 page.url。协作 HTML 用独立且不嵌套的 <section data-od-component="Header">…</section> 等显式闭合容器。',{...file,content,binding:binding.optional()});
  tool('write_file','更新文件。version 必须来自 get_file，冲突后重新读取并合并。',{...file,content,version:z.string().regex(/^[a-f0-9]{64}$/)});
  tool('save_working_file','增量同步一个现有工作稿。使用复查时的 version 和 workingContext.token。拒绝覆盖在途评审或已定稿的当前版本。',{
    ...file,content,version:componentFields.version,expectedContext:componentFields.version
  });
  const {component,lease,version,action}=componentFields;
  tool('list_components','列出 HTML 页面的组件、各自版本和锁状态。不同组件可以并行编辑。',file);
  tool('get_component','读取指定组件的内部 HTML 和独立版本号。',{...file,component});
  tool('write_component','只更新该组件内部 HTML，保留其他组件。使用 get_component 的 version；409 时重新读取并合并。持锁时须传 lease。',{...file,component,version,content,lease:lease.optional()});
  tool('lock_component','可选独占编辑锁。acquire 获取 120 秒锁，renew 和 release 要带原 lease。断开连接或失权后失效。',{...file,component,action,lease:lease.optional()});
  const requestId=z.string().regex(/^(?:[A-Za-z0-9_-]{43}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/).optional();
  tool('list_folders','列出项目工作区的文件夹与文本/资产文件（只读）。',{project,dir:z.string().max(220).optional()});
  tool('create_folder','新建工作区文件夹。写操作，要求编辑权限。',{project,path:z.string().min(1).max(220),requestId});
  tool('rename_path','重命名或移动文件/文件夹（写操作，要求编辑权限）。目标路径不得已存在。',{project,from:z.string().min(1).max(220),to:z.string().min(1).max(220),requestId});
  tool('delete_path','将文件移入回收站（软删除）；提供 confirm=完整路径且为管理员/负责人时执行不可恢复的硬删除。写操作。',{project,path:z.string().min(1).max(220),confirm:z.string().max(220).optional(),requestId});
  tool('restore_path','从回收站恢复文件到原路径（写操作）。',{project,id:z.number().int().positive(),requestId});
  tool('search_files','在工作区设计文本中搜索关键词（只读）。',{project,q:z.string().min(1).max(100)});
  tool('get_artifact','只读列出项目设计文本清单，或按行窗口读取单个文本文件。',{project,path:z.string().min(1).max(220).optional(),offset:z.number().int().min(0).optional(),limit:z.number().int().min(1).max(2000).optional()});
  tool('suggest_associations','只读返回目录关联推断候选（须人工确认，不会自动落库）。',{project});
  tool('unbind_design_page','解除设计页目录关联，保留 pageId 与历史评审（写操作）。expected 为当前 bindingRevision。',{project,pageId:pageId.optional(),path:z.string().min(1).max(220).optional(),expected:z.number().int().positive(),requestId});
  tool('associate_design_pages','事务化批量关联已有 HTML 到项目二级目录；任一项冲突整批回滚（写操作）。',{project,items:z.array(z.strictObject({path:z.string().min(1).max(220),binding,expected:z.number().int().positive().optional()})).min(1).max(500),catalogRevision:z.string().regex(/^[0-9a-f]{64}$/).optional(),requestId});
  tool('assemble_context','只读装配 daemon 工作区设计上下文（带不可信内容分隔标记）供对话参考；整项目范围仅本机 CLI 可用。',{project,scope:z.enum(['none','current','module','project']),path:z.string().max(220).optional(),query:z.string().max(200).optional(),budget:z.number().int().min(1000).max(400000).optional()});
  return mcp;
}
function mcpSession(stream,uid,service,alive) {
  const mcp=teamMcp(uid,service,alive);
  const transport=new StdioServerTransport(stream,stream,{maxBufferSize:1024*1024});
  stream.once('close',()=>mcp.close().catch(()=>{}));
  mcp.connect(transport).catch(()=>stream.destroy());
}
export function gateway(store,service,privateKey) {
  const local=localDesign(store);
  const {run,one,tx,audit}=store;
  const live=new Map();
  const pending=new Set();
  const host=ssh2.utils.parseKey(privateKey);
  if(host instanceof Error)throw host;
  const publicHost='ssh-ed25519 '+host.getPublicSSH().toString('base64');
  run('UPDATE connections SET closed=? WHERE closed IS NULL',Date.now());
  const lookup=fp=>one(`SELECT k.* FROM keys k JOIN users u ON k.uid=u.id
    WHERE k.fp=? AND u.disabled=0 AND (k.state='active' OR (k.state='proof' AND k.until>?))`,fp,Date.now());
  const server=new ssh2.Server({hostKeys:[privateKey],ident:'OpenDesignTeam'},client=>{
    const endClient=()=>{try{client.end();}catch{}};
    if(pending.size>=48)return endClient();
    pending.add(client);
    let auth,session,claimed=false,attempts=0;
    const timer=setTimeout(endClient,15000);
    function cleanup() {
      clearTimeout(timer);pending.delete(client);
      if(!session||!live.delete(session.id))return;
      try{session.detach?.();}catch{}
      try{service.pruneLocks?.();}catch{}
      run('UPDATE connections SET closed=? WHERE id=?',Date.now(),session.id);
      audit(session.uid,'关闭连接','#'+session.id);
    }
    client.on('error',()=>{try{cleanup();}catch{}endClient();});
    client.once('close',()=>{try{cleanup();}catch{}});
    client.on('authentication',ctx=>{
      if(++attempts>6)return endClient();
      if(ctx.method!=='publickey'||ctx.username!=='open-design'||ctx.key.algo!=='ssh-ed25519')return ctx.reject(['publickey']);
      const fp=fingerprint(ctx.key.data);
      const key=lookup(fp);
      if(!key)return ctx.reject(['publickey']);
      if(!ctx.signature)return ctx.accept();
      const parsed=ssh2.utils.parseKey(key.pub);
      if(parsed instanceof Error||parsed.verify(ctx.blob,ctx.signature)!==true)return ctx.reject(['publickey']);
      auth=key;
      ctx.accept();
    });
    client.on('ready',()=>{
      if(!auth)return endClient();
      client.on('session',(accept,reject)=>{
        if(claimed)return reject();
        claimed=true;
        const channel=accept();
        // ssh2 denies unhandled shell, PTY, subsystem and forwarding requests.
        channel.on('exec',(allow,deny,info)=>{
          const key=lookup(auth.fp);
          if(!key||key.id!==auth.id||!pending.has(client))return deny();
          const proof=/^verify ([a-zA-Z0-9_-]{43})$/.exec(info.command);
          if(proof&&key.state==='proof'&&hash(proof[1])===key.proof){
            tx(()=>{
              run("UPDATE keys SET state='pending',proof=NULL,until=NULL WHERE id=?",key.id);
              audit(key.uid,'验证密钥',key.fp);
            });
            const stream=allow();
            stream.on('error',endClient);
            stream.write('Key verified. Awaiting approval.\n');
            try{stream.exit(0);stream.end();}catch{}
            return;
          }
          if(!['mcp','studio-design'].includes(info.command)||key.state!=='active'||live.size>=32||
             [...live.values()].filter(s=>s.uid===key.uid).length>=8)return deny();
          clearTimeout(timer);
          const id=run('INSERT INTO connections(kid,opened) VALUES(?,?)',key.id,Date.now()).lastInsertRowid;
          const stream=allow();
          let stopped=false;
          // Single-shot guard: a second stop() (e.g. closeWhere after the client already ended) is a
          // deliberate no-op so cleanup/end cannot throw or double-audit.
          const stop=()=>{
            if(stopped)return;stopped=true;
            try{cleanup();}catch{}
            try{if(stream.writable)stream.end();}catch{}
            endClient();
          };
          session={id,uid:key.uid,kid:key.id,stop};
          live.set(id,session);
          audit(key.uid,info.command==='mcp'?'建立连接':'连接本机设计工具','#'+id+' / '+key.fp);
          const localSession=info.command==='studio-design';
          let grace;
          const finishTransport=()=>{
            if(!localSession)return endClient();
            if(grace)return;
            grace=setTimeout(endClient,2000);
            client.once('close',()=>clearTimeout(grace));
          };
          stream.once('close',()=>{try{cleanup();}catch{}finishTransport();});
          stream.on('error',stop);
          stream.once('end',()=>{
            if(!localSession)return stop();
            // Let OpenSSH receive exit-status and EOF before closing the transport.
            try{cleanup();}catch{}
            if(stream.writable){try{stream.exit(0);stream.end();}catch{}}
            finishTransport();
          });
          const expiry=setTimeout(stop,8*3600000);
          stream.once('close',()=>clearTimeout(expiry));
          const alive=()=>live.has(id)&&lookup(key.fp)?.state==='active';
          if(info.command==='studio-design')local.attach(session,key,stream,alive);
          else mcpSession(stream,key.uid,service,alive);
        });
      });
    });
  });
  return {server,publicHost,hostFingerprint:fingerprint(host.getPublicSSH()),live,local,
    closeWhere(predicate){for(const s of [...live.values()])if(predicate(s))s.stop();},
    stop(){for(const c of pending){try{c.end();}catch{}}server.close();}};
}
