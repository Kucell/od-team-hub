import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,chmodSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {openStore,password,secret,hash} from '../../../src/store.mjs';
import {importTeam} from '../../../scripts/import-team.mjs';

test('离线迁移保留账号、授权、历史，清除旧会话与一次性凭证，不覆盖已有数据库',async t=>{
  mkdirSync('.test-tmp/debug/temp',{recursive:true});
  const base=mkdtempSync('.test-tmp/debug/temp/import-');
  t.after(()=>rmSync(base,{recursive:true}));
  const dest=join(base,'state'),file=join(base,'team.sqlite');
  mkdirSync(dest,{mode:0o700});
  const from=openStore(base),pw=secret();
  try{
    from.run("INSERT INTO users(email,name,role,pass) VALUES('admin@example.org','Admin','admin',?)",await password(pw));
    from.invite('other@example.org','Other','editor',1);
    from.run('INSERT INTO web VALUES(?,?,?)',hash(secret()),1,Date.now()+50000);
    from.run("INSERT INTO keys(uid,label,pub,fp,state) VALUES(1,'A','test','fp1','active')");
    from.run("INSERT INTO keys(uid,label,pub,fp,state,proof,until) VALUES(1,'B','test','fp2','proof',?,?)",hash(secret()),Date.now()+50000);
    from.run("INSERT INTO grants VALUES(1,'demo',2)");
    from.run("INSERT INTO connections(kid,opened) VALUES(1,?)",Date.now());
    from.run("INSERT INTO versions(uid,content) VALUES(1,'before')");
  }finally{from.db.close();}
  chmodSync(file,0o600);
  await importTeam(file,dest);
  await assert.rejects(importTeam(file,dest),{code:'EEXIST'});
  assert.deepEqual(readdirSync(dest),['team.sqlite']);
  const to=openStore(dest);
  try{
    assert.ok(await password(pw,to.one('SELECT pass FROM users WHERE id=1').pass));
    assert.equal(to.level(1,'demo'),2);
    assert.equal(to.one('SELECT content FROM versions').content,'before');
    assert.equal(to.one('SELECT state FROM keys WHERE id=1').state,'active');
    assert.equal(to.one('SELECT proof FROM keys WHERE id=2').proof,null);
    assert.equal(to.one('SELECT invite FROM users WHERE id=2').invite,null);
    assert.equal(to.one('SELECT * FROM web'),undefined);
    assert.ok(to.one('SELECT closed FROM connections').closed);
    assert.equal(to.one('SELECT count(*) AS n FROM audit').n,2);
  }finally{to.db.close();}
  const original=openStore(base);
  try{assert.ok(original.one('SELECT token FROM web'));}finally{original.db.close();}
});
