import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const src=readFileSync(new URL('../../../web/team.js',import.meta.url),'utf8');
const section=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
function fixture(){
  let listen;
  const calls=[],messages=[],documentContent=[];
  const ctx=vm.createContext({
    data:{settings:{previewOrigin:'https://preview.example',previewProject:'sam'}},
    location:{hostname:'console.example'},URL,crypto:{randomUUID},
    setTimeout:()=>1,clearTimeout:()=>{},toast:()=>{},
    window:{addEventListener:(type,cb)=>{listen=cb;}},
    panel:{open:true,close(){this.open=false;}},status:{},working:Object.assign(()=>{},{change(){}}),
    project:'sam',editable:true,first:'a.html',frame:{isConnected:true,contentWindow:{},setAttribute(){},removeAttribute(){}},
    api:(action,body)=>new Promise((resolve,reject)=>calls.push({action,body,resolve,reject})),
    send:value=>messages.push(value)
  });
  vm.runInContext(section('const embeddedPages=new Map();','function componentEditor(')+
    section('  let activePath=first,embedEpoch=0','  const working=')+
    section('  const versions=new Map(),stamp=','  function ready(event)')+
    '\nport={postMessage:send};',ctx);
  function deliver(url,source=ctx.frame.contentWindow){
    const id=[...new URL(url).searchParams.values()][0];
    listen({origin:'null',source,data:{kind:'od-embed-ready',id},ports:[{postMessage:b=>documentContent.push(b),close(){}}]});
  }
  return {ctx,calls,messages,deliver,documentContent};
}
const tick=()=>new Promise(res=>setImmediate(res));
test('团队编辑器只交付最后一次保存的正文，错误来源、重复拉取及迟到响应无效',async()=>{
  const {ctx,calls,deliver,documentContent}=fixture();
  for(const version of ['v1','v2'])ctx.showSavedDesign(ctx.frame,'sam','a.html','<script>'+version+'</script>',version);
  calls[1].resolve({content:'<script>v2</script>',version:'v2'});await tick();
  const u=ctx.frame.src;
  calls[0].resolve({content:'<script>v1</script>',version:'v1'});await tick();
  assert.equal(ctx.frame.src,u);
  deliver(u,{});assert.equal(documentContent.length,0);
  deliver(u);deliver(u);assert.deepEqual(documentContent,['<script>v2</script>']);
});
test('Studio 连续切换 A-B-A 丢弃旧响应，成功保存才通知正确页面',async()=>{
  const {ctx,calls,messages,deliver,documentContent}=fixture();
  const path='a.html';
  const old=ctx.handle('embed',{path});
  await ctx.handle('previewpath',{path:'b.html'});
  await ctx.handle('previewpath',{path});
  calls[0].resolve({content:'old',version:'1'});assert.equal(await old,null);
  const before=ctx.handle('embed',{path});
  calls[1].resolve({content:'ok',version:'2'});const url=await before;
  const save=ctx.handle('save',{path,content:'new',createOnly:true});
  calls[2].resolve({version:'3'});await save;
  assert.equal(messages.length,1);assert.equal(messages[0].path,path);
  deliver(url,{parent:{parent:ctx.frame.contentWindow}});assert.equal(documentContent.length,0);
  const after=ctx.handle('embed',{path});
  calls[3].resolve({content:'new',version:'3'});const current=await after;
  const failed=ctx.handle('save',{path,content:'bad'});
  calls[4].reject(Error('failed'));await assert.rejects(failed,/failed/);
  assert.equal(messages.length,1);
  deliver(current,{parent:{parent:ctx.frame.contentWindow}});assert.deepEqual(documentContent,['new']);
});
test('查看权撤销后关闭预览且不向框架发送正文',async()=>{
  const {ctx,calls,documentContent}=fixture();
  ctx.showSavedDesign(ctx.frame,'sam','a.html','<script>1</script>','v1');
  calls[0].reject(Object.assign(Error(),{status:403}));await tick();
  assert.equal(ctx.panel.open,false);assert.equal(documentContent.length,0);
});
