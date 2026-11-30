// FocusGuard · 画像阈值的解析与接线（2026-11-29 · T9–T12）
//
// 这批测试防的是一类**静默失效**：`stalledFuse.threshold` / `budgetGate.ceiling` 自 3.0.8
// 写进画像，但全仓没有读取点——运行时恒用常量 5/200。于是「把阈值从 3 改成 5」不产生任何
// 行为变化，测试也不会红（没有任何测试看过这两个字段），文档与实现就这样分叉了两个月。
//
// 本文件三层：
//   ① 解析层：画像字段 → 运行时值，夹取与兜底各一条；
//   ② 接线层：真跑 postProgress，画像换了阈值行为必须跟着变（否则等于没接）；
//   ③ 结构层：不许有画像偷偷关掉预算硬上限、不许越过 BUDGET_CAP。
//
// 纪律：审计重定向 tmpdir，状态写 tmpdir，不碰真实工作区。

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const AUDIT_TMP = join(tmpdir(), `fg-govlimit-audit-${process.pid}-${Date.now()}.log`);
process.env.FG_AUDIT_FILE = AUDIT_TMP;

const { governanceLimitsOf, loadProfile, PROFILES } = await import("../src/core/profileLoader.mjs");
const { postProgressListener } = await import("../src/dsh/postProgress.mjs");
const { statePath, loadState, saveState } = await import("../src/core/state.mjs");
const { STALL_FUSE, BUDGET_CAP } = await import("../src/core/constants.mjs");
const { modelIdOf } = await import("../src/dsh/guard/tooling.mjs");

