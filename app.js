'use strict';
const $ = s => document.querySelector(s);
const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon = name => `<i data-lucide="${name}"></i>`;
const iconBtn = (name,label,act) => `<button type="button" class="icon" aria-label="${label}" title="${label}" data-act="${act}">${icon(name)}</button>`;
const panel = $('#panel');
const statuses = {pending:'待审批', active:'已授权', revoked:'已撤销', rejected:'已拒绝'};
const pages = {
  keys:['key-round','SSH 密钥'], members:['users','成员管理'], sessions:['monitor-dot','在线会话'],
  grants:['folder-lock','项目权限'],
  audit:['scroll-text','审计日志'], mine:['fingerprint','我的密钥'], mcp:['unplug','MCP 配置']
};
const roles = ['管理员','设计人员','查看者'];
const projects = ['组态编辑器','组件库','设备管理'];
const teamPages = ['keys','members','grants','sessions','audit'];
const level = (i,project) => accessPolicy.level(people[i],project);
const grantSummary = i => projects.map((p,j)=>level(i,j)?p+' · '+accessPolicy.levels[level(i,j)]:'').filter(Boolean).join('，')||'未分配项目';
let sequence;
const names = ['林知远','陈晓雨','周明轩','李思远','王可欣','许嘉宁','唐宇航','苏然','赵文杰','沈清','何子涵','顾言'];
const ids = ['zhiyuan','xiaoyu','mingxuan','siyuan','kexin','jianing','yuhang','suran','wenjie','qing','zihan','guyan'];
const devices = ['MacBook Pro 14','ThinkPad X1','MacBook Air','设计工作站','Mac mini M4','Surface Laptop','MacBook Pro 16','ThinkPad T14','Windows PC','MacBook Air M3','MacBook Pro','Studio PC'];
const stamp = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')+' '+d.toTimeString().slice(0,5);
const ago = minutes => stamp(new Date(Date.now()-minutes*60000));
const encode = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/=+$/,'');
const fingerprint = async bytes => 'SHA256:'+encode(await crypto.subtle.digest('SHA-256',bytes));
let people, keys, sessions, events, user, page, tab, query, filter, pager, client, device, notice;
const admin = () => people[user].role===0 && !people[user].disabled;
const pending = () => keys.filter(k=>k.state==='pending').length;
const allowed = k => k.state==='active' && !people[k.owner].disabled;
const owned = () => keys.filter(k=>k.owner===user && allowed(k));
const findKey = id => keys.find(k=>k.id===Number(id));
const options = (items,selected) => items.map(([v,l])=>`<option value="${esc(v)}" ${String(v)===String(selected)?'selected':''}>${esc(l)}</option>`).join('');
const badge = (kind,label=statuses[kind]) => `<span class="badge ${kind}">${label}</span>`;
function avatar(i) {
  return `<span class="avatar tone${i%6}">${names[i][0]}</span>`;
}
function person(i) {
  return `<div class="person">${avatar(i)}<div><strong>${names[i]}</strong><small>${ids[i]}@example.com</small></div></div>`;
}
function log(action,target) {
  events.unshift({time:ago(0), actor:user, action,target});
}
function go(next) {
  if(teamPages.includes(next)&&!admin())return;
  page=next; tab='all'; query=''; filter=''; pager=1;
  document.body.classList.remove('menu');
  render();
}
async function reset() {
  user=0; client='Claude Code'; device=null;
  people=names.map((name,i)=>{
    const role=i===0||i===11?0:i%3===0?2:1;
    const grants=[[1,1,1],[2,1,0],[0,2,1],[1,0,1]][i%4].map(v=>role===2?Math.min(v,1):v);
    return {name,role,disabled:false,grants};
  });
  keys=await Promise.all([1,2,3,4,5,6,7,8,9,10,11,0,1,5,7,8,11,9].map(async(owner,i)=>({
    owner,id:i+1,name:i<12?devices[i]:['iMac','Windows 11','Mac mini','Surface Pro','MacBook Air','ThinkPad X13'][i-12],
    state:i<3?'pending':i===6||i===13?'revoked':i===15?'rejected':'active',
    fp:await fingerprint(new TextEncoder().encode('demo-'+i)), time:ago(17+i*i*143),
    reason:i===15?'设备信息不完整':''
  })));
  sequence=0;
  sessions=[4,5,6,13].map((keyId,i)=>({id:++sequence,keyId,client:i%2?'Codex':'Claude Code',time:ago(i*8+3)}));
  events=keys.map(k=>({time:k.time,actor:k.owner,action:'提交公钥',target:k.name}));
  go('keys');
}
function nav(key) {
  const [ico,label]=pages[key];
  return `<button class="nav ${page===key?'selected':''}" data-act="go:${key}">${icon(ico)}${label}${key==='keys'&&pending()?`<b class="count">${pending()}</b>`:''}</button>`;
}
function render() {
  const team=teamPages.includes(page);
  const add=page==='keys'||page==='mine';
  const current=people[user];
  document.title=pages[page][1]+' · od-team-hub';
  $('#shell').innerHTML=`
    <div id="shade" data-act="menu"></div>
    <aside>
      <div class="brand"><span>${icon('layers')}</span>od-team-hub</div>
      <div class="host">${icon('server')}<div><strong>team-server</strong><small>团队工作区</small></div></div>
      <nav>${admin()?`<h3>团队管理</h3>${teamPages.map(nav).join('')}`:''}
        <h3>个人空间</h3>${nav('mine')}${nav('mcp')}
      </nav>
      <button class="profile" data-act="switch">${avatar(user)}<span><strong>${current.name}</strong><small>${roles[current.role]}</small></span>${icon('chevrons-up-down')}</button>
    </aside>
    <main>
      <header>${iconBtn('panel-left','切换侧栏','menu')}<span class="crumb">${team?'团队管理':'个人空间'}${icon('chevron-right')}</span>
        <strong>${pages[page][1]}</strong><div class="tools"><span class="demo">${icon('flask-conical')}本地原型</span>
        ${iconBtn('rotate-ccw','重置演示数据','reset')}
        <button class="switch" data-act="switch">${icon('repeat-2')}${admin()?'管理员':'成员'}视角</button></div>
      </header>
      <article>
        <div class="title"><h1>${pages[page][1]}</h1>
          ${add?`<button class="primary" data-act="add">${icon('plus')}添加公钥</button>`:''}
        </div>
        ${page==='keys'?stats():''}
        ${page==='mcp'?configuration():`<div class="bar">${add?tabs():'<strong>'+({members:'团队成员',grants:'成员访问范围',audit:'操作记录',sessions:'MCP 连接'})[page]+'</strong>'}
          <div class="actions"><label class="search">${icon('search')}<input type="search" id="search" placeholder="${add?'搜索成员、设备或指纹':'搜索记录'}" aria-label="搜索" value="${esc(query)}"></label>
          ${add?`<button class="${filter?'highlight':''}" data-act="filter">${icon('sliders-horizontal')}筛选${filter?' (1)':''}</button>`:''}</div></div>
          <div id="results"></div>`}
      </article>
    </main>`;
  if($('#results')) results();
  else lucide.createIcons();
}
function stats() {
  const items=[
    ['key-round','全部密钥',keys.length,'blue','all'],
    ['clock-3','待审批',pending(),'amber','pending'],
    ['shield-check','已授权',keys.filter(allowed).length,'green','active'],
    ['monitor-dot','在线会话',sessions.length,'purple','sessions']
  ];
  return `<section class="stats">${items.map(([ico,label,n,color,to])=>`<button data-act="stat:${to}"><span class="square ${color}">${icon(ico)}</span><span>${label}<b>${n}</b></span>${icon('chevron-right')}</button>`).join('')}</section>`;
}
function tabs() {
  return `<div class="tabs">${Object.entries({all:'全部',...statuses}).map(([s,label])=>`<button data-act="tab:${s}" class="${s===tab?'on':''}">${label}${s==='pending'&&page==='keys'&&pending()?`<b class="count">${pending()}</b>`:''}</button>`).join('')}</div>`;
}
function fingerprintRow(k) {
  return `<div class="fp"><code>${k.fp.slice(0,14)}…${k.fp.slice(-5)}</code>${iconBtn('copy','复制完整指纹','fp:'+k.id)}</div>`;
}
function results() {
  const match = (...terms)=>terms.join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const related = (i,...terms)=>match(names[i],ids[i]+'@example.com',...terms);
  let heads,rows;
  if(page==='members') {
    heads=['成员','角色','有效密钥','在线会话','状态','操作'];
    rows=people.flatMap((p,i)=>related(i,roles[p.role])?[[person(i),roles[p.role],keys.filter(k=>k.owner===i && allowed(k)).length,
      sessions.filter(s=>findKey(s.keyId).owner===i).length,p.disabled?badge('revoked','已禁用'):badge('active','正常'),
      i===user?'当前用户':p.role===0?'管理员':`<button class="link" data-act="member:${i}">管理</button>`]]:[]);
  } else if(page==='grants') {
    heads=['成员','角色',...projects,'操作'];
    rows=people.flatMap((p,i)=>related(i,roles[p.role],grantSummary(i))?[[person(i),roles[p.role],
      ...projects.map((_,j)=>permissionBadge(level(i,j))),
      p.disabled?'已禁用':i===user?'当前用户':`<button class="link" data-act="grant:${i}">分配权限</button>`
    ]]:[]);
  } else if(page==='sessions') {
    heads=['成员','设备名称','客户端','连接时间','状态','操作'];
    rows=sessions.flatMap(s=>{
      const k=findKey(s.keyId);
      return related(k.owner,k.name,s.client,'#'+s.id)?[[person(k.owner),esc(k.name),s.client+' · #'+s.id,s.time,badge('active','在线'),
        `<button class="danger link" data-act="end:${s.id}">断开</button>`]]:[];
    });
  } else if(page==='audit') {
    heads=['时间','操作人','事件','对象'];
    rows=events.filter(e=>related(e.actor,e.action,e.target,e.time)).map(e=>[e.time,person(e.actor),e.action,esc(e.target)]);
  } else {
    heads=['成员','设备名称','公钥指纹','状态','申请时间','操作'];
    rows=keys.filter(k=>(page==='keys'||k.owner===user)&&(tab==='all'||k.state===tab)&&
      (!filter||roles[people[k.owner].role]===filter)&&related(k.owner,k.name,k.fp,'ED25519')).map(k=>[
      person(k.owner),`<div class="device">${icon(/PC|mini|工作站|iMac/i.test(k.name)?'monitor':'laptop')}<div><strong>${esc(k.name)}</strong><small>ED25519</small></div></div>`,
      fingerprintRow(k),badge(k.state),k.time,
      `<button class="link" data-act="key:${k.id}">${k.state==='pending'&&admin()&&k.owner!==user?'审批':'详情'}</button>`
    ]);
  }
  const size=8, last=Math.max(1,Math.ceil(rows.length/size));
  pager=Math.min(pager,last);
  const button=(p,label)=>`<button aria-label="第 ${p} 页" class="${pager===p?'current':''}" data-act="page:${p}" ${p<1||p>last?'disabled':''}>${label}</button>`;
  $('#results').innerHTML=`<div class="scroll"><table><thead><tr>${heads.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>
    ${rows.slice((pager-1)*size,pager*size).map(row=>`<tr>${row.map((cell,i)=>`<td data-label="${heads[i]}">${cell}</td>`).join('')}</tr>`).join('')}
  </tbody></table></div>
  ${rows.length?'':`<div class="empty">${icon('inbox')}暂无匹配记录<button class="link" data-act="clear">清除筛选</button></div>`}
  <footer>共 ${rows.length} 条记录 <div>${button(pager-1,icon('chevron-left'))}${Array.from({length:last},(_,i)=>button(i+1,i+1)).join('')}${button(pager+1,icon('chevron-right'))}</div></footer>`;
  lucide.createIcons();
}

