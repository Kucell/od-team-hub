import {check} from './store.mjs';
import {safePath,sanitizeContent,wrapUntrusted,UNTRUSTED_NOTICE} from './file-ops.mjs';

export const defaultBudget=200000;
export const scopes=['none','current','module','project'];
const maxBytes=480000;
const isText=file=>{try{safePath(file,{kind:'text'});return true;}catch{return false;}};

// Read-only prompt assembly from the daemon working tree. Never writes, never
// touches the serialized write queue, and never uses published preview bundles.
export async function buildProjectContext({project,scope='none',path='',query='',budget=defaultBudget,list,read,guard,search,catalog,statsOnly=false}={}){
  check(scopes.includes(scope),400,'装配范围无效');
  check(Number.isInteger(budget)&&budget>=1000&&budget<=400000,400,'装配预算需为 1000–400000 字符');
  const q=typeof query==='string'?query.trim().slice(0,200):'';
  const empty={scope,manifest:[],pages:[],bytes:0,estimatedTokens:0,truncated:false,text:''};
  if(scope==='none')return empty;
  if(path)check(isText(path),400,'仅支持设计文本文件');
  if(scope==='current')check(path,400,'当前页装配需要 path');
  const files=(await list()||[]).filter(f=>isText(f.path||f.name));
  let pages=[];
  try{({pages=[]}=await catalog?.(files.map(f=>f.path||f.name))||{});}catch{}
  const pageOf=new Map(pages.map(p=>[p.path,p]));
  const manifest=files.map(f=>{
    const p=f.path||f.name,page=pageOf.get(p);
    return {path:p,bytes:f.size??null,...(page?{pageId:page.pageId,capabilityId:page.capabilityId,title:page.title}:{})};
  });
  let candidates=[];
  if(scope==='current')candidates=manifest.filter(m=>m.path===path);
  else if(scope==='module'){
    const dir=path.includes('/')?path.slice(0,path.lastIndexOf('/')):q;
    candidates=manifest.filter(m=>!dir||dir==='.'||m.path===dir||m.path.startsWith(dir+'/'));
  }else{
    const hits=new Set(q?await search(q).catch(()=>[]):[]);
    const score=m=>{
      let s=hits.has(m.path)?2:0;
      if(q&&(m.path.toLowerCase().includes(q.toLowerCase())||(m.title&&String(m.title).includes(q))))s+=1;
      return s;
    };
    candidates=manifest.map(m=>({m,s:score(m)})).sort((a,b)=>b.s-a.s||a.m.path.localeCompare(b.m.path)).map(x=>x.m).slice(0,40);
  }
  const selected=candidates.slice(0,scope==='project'?Math.min(12,candidates.length):scope==='module'?Math.min(24,candidates.length):1);
  if(statsOnly){
    const bytes=candidates.reduce((n,m)=>n+(m.bytes??0),0);
    const est=Math.min(bytes,Math.max(budget,0));
    return {scope,manifest,pages:[],bytes,estimatedTokens:Math.ceil(Math.min(bytes,budget)/4),truncated:candidates.length>selected.length,planned:selected.length,total:candidates.length,text:''};
  }
  const slots=[];
  let chars=0,bytes=0,truncated=candidates.length>selected.length;
  let index=0;
  async function worker(){
    while(index<selected.length){
      const slot=index++,item=selected[slot];
      let content='';
      try{
        await guard?.(item.path);
        content=await read(item.path);
      }catch{truncated=true;continue;}
      if(typeof content!=='string')continue;
      const safe=sanitizeContent(content);
      const remaining=Math.min(budget-chars,maxBytes-bytes-200);
      if(remaining<=0){truncated=true;continue;}
      const suffix='\n…（内容已截断）';
      const clipped=safe.length>remaining;
      const part=clipped?safe.slice(0,Math.max(0,remaining-suffix.length))+suffix:safe;
      if(!part){truncated=true;continue;}
      const block=wrapUntrusted(item.path,part);
      const blockBytes=Buffer.byteLength(block)+2;
      if(chars+part.length>budget||bytes+blockBytes>maxBytes){truncated=true;continue;}
      slots[slot]={block,entry:{path:item.path,bytes:blockBytes,truncated:clipped}};
      chars+=part.length;bytes+=blockBytes;
      if(clipped)truncated=true;
    }
  }
  await Promise.all(Array.from({length:Math.min(4,selected.length)},worker));
  const done=slots.filter(Boolean),out=done.map(x=>x.block),included=done.map(x=>x.entry);
  const text=out.length?UNTRUSTED_NOTICE+'\n\n'+out.join('\n\n'):'';
  return {scope,manifest,pages:included,bytes:Buffer.byteLength(text),estimatedTokens:Math.ceil(text.length/4),truncated,text};
}
