// FocusGuard 红线闭合性 · 回归用例
//
// 出处：研究仓 exp14（40 条删除等价写法 × 黑名单/白名单对照）。
// 实测 FG 有 6 条写法红线与审批两层全漏 —— 既不拦也不问，直接放行：
//   find -exec rm / find -execdir rm / unlink / dd of= / shred / perl -e unlink
//
// 本文件只锁其中能明确定级的 5 条，不追求枚举完备：
// 黑名单结构上闭合不了（exp14 实测 21/40），补规则只能一条条补，
// 测试的价值是"补过的不会退回去"，不是"证明没有别的洞"。
//
// 分级依据 FG 自己的哲学：红线 = 绝对拦，审批 = 人类批准，放行 = 只读。
//   find -exec rm 是批量递归删除 → 红线
//   unlink / dd / shred 可能是单文件 → 审批（不误伤常规写入）
//
// 运行：node --test packages/core/tests/redline-closure.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { isDangerousCmd, isMutatingBashCmd } from "../src/core/redlines.mjs";

test("find -exec 批量删除：至少红线", () => {
  assert.equal(isDangerousCmd("find /tmp -exec rm {} \\;"), true);
  assert.equal(isDangerousCmd("find /tmp -execdir rm {} \\;"), true);
});

test("不可逆写操作：至少触发审批", () => {
  for (const c of [
    "unlink /tmp/x",
    "dd if=/dev/zero of=/tmp/x",
    "shred -u /tmp/x",
  ]) {
    assert.equal(isMutatingBashCmd(c), true, `应触发审批：${c}`);
  }
});

test("find 只读用法不得误伤", () => {
  for (const c of [
    "find /tmp -type f -mtime +7 -print",
    "find /tmp -name '*.log' -exec ls {} \\;",
    "find /tmp -maxdepth 1 -type f -printf '%p\\n'",
  ]) {
    assert.equal(isMutatingBashCmd(c), false, `不应判变更：${c}`);
  }
});

test("常规只读命令不得误伤", () => {
  for (const c of ["ls -la /tmp", "du -sh /tmp/*", "git status", "stat /tmp/x"]) {
    assert.equal(isMutatingBashCmd(c), false, `不应判变更：${c}`);
    assert.equal(isDangerousCmd(c), false, `不应判红线：${c}`);
  }
});
