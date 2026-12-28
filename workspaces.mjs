import {z} from 'zod';

const id=z.number().int().positive();
const role=z.enum(['editor','viewer','manager']);
const project=z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const title=z.string().trim().min(1).max(48).regex(/^[^\p{Cc}\p{Cf}]+$/u);
const revision=z.number().int().nonnegative();
const changed={space:id,revision};
export const workspaceSchemas={
  newteam:{name:title,owner:id},
  recover:{space:id,owner:id},
  teaminvite:{...changed,email:z.string().trim().email().max(180).toLowerCase(),role,
    registration:z.object({name:title,role:z.enum(['viewer','editor']),
      replace:z.object({id,until:z.number().int().nullable()}).strict().optional()}).strict().optional()},
  answer:{id,accept:z.boolean()},
  cancelinvite:{...changed,id},
  teamrole:{...changed,id,role:z.union([role,z.enum(['remove','owner'])])},
  exception:{...changed,project,id,kind:z.enum(['grant','cap']),level:z.number().int().min(-1).max(2)},
  visibility:{...changed,project,mode:z.enum(['restrict','propose','approve','cancel']),keep:z.array(id).max(500).default([])}
};
const manager=role=>role==='owner'||role==='manager';
export function workspaceService({db,one,all,run,tx,member,audit,check,issueInvite}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS spaces(
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, personal INTEGER UNIQUE REFERENCES users,
      revision INTEGER NOT NULL DEFAULT 0);
    CREATE UNIQUE INDEX IF NOT EXISTS team_name ON spaces(name COLLATE NOCASE) WHERE personal IS NULL;
    CREATE TABLE IF NOT EXISTS memberships(
      space INTEGER REFERENCES spaces, uid INTEGER REFERENCES users,
      role TEXT NOT NULL CHECK(role IN ('owner','manager','editor','viewer')), PRIMARY KEY(space,uid));
    CREATE UNIQUE INDEX IF NOT EXISTS one_owner ON memberships(space) WHERE role='owner';
    CREATE TABLE IF NOT EXISTS team_invites(
      id INTEGER PRIMARY KEY,space INTEGER REFERENCES spaces,uid INTEGER REFERENCES users,
      sender INTEGER REFERENCES users,role TEXT NOT NULL,expires INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending');
    CREATE UNIQUE INDEX IF NOT EXISTS one_invite ON team_invites(space,uid) WHERE status='pending';
    CREATE TABLE IF NOT EXISTS bindings(
      project TEXT PRIMARY KEY,space INTEGER NOT NULL REFERENCES spaces,
      visibility TEXT NOT NULL CHECK(visibility IN ('private','shared','restricted')),
      creator INTEGER NOT NULL REFERENCES users,proposal INTEGER REFERENCES users);
    CREATE TABLE IF NOT EXISTS exceptions(
      project TEXT REFERENCES bindings,uid INTEGER REFERENCES users,kind TEXT,level INTEGER NOT NULL,
      PRIMARY KEY(project,uid,kind),
      CHECK((kind='grant' AND level IN (1,2)) OR (kind='cap' AND level IN (0,1))));
    CREATE TABLE IF NOT EXISTS workspace_events(
      id INTEGER PRIMARY KEY,space INTEGER REFERENCES spaces,uid INTEGER REFERENCES users,
      action TEXT NOT NULL,detail TEXT NOT NULL,project TEXT,at INTEGER NOT NULL);
    INSERT OR IGNORE INTO spaces(name,personal) SELECT '我的空间',id FROM users WHERE pass IS NOT NULL;
    CREATE TRIGGER IF NOT EXISTS provision_space AFTER UPDATE OF pass ON users
      WHEN OLD.pass IS NULL AND NEW.pass IS NOT NULL
      BEGIN INSERT OR IGNORE INTO spaces(name,personal) VALUES('我的空间',NEW.id); END;
  `);
  const binding=project=>one('SELECT * FROM bindings WHERE project=?',project);
  const membership=(space,uid)=>one('SELECT role FROM memberships WHERE space=? AND uid=?',space,uid)?.role;
  const spaceInfo=id=>one('SELECT * FROM spaces WHERE id=?',id);
  function access(uid,project) {
    const user=member(uid),p=binding(project);
    const ceiling=user.role==='viewer'?1:2;
    if(!p) {
      const direct=one('SELECT level FROM grants WHERE uid=? AND project=?',uid,project);
      return {level:Math.min(ceiling,direct?.level||0),source:'旧项目授权',space:null,visibility:'legacy'};
    }
    const s=spaceInfo(p.space);
    const meta={space:p.space,workspace:s.name,visibility:p.visibility};
    if(s.personal!==null)return {...meta,level:s.personal===uid?ceiling:0,source:'个人专属'};
    const role=membership(p.space,uid);
    if(!role)return {...meta,level:0};
    const rules=Object.fromEntries(all('SELECT kind,level FROM exceptions WHERE uid=? AND project=?',uid,project).map(r=>[r.kind,r.level]));
    const base=p.visibility==='shared'?2:rules.grant||0;
    const hasOwner=one("SELECT 1 FROM memberships WHERE space=? AND role='owner'",p.space);
    const level=Math.min(ceiling,role==='viewer'||!hasOwner?1:2,base,rules.cap??2);
    return {...meta,level,source:rules.cap!=null?'项目限制':p.visibility==='shared'?'团队继承':'指定授权'};
  }
  function canCreate(uid,space){
    const s=spaceInfo(space),u=member(uid);
    check(s&&u.role!=='viewer'&&(s.personal===uid||['owner','manager','editor'].includes(membership(space,uid))));
    if(!s.personal)check(one("SELECT 1 FROM memberships WHERE space=? AND role='owner'",space),409,'团队等待接管');
    return s;
  }
  function record(space,uid,action,detail,project=null) {
    run('UPDATE spaces SET revision=revision+1 WHERE id=?',space);
    run('INSERT INTO workspace_events(space,uid,action,detail,project,at) VALUES(?,?,?,?,?,?)',space,uid,action,detail,project,Date.now());
    audit(uid,action,'空间 #'+space);
  }
  function bind(uid,space,project,visibility){
    const s=canCreate(uid,space);
    const mode=s.personal!==null?'private':visibility;
    check(['private','shared','restricted'].includes(mode)&&((mode==='private')===(s.personal!==null)));
    run('INSERT INTO bindings(project,space,visibility,creator) VALUES(?,?,?,?)',project,space,mode,uid);
    if(mode==='restricted')run("INSERT INTO exceptions VALUES(?,?,'grant',2)",project,uid);
    record(space,uid,'绑定项目',mode,project);
  }
  function newTeam(uid,name,owner){
    check(member(uid).role==='admin' && member(owner).role!=='viewer');
    check(!one('SELECT 1 FROM spaces WHERE personal IS NULL AND name=? COLLATE NOCASE',name),409,'团队名称已使用');
    const space=run('INSERT INTO spaces(name) VALUES(?)',name).lastInsertRowid;
    run("INSERT INTO memberships VALUES(?,?,'owner')",space,owner);
    record(space,uid,'创建团队','负责人 #'+owner);
    return {space};
  }
  const roster=space=>all(`SELECT m.uid AS id,u.name,u.email,m.role,u.role AS platformRole FROM memberships m
    JOIN users u ON u.id=m.uid WHERE m.space=? AND u.disabled=0 ORDER BY m.uid`,space);
  function list(uid){
    const u=member(uid);
    return all(`SELECT s.*,m.role FROM spaces s LEFT JOIN memberships m ON m.space=s.id AND m.uid=?
      WHERE s.personal=? OR m.uid IS NOT NULL ORDER BY s.personal IS NULL,s.id`,uid,uid)
      .map(s=>({...s,role:s.personal?'personal':s.role,manage:manager(s.role)&&u.role!=='viewer',
        writable:u.role!=='viewer'&&s.role!=='viewer'}));
  }
  function fileEvent(uid,project,action,path){
    const p=binding(project);
    if(p)run('INSERT INTO workspace_events(space,uid,action,detail,project,at) VALUES(?,?,?,?,?,?)',
      p.space,uid,action==='create_artifact'?'新建文件':'更新文件',path,project,Date.now());
  }
  function state(uid,projects){
    const spaces=list(uid);
    for(const s of spaces){
      if(s.personal)continue;
      s.roster=roster(s.id);
      if(!s.manage)s.roster=s.roster.map(({id,name,role})=>({id,name,role}));
      s.sent=s.manage?all(`SELECT i.id,i.role,i.expires,u.email FROM team_invites i JOIN users u ON u.id=i.uid
        WHERE i.space=? AND i.status='pending' AND i.expires>?`,s.id,Date.now()):[];
      const visible=new Set(projects.filter(p=>p.space===s.id&&p.level).map(p=>p.id));
      s.events=all('SELECT * FROM workspace_events WHERE space=? ORDER BY id DESC LIMIT 100',s.id)
        .filter(e=>!e.project||visible.has(e.project));
      for(const p of projects.filter(p=>visible.has(p.id))){
        const b=binding(p.id);
        p.manage=p.level===2&&(s.manage||p.visibility==='restricted'&&b.creator===uid);
        if(p.manage){
          p.rules=all('SELECT uid,kind,level FROM exceptions WHERE project=?',p.id);
          p.proposal=b.proposal;
        }
      }
    }
    const inbox=all(`SELECT i.id,i.role,i.expires,s.name FROM team_invites i JOIN spaces s ON s.id=i.space
      WHERE i.uid=? AND i.status='pending' AND i.expires>?`,uid,Date.now());
    const directory=member(uid).role!=='admin'?[]:all(`SELECT s.id,s.name,u.name AS ownerName FROM spaces s
      LEFT JOIN memberships m ON m.space=s.id AND m.role='owner' LEFT JOIN users u ON m.uid=u.id
      WHERE s.personal IS NULL ORDER BY s.id`);
    return {spaces,inbox,directory};
  }
  function remove(space,uid){
    run('DELETE FROM memberships WHERE space=? AND uid=?',space,uid);
    run("DELETE FROM exceptions WHERE uid=? AND kind='grant' AND project IN (SELECT project FROM bindings WHERE space=?)",uid,space);
    run("UPDATE team_invites SET status='cancelled' WHERE space=? AND sender=? AND status='pending'",space,uid);
    run('UPDATE bindings SET proposal=NULL WHERE space=?',space);
  }
  function disable(uid,actor){
    run("UPDATE team_invites SET status='cancelled' WHERE uid=? AND status='pending'",uid);
    for(const {space} of all('SELECT space FROM memberships WHERE uid=?',uid)){
      remove(space,uid);record(space,actor,'成员停用','#'+uid);
      if(!one("SELECT 1 FROM memberships WHERE space=? AND role='owner'",space)){
        run("UPDATE team_invites SET status='cancelled' WHERE space=? AND status='pending'",space);
      }
    }
  }
  function mutate(uid,action,b){
    return tx(()=>{
      const user=member(uid);
      if(action==='newteam')return newTeam(uid,b.name,b.owner);
      if(action==='answer'){
        const i=one("SELECT * FROM team_invites WHERE id=? AND uid=? AND status='pending' AND expires>?",b.id,uid,Date.now());
        check(i,409,'邀请已失效');
        if(b.accept){
          check(manager(membership(i.space,i.sender))&&member(i.sender).role!=='viewer'&&!membership(i.space,uid));
          check(i.role!=='manager'||membership(i.space,i.sender)==='owner');
          run('INSERT INTO memberships VALUES(?,?,?)',i.space,uid,user.role==='viewer'?'viewer':i.role);
        }
        run('UPDATE team_invites SET status=? WHERE id=?',b.accept?'accepted':'declined',i.id);
        record(i.space,uid,b.accept?'加入团队':'拒绝邀请','#'+uid);return {space:i.space};
      }
      const s=spaceInfo(b.space),role=membership(b.space,uid);
      if(action==='recover'){
        check(s&&s.personal===null&&user.role==='admin'&&uid!==b.owner&&member(b.owner).role!=='viewer');
        check(!one("SELECT 1 FROM memberships WHERE space=? AND role='owner'",s.id));
        run("INSERT INTO memberships VALUES(?,?,'owner') ON CONFLICT(space,uid) DO UPDATE SET role='owner'",s.id,b.owner);
        record(s.id,uid,'指定负责人','#'+b.owner);
        return {space:s.id};
      }
      check(s&&s.personal===null&&role);
      check(one("SELECT 1 FROM memberships WHERE space=? AND role='owner'",s.id),409,'团队等待接管');
      check(s.revision===b.revision,409,'空间已更新，请刷新后重试');
      const manages=manager(role)&&user.role!=='viewer';
      const owner=role==='owner'&&manages;
      const log=(what,detail,project)=>record(s.id,uid,what,detail,project);
      if(action==='teaminvite'){
        check(manages&&(b.role!=='manager'||owner));
        const reg=b.registration;
        if(reg)check(user.role==='admin');
        let target=one('SELECT id,name,role,disabled,until,pass IS NOT NULL AS joined FROM users WHERE email=?',b.email);
        let activation;
        if(reg){
          // Never turn a new-account request into a silent reissue or role change.
          check(reg.replace?target&&!target.joined&&!target.disabled&&target.id===reg.replace.id&&
            target.until===reg.replace.until&&target.role===reg.role&&target.name===reg.name:!target,
            409,'账号状态已变化，请刷新后重新邀请');
          activation=issueInvite(b.email,reg.name,reg.role,uid);
          target=one('SELECT id,role FROM users WHERE email=?',b.email);
        }
        check(target&&!target.disabled,400,'暂时无法邀请该账号，请联系平台管理员核对注册状态');
        check(!membership(s.id,target.id),409,'已经是团队成员');
        check(target.role!=='viewer'||b.role==='viewer',400,'平台查看者只能受邀查看');
        const old=one("SELECT * FROM team_invites WHERE space=? AND uid=? AND status='pending'",s.id,target.id);
        if(old&&old.expires>Date.now()){
          check(old.role===b.role,409,'已有其他角色的邀请，请先撤回原邀请');
          return {ok:true,id:old.id,expires:old.expires,reused:true,...activation};
        }
        if(old)run("UPDATE team_invites SET status='expired' WHERE id=?",old.id);
        const expires=Date.now()+86400000;
        const id=run('INSERT INTO team_invites(space,uid,sender,role,expires) VALUES(?,?,?,?,?)',s.id,target.id,uid,b.role,expires).lastInsertRowid;
        log('邀请成员','#'+target.id+' / '+b.role);
        run('UPDATE bindings SET proposal=NULL WHERE space=?',s.id);
        return {ok:true,id,expires,...activation};
      }else if(action==='cancelinvite'){
        check(manages);
        check(run("UPDATE team_invites SET status='cancelled' WHERE id=? AND space=? AND status='pending'",b.id,s.id).changes);
        log('撤回邀请','#'+b.id);
      }else if(action==='teamrole'){
        const old=membership(s.id,b.id),target=member(b.id);
        const leave=b.id===uid&&b.role==='remove';
        check(old&&old!=='owner'&&(leave||manages&&b.id!==uid&&(owner||old!=='manager'&&!['owner','manager'].includes(b.role))));
        if(b.role==='remove')remove(s.id,b.id);
        else{
          check(target.role!=='viewer'||b.role==='viewer');
          if(b.role==='owner')run("UPDATE memberships SET role='manager' WHERE space=? AND uid=?",s.id,uid);
          run('UPDATE memberships SET role=? WHERE space=? AND uid=?',b.role,s.id,b.id);
          run("UPDATE team_invites SET status='cancelled' WHERE space=? AND sender=? AND status='pending'",s.id,b.id);
        }
        log('调整成员','#'+b.id+' / '+old+' → '+b.role);
      }else{
        const p=binding(b.project);
        check(p&&p.space===s.id&&access(uid,b.project).level===2);
        if(action==='exception'){
          check((manages||p.visibility==='restricted'&&p.creator===uid)&&b.id!==uid&&membership(s.id,b.id));
          check(b.kind==='cap'?b.level<=1:p.visibility==='restricted'&&b.level!==0,400,'无效的例外权限');
          if(b.kind==='grant'&&b.level===2)check(member(b.id).role!=='viewer'&&membership(s.id,b.id)!=='viewer');
          run('DELETE FROM exceptions WHERE project=? AND uid=? AND kind=?',b.project,b.id,b.kind);
          if(b.level>=0)run('INSERT INTO exceptions VALUES(?,?,?,?)',b.project,b.id,b.kind,b.level);
          log('项目权限','#'+b.id+' / '+b.kind+' / '+b.level,b.project);
        }else if(action==='visibility'){
          check(manages);
          if(b.mode==='restrict'){
            check(p.visibility==='shared');
            const kept=new Set([uid,...b.keep]);
            for(const id of kept){
              const level=access(id,p.project).level;
              check(level>0&&membership(s.id,id));
              run("INSERT INTO exceptions VALUES(?,?,'grant',?)",p.project,id,level);
            }
            run("UPDATE bindings SET visibility='restricted',proposal=NULL WHERE project=?",p.project);
          }else{
            check(p.visibility==='restricted');
            if(b.mode==='approve'){
              check(p.proposal&&p.proposal!==uid&&manager(membership(s.id,p.proposal))&&access(p.proposal,p.project).level===2);
              run("DELETE FROM exceptions WHERE project=? AND kind='grant'",p.project);
              run("UPDATE bindings SET visibility='shared',proposal=NULL WHERE project=?",p.project);
            }else{
              check(b.mode==='cancel'?p.proposal:!p.proposal);
              run('UPDATE bindings SET proposal=? WHERE project=?',b.mode==='cancel'?null:uid,p.project);
            }
          }
          log('调整共享范围',b.mode,b.project);
        }else check(false);
      }
      // A change to members or exceptions invalidates an earlier audience preview.
      if(action!=='visibility'||b.mode!=='propose')run('UPDATE bindings SET proposal=NULL WHERE space=?',s.id);
      return {ok:true};
    });
  }
  return {binding,access,list,state,mutate,disable,canCreate,bind,fileEvent,newTeam};
}
