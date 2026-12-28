// 团队设计版本历史弹窗：独立 dialog，不依赖 #panel 与全局 data-act / document 事件。
// 用法：window.openDesignHistory({project:{id,name}, path?, editable, api(name,body), preview(container,html,marks)})
(function(){
  'use strict';
  const NL=String.fromCharCode(10);
  const PALETTE=['#097966','#3567c5','#b16a12','#7653c0','#ae4e69','#277394','#bb3838','#0b8764'];
  const MAX_DIFF_ROWS=400;
  const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
  const pad=n=>String(n).padStart(2,'0');
  const fmtTime=ms=>{const d=new Date(Number(ms)||0);return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;};
  const dayKey=ms=>fmtTime(ms).slice(0,10);
  const hash=s=>{let h=0;for(const ch of String(s))h=(h*31+ch.charCodeAt(0))>>>0;return h;};

  function openDesignHistory(opts){
    opts=opts||{};
    const project=opts.project, api=opts.api;
    if(!project||typeof api!=='function')throw Error('缺少项目或接口实现');
    const editable=!!opts.editable;
    const preview=typeof opts.preview==='function'?opts.preview:(c)=>{c.textContent='预览不可用';return ()=>{};};

    let path=opts.path||'',items=[],more=false,selectedId=null,baseId=null,marksOn=true,cmp=null,clean=null,cleanAfter=null;

    const dialog=el('dialog','odh-dialog');
    const head=el('div','odh-head');
    const headText=el('div','odh-head-text');
    headText.append(el('h2','odh-title','版本记录'),el('span','odh-sub',project.name||''));
    const closeBtn=el('button','odh-btn','关闭');
    head.append(headText,closeBtn);

    const body=el('div','odh-body');
    const side=el('section','odh-side');
    const filters=el('div','odh-filters');
    const fileSel=el('select','odh-select');
    const authorSel=el('select','odh-select');
    const dateSel=el('select','odh-select');
    const compSel=el('select','odh-select');
    const list=el('div','odh-list');
    const moreBtn=el('button','odh-btn odh-more','加载更多记录');
    moreBtn.hidden=true;
    filters.append(field('文件',fileSel),field('作者',authorSel),field('日期',dateSel),field('组件',compSel));
    side.append(filters,el('small',null,'按已加载记录筛选'),list,moreBtn);

    const main=el('section','odh-main');
    const toolbar=el('div','odh-toolbar');
    const markToggle=el('input','odh-check');
    markToggle.type='checkbox';markToggle.checked=true;
    const markLabel=el('label','odh-marklabel','修改标注');
    markLabel.prepend(markToggle);
    const legend=el('div','odh-legend');
    const recent=el('input','odh-check');recent.type='checkbox';
    const recentLabel=el('label','odh-marklabel','各组件最近修改人');
    recentLabel.prepend(recent);
    toolbar.append(markLabel,recentLabel,legend);
    const note=el('div','odh-note','请选择左侧的一次记录查看差异。');
    const views=el('div','odh-views');
    const viewBefore=el('div','odh-view');
    const viewAfter=el('div','odh-view');
    viewBefore.append(el('div','odh-view-label','变更前'),el('div','odh-preview'));
    viewAfter.append(el('div','odh-view-label','变更后（所选版本）'),el('div','odh-preview'));
    views.append(viewBefore,viewAfter);
    const diff=el('div','odh-diff');
    const actions=el('div','odh-actions');
    const compSel2=el('select','odh-select');
    const compBtn=el('button','odh-btn','仅恢复此组件');
    const pageBtn=el('button','odh-btn odh-primary','恢复整页');
    const confirmBox=el('div','odh-confirm');
    confirmBox.hidden=true;
    actions.append(compSel2,compBtn,pageBtn,confirmBox);
    const status=el('div','odh-status',editable?'':'当前为只读访问，可以查看历史但不能恢复。');
    main.append(toolbar,note,views,diff,actions,status);
    body.append(side,main);
    dialog.append(head,body);

    let listEpoch=0,compareEpoch=0,saving=false;
    const notify=text=>{status.classList.remove('odh-bad');status.textContent=text;};
    const fail=err=>{status.textContent=(err&&err.message)||'操作失败';status.classList.add('odh-bad');};

    // ---------- 列表与筛选 ----------
    function setOptions(select,values,all){
      select.replaceChildren();
      const optAll=el('option',null,all);optAll.value='';select.append(optAll);
      values.forEach(v=>{const o=el('option',null,v.label);o.value=v.value;select.append(o);});
    }
    function rebuildFilters(){
      const authors=new Map(items.map(i=>[String(i.uid??'unknown'),i.author||'未知作者']));
      const dates=[...new Set(items.map(i=>dayKey(i.at)))].sort().reverse();
      const comps=[...new Set(items.map(i=>i.component||'整页'))].sort();
      setOptions(authorSel,Array.from(authors,([value,label])=>({value,label:value==='unknown'?label:label+' · #'+value})),'全部作者');
      setOptions(dateSel,dates.map(d=>({value:d,label:d})),'全部日期');
      setOptions(compSel,comps.map(c=>({value:c,label:c})),'全部组件');
    }
    function visible(){
      return items.filter(i=>
        (!authorSel.value||String(i.uid??'unknown')===authorSel.value)&&
        (!dateSel.value||dayKey(i.at)===dateSel.value)&&
        (!compSel.value||(i.component||'整页')===compSel.value));
    }
    function renderList(){
      list.replaceChildren();
      const rows=visible();
      if(!rows.length){list.append(el('div','odh-empty','没有符合条件的记录'));return;}
      rows.forEach(item=>{
        const row=el('div','odh-item');
        if(item.id===selectedId)row.classList.add('on');
        const mainBtn=el('button','odh-item-main');
        const top=el('div','odh-item-top');
        top.append(el('strong','odh-item-time','#'+item.id+' · '+fmtTime(item.at)));
        if(item.legacy)top.append(el('span','odh-badge','旧快照'));
        if(item.restoredFrom!=null)top.append(el('span','odh-badge odh-badge-warn','恢复自 #'+item.restoredFrom));
        const meta=el('div','odh-item-meta');
        meta.append(el('span',null,item.author||'未知作者'),el('span','odh-dot','·'),el('span',null,item.source||'未知来源'));
        if(item.component)meta.append(el('span','odh-dot','·'),el('span',null,item.component));
        mainBtn.append(top,meta);
        mainBtn.onclick=()=>select(item.id);
        const baseBtn=el('button','odh-item-base',item.id===baseId?'基准中':'设为基准');
        baseBtn.title='选为跨版本对比基准';
        baseBtn.onclick=()=>{baseId=baseId===item.id?null:item.id;renderList();if(selectedId!=null)select(selectedId);};
        row.append(mainBtn,baseBtn);
        list.append(row);
      });
    }
    async function loadHistory(append){
      const epoch=++listEpoch;
      moreBtn.disabled=true;
      if(!path){renderList();note.textContent='请先选择要查看的文件。';return;}
      const body={project:project.id,path};
      if(append&&items.length)body.before=items[items.length-1].id;
      try{
        const data=await api('history',body);
        if(epoch!==listEpoch||!dialog.open)return;
        const rows=Array.isArray(data.items)?data.items:[];
        items=append?items.concat(rows):rows;
        more=!!data.more;
        moreBtn.hidden=!more;
        const saved=[authorSel.value,dateSel.value,compSel.value];
        rebuildFilters();
        if(append)[authorSel,dateSel,compSel].forEach((control,i)=>control.value=saved[i]);
        renderList();
        if(!append&&items.length)await select(items[0].id);
      }catch(err){if(epoch===listEpoch)fail(err);}
      finally{if(epoch===listEpoch)moreBtn.disabled=false;}
    }
    function field(label,control){
      const w=el('label','odh-field');
      w.append(el('span','odh-field-label',label),control);
      return w;
    }
    async function loadFiles(){
      fileSel.onchange=()=>{path=fileSel.value;selectedId=null;baseId=null;cmp=null;clearViews();items=[];loadHistory(false);};
      try{
        const data=await api('files',{project:project.id});
        const htmlFiles=(data.files||[]).filter(f=>/\.html?$/i.test(String(f)));
        fileSel.replaceChildren();
        if(!dialog.open)return;
        if(!htmlFiles.length){fileSel.append(el('option',null,'暂无 HTML 文件'));note.textContent='项目还没有 HTML 文件。创建第一张设计页后即可查看记录。';return;}
        htmlFiles.forEach(f=>{const o=el('option',null,f);o.value=f;fileSel.append(o);});
        if(!htmlFiles.includes(path))path=htmlFiles[0];
        fileSel.value=path;loadHistory(false);
      }catch(err){fail(err);}
    }

    // ---------- 对比 ----------
    function clearViews(){
      compareEpoch++;
      pageBtn.disabled=true;compBtn.disabled=true;compSel2.hidden=true;
      [clean,cleanAfter].forEach(fn=>{if(typeof fn==='function'){try{fn();}catch(e){}}});
      clean=null;cleanAfter=null;
      viewBefore.querySelector('.odh-preview').replaceChildren();
      viewAfter.querySelector('.odh-preview').replaceChildren();
      diff.replaceChildren();legend.replaceChildren();
      confirmBox.hidden=true;confirmBox.replaceChildren();
    }
    async function select(id){
      if(saving)return;
      clearViews();cmp=null;const request=compareEpoch;
      selectedId=id;
      renderList();
      const item=items.find(i=>i.id===id);
      const body={project:project.id,path,id};
      if(baseId!=null&&baseId!==id)body.base=baseId;
      try{
        const data=await api('compare',body);
        if(request!==compareEpoch||selectedId!==id||!dialog.open)return;
        cmp=data||null;
        renderCompare(item);
      }catch(err){
        if(request!==compareEpoch||!dialog.open)return;
        cmp=null;fail(err);
        note.textContent='对比失败。'+((err&&err.message)||'未知错误');
      }
    }
    function sideOf(kind){
      const k=String(kind||'');
      if(/移除|删除/.test(k))return 'before';
      if(/新增|添加/.test(k))return 'after';
      return 'both';
    }
    function buildMarks(item){
      const changes=(cmp&&Array.isArray(cmp.changes))?cmp.changes:[];
      const multi=baseId!=null&&baseId!==selectedId;
      const who=multi?'跨版本':item?.author||'作者未知';
      const color=PALETTE[hash(String(multi?'multi':item?.uid??who))%PALETTE.length];
      const time=multi?'':' · '+fmtTime(item.at);
      return changes.map(c=>({name:c.name,kind:String(c.kind||'改动'),label:`${who}${time} · ${c.kind||'改动'}`,color}));
    }
    function renderCompare(item){
      clearViews();
      const latest=cmp.lastEdits||[];
      recent.disabled=!latest.length||!marksOn;
      const showRecent=recent.checked&&!recent.disabled;
      const marks=showRecent?latest.map(c=>({name:c.name,label:c.author+' · '+fmtTime(c.at)+' · #'+c.id,
        color:PALETTE[hash(String(c.uid))%PALETTE.length],kind:'新增'})):buildMarks(item);
      note.textContent=baseId!=null&&baseId!==selectedId
        ? '正在对比基准 #'+baseId+' 和版本 #'+selectedId+'。差异可能来自多位成员。'
        : (item&&item.author?`本次改动由 ${item.author} 于 ${fmtTime(item.at)} 提交。`:'本次记录没有可确认的作者，按整页说明展示。');
      if(cmp?.pageChanged)note.textContent+=cmp.changes?.length?' 另有页面级变化。':' 整页记录，无法定位具体组件。';
      if(showRecent)note.textContent='右侧标出截至版本 #'+item.id+' 各组件最后一次可确认的修改人，未记录的组件不标注。';
      const seen=new Set();
      marks.forEach(m=>{
        if(seen.has(m.name))return;seen.add(m.name);
        const li=el('span','odh-legend-item');
        const dot=el('i','odh-dotmark');dot.style.background=m.color;
        li.append(dot,el('span',null,m.name+' · '+m.label));
        legend.append(li);
      });
      if(!marks.length)legend.append(el('span','odh-legend-item','本次无可定位的组件标注'));
      legend.hidden=!marksOn;
      const plain=marks.map(m=>({name:m.name,label:m.label,color:m.color}));
      const beforeMarks=marksOn?plain.filter((m,i)=>sideOf(marks[i].kind)!=='after'):[];
      const afterMarks=marksOn?plain.filter((m,i)=>sideOf(marks[i].kind)!=='before'):[];
      const beforeHtml=(cmp&&typeof cmp.before==='string')?cmp.before:'';
      const afterHtml=(cmp&&typeof cmp.after==='string')?cmp.after:'';
      try{clean=preview(viewBefore.querySelector('.odh-preview'),beforeHtml,beforeMarks)||null;}catch(e){clean=null;}
      try{cleanAfter=preview(viewAfter.querySelector('.odh-preview'),afterHtml,afterMarks)||null;}catch(e){cleanAfter=null;}
      renderDiff(beforeHtml,afterHtml);
      renderActions(item);
    }
    function renderDiff(a,b){
      diff.replaceChildren();
      const rows=diffLines(a,b);
      diff.append(el('div','odh-diff-head','逐行差异'));
      const box=el('div','odh-diff-box');
      const start=Math.max(0,rows.findIndex(r=>r.t!=='same')-3);
      const shown=rows.slice(start,start+MAX_DIFF_ROWS);
      shown.forEach(r=>{
        const row=el('div','odh-diff-row '+r.t);
        const l=el('div','odh-cell');l.textContent=r.l==null?'':r.l;
        const m=el('div','odh-cell');m.textContent=r.r==null?'':r.r;
        row.append(l,m);box.append(row);
      });
      if(rows.length>shown.length)box.append(el('div','odh-diff-more',`仅显示第 ${start+1} 至 ${start+shown.length} 行，共 ${rows.length} 行。`));
      diff.append(box);
    }
    function diffLines(a,b){
      if(a.length+b.length>600000)return [{t:'mod',l:'大文件仅展示前 12000 个字符\n'+a.slice(0,12000),r:'大文件仅展示前 12000 个字符\n'+b.slice(0,12000)}];
      const A=String(a||'').split(NL),B=String(b||'').split(NL);
      let s=0;while(s<A.length&&s<B.length&&A[s]===B[s])s++;
      let ea=A.length,eb=B.length;
      while(ea>s&&eb>s&&A[ea-1]===B[eb-1]){ea--;eb--;}
      const rows=[];
      for(let i=0;i<s;i++)rows.push({t:'same',l:A[i],r:B[i]});
      const midA=A.slice(s,ea),midB=B.slice(s,eb);
      if(midA.length*midB.length>250000){
        if(midA.length||midB.length)rows.push({t:'mod',l:midA.join(NL),r:midB.join(NL)});
      }else{
        const n=midA.length,m=midB.length;
        const dp=new Uint32Array((n+1)*(m+1));
        for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)
          dp[i*(m+1)+j]=midA[i]===midB[j]?dp[(i+1)*(m+1)+j+1]+1:Math.max(dp[(i+1)*(m+1)+j],dp[i*(m+1)+j+1]);
        let i=0,j=0;
        while(i<n&&j<m){
          if(midA[i]===midB[j]){rows.push({t:'same',l:midA[i],r:midB[j]});i++;j++;}
          else if(dp[(i+1)*(m+1)+j]>=dp[i*(m+1)+j+1])rows.push({t:'del',l:midA[i++],r:null});
          else rows.push({t:'add',l:null,r:midB[j++]});
        }
        while(i<n)rows.push({t:'del',l:midA[i++],r:null});
        while(j<m)rows.push({t:'add',l:null,r:midB[j++]});
      }
      for(let i=ea;i<A.length;i++)rows.push({t:'same',l:A[i],r:A[i]});
      return rows;
    }

    // ---------- 恢复 ----------
    function renderActions(){
      const comps=(cmp&&Array.isArray(cmp.components))?cmp.components:[];
      compSel2.replaceChildren();
      comps.forEach(c=>{const o=el('option',null,c);o.value=c;compSel2.append(o);});
      compSel2.hidden=!comps.length;
      const canRestore=editable&&!!cmp&&cmp.restorable!==false;
      compBtn.disabled=!canRestore||!comps.length;
      pageBtn.disabled=!canRestore;
      pageBtn.title=cmp&&cmp.pageChanged?'整页恢复将覆盖当前整页内容':'恢复该版本的整页内容';
    }
    function askRestore(component){
      if(!editable||!cmp?.restorable||selectedId==null||saving)return;
      const item=items.find(i=>i.id===selectedId);
      confirmBox.replaceChildren();confirmBox.hidden=false;
      confirmBox.append(el('div','odh-confirm-title',component?'仅恢复组件「'+component+'」':'恢复整页'));
      const list2=el('ul','odh-confirm-list');
      ['目标文件 '+path,
       '来源版本 #'+selectedId+(item?'（'+fmtTime(item.at)+'，'+(item.author||'未知作者')+'）':''),
       '当前修订 #'+cmp.head,
       component?'只替换组件内部，保留当前外壳属性和其他区域':'整页内容将被覆盖'].forEach(t=>list2.append(el('li',null,t)));
      confirmBox.append(list2);
      confirmBox.append(el('div','odh-confirm-warn','恢复会新增一条记录并保留原有历史。未保存的编辑器草稿不会被提交。'));
      const row=el('div','odh-confirm-row');
      const ok=el('button','odh-btn odh-primary','确认恢复');
      const cancel=el('button','odh-btn','取消');
      cancel.onclick=()=>{confirmBox.hidden=true;confirmBox.replaceChildren();};
      ok.onclick=async()=>{ok.disabled=true;cancel.disabled=true;await doRestore(component);ok.disabled=false;cancel.disabled=false;};
      row.append(ok,cancel);
      confirmBox.append(row);
      confirmBox.scrollIntoView({block:'nearest'});
    }
    async function doRestore(component){
      if(saving||!cmp||!editable)return;
      saving=true;side.inert=true;markToggle.disabled=true;
      const body={project:project.id,path,id:selectedId,version:cmp.version,head:cmp.head};
      if(component)body.component=component;
      try{
        await api('restore',body);
        confirmBox.hidden=true;confirmBox.replaceChildren();
        notify('已恢复。请刷新编辑器核对最新内容，原有草稿仍保留。');
        window.dispatchEvent(new CustomEvent('open-design:history-restored',{detail:{project:project.id,path,component:component||null,id:selectedId}}));
        selectedId=null;baseId=null;cmp=null;clearViews();
        items=[];saving=false;await loadHistory(false);
      }catch(err){
        const conflict=err&&err.status===409;
        fail(err);
        note.textContent=conflict?'版本冲突。当前工作已保留，请重新对比后再恢复。':'恢复失败。'+((err&&err.message)||'未知错误');
        if(conflict){selectedId=null;cmp=null;clearViews();renderList();}
      }finally{saving=false;side.inert=false;markToggle.disabled=false;}
    }

    // ---------- 事件 ----------
    closeBtn.onclick=()=>dialog.close();
    moreBtn.onclick=()=>loadHistory(true);
    authorSel.onchange=renderList;dateSel.onchange=renderList;compSel.onchange=renderList;
    markToggle.onchange=()=>{marksOn=markToggle.checked;if(cmp)renderCompare(items.find(i=>i.id===selectedId));};
    recent.onchange=()=>{if(cmp)renderCompare(items.find(i=>i.id===selectedId));};
    pageBtn.onclick=()=>askRestore(null);
    compBtn.onclick=()=>{const c=compSel2.value;if(c)askRestore(c);};
    dialog.addEventListener('close',()=>{
      [clean,cleanAfter].forEach(fn=>{if(typeof fn==='function'){try{fn();}catch(e){}}});
      clean=null;cleanAfter=null;
      dialog.remove();
    });
    document.body.append(dialog);
    clearViews();
    dialog.showModal();
    loadFiles();
    return {close:()=>dialog.close()};
  }

  window.openDesignHistory=openDesignHistory;
})();
