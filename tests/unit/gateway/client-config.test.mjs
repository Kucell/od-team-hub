import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clientConfig,clients} from '../../fixtures/client-config.mjs';

const settings={host:'127.0.0.1',sshPort:45678};
const names=clients.flatMap(([,items])=>items.map(([name])=>name));
test('all MCP clients preserve SSH arguments, paths, host verification and schemas',()=>{
  assert.equal(new Set(names).size,18);
  for(const path of ['~/.ssh/id_ed25519','/Users/成员 A/.ssh/dev','C:\\Users\\Dev A\\.ssh\\id_ed25519']){
    for(const name of names){
      const {text,help,cli}=clientConfig(name,settings,path);
      assert.ok(help);
      const args=['-T','-p','45678','-o','IdentitiesOnly=yes','-o','BatchMode=yes',
        '-o','StrictHostKeyChecking=yes','-i',path,'open-design@127.0.0.1','mcp'];
      if(cli){
        const prefix={'Claude Code':'claude mcp add --transport stdio',Codex:'codex mcp add'}[name];
        assert.ok(prefix);
        assert.equal(text,prefix+' open-design -- ssh '+args.map(a=>a===path?"'"+path+"'":a).join(' '));
        continue;
      }
      const ssh={command:'ssh',args};
      const custom={
        'OpenCode':{mcp:{'open-design':{type:'local',command:['ssh',...args],enabled:true}}},
        'VS Code / GitHub Copilot':{servers:{'open-design':{type:'stdio',...ssh}}},
        'Zed':{context_servers:{'open-design':ssh}},
        '自定义 stdio':ssh
      };
      assert.deepEqual(JSON.parse(text),custom[name]??{mcpServers:{'open-design':ssh}},name);
    }
  }
});
test('reject unsafe command inputs, private key text and public key paths',()=>{
  for(const path of ['','id','~/.ssh/id.PUB','/x/','/id\nabc','/a;echo x',"/a'b",'/$(x)','/a‘b','-----BEGIN OPENSSH PRIVATE KEY-----'])
    assert.throws(()=>clientConfig('Codex',settings,path));
  for(const host of ['host;id','$(id)','host\nx'])
    assert.throws(()=>clientConfig('Claude Code',{...settings,host},'/key'));
  assert.throws(()=>clientConfig('Cursor',{...settings,sshPort:0},'/key'));
});
