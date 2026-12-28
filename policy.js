'use strict';

// Presentation only. A production gateway must derive the actor itself.
const accessPolicy = {
  levels: ['无权限', '查看', '编辑'],
  tools: {
    get_file: 1, list_files: 1, create_artifact: 2, write_file: 2
  },
  level(member, project) {
    if (!member || member.disabled || ![0,1,2].includes(member.role)) return 0;
    if (!Number.isInteger(project) || project<0 || !Array.isArray(member.grants)) return 0;
    const grant = member.grants[project];
    return [1,2].includes(grant) ? Math.min(grant, member.role===2 ? 1 : 2) : 0;
  },
  check(member, project, tool) {
    const effective = this.level(member,project);
    if (!effective) return '没有该项目的访问权限';
    if (!Object.hasOwn(this.tools,tool)) return '团队策略未开放此工具';
    if (effective<this.tools[tool]) return '当前项目仅允许查看';
    return null;
  }
};
if (typeof module!=='undefined') module.exports=accessPolicy;
