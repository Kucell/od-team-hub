import test from 'node:test';
import assert from 'node:assert/strict';
import {regions,replaceRegion,componentLocks} from '../../../src/components.mjs';

const html='<!DOCTYPE html>\r\n<!-- 保留 -->\n<header data-od-component="Header"><b>标题</b></header>\n'+
  '<section data-od-component="表格"><table><tr><td>1</td></tr></table></section>\n';
const [title,table]=regions(html);
const save=(page,c,content)=>replaceRegion(page,{component:c.name,version:c.version,content});

test('独立组件按源位置合并，保留其他字符、属性、编码和换行',()=>{
  const first=save(html,title,'<span>新标题</span>');
  const second=save(first.text,table,'<p>新表格</p>');
  const expected=html.replace('<b>标题</b>','<span>新标题</span>').replace(html.slice(table.start,table.end),'<p>新表格</p>');
  assert.equal(second.text,expected);
  assert.equal(regions(second.text)[0].version,first.version);
  assert.throws(()=>save(second.text,table,'过期'),{status:409});
  assert.throws(()=>save(html.replace('Header','Banner'),title,'过期'),{status:409});
});
test('拒绝重复、嵌套、无闭合标签、越界片段，忽略注释与脚本中的伪标记',()=>{
  for(const bad of [html+html,'<div data-od-component="parent">'+html+'</div>','<div data-od-component=x>','<input data-od-component=x>']){
    assert.throws(()=>regions(bad),{status:422});
  }
  for(const fragment of ['</header><header>','<div data-od-component="nested"></div>','<script>unclosed']){
    assert.throws(()=>save(html,title,fragment),{status:422});
  }
  assert.deepEqual(regions('<!-- <div data-od-component=x> --><script>"<div data-od-component=y>"</script>'),[]);
  assert.deepEqual(regions('<div>旧页面</div>'),[]);
});
test('租约按文件和组件隔离，持有者、过期、断连和撤权都需检查',()=>{
  let now=10,online=true,permission=2;
  const locks=componentLocks({level:()=>permission},()=>now);
  const file='demo/p.html',args={project:'demo',component:'A',action:'acquire'};
  const acquire=()=>locks.change(file,2,args,()=>online);
  const {lease}=acquire();
  locks.assertWrite(file,2,'A',lease);
  locks.assertWrite(file,3,'B');
  locks.assertWrite('demo/q.html',3);
  assert.throws(()=>locks.assertWrite(file,3),{status:423});
  assert.throws(()=>locks.assertWrite(file,3,'A',lease),{status:409});
  assert.throws(acquire,{status:423});
  now+=80000;locks.change(file,2,{...args,lease,action:'renew'});
  now+=80000;assert.throws(()=>locks.assertWrite(file,3,'A'),{status:423});
  now+=41000;locks.assertWrite(file,3,'A');
  assert.throws(()=>locks.assertWrite(file,2,'A',lease),{status:409});
  acquire();online=false;locks.assertWrite(file,3,'A');
  online=true;acquire();permission=1;locks.assertWrite(file,3,'A');
});
