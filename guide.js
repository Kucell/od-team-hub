(()=>{
  'use strict';
  const guide=document.querySelector('[data-guide]');
  const single=selector=>document.querySelector(selector);
  const guideText=async()=>{
    const response=await fetch('/LLM.md',{credentials:'omit',redirect:'error'});
    if(!response.ok||!response.headers.get('content-type')?.startsWith('text/plain'))throw Error('读取接入说明失败');
    const text=await response.text();
    if(!text.startsWith('# od-team-hub')||text.includes('{{'))throw Error('接入说明不完整');
    return text;
  };
  let pending;
  function notice(message){
    const tip=single('#toast');
    clearTimeout(pending);tip.textContent=message;tip.hidden=false;
    pending=setTimeout(()=>{tip.hidden=true;},3100);
  }
  function manual(text){
    const el=document.createElement('dialog');
    el.className='manual-copy';
    el.innerHTML='<form method="dialog"><h2>手动复制接入说明</h2><p>浏览器未允许自动复制。请全选下方内容并复制。</p><textarea aria-label="接入说明" readonly rows="12"></textarea><button>关闭</button></form>';
    const area=el.querySelector('textarea');area.value=text;document.body.append(el);
    el.addEventListener('close',()=>el.remove(),{once:true});el.showModal();area.focus();area.select();
  }
  document.addEventListener('click',async e=>{
    const button=e.target.closest('[data-copy-llm],[data-copy-code]');
    if(!button||button.disabled)return;
    button.disabled=true;
    const content=button.hasAttribute('data-copy-llm')?guideText():Promise.resolve(button.parentElement.querySelector('code').textContent);
    try {
      if(navigator.clipboard?.write&&window.ClipboardItem){
        const blob=content.then(text=>new Blob([text],{type:'text/plain'}));
        await navigator.clipboard.write([new ClipboardItem({'text/plain':blob})]);
      }else{
        const text=await content;
        await navigator.clipboard.writeText(text);
      }
      notice(button.hasAttribute('data-copy-llm')?'已复制 LLM.md，粘贴给你的 Agent 即可':'已复制命令');
    }catch{
      try{manual(await content);}catch{notice('读取失败，请重新打开接入指南。');}
    }finally{button.disabled=false;}
  });
  if(!guide)return;
  window.lucide?.createIcons();
  const links=[...document.querySelectorAll('.contents a')];
  function highlight(){
    const selected=links.filter(link=>single(link.hash).getBoundingClientRect().top<136).at(-1)||links[0];
    for(const link of links)link===selected?link.setAttribute('aria-current','location'):link.removeAttribute('aria-current');
  }
  addEventListener('scroll',highlight,{passive:true});addEventListener('load',highlight);highlight();
  const preview=single('#preview');
  guide.addEventListener('click',e=>{
    const b=e.target.closest('figure button');
    if(!b)return;
    const photo=b.querySelector('img');
    preview.querySelector('img').src=photo.src;
    preview.querySelector('img').alt=photo.alt;
    preview.querySelector('span').textContent=photo.alt;preview.showModal();
  });
  preview.addEventListener('click',e=>{if(e.target===preview||e.target.closest('button'))preview.close();});
})();
