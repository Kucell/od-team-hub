import {pageBytes} from './page-limits.mjs';
import {readFileSync} from 'node:fs';
import {join,extname} from 'node:path';
import {isIP} from 'node:net';
import {createSecureContext} from 'node:tls';
import {X509Certificate} from 'node:crypto';
import {check,hash,secret} from './store.mjs';
import {previewStore} from './preview-store.mjs';
import {checkStandalone} from './design-pages.mjs';
import {shell,bridge,versionTree} from './preview-shell.mjs';

const mime={
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8','.htm':'text/html; charset=utf-8','.ico':'image/x-icon','.bmp':'image/bmp','.avif':'image/avif','.wasm':'application/wasm',
  '.json':'application/json; charset=utf-8','.md':'text/plain; charset=utf-8','.txt':'text/plain; charset=utf-8',
  '.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.gif':'image/gif','.jpg':'image/jpeg',
  '.jpeg':'image/jpeg','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.otf':'font/otf',
  '.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.mp4':'video/mp4','.webm':'video/webm'
};
const digestRE=/^[a-f0-9]{64}$/;
const actions=new Map(Object.entries({
  previewlist:[],previewmanifest:['digest'],previewread:['digest','path'],previewlaunch:['digest','file'],
  previewactivate:['expected','digest'],previewpublish:['expected','manifest','blobs']
}));
const expired='预览授权已失效，请返回团队项目重新打开。';
const life=1800;
const draftPolicy="sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src blob:; base-uri 'none'; form-action 'none'";
function embeddedShell(management,nested){
  if(top===window||nested!==(parent!==top))return;
  const channel=new MessageChannel();
  channel.port1.onmessage=event=>{
    channel.port1.close();
    if(typeof event.data!=='string')return;
    document.open();
    document.write(event.data);
    document.close();
  };
  top.postMessage({kind:'od-embed-ready',id:location.search.split('=')[1]},management,[channel.port2]);
}
const encode=path=>path.split('/').map(encodeURIComponent).join('/');
export function previewConfig(env,dir,management){
  if(!env.TEAM_PREVIEW_HOST&&!env.TEAM_PREVIEW_PROJECT&&!env.TEAM_PREVIEW_IP)return null;
  const address=env.TEAM_PREVIEW_IP;
  const hostname=address||env.TEAM_PREVIEW_HOST,project=env.TEAM_PREVIEW_PROJECT;
  const admin=new URL(management);
  if(address){
    check(!env.TEAM_PREVIEW_HOST&&isIP(address)===4&&isIP(admin.hostname)===4&&address!==admin.hostname
      &&address.split('.').slice(0,3).join('.')===admin.hostname.split('.').slice(0,3).join('.')
      &&!/[.](0|255)$/.test(address)&&/^(?:192[.]168[.]|10[.]|172[.](?:1[6-9]|2[0-9]|3[01])[.]|127[.])/.test(address)
      &&typeof project==='string'&&/^[\w-]{1,100}$/.test(project),400,'IP 预览需要独立的内网地址和项目');
  }else check(typeof hostname==='string'&&hostname.length<=253&&hostname.split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))
    &&!isIP(hostname)&&hostname!==admin.hostname&&new URL('https://'+hostname).hostname===hostname
    &&typeof project==='string'&&/^[\w-]{1,100}$/.test(project),400,'预览需要独立 DNS 主机名和项目');
  const key=readFileSync(join(dir,'preview.key')),cert=readFileSync(join(dir,'preview.crt'));
  const leaf=new X509Certificate(cert);
  check((address?leaf.checkIP(address):leaf.checkHost(hostname,{subject:'never',wildcards:false}))&&Date.parse(leaf.validFrom)<=Date.now()&&Date.now()<Date.parse(leaf.validTo),400,'预览证书不匹配或过期');
  const context=createSecureContext({key,cert,minVersion:'TLSv1.2'});
  const origin='https://'+hostname+(admin.port?':'+admin.port:'');
  return {hostname,project,origin,management,context,...(address?{listener:{key,cert,minVersion:'TLSv1.2'}}:{})};
}

