import {pageBytes} from './page-limits.mjs';
import {check,hash} from './store.mjs';
import {regions,region} from './components.mjs';

export function inspectPage(text){
  try{return regions(text);}catch(e){if([413,422].includes(e.status))return null;throw e;}
}
function difference(before,after){
  const a=inspectPage(before),b=inspectPage(after);
  if(!a||!b)return {changes:[],pageChanged:before!==after};
  const changes=[];
  for(const old of a){
    const c=b.find(r=>r.name===old.name);
    if(!c)changes.push({name:old.name,kind:'移除'});
    else if(old.version!==c.version){
      const inner=before.slice(old.start,old.end)!==after.slice(c.start,c.end);
      const shell=old.shell!==c.shell;
      changes.push({name:c.name,kind:shell?(inner?'内容及外壳':'外壳属性'):'内容修改'});
    }
  }
  for(const c of b)if(!a.some(old=>old.name===c.name))changes.push({name:c.name,kind:'新增'});
  const rest=(html,list)=>{
    let end=0;
    return JSON.stringify([...list.map(c=>{
      const part=[html.slice(end,c.from),c.name];end=c.to;return part;
    }),html.slice(end)]);
  };
  return {changes,pageChanged:rest(before,a)!==rest(after,b)};
}

export function revisionStore(store){
  const {db,all,one,run,tx,spaces,audit}=store;
  db.exec(`CREATE TABLE IF NOT EXISTS design_history(
    id INTEGER PRIMARY KEY,project TEXT NOT NULL,file TEXT NOT NULL,at INTEGER NOT NULL,
    uid INTEGER,author TEXT,source TEXT,component TEXT,restoredFrom INTEGER,
    prior INTEGER,digest TEXT NOT NULL,content TEXT NOT NULL,clocks TEXT NOT NULL DEFAULT '{}',
    action TEXT,confirmed INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS design_history_file ON design_history(project,file,confirmed,id);
    CREATE UNIQUE INDEX IF NOT EXISTS pending_design ON design_history(project,file) WHERE confirmed=0;
    CREATE INDEX IF NOT EXISTS old_design_file ON versions(project,file,id);`);
  return (project,file)=>{
    const key=[project,file];
    const scope='project=? AND file=?';
    const get=id=>{
      const row=id<0?one('SELECT content,digest FROM versions WHERE '+scope+' AND id=?',...key,-id):
        one('SELECT content,digest,prior,clocks FROM design_history WHERE '+scope+' AND id=? AND confirmed=1',...key,id);
      check(row&&typeof row.content==='string'&&row.digest===hash(row.content),404,'未找到完整的文件版本');
      return row;
    };
    function confirm(id){
      tx(()=>{
        const row=one('SELECT * FROM design_history WHERE '+scope+' AND confirmed=0 AND id=?',...key,id);
        if(!row)return;
        run('UPDATE design_history SET confirmed=1 WHERE id=?',id);
        const path=row.component?file+'#'+row.component:file;
        spaces.fileEvent(row.uid,project,row.action,path);
        audit(row.uid,row.action,project+'/'+path);
      });
    }
    function reconcile(text){
      const digest=text===undefined?null:hash(text);
      const pending=one('SELECT id,digest FROM design_history WHERE '+scope+' AND confirmed=0',...key);
      if(pending){
        check(pending.digest===digest,409,'上次保存结果尚未确认，已暂停覆盖，请联系管理员核对。');
        confirm(pending.id);
      }
      let head=one('SELECT id,digest,clocks,uid FROM design_history WHERE '+scope+' AND confirmed=1 ORDER BY id DESC LIMIT 1',...key);
      check(!head||head.digest===digest,409,'文件与版本记录不一致，请先核对上游文件。');
      if(!head&&text!==undefined){
        const id=Number(run('INSERT INTO design_history(project,file,at,source,digest,content,confirmed) VALUES(?,?,?,?,?,?,1)',
          ...key,Date.now(),'首次采集',digest,text).lastInsertRowid);
        head={id,digest,clocks:'{}',uid:null};
      }
      const clocks=new Map(Object.entries(JSON.parse(head?.clocks||'{}')));
      const version=head?.uid?hash(head.id+':'+digest):digest;
      const token=c=>clocks.has(c.name)?hash(clocks.get(c.name)+':'+c.version):c.version;
      return {version,token,head:head?.id||0,clocks};
    }
    function begin(current,previous,next,{uid,source,component,action,restoredFrom}){
      const name=store.member(uid).name;
      return tx(()=>{
        const id=Number(run(`INSERT INTO design_history(project,file,at,uid,author,source,component,restoredFrom,prior,digest,content,action)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,...key,Date.now(),uid,name,source,component||null,restoredFrom??null,current.head||null,hash(next),next,action).lastInsertRowid);
        const old=inspectPage(previous??'')||[],clocks=Object.create(null);
        for(const c of regions(next)){
          const same=old.some(a=>a.name===c.name&&a.version===c.version);
          if(!same)clocks[c.name]=id;
          else if(current.clocks.has(c.name))clocks[c.name]=current.clocks.get(c.name);
        }
        run('UPDATE design_history SET clocks=? WHERE id=?',JSON.stringify(clocks),id);
        audit(uid,action,project+'/'+file+(component?'#'+component:''),'请求');
        return id;
      });
    }
    function list(before){
      if(before!=null)get(before);
      const items=before<0?[]:all(`SELECT id,at,uid,author,source,component,restoredFrom
        FROM design_history WHERE ${scope} AND confirmed=1 AND id<? ORDER BY id DESC LIMIT 31`,...key,before??Number.MAX_SAFE_INTEGER);
      if(items.length<31){
        const old=all(`SELECT -id AS id,at FROM versions WHERE ${scope} AND versions.id<? ORDER BY versions.id DESC LIMIT ?`,
          ...key,before<0?-before:Number.MAX_SAFE_INTEGER,31-items.length);
        for(const row of old)items.push({...row,uid:null,author:null,source:'覆盖前备份',legacy:true,component:null,restoredFrom:null});
      }
      return {items:items.slice(0,30),more:items.length>30};
    }
    function compare(args,current,text){
      const row=get(args.id),base=args.base??row.prior;
      const before=base?get(base).content:'',after=row.content;
      const eligible=Buffer.byteLength(after)<=pageBytes&&inspectPage(after);
      const now=inspectPage(text)||[];
      const components=eligible?eligible.filter(c=>now.some(n=>n.name===c.name&&text.slice(n.start,n.end)!==after.slice(c.start,c.end))).map(c=>c.name):[];
      const edits=Object.entries(JSON.parse(row.clocks||'{}'));
      const authors=edits.length?all(`SELECT id,uid,author,at FROM design_history WHERE ${scope} AND confirmed=1
        AND id IN (${edits.map(()=>'?').join(',')})`,...key,...edits.map(([,id])=>id)):[];
      const lastEdits=edits.flatMap(([name,id])=>{
        const edit=authors.find(r=>r.id===id);
        return edit?[{name,...edit}]:[];
      });
      return {before,after,version:current.version,head:current.head,components,lastEdits,
        restorable:!!eligible&&after!==text,...(base?difference(before,after):{changes:[],pageChanged:true})};
    }
    function restore(args,current){
      check(current.head===args.head&&current.version===args.version,409,'当前页有新提交，请重新对比');
      const {content}=get(args.id);
      check(Buffer.byteLength(content)<=pageBytes,413,'超出限制的历史稿只可查看');
      const list=regions(content);
      if(!args.component)return content;
      const c=region(list,args.component);
      return content.slice(c.start,c.end);
    }
    return {reconcile,begin,confirm,list,compare,restore,
      reject:id=>run('DELETE FROM design_history WHERE id=? AND confirmed=0 AND '+scope,id,...key)};
  };
}