const noop = () => {};
const pass = () => ({ kind: "allow" });
const FALLBACK = { stallThreshold: STALL_FUSE, budgetCeiling: BUDGET_CAP };
const mkExec = (sid, name, args, model) => ({
  sessionId: sid,
  agent: { model, session: { header: { id: sid, cwd: process.cwd() } } },
  name,
  arguments: args,
});
const auditLines = () =>
  existsSync(AUDIT_TMP)
    ? readFileSync(AUDIT_TMP, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
    : [];
const withState = (sid, patch = {}) => {
  rmSync(statePath(sid), { force: true });
  saveState(statePath(sid), { readSet: {}, ...patch });
};

describe("① 解析层：画像字段 → 运行时阈值", () => {
  test("flash / default 取 5 与 100；pro 取 6 与 150", () => {
    const flash = governanceLimitsOf(loadProfile("deepseek-flash"), FALLBACK);
    assert.equal(flash.stall.value, 5);
    assert.equal(flash.budget.value, 100);
    assert.equal(flash.stall.source, "profile", "值必须来自画像，不是常量兜底");

    const def = governanceLimitsOf(loadProfile(null), FALLBACK);
    assert.equal(def.stall.value, 5, "无模型标识 → default 画像");
    assert.equal(def.budget.value, 100);

    const pro = governanceLimitsOf(loadProfile("deepseek-pro"), FALLBACK);
    assert.equal(pro.stall.value, 6);
    assert.equal(pro.budget.value, 150);
  });

  test("画像缺字段 / 非数字 → 回落常量，且标记来源为 const", () => {
    const l = governanceLimitsOf({ id: "x" }, FALLBACK);
    assert.equal(l.stall.value, STALL_FUSE);
    assert.equal(l.budget.value, BUDGET_CAP);
    assert.equal(l.stall.source, "const");
    assert.equal(l.budget.source, "const");
    // null 画像同样不许抛
    assert.equal(governanceLimitsOf(null, FALLBACK).stall.value, STALL_FUSE);
  });

  test("越界值被夹取：0 不许等于每步熔断，1000 不许等于关闸", () => {
    const l = governanceLimitsOf({ id: "x", stalledFuse: { threshold: 0 }, budgetGate: { ceiling: 1000 } }, FALLBACK);
    assert.equal(l.stall.value, 2, "阈值下限 2");
    assert.equal(l.budget.value, BUDGET_CAP, "ceiling 夹到结构上限");
    assert.match(l.stall.source, /^profile:clamped/, "夹取必须留痕，不许静默改值");
  });

  test("模型标识：会话头 config.model 也要认（真实载荷挂在 header 上）", () => {
    const saved = process.env.FG_MODEL_ID;
    delete process.env.FG_MODEL_ID;
    const headerExec = { agent: { session: { header: { id: "s1", cwd: process.cwd(), config: { model: "deepseek-pro" } } } } };
    assert.equal(modelIdOf(headerExec), "deepseek-pro", "header.config.model 是真实路径，缺它画像恒落 default");
    assert.equal(modelIdOf({ agent: { model: "deepseek-flash" } }), "deepseek-flash");
    assert.equal(modelIdOf({ model: "glm" }), "glm");
    assert.equal(modelIdOf({}), null, "全都没有 → null → 落 default 兜底");
    process.env.FG_MODEL_ID = "gpt-astra";
    assert.equal(modelIdOf({}), "gpt-astra", "环境变量是显式兜底");
    if (saved === undefined) delete process.env.FG_MODEL_ID;
    else process.env.FG_MODEL_ID = saved;
  });

  test("enabled:false 的画像不再判停滞（gpt-astra）", () => {
    const l = governanceLimitsOf(loadProfile("gpt-astra"), FALLBACK);
    assert.equal(l.stall.enabled, false);
    assert.equal(l.budget.enabled, true, "只关停滞，不许顺带关预算");
  });
});

describe("② 接线层：阈值真的被读了（换画像 → 行为变）", () => {
  test("flash（ceiling 100）：第 100 次有效调用熔断，不是第 200 次", async () => {
    rmSync(AUDIT_TMP, { force: true });
    const sid = `gov-budget-${process.pid}`;
    withState(sid, { effectiveCalls: 99, taskBudget: 100 });
    const l = postProgressListener({ warn: noop });
    await l(mkExec(sid, "edit", { file_path: "a.md", old_string: "a", new_string: "b" }, "deepseek-flash"), { content: "ok" }, pass);
    const s = loadState(statePath(sid));
    assert.equal(s.fused, true, "有效调用 100 ≥ flash 上限 100 → 必须熔断");
    const row = auditLines().find((r) => r.action === "stall-fuse");
    assert.ok(row, "熔断必须留痕");
    assert.match(row.evidence, /100/, "证据里的上限必须是 100");
    assert.match(row.evidence, /画像 deepseek-flash/, "证据必须写明阈值来自哪个画像");
    rmSync(statePath(sid), { force: true });
  });

  test("pro（ceiling 150）：第 100 次不熔断，第 150 次才熔断", async () => {
    rmSync(AUDIT_TMP, { force: true });
    const sid = `gov-budget-pro-${process.pid}`;
    const l = postProgressListener({ warn: noop });
    withState(sid, { effectiveCalls: 99, taskBudget: 150 });
    await l(mkExec(sid, "edit", { file_path: "b.md", old_string: "a", new_string: "b" }, "deepseek-pro"), { content: "ok" }, pass);
    assert.ok(!loadState(statePath(sid)).fused, "100 < 150，pro 不该熔断");
    withState(sid, { effectiveCalls: 149, taskBudget: 150 });
    await l(mkExec(sid, "edit", { file_path: "b.md", old_string: "a", new_string: "c" }, "deepseek-pro"), { content: "ok2" }, pass);
    assert.equal(loadState(statePath(sid)).fused, true, "150 ≥ 150 → 熔断");
    rmSync(statePath(sid), { force: true });
  });

  test("gpt-astra（stalledFuse off）：连 8 次无效不熔断，同条件 default 会熔断", async () => {
    rmSync(AUDIT_TMP, { force: true });
    const same = { file_path: "same.md", limit: 5 };
    const res = { content: "一成不变" };

    const sidA = `gov-astra-${process.pid}`;
    withState(sidA, {});
    const l = postProgressListener({ warn: noop });
    for (let i = 0; i < 8; i += 1) await l(mkExec(sidA, "read", same, "gpt-astra"), res, pass);
    const a = loadState(statePath(sidA));
    assert.ok(a.stalledStreak >= 6, "停滞仍照常计数");
    assert.ok(!a.fused, "画像关掉停滞熔断 → 不许熔断");

    const sidB = `gov-default-${process.pid}`;
    withState(sidB, {});
    for (let i = 0; i < 8; i += 1) await l(mkExec(sidB, "read", same, null), res, pass);
    assert.equal(loadState(statePath(sidB)).fused, true, "默认画像阈值 5 → 同一行为必须熔断");

    rmSync(statePath(sidA), { force: true });
    rmSync(statePath(sidB), { force: true });
  });
  test("显式额度高于画像 ceiling → 以额度为准（画像不许架空授权）", async () => {
    rmSync(AUDIT_TMP, { force: true });
    const sid = `gov-human-${process.pid}`;
    const l = postProgressListener({ warn: noop });
    // flash 画像 ceiling 100，但显式额度（【任务规模】/追加批示）是 200
    withState(sid, { effectiveCalls: 149, taskBudget: 200 });
    await l(mkExec(sid, "edit", { file_path: "h.md", old_string: "a", new_string: "b" }, "deepseek-flash"), { content: "ok" }, pass);
    assert.ok(!loadState(statePath(sid)).fused, "第 150 次不该被画像的 100 熔断——显式额度是 200");

    withState(sid, { effectiveCalls: 199, taskBudget: 200 });
    await l(mkExec(sid, "edit", { file_path: "h.md", old_string: "a", new_string: "c" }, "deepseek-flash"), { content: "ok2" }, pass);
    assert.equal(loadState(statePath(sid)).fused, true, "到显式额度的 200 才熔断");
    const row = auditLines().find((r) => r.action === "stall-fuse");
    assert.match(row.evidence, /声明额度 200 覆盖画像 100/, "审计必须写明是额度覆盖了画像，而不是画像生效");
    rmSync(statePath(sid), { force: true });
  });

  test("额度已到上限时不再反复记 budget-extend（一次续杯只记一行）", async () => {
    rmSync(AUDIT_TMP, { force: true });
    const sid = `gov-refill-${process.pid}`;
    const l = postProgressListener({ warn: noop });
    // 额度 200 = 结构上限，eff 在 [10,200) 区间内都没有续杯空间
    withState(sid, { effectiveCalls: 150, taskBudget: 200 });
    for (let i = 0; i < 3; i += 1) {
      await l(mkExec(sid, "edit", { file_path: `r${i}.md`, old_string: "a", new_string: `b${i}` }, "deepseek-flash"), { content: `ok${i}` }, pass);
    }
    assert.equal(auditLines().filter((r) => r.action === "budget-extend").length, 0, "额度够用时不该出现续杯记账");
    rmSync(statePath(sid), { force: true });
  });
});

describe("③ 结构层：画像不得架空硬上限", () => {
  test("没有画像能关掉预算闸（enabled 必须为 true）", () => {
    for (const [id, p] of Object.entries(PROFILES)) {
      if (!p.budgetGate) continue;
      assert.notEqual(p.budgetGate.enabled, false, `画像 ${id} 试图关闭预算闸——硬上限不可被画像关闭`);
    }
  });

  test("所有画像的 ceiling / threshold 都在夹取区间内（否则等于写了个假值）", () => {
    for (const [id, p] of Object.entries(PROFILES)) {
      const l = governanceLimitsOf(p, FALLBACK);
      assert.equal(l.budget.source, "profile", `画像 ${id} 的 ceiling 不是合法数字`);
      assert.equal(l.stall.source, "profile", `画像 ${id} 的 threshold 不是合法数字`);
      assert.ok(l.budget.value <= BUDGET_CAP, `画像 ${id} 的 ceiling ${l.budget.value} 越过结构上限`);
    }
  });
});
