'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const policy = require('../../../src/policy.js');

const designer = {role:1,grants:[2,1,0]};
test('编辑者只能写入已分配编辑权限的项目',()=>{
  for(const tool of ['create_artifact','write_file']) {
    assert.equal(policy.check(designer,0,tool),null);
    assert.match(policy.check(designer,1,tool),/仅允许查看/);
    assert.match(policy.check(designer,2,tool),/没有该项目/);
  }
});
test('查看者的角色上限优先于历史编辑授权',()=>{
  const viewer = {...designer,role:2};
  for(const tool of ['get_file','list_files'])assert.equal(policy.check(viewer,0,tool),null);
  assert.match(policy.check(viewer,0,'write_file'),/仅允许查看/);
});
test('管理员也需要项目授权',()=>{
  const admin = {...designer,role:0};
  assert.equal(policy.check(admin,1,'get_file'),null);
  assert.match(policy.check(admin,2,'get_file'),/没有该项目/);
});
test('禁用、无授权记录、非法项目和未知角色均被拒绝',()=>{
  for(const person of [null,{role:1},{...designer,disabled:true},{...designer,role:9}]){
    assert.ok(policy.check(person,0,'get_file'));
  }
  for(const project of [-1,7,undefined,'length','0'])assert.ok(policy.check(designer,project,'get_file'));
});
test('未知工具及服务器生成或删除操作默认关闭',()=>{
  for(const tool of ['start_run','delete_project','delete_file','toString','unknown']){
    assert.match(policy.check(designer,0,tool),/未开放/);
  }
});
