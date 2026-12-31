import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pageBytes,pageRequestBytes,isPage} from '../../../src/page-limits.mjs';

test('page request envelope covers the worst-case JSON escaping of an accepted page',()=>{
  // JSON.stringify expands one content byte into at most six bytes (\u00XX).
  assert.equal(JSON.stringify('\u0001').length-2,6);
  assert.ok(pageRequestBytes>=6*pageBytes,'the envelope must cover the worst-case escaped page');
  const shapes={'plain text':'a','quotes':'"','newlines':'\n','control characters':'\u0001'};
  for(const [name,unit] of Object.entries(shapes)){
    const body=JSON.stringify({project:'demo',path:'a.html',version:'a'.repeat(64),content:unit.repeat(pageBytes)});
    assert.ok(Buffer.byteLength(body)<=pageRequestBytes,name+' must fit the request envelope');
  }
});

test('page detection only matches html documents',()=>{
  assert.equal(isPage('a/b.html'),true);
  assert.equal(isPage('a/b.HTM'),true);
  assert.equal(isPage('a/b.md'),false);
  assert.equal(isPage('a/html'),false);
  assert.equal(isPage('a/b.htmlx'),false);
});

test('server requires a session before it buffers a page body (source level)',()=>{
  const source=readFileSync(new URL('../../../src/server.mjs',import.meta.url),'utf8');
  const guard=source.indexOf('pageActions.includes(action)){');
  assert.ok(guard>0,'the page action guard must exist');
  const login=source.indexOf('check(session,401',guard);
  const read=source.indexOf('for await(const chunk of req)',guard);
  assert.ok(login>guard&&login<read,'the session check must run before the body is buffered');
  assert.match(source,/const limitBytes=[^;]*pageActions\.includes\(action\)\?pageRequestBytes:/);
});
