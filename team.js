'use strict';
const $=s=>document.querySelector(s);
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=i=>`<i data-lucide="${i}"></i>`;
const btn=(act,text,css='',ico='')=>`<button type="button" data-act="${act}" class="${css}" title="${text}" aria-label="${text}">${ico?icon(ico):''}${css==='icon'?'':text}</button>`;
const opts=(items,selected)=>items.map(([v,l])=>`<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(l)}</option>`).join('');
const field=(label,name,type='text',attrs='')=>`<label>${label}<input required type="${type}" name="${name}" ${attrs}></label>`;
const minPasswordLength=8;
const pwd=(label,name='password')=>field(label,name,'password',`minlength="${minPasswordLength}" maxlength="128" autocomplete="${name==='old'?'current-password':'new-password'}"`);
const when=t=>new Date(t).toLocaleString('zh-CN',{hour12:false});
const roles={viewer:'查看者',editor:'设计人员',admin:'管理员'};
const labels={proof:'待验证',pending:'待审批',active:'已授权',rejected:'已拒绝',revoked:'已撤销'};
const grants=['无权限','查看','编辑'];
const badge=(kind,label)=>`<span class="badge ${kind}">${label}</span>`;
const views={keys:['key-round','SSH 密钥'],people:['users','成员管理'],grants:['folder-lock','项目权限'],
 sessions:['monitor-dot','在线会话'],audit:['scroll-text','审计日志'],mine:['fingerprint','我的密钥'],
 mcp:['unplug','MCP 配置'],projects:['folder-open','空间项目'],roster:['users-round','团队成员'],
 activity:['history','空间动态'],inbox:['mail','团队邀请'],teams:['building-2','团队管理']};
