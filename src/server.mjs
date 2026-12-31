import {pageRequestBytes} from './page-limits.mjs';
import https from 'node:https';
import {readFileSync} from 'node:fs';
import {resolve,join} from 'node:path';

import {openStore,check,hash} from './store.mjs';
import {gateway} from './gateway.mjs';
import {controller} from './api.mjs';
import {projectService} from './projects.mjs';
import {studioAssets} from './studio.mjs';
import {guideAssets} from './guide.mjs';
import {previewUpload} from './preview-upload.mjs';
import {previewConfig,createPreview} from './preview.mjs';
import {provisioning} from './provisioning.mjs';
const serveStudio=studioAssets();

process.umask(0o077);
const env=process.env;
const dir=resolve(env.TEAM_DATA||'state');
const host=env.TEAM_HOST||'127.0.0.1';
const port=Number(env.TEAM_PORT||7457),sshPort=Number(env.TEAM_SSH_PORT||7458);
const origin='https://'+host+':'+port;
const store=openStore(dir);
if(process.argv[2]==='init'){
  store.db.close();
  process.exit(0);
}
if(process.argv[2]==='bootstrap'){
  const email=String(process.argv[3]||'').toLowerCase();
  check(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email),400,'请指定首位管理员邮箱');
  console.log(origin+'/#invite='+store.invite(email,'团队管理员','admin').code);
  store.db.close();
  process.exit(0);
}
const config=previewConfig(env,dir,origin);
const service=projectService(store,join(dir,'daemon.sock'),resolve(env.OD_PROJECTS),{origin,previewProject:config?.project});
const ssh=gateway(store,service,readFileSync(join(dir,'host')));
const preview=config&&createPreview(store,config);
const identity=provisioning(store,ssh,origin,env.TEAM_PROVISION_ORIGIN,env.TEAM_PROVISION_KEY_SHA256,config?.origin,
  Date.now,env.TEAM_PROVISION_SHARED_GATEWAY==='1');