export function createPreview(store,config,now=Date.now){
  const {origin,project,management}=config;
  const repo=previewStore(store);
  const tickets=new Map(),sessions=new Map();
  function prune(){
    for(const map of [tickets,sessions])for(const [k,s] of map)if(now()>=s.until||now()>=s.abandoned)map.delete(k);
  }
  function capacity(map,uid){
    check(map.size<512&&[...map.values()].filter(s=>s.uid===uid).length<32,429,'预览窗口较多，请关闭闲置页面后重试');
  }
  function authorize(tokenHash,write=false){
    const uid=store.one('SELECT uid FROM web WHERE token=? AND until>?',tokenHash,now())?.uid;
    check(uid,401,expired);
    const level=store.level(uid,project);
    check(level>0&&(!write||(level>=2&&store.member(uid).role==='admin')));
    return uid;
  }
  function request(action,body,token){
    const uid=authorize(hash(token),action==='previewactivate'||action==='previewpublish');
    const fields=actions.get(action);
    check(fields&&body?.project===project&&!Array.isArray(body)&&Object.keys(body).length===fields.length+1&&fields.every(f=>Object.hasOwn(body,f)),400,'预览请求格式或项目有误');
    if(fields.includes('digest'))check(typeof body.digest==='string'&&digestRE.test(body.digest),400,'版本无效');
    if(fields.includes('expected'))check(body.expected===null||typeof body.expected==='string'&&digestRE.test(body.expected),400,'基线无效');
    const {digest,expected,file,path}=body;
    if(action==='previewlist')return repo.list(project);
    if(action==='previewpublish')return repo.publish(project,uid,expected,body.manifest,body.blobs);
    if(action==='previewactivate')return repo.activate(project,uid,expected,digest);
    if(action==='previewmanifest')return {manifest:repo.manifest(project,digest)};
    if(action==='previewread'){
      check(typeof path==='string'&&path.length<=512,400,'路径有误');
      const data=repo.read(project,digest,path);
      return {data:data.toString('base64'),sha256:hash(data)};
    }
    const m=repo.manifest(project,digest);
    check(typeof file==='string'&&file.length<=220,400,'请选择设计页');
    const doc=/^DEV-[^/]+\.html$/i.test(file)&&m.files.some(f=>f.path==='static/'+file);
    check(doc||Object.hasOwn(m.routes,file),404,'此版本缺少目标页');
    prune();
    capacity(tickets,uid);capacity(sessions,uid);
    const ticket=secret();
    const single=m.version.startsWith('单页评审 · ');
    tickets.set(hash(ticket),{uid,file,until:now()+30000,tokenHash:hash(token),digest,
      path:doc?'static/'+file:'interactive/'+(single?file:m.entry),route:doc||single?'':m.routes[file]});
    store.audit(uid,'打开交互预览',project+'/'+digest+'/'+file);
    return {url:origin+'/launch',ticket};
  }
  async function draft(body,token,service,embedded=false){
    const tokenHash=hash(token),uid=authorize(tokenHash);
    check(body?.project===project&&Object.keys(body).length===2&&typeof body.path==='string'&&/\.html?$/i.test(body.path),400,'请选择项目 HTML 工作稿');
    prune();capacity(tickets,uid);capacity(sessions,uid);
    const {content,version}=await service.call(uid,'get_file',body,()=>authorize(tokenHash)===uid);
    authorize(tokenHash);
    check(Buffer.byteLength(content)<=pageBytes,413,'独立工作稿上限为 8 MiB');
    checkStandalone(content);
    if(embedded){
      // Authenticated management request only. Never hand the frame a credential.
      store.audit(uid,'内嵌预览工作稿',project+'/'+body.path);
      return {content,version};
    }
    prune();capacity(tickets,uid);capacity(sessions,uid);
    const ticket=secret();
    tickets.set(hash(ticket),{uid,tokenHash,until:now()+30000,path:'draft/'+body.path,html:content});
    store.audit(uid,'新标签预览工作稿',project+'/'+body.path);
    return {url:origin+'/launch',ticket};
  }
  async function launch(req,res){
    // Referrer-Policy: no-referrer / rel=noreferrer can make Origin opaque.
    check(req.method==='POST'&&[management,'null'].includes(req.headers.origin)
      &&(!req.headers['sec-fetch-dest']||req.headers['sec-fetch-dest']==='document')
      &&req.headers['content-type']==='application/x-www-form-urlencoded');
    let raw='';
    for await(const chunk of req){raw+=chunk;check(raw.length<=64,413,'请求过大');}
    check(/^ticket=[\w-]{43}$/.test(raw),400,'无效的预览请求');
    const key=hash(raw.slice(7)),s=tickets.get(key);
    tickets.delete(key);check(s&&s.until>now(),401,expired);
    authorize(s.tokenHash);capacity(sessions,s.uid);
    const id=secret().slice(0,22),cookie=secret();
    sessions.set(id,{...s,proof:hash(cookie),until:now()+life*1000});
    res.setHeader('Set-Cookie','__Host-od-'+id+'='+cookie+'; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age='+life);
    // The public selector is not a bearer credential. Refresh requires its matching session cookie.
    res.statusCode=303;
    res.setHeader('Location','/view/'+id+'/'+encode(s.path)+(s.route?'#'+encodeURI(s.route):''));
    res.end();
  }
  async function serve(req,res){
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Opener-Policy','same-origin');
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), usb=(), serial=(), payment=(), display-capture=(), autoplay=()');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    try{
      check(req.headers.host===new URL(origin).host&&!/(?:^|;\s*)__Host-team=/.test(req.headers.cookie||''));
      prune();
      if(req.url==='/launch')return await launch(req,res);
      if(req.method==='GET'&&/^\/embed\?(team|studio)=[a-f0-9-]{36}$/.test(req.url)){
        check(req.headers['sec-fetch-dest']==='iframe',403,'请从团队设计页打开');
        res.setHeader('Content-Type',mime['.html']);
        // Studio itself has an opaque sandbox origin. Only its public, data-free
        // bootstrap can be framed there. The port targets the exact management origin.
        const nested=req.url.startsWith('/embed?studio=');
        res.setHeader('Content-Security-Policy',draftPolicy+(nested?'':'; frame-ancestors '+management));
        // Public empty loader. Only the authenticated top window can supply a document.
        res.end('<!doctype html><html><head><meta charset="utf-8"><script>('+embeddedShell.toString()+')('+JSON.stringify(management)+','+nested+')</script></head></html>');
        return;
      }
      // A bookmark is a locator, never a grant. Do not even probe the store here.
      if(req.method==='GET'&&req.url.startsWith('/p/')){
        const m=/^\/p\/([\w-]{1,100})\/([a-f0-9]{64})\/([^/?#]{1,2560})$/.exec(req.url);
        check(m&&m[1]===project,404,'固定链接无效');
        let file;
        try{file=decodeURIComponent(m[3]);}catch{check(false,400,'文件名无效');}
        check(file.length<=220&&encodeURIComponent(file)===m[3]&&/^[^/\\?#\u0000-\u001f]+\.html?$/i.test(file),400,'文件名无效');
        res.statusCode=303;
        res.setHeader('Location',management+'/#'+new URLSearchParams({preview:project,digest:m[2],file}));
        res.end();return;
      }
      const closing=req.method==='POST'&&req.headers.origin===origin&&req.url.startsWith('/alive/');
      check(req.method==='GET'||closing,405,'不支持此操作');
      const match=/^\/(view|asset|alive)\/([\w-]{22})\/([^?#]*)(?:\?[^#]*)?$/.exec(req.url);
      check(match,404,'预览地址无效');
      const [,kind,id,encoded]=match;
      const s=sessions.get(id);
      const proof=(req.headers.cookie||'').split(/;\s*/).find(c=>c.startsWith('__Host-od-'+id+'='))?.split('=')[1];
      check(s&&proof&&hash(proof)===s.proof,401,expired);
      try{authorize(s.tokenHash);}catch(e){sessions.delete(id);throw e;}
      if(kind==='alive'){
        // A reload also fires pagehide. Let the replacement page reclaim its lease.
        if(closing)s.abandoned=now()+90000;
        else delete s.abandoned;
        res.statusCode=204;res.end();return;
      }
      let path;
      try{path=decodeURIComponent(encoded);}catch{check(false,400,'无效路径');}
      check(encode(path)===encoded&&path.startsWith(s.path.split('/')[0]+'/'),404,'资源路径无效');
      const ext=extname(path).toLowerCase(),type=mime[ext];
      check(type,404,'未知资源类型');
      if(s.html!==undefined){
        check(kind==='view'&&path===s.path&&(!req.headers['sec-fetch-dest']||req.headers['sec-fetch-dest']==='document'),404,'工作稿预览地址无效');
        res.setHeader('Content-Type',mime['.html']);
        res.setHeader('Content-Security-Policy',draftPolicy+"; frame-ancestors 'none'");
        res.end(s.html);return;
      }
      const doc=path.startsWith('static/');
      if(kind==='view'){
        const manifest=repo.manifest(project,s.digest);
        check(manifest.files.some(f=>f.path===path),404,'版本中缺少此文件');
        const nonce=secret();
        res.setHeader('Content-Type',mime['.html']);
        res.setHeader('Content-Security-Policy',`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-src ${origin}/asset/${id}/; connect-src ${origin}/alive/${id}/; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
        const index=manifest.files.find(f=>f.path==='static/'+manifest.entry);
        const groups=doc||manifest.version.startsWith('单页评审 · ')?[]:
          versionTree(index.bytes<=524288?repo.read(project,s.digest,index.path).toString('utf8'):'',manifest.routes);
        res.end(shell(id,encoded,nonce,manifest.version,s.digest,{project,file:s.file,routes:doc?{}:manifest.routes,groups}));return;
      }
      // Only the trusted wrapper can frame a document. No direct top-level execution.
      if(type===mime['.html'])check(req.headers['sec-fetch-dest']==='iframe');
      const bytes=repo.read(project,s.digest,path);
      if(ext==='.woff'||ext==='.woff2'||ext==='.ttf'||ext==='.otf')
        res.setHeader('Access-Control-Allow-Origin','null');
      res.setHeader('Content-Type',type);
      if(type!==mime['.html']){res.end(bytes);return;}
      const root=origin+'/asset/'+id+'/';
      res.setHeader('Content-Security-Policy',`sandbox${doc?'':' allow-scripts'}; default-src 'none'; script-src ${doc?"'none'":"'unsafe-inline' "+root}; style-src 'unsafe-inline' ${root}; img-src data: blob: ${root}; media-src blob: ${root}; font-src data: ${root}; frame-src about:; frame-ancestors ${origin}; base-uri 'none'; form-action 'none'`);
      if(doc){res.end(bytes);return;}
      let html=bytes.toString('utf8').replace(/<head(?:\s[^>]*)?>/i,tag=>tag+bridge);
      // Linked stylesheets inside the version bundle would otherwise depend on
      // cookies from an opaque sandbox, so inline every local stylesheet it ships.
      const dir=path.includes('/')?path.slice(0,path.lastIndexOf('/')+1):'';
      html=html.replace(/<link\s+rel="stylesheet"\s+href="([^"]+)">/g,(tag,href)=>{
        if(/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)||href.startsWith('/'))return tag;
        let css;
        try{css=repo.read(project,s.digest,dir+(href.startsWith('./')?href.slice(2):href)).toString('utf8');}
        catch{return tag;}
        check(!/<\/style/i.test(css),400,'无效的样式');
        return '<style>'+css+'</style>';
      });
      res.end(html);
    }catch(error){
      res.statusCode=error.status||502;
      res.setHeader('Content-Type','text/plain; charset=utf-8');
      res.end(error.status?error.message:'预览暂不可用，请返回团队项目。');
    }
  }
  return {request,serve,draft,preflight:token=>authorize(hash(token),true)};
}
