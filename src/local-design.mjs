import {randomUUID} from 'node:crypto';
import {check} from './store.mjs';

// A short-lived, device-bound request. No project access, shell or filesystem
// primitives are delegated to the connector. The browser remains the writer.
export function localDesign(store,{timeout=240000}={}){
  const devices=new Map();
  const installed=new Set(['codex','claude']);
  function attach(session,key,stream,alive){
    const device={...session,label:key.label,alive,stream};
    const valid=()=>alive()&&devices.get(session.id)===device;
    devices.set(session.id,device);
    let buffer='';
    const hello=setTimeout(session.stop,10000);
    session.detach=()=>{
      clearTimeout(hello);devices.delete(session.id);
      device.job?.finish(409,'本机连接器已断开，请重新连接。');
    };
    stream.setEncoding('utf8');
    stream.on('data',part=>{
      if(!valid())return session.stop();
      buffer+=part;
      if(buffer.length>1200000)return session.stop();
      let end;
      while((end=buffer.indexOf('\n'))>=0){
        let msg;
        try{msg=JSON.parse(buffer.slice(0,end));}catch{return session.stop();}
        buffer=buffer.slice(end+1);
        if(!device.cli){
          if(msg?.type!=='ready'||!installed.has(msg.cli))return session.stop();
          clearTimeout(hello);device.cli=msg.cli;
          stream.write(JSON.stringify({type:'connected',id:session.id})+'\n');
          continue;
        }
        const job=device.job;
        if(!job||msg?.id!==job.id)continue;
        if(!job.valid())job.finish(403,'会话或项目权限已变更');
        else if(msg.type==='decline')job.finish(409,'已在本机取消请求');
        else if(msg.type==='error')job.finish(502,'本机 CLI 未完成请求，请检查终端、登录状态和额度');
        else if(msg.type==='result'&&typeof msg.text==='string'&&msg.text.trim()&&(!job.test||msg.text==='OK')&&Buffer.byteLength(msg.text)<=524288)
          job.finish(0,msg.text);
        else job.finish(502,'本机返回了无效或过长的内容');
      }
    });
  }
  const list=uid=>[...devices.values()].filter(d=>d.uid===uid&&d.cli&&d.alive()).map(d=>({
    id:d.id,cli:d.cli,label:d.label,busy:!!d.job
  }));
  function submit(uid,{device:id,project,test,message},alive,res){
    const device=devices.get(id);
    const valid=()=>!!device&&device.uid===uid&&device.cli&&device.alive()&&devices.get(id)===device&&
      alive()&&store.level(uid,project)===2;
    check(valid(),403,'设备已离线或没有项目编辑权限');
    check(!device.job,409,'本机正在处理其他请求');
    check(test?message===undefined:typeof message==='string'&&message.trim()&&Buffer.byteLength(message)<=524288,
      400,'设计请求为空或超过 512 KiB');
    const jobId=randomUUID(),action=test?'本机连接测试':'本机生成设计',target=project+'/设备 #'+id+' / '+device.cli;
    store.audit(uid,action,target,'请求');
    return new Promise((resolve,reject)=>{
      const cancel=()=>finish(409,'网页已取消请求');
      const timer=setTimeout(()=>finish(408,'请求超时，请确认本机终端是否已批准'),timeout);
      const guard=setInterval(()=>{
        try{if(!valid())finish(403,'会话或项目权限已变更');}
        catch{finish(403,'连接已失效');}
      },1000);
      function finish(status,value){
        if(device.job?.id!==jobId)return;
        device.job=null;
        clearTimeout(timer);clearInterval(guard);res?.off?.('close',cancel);
        if(status&&device.alive())device.stream.write(JSON.stringify({type:'cancel',id:jobId})+'\n');
        store.audit(uid,action,target,status?'未完成':'成功');
        if(status)reject(Object.assign(Error(value),{status}));
        else resolve(test?{ok:true,cli:device.cli}:{text:value});
      }
      device.job={id:jobId,valid,finish,test};
      res?.once?.('close',cancel);
      device.stream.write(JSON.stringify({id:jobId,type:test?'test':'design',message})+'\n');
    });
  }
  return {attach,list,submit};
}
