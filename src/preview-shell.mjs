import {parse} from 'parse5';

// Membership comes only from this immutable package. Never blend in later working drafts.
export function versionTree(html,routes){
  const remaining=new Set(Object.keys(routes)),groups=[];
  remaining.delete('index.html');
  const stack=[parse(html)];
  while(stack.length){
    const n=stack.pop();
    if(n.tagName!=='details'){if(n.childNodes)for(let i=n.childNodes.length-1;i>=0;i--)stack.push(n.childNodes[i]);continue;}
    const files=[],nodes=[n];let name='';
    while(nodes.length){
      const el=nodes.pop();
      if(el.tagName==='summary'||el.tagName==='td'){
        const text=el.childNodes.map(c=>c.value||'').join('').trim();
        if(el.tagName==='summary')name=text.split('·')[0].trim().slice(0,100);
        else if(remaining.delete(text))files.push(text);
      }else if(el.childNodes)for(let i=el.childNodes.length-1;i>=0;i--)nodes.push(el.childNodes[i]);
    }
    if(files.length)groups.push([name||'同版页面',files]);
  }
  if(remaining.size)groups.push(['其他页面',[...remaining]]);
  return groups;
}
// Only this host document has a normal origin. Package HTML always runs in an opaque child.
function watch(bookmark){
  const frame=document.querySelector('iframe');
  const root=location.pathname.split('/').slice(0,3).join('/')+'/';
  const assetRoot=root.replace('/view/','/asset/');
  const alive=root.replace('/view/','/alive/');
  // Keep the session selector in memory only. The address bar always contains a reusable locator.
  const initial=location.pathname.replace('/view/','/asset/')+location.search+location.hash;
  const tree=document.querySelector('nav'),toggle=document.querySelector('#fold'),items=new Map();
  function pin(file){
    for(const [key,button] of items){
      if(key===file){
        button.setAttribute('aria-current','page');
        const section=button.closest('details');
        if(section)section.open=true;
        button.scrollIntoView({block:'nearest'});
      }else button.removeAttribute('aria-current');
    }
    const href=bookmark.base+encodeURIComponent(file);
    if(location.pathname+location.search+location.hash!==href)history.replaceState(null,'',href);
  }

  let ended=false,verified=false;
  let extra=null;
  function back(){
    extra?.remove();extra=null;
    document.querySelector('#back').hidden=true;
    frame.hidden=false;
  }
  document.querySelector('#back').onclick=back;
  if(bookmark.groups.length){
    const preference='od:preview-folded';
    const fold=closed=>{
      tree.hidden=closed;
      toggle.textContent=closed?'›':'‹';
      toggle.title=closed?'展开目录':'收起目录';
      toggle.setAttribute('aria-label',toggle.title);
      toggle.setAttribute('aria-expanded',String(!closed));
    };
    toggle.hidden=false;
    let collapsed=false;
    try{collapsed=localStorage.getItem(preference)==='1';}catch{}
    fold(collapsed);
    toggle.onclick=()=>{
      fold(!tree.hidden);
      try{localStorage.setItem(preference,tree.hidden?'1':'0');}catch{}
    };
    const add=(parent,file,label)=>{
      const button=document.createElement('button');
      button.textContent=label;button.title=file;
      button.onclick=()=>{
        if(ended||!Object.hasOwn(bookmark.routes,file))return;
        back();
        frame.contentWindow.postMessage({odHash:'#'+bookmark.routes[file]},'*');
      };
      parent.append(button);items.set(file,button);
    };
    add(tree,'index.html','设计首页');
    for(const [name,files] of bookmark.groups){
      const section=document.createElement('details'),summary=document.createElement('summary');
      summary.textContent=name;section.append(summary);
      for(const file of files)add(section,file,file.replace(/^[A-Z0-9]+-\d+_\d+_/,'').replace(/[.]html?$/i,''));
      tree.append(section);
    }
    tree.querySelector('input').oninput=e=>{
      const term=e.target.value.trim().toLowerCase();
      for(const section of tree.querySelectorAll('details')){
        const buttons=Array.from(section.querySelectorAll('button'));
        for(const b of buttons)b.hidden=!(section.firstChild.textContent+' '+b.title).toLowerCase().includes(term);
        section.hidden=buttons.every(b=>b.hidden);
        section.open=!!term||!!section.querySelector('[aria-current]');
      }
    };
  }
  pin(bookmark.file);
  addEventListener('pagehide',e=>{if(!e.persisted)navigator.sendBeacon(alive);});
  async function verify(){
    if(ended)return;
    try{
      const res=await fetch(alive,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
      if(res.status===204){verified=true;return;}
      // A previously live view may reauthenticate once through its public bookmark.
      // Never reload a rejected initial session in a loop, or retry a permission denial.
      if(res.status===401&&verified&&!ended&&document.visibilityState==='visible'){
        ended=true;frame.remove();extra?.remove();location.reload();return;
      }
    }catch{}
    if(ended)return;
    ended=true;
    back();frame.remove();tree.remove();toggle.remove();
    document.querySelector('p a').href=location.href;
    document.querySelector('p').hidden=false;
  }
  window.addEventListener('pageshow',verify);
  window.addEventListener('focus',verify);
  setInterval(verify,15000);
  addEventListener('message',e=>{
    if(ended||e.origin!=='null'||e.source!==frame.contentWindow&&e.source!==extra?.contentWindow)return;
    const path=e.data?.odPath||e.data?.odOpen;
    if(typeof path!=='string'||path.length>4096)return;
    let u;
    try{u=new URL(path,location.origin);}catch{return;}
    if(u.origin!==location.origin||!u.pathname.startsWith(assetRoot+'interactive/')||u.username||u.password)return;
    if(e.data.odOpen){
      if(extra&&u.pathname===assetRoot+'interactive/index.html'){
        back();
        frame.contentWindow.postMessage({odHash:u.hash},'*');
        return;
      }
      if(!extra){
        extra=frame.cloneNode(false);
        extra.title='同版参考资料';
        extra.src=u.href;
        frame.hidden=true;
        frame.after(extra);
        document.querySelector('#back').hidden=false;
      }else extra.src=u.href;
      return;
    }
    if(e.source!==frame.contentWindow)return;
    // The child already added an entry to the joint history. Do not push a second one.
    let route;
    try{route=decodeURI(u.hash.slice(1));}catch{return;}
    if(u.pathname!==new URL(initial,location.origin).pathname)return;
    const match=Object.entries(bookmark.routes).find(([,value])=>value===route);
    if(match)pin(match[0]);
  });
  frame.src=initial;
}
function routeBridge(){
  const publish=()=>parent.postMessage({odPath:location.pathname+location.search+location.hash},'*');
  addEventListener('hashchange',publish);
  addEventListener('pageshow',publish);
  addEventListener('load',publish);
  const root=location.pathname.split('/').slice(0,3).join('/')+'/interactive/';
  function open(path){
    const url=new URL(path,location.href);
    if(url.origin===location.origin&&url.pathname.startsWith(root))
      parent.postMessage({odOpen:url.pathname+url.search+url.hash},'*');
  }
  addEventListener('message',e=>{
    if(e.source===parent&&e.origin===location.origin&&typeof e.data?.odHash==='string'){
      if(e.data.odHash.startsWith('#'))location.hash=e.data.odHash;
      return;
    }
    if(e.origin==='null'&&typeof e.data?.odHelp==='string'&&/^Help\.html(#[^\s]*)?$/.test(e.data.odHelp)
        &&Array.from(document.querySelectorAll('iframe')).some(f=>f.contentWindow===e.source))
      open(root+e.data.odHelp);
  });
  addEventListener('click',event=>{
    const link=event.target.closest?.('a[href]');
    if(!link)return;
    const u=new URL(link.href,location.href);
    if(u.origin===location.origin&&u.pathname===location.pathname&&u.search===location.search&&!link.target)return;
    event.preventDefault();
    open(u.href);
  },true);
  // The portal creates opaque srcdoc frames at runtime, so an outer listener
  // cannot see their help clicks. Give only those frames a narrow help relay.
  function relay(){
    addEventListener('click',e=>{
      const raw=e.target.closest?.('a[href]')?.getAttribute('href');
      const target=raw?.match(/^(?:\.\.\/)*?(Help\.html(?:#[^\s]*)?)$/);
      if(target){e.preventDefault();parent.postMessage({odHelp:target[1]},'*');}
    },true);
  }
  const proto=HTMLIFrameElement.prototype,desc=Object.getOwnPropertyDescriptor(proto,'srcdoc');
  if(desc?.configurable&&desc.set)Object.defineProperty(proto,'srcdoc',{...desc,set(html){
    const script='<script>('+relay.toString()+')()<\/script>';
    desc.set.call(this,String(html).replace(/<head(?:\s[^>]*)?>/i,tag=>tag+script));
  }});
}
export const bridge='<script>('+routeBridge.toString()+')()</script>';
export function shell(id,encoded,nonce,version,digest,{project,file,routes,groups=[]}){
  const bookmark=JSON.stringify({base:'/p/'+project+'/'+digest+'/',file,routes,groups}).replaceAll('<','\\u003c');
  const title=(version+' · '+digest.slice(0,12)).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<title>交互预览 · '+title+'</title><style>body{display:flex;margin:0;font:16px system-ui;color:#24364a}[hidden]{display:none!important}#back{position:fixed;z-index:2;right:18px;bottom:16px;background:#2358c9;color:white;border:0;border-radius:6px;padding:9px 16px;cursor:pointer}iframe{display:block;flex:1;min-width:0;height:100dvh;border:0}p{margin:15vh auto;text-align:center}</style>'+
    `<style>nav{box-sizing:border-box;width:min(250px,40vw);height:100dvh;overflow:auto;padding:12px;border-right:1px solid #d8e1ec;font-size:13px}
    nav strong{display:block;margin:0 0 12px 4px}nav input{width:100%;box-sizing:border-box;padding:7px;border:1px solid #d8e1ec;border-radius:5px;margin-bottom:10px}
    nav button,summary{display:block;box-sizing:border-box;font:inherit;text-align:left;background:white;border:none;width:100%;padding:8px;overflow-wrap:anywhere;cursor:pointer;color:inherit;border-radius:5px}
    summary{display:list-item;font-weight:600}details button{padding-left:20px}nav button:hover,summary:hover{background:#f5f8fc}
    nav [aria-current]{background:#e9f2ff;color:#205ecc;font-weight:600}#fold{position:fixed;top:50%;left:0;z-index:2;border:1px solid #d8e1ec;border-left:none;border-radius:0 6px 6px 0;background:white;color:#3d4e66;padding:6px 3px;cursor:pointer;font-size:18px}
    nav:not([hidden])+#fold{left:min(250px,40vw)}</style></head>`+
    '<body><nav id="tree" aria-label="同版目录" hidden><strong>模块与页面</strong><input type="search" aria-label="搜索同版页面" placeholder="搜索模块或页面"></nav><button id="fold" aria-controls="tree" hidden></button><iframe title="团队设计预览" referrerpolicy="no-referrer" sandbox="'+(encoded.startsWith('static/')?'':'allow-scripts')+'"></iframe>'+
    '<button id="back" hidden>返回设计预览</button><p hidden>预览已断开或权限已变化。<a href="" rel="noreferrer">重新验证并打开本页</a></p><script nonce="'+nonce+'">('+watch.toString()+')('+bookmark+')</script></body></html>';
}