const teamRoles={owner:'负责人',manager:'团队管理员',editor:'设计成员',viewer:'查看者',personal:'仅本人'};
const visibilityNames={private:'个人私有',shared:'团队共享',restricted:'受限项目',legacy:'旧项目'};
let selected;
const current=()=>data.spaces.find(s=>s.id===selected);
const spaceArgs=()=>({space:current().id,revision:current().revision});
const panel=$('#panel');
let data,view,search='',tab='',page=1,device,app='Claude Code',toastTimer,epoch=0;
if(location.hash==='#mykeys')view='mine';
const activation=location.hash.startsWith('#invite=')?new URLSearchParams(location.hash.slice(1)):null;
let invite=activation?.get('invite')||'';
const activationTeam=Number(activation?.get('team-invite'))||0;
activation?.delete('invite');
const linkedInvite=()=>Number(/^#team-invite=([1-9]\d{0,14})$/.exec(location.hash)?.[1]||0);
const designLink=()=>/^#(design|draft)=/.test(location.hash);
if(location.hash&&!teamHash()&&!linkedInvite()&&!designLink()&&!location.hash.startsWith('#directory=')&&!location.hash.startsWith('#preview='))history.replaceState(null,'','/');
let openedTeam=null,loadSequence=0;
function teamHash(){return location.hash.startsWith('#team=');}
function teamAddress(project,path,preview=false){
  const params=new URLSearchParams({team:project,file:path}),pos=indexPositions.get(project);
  if(preview)params.set('mode','preview');
  if(pos?.groups.length)params.set('groups',pos.groups.join(','));
  if(pos?.scroll)params.set('y',String(Math.round(pos.scroll)));
  return '/#'+params;
}
function readTeamAddress(fragment){
  const params=new URLSearchParams(fragment.slice(1)),project=params.get('team'),path=params.get('file');
  const groups=params.get('groups')||'',y=params.get('y')||'0';
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(project||'')||!path||path.length>220||!/[.]html?$/i.test(path)||
      [...params.keys()].some(k=>!['team','file','groups','y','mode'].includes(k)||params.getAll(k).length!==1)||
      (params.has('mode')&&params.get('mode')!=='preview')||
      !/^(?:[0-9]{1,3}(?:,[0-9]{1,3}){0,127})?$/.test(groups)||!/^\d{1,7}$/.test(y))
    throw Error('团队设计页地址无效。请重新复制页面链接。');
  return {project,path,preview:params.has('mode'),position:{groups:groups?groups.split(',').map(Number):[],scroll:Number(y)}};
}
function syncTeamAddress(push=false){
  if(!openedTeam||!panel.open)return;
  const address=teamAddress(openedTeam.project,openedTeam.path,openedTeam.preview);
  if(address!==location.pathname+location.hash)history[push?'pushState':'replaceState'](null,'',address);
}
function navigateTeam(){
  if(!data)return;
  if(openedTeam&&panel.open){
    if(!openedTeam.leave()){syncTeamAddress();return;}
    if(teamHash()){
      try{
        const {project,path,position,preview}=readTeamAddress(location.hash);
        const i=project===openedTeam.project&&!preview?data.projects.findIndex(p=>p.id===project&&p.level>0):-1;
        if(i>=0&&path!==openedTeam.path){indexPositions.set(project,position);switchDesign(i,path,openedTeam.form,true);return;}
      }catch{}
    }
    openedTeam=null;panel.close();
  }
  loadSequence++;
  if(!panel.open)refresh().catch(err=>toast(err.message));
}
window.addEventListener('hashchange',navigateTeam);
const isAdmin=()=>data.me.role==='admin';
const user=id=>data.people.find(p=>p.id===id);
const key=id=>data.keys.find(k=>k.id===id);
const mine=()=>data.keys.filter(k=>k.uid===data.me.id);
const person=id=>{
  const p=user(id);
  return p?`<div class="person"><span class="avatar tone${p.id%6}">${esc(p.name[0])}</span><div><strong>${esc(p.name)}</strong><small>${esc(p.email)}</small></div></div>`:'系统';
};
function toast(text){
  clearTimeout(toastTimer);$('#toast').textContent=text;$('#toast').hidden=false;
  toastTimer=setTimeout(()=>$('#toast').hidden=true,3800);
}
async function api(action,body={},signal){
  const response=await fetch('/api/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal});
  const result=await response.json();
  if(!response.ok){
    if(response.status===401&&action!=='login'){panel.close();data=null;view=null;login();}
    throw Object.assign(Error(result.error||'请求失败'),{status:response.status});
  }
  return result;
}
const brand=`<div class="brand"><span>${icon('layers')}</span>od-team-hub</div>`;
const guideLink=`<a class="guide-link" href="/guide" target="_blank" rel="noopener noreferrer">${icon('book-open')}团队接入指南${icon('arrow-up-right')}</a>`;
function login(){
  identityPath=defaultIdentity;
  const register=!!invite;
  $('#shell').innerHTML=`<section class="auth">${brand}<h1>${register?'激活团队账号':'登录团队控制台'}</h1>
    ${register&&activationTeam?'<p class="hint">设置密码后，请确认是否加入受邀团队。</p>':''}
    ${designLink()||location.hash.startsWith('#preview=')?'<p class="hint">使用有项目查看权限的账号登录后，将打开链接指定的版本和页面。</p>':''}
    <form>${register?pwd(`密码（至少 ${minPasswordLength} 位）`)+pwd('确认密码','confirm'):
    field('邮箱','email','email','autocomplete="username"')+field('密码','password','password','autocomplete="current-password"')}
    <p class="error" role="alert"></p><button class="primary">${register?'激活账号':'登录'}</button></form>
    ${register?btn('login','返回登录','link'):`<p class="hint">${linkedInvite()?'请使用收到团队邀请的平台账号登录，确认后才会加入。':'新成员请使用管理员发出的邀请链接。'}</p>`}
    <div class="guide-links">${guideLink}<button type="button" data-copy-llm class="link" title="复制接入说明，粘贴给你的 Agent">${icon('copy')}复制 LLM.md</button></div></section>`;
  lucide.createIcons();
  $('#shell form').onsubmit=async e=>{
    e.preventDefault();const form=e.currentTarget,b=Object.fromEntries(new FormData(form));
    form.querySelector('button').disabled=true;
    try {
      if(register&&b.password!==b.confirm)throw Error('两次密码不一致');
      await api(register?'register':'login',register?{code:invite,password:b.password}:b);
      if(register&&activationTeam)history.replaceState(null,'','/#team-invite='+activationTeam);
      invite='';await refresh();
    }catch(err){form.querySelector('.error').textContent=err.message;}
    finally{form.querySelector('button').disabled=false;}
  };
}
async function refresh(){
  const request=++epoch;
  const state=await api('state');
  if(request!==epoch)return;
  data=state;
  if(!current())selected=data.spaces.find(s=>s.personal)?.id;
  if(!view||(!isAdmin()&&['keys','people','grants','audit','teams'].includes(view))||
    (current().personal&&['activity','roster'].includes(view)))view=isAdmin()?'keys':'projects';
  if(teamHash()&&!panel.open){
    try{
      const {project,path,position,preview}=readTeamAddress(location.hash);
      const i=state.projects.findIndex(p=>p.id===project&&p.level>0);
      if(i<0)throw Error('无权打开此项目，或项目已移除');
      selected=state.projects[i].space??selected;go('projects');
      indexPositions.set(project,position);
      await openDesign(i,path,true,preview);
    }catch(err){
      if(err.status!==401&&request===epoch){
        history.replaceState(null,'','/');render();modal('无法打开团队设计页',esc(err.message));
      }
    }
    return;
  }
  if(location.hash.startsWith('#design=')&&!panel.open){
    const args=new URLSearchParams(location.hash.slice(1)),project=args.get('design');
    try{
      const i=state.projects.findIndex(p=>p.id===project&&p.level>0);
      if(i<0||args.size!==2)throw Error('此项目不可用');
      const result=await api('designpage',{project,pageId:args.get('page')});
      if(request!==epoch)return;
      selected=state.projects[i].space??selected;go('projects');
      await openDesign(i,result.page.path,true);
    }catch(err){
      if(err.status!==401&&request===epoch){history.replaceState(null,'','/');render();modal('无法打开设计页',esc(err.message));}
    }
    return;
  }
  if(designLink()&&!panel.open){
    const fragment=location.hash,params=new URLSearchParams(fragment.slice(1));
    const project=params.get('draft'),path=params.get('path');
    const fresh=()=>request===epoch&&location.hash===fragment;
    try{
      if(params.size!==2||!path||project!==state.settings.previewProject||!state.projects.some(p=>p.id===project&&p.level>0))
        throw Error('工作稿链接无效，或当前账号无权预览');
      await openPreview({project,path},'_self',fresh);
    }catch(err){
      if(err.status!==401&&fresh()){
        history.replaceState(null,'','/');render();modal('无法预览当前工作稿',esc(err.message));
      }
    }
    return;
  }
  if(location.hash.startsWith('#directory=')&&!panel.open){
    const project=new URLSearchParams(location.hash.slice(1)).get('directory');
    const i=state.projects.findIndex(p=>p.id===project&&p.level>0);
    history.replaceState(null,'','/');
    if(i<0||project!==state.settings.previewProject){render();modal('无法打开目录','当前账号无权查看此目录');return;}
    selected=state.projects[i].space??selected;go('projects');
    try{await openDesign(i,'index.html');}catch(err){toast(err.message);}
    return;
  }
  if(location.hash.startsWith('#preview=')&&!panel.open){
    render();
    const fragment=location.hash;
    try{
      const params=new URLSearchParams(fragment.slice(1));
      const project=params.get('preview'),digest=params.get('digest'),file=params.get('file');
      if([...params].length!==3||!project||!file||!/^([a-f0-9]{64})$/.test(digest)||
        !/^[^/\\?#\u0000-\u001f]{1,220}\.html?$/i.test(file)||file.length>220)
        throw Error('预览链接格式有误。请从项目重新复制固定链接。');
      if(project!==state.settings?.previewProject||!state.projects.some(p=>p.id===project&&p.level>0))
        throw Error('当前账号无法查看此项目，或项目尚未启用预览。');
      await openPreview({project,digest,file},'_self',()=>request===epoch&&location.hash===fragment);
    }catch(error){
      if(error.status!==401&&request===epoch&&location.hash===fragment){
        modal('无法打开固定预览',esc(error.message)+'<p>请确认当前账号有权查看，且原版本和页面仍保留。</p>');
      }
    }
    return;
  }
  const target=linkedInvite();
  if(target&&!panel.open){
    // The fragment selects an invitation in the signed-in user's inbox only.
    history.replaceState(null,'','/');
    go('inbox');
    if(data.inbox.some(i=>i.id===target))return spaceAction('accept',target);
    return modal('无法打开团队邀请','当前账号没有这条待处理邀请。请确认登录邮箱，或联系邀请人检查链接是否已过期、撤回或处理。');
  }
  render();
}
function go(next){
  view=next;search='';tab='';page=1;document.body.classList.remove('menu');render();
}
function modal(title,html,submit='',handler,extra=''){
  panel.innerHTML=`<form><div class="dialog-title"><h2 id="heading">${esc(title)}</h2>${btn('close','关闭','icon','x')}</div>
    <div class="body">${html}<div class="error" role="alert"></div></div>
    <div class="bottom">${btn('close',submit?'取消':'关闭')}${extra}${submit?`<button type="submit" class="primary">${submit}</button>`:''}</div></form>`;
  const form=panel.querySelector('form');
  form.onsubmit=async e=>{
    e.preventDefault();
    if(!handler||form.dataset.busy)return;
    form.dataset.busy='1';
    try {await handler(Object.fromEntries(new FormData(form)),e.submitter?.value);}
    catch(err){
      if(form.isConnected)form.querySelector('.error').textContent=err.message;
      else toast(err.message);
    } finally{delete form.dataset.busy;}
  };
  if(!panel.open)panel.showModal();lucide.createIcons();
}
// After a page swap or a click inside the sandbox, Escape can target the dialog itself.
function cancelFullPreview(event){
  const exit=event.currentTarget.querySelector('form.full-preview > .exit-preview');
  if(!exit)return;
  event.preventDefault();
  event.stopImmediatePropagation();
  exit.click();
}
panel.addEventListener('cancel',cancelFullPreview);
panel.addEventListener('close',()=>{
  if(!panel.open)panel.replaceChildren();
  if(openedTeam&&!openedTeam.form.isConnected){
    openedTeam=null;
    if(data&&teamHash())history.replaceState(null,'','/');
  }
});
async function save(action,body,msg='已保存'){
  await api(action,body);panel.close();toast(msg);await refresh();
}
function render(){
  const space=current();
  const canInvite=data.spaces.some(s=>!s.personal&&s.manage);
  const team=isAdmin()?['keys','people','teams',...(data.projects.some(p=>p.space===null)?['grants']:[]),'sessions','audit']:[];
  const pending=data.keys.filter(k=>k.state==='pending').length;
  const nav=id=>{
    const count=id==='keys'?pending:id==='inbox'?data.inbox.length:0;
    return `<button data-act="go:${id}" class="nav ${view===id?'selected':''}">${icon(views[id][0])}${views[id][1]}${count?`<b class="count">${count}</b>`:''}</button>`;
  };
  const title=views[view][1];
  const adding={keys:btn('add','添加公钥','primary','plus'),mine:btn('add','添加公钥','primary','plus'),
    people:btn('invite','邀请成员','primary','user-plus'),teams:btn('newteam','创建团队','primary','plus'),
    roster:space.manage?btn('teaminvite','邀请成员','primary','user-plus'):'',
    inbox:canInvite||isAdmin()?btn('teaminvite','邀请成员','primary','user-plus'):'',
    projects:space.writable?btn('create','新建项目','primary','folder-plus'):''};
  document.title=title+' · od-team-hub';
  $('#shell').innerHTML=`<div id="shade" data-act="menu"></div><aside>${brand}
    <label class="host">${icon(space.personal?'lock-keyhole':'building-2')}<select aria-label="切换工作空间" id="space">${opts(data.spaces.map(s=>[s.id,s.name]),selected)}</select></label>
    <nav><h3>工作空间</h3>${nav('projects')}${space.personal?'':nav('roster')+nav('activity')}${nav('inbox')}
    ${team.length?'<h3>平台管理</h3>'+team.map(nav).join(''):''}<h3>个人设置</h3>
    ${['mine','mcp',...(!team.length?['sessions']:[])].map(nav).join('')}
    ${data.settings?.externalOrigin?btn('external','外部账号','nav','link-2'):''}
    <div class="guide-nav">${guideLink}</div></nav>
    <button data-act="profile" class="profile">${person(data.me.id)}${icon('settings')}</button></aside>
    <main><header>${btn('menu','切换侧栏','icon','panel-left')}<span class="crumb">${team.includes(view)?'平台管理':esc(space.name)}${icon('chevron-right')}</span><strong>${title}</strong>
    <div class="tools">${btn('refresh','刷新','icon','refresh-cw')}${btn('profile',roles[data.me.role],'switch','circle-user-round')}${btn('logout','退出','icon','log-out')}</div></header>
    <article><div class="title"><h1>${title}</h1>${adding[view]||''}</div>
    ${view==='inbox'?`<p class="invite-help hint">${canInvite?'下方是你收到的邀请。已发出的团队邀请可在「团队成员」中查看或撤回。':'只有团队负责人和团队管理员可以生成团队邀请。'}</p>`:''}
    ${view==='keys'?`<section class="stats">${[['key-round','全部密钥',data.keys.length,'blue',''],['clock-3','待审批',pending,'amber','pending'],
    ['shield-check','已授权',data.keys.filter(k=>k.state==='active').length,'green','active'],['monitor-dot','在线会话',data.sessions.length,'purple','sessions']]
      .map(([ico,title,n,color,s])=>`<button data-act="tab:${s}"><span class="square ${color}">${icon(ico)}</span><span>${title}<b>${n}</b></span>${icon('chevron-right')}</button>`).join('')}</section>`:''}
    ${view==='mcp'?configuration():`<div class="bar">${['keys','mine'].includes(view)?`<div class="tabs">${Object.entries({'':'全部',...labels}).map(([k,l])=>btn('tab:'+k,l,k===tab?'on':'')).join('')}</div>`:
      '<strong>'+({grants:'旧项目授权',projects:esc(space.name)+' · '+teamRoles[space.role],roster:esc(space.name),activity:esc(space.name),teams:'团队与负责人',inbox:'待处理邀请',audit:'最近 300 条记录',sessions:'MCP 连接',people:'平台账号'})[view]+'</strong>'}
      <label class="search">${icon('search')}<input id="search" type="search" placeholder="搜索" aria-label="搜索" value="${esc(search)}"></label></div><div id="results"></div>`}
    </article></main>`;
  if(view!=='mcp')table();else lucide.createIcons();
}
function table(){
  const matches=(...values)=>values.join(' ').toLowerCase().includes(search.toLowerCase().trim());
  const memberMatch=(id,...values)=>matches(user(id)?.name,user(id)?.email,...values);
  let heads,rows;
  const space=current();
  if(view==='teams'){
    heads=['团队','负责人','状态','操作'];
    rows=data.directory.filter(t=>matches(t.name,t.ownerName)).map(t=>[esc(t.name),esc(t.ownerName||'待接管'),
      t.ownerName?badge('active','正常'):badge('pending','待接管'),t.ownerName?(data.spaces.some(s=>s.id===t.id)?btn('enter:'+t.id,'进入','link'):'未加入'):btn('recover:'+t.id,'指定负责人','link')]);
  }else if(view==='inbox'){
    heads=['团队','受邀角色','有效期至','操作'];
    rows=data.inbox.filter(i=>matches(i.name)).map(i=>[esc(i.name),teamRoles[i.role],when(i.expires),
      btn('accept:'+i.id,'接受','link')+btn('decline:'+i.id,'拒绝','danger link')]);
  }else if(view==='roster'){
    heads=['成员','团队角色','状态','操作'];
    rows=space.roster.filter(m=>matches(m.name,m.email)).map(m=>[
      `<strong>${esc(m.name)}</strong><small>${esc(m.email)}</small>`,teamRoles[m.role],badge('active','已加入'),
      m.role==='owner'?'负责人':m.id===data.me.id?btn('leave','退出团队','danger link'):
      space.manage&&(space.role==='owner'||m.role!=='manager')?btn('teamrole:'+m.id,'管理','link'):'']);
    for(const i of space.sent.filter(i=>matches(i.email))){
      const pending=isAdmin()&&data.people.some(p=>p.email===i.email&&!p.joined);
      rows.push([esc(i.email),teamRoles[i.role],badge('pending',pending?'待激活':'待接受'),
        (pending?btn('reinvite:'+i.id,'重发邀请','link'):btn('copyinvite:'+i.id,'复制链接','link'))+btn('cancelinvite:'+i.id,'撤回','link')]);
    }
  }else if(view==='activity'){
    heads=['时间','操作人','事件','项目','详情'];
    rows=space.events.filter(e=>matches(e.action,e.detail,e.project)).map(e=>[when(e.at),esc(space.roster.find(m=>m.id===e.uid)?.name||'平台或历史成员'),
      esc(e.action),esc(data.projects.find(p=>p.id===e.project)?.name||''),esc(e.detail)]);
  }else if(view==='people'){
    heads=['成员','角色','状态','有效密钥','操作'];
    rows=data.people.filter(p=>memberMatch(p.id,roles[p.role])).map(p=>[person(p.id),roles[p.role],
      p.disabled?badge('revoked','已禁用'):p.joined?badge('active','正常'):badge('pending',p.until>Date.now()?'待激活':'邀请过期'),
      data.keys.filter(k=>k.uid===p.id&&k.state==='active').length,p.id===data.me.id?'当前用户':btn('member:'+p.id,'管理','link')]);
  }else if(view==='grants'){
    heads=['旧项目','项目 ID','授权人数','操作'];
    rows=data.projects.flatMap((p,i)=>p.space===null&&matches(p.name,p.id)?
      [[esc(p.name),`<code>${esc(p.id)}</code>`,data.grants.filter(g=>g.project===p.id).length,btn('grant:'+i,'分配权限','link')]]:[]);
  }else if(view==='projects'){
    heads=['项目','共享范围','我的权限','操作'];
    rows=data.projects.flatMap((p,i)=>matches(p.name,p.id)&&p.level&&(p.space===selected||(space.personal&&p.space===null))?
      [[`<strong>${esc(p.name)}</strong><small>${esc(p.id)}</small>`,visibilityNames[p.visibility],
      badge(p.level===2?'active':'read',grants[p.level])+`<small>${esc(p.source)}</small>`,
      `<div class="design-actions">${btn('design:'+i,'团队设计页','primary','panels-top-left')}
        ${btn('studio:'+i,'原版 Studio','','external-link')}
        ${btn('catalog:'+i,'设计目录','link','folders')}
        ${btn('history:'+i,'版本记录','link','history')}
        ${btn('files:'+i,'浏览文件','link')+(p.manage?btn('access:'+i,'权限','link'):'')}</div>`]]:[]);
  }else if(view==='sessions'){
    heads=['成员','设备','会话','连接时间','操作'];
    rows=data.sessions.filter(s=>memberMatch(s.uid,s.label,s.id)).map(s=>[person(s.uid),esc(s.label),'#'+s.id,when(s.opened),btn('end:'+s.id,'断开','danger link')]);
  }else if(view==='audit'){
    heads=['时间','操作人','操作','结果','对象'];
    rows=data.audit.filter(e=>memberMatch(e.uid,e.action,e.target,e.result)).map(e=>[when(e.at),esc(user(e.uid)?.name||'系统'),esc(e.action),esc(e.result),esc(e.target)]);
  }else{
    heads=['成员','设备','公钥指纹','状态','申请时间','操作'];
    rows=(view==='keys'?data.keys:mine()).filter(k=>(!tab||tab===k.state)&&memberMatch(k.uid,k.label,k.fp)).map(k=>[
      person(k.uid),`<div class="device">${icon('laptop')}<div><strong>${esc(k.label)}</strong><small>ED25519</small></div></div>`,
      `<div class="fp"><code>${k.fp.slice(0,14)}…${k.fp.slice(-5)}</code>${btn('fp:'+k.id,'复制指纹','icon','copy')}</div>`,
      badge(k.state,labels[k.state]),when(k.created),btn('detail:'+k.id,k.state==='pending'&&k.uid!==data.me.id?'审批':'详情','link')]);
  }
  const max=Math.max(1,Math.ceil(rows.length/10));
  page=Math.min(page,max);
  $('#results').innerHTML=`<div class="scroll"><table><thead><tr>${heads.map(h=>'<th>'+h+'</th>').join('')}</tr></thead><tbody>
  ${rows.slice(page*10-10,page*10).map(r=>`<tr>${r.map((c,i)=>`<td data-label="${heads[i]}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
  ${rows.length?'':`<div class="empty">${icon('inbox')}${search||tab?'暂无匹配记录':view==='projects'?
    (space.writable?'先新建项目，即可打开团队设计页和原版 Studio。':'暂无可见项目，请联系团队负责人开通访问权限。'):
    view==='grants'?'暂无项目，可新建项目后分配权限':'暂无记录'}</div>`}
  <footer>共 ${rows.length} 条记录<div>${page>1?btn('prev','上一页','icon','chevron-left'):''} ${page} / ${max} ${page<max?btn('next','下一页','icon','chevron-right'):''}</div></footer>`;
  lucide.createIcons();
}

const snippet=text=>`<pre><code>${esc(text)}</code>${btn('copy','复制','icon','copy')}</pre>`;
const hostInfo=()=>`<h2>SSH 主机指纹</h2><code>${data.hostFingerprint}</code>`;
const defaultIdentity='~/.ssh/id_ed25519';
let identityPath=defaultIdentity;
// Each entry uses a local stdio transport. Only the client's outer schema varies.
const clients=[
  ['国内开发工具',[
    ['Qwen Code','合并到 ~/.qwen/settings.json，运行 qwen mcp list。'],
    ['Qoder','从 MCP 设置打开 mcp.json，选择本地服务。'],
    ['CodeBuddy','在 MCP 设置中打开 JSON 配置，添加本地服务。'],
    ['TRAE','在 MCP 设置中选择手动添加，粘贴 JSON。'],
    ['iFlow CLI','合并到 ~/.iflow/settings.json，运行 iflow mcp list。'],
    ['Kimi CLI 1.x','仅适用于支持 --mcp-config-file 的版本。保存为独立 JSON 文件，启动时用该参数指定文件。']
  ]],
  ['国际开发工具',[
    ['Claude Code','在工作目录执行，运行 claude mcp list 核对连接。','claude'],
    ['Codex','在终端执行，运行 codex mcp list 核对注册。','codex'],
    ['Cursor','合并到 ~/.cursor/mcp.json，打开 MCP 设置启用。'],
    ['VS Code / GitHub Copilot','用命令面板打开 MCP 用户配置，保存后在 MCP 服务列表启动。','vscode'],
    ['Gemini CLI','合并到 ~/.gemini/settings.json，在已信任的项目目录运行 gemini mcp list。未信任的目录可能显示 Disabled。'],
    ['OpenCode','合并到 ~/.config/opencode/opencode.json，运行 opencode mcp list。','opencode'],
    ['Windsurf','从 MCP 设置打开 mcp_config.json，保存后刷新。'],
    ['Antigravity','打开 Manage MCP Servers → View raw config，保存后刷新。'],
    ['Cline','从 MCP Servers 打开 Configure MCP Servers，合并到配置文件。'],
    ['Zed','打开个人 settings.json，合并到 context_servers。','zed']
  ]],
  ['其他客户端',[
    ['通用 MCP JSON','适用于支持 mcpServers 的客户端。'],
    ['自定义 stdio','服务名填 open-design。将 command 和 args 分别填入程序与参数栏，每项参数单独传入。','stdio']
  ]]
];
function clientConfig(name,settings,path){
  const [,help,format]=clients.flatMap(([,items])=>items).find(([label])=>label===name);
  const {host,sshPort}=settings;
  if(!/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host)||!Number.isInteger(sshPort)||sshPort<1||sshPort>65535)
    throw Error('请检查平台 SSH 地址和端口。');
  if(!/^(?:~\/|\/|[A-Za-z]:[\\/])[\p{L}\p{M}\p{N} ._@()\\/-]+$/u.test(path)||/\.pub$|PRIVATE KEY|[\\/]$/i.test(path))
    throw Error('请填写本机私钥的绝对路径或 ~/ 开头的路径，不要填写 .pub 或密钥内容。');
  const args=['-T','-p',String(sshPort),'-o','IdentitiesOnly=yes','-o','BatchMode=yes',
    '-o','StrictHostKeyChecking=yes','-i',path,'open-design@'+host,'mcp'];
  const server={command:'ssh',args};
  const named=value=>({'open-design':value});
  if(format==='claude'||format==='codex'){
    const prefix=format==='claude'?'claude mcp add --transport stdio':'codex mcp add';
    const sshArgs=args.map(arg=>arg===path?"'"+arg+"'":arg);
    return {help,cli:true,text:prefix+' open-design -- ssh '+sshArgs.join(' ')};
  }
  let json={mcpServers:named(server)};
  if(format==='vscode')json={servers:named({type:'stdio',...server})};
  if(format==='opencode')json={mcp:named({type:'local',command:['ssh',...args],enabled:true})};
  if(format==='zed')json={context_servers:named(server)};
  if(format==='stdio')json=server;
  return {help,cli:false,text:JSON.stringify(json,null,2)};
}
function registration(){
  try{
    const {help,cli,text}=clientConfig(app,data.settings,identityPath);
    const tested=['Claude Code','Codex','Qwen Code','Gemini CLI','OpenCode','iFlow CLI'].includes(app);
    const local=cli?`<h2>Studio 调用本机 ${esc(app)}</h2>
      <p class="hint">本机需要 Node.js 22 以上、OpenSSH 及已登录的 ${esc(app)}。<a download href="/design-client.mjs">下载连接器</a>，在下载目录执行下方命令并保持终端开启。每次调用需在终端确认。</p>
      ${snippet("node design-client.mjs --host "+data.settings.host+" --port "+data.settings.sshPort+" --cli "+(app==='Codex'?'codex':'claude')+" --identity '"+identityPath+"'")}
      <p class="hint">重新打开 Studio，在「模型与提供商 → 本机 CLI」选择设备。此模式使用个人 CLI 登录，不需要填写网页 API Key。按 Ctrl+C 断开。</p>`:'';
    return `${local}<h2>${cli?'从本机访问项目 · MCP 注册命令':'本地 MCP 配置'} ${badge(tested?'active':'read',tested?'隔离环境已连接':'配置模板')}</h2><p class="hint">${esc(help)}
      ${cli?'使用 macOS、Linux 终端或 Windows PowerShell。':'保留原有配置及其他服务，避免重复添加同名项。'}</p>
      ${snippet(text)}<p class="hint">完成后，在客户端让助手调用 list_workspaces 列出我的空间，确认当前账号的权限。</p>`;
  }catch(err){return `<p class="error" role="alert">${esc(err.message)}</p>`;}
}
function configuration(compact=false){
  const active=mine().filter(k=>k.state==='active');
  const chooser=`<label>开发工具<select id="client">${clients.map(([group,items])=>
    `<optgroup label="${group}">${opts(items.map(([name])=>[name,name]),app)}</optgroup>`).join('')}</select></label>`;
  if(!active.length)return `<section class="config">${chooser}<p class="hint">${esc(app)} 需要本机 OpenSSH 和已授权的设备。请先登记公钥、完成验证并等待审批，再回来复制配置。个人订阅或 API Key 只在开发工具中设置。</p>${compact?'<a href="/#mykeys" target="_blank" rel="noopener">在新窗口打开「我的密钥」</a>':btn('go:mine','我的密钥','primary','key-round')}</section>`;
  if(!active.some(k=>k.id===device)){device=active[0].id;identityPath=defaultIdentity;}
  return `<section class="config"><div class="config-grid"><div>
    <div class="fields">${chooser}<label>授权设备<select id="device">${opts(active.map(k=>[k.id,k.label]),device)}</select></label></div>
    <small>${esc(key(device).fp)}</small>
    <label>本机私钥路径<input id="identity" maxlength="512" spellcheck="false" autocomplete="off" value="${esc(identityPath)}"></label>
    <p class="hint">仅填路径，勿粘贴私钥。路径应匹配设备指纹，仅在本页生成配置。加密私钥需先加载到本机 SSH 代理。</p>
    <div id="registration">${registration()}</div>${hostInfo()}</div>
    <div class="scope"><h2>项目访问范围</h2>${person(data.me.id)}
    ${data.projects.filter(p=>p.level).map(p=>`<div class="scope-row">${esc(p.workspace||'旧项目')} / ${esc(p.name)}${badge(p.level===2?'active':'read',grants[p.level])}</div>`).join('')||'暂无授权项目'}
    <small>${roles[data.me.role]} · 个人客户端模型</small>
    <p class="hint">订阅或 API Key 仅在你的开发工具中设置。请使用支持本地 MCP stdio 的版本，并在运行客户端的电脑上核对 SSH 主机指纹。</p></div></div>
    ${compact?'':`<h2>设备会话</h2>${data.sessions.filter(s=>s.kid===device).map(s=>`<div class="connection">#${s.id} · ${when(s.opened)}${btn('end:'+s.id,'断开','danger link')}</div>`).join('')||'暂无连接'}`}</section>`;
}
function studioMcp(){
  if($('#studio-mcp'))return;
  const dialog=document.createElement('dialog');
  dialog.id='studio-mcp';dialog.setAttribute('aria-label','团队 MCP 配置');
  dialog.innerHTML='<div class="dialog-title"><h2>团队 MCP 配置</h2><button type="button">返回 Studio</button></div><div class="body"></div>';
  const draw=()=>{dialog.querySelector('.body').innerHTML=configuration(true);lucide.createIcons();};
  dialog.querySelector('button').onclick=()=>dialog.close();
  dialog.onchange=e=>{
    e.stopPropagation();
    if(e.target.id==='client')app=e.target.value;
    else if(e.target.id==='device'){device=+e.target.value;identityPath=defaultIdentity;}
    else return;
    draw();
  };
  dialog.onclose=()=>{dialog.remove();panel.removeEventListener('close',close);};
  const close=()=>dialog.close();
  panel.addEventListener('close',close,{once:true});
  document.body.append(dialog);draw();dialog.showModal();
}
function proofDialog(result){
  modal('验证密钥持有权',`<p>在登记该公钥的电脑上使用对应私钥。仅当主机指纹匹配时确认连接。一次性验证命令 10 分钟内有效。</p>
    ${hostInfo()}${snippet(`ssh -T -p ${data.settings.sshPort} -o IdentitiesOnly=yes -i ${defaultIdentity} open-design@${data.settings.host} verify ${result.proof}`)}<small>仅在本机调整私钥路径。请勿分享验证命令。</small>`,
    '检查验证状态',async()=>{
      await refresh();
      if(key(result.id)?.state==='proof')throw Error('尚未收到签名验证');
      panel.close();toast('已更新密钥状态');
    });
}
function add(){
  modal('添加 SSH 公钥',`${person(data.me.id)}${field('设备名称','label','text','maxlength="48"')}
    <label>Ed25519 公钥<textarea required name="key" maxlength="4096" placeholder="ssh-ed25519 AAAA…"></textarea></label>
    <label class="file">${icon('upload')}选择 .pub 文件<input type="file" accept=".pub"></label><small>仅接受公钥，不收集私钥。</small>`,
    '登记并验证',async body=>{
      if(!/^ssh-ed25519[ \t]+[A-Za-z0-9+/]{68}([ \t]+[^\r\n]*)?$/.test(body.key.trim())||/PRIVATE KEY/i.test(body.key))throw Error('请选择 Ed25519 公钥');
      body.key=body.key.trim().split(/\s+/).slice(0,2).join(' ');
      const result=await api('submit',body);
      proofDialog(result);await refresh();
    });
  const input=$('#panel input[type=file]'),area=$('#panel textarea');
  const warn=msg=>{area.value='';$('#panel .error').textContent=msg;};
  area.oninput=()=>{if(/PRIVATE KEY/i.test(area.value))warn('已清除疑似私钥');};
  input.onchange=async()=>{
    const f=input.files[0]; if(!f)return;
    if(!/\.pub$/i.test(f.name)||f.size>4096)return warn('请选择 4 KB 内的 .pub 文件');
    const text=await f.text();
    if(/PRIVATE KEY/i.test(text))return warn('请勿选择私钥');
    area.value=text;
  };
}
function details(k){
  const self=k.uid===data.me.id,review=!self&&isAdmin()&&k.state==='pending';
  const more=`<dl><dt>设备</dt><dd>${esc(k.label)}</dd><dt>指纹</dt><dd><code>${k.fp}</code></dd>
    <dt>状态</dt><dd>${labels[k.state]}</dd>${k.reviewer?`<dt>审批人</dt><dd>${esc(user(k.reviewer)?.name||'管理员')}</dd>`:''}
    ${k.reason?`<dt>审批意见</dt><dd>${esc(k.reason)}</dd>`:''}</dl>`;
  if(review)return modal('审批公钥',person(k.uid)+more+'<label>审批意见<textarea name="reason" maxlength="160" placeholder="拒绝时必填"></textarea></label>',
    '批准',({reason},action)=>save('review',{id:k.id,reason,approve:action!=='reject'}),'<button type="submit" value="reject" class="danger">拒绝</button>');
  modal('密钥详情',person(k.uid)+more,'',null,
    (self&&k.state==='proof'?btn('proof:'+k.id,'重新验证','primary'):'')+
    (['proof','pending','active'].includes(k.state)?btn('revoke:'+k.id,'撤销','red'):''));
}
function inviteMember(forTeam=false,sent){
  const teams=data.spaces.filter(s=>!s.personal&&s.manage);
  const admin=isAdmin();
  const initial=forTeam?(teams.find(s=>s.id===selected)||teams[0]):null;
  if(!initial&&!admin)return toast('仅团队负责人和团队管理员可邀请成员');
  const choices=teams.map(s=>[s.id,s.name]);
  if(admin)choices.unshift([0,'仅注册平台账号']);
  const steps=n=>`<div class="invite-steps">${['邀请对象','设置权限','邀请链接'].map((title,i)=>
    `<span class="${i<n?'done':i===n?'now':''}" ${i===n?'aria-current="step"':''}><b>${i<n?icon('check'):i+1}</b>${title}</span>`).join('')}</div>`;
  const draft={space:initial?.id||0,email:sent?.email||''};
  function recipient(){
    modal('邀请成员',steps(0)+field('邮箱','email','email',`maxlength="180" autocomplete="off" value="${esc(draft.email)}"`)+
      `<label>所属团队<select name="space">${opts(choices,draft.space)}</select></label>`+
      (!admin?'<small>新账号需先由平台管理员开通。</small>':''),'下一步',b=>{
        const email=b.email.trim().toLowerCase(),s=teams.find(t=>t.id===+b.space);
        const person=admin?data.people.find(p=>p.email===email):null;
        if(person?.disabled)throw Error('账号已停用，请先在成员管理中核实账号状态。');
        if(!s&&person?.joined)throw Error(teams.length?'该账号已激活，请选择要加入的团队。':'该账号已激活，请联系目标团队的负责人邀请。');
        if(s?.roster.some(m=>m.email===email))throw Error('该账号已经是团队成员。');
        if(s&&person&&!person.joined&&person.role==='admin')throw Error('请先单独激活平台管理员账号，再邀请加入团队。');
        if(draft.email!==email||draft.space!==+b.space)draft.fields=null;
        Object.assign(draft,{space:+b.space,email});
        permissions(s,person);
      });
    panel.querySelector('[name=email]').focus();
  }
  function permissions(s,person){
    const email=draft.email;
    const pending=s?.sent.find(i=>i.email===email&&i.expires>Date.now());
    const register=admin&&!person?.joined;
    const reissue=register&&!!person;
    const platformRoles=s?['viewer','editor']:Object.keys(roles);
    const teamOptions=role=>teamChoices(role==='viewer'?['viewer']:s?.role==='owner'?['viewer','editor','manager']:['viewer','editor']);
    const role=person?.role||draft.fields?.platform||(admin?'viewer':'editor');
    const info=person?.joined?'已激活':reissue?'待激活':register?'新账号':'平台账号';
    const description=!s?'仅开通平台账号，不加入任何团队。':pending?'将复用原团队邀请，有效期不变。':
      register?'对方将先激活账号，再确认加入团队。':'对方登录并确认后加入团队。';
    const summary=`<div class="invite-summary">${icon('mail')}<div><strong>${esc(email)}</strong><small>${esc(s?.name||'仅注册平台账号')} · ${info}</small></div></div>`;
    modal('邀请成员',steps(1)+summary+
      (register&&!person?field('姓名','name','text',`maxlength="48" autocomplete="off" pattern=".*\\S.*" value="${esc(draft.fields?.name)}"`):'')+
      (person?`<p class="invite-identity">${esc(person.name)} · 平台${roles[role]}</p>`:'')+
      (register&&!person?`<label>平台角色<select name="platform">${opts(platformRoles.map(r=>[r,roles[r]]),role)}</select></label>`:'')+
      (s?`<label>团队角色<select name="role" ${pending?'disabled':''}>${opts(teamOptions(role),pending?.role||draft.fields?.role||'viewer')}</select></label>`:'')+
      `<small class="invite-note">${description}</small>`+
      (reissue?'<label class="invite-reissue"><input type="checkbox" required>重发注册邀请，旧的注册链接将失效</label>':''),
      reissue?'重发邀请链接':pending?'查看邀请链接':'生成邀请链接',async b=>{
        const registration=register?{name:person?.name||b.name.trim(),role:person?.role||b.platform,
          ...(reissue?{replace:{id:person.id,until:person.until}}:{})}:undefined;
        const teamRole=pending?.role||b.role;
        const result=s?await api('teaminvite',{space:s.id,revision:s.revision,email,role:teamRole,registration}):
          await api('invite',{email,name:registration.name,role:registration.role});
        const link=result.code?location.origin+'/#invite='+result.code+(s?'&team-invite='+result.id:''):teamLink(result);
        modal('邀请链接',steps(2)+`<p><strong>${esc(email)}</strong></p>
          <small>${s?esc(s.name)+' · '+teamRoles[teamRole]+' · 团队邀请有效至 '+when(result.expires):'平台'+roles[registration.role]}</small>`+
          snippet(link)+`<small>${result.code?'一次性注册链接，24 小时内有效。仅交给受邀本人。':'仅受邀账号登录后可接受。'}
          ${s&&result.code?'激活后由本人确认加入团队。':''}${result.reused?'已复用原团队邀请。':''}</small>`);
        await refresh();
      },'<button type="button" class="invite-back">上一步</button>');
    panel.querySelector('.invite-back').onclick=()=>{
      const form=panel.querySelector('form');
      if(form.dataset.busy)return;
      draft.fields=Object.fromEntries(new FormData(form));
      recipient();
    };
    const platform=panel.querySelector('[name=platform]'),team=panel.querySelector('[name=role]');
    if(platform&&team)platform.onchange=()=>{team.innerHTML=opts(teamOptions(platform.value),platform.value);};
    panel.querySelector('input,select:not(:disabled),button[type=submit]')?.focus();
  }
  recipient();
}
function manage(p){
  modal('管理成员',person(p.id)+`<label>角色<select name="role">${opts(Object.entries(roles).filter(([id])=>(p.role==='admin')===(id==='admin')),p.role)}</select></label>
    <p class="hint">保存后终止该成员所有登录和 MCP 会话。降级为查看者将移除编辑权限。</p>`,
    '保存',({role})=>save('member',{id:p.id,role,disabled:!!p.disabled}),btn('disable:'+p.id,p.disabled?'恢复成员':'禁用成员','danger'));
}
const teamChoices=allowed=>allowed.map(role=>[role,teamRoles[role]]);
const teamLink=i=>location.origin+'/#team-invite='+i.id;
function accessDialog(project,index,s,scope){
  const members=s.roster.filter(m=>m.id!==data.me.id);
  const restricted=project.visibility==='restricted';
  const visibility=s.manage?btn('visibility:'+index,restricted?'恢复共享':'改为受限','link'):'';
  if(!members.length)return modal(project.name,'暂无其他成员','',null,visibility);
  modal('项目权限 · '+project.name,`<label>成员<select name="id">${opts(members.map(m=>[m.id,m.name+' · '+teamRoles[m.role]]))}</select></label>
    <label>规则<select name="kind">${restricted?'<option value="grant">指定授权</option>':''}<option value="cap">强制限制</option></select></label>
    <label>权限<select name="level"></select></label><p class="hint" id="accessSummary"></p>`,
    '保存',b=>save('exception',{...scope,project:project.id,id:+b.id,level:+b.level,kind:b.kind}),visibility);
  const who=$('#panel select[name=id]'),kind=$('#panel select[name=kind]'),level=$('#panel select[name=level]');
  function update(){
    const target=members.find(m=>m.id===+who.value);
    const rules=project.rules.filter(r=>r.uid===target.id);
    const viewer=target.role==='viewer'||target.platformRole==='viewer';
    const choices=kind.value==='cap'?[[-1,'不额外限制'],[0,'禁止访问'],[1,'最多查看']]:
      [[-1,'撤销指定授权'],[1,'查看'],...(viewer?[]:[[2,'编辑']])];
    level.innerHTML=opts(choices,rules.find(r=>r.kind===kind.value)?.level??-1);
    const preview=()=>{
      const value=k=>k===kind.value?+level.value:rules.find(r=>r.kind===k)?.level??-1;
      const effective=Math.min(viewer?1:2,restricted?Math.max(0,value('grant')):2,value('cap')<0?2:value('cap'));
      $('#accessSummary').textContent='保存后实际权限 · '+grants[effective];
    };
    level.onchange=preview;preview();
  }
  who.onchange=kind.onchange=update;update();
}
function sharingDialog(p,s,scope){
  const shared=p.visibility==='shared';
  const rule=(id,kind)=>p.rules.find(r=>r.uid===id&&r.kind===kind)?.level;
  const visible=s.roster.filter(m=>m.id!==data.me.id&&rule(m.id,'cap')!==0);
  const mode=shared?'restrict':!p.proposal?'propose':p.proposal===data.me.id?'cancel':'approve';
  const preview=visible.map(m=>{
    const cap=Math.min(m.role==='viewer'||m.platformRole==='viewer'?1:2,rule(m.id,'cap')??2);
    return shared?`<label><input type="checkbox" name="keep" value="${m.id}"> 保留 ${esc(m.name)} · ${grants[cap]}</label>`:
      `<p>${esc(m.name)} · ${grants[Math.min(rule(m.id,'grant')??0,cap)]} → ${grants[cap]}</p>`;
  }).join('');
  modal('调整范围 · '+p.name,`<p>${shared?'仅保留自己与勾选成员，未勾选成员失去访问权。':'恢复共享后当前及未来成员按团队角色继承，已有强制限制保留。需两位有权管理者确认。'}</p>${preview}`,
    {restrict:'确认改为受限',propose:'发起共享审批',approve:'批准共享',cancel:'撤销申请'}[mode],
    ()=>save('visibility',{...scope,project:p.id,mode,keep:[...panel.querySelectorAll('input:checked')].map(el=>+el.value)}));
}
async function spaceAction(act,id){
  const s=current(),scope=spaceArgs();
  const choices=s.role==='owner'?['editor','viewer','manager']:['editor','viewer'];
  switch(act){
    case 'enter':selected=id;go('projects');return;
    case 'newteam':case 'recover':{
      const people=data.people.filter(p=>p.joined&&!p.disabled&&p.role!=='viewer'&&(act==='newteam'||p.id!==data.me.id));
      if(!people.length)return modal('指定负责人','暂无符合条件的负责人');
      return modal(act==='newteam'?'创建团队':'指定负责人',(act==='newteam'?field('团队名称','name','text','maxlength="48"'):'')+
        `<label>负责人<select name="owner">${opts(people.map(m=>[m.id,m.name+' · '+m.email]))}</select></label>`,
        '确认',b=>save(act,{...b,owner:+b.owner,...(act==='recover'?{space:id}:{})}));
    }
    case 'create':
      return modal('新建项目 · '+s.name,field('项目名称','name','text','maxlength="48"')+
        (s.personal?'<p class="hint">仅自己可见</p>':`<label>共享范围<select name="visibility"><option value="shared">团队共享 · 当前 ${s.roster.length} 人及未来成员</option><option value="restricted">受限 · 仅自己和指定成员</option></select></label>`),
        '创建',b=>save('create',{...b,space:s.id},'项目已创建'));
    case 'teaminvite':return inviteMember(true);
    case 'reinvite':return inviteMember(true,s.sent.find(i=>i.id===id));
    case 'copyinvite':{
      const pending=s.sent.find(i=>i.id===id&&i.expires>Date.now());
      if(!pending)throw Error('邀请已失效，请刷新列表');
      await navigator.clipboard.writeText(teamLink(pending));return toast('团队邀请链接已复制');
    }
    case 'cancelinvite':return modal('撤回团队邀请','撤回后对方无法凭此邀请加入团队。已发出的平台注册邀请仍独立有效。',
      '确认撤回',()=>save(act,{...scope,id},'团队邀请已撤回'));
    case 'accept':case 'decline':{
      const i=data.inbox.find(i=>i.id===id);
      return modal(i.name,`<p>${esc(data.me.email)} · ${teamRoles[i.role]}</p><p>有效期至 ${when(i.expires)}</p>`,act==='accept'?'确认加入':'确认拒绝',async()=>{
        const r=await api('answer',{id,accept:act==='accept'});
        panel.close();
        if(act==='accept'){selected=r.space;view='projects';page=1;search='';}
        await refresh();
      });
    }
    case 'leave':return modal('退出团队',`退出 ${esc(s.name)} 后失去该团队项目权限。`,'退出',()=>save('teamrole',{...scope,id:data.me.id,role:'remove'}));
    case 'teamrole':{
      const m=s.roster.find(m=>m.id===id);
      const list=m.platformRole==='viewer'?['viewer']:choices;
      return modal('成员权限 · '+m.name,`<label>团队角色<select name="role">${opts([...teamChoices(list),
        ...(s.role==='owner'&&m.platformRole!=='viewer'?[['owner','转交负责人']]:[]),['remove','移出团队']],m.role)}</select></label>`,
        '继续',({role})=>modal('确认变更',`${esc(m.name)} · ${teamRoles[m.role]} → ${teamRoles[role]||'移出团队'}。项目权限立即生效。`,
          '确认',()=>save(act,{...scope,id,role})));
    }
    case 'access':return accessDialog(data.projects[id],id,s,scope);
    case 'visibility':return sharingDialog(data.projects[id],s,scope);
  }
}
function grantsDialog(p){
  const members=data.people.filter(m=>m.joined&&!m.disabled&&m.id!==data.me.id);
  if(!members.length)return modal('分配权限','暂无其他已激活成员，不能为自己授权。');
  modal('分配权限 · '+p.name,`<label>成员<select name="id">${opts(members.map(m=>[m.id,m.name+' · '+m.email]))}</select></label>
    <label>项目权限<select name="level"></select></label>
    <p class="hint">保存后将断开该成员的全部 MCP 会话。</p>`,'保存权限',b=>save('grant',{project:p.id,id:+b.id,level:+b.level}));
  const selector=$('#panel select[name=id]');
  function setLevel(){
    const uid=+selector.value,existing=data.grants.find(g=>g.uid===uid&&g.project===p.id);
    $('#panel select[name=level]').innerHTML=opts(grants.slice(0,user(uid).role==='viewer'?2:3).map((l,i)=>[i,l]),existing?.level||0);
  }
  selector.onchange=setLevel;setLevel();
}
async function newCollaborativePage(i,cap=''){
  const project=data.projects[i],catalog=await api('designcatalog',{project:project.id});
  modal('新建协作页',`<p>${esc(project.name)}</p>${catalogFields(catalog,cap)}${field('文件名','path','text','value="Dashboard.html" maxlength="80"')}
    <label>组件名称（每行一个）<textarea name="parts" required maxlength="2048">导航栏
数据表格
趋势图</textarea></label>`,'创建',async b=>{
    const parts=b.parts.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    if(!parts.length||parts.length>32||parts.some(x=>!/^[-_\p{L}\p{N}]{1,64}$/u.test(x))||new Set(parts).size!==parts.length)
      throw Error('请填写 1–32 个不重复的组件名，每个不超过 64 个字母、数字、汉字、横线或下划线');
    const path=/\.html?$/i.test(b.path.trim())?b.path.trim():b.path.trim()+'.html';
    const content=`<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(path)}</title>
<style>body{margin:0;padding:20px;background:#f5f7fa;color:#202731;font:14px/1.6 system-ui,sans-serif}section{margin-bottom:14px;background:white;border:1px solid #e5e8ec;border-radius:6px;padding:20px}h2{font-size:17px;margin:0}</style></head>
<body>
${parts.map(part=>`<section data-od-component="${part}"><h2>${part}</h2></section>`).join('\n')}
</body></html>`;
    const binding=b.capabilityId?{catalogRevision:catalog.catalogRevision,capabilityId:b.capabilityId,title:b.title.trim()||path.split('/').pop()}:undefined;
    await api('newpage',{project:project.id,path,content,binding});
    await openDesign(i,path);
  },btn('files:'+i,'返回文件'));
}

// Only the isolated renderer can consume a single pending document. No tokens in URLs.
const embeddedPages=new Map();
window.addEventListener('message',event=>{
  if(event.origin!=='null'||event.data?.kind!=='od-embed-ready'||event.ports.length!==1)return;
  const id=event.data.id,entry=embeddedPages.get(id);
  if(!entry||!event.source||!entry.valid())return;
  const target=entry.frame.contentWindow;
  if(!target||(entry.studio?event.source.parent?.parent!==target:event.source!==target))return;
  embeddedPages.delete(id);clearTimeout(entry.timer);
  event.ports[0].postMessage(entry.content);
  event.ports[0].close();
});
function embedURL(frame,content,studio,valid,timeout){
  const base=new URL(data.settings.previewOrigin);
  if(base.protocol!=='https:'||base.hostname===location.hostname)throw Error('预览站地址无效');
  const id=crypto.randomUUID();
  const timer=setTimeout(()=>{
    embeddedPages.delete(id);
    if(valid())timeout();
  },8000);
  embeddedPages.set(id,{frame,content,studio,valid,timer});
  return base.origin+'/embed?'+(studio?'studio':'team')+'='+id;
}
function watchSavedDesign(frame,project,path,info){
  const source=frame.closest('form').querySelector('.body>details textarea');
  let pending=false;
  const live=()=>frame.isConnected&&panel.open;
  showSavedDesign(frame,project,path,info.content,info.version);
  const timer=setInterval(async()=>{
    if(!live()){clearInterval(timer);return;}
    if(pending||document.hidden)return;
    pending=true;
    try{
      const fresh=await api('pageinfo',{project,path,known:info.version});
      if(live()&&fresh.version!==info.version&&typeof fresh.content==='string'){
        info=fresh;if(source)source.value=info.content;
        showSavedDesign(frame,project,path,info.content,info.version);
      }
    }catch(err){
      if(live()&&[401,403,404].includes(err.status))panel.close();
    }finally{pending=false;}
  },15000);
  const stop=()=>{clearInterval(timer);panel.removeEventListener('close',stop);};
  frame.stopPolling=stop;
  panel.addEventListener('close',stop,{once:true});
}
function showSavedDesign(frame,project,path,html,version){
  const seq=(frame.odRender||0)+1;frame.odRender=seq;
  const live=()=>frame.isConnected&&panel.open&&frame.odRender===seq;
  const fallback=message=>{
    if(!live())return;
    frame.setAttribute('sandbox','');frame.removeAttribute('src');
    frame.srcdoc=previewDocument(html);
    if(message)toast(message);
  };
  if(frame.odVersion&&frame.odVersion!==version){
    const bar=frame.closest?.('form')?.querySelector('.draft-bar');
    bar?.change?.(path);
    const badge=frame.closest?.('form')?.querySelector('.directory-drawer [aria-current] .review-badge');
    if(badge){badge.dataset.state='draft';badge.textContent='草稿';}
  }
  frame.odVersion=version;
  if(project!==data.settings?.previewProject||!/<script\b|\son[a-z]+\s*=/i.test(html)){
    fallback();return;
  }
  api('previewembed',{project,path}).then(result=>{
    if(!live())return;
    if(result.version!==version||result.content!==html){fallback('文件已更新，请刷新后预览');return;}
    const url=embedURL(frame,html,false,live,()=>fallback('预览站暂不可用，已切换到静态预览'));
    frame.setAttribute('sandbox','allow-scripts');
    frame.src=url;frame.removeAttribute('srcdoc');
  }).catch(err=>{
    if(!live())return;
    if([401,403].includes(err.status)){panel.close();return;}
    fallback('当前为静态预览 · '+err.message);
  });
}
function componentEditor(i,path,pageData,pages,tree){
  const project=data.projects[i],file={project:project.id,path},editable=project.level===2;
  modal(project.name,`${pageToolbar(pages,path)}<div class="parts">
    <section><div class="part-actions"><select aria-label="当前组件"></select>
      ${btn('partrefresh','刷新页面','icon','refresh-cw')}
      ${editable?btn('partlock','锁定组件','icon','lock-open'):''}</div>
      <p class="part-state" role="status"></p>
      <textarea aria-label="组件内部 HTML" spellcheck="false" ${editable?'':'readonly'}></textarea>
      <div class="merge" hidden><strong>该组件已更新，当前草稿尚未保存</strong><pre></pre>
        ${btn('rebase','已手动合并')+btn('discard','采用最新版')}</div>
    </section>
    <iframe title="协作页预览" sandbox="" referrerpolicy="no-referrer"></iframe>
    </div>`,'',null,btn('partback','返回文件')+(editable?btn('designnew','新建协作页')+btn('partsave','保存组件','primary','save'):''));
  const root=panel.querySelector('form'),$el=s=>root.querySelector(s);
  const choose=$el('.part-actions select'),editor=$el('textarea'),frame=$el('iframe'),status=$el('.part-state'),merge=$el('.merge');
  const control=act=>$el('[data-act="'+act+'"]');
  let current=pageData.components[0],held=null,changed=false,busy=false,closed=false,savedVersion;
  const live=()=>root.isConnected&&!closed&&panel.open;
  root.hasUnsaved=()=>changed||busy;
  const latest=()=>pageData.components.find(c=>c.name===current.name);
  const source=c=>pageData.content.slice(c.start,c.end);
  function preview(){
    if(!live()||changed)return;
    showSavedDesign(frame,project.id,path,pageData.content,pageData.version);
  }
  function renderState(){
    const updated=latest(),conflict=changed&&updated?.version!==current.version;
    const lock=updated?.lock;
    const other=!!lock&&!held;
    merge.hidden=!conflict;
    if(conflict){
      $el('.merge pre').textContent=updated?source(updated):'组件已移除或改名。请先复制草稿，返回文件重新打开。';
      control('rebase').disabled=!updated;control('discard').disabled=!updated;
    }
    const saved=!changed&&savedVersion===current.version?'已保存 · ':'';
    status.textContent=saved+(other?'锁定中 · '+lock.holder:held?'已锁定 · 自动续期':changed?'有未保存修改 · 预览保留已保存版本':editable?'可编辑 · '+current.version.slice(0,8):'只读');
    choose.disabled=busy;
    editor.readOnly=!editable||busy||other;
    if(editable){
      control('partsave').disabled=busy||other||conflict||!changed;
      const lockBtn=control('partlock');
      lockBtn.disabled=busy||other||conflict;
      const title=held?'释放锁':'锁定组件';
      if(lockBtn.title!==title){
        lockBtn.setAttribute('aria-label',lockBtn.title=title);
        lockBtn.innerHTML=icon(held?'lock':'lock-open');
        lucide.createIcons();
      }
    }
  }
  function select(c){
    current=c;
    choose.innerHTML=opts(pageData.components.map(x=>[x.name,x.name]),c.name);
    editor.value=source(c);
    changed=false;
    renderState();preview();
  }
  function lock(action,lease){
    return api('componentlock',{...file,component:current.name,action,lease});
  }
  async function release(){
    if(!held)return;
    const {lease}=held;held=null;
    try{await lock('release',lease);}catch(err){if(err.status!==409)throw err;}
  }
  async function update(force=false){
    const fresh=await api('pageinfo',{...file,...(!force?{known:pageData.version}:{})});
    if(!live())return;
    const redraw=fresh.version!==pageData.version;
    pageData={...pageData,...fresh};
    const item=latest();
    if(!item?.lock)held=null;
    if(!changed&&item&&redraw)select(item);
    else{
      if(!item)changed=true;
      if(redraw)preview();
      renderState();
    }
  }
  async function work(fn,background=false){
    if(!live()||(background&&busy))return;
    if(busy){$el('.error').textContent='正在同步，请稍后重试';return;}
    busy=true;
    if(!background){$el('.error').textContent='';renderState();}
    try{await fn();}
    catch(err){
      if(live()){
        $el('.error').textContent=err.message;
        if(err.status===403){await release().catch(()=>{});panel.close();toast('项目访问权限已变更');return;}
        if([409,423].includes(err.status)){held=null;await update(true).catch(()=>{});}
      }
    }finally{busy=false;if(live())renderState();}
  }
  function abandon(){return !changed||confirm('放弃当前组件未保存的修改？');}
  function dispose(){
    if(closed)return;
    closed=true;clearInterval(poll);
    panel.removeEventListener('cancel',cancel);
    window.removeEventListener('beforeunload',warn);
    window.removeEventListener('open-design:history-restored',refreshRestored);
    release().catch(()=>{});
  }
  function cancel(event){
    if(busy||!abandon())event.preventDefault();
  }
  function warn(event){if(changed){event.preventDefault();event.returnValue='';}}
  function refreshRestored({detail}){
    if(detail.project===file.project&&detail.path===path&&live())work(()=>update(true),true);
  }
  window.addEventListener('open-design:history-restored',refreshRestored);
  window.addEventListener('beforeunload',warn);
  bindPageToolbar(i,path,()=>{if(busy||!abandon())return false;dispose();return true;},tree);
  panel.addEventListener('cancel',cancel);
  panel.addEventListener('close',dispose,{once:true});
  root.addEventListener('click',e=>{
    const button=e.target.closest('[data-act]');
    if(!button)return;
    e.stopPropagation();
    const act=button.dataset.act;
    if(act==='close'||act==='partback'||act==='designnew'){
      if((busy&&editor.readOnly)||!abandon())return;
      dispose();panel.close();
      if(act==='partback')files(i).catch(err=>toast(err.message));
      if(act==='designnew')newCollaborativePage(i).catch(err=>toast(err.message));
      return;
    }
    if(act==='partrefresh')return work(()=>update(true));
    if(act==='partlock')return work(async()=>{
      if(held)await release();
      else held=await lock('acquire');
      await update(true);
    });
    if(act==='discard'&&abandon()&&latest())select(latest());
    if(act==='rebase'&&latest()){
      if(!confirm('确认草稿已合并最新内容？确认后才可保存。'))return;
      current=latest();renderState();
      $el('.error').textContent='';
    }
    if(act==='partsave')work(async()=>{
      const result=await api('editcomponent',{...file,component:current.name,version:current.version,content:editor.value,lease:held?.lease});
      savedVersion=result.version;current={...current,version:result.version};changed=false;
      await update(true);
    });
  });
  choose.onchange=()=>{
    const next=pageData.components.find(c=>c.name===choose.value);
    choose.value=current.name;
    if(next&&abandon())work(async()=>{await release();select(next);await update();});
  };
  editor.oninput=()=>{
    savedVersion=null;
    changed=!latest()||current.version!==latest().version||editor.value!==source(latest());
    renderState();
  };
  const poll=setInterval(()=>work(async()=>{
    if(held&&held.until-Date.now()<80000)held=await lock('renew',held.lease);
    if(!document.hidden)await update();
  },true),10000);
  select(current);
}

const modelAPIs=[
  ['DeepSeek','https://api.deepseek.com/v1','deepseek-chat'],
  ['通义千问','https://dashscope.aliyuncs.com/compatible-mode/v1','qwen-plus'],
  ['OpenAI','https://api.openai.com/v1','gpt-4.1-mini'],
  ['硅基流动','https://api.siliconflow.cn/v1','Qwen/Qwen3-32B'],
  ['OpenRouter','https://openrouter.ai/api/v1',''],
  ['自定义（OpenAI 兼容）','','']
];
function modelEndpoint(provider,baseField){
  const [label,preset]=modelAPIs[+provider.value]||modelAPIs[0];
  if(preset)return {label,base:preset};
  const base=(baseField?.value||'').trim().replace(/\/+$/,'');
  if(!/^https:\/\/[^\s/?#]+(?:\/[^\s?#]*)?$/i.test(base))
    return {label,error:'请填写以 https:// 开头的 OpenAI 兼容接口地址，例如 https://api.example.com/v1。'};
  return {label,base};
}
function contextFacts(info){
  const scope={none:'不附带',current:'当前页',module:'当前模块',project:'整个项目'}[info?.scope]||'不附带';
  const pages=Array.isArray(info?.pages)?info.pages.length:0;
  const bytes=Number(info?.bytes||0),tokens=Number(info?.estimatedTokens||0);
  return '<span>上下文：'+scope+' · '+pages+' 页 · '+(bytes>=1024?(bytes/1024).toFixed(1)+' KB':bytes+' B')+' · 约 '+tokens+' token'+(info?.truncated?' · 已截断':'')+'</span>';
}
function modelPanel(devices){
  return `<button type="button" class="model-trigger" id="model-toggle" popovertarget="model-pop" aria-controls="model-pop" aria-expanded="false" title="配置个人模型">${icon('sliders-horizontal')}个人模型设置</button>
  <div class="studio-model" id="model-pop" popover="auto" aria-label="个人模型设置">
    <div class="model-pop-head"><strong>个人模型设置</strong><span class="model-count${devices.length?' on':''}" id="cli-count">本机 CLI 在线 ${devices.length} 个</span><button type="button" class="model-close" popovertarget="model-pop" popovertargetaction="hide" aria-label="关闭个人模型设置">${icon('x')}</button></div>
    <div class="model-panel">
      <section class="model-card">
        <div class="model-card-head"><h4>本机 CLI</h4><span class="model-tag">个人订阅</span></div>
        <p class="hint" id="cli-devices">${devices.length?'已连接 '+devices.map(d=>esc(deviceLabel(d))).join('、')+'。在 Studio 的「模型与提供商 → 本机 CLI」选择工具。':'从「MCP 配置」下载并启动本机连接器，即可在 Studio 调用自己的 Codex 或 Claude Code。'}</p>
        <button type="button" id="cli-setup">${icon('plug')}连接本机 CLI</button>
      </section>
      <section class="model-card">
        <div class="model-card-head"><h4>浏览器直连</h4><span class="model-tag">API Key</span></div>
        <div class="api-options">
        <div class="model-fields"><label>服务商<select id="provider">${opts(modelAPIs.map(([label],n)=>[n,label]),0)}</select></label>
        <div class="model-field"><span>模型</span>
          <span class="model-pick"><select id="model-select" disabled aria-label="从拉取结果选择模型"><option value="">填写 API Key 后拉取模型…</option></select><button type="button" id="model-fetch" title="用接口地址和 API Key 拉取可用模型">${icon('refresh-cw')}拉取</button></span>
          <input id="model" value="${modelAPIs[0][2]}" maxlength="160" autocomplete="off" spellcheck="false" placeholder="或手动输入模型 ID" aria-label="模型 ID"></div>
        <label class="wide">个人 API Key<input id="credential" type="password" autocomplete="off" spellcheck="false" placeholder="sk-…"></label>
        <label id="base-row" class="wide" hidden>接口地址<input id="baseurl" type="url" placeholder="https://api.example.com/v1" maxlength="240" autocomplete="off" spellcheck="false"></label></div>
        <p class="model-fetch-status" id="model-fetch-status" role="status" aria-live="polite"></p>
        <p class="model-note">${icon('shield-check')}<span>配置与密钥仅保存在当前浏览器本地（localStorage），不会上传到团队服务器，刷新后仍保留；共用电脑请在用完后清除。服务商不允许浏览器跨域时，会自动经团队控制台同源中转（不落盘、不写日志）。</span></p>
        <div class="model-check"><button type="button" id="model-check" class="primary">测试连接</button>
          <button type="button" id="model-stop" hidden>取消测试</button>
          <span id="model-result" role="status" aria-live="polite"></span></div></div>
      </section>
      <div class="approve-model" hidden><p></p><textarea readonly rows="3" aria-label="将发送的对话"></textarea>
        <div class="approve-facts" id="approve-facts" role="status" aria-live="polite"></div>
        <label>上下文范围<select id="context-scope" aria-label="上下文范围"><option value="none">不附带</option><option value="current">当前页</option><option value="module">当前模块</option><option value="project">整个项目</option></select></label>
        <label>检索关键词<input id="context-query" type="text" maxlength="200" placeholder="可选，最多 200 字" aria-label="检索关键词"></label>
        <label id="local-save-mode" hidden>生成 HTML 后<select id="local-save"><option value="new">另存为新页</option><option value="draft">只返回草稿</option><option value="replace">按原版本更新当前页</option></select></label>
        <button type="button" class="primary" id="model-send">确认发送</button> <button type="button" id="model-skip">取消</button></div>
    </div>
  </div>`;
}
// Native Studio "API 提供商" reaches the console only through the bridge; these
// helpers let it reuse the same browser-direct / console-relay path.
const nativeProtocols={anthropic:'Anthropic API',openai:'OpenAI API',ollama:'Ollama',aihubmix:'AIHubMix',senseaudio:'SenseAudio'};
function nativeRoot(protocol,base){return protocol==='anthropic'&&!/\/v1$/i.test(base)?base+'/v1':base;}
function nativeHeaders(protocol,key,json){
  return protocol==='anthropic'?{...json?{'Content-Type':'application/json'}:{},'x-api-key':key,'anthropic-version':'2023-06-01'}
    :{...json?{'Content-Type':'application/json'}:{},Authorization:'Bearer '+key};
}
function nativeBody(protocol,payload){
  if(protocol!=='anthropic')return payload;
  const system=payload.messages.filter(m=>m.role==='system').map(m=>m.content).join('\n\n');
  return {model:payload.model,max_tokens:payload.max_tokens||4096,...system?{system}:{},
    messages:payload.messages.filter(m=>m.role!=='system').map(m=>({role:m.role==='assistant'?'assistant':'user',content:m.content}))};
}
function nativeAnswer(protocol,answer){
  if(protocol!=='anthropic')return answer?.choices?.[0]?.message?.content;
  return Array.isArray(answer?.content)?answer.content.map(part=>typeof part?.text==='string'?part.text:'').join(''):undefined;
}
// Real browser probe. Only a fixed prompt is sent, and no upstream text,
// provider errors or credentials are returned to the embedded Studio.
async function probeModel({base,key,model,label,protocol='openai'},signal){
  const start=Date.now();
  const result=(kind,detail)=>({ok:kind==='success',kind,detail,latencyMs:Date.now()-start,model,agentName:label+' · '+model});
  const deadline=AbortSignal.timeout(30000);
  const reasons={400:'请求不被支持，请检查模型 ID 和服务商的 Chat Completions 兼容性。',401:'API Key 鉴权失败，请核对密钥和服务商。',403:'请求被拒绝，请检查模型权限、账号状态和地区限制。',404:'服务商未找到模型或接口，请核对模型 ID 和服务商。',429:'请求被限流或额度不足，请检查额度后重试。'};
  const failure=status=>'模型服务 HTTP '+status+'。'+(reasons[status]||'服务商未成功处理请求，请稍后重试。');
  try{
    const response=await fetch(protocol==='anthropic'?nativeRoot(protocol,base)+'/messages':base+'/chat/completions',{
      method:'POST',headers:nativeHeaders(protocol,key,true),
      credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',
      signal:AbortSignal.any([signal,deadline]),
      body:JSON.stringify(nativeBody(protocol,{model,stream:false,...(base==='https://api.openai.com/v1'?{max_completion_tokens:128}:{max_tokens:128}),
        messages:[{role:'user',content:'Reply only OK.'}]}))
    });
    if(!response.ok)return result('unknown',failure(response.status));
    const answer=await response.json(),text=nativeAnswer(protocol,answer);
    if(answer?.error||typeof text!=='string'||!text.trim())
      return result('unknown','服务商没有返回有效的模型文本，尚未验证成功。');
    return {...result('success','浏览器直连测试通过。'),sample:'收到模型文本'};
  }catch(err){
    if(signal.aborted)return result('unknown','测试已取消。');
    if(deadline.aborted)return result('timeout','模型服务在 30 秒内未响应。');
    if(err instanceof SyntaxError)return result('unknown','模型服务返回的格式不符合预期。');
    // Browser CORS preflight rejected (e.g. OPTIONS 405): retry via the console relay.
    let relay;
    try{relay=await api('modelproxy',{op:'probe',base,key,model,...(protocol==='anthropic'?{protocol}:{})},signal);}
    catch(e){if(signal.aborted)return result('unknown','测试已取消。');return result('unknown','无法直连模型服务，请检查网络、证书或服务商跨域策略。也可使用个人 CLI 的 MCP 接入。');}
    if(relay?.ok)return {...result('success','模型服务测试通过。'),sample:'收到模型文本'};
    if(relay?.network==='timeout')return result('timeout','模型服务在 30 秒内未响应。');
    if(relay?.status)return result('unknown',failure(relay.status));
    return result('unknown','服务商没有返回有效的模型文本，尚未验证成功。');
  }
}
function modelTestPanel(settings,checkAccess){
  const get=id=>settings.querySelector('#'+id);
  const result=get('model-result'),start=get('model-check'),stop=get('model-stop');
  const fields=['provider','model','credential','baseurl'].map(get);
  let active;
  const fail=detail=>({ok:false,kind:'unknown',latencyMs:0,detail});
  const message=answer=>{
    result.textContent=answer.ok?answer.agentName+' 测试通过 · '+answer.latencyMs+' 毫秒':answer.detail;
    result.className=answer.ok?'':'error';
    return answer;
  };
  const cancel=id=>{if(active&&(!id||id===active.id))active.controller.abort();};
  async function test(id){
    if(active)return fail('已有连接测试，请先确认或取消。');
    settings.open=true;
    const [provider,modelField,keyField,baseField]=fields;
    if(!window.isSecureContext)return message(fail('请先核对并信任团队站点 HTTPS 证书，再填写密钥。'));
    const target=modelEndpoint(provider,baseField);
    if(target.error){baseField?.focus?.();return message(fail(target.error));}
    if(!modelField.value.trim()||!keyField.value.trim()){
      (modelField.value.trim()?keyField:modelField).focus();
      return message(fail('请在「个人模型设置」中填写模型 ID 和个人 API Key，再点“测试连接”；使用个人 CLI 订阅请连接本机 CLI。'));
    }
    const {label,base}=target,model=modelField.value.trim();
    const controller=new AbortController(),{signal}=controller;
    active={id,controller};
    result.className='';
    result.textContent='将向 '+label+' / '+model+' 发送 “Reply only OK.”，可能产生少量费用，不包含项目内容。';
    start.textContent='确认测试';stop.hidden=false;
    for(const el of fields)el.disabled=true;
    const timer=setTimeout(()=>controller.abort(),90000);
    try{
      const accepted=await new Promise(resolve=>{
        start.onclick=()=>resolve(true);
        signal.addEventListener('abort',()=>resolve(false),{once:true});
      });
      if(!accepted)return message(fail('已取消或确认超时，未向服务商发送请求。'));
      clearTimeout(timer);start.disabled=true;result.textContent='正在测试 '+label+' / '+model+'…';
      await checkAccess();
      if(signal.aborted||!settings.isConnected)return message(fail('测试已取消。'));
      return message(await probeModel({base,label,model,key:keyField.value.trim()},signal));
    }catch(e){
      if([401,403].includes(e.status))throw e;
      return message(fail('无法确认当前项目权限，请刷新后重试。'));
    }finally{
      clearTimeout(timer);active=null;
      for(const el of fields)el.disabled=false;
      start.disabled=false;start.textContent='测试连接';start.onclick=manual;stop.hidden=true;
    }
  }
  function manual(){test('manual').catch(()=>message(fail('会话或项目权限已变更，请重新打开项目。')));}
  start.onclick=manual;stop.onclick=()=>cancel();
  for(const field of fields)field.addEventListener('input',()=>{result.textContent='';});
  return {test,cancel,get busy(){return !!active;}};
}
// Fetch the provider's OpenAI-compatible model list with the user's own base
// URL and key. Upstream error bodies and credentials are never echoed.
async function listModels({base,key,protocol='openai'},signal){
  const deadline=AbortSignal.timeout(15000);
  const fail=detail=>({ok:false,models:[],detail});
  const reasons={400:'服务商不支持自动拉取模型列表，请手动填写模型 ID。',401:'API Key 鉴权失败，请核对密钥和服务商后再拉取。',403:'请求被拒绝，请检查密钥权限，或手动填写模型 ID。',404:'服务商未提供模型列表接口，请手动填写模型 ID。',405:'服务商不支持自动拉取模型列表，请手动填写模型 ID。',429:'请求被限流或额度不足，请稍后重试，或手动填写模型 ID。'};
  const fromStatus=status=>fail('模型服务 HTTP '+status+'。'+(reasons[status]||'服务商未成功返回模型列表，请手动填写模型 ID。'));
  const clean=raw=>[...new Set(raw.map(x=>typeof x==='string'?x:x?.id).filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim()))].sort((a,b)=>a.localeCompare(b));
  const timeoutDetail='拉取模型列表超时，请检查网络后重试，或手动填写模型 ID。';
  try{
    const response=await fetch((protocol==='anthropic'?nativeRoot(protocol,base):base)+'/models',{
      method:'GET',headers:nativeHeaders(protocol,key,false),
      credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',
      signal:AbortSignal.any([signal,deadline])
    });
    if(!response.ok)return fromStatus(response.status);
    const answer=await response.json();
    const raw=Array.isArray(answer?.data)?answer.data:Array.isArray(answer?.models)?answer.models:null;
    if(!raw)return fail('模型服务返回的格式不符合预期，请手动填写模型 ID。');
    const models=clean(raw);
    if(!models.length)return fail('服务商返回了空的模型列表，请手动填写模型 ID。');
    return {ok:true,models,detail:''};
  }catch(err){
    if(signal.aborted)return fail('已取消拉取模型列表。');
    if(deadline.aborted)return fail(timeoutDetail);
    if(err instanceof SyntaxError)return fail('模型服务返回的格式不符合预期，请手动填写模型 ID。');
    // Browser CORS preflight rejected (e.g. OPTIONS 405): retry via the console relay.
    let relay;
    try{relay=await api('modelproxy',{op:'models',base,key,...(protocol==='anthropic'?{protocol}:{})},signal);}
    catch(e){if(signal.aborted)return fail('已取消拉取模型列表。');return fail('无法拉取模型列表，请检查网络、证书或服务商跨域策略，也可手动填写模型 ID。');}
    if(relay?.ok){const models=clean(Array.isArray(relay.models)?relay.models:[]);return models.length?{ok:true,models,detail:''}:fail('服务商返回了空的模型列表，请手动填写模型 ID。');}
    if(relay?.network==='timeout')return fail(timeoutDetail);
    if(relay?.status)return fromStatus(relay.status);
    if(relay?.format)return fail('模型服务返回的格式不符合预期，请手动填写模型 ID。');
    return fail('无法拉取模型列表，请检查网络、证书或服务商跨域策略，也可手动填写模型 ID。');
  }
}
// Chat completion with the same browser-direct-first, console-relay fallback.
async function chatAnswer({base,key,protocol='openai'},payload,signal){
  const upstreamError=status=>Error('模型服务返回 HTTP '+status+'，请检查密钥、模型和额度');
  const general='模型请求取消、超时或服务商不允许浏览器跨域，请检查网络或使用 MCP。';
  try{
    const response=await fetch(protocol==='anthropic'?nativeRoot(protocol,base)+'/messages':base+'/chat/completions',{method:'POST',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',
      signal:AbortSignal.any([signal,AbortSignal.timeout(120000)]),
      headers:nativeHeaders(protocol,key,true),body:JSON.stringify(nativeBody(protocol,payload))});
    if(!response.ok)throw Object.assign(upstreamError(response.status),{upstream:true});
    return nativeAnswer(protocol,await response.json());
  }catch(err){
    if(err?.upstream)throw err;
    if(signal.aborted)throw Error(general);
    // Relay only forwards context-free chat; assembled context (markers) is refused by modelproxy.
    if(Array.isArray(payload.messages)&&payload.messages.some(m=>typeof m?.content==='string'&&m.content.includes('<<<OD_UNTRUSTED')))
      throw Error('浏览器直连失败，附带项目上下文的请求不能经中转发送，请将上下文范围设为「不附带」或改用本机 CLI。');
    let relay;
    try{relay=await api('modelproxy',{op:'chat',base,key,model:payload.model,messages:payload.messages,...(protocol==='anthropic'?{protocol}:{})},signal);}
    catch(e){if(signal.aborted)throw Error(general);
      if(e?.status===400&&/装配上下文不可经中转发送/.test(e.message||''))throw Error('附带项目上下文的请求不能经中转发送，请将上下文范围设为「不附带」或改用本机 CLI。');
      throw e?.status&&![401,403].includes(e.status)?upstreamError(e.status):Error(general);}
    if(!relay?.ok)throw relay?.status?upstreamError(relay.status):Error(general);
    return relay.content;
  }
}
function modelFetchPanel(settings){
  const get=id=>settings.querySelector('#'+id);
  const button=get('model-fetch'),select=get('model-select'),status=get('model-fetch-status'),
    result=get('model-result'),modelField=get('model');
  const provider=get('provider'),keyField=get('credential'),baseField=get('baseurl');
  let active=null,serial=0;
  const say=(text,ok)=>{status.textContent=text;status.className=text&&!ok?'error':'';};
  function reset(){
    serial++;if(active){active.abort();active=null;}
    select.innerHTML='<option value="">填写 API Key 后拉取模型…</option>';select.disabled=true;
    say('',true);
  }
  async function load(auto){
    const id=++serial;
    if(active)active.abort();
    const key=keyField.value.trim();
    if(!key){say(auto?'':'请先填写个人 API Key，再拉取模型列表。',!auto);return {ok:false,models:[],detail:''};}
    const target=modelEndpoint(provider,baseField);
    if(target.error){say(target.error,false);return {ok:false,models:[],detail:target.error};}
    if(!window.isSecureContext){say('请先核对并信任团队站点 HTTPS 证书，再填写密钥。',false);return {ok:false,models:[],detail:''};}
    const controller=new AbortController();active=controller;
    button.disabled=true;say('正在从 '+target.label+' 拉取模型列表…',true);
    try{
      const answer=await listModels({base:target.base,key},controller.signal);
      if(id!==serial||!settings.isConnected)return answer;
      if(answer.ok){
        const current=modelField.value.trim();
        select.innerHTML='<option value="">选择模型（'+answer.models.length+' 个）</option>'+
          answer.models.map(m=>'<option value="'+esc(m)+'"'+(m===current?' selected':'')+'>'+esc(m)+'</option>').join('');
        select.disabled=false;
        say('已获取 '+answer.models.length+' 个模型，请在列表中选择',true);
      }else{
        select.disabled=true;say(answer.detail,false);
      }
      return answer;
    }finally{
      if(id===serial){active=null;button.disabled=false;}
    }
  }
  button.onclick=()=>{load(false);};
  select.onchange=()=>{if(select.value){modelField.value=select.value;if(result)result.textContent='';}};
  keyField.addEventListener('change',()=>load(true));
  baseField?.addEventListener('change',()=>load(true));
  return {load,reset,get busy(){return !!active;}};
}
const deviceLabel=d=>(d.cli==='codex'?'Codex':'Claude Code')+' · '+d.label+' #'+d.id;
async function studio(i,requested){
  const p=data.projects[i],project=p.id,editable=p.level===2;
  const list=async()=>(await api('files',{project})).files.filter(path=>/\.html?$/i.test(path));
  const initial=await list();
  if(requested&&!initial.includes(requested))throw Error('设计页已变更，请重新打开');
  const first=requested||(data.settings?.previewProject===project&&initial.find(path=>path==='index.html'))||initial.find(path=>/^index\.html?$/i.test(path))||initial[0];
  let devices=editable?(await api('localdevices')).devices:[];
  const route='/projects/'+project+(first?'/files/'+first.split('/').map(encodeURIComponent).join('/'):'')+
    (devices.length===1?'?device='+devices[0].id:'');
  modal('OpenDesign Studio · '+p.name,`${editable?modelPanel(devices):''}<iframe class="studio-frame" title="原版 OpenDesign Studio" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>`,
    '',null,`<span class="studio-state" role="status">${editable?(devices.length===1?'本机工具 · '+esc(deviceLabel(devices[0])):'在个人模型设置中连接本机 CLI 或填写 API Key'):'只读 · 不能保存或发起生成'} · 对话仅本次有效</span>`);
  const frame=panel.querySelector('iframe'),status=panel.querySelector('.studio-state');
  const interactive=previewControls(p,first);
  let activePath=first,embedEpoch=0,embeddedVersion;
  function refreshStudio(path){
    if(path!==activePath||!frame.isConnected)return;
    embedEpoch++;embeddedVersion=null;
    port?.postMessage({event:'reload-preview',path});
  }
  const working=workspaceBar(i,first,interactive);
  panel.querySelector('.dialog-title h2').after(working);
  frame.before(interactive);
  const settings=panel.querySelector('.studio-model');
  const storedModel=(()=>{try{const saved=JSON.parse(localStorage.getItem('odTeamModel')||'null');return saved&&typeof saved==='object'&&!Array.isArray(saved)?saved:null;}catch{return null;}})();
  function saveModel(){
    if(!settings)return;
    try{
      const value=id=>String(settings.querySelector('#'+id)?.value??'').trim();
      const provider=+value('provider');
      localStorage.setItem('odTeamModel',JSON.stringify({provider:Number.isInteger(provider)&&provider>=0&&provider<modelAPIs.length?provider:0,
        model:value('model'),credential:value('credential'),baseurl:value('baseurl')}));
    }catch{}
  }
  if(settings&&storedModel){
    const provider=Number(storedModel.provider);
    if(Number.isInteger(provider)&&provider>=0&&provider<modelAPIs.length)$('#provider').value=String(provider);
    const [,preset]=modelAPIs[+$('#provider').value]||modelAPIs[0];
    $('#base-row').hidden=!!preset;
    for(const id of ['model','credential','baseurl'])if(typeof storedModel[id]==='string')$('#'+id).value=storedModel[id];
  }
  const modelTrigger=panel.querySelector('#model-toggle');
  if(settings&&modelTrigger){
    const title=panel.querySelector('.dialog-title'),close=title.querySelector('[data-act="close"]');
    close?title.insertBefore(modelTrigger,close):title.append(modelTrigger);
    settings.addEventListener('beforetoggle',event=>{
      const expanded=event.newState==='open';
      modelTrigger.setAttribute('aria-expanded',String(expanded));
      if(expanded){const rect=modelTrigger.getBoundingClientRect();settings.style.top=Math.min(rect.bottom+8,innerHeight/3)+'px';settings.style.right=Math.max(10,innerWidth-rect.right)+'px';}
    });
  }
  const setModelOpen=open=>{
    if(!settings)return;
    if(open){if(!settings.matches(':popover-open'))settings.showPopover();}
    else if(settings.matches(':popover-open'))settings.hidePopover();
  };
  const sessionUser=data.me.id;
  const checkAccess=async()=>{
    const live=await api('state');
    if(live.me.id!==sessionUser||!live.projects.some(item=>item.id===project&&item.level>=p.level))
      throw Object.assign(Error('项目访问权限已变更'),{status:403});
    return live;
  };
  const fetcher=settings?modelFetchPanel(settings):null;
  if(settings)$('#provider').onchange=()=>{
    const [,preset,defaultModel]=modelAPIs[+$('#provider').value];
    $('#model').value=defaultModel;$('#credential').value='';
    $('#base-row').hidden=!!preset;$('#baseurl').value='';
    fetcher?.reset();
  };
  const tester=settings?modelTestPanel(settings,checkAccess):null;
  if(settings){
    let modelTimer=0;
    settings.addEventListener('change',()=>saveModel());
    settings.addEventListener('input',()=>{clearTimeout(modelTimer);modelTimer=setTimeout(saveModel,300);});
  }
  if(settings)$('#cli-setup').onclick=studioMcp;
  async function online(){
    if(!editable)return [];
    devices=(await api('localdevices')).devices;
    if(frame.isConnected){
      const count=settings.querySelector('#cli-count');
      count.textContent='本机 CLI 在线 '+devices.length+' 个';count.classList.toggle('on',devices.length>0);
      $('#cli-devices').textContent=devices.length?'已连接 '+devices.map(deviceLabel).join('、')+'。在「模型与提供商 → 本机 CLI」选择工具。':'暂无本机工具在线。启动连接器后，在 Studio 中重新扫描或重新打开项目。';
    }
    return devices.map(d=>({id:'team-device-'+d.id,name:deviceLabel(d),bin:d.cli,available:true}));
  }
  async function findDevice(agentId){
    if(!agentId||agentId==='team-browser')return null;
    await online();
    const d=devices.find(d=>'team-device-'+d.id===agentId);
    if(!d)throw Error('本机工具已断开，请重新扫描。');
    if(d.busy)throw Error('当前设备正在执行任务。');
    return d;
  }
  let pending,abort;
  let localTest;
  function cancel(){
    pending?.(Error('已取消发送'));abort?.abort();
  }
  function nativeConfig(body){
    const protocol=body?.protocol;
    if(!nativeProtocols[protocol])return {detail:'团队模式原生 API 提供商支持 Anthropic 与 OpenAI 兼容协议；其他协议请在顶部「个人模型设置」中选择「自定义（OpenAI 兼容）」填写。'};
    const base=typeof body.baseUrl==='string'?body.baseUrl.trim().replace(/\/+$/,''):'';
    if(!/^https:\/\/[^\s/?#]+(?:\/[^\s?#]*)?$/i.test(base))return {detail:'请填写以 https:// 开头的接口地址。'};
    return {protocol,base,key:typeof body.apiKey==='string'?body.apiKey.trim():'',model:typeof body.model==='string'?body.model.trim():''};
  }
  async function generate(message,path,agentId,provider,scope='none',query=''){
    const local=provider?null:await findDevice(agentId);
    if(pending||abort||tester?.busy)throw Error('请先完成或取消当前请求');
    if(typeof message!=='string'||!message.trim())throw Error('对话为空');
    const scopes=['none','current','module','project'];
    if(!scopes.includes(scope))scope='none';
    query=typeof query==='string'?query.trim().slice(0,200):'';
    const box=settings.querySelector('.approve-model'),scopeField=$('#context-scope'),queryField=$('#context-query'),facts=$('#approve-facts');
    let request;
    try{
      let target;
      if(local)target={endpoint:'本机 CLI · '+deviceLabel(local),model:deviceLabel(local)};
      else{
        const cfg=provider?{base:provider.baseUrl,label:nativeProtocols[provider.protocol]||provider.protocol,model:provider.model,key:provider.apiKey}
          :(()=>{const e=modelEndpoint($('#provider'),$('#baseurl'));return {base:e.base,label:e.label,error:e.error,model:$('#model').value.trim(),key:$('#credential').value.trim()};})();
        if(cfg.error||!cfg.model||!cfg.key){
          status.textContent=cfg.error||'请在「个人模型设置」中填写模型 ID 和个人 API Key，再在对话中发送。';
          setModelOpen(true);
          throw Error(status.textContent);
        }
        target={base:cfg.base,key:cfg.key,label:cfg.label,protocol:provider?provider.protocol:'openai',model:cfg.model,
          endpoint:cfg.base.replace(/^https?:\/\//,'').split('/')[0]+' · '+cfg.model};
      }
      if(!local&&scope==='none'){
        // 浏览器直连且未附带项目上下文：保持直发，不弹确认卡片。
        request={...target,attach:false,save:'new',scope:'none',query:''};
      }else{
      scopeField.value=scopes.includes(scope)?scope:'none';
      scopeField.querySelector('option[value="project"]').disabled=!local;
      scopeField.querySelector('option[value="current"]').disabled=!path;
      if(!local&&scopeField.value==='project')scopeField.value='module';
      queryField.value=query;
      const chosen=()=>scopeField.value;
      const asked=()=>queryField.value.trim().slice(0,200);
      const refreshFacts=async()=>{
        const current=chosen();
        if(current==='none'){facts.innerHTML='<span>不附带项目上下文</span>';return;}
        try{
          const info=await api('assemblecontext',{project,scope:current,path:path||'',query:asked()});
          facts.innerHTML=contextFacts(info);
        }catch(err){
          facts.innerHTML=current==='project'?'<span>整项目上下文由本机 CLI 在提交时统计</span>':'<span class="error">'+esc(err.message)+'</span>';
        }
      };
      scopeField.onchange=()=>{refreshFacts();};
      facts.innerHTML='<span>正在统计上下文…</span>';
      await refreshFacts();
      box.querySelector('textarea').value=message;
      if(local){
        settings.querySelector('.api-options').hidden=true;
        $('#local-save-mode').hidden=false;
        $('#local-save').value='new';
        $('#local-save option[value=replace]').disabled=!path;
        $('#local-save').onchange=()=>{if($('#local-save').value==='replace'){scopeField.value='current';refreshFacts();}};
        box.querySelector('p').textContent='将通过 '+deviceLabel(local)+' 发送，请在该电脑终端确认。'+(path?'当前页为 '+path:'');
      }else box.querySelector('p').textContent='将发送到 '+target.endpoint+'，密钥仅用于本次请求。';
      setModelOpen(true);box.hidden=false;
      status.textContent='请在顶部确认发送至 '+target.endpoint;
      request=await new Promise((resolve,reject)=>{
        pending=reject;
        $('#model-skip').onclick=cancel;
        $('#model-send').onclick=()=>{
          const save=local?$('#local-save').value:'new',scopeNow=chosen(),queryNow=asked();
          if(local&&save==='replace'&&(!path||scopeNow!=='current')){status.textContent='按原版本更新当前页需要把上下文范围设为「当前页」';return;}
          resolve({...target,attach:scopeNow==='current',save,scope:scopeNow,query:queryNow});
        };
      });
      setModelOpen(false);
      pending=null;box.hidden=true;
      }
      abort=new AbortController();
      status.textContent='正在请求个人模型 · '+(local?deviceLabel(local):target.label+' / '+target.model);
      await checkAccess();
      const original=request.attach?await api('read',{project,path}):null;
      if(request.save==='replace'&&versions.has(path)&&versions.get(path).version!==original.version)
        throw Error('当前页已有新版本，请重新打开页面后再生成。');
      let answer;
      if(local){
        status.textContent='等待本机终端确认并生成 · '+deviceLabel(local);
        // The local CLI path lets the server inject the assembled context; the browser never concatenates it.
        const result=await api('localdesign',{project,device:local.id,test:false,
          message,path,scope:request.scope,query:request.query},abort.signal);
        answer=result.text;
      }else{
        const assembled=request.scope==='none'?null:await api('assemblecontext',{project,scope:request.scope,path:path||'',query:request.query});
        const context=typeof assembled?.text==='string'?assembled.text:(typeof assembled?.content==='string'?assembled.content:'');
        answer=await chatAnswer(request,{model:request.model,stream:false,messages:[
          {role:'system',content:'你是设计助手。生成设计页时请输出一个完整的自包含 HTML 代码块，使用内联 CSS，不要脚本或外部资源。保留原有 data-od-component 标记。'},
          {role:'user',content:message+(context?'\n\n'+context:'')}
        ]},abort.signal);
      }
      if(typeof answer!=='string'||!answer)throw Error('模型未返回文本');
      status.textContent='对话完成 · 未自动覆盖项目文件';
      const html=answer.match(/\x60{3}html\s*([\s\S]*?)\x60{3}/i)?.[1]||(/^\s*(?:<!doctype html>|<html\b)/i.test(answer)?answer:'');
      if(frame.isConnected)panel.querySelector('#save-generated')?.remove();
      if(html&&frame.isConnected){
        if(local&&request.save!=='draft'&&!abort.signal.aborted){
          const replace=request.save==='replace',name=replace?path:'design-'+Date.now()+'.html';
          try{
            const saved=await api(replace?'studiowrite':'studionew',{project,path:name,version:replace?original.version:undefined,content:html},abort.signal);
            versions.set(name,{version:saved.version,time:Date.now(),size:html.length});
            refreshStudio(name);
            status.textContent=(replace?'已更新 ':'已另存 ')+name+' · 刷新设计文件查看';
            return answer;
          }catch(e){
            if(!frame.isConnected||[401,403].includes(e.status))throw e;
            status.textContent='未保存，生成稿已保留。'+e.message;
          }
        }
        let button=panel.querySelector('#save-generated');
        if(!button){button=document.createElement('button');button.type='button';button.id='save-generated';button.className='primary';status.after(button);}
        button.hidden=false;button.textContent='另存生成页';button.onclick=async()=>{
          const name=prompt('新建 HTML 文件名，不覆盖已有页面','design-'+Date.now()+'.html');
          if(!name)return;
          button.disabled=true;
          try{await handle('save',{path:name,content:html,createOnly:true});button.hidden=true;status.textContent='已另存 '+name+' · 刷新设计文件可查看';}
          catch(e){status.textContent=e.message;}
          finally{button.disabled=false;}
        };
      }
      return answer;
    }finally{
      pending=null;abort=null;box.hidden=true;box.querySelector('textarea').value='';
      settings.querySelector('.api-options').hidden=false;
    }
  }
  const versions=new Map(),stamp=Date.now();
  let port;
  const meta=path=>({name:path,path,kind:'html',type:'file',mime:'text/html',size:versions.get(path)?.size||0,mtime:versions.get(path)?.time||stamp});
  async function handle(action,input){
    const {path,content,message,createOnly,testId,agentId,provider,store}=input||{};
    if(action==='studiosave'){
      if(typeof store!=='string'||store.length>131072)throw Error('浏览器本地配置超出大小限制');
      let saved;try{saved=JSON.parse(store);}catch{throw Error('浏览器本地配置格式不正确');}
      if(!saved||typeof saved!=='object'||Array.isArray(saved)||Object.values(saved).some(v=>typeof v!=='string'))throw Error('浏览器本地配置格式不正确');
      try{localStorage.setItem('odStudioStore',store);}catch{}
      if(frame.isConnected)frame.name='odstore:'+store;
      return true;
    }
    if(action==='embed'){
      if(project!==data.settings.previewProject||!path||path!==activePath)return null;
      const epoch=embedEpoch;
      const valid=()=>frame.isConnected&&panel.open&&epoch===embedEpoch&&path===activePath;
      try{
        const result=await api('previewembed',{project,path});
        if(!valid())return null;
        embeddedVersion=result.version;
        return embedURL(frame,result.content,true,valid,()=>{status.textContent='预览加载失败，请检查独立预览站';});
      }catch(err){
        if([401,403].includes(err.status))throw err;
        if(valid())status.textContent='当前为静态预览 · '+err.message;
        return null;
      }
    }
    if(action==='previewpath'){
      if(activePath!==path){embedEpoch++;embeddedVersion=null;}
      activePath=typeof path==='string'&&/\.html?$/i.test(path)?path:null;
      working.change(activePath);return true;
    }
    if(action==='localagents')return online();
    if(action==='modeltest'&&tester){
      if(pending||abort||localTest)throw Error('请先结束当前请求。');
      const local=await findDevice(agentId);
      if(local){
        const start=Date.now(),controller=new AbortController();
        localTest={controller,id:testId};
        status.textContent='等待 '+deviceLabel(local)+' 确认短测试 · 不发送项目内容';
        try{
          await checkAccess();
          await api('localdesign',{project,device:local.id,test:true},controller.signal);
          status.textContent=deviceLabel(local)+' 短测试通过';
          return {ok:true,kind:'success',agentName:deviceLabel(local),sample:'OK',latencyMs:Date.now()-start};
        }finally{localTest=null;}
      }
      return tester.test(testId);
    }
    if(action==='stoptest'&&tester){if(localTest?.id===testId)localTest.controller.abort();tester.cancel(testId);return true;}
    if(action==='mcpspec'||action==='mcpdialog'){
      const live=await checkAccess();
      if(!frame.isConnected||!panel.open)throw Error('请重新打开项目');
      data.keys=live.keys;data.settings=live.settings;data.hostFingerprint=live.hostFingerprint;
      if(action==='mcpdialog'){studioMcp();return true;}
      return mine().some(k=>k.state==='active')?JSON.parse(clientConfig('自定义 stdio',live.settings,defaultIdentity).text):null;
    }
    if(action==='init')return {project:{id:project,name:p.name,createdAt:stamp,updatedAt:stamp,metadata:{}},editable};
    if(action==='list')return (await list()).map(meta);
    if(action==='providertest'){
      if(!editable)return {ok:false,kind:'unknown',latencyMs:0,detail:'只读成员无法调用模型。'};
      await checkAccess();
      const cfg=nativeConfig(input);
      if(cfg.detail)return {ok:false,kind:'unknown',latencyMs:0,detail:cfg.detail};
      if(!cfg.key||!cfg.model)return {ok:false,kind:'unknown',latencyMs:0,detail:'请在原生页面填写 API Key 和模型 ID 后再测试。'};
      return probeModel({base:cfg.base,key:cfg.key,model:cfg.model,protocol:cfg.protocol,label:nativeProtocols[cfg.protocol]},new AbortController().signal);
    }
    if(action==='providermodels'){
      const fail=detail=>({ok:false,models:[],detail});
      if(!editable)return fail('只读成员无法调用模型。');
      await checkAccess();
      const cfg=nativeConfig(input);
      if(cfg.detail)return fail(cfg.detail);
      if(!cfg.key)return fail('请先填写 API Key，再拉取模型列表。');
      const answer=await listModels({base:cfg.base,key:cfg.key,protocol:cfg.protocol},new AbortController().signal);
      return answer.ok?{ok:true,models:answer.models.map(m=>({id:m,label:m}))}:fail(answer.detail);
    }
    if(action==='generate'&&editable)return generate(message,path,agentId,provider);
    if(action==='cancel'){cancel();return true;}
    if(typeof path!=='string'||!(/\.html?$/i.test(path)))throw Error('仅支持 HTML 设计页');
    if(action==='read'){
      const result=await api('read',{project,path});
      if(!versions.has(path))versions.set(path,{version:result.version,size:result.content.length,time:stamp});
      return result.content;
    }
    if(action==='save'&&editable&&typeof content==='string'){
      const version=createOnly?undefined:versions.get(path)?.version;
      const result=await api(version?'studiowrite':'studionew',{project,path,version,content});
      versions.set(path,{version:result.version,size:content.length,time:Date.now()});
      refreshStudio(path);
      status.textContent='已保存到项目 · '+path;
      return meta(path);
    }
    throw Error('此操作未开放');
  }
  function ready(event){
    if(event.source!==frame.contentWindow||event.origin!=='null'||event.data!=='od-studio-ready'||!event.ports.length)return;
    window.removeEventListener('message',ready);
    port=event.ports[0];
    port.onmessage=async({data:{request,action,body}})=>{
      if(!frame.isConnected||!panel.open)return;
      try{
        const value=await handle(action,body);
        if(frame.isConnected&&panel.open)port.postMessage({request,value});
      }catch(e){
        status.textContent=e.message;
        port.postMessage({request,error:e.message,status:e.status});
        if(e.status===403){panel.close();toast('项目访问权限已变更');}
      }
    };
  }
  window.addEventListener('message',ready);
  const heartbeat=setInterval(async()=>{
    try{
      await checkAccess();
      const epoch=embedEpoch,path=activePath,known=embeddedVersion;
      if(frame.isConnected&&path&&known&&!document.hidden){
        const fresh=await api('pageinfo',{project,path,known});
        if(epoch===embedEpoch&&path===activePath&&known===embeddedVersion&&known!==fresh.version)refreshStudio(path);
      }
    }
    catch(e){if(frame.isConnected&&[401,403,404].includes(e.status)){panel.close();toast('会话或项目权限已变更');}}
  },30000);
  panel.addEventListener('close',()=>{clearInterval(heartbeat);window.removeEventListener('message',ready);localTest?.controller.abort();tester?.cancel();cancel();port?.close();},{once:true});
  try{frame.name='odstore:'+(localStorage.getItem('odStudioStore')||'');}catch{}
  frame.src=route;
  const historyButton=document.createElement('button');
  historyButton.type='button';historyButton.textContent='版本记录';
  historyButton.onclick=()=>openHistory(p,activePath);
  status.before(historyButton);
}
function openHistory(project,path){
  if(document.querySelector('.odh-dialog'))return;
  const uid=data.me.id;
  const historyApi=async(name,args)=>{
    if(!data||data.me.id!==uid)throw Error('登录状态已变更');
    try{return await api(name,args);}
    catch(e){if([401,403].includes(e.status))document.querySelector('.odh-dialog')?.close();throw e;}
  };
  const history=window.openDesignHistory({project,path,editable:project.level===2,api:historyApi,preview:window.designHistoryPreview});
  const dialog=document.querySelector('.odh-dialog');
  const heartbeat=setInterval(async()=>{
    try{
      const state=await historyApi('state',{});
      if(state.me.id!==uid||!state.projects.some(p=>p.id===project.id&&p.level>=project.level)){
        history.close();toast('项目访问权限已变更，请刷新');
      }
    }catch{history.close();}
  },30000);
  dialog.addEventListener('close',()=>clearInterval(heartbeat),{once:true});
}
function catalogFields(cat,selected='',title=''){
  if(!cat.catalogRevision)return '<p class="hint">项目尚未配置设计目录，新稿将列为待关联。</p>';
  const options=Object.entries(cat.capabilities).map(([id,name])=>[id,id+' '+cat.modules[id.slice(0,id.lastIndexOf('-'))]+' / '+name]);
  return '<label>模块与二级目录<select required name="capabilityId">'+opts([['','请选择分类'],...options],selected)+'</select></label>'+
    '<label>页面标题<input name="title" maxlength="100" placeholder="默认使用文件名" value="'+esc(title)+'"></label>';
}
async function designDirectory(i){
  const p=data.projects[i],project=p.id,canWrite=p.level===2;
  const base=path=>path.split('/').pop().replace(/\.html?$/i,'');
  async function open(){
    const cat=await api('designcatalog',{project});
    const suggested=await api('suggestassociations',{project});
    const best=new Map();for(const s of suggested.items){const list=best.get(s.path)||[];list.push(s);best.set(s.path,list);}
    const capOptions=Object.entries(cat.capabilities).map(([id,name])=>[id,id+' '+name]);
    const change=(item,extra='')=>{
      const row=best.get(item.path)?.[0];
      return '<div class="file-row"><label class="file-pick"><input type="checkbox" data-pick value="'+esc(item.path)+'" data-title="'+esc(base(item.path))+'">'+
        '<button type="button" class="file-link" data-open="'+esc(item.path)+'">'+icon('file-text')+esc(item.path)+'</button></label>'+
        (canWrite?'<label>关联到<select data-cap>'+opts([['','暂不关联'],...capOptions],'')+'</select></label>': '')+
        (row?'<span class="hint">建议 '+esc(row.capabilityId)+'（'+Math.round(row.score*100)+'%）'+esc((row.sources||[]).join('/'))+'</span>':'')+extra+'</div>';
    };
    const items=cat.pages.concat(cat.unassigned.map(path=>({path,title:path})));
    const group=id=>items.map((item,j)=>item.capabilityId===id?
      '<div class="file-row"><button type="button" class="file-link" data-page="'+j+'">'+icon('file-text')+esc(item.title)+'</button>'+
      (canWrite&&item.pageId?'<button type="button" class="link" data-unbind="'+esc(item.pageId)+'" data-expected="'+item.bindingRevision+'">解除关联</button>':'')+'</div>':'').join('');
    const entries=Object.entries(cat.capabilities).map(([id,name])=>{
      const rows=group(id);
      return '<details '+(rows?'open':'')+'><summary>'+esc(id+' '+cat.modules[id.slice(0,id.lastIndexOf('-'))]+' / '+name)+
        '</summary>'+rows+(canWrite?'<button type="button" class="link" data-create="'+esc(id)+'">在此新建设计页</button>':'')+'</details>';
    }).join('');
    const unbound=cat.unassigned.map(path=>({path})).map(item=>change(item)).join('');
    modal(p.name+' · 设计目录','<div class="design-directory">'+(entries||'<p>尚未配置模块目录</p>')+
      '<details '+(!entries?'open':'')+'><summary>待关联（'+cat.unassigned.length+'）</summary>'+
      (suggested.unresolved.length?'<p class="hint">未能自动推断 '+suggested.unresolved.length+' 项，请手工选择分类：'+esc(suggested.unresolved.slice(0,6).map(u=>base(u.path)+'（'+u.conflict+'）').join('、'))+'</p>':'')+
      (unbound||'<p class="hint">当前没有待关联的设计稿。</p>')+
      (canWrite&&unbound?'<button type="button" class="primary" data-bulk>批量关联所选</button>':'')+'</details></div>',
      '',null,btn('files:'+i,'文件管理'));
    const root=panel.querySelector('.design-directory');
    root.onclick=async e=>{
      const b=e.target.closest('button');if(!b)return;
      try{
        if(b.dataset.create)return await newCollaborativePage(i,b.dataset.create);
        if(b.dataset.page!=null)return await openDesign(i,items[+b.dataset.page].path);
        if(b.dataset.open)return await openDesign(i,b.dataset.open);
        if(b.dataset.unbind){
          if(!confirm('解除后页面保留历史评审，可重新关联；确认解除？'))return;
          await api('unbind',{project,pageId:b.dataset.unbind,expected:+b.dataset.expected});
          toast('已解除关联');return await open();
        }
        if(b.dataset.bulk!=null){
          const picks=[...root.querySelectorAll('[data-pick]:checked')].map(box=>{
            const row=box.closest('.file-row'),cap=row.querySelector('[data-cap]')?.value;
            return cap?{path:box.value,title:box.dataset.title||base(box.value),capabilityId:cap}:null;
          }).filter(Boolean);
          if(!picks.length)return toast('请勾选页面并选择分类');
          const summary=picks.map(x=>x.path+' → '+x.capabilityId).slice(0,12).join('\n')+(picks.length>12?'\n…共 '+picks.length+' 项':'');
          if(!confirm('确认将以下 '+picks.length+' 个页面关联到选定分类？\n'+summary))return;
          const items=picks.map(x=>({path:x.path,binding:{catalogRevision:cat.catalogRevision,capabilityId:x.capabilityId,title:x.title}}));
          const result=await api('associatebulk',{project,items,catalogRevision:cat.catalogRevision});
          toast('已关联 '+result.items.length+' 个页面');return await open();
        }
      }catch(err){toast(err.message);}
    };
  }
  await open();
}
const reviewStates={draft:'草稿',pending:'待审核',returned:'已退回',final:'已定稿',revoked:'已撤销'};
async function reviewDialog(page,bar,versions){
  const {project,pageId}=page,ref={project,pageId};
  const dialog=document.createElement('dialog');
  dialog.className='review-dialog';
  dialog.setAttribute('aria-label','设计版本与评审');
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  panel.addEventListener('close',()=>dialog.close(),{once:true});
  const actions={pass:'会议通过',defer:'延期',return:'退回修改',approve:'批准定稿',revoke:'撤销定稿'};
  const submit=(action,text)=>'<button class="primary" type="submit" value="'+action+'">'+text+'</button>';
  function render(result){
    const {page:live,version,state,records,final,candidates,assignee,canSubmit}=result;
    if(!bar.isConnected||!dialog.isConnected)return;
    const title=reviewStates[state],current=records.find(r=>r.currentRevision);
    const button=bar.querySelector('.draft-review');
    button.textContent=title+' · 评审';
    const badge=bar.closest('form')?.querySelector('.directory-drawer [aria-current] .review-badge');
    if(badge){badge.textContent=title;badge.dataset.state=state;}
    const history=records.map(r=>{
      const approved=r.events.find(e=>e.action==='approve'),last=r.events.at(-1);
      const log=r.events.map(e=>'<li><strong>'+actions[e.action]+'</strong> · '+esc(e.actorName)+' · '+when(e.at)+
        (e.meeting?'<p>'+esc(e.meeting.topic)+' · '+esc(e.meeting.participants)+' · <a target="_blank" rel="noopener noreferrer" href="'+esc(e.meeting.minutes)+'">会议纪要</a></p>':'')+
        (e.reason?'<p>'+esc(e.reason)+'</p>':'')+'</li>').join('');
      const reviewForm=r.canReview?'<form>'+field('会议议题','topic')+field('参会人','participants')+field('会议纪要链接','minutes','url')+
        '<label>评审意见（延期或退回时必填）<textarea name="reason" maxlength="500"></textarea></label>'+
        '<div>'+submit('pass','记录会议通过')+submit('return','退回修改')+submit('defer','延期')+'</div></form>':'';
      return '<details data-id="'+r.id+'" '+(r.currentRevision?'open':'')+'><summary>'+
        (approved?'V'+approved.number+' · ':'')+reviewStates[r.state]+' · 审核 #'+r.id+(r.currentRevision?' · 当前修订':' · 历史修订')+'</summary>'+
        '<p>'+esc(r.title)+' · '+esc(r.capability)+' · '+esc(r.author)+' · '+when(r.submitted)+'</p>'+
        '<p>'+esc(r.proposal)+' @ '+esc(r.proposalRevision)+'</p><p>'+esc(r.changes)+'</p>'+
        '<a href="'+esc(r.reviewUrl)+'" target="_blank" rel="noopener noreferrer">打开固定评审稿 ↗</a>'+
        '<details><summary>核对修订与摘要</summary>文件 '+esc(r.version)+'<br>目录 '+esc(r.catalogRevision)+'<br>关联 r'+r.bindingRevision+'<br>快照 '+esc(r.digest)+'</details>'+
        (log?'<ol>'+log+'</ol>':'')+(r.canApprove?'<form>'+submit('approve','批准定稿')+'</form>':'')+
        (r.canRevoke?'<details><summary>撤销定稿</summary><form>'+field('撤销理由','reason')+submit('revoke','撤销 V'+approved.number)+'</form></details>':'')+
        (last?.action==='pass'&&r.canReview?'<details><summary>补充会议结论</summary>'+reviewForm+'</details>':reviewForm)+'</details>';
    }).join('');
    dialog.innerHTML='<div class="dialog-title"><h2>设计版本与评审</h2><button type="button" aria-label="关闭评审">'+icon('x')+'</button></div>'+
      '<div class="body"><strong>'+esc(live.capabilityId)+' / '+esc(live.title)+'</strong><p>工作稿 · '+title+' · '+version.slice(0,12)+
      (final?'　最近有效定稿 V'+final:'　暂无有效定稿')+'</p>'+
      (canSubmit?'<form>'+field('主提案编号或地址','proposal')+field('提案修订号','proposalRevision')+
        '<label>变更清单<textarea required maxlength="500" name="changes"></textarea></label>'+submit('submit','完成并提交审核')+'</form>':'')+
      (current?.state==='pending'&&!current.canReview?'<p>等待有审批权的其他成员记录会议结论并定稿。</p>':'')+
      (['returned','revoked'].includes(state)?'<p>请保存新修订后再次提交。</p>':'')+history+
      (candidates?'<details><summary>'+esc(live.moduleId)+' 设计负责人</summary><form><select aria-label="模块设计负责人" name="lead">'+
        opts([['','不指派'],...candidates.map(u=>[u.id,u.name+' · #'+u.id])],assignee??'')+'</select>'+submit('assign','保存指派')+'</form></details>':'')+
      '<div class="error" role="alert"></div></div>';
    dialog.querySelector('button').onclick=()=>dialog.close();
    if(!dialog.open)dialog.showModal();
    lucide.createIcons();
    dialog.onsubmit=async event=>{
      event.preventDefault();
      if(dialog.dataset.busy)return;
      const op=event.submitter?.value,form=event.target,b=Object.fromEntries(new FormData(form));
      const r=records.find(r=>r.id===Number(form.closest('[data-id]')?.dataset.id));
      if(['approve','revoke'].includes(op)&&!confirm(actions[op]+'「'+r.title+'」审核 #'+r.id+'？'))return;
      dialog.dataset.busy='1';
      try{
        const shown=bar.closest('form')?.querySelector('.body iframe')?.odVersion;
        if(op==='submit'&&(bar.closest('form')?.hasUnsaved?.()||shown&&shown!==version))throw Error('画面修订已变化，请刷新并核对后再提交');
        if(op==='assign')await api('designlead',{project,moduleId:live.moduleId,catalogRevision:live.catalogRevision,expected:assignee,assignee:Number(b.lead)||null});
        else if(op==='submit')await api('reviewpage',{...ref,version,catalogRevision:live.catalogRevision,bindingRevision:live.bindingRevision,...b});
        else await api('reviewdecision',{...ref,reviewId:r.id,digest:r.digest,decision:op,expectedEvent:r.events.at(-1)?.id??0,
          reason:b.reason?.trim()||undefined,meeting:b.topic?{topic:b.topic,participants:b.participants,minutes:b.minutes}:undefined});
        render(await api('reviewstatus',ref));versions.reload?.();
      }catch(e){dialog.querySelector('.error').textContent=e.message;}
      finally{delete dialog.dataset.busy;}
    };
  }
  try{render(await api('reviewstatus',ref));}catch(e){dialog.remove();toast(e.message);}
}
function workspaceBar(i,initial,versions,leave){
  const p=data.projects[i],project=p.id,preview=project===data.settings.previewProject;
  const bar=document.createElement('div');
  bar.className='draft-bar';
  bar.innerHTML='<strong>当前设计</strong><span class="draft-name"></span>'+
    (preview?'<a class="draft-open" target="_blank" rel="noopener noreferrer">新标签预览 HTML</a>':'')+
    (leave?'':'<button type="button" class="draft-link">复制协作链接</button>')+
    (p.level===2&&leave?'<button type="button" class="draft-edit">继续设计</button>':'')+
    (preview?'<button type="button" class="draft-review">设计评审</button>':'')+
    (preview?'<button type="button" class="draft-versions" popovertarget="release-panel" aria-controls="release-panel" aria-expanded="false">发布与评审 <span aria-hidden="true">⌄</span></button>':'');
  const el=sel=>bar.querySelector(sel);
  const label=el('.draft-name'),link=el('.draft-link'),launch=el('.draft-open'),edit=el('.draft-edit'),
    submit=el('.draft-review'),toggle=el('.draft-versions');
  let path,page,serial=0,cat;
  if(toggle){
    versions.id='release-panel';
    versions.setAttribute('aria-label','发布与评审');
    versions.popover='auto';
    versions.addEventListener('beforetoggle',event=>{
      const expanded=event.newState==='open';
      toggle.setAttribute('aria-expanded',String(expanded));
      if(expanded){
        const rect=toggle.getBoundingClientRect();
        versions.style.top=Math.min(rect.bottom+8,innerHeight/3)+'px';
        versions.style.right=Math.max(10,innerWidth-rect.right)+'px';
      }
    });
  }else versions.hidden=true;
  const copy=async value=>{
    try{await navigator.clipboard.writeText(value);toast('链接已复制，接收人需有项目查看权限');}
    catch{window.prompt('复制链接',value);}
  };
  if(link)link.onclick=()=>page&&copy(page.url);
  if(edit)edit.onclick=()=>{if(leave()){panel.close();studio(i,path).catch(err=>toast(err.message));}};
  if(submit)submit.onclick=()=>{
    if(!page)return;
    if(bar.closest('form')?.hasUnsaved?.())return toast('请先保存当前组件再核对评审稿');
    reviewDialog(page,bar,versions);
  };
  bar.change=async value=>{
    const request=++serial;
    path=value;page=null;versions.setPreviewPath?.(path);
    label.textContent=path||'请选择 HTML 页面';label.title=path||'';
    if(link)link.disabled=true;
    if(edit)edit.disabled=!path;
    if(submit)submit.disabled=true;
    if(launch){
      launch.hidden=!path;
      launch.title='在新标签页打开最近保存的工作稿';
      if(path)launch.href=leave?teamAddress(project,path,true):'/#'+new URLSearchParams({draft:project,path});
      else launch.removeAttribute('href');
    }
    if(!path)return;
    try{
      const result=await api('designcatalog',{project});
      if(serial!==request)return;
      cat=result;page=cat.pages.find(item=>item.path===path);
      if(leave&&bar.isConnected&&location.hash.startsWith('#design='))
        history.replaceState(null,'',page?'/#'+new URLSearchParams({design:project,page:page.pageId}):'/');
      versions.setPreviewPath?.(path,page?.routeKey);
      if(page)label.textContent=page.capabilityId+' '+page.capabilityName+' / '+page.title;
      const badge=bar.closest('form')?.querySelector('.directory-drawer [aria-current] .review-badge');
      if(badge&&page){badge.dataset.state=page.state;badge.textContent=reviewStates[page.state];}
      if(link){link.disabled=!page;link.title=page?'复制最新工作稿地址':'请先关联目录';}
      if(submit){
        submit.hidden=!page;submit.disabled=!page;
        if(page)submit.textContent=reviewStates[page.state]+' · 评审';
      }
    }catch(err){if(request===serial&&bar.isConnected)toast(err.message);}
  };
  bar.change(initial);
  return bar;
}
function pageToolbar(pages,path){
  return `<div class="page-tools">${icon('panels-top-left')}<strong>团队设计页</strong>
    <select aria-label="切换设计页">${opts(pages.map(p=>[p,p]),path)}</select>
    <button type="button" class="page-history">版本记录</button><button type="button" class="expand-preview" aria-expanded="false">查看代码</button></div>`;
}
// The authenticated console owns version selection and the launch form.
function previewControls(project,initialPath){
  const root=document.createElement('section');
  root.className='interactive-preview';
  if(data.settings?.previewProject!==project.id)return root;
  root.innerHTML=`<div class="release-heading"><strong>发布与评审</strong>
      <button type="button" class="release-close" aria-label="关闭发布与评审" popovertarget="release-panel" popovertargetaction="hide">×</button></div>
    <div class="release-group">
      <label>项目版本<select aria-label="交互预览版本"></select></label>
      <span role="status"></span>
      <div class="release-actions"><button type="button" class="preview-open">打开此页</button>
        <button type="button" class="preview-copy">复制版本链接</button>
        <button type="button" class="preview-home">打开总览</button></div>
    </div>
    <div class="release-group release-docs">
      <label>同版开发资料<select aria-label="同版开发资料"></select></label>
      <div class="release-actions"><button type="button" class="preview-dev">打开资料</button>
        <button type="button" class="preview-copydoc">复制资料链接</button></div>
    </div>
    <button type="button" class="preview-activate">确认 / 回退</button>`;
  const picker=root.querySelector('select'),docs=root.querySelectorAll('select')[1],status=root.querySelector('[role=status]');
  const activate=root.querySelector('.preview-activate'),open=root.querySelector('.preview-open'),dev=root.querySelector('.preview-dev');
  const copyPage=root.querySelector('.preview-copy'),copyDoc=root.querySelector('.preview-copydoc');
  let active=null,versions=[],path=initialPath,manifest=null,serial=0;
  const fail=e=>{status.textContent=e.message||'交互预览暂不可用';};
  let routeKey;
  const selectedFile=()=>routeKey&&Object.hasOwn(manifest?.routes||{},routeKey)?routeKey:path;
  function setBusy(busy){
    const name=selectedFile();
    const single=manifest?.version?.startsWith('单页评审 · ');
    const available=manifest&&name&&(Object.hasOwn(manifest.routes,name)&&(!single||name!==manifest.entry)||
      /^DEV-[^/]+\.html$/i.test(name)&&manifest.files.some(f=>f.path==='static/'+name));
    picker.disabled=busy;
    copyPage.disabled=open.disabled=busy||!available;
    copyDoc.disabled=dev.disabled=busy||!docs.value;
    activate.disabled=busy||!picker.value||picker.value===active||!manifest||!!single;
    if(!activate.hidden)activate.textContent=picker.value===active?'当前已确认版本':'确认 / 回退至此版本';
    if(!busy)docs.closest?.('.release-docs').toggleAttribute('hidden',!docs.value);
    root.querySelector('.preview-home').disabled=busy||!manifest||!!single;
    if(!busy&&manifest)status.textContent=!available?'该版本没有此页，请使用新标签预览工作稿':
      single?'单页评审':picker.value===active?'已确认版本':'候选 / 历史版本';
  }
  activate.hidden=!(isAdmin()&&project.level>=2);
  async function select(){
    const request=++serial,digest=picker.value;manifest=null;docs.replaceChildren();setBusy(true);
    if(!digest){status.textContent='仅静态参考';setBusy(false);return;}
    try{
      const result=await api('previewmanifest',{project:project.id,digest});
      if(request!==serial)return;
      manifest=result.manifest;
      for(const file of manifest.files.filter(f=>/^static\/DEV-[^/]+\.html$/i.test(f.path))){
        const option=document.createElement('option');option.value=file.path.slice(7);option.textContent=option.value;docs.append(option);
      }

    }catch(e){if(request===serial)fail(e);}
    if(request===serial)setBusy(false);
  }
  async function load(){
    setBusy(true);
    try{
      const result=await api('previewlist',{project:project.id});active=result.active;versions=result.versions;
      picker.innerHTML=opts(versions.map(v=>[v.digest,`${v.version} · ${v.digest.slice(0,12)}${v.digest===active?' · 已确认':''}`]),active||versions[0]?.digest);
      await select();
    }catch(e){fail(e);setBusy(false);}
  }
  async function launch(file){
    const digest=picker.value;
    if(!manifest||!digest)throw Error('请选择交互版本');
    if(file!=='index.html'&&!Object.hasOwn(manifest.routes,file)&&!manifest.files.some(f=>f.path==='static/'+file&&/^DEV-[^/]+\.html$/i.test(file)))
      throw Error('版本 '+(versions.find(v=>v.digest===digest)?.version||digest)+' 没有页面 '+file+'，请返回总览。');
    return openPreview({project:project.id,digest,file});
  }
  picker.onchange=()=>select();docs.onchange=()=>setBusy(false);
  open.onclick=()=>launch(selectedFile()).catch(fail);
  root.querySelector('.preview-home').onclick=()=>launch('index.html').catch(fail);
  dev.onclick=()=>launch(docs.value).catch(fail);
  activate.onclick=async()=>{
    const digest=picker.value,expected=active;
    if(!confirm('确认将所选版本设为团队开发基线？此操作也可用于回退。'))return;
    setBusy(true);
    try{await api('previewactivate',{project:project.id,digest,expected});await load();}
    catch(e){fail(e);setBusy(false);}
  };
  const copy=async file=>{
    if(!manifest||!picker.value||!(Object.hasOwn(manifest.routes,file)||
      /^DEV-[^/]+\.html$/i.test(file)&&manifest.files.some(f=>f.path==='static/'+file)))
      throw Error('当前版本没有此页面。');
    const params=new URLSearchParams({preview:project.id,digest:picker.value,file});
    const link=location.origin+'/#'+params;
    try{await navigator.clipboard.writeText(link);status.textContent='已复制固定链接，接收人需有查看权限';}
    catch{window.prompt('复制固定预览链接',link);}
  };
  copyPage.onclick=()=>copy(selectedFile()).catch(fail);
  copyDoc.onclick=()=>copy(docs.value).catch(fail);
  root.setPreviewPath=(value,key)=>{path=value;routeKey=key;if(manifest&&!picker.disabled)setBusy(false);};
  root.reload=load;
  load();return root;
}
async function openPreview(selection,destination='_blank',currentRequest=()=>true){
    const {url,ticket}=await api(selection.path?'previewdraft':'previewlaunch',selection);
    if(!currentRequest())return;
    const target=new URL(url,location.href);
    if(target.protocol!=='https:'||target.hostname===new URL(location.origin).hostname||target.origin!==data.settings.previewOrigin||target.pathname!=='/launch'||target.username||target.password||target.search||target.hash)throw Error('预览地址无效');
    const form=document.createElement('form'),input=document.createElement('input');
    form.method='post';form.action=target.href;form.target=destination;form.rel='noopener noreferrer';
    input.type='hidden';input.name='ticket';input.value=ticket;form.append(input);document.body.append(form);
    try{form.submit();}finally{form.remove();}
}
// The current view and fullscreen keep the same iframe and its interaction state.
// Parse the existing script-free index as inert data. Only exact files from
// this project's authorized list can become navigation targets.
const indexPositions=new Map();
function showTeamIndex(form,project,info,paths,registry=null){
  const tpl=document.createElement('template');
  tpl.innerHTML=info.content;
  const main=tpl.content.querySelector('main');
  if(!main?.querySelector('details table')||!main.querySelector('h1')||tpl.content.querySelector('script'))return false;
  const source=main.querySelector('h1').textContent.trim();
  if(!source.includes('设计与开发索引'))return false;
  const host=document.createElement('div');
  host.className='team-index';host.tabIndex=0;
  const available=new Set(paths),listed=new Set(),destinations=[];
  const saved=indexPositions.get(project);
  const value=node=>node?.textContent.trim()||'';
  const link=(file,text=file)=>{
    if(!available.has(file)||file==='index.html')return '<span title="当前项目没有此文件">'+esc(text)+'（缺页）</span>';
    listed.add(file);
    const idx=destinations.push(file)-1;
    return '<button type="button" data-dest="'+idx+'" title="'+esc(file)+'">'+esc(text)+'</button>';
  };
  const table=(titles,rows)=>'<table><thead><tr>'+titles.map(t=>'<th>'+esc(t)+'</th>').join('')+
    '</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
  const group=(key,title,html)=>'<details data-group="'+esc(key)+'" ><summary>'+esc(title)+'</summary>'+html+'</details>';
  const tagged=new Map((registry?.pages||[]).map(r=>[r.path,r]));
  function grid(node,inGroup=false){
    const titles=Array.from(node.querySelectorAll('thead th'),c=>value(c).replace('选择同名文件','页面').replace('文件选择器中的名称','资料名称'));
    const rows=[];
    for(const tr of node.querySelectorAll('tbody tr')){
      const cells=Array.from(tr.cells,value);
      const column=cells.findIndex(c=>/\.html?$/i.test(c));
      if(column<0){rows.push(cells.map(esc));continue;}
      const path=cells[column];
      if(inGroup&&tagged.has(path))continue;
      rows.push(cells.map((text,j)=>j===column||j===0?link(path,text):esc(text)));
    }
    return rows.length?table(titles,rows):'';
  }
  let body='<b>'+esc(value(main.querySelector('header b')))+'</b><h1>'+esc(source)+'</h1><p>点击页面名称或文件名打开设计，使用「返回目录」回到当前分组。</p>';
  for(const node of main.children){
    const title=value(node);
    if(node.tagName==='H2')body+='<h2>'+esc(title)+'</h2>';
    if(node.tagName==='TABLE')body+=grid(node);
    if(node.tagName==='DETAILS'){
      const label=value(node.querySelector('summary')),t=node.querySelector('table');
      if(t){const html=grid(t,true);if(html)body+=group(label,label,html);}
    }
    if(node.tagName==='SECTION')body+='<p>'+esc(title)+'</p>';
  }
  let extra='';
  const groups=new Map();
  for(const r of tagged.values()){
    if(!groups.has(r.capabilityId))groups.set(r.capabilityId,[]);
    groups.get(r.capabilityId).push(r);
  }
  for(const [code,items] of groups){
    const r=items[0];
    extra+=group(code,r.moduleId+' '+r.moduleName+' / '+code+' '+r.capabilityName+' · '+items.length+' 页',
      table(['页面','文件名'],items.map(item=>[link(item.path,item.title),link(item.path)])));
  }
  const rest=paths.filter(path=>path!=='index.html'&&!listed.has(path));
  if(rest.length)extra+=group('other','目录外页面 · '+rest.length+' 页',table(['项目文件'],rest.map(path=>[link(path)])));
  host.innerHTML='<div class="index-body">'+body.replace('</p>','</p>'+extra)+'</div>';
  const frame=form.querySelector('.body iframe');
  frame.replaceWith(host);
  let restoring=!!saved,scheduled=false;
  const remember=()=>{
    if(!host.isConnected||!form.closest('dialog')?.open||restoring)return;
    const groups=Array.from(host.querySelectorAll('details')).flatMap((node,i)=>node.open?[i]:[]);
    indexPositions.set(project,{scroll:host.scrollTop,groups});syncTeamAddress();
  };
  const schedule=()=>{if(scheduled)return;scheduled=true;setTimeout(()=>{scheduled=false;remember();},100);};
  host.addEventListener('scroll',schedule,{passive:true});
  host.addEventListener('toggle',schedule,true);
  host.addEventListener('click',event=>{
    const target=event.target.closest('button[data-dest]');
    if(!target)return;
    const file=destinations[+target.dataset.dest],picker=form.querySelector('.page-tools select');
    if(!available.has(file))return;
    remember();picker.value=file;picker.dispatchEvent(new Event('change',{bubbles:true}));
  });
  form.querySelector('.page-tools select').addEventListener('change',remember,{capture:true});
  if(saved){host.querySelectorAll('details').forEach((el,i)=>el.open=saved.groups.includes(i));requestAnimationFrame(()=>{host.scrollTop=saved.scroll;restoring=false;});}
  return true;
}
function bindFullPreviewExit(form,onRestore){
  const exit=document.createElement('button');
  exit.type='button';exit.className='exit-preview';exit.innerHTML=icon('minimize')+'退出全屏';
  form.append(exit);
  const restore=()=>{
    if(!form.isConnected||!panel.open||!form.classList.contains('full-preview'))return;
    form.classList.remove('full-preview');
    onRestore();
  };
  exit.onclick=()=>{
    if(document.fullscreenElement===form)document.exitFullscreen().catch(()=>{if(document.fullscreenElement!==form)restore();});
    else restore();
  };
  form.onfullscreenchange=()=>{if(document.fullscreenElement!==form)restore();};
  form.onkeydown=e=>{
    if(e.key==='Escape'&&form.classList.contains('full-preview')){e.preventDefault();exit.click();}
  };
  return exit;
}
function teamPreviewMenu(form,setCodeVisible){
  const link=form.querySelector('.draft-open'),frame=form.querySelector('.team-index,.body iframe');
  if(!link||!frame)return;
  const trigger=document.createElement('button'),menu=document.createElement('div');
  trigger.type='button';trigger.className='preview-toggle primary';
  trigger.innerHTML=icon('monitor-play')+'预览'+icon('chevron-down');
  trigger.setAttribute('popovertarget','preview-modes');
  trigger.setAttribute('aria-expanded','false');
  trigger.setAttribute('aria-controls','preview-modes');
  menu.id='preview-modes';menu.popover='auto';menu.setAttribute('aria-label','预览方式');
  menu.innerHTML='<button type="button" class="preview-current">'+icon('eye')+'在当前标签页</button>'+
    '<button type="button" class="preview-full">'+icon('maximize')+'全屏</button>';
  link.href=teamAddress(openedTeam.project,openedTeam.path,true);
  link.before(trigger,menu);
  link.innerHTML=icon('external-link')+'新标签页';
  menu.append(link);
  const current=menu.querySelector('.preview-current'),full=menu.querySelector('.preview-full');
  const exit=bindFullPreviewExit(form,()=>trigger.focus());
  menu.addEventListener('beforetoggle',e=>{
    const open=e.newState==='open';
    trigger.setAttribute('aria-expanded',String(open));
    if(open){
      const box=trigger.getBoundingClientRect();
      menu.style.top=Math.min(innerHeight-145,box.bottom+6)+'px';
      menu.style.left=Math.max(8,Math.min(innerWidth-204,box.right-196))+'px';
    }
  });
  trigger.onkeydown=e=>{
    if(e.key==='ArrowDown'){e.preventDefault();menu.showPopover();current.focus();}
  };
  menu.onkeydown=e=>{
    if(!['ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();
    const items=[current,full,link];
    items[(items.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:2))%3].focus();
  };
  current.onclick=()=>{
    menu.hidePopover();setCodeVisible(false);
    form.classList.add('focus-preview');
    openedTeam.preview=true;syncTeamAddress(true);frame.focus();
  };
  link.onclick=()=>menu.hidePopover();
  full.onclick=async()=>{
    menu.hidePopover();
    form.classList.add('full-preview');
    exit.focus();
    if(document.fullscreenEnabled&&form.requestFullscreen){
      try{await form.requestFullscreen();}catch{ /* Keep the in-window fullscreen view. */ }
    }
  };
  lucide.createIcons();
}
const SYSTEM_SECTIONS={design:'设计系统',templates:'页面模板',reference:'组件与模板参考'};
const SYSTEM_ICONS={design:'component',templates:'layout-template',reference:'files'};
const MODULE_ICONS={M01:'panels-top-left',M02:'plug',M03:'table-2',M04:'layout-template',M05:'component',M08:'history',M13:'book-open'};
const projectTrees=new Map();
// Round 6 (old prototype shape): "目录" opens a drawer dialog (设计目录 / search /
// 业务模块|设计系统 / counted tree); "控件库" is the old collapsible control-library aside.
function mountProjectTree(i,form,path,pages,index,cat,leave,taxonomy){
  const project=data.projects[i],home='index.html';
  if(!pages.length)return;
  const key=data.me.id+':'+project.id,libPref='od:lib-open:'+key;
  const official=!!(taxonomy&&taxonomy.ok&&Array.isArray(taxonomy.modules));
  const controls=official&&taxonomy.controls&&Array.isArray(taxonomy.controls.groups)&&taxonomy.controls.groups.length?taxonomy.controls:null;
  const files=new Set(pages),bindings=new Map(cat.pages.map(p=>[p.path,p]));
  const modules=official?taxonomy.modules:[];
  let state=projectTrees.get(key);
  if(!state)state={expanded:new Set()};
  if(!(state.expanded instanceof Set))state.expanded=new Set();
  if(!(state.libExpanded instanceof Set))state.libExpanded=new Set();
  if(typeof state.dirMode!=='string')state.dirMode='product';
  if(typeof state.dirQuery!=='string')state.dirQuery='';
  if(typeof state.libQuery!=='string')state.libQuery='';
  if(typeof state.dirScroll!=='number')state.dirScroll=0;
  if(typeof state.libScroll!=='number')state.libScroll=0;
  if(typeof state.showCompat!=='boolean')state.showCompat=false;
  if(typeof state.libCollapsed!=='boolean'){
    let saved=true;try{saved=localStorage.getItem(libPref)!=='0';}catch{}
    state.libCollapsed=saved;
  }
  projectTrees.set(key,state);
  const capNames={};
  if(official)for(const m of modules)for(const c of m.capabilities||[])capNames[c.id]=c.name;
  // Flatten official items with their raw bundle section (design/templates/reference = system).
  const allItems=[];
  if(official)for(const module of modules)for(const cap of module.capabilities||[]){
    for(const g of cap.groups||[])for(const item of g.items||[])allItems.push(item);
    for(const item of cap.items||[])allItems.push(item);
  }
  const isSystem=item=>!!SYSTEM_SECTIONS[item.section];
  const productModel=official?modules.map(module=>{
    const caps=(module.capabilities||[]).map(cap=>{
      const grouped=new Map(),direct=[];
      for(const item of allItems){
        if(item.module!==module.id||item.cap!==cap.id||isSystem(item))continue;
        if(item.group){if(!grouped.has(item.group))grouped.set(item.group,[]);grouped.get(item.group).push(item);}
        else direct.push(item);
      }
      const count=direct.length+[...grouped.values()].reduce((a,b)=>a+b.length,0);
      return {id:cap.id,name:cap.name,proposed:!!cap.proposed,groups:[...grouped].map(([name,items])=>({name,items})),items:direct,count};
    });
    return {id:module.id,name:module.name,caps,total:caps.reduce((a,c)=>a+c.count,0)};
  }):[];
  const systemSections=official?Object.keys(SYSTEM_SECTIONS).map(sec=>{
    const grouped=new Map(),direct=[];
    for(const item of allItems){
      if(item.section!==sec)continue;
      if(item.group){if(!grouped.has(item.group))grouped.set(item.group,[]);grouped.get(item.group).push(item);}
      else direct.push(item);
    }
    const groups=[...grouped].map(([name,items])=>({name,items})),count=direct.length+groups.reduce((a,b)=>a+b.items.length,0);
    return {id:sec,name:SYSTEM_SECTIONS[sec],groups,items:direct,count};
  }):[];
  function buildLegacy(){
    const groups=new Map(),added=new Set([home]);
    const label=file=>file.split('/').pop().replace(/\.html?$/i,'').replace(/^([A-Za-z0-9]+-\d+|REF|DEV|DS)_\d+_/,'').replace(/^T_/,'');
    const add=(id,title,file,name,cap)=>{
      if(!files.has(file)||added.has(file))return;
      if(!groups.has(id))groups.set(id,{title,items:[]});
      groups.get(id).items.push({file,name:name||label(file),cap:cap||''});
      added.add(file);
    };
    for(const r of cat.pages)add(r.moduleId,r.moduleId+' '+r.moduleName,r.path,r.title,r.capabilityId+' '+r.capabilityName);
    const tpl=document.createElement('template');tpl.innerHTML=index;
    for(const folder of tpl.content.querySelectorAll('main details')){
      const heading=folder.querySelector('summary')?.textContent.trim().split('·')[0].trim()||'';
      const id=heading.split(/\s/)[0];if(!id)continue;
      for(const row of folder.querySelectorAll('tbody tr')){
        const file=Array.from(row.cells,c=>c.textContent.trim()).find(c=>files.has(c));
        if(file)add(id,heading,file);
      }
    }
    for(const row of tpl.content.querySelectorAll('main>table tbody tr')){
      const cells=Array.from(row.cells,c=>c.textContent.trim()),file=cells.find(c=>files.has(c));
      if(file)add(cells.length===1?'docs':'common',cells.length===1?'开发资料':'常用入口',file,cells.length>1?cells[0]:null);
    }
    for(const file of files)add('other','目录外页面',file);
    const rank=id=>id==='other'?0:id==='common'?1:/^M\d+$/.test(id)?2:3;
    return [...groups].sort(([a],[b])=>rank(a)-rank(b)||a.localeCompare(b));
  }
  const legacyGroups=official?null:buildLegacy();
  // ---- top-left entries (目录 opens drawer; 控件库 toggles aside) ----
  const toolbar=form.querySelector('.page-tools'),picker=toolbar.querySelector('select');
  const toggle=document.createElement('button');
  toggle.type='button';toggle.className='tree-toggle catalog-entry';
  toolbar.prepend(toggle);
  const libToggle=document.createElement('button');
  libToggle.type='button';libToggle.className='tree-toggle library-toggle';libToggle.setAttribute('aria-controls','control-library');
  toggle.after(libToggle);
  // ---- 控件库 aside (old client control library) ----
  const rail=document.createElement('aside');
  rail.id='control-library';rail.className='control-library';rail.setAttribute('aria-label','控件库');rail.hidden=true;
  rail.innerHTML='<div class="lib-head"><strong>控件库</strong><small class="lib-total"></small></div>'+
    '<label class="lib-search">'+icon('search')+'<input type="search" aria-label="搜索控件" placeholder="搜索控件"></label>'+
    '<nav class="lib-tree" aria-label="控件分类"></nav>'+
    '<button type="button" class="lib-compat"></button>';
  form.querySelector('.body').before(rail);
  const libTotal=rail.querySelector('.lib-total'),libTree=rail.querySelector('.lib-tree'),libInput=rail.querySelector('input'),libCompat=rail.querySelector('.lib-compat');
  // ---- 目录 drawer (old 设计目录 directory) ----
  const drawer=document.createElement('dialog');
  drawer.id='directory-drawer';drawer.className='directory-drawer';drawer.setAttribute('aria-label','模块与页面');
  drawer.innerHTML='<div class="drawer-heading"><strong>设计目录</strong><button type="button" class="drawer-close" aria-label="关闭目录">'+icon('x')+'</button></div>'+
    '<label class="drawer-search">'+icon('search')+'<input type="search" placeholder="搜索模块、页面或节点" aria-label="搜索模块、页面或节点"></label>'+
    '<div class="drawer-modes" role="tablist" aria-label="目录视图"><button type="button" role="tab" data-dir-mode="product">业务模块</button><button type="button" role="tab" data-dir-mode="system">设计系统</button></div>'+
    '<div class="drawer-list"></div>';
  form.append(drawer);
  const dirList=drawer.querySelector('.drawer-list'),dirSearch=drawer.querySelector('.drawer-search input'),dirModes=[...drawer.querySelectorAll('[data-dir-mode]')];
  let dirDest=[],libDest=[];
  function syncButtons(){
    toggle.setAttribute('aria-haspopup','dialog');
    toggle.title=drawer.open?'关闭目录':'打开目录';toggle.setAttribute('aria-label',toggle.title);
    toggle.innerHTML=icon('list-tree')+'<span>目录</span>';toggle.setAttribute('aria-expanded',String(drawer.open));
    libToggle.hidden=!controls;
    libToggle.title=state.libCollapsed?'展开控件库':'收起控件库';libToggle.setAttribute('aria-label',libToggle.title);libToggle.setAttribute('aria-expanded',String(!state.libCollapsed));
    libToggle.innerHTML=icon(state.libCollapsed?'panel-left-open':'panel-left-close')+'<span>控件库</span>';
    for(const twin of form.querySelectorAll('.preview-head .catalog-entry')){
      twin.innerHTML=toggle.innerHTML;twin.title=toggle.title;twin.setAttribute('aria-label',toggle.title);twin.setAttribute('aria-expanded',String(drawer.open));
    }
    for(const twin of form.querySelectorAll('.preview-head .library-entry')){
      twin.hidden=!controls;twin.innerHTML=libToggle.innerHTML;twin.title=libToggle.title;twin.setAttribute('aria-label',libToggle.title);twin.setAttribute('aria-expanded',String(!state.libCollapsed));
    }
    if(typeof lucide!=='undefined')lucide.createIcons();
  }
  function dirRow(item,depth){
    const file=item.file,text=item.name||file,homeRow=!!item.home,readonly=!!item.readonly,pending=!!item.pending;
    const reachable=homeRow||(!readonly&&files.has(file));
    const n=reachable?' data-n="'+(dirDest.push(file)-1)+'"':'';
    const st=bindings.get(file)?.state;
    const badge=st&&!readonly&&!homeRow?'<em class="review-badge" data-state="'+esc(st)+'">'+esc(reviewStates[st])+'</em>':'';
    let tags='';
    if(readonly)tags+='<em class="tree-tag tree-tag-readonly" title="官方预览独有条目，只读不可跳转">只读</em>';
    if(pending)tags+='<em class="tree-tag tree-tag-pending" title="跨模块归位待确认" aria-label="跨模块归位待确认">待确认</em>';
    const cls='dir-page'+(homeRow?' dir-home':'')+(readonly?' tree-readonly':'')+(pending?' tree-pending':'');
    const title=readonly?'只读条目（官方预览独有）：'+item.bundleFile:file;
    return '<button type="button" class="'+cls+'"'+n+' data-depth="'+depth+'" data-kind="item" data-file="'+esc(file)+'"'+
      (readonly?' aria-disabled="true"':'')+(pending?' data-pending="1"':'')+' title="'+esc(title)+'"'+(reachable&&file===path?' aria-current="page"':'')+'>'+
      '<span>'+esc(text)+'</span>'+tags+badge+'</button>';
  }
  const itemText=(item,extra)=>[item.key||'',item.file,item.bundleFile,item.name,item.title||'',item.keywords||'',item.group||'',item.cap,capNames[item.cap]||'',extra||''].join(' ');
  function drawDir(){
    const term=state.dirQuery.trim().toLowerCase();
    const code=/^m\d\d(-\d\d)?$/.test(term)?term.toUpperCase():'';
    const matches=(...parts)=>!term||parts.join(' ').toLowerCase().includes(term);
    const searching=!!term;
    dirDest=[];
    let out='';
    if(!files.has(home)){ /* no home row */ }
    else if(!searching||matches(home,'设计首页'))out+=dirRow({file:home,name:'设计首页',home:true},1);
    if(!official){
      for(const [gkey,g] of legacyGroups){
        const items=g.items.filter(r=>!searching||[r.file,r.name,g.title,r.cap].join(' ').toLowerCase().includes(term));
        if(searching&&!items.length)continue;
        let sub='';for(const item of items)sub+=dirRow(item,2);
        out+='<details class="dir-module" data-key="'+esc('lg:'+gkey)+'" data-depth="1" '+(searching||state.expanded.has('lg:'+gkey)?'open':'')+'><summary>'+icon('chevron-right')+icon('folder')+
          '<span>'+esc(g.title)+'</span><small>'+items.length+' 项</small></summary>'+(sub||'<p class="dir-pending">暂无设计稿</p>')+'</details>';
      }
      dirList.innerHTML=out||'<p class="dir-empty">没有匹配的页面或模块</p>';
      if(typeof lucide!=='undefined')lucide.createIcons();
      return;
    }
    const renderModules=searching||state.dirMode==='product';
    const renderSystem=searching||state.dirMode==='system';
    const planned=[];
    if(renderModules){
      for(const sec of productModel){
        const moduleTitle=sec.id+'  '+sec.name;
        if(code&&sec.id!==code.slice(0,3))continue;
        const moduleHit=!term||code?false:matches(sec.id,sec.name,moduleTitle);
        const secItems=[];
        for(const cap of sec.caps)for(const g of cap.groups)for(const item of g.items)secItems.push(item);
        for(const cap of sec.caps)for(const item of cap.items)secItems.push(item);
        const shown=code?secItems.filter(item=>item.cap===code||sec.id===code):(term?secItems.filter(item=>moduleHit||matches(itemText(item,moduleTitle))):secItems);
        const future=[];let capHtml='',modCount=0;
        for(const cap of sec.caps){
          const capLabel=cap.id+'  '+cap.name+(cap.proposed?' · 拟增':'');
          const children=shown.filter(item=>item.cap===cap.id);
          if(!children.length){
            if(!term&&cap.count===0)future.push(cap.id+'  '+cap.name);
            continue;
          }
          const folders=new Map(),direct=[];
          for(const item of children){
            if(item.group){if(!folders.has(item.group))folders.set(item.group,[]);folders.get(item.group).push(item);}
            else direct.push(item);
          }
          let inner='';
          for(const [gname,list] of folders){
            const gkey='g:'+sec.id+':'+cap.id+':'+gname;
            let rows='';for(const item of list)rows+=dirRow(item,3);
            inner+='<details class="dir-folder" data-key="'+esc(gkey)+'" data-depth="3" '+(term||state.expanded.has(gkey)?'open':'')+'><summary>'+icon('chevron-right')+
              '<span>'+esc(gname)+'</span><small>'+list.length+' 项</small></summary>'+rows+'</details>';
          }
          for(const item of direct)inner+=dirRow(item,2);
          const ckey='c:'+sec.id+':'+cap.id;
          capHtml+='<details class="dir-capability" data-key="'+esc(ckey)+'" data-depth="2" '+(term||state.expanded.has(ckey)?'open':'')+'><summary>'+icon('chevron-right')+
            '<span>'+esc(capLabel)+'</span><small>'+children.length+' 项</small>'+(cap.proposed?'<em class="tree-proposed" title="官方能力表未登记，按 proposedCapabilities 兜底">拟增</em>':'')+'</summary>'+inner+'</details>';
          modCount+=children.length;
        }
        if(future.length&&sec.total>0){
          capHtml+='<details class="dir-future" data-key="'+esc('f:'+sec.id)+'" data-depth="2" '+(term?'open':'')+'><summary>'+icon('chevron-right')+
            '<span>待设计能力</span><small>'+future.length+' 项</small></summary>'+future.map(l=>'<p class="dir-pending">'+esc(l)+' · 待设计</p>').join('')+'</details>';
        }
        if(!modCount&&!capHtml){
          if(!term&&sec.total===0)planned.push(sec);
          continue;
        }
        const mkey='m:'+sec.id;
        out+='<details class="dir-module" data-key="'+esc(mkey)+'" data-module="'+esc(sec.id)+'" data-depth="1" '+(term||state.expanded.has(mkey)?'open':'')+'><summary>'+icon('chevron-right')+
          icon(MODULE_ICONS[sec.id]||'boxes')+'<span>'+esc(moduleTitle)+'</span><small>'+modCount+' 项</small></summary>'+capHtml+'</details>';
      }
      if(planned.length){
        let plannedHtml='';
        for(const sec of planned){
          plannedHtml+='<details class="dir-future" data-key="'+esc('pm:'+sec.id)+'" data-depth="2" '+(state.expanded.has('pm:'+sec.id)?'open':'')+'><summary>'+icon('chevron-right')+
            icon(MODULE_ICONS[sec.id]||'boxes')+'<span>'+esc(sec.id+'  '+sec.name)+'</span></summary>'+
            (sec.caps.length?sec.caps.map(c=>'<p class="dir-pending">'+esc(c.id+'  '+c.name)+' · 待设计</p>').join(''):'<p class="dir-pending">待设计</p>')+'</details>';
        }
        out+='<details class="dir-planned" data-key="planned" data-depth="1" '+(state.expanded.has('planned')?'open':'')+'><summary>'+icon('chevron-right')+
          '<span>待设计模块</span><small>'+planned.length+' 个</small></summary>'+plannedHtml+'</details>';
      }
    }
    if(renderSystem){
      for(const sec of systemSections){
        const secHit=searching&&matches(sec.id,sec.name);
        const secAll=[...sec.groups.flatMap(g=>g.items),...sec.items];
        const shown=searching?secAll.filter(item=>secHit||matches(itemText(item,sec.name))):secAll;
        if(searching&&!shown.length)continue;
        const folders=new Map(),direct=[];
        for(const item of shown){
          if(item.group){if(!folders.has(item.group))folders.set(item.group,[]);folders.get(item.group).push(item);}
          else direct.push(item);
        }
        let inner='';
        for(const [gname,list] of folders){
          const gkey='sg:'+sec.id+':'+gname;
          let rows='';for(const item of list)rows+=dirRow(item,3);
          inner+='<details class="dir-folder" data-key="'+esc(gkey)+'" data-depth="2" '+(term||state.expanded.has(gkey)?'open':'')+'><summary>'+icon('chevron-right')+
            '<span>'+esc(gname)+'</span><small>'+list.length+' 项</small></summary>'+rows+'</details>';
        }
        for(const item of direct)inner+=dirRow(item,2);
        const skey='s:'+sec.id;
        out+='<details class="dir-module dir-system" data-key="'+esc(skey)+'" data-section="'+esc(sec.id)+'" data-depth="1" '+(term||state.expanded.has(skey)?'open':'')+'><summary>'+icon('chevron-right')+
          icon(SYSTEM_ICONS[sec.id]||'files')+'<span>'+esc(sec.name)+'</span><small>'+shown.length+' 项</small></summary>'+(inner||'<p class="dir-pending">暂无条目</p>')+'</details>';
      }
    }
    dirList.innerHTML=out||'<p class="dir-empty">没有匹配的页面或模块</p>';
    for(const b of dirModes)b.setAttribute('aria-selected',String(b.dataset.dirMode===state.dirMode));
    if(typeof lucide!=='undefined')lucide.createIcons();
  }
  function expandDirActive(){
    if(!official)return;
    for(const item of allItems)if(item.file===path){
      state.expanded.add('m:'+item.module);state.expanded.add('c:'+item.module+':'+item.cap);
      if(item.group)state.expanded.add((isSystem(item)?'sg:':'g:')+(isSystem(item)?item.section:item.module+':'+item.cap)+':'+item.group);
      if(isSystem(item))state.expanded.add('s:'+item.section);
    }
  }
  function openDrawer(){
    expandDirActive();
    dirSearch.value=state.dirQuery;
    syncDirModes();
    drawDir();
    if(!drawer.open)drawer.showModal();
    syncButtons();
    requestAnimationFrame(()=>{
      if(!drawer.open)return;
      dirList.scrollTop=state.dirScroll;
      const cur=dirList.querySelector('[aria-current="page"]');
      if(cur){const box=cur.getBoundingClientRect(),view=dirList.getBoundingClientRect();if(box.bottom>view.bottom||box.top<view.top)cur.scrollIntoView({block:'nearest'});}
    });
    dirSearch.focus({preventScroll:true});
  }
  function syncDirModes(){for(const b of dirModes)b.setAttribute('aria-selected',String(b.dataset.dirMode===state.dirMode));}
  for(const b of dirModes)b.onclick=()=>{
    if(state.dirMode===b.dataset.dirMode)return;
    state.dirMode=b.dataset.dirMode;state.dirScroll=0;syncDirModes();drawDir();dirList.scrollTop=0;
  };
  drawer.querySelector('.drawer-close').onclick=()=>drawer.close();
  drawer.addEventListener('close',()=>{state.dirScroll=dirList.scrollTop;syncButtons();});
  drawer.onclick=e=>{if(e.target===drawer)drawer.close();};
  dirList.addEventListener('toggle',e=>{
    const gkey=e.target.dataset?.key;
    if(!gkey||!e.target.isConnected)return;
    if(state.dirQuery.trim())return;
    if(e.target.open)state.expanded.add(gkey);else state.expanded.delete(gkey);
  },true);
  dirList.onclick=e=>{
    const el=e.target.closest('[data-n]');if(!el)return;
    const next=dirDest[Number(el.dataset.n)];
    if(!next||next===path||!files.has(next))return;
    state.dirScroll=dirList.scrollTop;
    if(drawer.open)drawer.close();
    picker.value=next;picker.dispatchEvent(new Event('change',{bubbles:true}));
  };
  dirSearch.oninput=e=>{if(e.isComposing)return;state.dirQuery=dirSearch.value;state.dirScroll=0;drawDir();dirList.scrollTop=0;};
  dirSearch.oncompositionend=()=>dirSearch.oninput({});
  // ---- 控件库 rendering ----
  function libRow(item,group){
    const file=item.file,reachable=!!(item.reachable&&file&&files.has(file));
    const n=reachable?' data-n="'+(libDest.push(file)-1)+'"':'';
    const title=reachable?file:item.name+'（工程内未找到对应页面）';
    return '<button type="button" class="lib-control'+(reachable?'':' tree-disabled')+'"'+n+' data-kind="control" data-control="'+esc(item.type)+'" data-file="'+esc(file||'')+'"'+
      (reachable?'':' aria-disabled="true"')+' title="'+esc(title)+'"'+(reachable&&file===path?' aria-current="page"':'')+'>'+icon('book-open')+'<span>'+esc(item.name)+'</span></button>';
  }
  function drawLib(){
    if(!controls)return;
    const q=state.libQuery.trim().toLowerCase();
    const match=(item,group)=>!q||[item.name,item.type,group||'',item.file||''].join(' ').toLowerCase().includes(q);
    const compat=state.showCompat;
    libDest=[];
    let html='',total=0,found=0;
    if(!compat){
      for(const group of controls.groups||[]){
        const all=group.items||[],items=all.filter(item=>match(item,group.name));
        total+=all.length;found+=items.length;
        if(q&&!items.length)continue;
        const gkey='cfg:'+group.id;
        let rows='';for(const item of items)rows+=libRow(item,group.name);
        html+='<details class="lib-group" data-key="'+esc(gkey)+'" '+(q||state.libExpanded.has(gkey)?'open':'')+'><summary>'+icon('chevron-right')+
          '<span>'+esc(group.name)+'</span><small>'+items.length+'</small></summary>'+(rows||'<p class="lib-empty">没有匹配的控件</p>')+'</details>';
      }
    }else{
      const all=controls.compatibility||[],items=all.filter(item=>match(item,'兼容参考'));
      total=all.length;found=items.length;
      let rows='';for(const item of items)rows+=libRow(item,'兼容参考');
      html='<details class="lib-group lib-group-compat" data-key="cfg:compat" open><summary>'+icon('chevron-right')+'<span>兼容参考</span><small>'+found+'</small></summary>'+
        (rows||'<p class="lib-empty">没有匹配的控件</p>')+'</details>';
    }
    if(q&&!found)html='<p class="lib-empty">没有匹配的控件</p>';
    libTree.innerHTML=html;
    libTotal.textContent=q?found+' / '+total:total+' 项';
    const compatCount=controls.counts&&controls.counts.compatibility!=null?controls.counts.compatibility:(controls.compatibility||[]).length;
    libCompat.innerHTML=icon(compat?'arrow-left':'history')+'<span>'+(compat?'返回新建控件':'兼容参考 · '+compatCount)+'</span>';
    if(typeof lucide!=='undefined')lucide.createIcons();
  }
  function syncLibrary(){
    const open=!!controls&&!state.libCollapsed;
    rail.hidden=!open;
    form.classList.toggle('library-open',open);
    syncButtons();
  }
  libCompat.onclick=()=>{state.showCompat=!state.showCompat;state.libQuery='';libInput.value='';drawLib();libTree.scrollTop=0;};
  libTree.addEventListener('toggle',e=>{
    const gkey=e.target.dataset?.key;
    if(!gkey||!e.target.isConnected)return;
    if(state.libQuery.trim())return;
    if(e.target.open)state.libExpanded.add(gkey);else state.libExpanded.delete(gkey);
  },true);
  libTree.onscroll=()=>{if(!rail.hidden)state.libScroll=libTree.scrollTop;};
  libTree.onclick=e=>{
    const el=e.target.closest('[data-n]');if(!el)return;
    const next=libDest[Number(el.dataset.n)];
    if(!next||next===path||!files.has(next))return;
    state.libScroll=libTree.scrollTop;
    picker.value=next;picker.dispatchEvent(new Event('change',{bubbles:true}));
  };
  libInput.oninput=e=>{if(e.isComposing)return;state.libQuery=libInput.value;drawLib();libTree.scrollTop=0;};
  libInput.oncompositionend=()=>libInput.oninput({});
  toggle.onclick=()=>{if(drawer.open)drawer.close();else openDrawer();};
  libToggle.onclick=()=>{
    if(!controls)return;
    state.libCollapsed=!state.libCollapsed;
    try{localStorage.setItem(libPref,state.libCollapsed?'1':'0');}catch{}
    syncLibrary();
    if(!state.libCollapsed){
      drawLib();
      requestAnimationFrame(()=>{
        if(rail.hidden)return;
        libTree.scrollTop=state.libScroll;
        const cur=libTree.querySelector('[aria-current="page"]');
        if(cur){const box=cur.getBoundingClientRect(),view=libTree.getBoundingClientRect();if(box.bottom>view.bottom||box.top<view.top)cur.scrollIntoView({block:'nearest'});}
      });
    }
  };
  for(const twin of form.querySelectorAll('.preview-head .catalog-entry'))twin.onclick=()=>toggle.click();
  for(const twin of form.querySelectorAll('.preview-head .library-entry'))twin.onclick=()=>{if(controls)libToggle.click();};
  // ---- init ----
  expandDirActive();
  if(controls){
    for(const group of controls.groups||[]){
      if((group.items||[]).some(item=>item.file===path))state.libExpanded.add('cfg:'+group.id);
    }
    if((controls.compatibility||[]).some(item=>item.file===path))state.libExpanded.add('cfg:compat');
  }
  libInput.value=state.libQuery;
  syncDirModes();
  syncLibrary();
  drawDir();
  drawLib();
  picker.addEventListener('change',()=>{state.dirScroll=dirList.scrollTop;state.libScroll=libTree.scrollTop;},{capture:true});
}

function bindPageToolbar(i,path,leave=()=>true,tree){
  const project=data.projects[i];
  const interactive=previewControls(project,path);
  panel.querySelector('.dialog-title h2').after(workspaceBar(i,path,interactive,leave));
  panel.querySelector('.page-tools').after(interactive);
  panel.querySelector('.page-history').onclick=()=>openHistory(project,path);
  const picker=panel.querySelector('.page-tools select'),expand=panel.querySelector('.expand-preview');
  if(project.id===data.settings?.previewProject&&path!=='index.html'&&Array.from(picker.options).some(o=>o.value==='index.html')){
    const back=document.createElement('button');
    back.type='button';back.textContent='返回目录';
    back.onclick=()=>{picker.value='index.html';picker.dispatchEvent(new Event('change',{bubbles:true}));};
    picker.after(back);
  }
  picker.onchange=()=>{
    const next=picker.value;picker.value=path;
    if(next===path)return;
    if(form.matches('.full-preview,.focus-preview'))return switchPreview(i,next,form);
    if(!leave())return;
    if(form.querySelector('.parts')){const reuse=reusableTree(data.projects[i].id);openedTeam=null;openDesign(i,next,false,false,null,reuse).catch(e=>{panel.close();history.replaceState(null,'','/');toast(e.message);});return;}
    switchDesign(i,next,form);
  };
  const form=panel.querySelector('form'),source=form.querySelector('.body>details');
  const canEdit=project.level===2&&!!form.querySelector('.parts');
  function setCodeVisible(visible){
    form.classList.toggle('preview-only',!visible);
    expand.setAttribute('aria-expanded',String(visible));
    expand.textContent=visible?'收起代码':canEdit?'编辑代码':'查看代码';
    if(source)source.open=visible;
  }
  openedTeam={project:project.id,path,leave,form,tree,treeAt:tree?.at||Date.now()};
  const copy=document.createElement('button');copy.type='button';copy.textContent='复制页面链接';
  copy.onclick=async()=>{
    syncTeamAddress();
    const url=location.origin+teamAddress(project.id,path);
    try{await navigator.clipboard.writeText(url);toast('已复制团队设计页链接');}
    catch{window.prompt('复制团队设计页链接',url);}
  };
  expand.before(copy);
  setCodeVisible(false);
  teamPreviewMenu(form,setCodeVisible);
  if(form.querySelector('.preview-toggle'))addPreviewHeader(form,path,()=>{
    form.classList.remove('focus-preview');
    openedTeam.preview=false;syncTeamAddress(true);
  });
  if(tree)mountProjectTree(i,form,path,tree.pages,tree.index,tree.registry,leave,tree.taxonomy);
  expand.onclick=()=>setCodeVisible(form.classList.contains('preview-only'));
}
function addPreviewHeader(form,path,back){
  const head=document.createElement('div');
  head.className='preview-head';
  head.innerHTML='<button type="button" class="catalog-entry" aria-label="打开目录" aria-haspopup="dialog">'+icon('list-tree')+'<span>目录</span></button>'+
    '<button type="button" class="library-entry" aria-label="展开控件库">'+icon('panel-left-open')+'<span>控件库</span></button>'+
    '<strong>工作稿预览<small class="window-mode"> · 窗口全屏</small></strong><span>'+esc(path)+'</span><button type="button" class="return-work">'+icon('arrow-left')+'返回设计页</button>';
  form.prepend(head);
  head.querySelector('.catalog-entry').onclick=()=>form.querySelector('.tree-toggle')?.click();
  head.querySelector('.library-entry').onclick=()=>form.querySelector('.library-toggle')?.click();
  head.querySelector('.return-work').onclick=back;
  lucide.createIcons();
}
function reusableTree(project){return openedTeam&&openedTeam.project===project&&openedTeam.tree?{project,tree:openedTeam.tree,at:openedTeam.treeAt||0}:null;}
async function switchDesign(i,next,form,restore=false){
  try{await openDesign(i,next,restore,false,null,reusableTree(data.projects[i].id));}
  catch(e){
    if(!form.isConnected||!panel.open)return;
    if([401,403].includes(e.status)){panel.close();return;}
    toast(e.message);
  }
}
async function switchPreview(i,next,form){
  try{await openDesign(i,next,false,true,form,reusableTree(data.projects[i].id));}
  catch(e){
    if(!form.isConnected)return;
    if([401,403].includes(e.status))panel.close();
    toast(e.message);
  }
}
// Keep the fullscreen element mounted. Only replace its children after all reads succeed.
function renderPreview(i,path,info,tree,existing){
  const project=data.projects[i].id,form=existing||document.createElement('form');
  const full=form.classList.contains('full-preview');
  const originalFocus=form.classList.contains('focus-preview');
  form.querySelector('iframe')?.stopPolling?.();
  form.className='preview-only focus-preview'+(full?' full-preview':'');
  form.innerHTML='<div class="body">'+pageToolbar(tree.pages,path)+
    '<iframe title="工作稿预览" sandbox="" referrerpolicy="no-referrer"></iframe></div>';
  form.onsubmit=e=>e.preventDefault();
  if(!existing){panel.replaceChildren(form);if(!panel.open)panel.showModal();}
  const picker=form.querySelector('.page-tools select');
  picker.onchange=()=>{
    const next=picker.value;picker.value=path;
    if(next!==path)switchPreview(i,next,form);
  };
  openedTeam={project,path,form,preview:true,leave:()=>true,tree,treeAt:tree?.at||Date.now()};
  const back=()=>{
    loadSequence++;
    openedTeam=null;panel.close();
    openDesign(i,path).catch(e=>{history.replaceState(null,'','/');toast(e.message);});
  };
  addPreviewHeader(form,path,back);
  mountProjectTree(i,form,path,tree.pages,tree.index,tree.registry,()=>true,tree.taxonomy);
  if(path!=='index.html'||!showTeamIndex(form,project,info,tree.pages,tree.registry))
    watchSavedDesign(form.querySelector('iframe'),project,path,info);
  if(full){
    form.returnToEditor??=!originalFocus;
    bindFullPreviewExit(form,()=>{if(form.returnToEditor)back();});
    form.querySelector('.directory-drawer [aria-current],.control-library [aria-current],.exit-preview')?.focus({preventScroll:true});
  }
  lucide.createIcons();
}
async function openDesign(i,requested,restore=false,preview=false,existing=null,reuse=null){
  const seq=++loadSequence;
  const p=data.projects[i],project=p.id;
  // Reuse the metadata tree from the previous page switch for a few seconds so paging stays instant.
  const cached=reuse&&reuse.project===project&&reuse.tree&&Date.now()-(reuse.at||0)<25000&&(!requested||reuse.tree.pages.includes(requested))?reuse.tree:null;
  const paths=cached?cached.pages:(await api('files',{project})).files;
  if(seq!==loadSequence)return;
  const pages=cached?cached.pages:paths.filter(f=>/\.html?$/i.test(f));
  if(!pages.length&&requested)throw Error("此文件已移除");
  if(!pages.length){modal(p.name,`<div class="design-empty">${icon('panels-top-left')}<h2>还没有设计页</h2>
    <p class="hint">${p.level===2?'创建第一张协作页，或用本机开发工具生成 HTML。':'请联系设计成员创建页面。'}</p></div>`,
    '',null,btn('files:'+i,'浏览文件','link')+(p.level===2?btn('newpage:'+i,'新建协作页','primary','plus'):''));
    panel.querySelector('.design-empty').before(previewControls(p,'index.html'));return;
  }
  const path=requested||(data.settings?.previewProject===project&&pages.find(path=>path==='index.html'))||pages.find(f=>/^index\.html?$/i.test(f))||pages[0];
  if(!pages.includes(path))throw Error('设计页已变更，请重新打开。');
  let info;
  try{info=await api('pageinfo',{project,path});}
  catch(e){if(![413,422].includes(e.status))throw e;info=await api('read',{project,path});}
  if(!data||data.projects[i]?.id!==project)throw Error('项目列表已变更，请重新打开。');
  if(seq!==loadSequence)return;
  const registry=cached?cached.registry:await api('designcatalog',{project});
  const index=path==='index.html'?info.content:cached?cached.index:pages.includes('index.html')?(await api('read',{project,path:'index.html'})).content:'';
  let taxonomy=cached?cached.taxonomy:null;
  if(!cached)try{taxonomy=await api('producttaxonomy',{project});}catch(e){if(e.status===401)throw e;taxonomy=null;}
  if(seq!==loadSequence||data?.projects[i]?.id!==project)return;
  const tree={registry,index,pages,taxonomy,at:Date.now()};
  if(preview){
    if(project!==data.settings.previewProject)throw Error('当前项目未开放工作稿预览');
    if(existing&&(!panel.open||existing!==openedTeam?.form||!existing.matches('.full-preview,.focus-preview')||!openedTeam.leave()))return;
    renderPreview(i,path,info,tree,existing);syncTeamAddress(!restore);return;
  }
  if(info.components?.length){componentEditor(i,path,info,pages,tree);syncTeamAddress(!restore);return;}
  modal(p.name,`${pageToolbar(pages,path)}<p class="hint">此页没有可编辑的组件，当前为只读预览。</p>
    <iframe title="设计页预览" sandbox="" referrerpolicy="no-referrer"></iframe>
    <details><summary>查看 HTML 源码</summary><textarea readonly rows="12"></textarea></details>`,
    '',null,btn('files:'+i,'浏览文件')+(p.level===2?btn('newpage:'+i,'新建协作页','primary','plus'):''));
  panel.querySelector('textarea').value=info.content;
  const indexed=path==='index.html'&&project===data.settings.previewProject&&
    showTeamIndex(panel.querySelector('form'),project,info,pages,registry);
  if(!indexed)watchSavedDesign(panel.querySelector('iframe'),project,path,info);
  bindPageToolbar(i,path,undefined,tree);syncTeamAddress(!restore);
}
function previewDocument(content){
  return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'">`+content;
}
const assetPath=/\.(?:png|jpe?g|webp|gif|woff2)$/i;
const sizeLabel=n=>n==null?'':n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?Math.max(1,Math.round(n/1024))+' KB':n+' B';
async function files(i){
  const p=data.projects[i],project=p.id,canWrite=p.level===2;
  let dir='';
  const parentOf=path=>path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';
  const downloadUrl=path=>'/api/filedownload?'+new URLSearchParams({project,path}).toString();
  async function openFile(path){
    if(assetPath.test(path))return window.open(downloadUrl(path),'_blank','noopener');
    if(/\.html?$/i.test(path))return await openDesign(i,path);
    const {content}=await api('read',{project,path});
    modal(path,'<textarea readonly rows="14"></textarea>','',null,btn('files:'+i,'返回文件'));
    panel.querySelector('.body textarea').value=content;
  }
  async function open(){
    const listing=await api('filelist',dir?{project,dir}:{project});
    const folders=listing.folders.map(f=>'<button type="button" class="file-link" data-dir="'+esc(f)+'">'+icon('folder')+esc(f)+'</button>').join('');
    const rows=listing.files.map(f=>'<div class="file-row" data-path="'+esc(f.path)+'">'+
      '<button type="button" class="file-link" data-open="'+esc(f.path)+'">'+icon(f.kind==='asset'?'image':'file-text')+esc(f.path)+
      '<small>'+esc(sizeLabel(f.size)+(f.mtime?' · '+when(f.mtime):''))+'</small></button>'+
      '<a class="link" href="'+downloadUrl(f.path)+'" target="_blank" rel="noopener" download>下载</a>'+
      (canWrite?'<button type="button" class="link" data-rename="'+esc(f.path)+'">重命名</button>'+
        '<button type="button" class="link danger" data-delete="'+esc(f.path)+'">删除</button>':'')+'</div>').join('');
    modal(p.name+' · 文件管理','<div class="file-manager">'+
      '<div class="file-tools"><input id="file-search" type="search" placeholder="搜索设计文本关键词" maxlength="100" aria-label="搜索关键词">'+
      '<button type="button" class="link" data-search>搜索</button>'+
      (dir?'<button type="button" class="link" data-up>返回上级</button>':'')+
      (canWrite?'<button type="button" class="link" data-mk>新建文件夹</button><button type="button" class="link" data-upload>上传资产</button>'+
        '<input id="file-upload" type="file" accept=".png,.jpg,.jpeg,.webp,.gif,.woff2" hidden>':'')+
      '<button type="button" class="link" data-trash>回收站</button></div>'+
      '<p class="hint">当前目录：'+esc(dir||'根目录')+'（'+listing.folders.length+' 个文件夹 / '+listing.files.length+' 个文件）</p>'+
      (folders+rows||'<p class="hint">该目录暂无文件。</p>')+
      '<div id="file-results"></div></div>','',null,
      (canWrite?btn('newpage:'+i,'新建协作页','primary','plus'):btn('files:'+i,'刷新','')));
    const root=panel.querySelector('.file-manager');
    const run=async fn=>{try{await fn();}catch(err){toast(err.message);}};
    root.onclick=e=>{
      const b=e.target.closest('button');if(!b)return;
      if(b.dataset.dir)return run(async()=>{dir=b.dataset.dir;await open();});
      if(b.dataset.up!=null)return run(async()=>{dir=parentOf(dir);await open();});
      if(b.dataset.open)return run(()=>openFile(b.dataset.open));
      if(b.dataset.search!=null)return run(async()=>{
        const q=root.querySelector('#file-search').value.trim();
        if(!q)return;
        const result=await api('searchfiles',{project,q});
        const box=root.querySelector('#file-results');
        box.innerHTML='<p class="hint">搜索「'+esc(q)+'」命中 '+result.matches.length+' 处</p>'+
          result.matches.map((m,j)=>'<button type="button" class="file-link" data-hit="'+j+'">'+icon('search')+esc(m.file)+' · 第 '+m.line+' 行<small>'+esc(String(m.snippet||'').slice(0,80))+'</small></button>').join('');
        box.onclick=ev=>{const hit=ev.target.closest('[data-hit]');if(hit)run(()=>openFile(result.matches[+hit.dataset.hit].file));};
      });
      if(b.dataset.rename!=null)return run(async()=>{
        const to=prompt('新路径（可包含目录）',b.dataset.rename);if(!to||to===b.dataset.rename)return;
        await api('renamepath',{project,from:b.dataset.rename,to});await open();
      });
      if(b.dataset.delete!=null)return run(async()=>{
        const path=b.dataset.delete;
        const typed=prompt('删除 '+path+'\n留空 = 移入回收站（30 天内可恢复）；输入完整路径 = 彻底删除（不可恢复）','');
        if(typed===null)return;
        const hard=typed.trim()===path?path:undefined;
        if(!confirm(hard?'确认彻底删除 '+path+'？该操作不可恢复。':'确认将 '+path+' 移入回收站？'))return;
        await api('deletepath',{project,path,...(hard?{confirm:hard}:{})});await open();
      });
      if(b.dataset.mk!=null)return run(async()=>{
        const name=prompt('新文件夹路径',(dir?dir+'/':''));if(!name)return;
        await api('createdir',{project,path:name.trim()});await open();
      });
      if(b.dataset.upload!=null)return root.querySelector('#file-upload').click();
      if(b.dataset.trash!=null)return run(async()=>{
        const {items}=await api('trashlist',{project});
        modal(p.name+' · 回收站',items.length?items.map(t=>'<div class="file-row"><span>'+icon('trash-2')+esc(t.path)+'<small>'+esc(sizeLabel(t.bytes)+' · '+when(t.deletedAt))+'</small></span>'+
          (canWrite?'<button type="button" class="link" data-restore="'+t.id+'">恢复</button>'+
            '<button type="button" class="link danger" data-purge="'+t.id+'" data-path="'+esc(t.path)+'">彻底删除</button>':'')+'</div>').join(''):'<p class="hint">回收站为空。</p>','',null,btn('files:'+i,'返回文件'));
        panel.querySelector('form').onclick=async ev=>{
          const r=ev.target.closest('[data-restore]'),g=ev.target.closest('[data-purge]');
          if(r)return run(async()=>{await api('restorepath',{project,id:+r.dataset.restore});toast('已恢复');await open();});
          if(g)return run(async()=>{
            const path=g.dataset.path;
            if(!confirm('确认彻底删除 '+path+'？该操作不可恢复。'))return;
            await api('deletepath',{project,path,confirm:path});toast('已彻底删除');await open();
          });
        };
      });
    };
    root.querySelector('#file-upload').onchange=async e=>{
      const f=e.target.files?.[0];if(!f)return;
      if(f.size>3*1024*1024)return toast('资产超过 3 MiB 上限');
      const base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).replace(/^data:[^,]*,/,''));r.onerror=()=>reject(Error('读取文件失败'));r.readAsDataURL(f);});
      await run(async()=>{await api('uploadasset',{project,path:(dir?dir+'/':'')+f.name,base64});toast('已上传 '+f.name);await open();});
    };
  }
  await open();
}

document.addEventListener('input',e=>{
  if(e.target.id==='identity'){
    if(/PRIVATE KEY/i.test(e.target.value))e.target.value='';
    identityPath=e.target.value.trim();
    $('#registration').innerHTML=registration();lucide.createIcons();
  }
  if(e.target.id==='search'){search=e.target.value;page=1;table();}
});
document.addEventListener('change',e=>{
  if(e.target.id==='space'){selected=+e.target.value;go('projects');refresh().catch(err=>toast(err.message));}
  if(e.target.id==='client'){app=e.target.value;render();}
  if(e.target.id==='device'){device=+e.target.value;identityPath=defaultIdentity;render();}
});
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-act]');if(!b)return;
  const [act,val]=b.dataset.act.split(':'),id=Number(val);
  try {
    switch(act){
      case 'login':invite='';login();break;
      case 'close':panel.close();break;
      case 'menu':document.body.classList.toggle('menu');break;
      case 'go':go(val);await refresh();break;
      case 'tab':if(val==='sessions')go('sessions');else{tab=val;page=1;render();}break;
      case 'next':page++;table();break;
      case 'prev':page--;table();break;
      case 'refresh':await refresh();break;
      case 'logout':await api('logout');location.replace('/');break;
      case 'external':{
        const label=esc(data.settings.externalOrigin);
        if(data.external?.managed)return modal('外部账号',person(data.me.id)+`<p>由 ${label} 管理。请在来源应用中管理登录方式。</p>`);
        if(data.external)return modal('解除外部关联',`<p>解除与 ${label} 的关联会终止外部登录会话。原账号与项目不受影响。请使用本站密码登录后操作。</p>`,
          '解除关联',()=>save('v1/accounts/unlink',{},'已解除关联'));
        return modal('关联外部账号',person(data.me.id)+`<p class="hint">仅限本人在 ${label} 的同邮箱账号。关联后，来源应用可直接登录此账号，包含现有权限。请勿向他人提供关联码。</p>`,
          '生成关联码',async()=>{
            const {proof}=await api('v1/accounts/consent');
            modal('一次性关联码',snippet(proof)+`<small>仅在 ${label} 本人账号内输入，5 分钟内有效。</small>`);
          });
      }
      case 'profile':
        if(data.external?.managed)return modal('账号',person(data.me.id)+'<p class="hint">登录密码由来源应用管理。</p>');
        modal('账号与密码',person(data.me.id)+pwd('当前密码','old')+pwd(`新密码（至少 ${minPasswordLength} 位）`)+pwd('确认新密码','confirm'),
        '修改密码',({old,password,confirm})=>{
          if(password!==confirm)throw Error('两次密码不一致');
          return save('password',{old,password},'密码已更新');
        });break;
      case 'invite':inviteMember();break;
      case 'member':manage(user(id));break;
      case 'disable':{
        const p=user(id);
        modal(p.disabled?'恢复成员':'禁用成员',person(id)+(p.disabled?'已撤销的授权不会恢复。':'将撤销所有密钥、项目权限和在线会话。'),
          '确认',()=>save('member',{id,role:p.role,disabled:!p.disabled}));break;
      }
      case 'add':add();break;
      case 'detail':details(key(id));break;
      case 'proof':proofDialog(await api('challenge',{id}));break;
      case 'revoke':modal('确认撤销',`将永久撤销 ${esc(key(id).label)} 并断开关联会话。`,'撤销',()=>save('revoke',{id}));break;
      case 'end':modal('断开会话','仅断开会话 #'+id+'，设备仍可重新连接。','断开',()=>save('disconnect',{id}));break;
      case 'grant':grantsDialog(data.projects[id]);break;
      case 'history':openHistory(data.projects[id]);break;
      case 'catalog':await designDirectory(id);break;
      case 'design':await openDesign(id);break;
      case 'studio':await studio(id);break;
      case 'files':await files(id);break;
      case 'newpage':await newCollaborativePage(id);break;
      case 'create':case 'newteam':case 'recover':case 'teaminvite':case 'reinvite':case 'copyinvite':case 'leave':case 'teamrole':case 'answer':
      case 'cancelinvite':case 'accept':case 'decline':case 'access':case 'enter':case 'visibility':
        await spaceAction(act,id);break;
      case 'copy':case 'fp':
        await navigator.clipboard.writeText(act==='fp'?key(id).fp:b.closest('pre').querySelector('code').textContent);
        b.title='已复制';b.innerHTML=icon('check');lucide.createIcons();break;
    }
  } catch(err){
    if(panel.open)$('#panel .error').textContent=err.message;else toast(err.message);
  }
});
if(invite)login();
else refresh().catch(err=>{login();if(err.message!=='请登录')toast(err.message);});