function command() {
  const prefix=client==='Codex'?'codex mcp add':'claude mcp add --transport stdio';
  return prefix+' open-design -- ssh -T -o BatchMode=yes od-device-'+device+' mcp';
}
function permissionBadge(n) {
  return badge(['revoked','read','active'][n],accessPolicy.levels[n]);
}
function disconnectOwner(i) {
  const count=sessions.length;
  sessions=sessions.filter(s=>findKey(s.keyId).owner!==i);
  return count-sessions.length;
}
function editGrants(i) {
  const p=people[i];
  if(!admin()||i===user||p.disabled)return;
  const choices=accessPolicy.levels.slice(0,p.role===2?2:3).map((label,j)=>[j,label]);
  const connected=sessions.filter(s=>findKey(s.keyId).owner===i).length;
  show('分配项目权限',`${person(i)}<p class="hint">${roles[p.role]} · 权限变更将断开该成员的 ${connected} 个会话</p>
    ${projects.map((project,j)=>`<label class="grant-row">${project}<select name="g${j}">${options(choices,level(i,j))}</select></label>`).join('')}`,
    save('保存权限'),data=>{
      const next=projects.map((_,j)=>Number(data.get('g'+j)));
      if(next.some(v=>!choices.some(([id])=>id===v)))throw Error('无效的权限范围');
      const edits=projects.flatMap((name,j)=>next[j]===p.grants[j]?[]:[
        name+' '+accessPolicy.levels[p.grants[j]]+' → '+accessPolicy.levels[next[j]]
      ]);
      if(!edits.length)return panel.close();
      p.grants=next;
      const closed=disconnectOwner(i);
      log('变更项目权限',p.name+' / '+edits.join('，')+' / 断开 '+closed+' 个会话');
      done('权限已更新，已断开 '+closed+' 个会话');
    });
}
function mySession(id) {
  return sessions.find(s=>s.id===id&&owned().some(k=>k.id===s.keyId));
}
function simulateTool(id) {
  const session=mySession(id);
  if(!session)return toast('会话已失效');
  const tools=[...Object.keys(accessPolicy.tools),'start_run','delete_project'];
  show('模拟 MCP 请求',`<p class="hint">${session.client} · 会话 #${id} · 仅做本地权限判断</p>
    <label>目标项目<select name="project">${options(projects.map((v,j)=>[j,v]),0)}</select></label>
    <label>工具<select name="tool">${options(tools.map(t=>[t,t]),'get_file')}</select></label>
    <output id="decision" aria-live="polite"></output>`,save('检查权限'),data=>{
      if(!mySession(id))throw Error('会话已失效，请重新连接');
      const project=Number(data.get('project')),tool=data.get('tool');
      const denied=accessPolicy.check(people[user],project,tool);
      const result=denied?'拒绝 · '+denied:'允许 · '+projects[project]+' / '+tool;
      $('#decision').textContent=result;
      $('#decision').className=denied?'blocked':'passed';
      log(denied?'模拟拒绝':'模拟允许','#'+id+' / '+projects[project]+' / '+tool+(denied?' / '+denied:''));
    });
  panel.querySelector('form').onchange=()=>{ $('#decision').textContent=''; };
}
function endSession(id) {
  const s=sessions.find(s=>s.id===id);
  if(!s||(!admin()&&!mySession(id)))return;
  const key=findKey(s.keyId);
  confirmAction('断开会话',`确认断开 ${names[key.owner]} 的 ${s.client} 会话 #${id}？同一设备的其他会话不受影响。`,'断开',()=>{
    sessions=sessions.filter(session=>session.id!==id);
    log('断开会话',names[key.owner]+' / '+key.name+' / #'+id);done('会话已断开');
  });
}
function configuration() {
  const valid=owned();
  if(!valid.length) return `<div class="empty">${icon('key-round')}暂无已授权的设备<button data-act="go:mine">我的密钥</button></div>`;
  if(!valid.some(k=>k.id===device)) device=valid[0].id;
  const connections=sessions.filter(s=>s.keyId===device);
  return `<section class="config">
    <div class="config-grid"><div>
    <div class="fields"><label>授权设备<select id="device">${options(valid.map(k=>[k.id,k.name+' · '+k.fp.slice(-7)]),device)}</select></label>
    <label>开发工具<select id="client">${options(['Claude Code','Codex'].map(c=>[c,c]),client)}</select></label></div>
    <h2>注册命令预览</h2>
    <pre><code>${command()}</code>${iconBtn('copy','复制命令模板','copy')}</pre>
    <p class="hint">演示模板 · SSH 别名 od-device-${device} 尚未配置，未连接真实服务器。</p>
    <button class="primary" data-act="test">${icon('plug-zap')}模拟连接</button></div>
    <div class="scope"><h2>项目访问范围</h2>${person(user)}
    ${projects.map((p,j)=>`<div class="scope-row"><span>${icon('folder')}${p}</span>${permissionBadge(level(user,j))}</div>`).join('')}
    <small>${roles[people[user].role]} · 个人客户端模型</small></div></div>
    <h2>设备会话 <span class="count">${connections.length}</span></h2>
    ${connections.length?connections.map(s=>`<div class="connection"><span>${icon('terminal')}${s.client} · #${s.id}</span>
      <span class="hint">${s.time}</span><div>
      <button class="link" data-act="simulate:${s.id}">模拟请求</button>
      <button class="danger link" data-act="end:${s.id}">断开</button></div></div>`).join(''):'<p class="hint">此设备暂无在线会话</p>'}</section>`;
}
function show(title,body,buttons='',submit) {
  panel.innerHTML=`<form><div class="dialog-title"><h2 id="heading">${title}</h2>${iconBtn('x','关闭','close')}</div>
    <div class="body">${body}<div class="error" role="alert"></div></div><div class="bottom">
      <button type="button" data-act="close">${buttons?'取消':'关闭'}</button>${buttons}</div></form>`;
  panel.querySelector('form').onsubmit=async e=>{
    e.preventDefault();
    const form=e.target;
    if(!submit||form.dataset.busy) return;
    form.dataset.busy='true';
    try { await submit(new FormData(form),e.submitter?.value); }
    catch(err) { form.querySelector('.error').textContent=err.message; }
    finally { delete form.dataset.busy; }
  };
  lucide.createIcons();
  if(!panel.open)panel.showModal();
}
const save = (label,style='primary')=>`<button type="submit" class="${style}">${label}</button>`;
function toast(message) {
  clearTimeout(notice);
  $('#toast').textContent=message; $('#toast').hidden=false;
  notice=setTimeout(()=>$('#toast').hidden=true,2600);
}
function done(message) {
  panel.close(); render(); toast(message);
}
function confirmAction(title,text,label,action) {
  show(title,`<p>${esc(text)}</p>`,save(label,'red'),action);
}
async function copyText(str) {
  try {await navigator.clipboard.writeText(str); toast('已复制');}
  catch {show('复制内容',`<textarea readonly>${esc(str)}</textarea>`);panel.querySelector('textarea').select();}
}
async function parseKey(raw) {
  const line=raw.trim();
  if(/PRIVATE KEY/i.test(line))throw Error('检测到私钥，请勿粘贴或上传私钥');
  const parsed=/^ssh-ed25519[ \t]+([A-Za-z0-9+/]{68})(?:[ \t]+[^\r\n]*)?$/.exec(line);
  if(!parsed)throw Error('请输入单行 OpenSSH Ed25519 公钥');
  const bytes=Uint8Array.from(atob(parsed[1]),c=>c.charCodeAt(0));
  const view=new DataView(bytes.buffer);
  if(view.getUint32(0)!==11||new TextDecoder().decode(bytes.slice(4,15))!=='ssh-ed25519'||view.getUint32(15)!==32)
    throw Error('公钥结构无效');
  return fingerprint(bytes);
}
function addKey() {
  show('添加 SSH 公钥',`${person(user)}
    <label>设备名称<input name="name" required maxlength="40" placeholder="例如 MacBook Pro"></label>
    <label>SSH 公钥<textarea name="key" required maxlength="4096" placeholder="ssh-ed25519 AAAA…"></textarea></label>
    <div class="upload"><label class="file">${icon('upload')}选择 .pub 文件<input type="file" accept=".pub"></label>
      <button type="button" class="link" data-act="sample">填入演示公钥</button></div>
    <small>仅接受 Ed25519 公钥。请勿上传私钥。</small>`,save('提交审批'),async data=>{
      const name=data.get('name').trim();
      if(!name)throw Error('设备名称不能为空');
      const fp=await parseKey(data.get('key'));
      if(!panel.open)return;
      if(keys.some(k=>k.fp===fp))throw Error('该公钥已登记，请使用新的公钥');
      keys.unshift({owner:user,id:keys.length+1,fp,name,state:'pending',time:ago(0)});
      log('提交公钥',name); tab='all';pager=1;query='';filter='';
      done('公钥已提交，等待其他管理员审批');
    });
  const file=panel.querySelector('[type=file]');
  file.onchange=async()=>{
    const f=file.files[0], msg=panel.querySelector('.error'), area=panel.querySelector('textarea');
    if(!f)return;
    area.value='';msg.textContent='';
    if(!/\.pub$/i.test(f.name)||f.size>4096)return msg.textContent='请选择 4 KB 以内的 .pub 文件';
    try {const raw=await f.text();await parseKey(raw);area.value=raw.trim();}
    catch(e){msg.textContent=e.message;}
  };
}
function inspect(k) {
  const review=admin()&&user!==k.owner&&k.state==='pending';
  const canRevoke=allowed(k)||k.state==='pending'&&!review;
  const body=`${person(k.owner)}<dl><dt>设备名称</dt><dd>${esc(k.name)}</dd>
    <dt>密钥类型</dt><dd>ED25519</dd><dt>公钥指纹</dt><dd><code>${k.fp}</code></dd>
    <dt>提交时间</dt><dd>${k.time}</dd><dt>成员角色</dt><dd>${roles[people[k.owner].role]}</dd>
    <dt>项目范围</dt><dd>${grantSummary(k.owner)}</dd>
    <dt>状态</dt><dd>${badge(k.state)}</dd>
    ${k.reviewer!=null?`<dt>审批人</dt><dd>${names[k.reviewer]} · ${k.reviewed}</dd>`:''}
    ${k.reason?`<dt>审批意见</dt><dd>${esc(k.reason)}</dd>`:''}</dl>`;
  show(review?'审批公钥':'公钥详情',body+(review?'<label>审批意见<textarea name="reason" maxlength="120" placeholder="拒绝时必填"></textarea></label>':''),
    review?'<button class="danger" value="reject">拒绝</button>'+save('批准授权'):canRevoke?`<button type="button" class="red" data-act="revoke:${k.id}">${allowed(k)?'撤销授权':'撤回申请'}</button>`:'',
    (data,action)=>{
      if(!review)return;
      const reject=action==='reject',reason=data.get('reason').trim();
      if(reject&&!reason)throw Error('请填写拒绝原因');
      k.state=reject?'rejected':'active'; k.reason=reason;
      k.reviewer=user; k.reviewed=ago(0);
      log(reject?'拒绝申请':'批准公钥',names[k.owner]+' / '+k.name+(reason?' · '+reason:''));
      done(reject?'申请已拒绝':'已批准授权');
    });
}
function revoke(k) {
  k.state='revoked';
  sessions=sessions.filter(s=>s.keyId!==k.id);
}
function manage(i) {
  const p=people[i];
  show('成员权限',`${person(i)}<label>访问角色<select name="role">${options([[1,roles[1]],[2,roles[2]]],p.role)}</select></label>
    <p class="hint">变更角色将断开该成员的所有会话。降为查看者后，原有编辑权限需重新分配。</p>`,
   `<button type="button" data-act="disable:${i}" class="danger">${p.disabled?'恢复成员':'禁用成员'}</button>`+save('保存'),
    data=>{
      const next=Number(data.get('role'));
      if(next!==p.role) {
        p.role=next;
        if(next===2)p.grants=p.grants.map(n=>Math.min(1,n));
        const closed=disconnectOwner(i);
        log('调整角色',p.name+' · '+roles[next]+' / 断开 '+closed+' 个会话');
      }
      done('成员权限已保存');
    });
}
panel.addEventListener('close',()=>{ if(!panel.open)panel.replaceChildren(); });
document.addEventListener('input',e=>{
  if(e.target.name==='key' && /PRIVATE KEY/i.test(e.target.value)){
    e.target.value='';
    panel.querySelector('.error').textContent='已清除疑似私钥内容，请只提供公钥';
  }
  if(e.target.id==='search'){query=e.target.value;pager=1;results();}
});
document.addEventListener('change',e=>{
  if(e.target.id==='client'){client=e.target.value;render();}
  if(e.target.id==='device'){device=Number(e.target.value);render();}
});
document.addEventListener('click',e=>{
  const control=e.target.closest('[data-act]');
  if(!control)return;
  const [act,val]=control.dataset.act.split(':'), k=findKey(val), i=Number(val);
  switch(act) {
    case 'menu':document.body.classList.toggle('menu');break;
    case 'go':go(val);break;
    case 'clear':go(page);break;
    case 'close':panel.close();break;
    case 'reset':confirmAction('重置演示数据','本次演示的所有更改将被清除。','重置',()=>{panel.close();reset();});break;
    case 'switch':
      show('切换演示身份',`<label>团队成员<select name="user">${options(people.flatMap((p,i)=>p.disabled?[]:[[i,p.name+' · '+roles[p.role]]]),user)}</select></label>`,
        save('切换'),data=>{user=Number(data.get('user'));panel.close();go(admin()?'keys':'mine');});break;
    case 'stat':
      if(val==='sessions'){go(val);break;}
      query=''; filter='';
    case 'tab':tab=val;pager=1;render();break;
    case 'page':pager=i;results();break;
    case 'filter':
      show('筛选密钥',`<label>成员角色<select name="role">${options([['','全部角色'],...roles.map(r=>[r,r])],filter)}</select></label>`,
      save('应用筛选'),data=>{filter=data.get('role');pager=1;panel.close();render();});break;
    case 'fp':copyText(k.fp);break;
    case 'add':addKey();break;
    case 'sample':{
      const bytes=new Uint8Array(51);
      bytes[3]=11;bytes.set(new TextEncoder().encode('ssh-ed25519'),4);bytes[18]=32;
      crypto.getRandomValues(bytes.subarray(19));
      panel.querySelector('textarea').value='ssh-ed25519 '+encode(bytes)+' demo';
      panel.querySelector('.error').textContent='';
      break;
    }
    case 'key':inspect(k);break;
    case 'revoke':{
      const pending=k.state==='pending';
      confirmAction(pending?'撤回申请':'撤销授权',pending?`撤回 ${k.name} 的公钥申请？`:`将撤销 ${k.name} 的访问权限并断开关联会话。`,'确认',()=>{
        revoke(k);log(pending?'撤回申请':'撤销公钥',names[k.owner]+' / '+k.name);done('授权记录已更新');
      });break;
    }
    case 'member':manage(i);break;
    case 'disable':{
      const p=people[i];
      confirmAction(p.disabled?'恢复成员':'禁用成员',p.disabled?`恢复 ${p.name} 的成员身份，公钥及项目权限均需重新申请。`:
        `将撤销 ${p.name} 的全部有效公钥、申请和项目权限，并断开所有会话。`,'确认',()=>{
        if(!p.disabled) {
          keys.filter(key=>key.owner===i&&['pending','active'].includes(key.state)).forEach(revoke);
          p.grants.fill(0);
        }
        p.disabled=!p.disabled;log(p.disabled?'禁用成员':'恢复成员',p.name);done('成员状态已更新');
      });break;
    }
    case 'end':endSession(i);break;
    case 'grant':editGrants(i);break;
    case 'simulate':simulateTool(i);break;
    case 'copy':copyText(command());break;
    case 'test':
      if(!owned().some(k=>k.id===device))return;
      sessions.unshift({id:++sequence,keyId:device,client,time:ago(0)});
      log('模拟连接',client+' / '+findKey(device).name+' / #'+sequence);
      render();toast('已建立模拟会话 #'+sequence);break;
  }
});
reset().catch(err=>{ $('#shell').textContent='原型初始化失败 · '+err.message; });