const handle=controller(store,service,ssh,{host,sshPort,...(identity?{externalOrigin:identity.origin}:{}),...(config?{previewProject:config.project,previewOrigin:config.origin}:{})});
const guide=guideAssets({host,port,sshPort,hostFingerprint:ssh.hostFingerprint,cert:readFileSync(join(dir,'tls.crt'))});
const assets=new Map(['index.html','team.js','style.css','history.js','history.css','history-preview.js','vendor/lucide.min.js'].map(file=>[
  file==='index.html'?'/':'/'+file,{body:readFileSync(new URL('../web/'+file,import.meta.url)),
  type:file.endsWith('js')?'text/javascript':file.endsWith('css')?'text/css':'text/html'}
]));
assets.set('/design-client.mjs',{body:readFileSync(new URL('./design-client.mjs',import.meta.url)),type:'text/javascript'});
const rates=new Map();
function limit(key,max) {
  const count=(rates.get(key)||0)+1;rates.set(key,count);check(count<=max,429,'请求过多，请稍后重试');
}
let cleanedAt=0;
setInterval(()=>{
  rates.clear();store.run('DELETE FROM web WHERE until<=?',Date.now());
  // Trash (30d / 200 rows) and idempotency (24h) are scanned every 10 minutes; a
  // failure in one sweep is logged and never blocks the 60s session cleanup.
  if(Date.now()-cleanedAt>=600000){
    cleanedAt=Date.now();
    try{store.cleanup();}catch(e){console.error('清理任务失败',e?.message||e);}
  }
},60000).unref();
let publishing=false;
const httpsServer=https.createServer({
  key:readFileSync(join(dir,'tls.key')),cert:readFileSync(join(dir,'tls.crt')),minVersion:'TLSv1.2',
  requestTimeout:config?120000:15000,headersTimeout:10000
},async(req,res)=>{
  if(config&&!config.listener&&req.socket.servername===config.hostname)return preview.serve(req,res);
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  // CSP allows any https host for fetches so the personal model settings can reach user-supplied OpenAI-compatible endpoints (https-only, validated by modelEndpoint in team.js).
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-src 'self' about:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; connect-src 'self' https:");
  res.setHeader('Content-Type','application/json; charset=utf-8');
  let uploading=false;
  try{
    check(req.headers.host===host+':'+port);
    if(config&&req.url==='/')res.setHeader('Content-Security-Policy',
      res.getHeader('Content-Security-Policy').replace("form-action 'none'","form-action "+config.origin)
        .replace("frame-src 'self' about:","frame-src 'self' about: "+config.origin+'/embed'));
    if((req.method==='GET'||req.method==='HEAD')&&guide.has(req.url)){
      const {body,type}=guide.get(req.url);
      res.setHeader('Content-Type',type);
      res.setHeader('Content-Length',body.length);
      res.end(req.method==='HEAD'?undefined:body);return;
    }
    if(req.method==='GET'&&assets.has(req.url)){
      const asset=assets.get(req.url);
      if(req.url==='/design-client.mjs')res.setHeader('Content-Disposition','attachment; filename="design-client.mjs"');
      res.setHeader('Content-Type',asset.type+'; charset=utf-8');res.end(asset.body);return;
    }
    if(await serveStudio(req,res,config?.origin))return;
    // Binary download route: authenticated by the same web cookie and host check,
    // never wrapped in the JSON envelope; answers with attachment + sandbox CSP.
    if(req.method==='GET'&&req.url.startsWith('/api/filedownload?')){
      limit(req.socket.remoteAddress,360);
      const query=new URL(req.url,'https://'+host).searchParams;
      const cookie=/(?:^|; )__Host-team=([a-zA-Z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie||'')?.[1]||'';
      const digest=hash(cookie);
      const session=cookie?store.one('SELECT uid FROM web WHERE token=? AND until>?',digest,Date.now()):null;
      check(session,401,'请登录');
      const file=await service.call(session.uid,'download_file',{project:query.get('project')||'',path:query.get('path')||''},
        ()=>!!store.one('SELECT 1 FROM web WHERE token=? AND uid=? AND until>?',digest,session.uid,Date.now()));
      res.setHeader('Content-Type',file.type);
      res.setHeader('Content-Disposition','attachment; filename="'+String(file.filename).replace(/["\r\n]/g,'')+'"');
      res.setHeader('Content-Security-Policy',"sandbox; default-src 'none'");
      res.setHeader('Content-Length',file.body.length);
      res.end(file.body);return;
    }
    const stream=preview&&req.url==='/api/previewpublish'&&req.headers['content-type']==='application/x-ndjson';
    if(identity&&req.url.startsWith('/api/v1/accounts/')){
      limit('managed:'+req.socket.remoteAddress,180);
      return await identity.serve(req,res);
    }
    check(req.method==='POST'&&req.headers.origin===origin&&(stream||req.headers['content-type']==='application/json'));
    check(/^\/api\/[a-z]+$/.test(req.url),404,'路径不存在');
    const action=req.url.slice(5);
    const peer=req.socket.remoteAddress;
    limit(peer,360);
    if(['register','login','password'].includes(action))limit('auth:'+peer,30);
    const token=/(?:^|; )__Host-team=([a-zA-Z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie||'')?.[1]||'';
    const pageActions=['editcomponent','newpage','studionew','studiowrite'];
    if(pageActions.includes(action)){
      // A page body can be tens of megabytes. Require a session before it is
      // buffered so an unauthenticated caller cannot reserve that memory.
      const session=token?store.one('SELECT uid FROM web WHERE token=? AND until>?',hash(token),Date.now()):null;
      check(session,401,'请登录');
    }
    if(preview&&action==='previewpublish'){
      preview.preflight(token);
      check(!publishing,429,'另一个交互版本正在上传');
      publishing=uploading=true;
    }
    let body;
    if(stream)body=await previewUpload(req);
    else{
      const chunks=[];let size=0;
      const limitBytes=uploading?12*1024*1024:action==='uploadasset'?8*1024*1024:pageActions.includes(action)?pageRequestBytes:
        ['localdesign','setcatalog','modelproxy'].includes(action)?1048576:16384;
      for await(const chunk of req){size+=chunk.length;check(size<=limitBytes,413,'请求过大');chunks.push(chunk);}
      try{body=JSON.parse(Buffer.concat(chunks));}catch{check(false,400,'无效请求');}
    }
    const data=preview&&['previewdraft','previewembed'].includes(action)?await preview.draft(body,token,service,action==='previewembed'):
      preview&&action.startsWith('preview')?preview.request(action,body,token):await handle(action,body,token,res);
    res.end(JSON.stringify(data));
  }catch(e) {
    if(!e.status)console.error('Request failed',e.code||e.name);
    res.statusCode=e.status||502;
    res.end(JSON.stringify({error:e.status?e.message:'服务暂不可用，请检查 OpenDesign 和平台日志'}));
  }finally{if(uploading)publishing=false;}
});
// IP literals have no DNS SNI. Terminate preview TLS on a separate internal socket.
const ipPreview=config?.listener?https.createServer({...config.listener,requestTimeout:15000,headersTimeout:10000},preview.serve):null;
if(ipPreview){
  ipPreview.maxConnections=96;
  const previewPort=Number(env.TEAM_PREVIEW_LISTEN_PORT||7459);
  check(Number.isInteger(previewPort)&&previewPort>=1024&&previewPort<=65535&&![port,sshPort].includes(previewPort));
  ipPreview.listen(previewPort,env.TEAM_BIND_HOST||'127.0.0.1');
}else if(config)httpsServer.addContext(config.hostname,config.context);
httpsServer.maxConnections=96;
ssh.server.listen(sshPort,env.TEAM_BIND_HOST||host);
httpsServer.listen(port,env.TEAM_BIND_HOST||host,()=>console.log('Team service ready',origin));
process.on('SIGTERM',()=>{
  ipPreview?.close();ipPreview?.closeAllConnections();
  ssh.stop();httpsServer.close();httpsServer.closeAllConnections();
  setTimeout(()=>process.exit(),500).unref();
});
