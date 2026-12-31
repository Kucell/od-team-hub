import {createServer} from 'node:http';
import {mkdirSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {once} from 'node:events';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {openStore,secret,hash} from '../../src/store.mjs';
import {controller} from '../../src/api.mjs';
import {projectService} from '../../src/projects.mjs';

export async function fixture(options){
  mkdirSync('.test-tmp/debug/temp',{recursive:true});
  const dir=mkdtempSync(resolve('.test-tmp/debug/temp/h-')),socket=dir+'/s';
  const files=new Map(),fault={writes:0};
  const server=createServer(async(req,res)=>{
    const [,,,project,op,...parts]=req.url.split('/');
    if(!project)return res.end(JSON.stringify({projects:[{id:'demo',name:'团队示例'},{id:'second',name:'独立项目'}]}));
    if(op==='raw'){
      if(fault.readError){fault.readError=false;res.writeHead(502);return res.end();}
      const content=files.get(project+'/'+decodeURIComponent(parts.join('/')));
      if(content==null){res.writeHead(404);return res.end();}
      return res.end(content);
    }
    if(req.method==='POST'){
      req.setEncoding('utf8');
      let raw='';for await(const c of req)raw+=c;
      const {name,content}=JSON.parse(raw);
      fault.writes++;
      if(fault.reject){res.writeHead(409);return res.end();}
      files.set(project+'/'+name,content);
      fault.afterWrite?.();
      if(fault.disconnect){res.destroy();return;}
      return res.end('{}');
    }
    res.end(JSON.stringify({files:[...files.keys()].filter(k=>k.startsWith(project+'/')).map(k=>({path:k.slice(project.length+1)}))}));
  });
  server.listen(socket);await once(server,'listening');
  const store=openStore(dir);
  for(const [name,role] of [['平台管理员','admin'],['林晓','editor'],['陈晨','editor'],['王宁','viewer']]){
    const id=store.run('INSERT INTO users(name,email,role) VALUES(?,?,?)',name,name+'@example.invalid',role).lastInsertRowid;
    store.run('UPDATE users SET pass=? WHERE id=?',secret(),id);
  }
  const space=store.spaces.mutate(1,'newteam',{name:'演示团队',owner:2}).space;
  store.run("INSERT INTO memberships VALUES(?,3,'editor'),(?,4,'viewer')",space,space);
  for(const name of ['demo','second'])store.spaces.bind(2,space,name,'shared');
  const sessions=[null,secret(),secret(),secret(),secret()];
  for(let i=1;i<5;i++)store.run('INSERT INTO web VALUES(?,?,?)',hash(sessions[i]),i,Date.now()+3600000);
  const make=()=>projectService(store,socket,dir,options);
  const service=make();
  const web=controller(store,service,{publicHost:'sample',hostFingerprint:'SHA256:sample'},{host:'127.0.0.1',sshPort:7458});
  const as=uid=>(action,params={})=>web(action,params,sessions[uid],{});
  const close=async()=>{
    store.db.close();server.close();await once(server,'close');
    rmSync(dir,{recursive:true});assert.ok(!existsSync(dir));
  };
  return {as,make,service,store,space,files,fault,close};
}
