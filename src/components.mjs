import {pageBytes} from './page-limits.mjs';
import {parse} from 'parse5';
import {z} from 'zod';
import {check,hash,secret} from './store.mjs';

export const componentFields={
  component:z.string().regex(/^[\p{L}\p{N}_-]{1,64}$/u),
  version:z.string().regex(/^[a-f0-9]{64}$/),
  lease:z.string().length(43),
  action:z.enum(['acquire','renew','release'])
};
const containers=new Set(['article','aside','div','footer','header','main','nav','section']);
const htmlNS='http://www.w3.org/1999/xhtml';

// Keep the original bytes outside the editable region, including whitespace and inline resources.
export function regions(html){
  if(!/data-od-component/i.test(html))return [];
  check(Buffer.byteLength(html)<=pageBytes,413,'协作页不能超过 8 MiB');
  let duplicate=false;
  const root=parse(html,{sourceCodeLocationInfo:true,onParseError:e=>{
    if(e.code==='duplicate-attribute')duplicate=true;
  }});
  const stack=[root],found=[],names=new Set();
  while(stack.length){
    const node=stack.pop();
    if(node.childNodes)for(const child of node.childNodes)stack.push(child);
    const attr=node.attrs?.find(a=>a.name==='data-od-component');
    if(!attr)continue;
    const name=attr.value,loc=node.sourceCodeLocation;
    check(componentFields.component.safeParse(name).success,422,'组件名称仅允许 1–64 个字母、数字、汉字、横线或下划线');
    check(node.namespaceURI===htmlNS&&containers.has(node.tagName)&&loc?.startTag&&loc.endTag,422,'组件必须使用有明确闭合标签的 HTML 容器');
    check(!names.has(name),422,'组件名重复：'+name);
    check(found.length<128,422,'单页最多 128 个组件');
    names.add(name);
    const start=loc.startTag.endOffset,end=loc.endTag.startOffset;
    const from=loc.startOffset,to=loc.endOffset;
    found.push({name,start,end,from,to,shell:hash(html.slice(from,start)+html.slice(end,to)),version:hash(html.slice(from,to))});
  }
  check(!duplicate||!found.length,422,'请先修正重复的 HTML 属性');
  found.sort((a,b)=>a.start-b.start);
  for(let i=1;i<found.length;i++)check(found[i-1].end<found[i].start,422,'组件不能嵌套或重叠');
  return found;
}
export function region(list,name){
  const item=list.find(c=>c.name===name);
  check(item,409,'组件不存在或已改名，请重新读取页面');
  return item;
}
export function replaceRegion(html,{component,content,version}){
  const before=regions(html),item=region(before,component);
  check(item.version===version,409,'该组件已被修改，请读取最新版本后合并');
  const text=html.slice(0,item.start)+content+html.slice(item.end);
  const after=regions(text);
  check(after.length===before.length,422,'不能在组件内部增加或删除组件边界');
  const delta=text.length-html.length;
  for(const [i,c] of before.entries()){
    const next=after[i],shift=c.start>item.start?delta:0;
    check(next.name===c.name&&next.start===c.start+shift&&
      next.end===c.end+(c===item?delta:shift)&&(c===item||next.version===c.version),
      422,'修改越过了组件边界，请检查闭合标签');
  }
  return {text,version:after.find(c=>c.name===component).version};
}

// Single gateway process. Expiration, revoked access and closed MCP channels invalidate a lease.
export function componentLocks(store,now=Date.now){
  const active=new Map();
  const key=(file,name)=>file+'#'+name;
  function prune(){
    for(const [id,lock] of active){
      let valid=false;
      try{valid=lock.until>now()&&lock.alive()&&store.level(lock.uid,lock.project)===2;}
      catch{valid=false;}
      if(!valid)active.delete(id);
    }
  }
  function describe(file,name){
    const lock=active.get(key(file,name));
    return lock?{holder:store.member(lock.uid).name,until:lock.until}:null;
  }
  function forFile(file){
    prune();
    return [...active.entries()].filter(([k])=>k.startsWith(file+'#')).map(([k,lock])=>({
      component:k.slice(file.length+1),holder:store.member(lock.uid).name,until:lock.until}));
  }
  function assertUnlocked(file){
    check(!forFile(file).length,423,'页面含已锁定的组件，请先释放锁');
  }
  function change(file,uid,args,alive){
    const {component,project,action,lease}=args;
    prune();
    const id=key(file,component),lock=active.get(id);
    if(action==='acquire'){
      check(!lock,423,'组件已被锁定');
      check([...active.values()].filter(l=>l.uid===uid).length<12,429,'同时锁定的组件过多');
      active.set(id,{uid,project,alive,lease:secret(),until:now()+120000});
    }else{
      check(lock&&lock.uid===uid&&lease===lock.lease,409,'锁已失效或不属于当前编辑者');
      if(action==='release'){active.delete(id);return {released:true};}
      check(action==='renew',400,'不支持的锁操作');
      lock.until=now()+120000;
    }
    const current=active.get(id);
    return {lease:current.lease,until:current.until};
  }
  function assertWrite(file,uid,name,lease){
    prune();
    if(!name){
      check(![...active.keys()].some(k=>k.startsWith(file+'#')),423,'页面含已锁定的组件，不能整页覆盖');
      return;
    }
    const lock=active.get(key(file,name));
    if(lease)check(lock&&lock.uid===uid&&lock.lease===lease,409,'编辑锁已过期，请重新读取');
    if(lock)check(lock.uid===uid&&lock.lease===lease,423,'该组件已锁定，请稍后重试');
  }
  return {prune,describe,forFile,assertUnlocked,change,assertWrite};
}
