import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../../../web/team.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('function previewControls('),source.indexOf('function bindPageToolbar('));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup({role='admin',level=2,enabled=true}={}){
  const calls=[],forms=[],links=[];
  class Element{
    constructor(tag){this.tag=tag;this.children=[];this.value='';this.options=[];this.isConnected=true;}
    set innerHTML(value){
      this.html=value;
      if(this.tag==='section')this.nodes={select:[new Element('select'),new Element('select')],status:new Element('span'),open:new Element('button'),home:new Element('button'),copy:new Element('button'),copydoc:new Element('button'),dev:new Element('button'),activate:new Element('button')};
      if(this.tag==='select'){this.options=[...value.matchAll(/value="([^"]+)"/g)].map(m=>m[1]);this.value=this.options[0]||'';}
    }
    querySelector(selector){return selector==='select'?this.nodes.select[0]:selector==='[role=status]'?this.nodes.status:this.nodes[selector.slice(9)];}
    querySelectorAll(){return this.nodes.select;}
    append(node){this.children.push(node);if(this.tag==='select'&&!this.value)this.value=node.value;}
    replaceChildren(){this.children=[];this.value='';}
    submit(){forms.push({method:this.method,action:this.action,target:this.target,rel:this.rel,ticket:this.children[0].value});}
    remove(){}
  }
  const document={createElement:tag=>new Element(tag),body:new Element('body')};
  const project={id:'p1',level},data={settings:{previewOrigin:'https://preview.example',previewProject:enabled?'p1':'other'},me:{role}};
  const api=async(action,body)=>{
    calls.push({action,body});
    if(action==='previewlist')return {active:'a',versions:[{version:'new',digest:'b'},{version:'old',digest:'a'}]};
    if(action==='previewmanifest')return {manifest:{routes:{'page.html':'route'},files:[{path:'static/DEV-01.html'}]}};
    if(action==='previewlaunch')return {url:'https://preview.example/launch',ticket:'short-lived'};
    if(action==='previewactivate')return {active:body.digest};
  };
  const opts=(items,selected)=>items.sort((a,b)=>a[0]===selected?-1:b[0]===selected?1:0).map(([v])=>`<option value="${v}"></option>`).join('');
  const context=vm.createContext({document,data,api,opts,isAdmin:()=>role==='admin',location:{href:'https://admin.example/',origin:'https://admin.example'},URL,URLSearchParams,navigator:{clipboard:{writeText:async value=>links.push(value)}},confirm:()=>true});
  vm.runInContext(code,context);
  return {root:context.previewControls(project,'page.html'),calls,forms,links};
}
test('团队入口限制项目，成员可打开所选版本及同版资料',async()=>{
  const disabled=setup({enabled:false});assert.equal(disabled.calls.length,0);
  const {root,calls,forms}=setup({role:'viewer',level:1});await tick();await tick();
  assert.equal(root.nodes.activate.hidden,true);
  await root.nodes.open.onclick();await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find(c=>c.action==='previewlaunch').body)),{project:'p1',digest:'a',file:'page.html'});
  assert.deepEqual(forms[0],{method:'post',action:'https://preview.example/launch',target:'_blank',rel:'noopener noreferrer',ticket:'short-lived'});
  await root.nodes.dev.onclick();await tick();assert.equal(calls.filter(c=>c.action==='previewlaunch')[1].body.file,'DEV-01.html');
  root.setPreviewPath('missing.html');assert.equal(root.nodes.open.disabled,true);
  assert.equal(root.nodes.copy.disabled,true);assert.match(root.nodes.status.textContent,/该版本没有此页/);
  root.setPreviewPath('M07业务模块/报警.html','page.html');assert.equal(root.nodes.open.disabled,false);
  await root.nodes.open.onclick();assert.equal(calls.filter(c=>c.action==='previewlaunch').at(-1).body.file,'page.html');
  root.setPreviewPath('missing.html');await root.nodes.open.onclick();await tick();assert.match(root.nodes.status.textContent,/没有页面/);
});
test('管理员确认候选使用旧基线摘要；普通成员不可确认',async()=>{
  const {root,calls}=setup();await tick();await tick();
  assert.equal(root.nodes.activate.hidden,false);
  root.nodes.select[0].value='b';await root.nodes.select[0].onchange();
  await root.nodes.activate.onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find(c=>c.action==='previewactivate').body)),{project:'p1',digest:'b',expected:'a'});
  assert.equal(setup({role:'viewer'}).root.nodes.activate.hidden,true);
  assert.equal(setup({level:1}).root.nodes.activate.hidden,true);
});

test('复制固定链接不申请票据，页面与开发资料绑定当前所选版本',async()=>{
  const {root,calls,forms,links}=setup({role:'editor',level:1});
  await tick();await tick();
  await root.nodes.copy.onclick();
  await root.nodes.copydoc.onclick();
  assert.deepEqual(links,['https://admin.example/#preview=p1&digest=a&file=page.html',
    'https://admin.example/#preview=p1&digest=a&file=DEV-01.html']);
  root.setPreviewPath('missing.html');await root.nodes.copy.onclick();
  assert.equal(links.length,2);
  assert.equal(forms.length,0);
  assert(!calls.some(r=>r.action==='previewlaunch'));
});

function fullscreenFixture(){
  const classes=new Set(['full-preview']);
  let button,cancel,restored=0,exits=0;
  const form={isConnected:true,classList:{contains:k=>classes.has(k),remove:k=>classes.delete(k)},append:b=>{button=b;}};
  const panel={open:true,querySelector:selector=>selector==='form.full-preview > .exit-preview'&&classes.has('full-preview')?button:null,
    addEventListener:(type,handler)=>{if(type==='cancel')cancel=handler;}};
  const document={fullscreenElement:null,createElement:()=>({click(){this.onclick();}}),exitFullscreen:async()=>{exits++;}};
  const ctx=vm.createContext({panel,document,icon:()=>''});
  vm.runInContext(source.slice(source.indexOf('function cancelFullPreview('),source.indexOf("panel.addEventListener('close'"))+
    source.slice(source.indexOf('function bindFullPreviewExit('),source.indexOf('function teamPreviewMenu(')),ctx);
  const mount=()=>ctx.bindFullPreviewExit(form,()=>restored++);
  return {form,document,mount,counts:()=>[restored,exits],escape(){
    const event=new Event('cancel',{cancelable:true});
    Object.defineProperty(event,'currentTarget',{value:panel});
    cancel(event);return event.defaultPrevented;
  }};
}
test('全屏切页后焦点丢失，第一次 Esc 只退出全屏，第二次交给原对话框',()=>{
  const f=fullscreenFixture();
  f.mount();f.mount();
  assert.equal(f.escape(),true);
  assert.deepEqual(f.counts(),[1,0]);
  assert.equal(f.escape(),false);
});
test('模拟原生全屏事件，切页保持容器，浏览器确认退出后仅恢复一次',()=>{
  const f=fullscreenFixture();
  f.mount();
  f.document.fullscreenElement=f.form;
  f.form.onfullscreenchange();
  const exit=f.mount();
  exit.click();
  assert.deepEqual(f.counts(),[0,1]);
  f.document.fullscreenElement=null;
  f.form.onfullscreenchange();f.form.onfullscreenchange();
  assert.deepEqual(f.counts(),[1,1]);
});
