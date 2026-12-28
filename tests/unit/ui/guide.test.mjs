import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,X509Certificate} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {rootCertificates} from 'node:tls';
import {guideAssets} from '../../../src/guide.mjs';
import {runInNewContext} from 'node:vm';

const site={host:'192.0.2.45',port:17111,sshPort:17112,hostFingerprint:'SHA256:ExamplePublicFingerprint',cert:rootCertificates[0]};
const assets=guideAssets(site);
const text=url=>assets.get(url).body.toString();
test('接入指南仅发布指定的资源，图片、页内链接和帮助入口有效',()=>{
  assert.equal(assets.get('/guide/'),assets.get('/guide'));
  assert.equal(assets.size,12);
  for(const path of ['/guide/index.html','/guide/../server.mjs','/guide/%2e%2e/host','/guide.mjs','/guide/host','/.env','/LLM.md?key=x','/guide/team.sqlite','/api/state'])assert.equal(assets.has(path),false);
  const page=text('/guide');
  for(const [,id] of page.matchAll(/href="#([\w-]+)"/g))assert(page.includes('id="'+id+'"'));
  const pics=Array.from(page.matchAll(/src="(\/guide\/[\w-]+\.png)"/g),m=>m[1]);
  assert.equal(new Set(pics).size,7);
  for(const url of pics){
    const {type,body}=assets.get(url);
    assert.equal(type,'image/png');
    assert.equal(body.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  }
  assert.match(page,/href="\/LLM.md" download/);
  assert.match(readFileSync(new URL('../../../web/team.js',import.meta.url),'utf8'),/class="guide-links".*data-copy-llm/);
});
test('公开说明按站点生成，检查签名、凭据隔离与客户端验证方式',()=>{
  const md=text('/LLM.md');
  assert.match(assets.get('/LLM.md').type,/^text\/plain/);
  for(const doc of [md,text('/guide')]){
    for(const expected of ['https://192.0.2.45:17111/','17112',site.hostFingerprint,new X509Certificate(site.cert).fingerprint256])assert(doc.includes(expected));
    assert.doesNotMatch(doc,/\{\{|#invite=|PRIVATE KEY|OD_API_TOKEN|@opendesign\.local|192\.168\.3\.|StrictHostKeyChecking=no/);
  }
  for(const expected of ['list_workspaces','list_projects','list_files','待审批','本人','StrictHostKeyChecking',createHash('sha256').update(readFileSync(new URL('../../../src/design-client.mjs',import.meta.url))).digest('hex')])assert(md.includes(expected));
  assert.throws(()=>guideAssets({...site,host:'<script>'}));
});
test('登录页复制使用无凭据请求，禁止跟随重定向或把错误页当成 Agent 指令',async()=>{
  const listener={},tip={},button={disabled:false,hasAttribute:()=>true};
  let output='',status=200;
  const document={querySelector:sel=>sel==='#toast'?tip:null,addEventListener:(name,fn)=>listener[name]=fn};
  runInNewContext(readFileSync(new URL('../../../web/guide.js',import.meta.url),'utf8'),{document,navigator:{clipboard:{writeText:async t=>{output=t;}}},window:{},
    fetch:async(path,opts)=>{
      assert.equal(path,'/LLM.md');assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');
      return new Response(status===200?text('/LLM.md'):'Bad request',{status});
    },setTimeout:()=>0,clearTimeout(){}});
  const click=()=>listener.click({target:{closest:()=>button}});
  await click();assert.equal(output,text('/LLM.md'));assert.equal(button.disabled,false);
  output='';status=503;await click();assert.equal(output,'');assert.match(tip.textContent,/失败/);
});
