import {backup,DatabaseSync} from 'node:sqlite';
import {chmodSync,lstatSync,mkdtempSync,linkSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {strict as assert} from 'node:assert';

function validate(db){
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check,'ok','Invalid SQLite snapshot');
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(),undefined,'Dangling references');
  assert.ok(db.prepare("SELECT 1 FROM users WHERE disabled=0 AND role='admin' AND pass IS NOT NULL").get(),
    'Expected at least one active administrator, refusing to import');
}
const count=(db,table)=>db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n;
const preserved=['users','keys','grants','connections','versions','audit'];

export async function importTeam(snapshot,dir){
  const dest=lstatSync(dir);
  assert.ok(dest.isDirectory() && dest.uid===process.getuid() && !(dest.mode & 0o077),
    'Destination must be an owner-only directory owned by this account');
  const source=lstatSync(snapshot);
  assert.ok(source.isFile() && !(source.mode & 0o077),'Use a private offline SQLite snapshot');
  for(const suffix of ['-wal','-shm','-journal']){
    assert.ok(!lstatSync(join(dir,'team.sqlite'+suffix),{throwIfNoEntry:false}),'Found destination sidecar');
  }
  const tmp=mkdtempSync(join(dir,'.import-'));
  const file=join(tmp,'team.sqlite');
  try {
    const db=new DatabaseSync(snapshot,{readOnly:true});
    const before={};
    try {
      db.exec('PRAGMA trusted_schema=OFF');
      validate(db);
      for(const table of preserved)before[table]=count(db,table);
      await backup(db,file);
    } finally {db.close();}
    const copy=new DatabaseSync(file);
    try {
      const now=Date.now();
      copy.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA journal_mode=DELETE; PRAGMA secure_delete=ON; BEGIN IMMEDIATE');
      // All old browser sessions, verification challenges and invitations die at cutover.
      copy.exec(`DELETE FROM web;
        UPDATE users SET invite=NULL,until=NULL;
        UPDATE keys SET proof=NULL,until=NULL WHERE state='proof';`);
      copy.prepare('UPDATE connections SET closed=? WHERE closed IS NULL').run(now);
      for(const table of preserved)assert.equal(count(copy,table),before[table]);
      copy.prepare("INSERT INTO audit(at,uid,action,target,result) VALUES(?,NULL,'迁移账号','旧会话与一次性凭证失效','成功')").run(now);
      validate(copy);
      copy.exec('COMMIT');
    } finally {copy.close();}
    // Atomic no-clobber publication on the same filesystem.
    chmodSync(file,0o600);
    linkSync(file,join(dir,'team.sqlite'));
    return before;
  } finally {rmSync(tmp,{recursive:true});}
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  process.umask(0o077);
  assert.ok(process.getuid()!==0,'Run as the new service account, never as root');
  assert.equal(process.argv.length,4,'Usage: node import-team.mjs SNAPSHOT STATE_DIR');
  console.log('Imported counts:',await importTeam(process.argv[2],process.argv[3]));
}
