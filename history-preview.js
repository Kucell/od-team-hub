// Build an inert document in a template, keeping layout but not browsing or
// network capabilities. Only the parent computes and draws attribution.
window.designHistoryPreview=function(container,html,marks){
  const frame=document.createElement('iframe'),overlay=document.createElement('div');
  frame.title='历史设计稿';
  frame.setAttribute('sandbox','allow-same-origin');
  frame.referrerPolicy='no-referrer';
  overlay.className='history-overlay';
  const template=document.createElement('template');
  template.innerHTML=html;
  const tags=new Set('style div section article main aside header footer nav p span b strong em i u small a s del ins br hr h1 h2 h3 h4 h5 h6 ol ul li dl dt dd pre code blockquote figure figcaption table thead tbody tfoot tr th td caption colgroup col label button img time mark sub sup address details summary'.split(' '));
  const attrs=new Set('style id class lang dir title data-od-component width height colspan rowspan align alt open'.split(' '));
  const external=/(?:@import|url\s*\(|image-set\s*\(|\\)/i;
  for(const el of template.content.querySelectorAll('*')){
    if(!tags.has(el.localName)||el.namespaceURI!=='http://www.w3.org/1999/xhtml'){el.remove();continue;}
    if(el.localName==='style'&&external.test(el.textContent)){el.remove();continue;}
    if(external.test(el.getAttribute('style')||''))el.removeAttribute('style');
    for(const attr of [...el.attributes])if(!attrs.has(attr.name))el.removeAttributeNode(attr);
  }
  const labels=new Map(marks.map(m=>[m.name,m]));
  let stop=()=>{};
  frame.onload=()=>{
    if(!frame.isConnected)return;
    const doc=frame.contentDocument,win=frame.contentWindow;
    if(!doc||!doc.body)return;
    doc.body.replaceChildren(doc.adoptNode(template.content));
    const boxes=[];
    for(const node of doc.querySelectorAll('[data-od-component]')){
      const mark=labels.get(node.getAttribute('data-od-component'));
      if(!mark)continue;
      const box=document.createElement('div'),label=document.createElement('span');
      box.className='history-box';box.style.borderColor=mark.color;
      label.textContent=mark.name+' · '+mark.label;
      label.style.backgroundColor=mark.color;
      box.append(label);overlay.append(box);boxes.push({node,box});
    }
    function draw(){
      for(const {node,box} of boxes){
        const r=node.getBoundingClientRect();
        box.hidden=!r.width||!r.height||r.bottom<=0||r.top>=frame.clientHeight;
        Object.assign(box.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});
      }
    }
    const resize=new ResizeObserver(draw);
    resize.observe(frame);resize.observe(doc.body);
    for(const {node} of boxes)resize.observe(node);
    win.addEventListener('scroll',draw,true);draw();
    stop=()=>{resize.disconnect();win.removeEventListener('scroll',draw,true);};
  };
  frame.srcdoc=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"><style>*{animation:none!important;transition:none!important;pointer-events:none!important}</style><body></body>`;
  container.replaceChildren(frame,overlay);
  return ()=>{frame.onload=null;stop();frame.remove();overlay.remove();};
};
