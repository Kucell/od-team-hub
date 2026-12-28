import {z} from 'zod';
import {check,hash} from './store.mjs';

const id=z.number().int().positive();
const note=z.string().trim().min(1).max(500);
export const proposalFields={proposal:note,proposalRevision:note,changes:note};
export const assignmentFields={moduleId:note,catalogRevision:z.hash('sha256'),assignee:id.nullable(),expected:id.nullable()};
export const decisionFields={reviewId:id,digest:z.hash('sha256'),expectedEvent:z.number().int().nonnegative(),
  decision:z.enum(['pass','defer','return','approve','revoke']),reason:note.optional(),
  meeting:z.strictObject({topic:note,participants:note,minutes:z.url({protocol:/^https?$/}).max(1000)}).optional()};

export function designReviews(store,pages,{origin=''}={}){
  const {db,one,all,run,member,level,tx,audit}=store;
  db.exec(`CREATE TABLE IF NOT EXISTS design_leads(
    project TEXT,module TEXT,uid INTEGER REFERENCES users,PRIMARY KEY(project,module));
    CREATE TABLE IF NOT EXISTS design_reviews(
    id INTEGER PRIMARY KEY,project TEXT,pageId TEXT,head INTEGER,version TEXT,catalogRevision TEXT,bindingRevision INTEGER,
    module TEXT,title TEXT,capability TEXT,proposal TEXT,proposalRevision TEXT,changes TEXT,digest TEXT,submitted INTEGER,submitter INTEGER REFERENCES users,
    UNIQUE(project,pageId,version,catalogRevision,bindingRevision));
    CREATE TABLE IF NOT EXISTS design_decisions(
    id INTEGER PRIMARY KEY,reviewId INTEGER REFERENCES design_reviews,action TEXT,actor INTEGER REFERENCES users,at INTEGER,
    reason TEXT,meeting TEXT,number INTEGER,project TEXT,pageId TEXT,UNIQUE(project,pageId,number));
    CREATE INDEX IF NOT EXISTS design_decision_log ON design_decisions(reviewId,id);`);
  const lead=(project,module)=>one('SELECT uid FROM design_leads WHERE project=? AND module=?',project,module)?.uid??null;
  const editor=(uid,project)=>!!one('SELECT 1 FROM users WHERE id=? AND disabled=0 AND pass IS NOT NULL',uid)&&level(uid,project)===2;
  const reviewer=(uid,project,module)=>editor(uid,project)&&(member(uid).role==='admin'||lead(project,module)===uid);
  const url=(page,digest)=>origin+'/#'+new URLSearchParams({preview:page.project,digest,file:page.routeKey});
  const latest=id=>one('SELECT * FROM design_decisions WHERE reviewId=? ORDER BY id DESC LIMIT 1',id);
  const status=action=>({approve:'final',return:'returned',revoke:'revoked'}[action]||'pending');
  const same=(r,p,head)=>r.head===head&&r.catalogRevision===p.catalogRevision&&r.bindingRevision===p.bindingRevision;
  function assign(uid,project,{moduleId,catalogRevision,assignee,expected}){
    return tx(()=>{
      check(member(uid).role==='admin'&&editor(uid,project),403,'仅有项目编辑权的平台管理员可指派');
      const cat=pages.catalog(project);
      check(cat.catalogRevision===catalogRevision&&Object.hasOwn(cat.modules,moduleId),409,'目录已变化');
      check(expected===lead(project,moduleId),409,'负责人已变更，请刷新');
      check(assignee===null||editor(assignee,project),403,'负责人须有项目编辑权');
      if(assignee===null)run('DELETE FROM design_leads WHERE project=? AND module=?',project,moduleId);
      else run('INSERT OR REPLACE INTO design_leads VALUES(?,?,?)',project,moduleId,assignee);
      audit(uid,'指派模块设计负责人',project+'/'+moduleId+' '+expected+' → '+assignee);
      return {project,moduleId,assignee};
    });
  }
  function summary(page){
    const {project,pageId,path}=page;
    if(page.unbound)return 'unbound';
    const head=one('SELECT id FROM design_history WHERE project=? AND file=? AND confirmed=1 ORDER BY id DESC LIMIT 1',project,path)?.id;
    const r=one('SELECT * FROM design_reviews WHERE project=? AND pageId=? ORDER BY id DESC LIMIT 1',project,pageId);
    return r&&same(r,page,head)?status(latest(r.id)?.action):'draft';
  }
  function workingState(project,pageId,{head,version}){
    // Keep the same file revision protected if only its catalog or binding changed.
    const reviews=all(`SELECT (SELECT action FROM design_decisions WHERE reviewId=r.id ORDER BY id DESC LIMIT 1) action
      FROM design_reviews r WHERE project=? AND pageId=? AND head=? AND version=? ORDER BY id DESC`,project,pageId,head,version);
    if(reviews.some(review=>review.action==='approve'))return 'final';
    return reviews.length?status(reviews[0].action):null;
  }
  function read(uid,page,current){
    const {project,pageId,moduleId}=page;
    const canAssign=editor(uid,project)&&member(uid).role==='admin';
    const candidates=canAssign?all('SELECT id,name FROM users WHERE disabled=0 AND pass IS NOT NULL ORDER BY name').filter(u=>editor(u.id,project)):undefined;
    const records=all(`SELECT r.*,u.name AS author FROM design_reviews r JOIN users u ON u.id=r.submitter
      WHERE r.project=? AND r.pageId=? ORDER BY r.id DESC`,project,pageId).map(r=>{
      const events=all(`SELECT d.*,u.name AS actorName FROM design_decisions d JOIN users u ON u.id=d.actor
        WHERE reviewId=? ORDER BY d.id`,r.id).map(d=>({...d,meeting:d.meeting&&JSON.parse(d.meeting)}));
      const last=events.at(-1),state=status(last?.action);
      const currentRevision=same(r,page,current.head)&&r.version===current.version;
      const permitted=uid!==r.submitter&&reviewer(uid,project,r.module);
      const canReview=permitted&&currentRevision&&state==='pending'&&editor(r.submitter,project);
      return {...r,events,state,currentRevision,reviewUrl:url(page,r.digest),canReview,
        canApprove:canReview&&last?.action==='pass',canRevoke:permitted&&state==='final'};
    });
    const currentRecord=records.find(r=>r.currentRevision);
    return {page,version:current.version,state:currentRecord?.state||'draft',records,
      final:records.find(r=>r.state==='final')?.events.at(-1).number??null,
      assignee:lead(project,moduleId),candidates,canSubmit:!currentRecord&&editor(uid,project)};
  }
  function submit(uid,page,text,current,args){
    const {project,pageId,moduleId,title,capabilityId,catalogRevision,bindingRevision}=page;
    check(!page.unbound,409,'页面已解除关联，请重新关联后再送审');
    const {proposal,proposalRevision,changes}=args;
    return pages.review(uid,page,text,current.version,args,receipt=>{
      const {digest}=receipt;
      const existing=one('SELECT * FROM design_reviews WHERE project=? AND pageId=? AND version=? AND catalogRevision=? AND bindingRevision=?',
        project,pageId,current.version,catalogRevision,bindingRevision);
      if(existing){
        check(existing.digest===digest,409,'同一修订已有评审，不能替换提案或变更说明');
        return {...receipt,reviewId:existing.id,state:status(latest(existing.id)?.action)};
      }
      const reviewId=run(`INSERT INTO design_reviews(project,pageId,head,version,catalogRevision,bindingRevision,module,title,capability,
        proposal,proposalRevision,changes,digest,submitted,submitter) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        project,pageId,current.head,current.version,catalogRevision,bindingRevision,moduleId,title,capabilityId,
        proposal,proposalRevision,changes,digest,Date.now(),uid).lastInsertRowid;
      audit(uid,'提交设计审核',project+'/'+pageId+'/'+reviewId+'/'+digest);
      return {...receipt,reviewId,state:'pending'};
    });
  }
  function decide(uid,page,current,{reviewId,digest,expectedEvent,decision,reason,meeting}){
    const {project,pageId}=page;
    return tx(()=>{
      const r=one('SELECT * FROM design_reviews WHERE id=? AND project=? AND pageId=?',reviewId,project,pageId);
      check(r&&r.digest===digest,409,'审核对象已变化');
      check(uid!==r.submitter&&reviewer(uid,project,r.module),403,'须由其他获授权的审批人处理');
      const last=latest(reviewId);
      check((last?.id??0)===expectedEvent,409,'审核记录已变化，请刷新');
      let number=null;
      if(decision==='revoke'){
        check(last?.action==='approve'&&reason,409,'撤销已定稿版本须填写原因');
      }else{
        check(status(last?.action)==='pending'&&same(r,page,current.head)&&r.version===current.version,409,'版本或目录已变化，请重新核对');
        check(editor(r.submitter,project),403,'提交人已失去项目编辑权');
        if(decision==='approve'){
          check(last?.action==='pass'&&last.meeting,409,'须先记录会议通过结论');
          const snapshot=one(`SELECT b.content FROM preview_files f JOIN preview_blobs b USING(project,sha256)
            WHERE f.project=? AND f.digest=? AND f.path=?`,project,digest,'interactive/'+page.routeKey);
          check(snapshot&&hash(snapshot.content)===one('SELECT digest FROM design_history WHERE id=?',current.head)?.digest,409,'快照内容校验失败');
          number=one('SELECT COALESCE(MAX(number),0)+1 AS n FROM design_decisions WHERE project=? AND pageId=?',project,pageId).n;
        }else check(meeting&&(decision==='pass'||reason),400,'请填写会议依据及退回或延期意见');
      }
      const event=run(`INSERT INTO design_decisions(reviewId,action,actor,at,reason,meeting,number,project,pageId)
        VALUES(?,?,?,?,?,?,?,?,?)`,reviewId,decision,uid,Date.now(),reason??null,
        ['approve','revoke'].includes(decision)?null:JSON.stringify(meeting),number,project,pageId).lastInsertRowid;
      audit(uid,'设计审核 '+decision,project+'/'+pageId+'/'+reviewId+'/'+event);
      return {reviewId,event,state:status(decision),number,digest,reviewUrl:url(page,digest)};
    });
  }
  return {read,submit,decide,assign,summary,workingState};
}
