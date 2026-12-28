import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync,symlinkSync} from 'node:fs';
import {resolve} from 'node:path';
import {studioAssets} from '../../../src/studio.mjs';

test('Studio 只提供隔离的官方网页与静态资源，不提供 daemon API、项目内容或目录穿越',async t=>{
  mkdirSync('.test-tmp/debug/temp',{recursive:true});
  const dir=mkdtempSync(resolve('.test-tmp/debug/temp/studio-test-'));
  t.after(()=>rmSync(dir,{recursive:true}));
  mkdirSync(dir+'/_next/static',{recursive:true});
  writeFileSync(dir+'/index.html.pre-lan-shim','<html><head></head></html>');
  writeFileSync(dir+'/_next/static/bundle.js','// public');
  writeFileSync(dir+'/private.js','// private');
  symlinkSync(dir+'/private.js',dir+'/_next/static/link.js');
  const serve=studioAssets(dir);
  async function request(url,method='GET'){
    const headers={};let content;
    const ok=await serve({method,url},{setHeader(k,v){headers[k]=v;},end(v){content=String(v);}});
    return {ok,headers,content};
  }
  const doc=await request('/projects/team-demo/files/index.html');
  assert.ok(doc.ok);
  assert.match(doc.content,/studio-bridge\.js/);
  assert.match(doc.headers['Content-Security-Policy'],/sandbox allow-scripts;/);
  assert.doesNotMatch(doc.headers['Content-Security-Policy'],/allow-same-origin/);
  assert.equal((await request('/_next/static/bundle.js?v=1')).content,'// public');
  for(const route of ['/api/projects','/api/runs','/api/projects/team-demo/raw/index.html','/private.js','/_next/static/../../private.js','/_next/static/%2e%2e/private.js','/_next/static/link.js','/index.html.pre-lan-shim'])
    assert.equal((await request(route)).ok,false,route);
  assert.equal((await request('/projects/team-demo','POST')).ok,false);
});
