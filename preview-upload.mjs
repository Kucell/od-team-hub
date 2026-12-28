import {check} from './store.mjs';

// A header line followed by [sha256, base64] pairs. Avoid a single 170 MiB UTF-16
// string and two full copies of a request in the Windows admin container.
export async function previewUpload(req){
  const length=Number(req.headers['content-length']);
  check(Number.isSafeInteger(length)&&length>0&&length<=174*1024*1024,413,'交互包请求过大或缺少长度');
  const pieces=[];
  let total=0,size=0,body,count=0;
  function part(bytes){
    if(!bytes.length)return;
    size+=bytes.length;
    check(size<=(body?11:3)*1024*1024,413,'交互上传记录过大');
    pieces.push(bytes);
  }
  function finish(){
    let row;
    try{row=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(pieces,size)));}
    catch{check(false,400,'无效的交互上传记录');}
    if(!body){
      check(row&&typeof row==='object'&&!Array.isArray(row)&&!Object.hasOwn(row,'blobs'),400,'需要交互清单');
      body={...row,blobs:Object.create(null)};
    }else{
      check(++count<=1000&&Array.isArray(row)&&row.length===2&&typeof row[0]==='string'&&/^[a-f0-9]{64}$/.test(row[0])
        &&typeof row[1]==='string'&&!Object.hasOwn(body.blobs,row[0]),400,'无效或重复的文件记录');
      body.blobs[row[0]]=row[1];
    }
    pieces.length=0;size=0;
  }
  for await(const chunk of req){
    total+=chunk.length;check(total<=length,413,'请求过大');
    let start=0;
    for(let end;(end=chunk.indexOf(10,start))!==-1;start=end+1){
      part(chunk.subarray(start,end));finish();
    }
    part(chunk.subarray(start));
  }
  check(total===length&&body&&!size,400,'交互上传中断');
  return body;
}
