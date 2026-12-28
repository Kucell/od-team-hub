import {readFileSync} from 'node:fs';
import {X509Certificate,createHash} from 'node:crypto';

// Only the published files below are public. Never derive a filename from a request.
const read=file=>readFileSync(new URL(file,import.meta.url));
export function guideAssets({host,port,sshPort,hostFingerprint,cert}){
  if(!/^[A-Za-z0-9.-]+$/.test(host)||![port,sshPort].every(n=>Number.isInteger(n)&&n>0&&n<=65535))
    throw Error('Invalid guide origin');
  const fields={
    ORIGIN:'https://'+host+':'+port, HOST:host, SSH_PORT:sshPort, SSH_FP:hostFingerprint,
    TLS_FP:new X509Certificate(cert).fingerprint256,
    CONNECTOR_SHA:createHash('sha256').update(read('design-client.mjs')).digest('hex')
  };
  const files=new Map();
  function template(file,type){
    const body=read(file).toString('utf8').replace(/\{\{([A-Z_]+)\}\}/g,(_,key)=>{
      if(!Object.hasOwn(fields,key)||!fields[key])throw Error('Unknown guide field '+key);
      return fields[key];
    });
    return {type:type+'; charset=utf-8',body:Buffer.from(body)};
  }
  const html=template('../web/guide/index.html','text/html');
  files.set('/guide',html);
  files.set('/guide/',html);
  files.set('/LLM.md',template('../docs/LLM.md','text/plain'));
  files.set('/guide.js',{type:'text/javascript; charset=utf-8',body:read('../web/guide.js')});
  files.set('/guide/style.css',{type:'text/css; charset=utf-8',body:read('../web/guide/style.css')});
  for(const name of ['activate','invite','projects','key','approval','mcp','connector']){
    const file='guide/'+name+'.png';
    files.set('/'+file,{type:'image/png',body:read('../web/'+file)});
  }
  return files;
}
