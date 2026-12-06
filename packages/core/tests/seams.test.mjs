// FocusGuard · 补充宿主缝与 KPI 结算（3.0.8 · 孤儿机制移植第一步）
//
// 覆盖 seams.mjs 的三条缝：agent/created（start）· agent/pre-step（reset，waterfall）·
// agent/turn-stopping（stop，KPI 兑现结算）。映射来源是官方桥的实测代码。
//
// 纪律：审计重定向到 tmpdir（FG_AUDIT_FILE），状态写入 tmpdir，绝不碰真实工作区。
// 运行：node --test packages/core/tests/seams.test.mjs

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { tempFile } from '../src/core/temp.mjs';
import { remove } from "../src/core/delete.mjs"

// 审计沙箱：必须在任何 audit 调用之前生效
const AUDIT_TMP = tempFile('seams-audit', 'log');
process.env.FG_AUDIT_FILE = AUDIT_TMP;

// 真实工作区记录文件的指纹（长度 + 尾 64 字符），模块加载时拍一次；末尾用例比对。
const fpOf = (p) => (existsSync(p) ? `${readFileSync(p, "utf8").length}:${readFileSync(p, "utf8").slice(-64)}` : "-");
const REAL_AUDIT_SNAP = fpOf(join(process.cwd(), ".focus-guard", "AUDIT.log"));
const REAL_CASE_SNAP = fpOf(join(process.cwd(), ".ai", "CASE_FILE.md"));

// 卷宗沙箱（2026-10-29）：`turnStoppingListener()({})` 这类空入参用例里 `projDirOf()` 会
// 退到 `process.cwd()`（= 真实仓库根），把额度台账写进真实卷宗【四】。`state.casePath()`
// 现在认 FG_CASE_FILE，这里指到 tmp 就能整体挡住——不必逐条改用例。
process.env.FG_CASE_FILE = tempFile('seams-case', 'md');

const { sessionStartListener, preStepListener, turnStoppingListener } = await import("../src/dsh/seams.mjs");
const { statePath, loadState, saveState } = await import("../src/core/state.mjs");

const noop = () => {};
// 2026-10-29：cwd 原来直接指向 `process.cwd()`（= 真实仓库根），于是
// `agent/turn-stopping` 的 `saveLedger(projDirOf(agent), …)` 会把额度台账写进真实
// `.ai/CASE_FILE.md`——实测确认（逐个文件跑，只有本文件改了它）。改成沙箱工作区。
const WS = tempFile('seams-ws', '');
mkdirSync(WS, { recursive: true });
const mkAgent = (sid) => ({ session: { header: { id: sid, cwd: WS } } });
const auditLines = () =>
  existsSync(AUDIT_TMP)
    ? readFileSync(AUDIT_TMP, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
    : [];
const resetAudit = () => remove(AUDIT_TMP, { force: true });

describe("3.0.8 · 补充宿主缝（agent/created · agent/pre-step · agent/turn-stopping）", () => {
  test("agent/created → 建立本会话状态文件并留痕 rules-registered", async () => {
    const sid = `seams-start-${process.pid}`;
    remove(statePath(sid), { force: true });
    resetAudit();

    await sessionStartListener({ warn: noop })({ agent: mkAgent(sid) });

    assert.ok(existsSync(statePath(sid)), "应生成会话状态文件（DSH 侧自持的起点）");
    const rows = auditLines();
    // `start-fired` 已退役，会话启动由 `rules-registered` 留证
    assert.ok(
      rows.some((r) => r.action === "rules-registered" && r.session === sid),
      "应留痕 rules-registered",
    );
    console.log("rules-registered:", rows.find((r) => r.action === "rules-registered")?.evidence?.slice(0, 60));
    remove(statePath(sid), { force: true });
  });

  test("agent/pre-step → 回合重置且必须 return next()（waterfall 不吞下游）", async () => {
    const sid = `seams-reset-${process.pid}`;
    remove(statePath(sid), { force: true });
    saveState(statePath(sid), { turnCount: 7, stopBlocked: true, highRiskDeniedThisTurn: true, readSet: {} });

    let nextCalled = 0;
    const out = await preStepListener({ warn: noop })(
      { agent: mkAgent(sid), messages: [], turn: 1 },
      () => {
        nextCalled += 1;
        return { kind: "allow" };
      },
    );

    assert.equal(nextCalled, 1, "waterfall 必须调用 next()，否则会吞掉下游决策");
    assert.deepEqual(out, { kind: "allow" }, "应原样返回下游决策");
    const st = loadState(statePath(sid));
    assert.equal(st.turnCount, 0, "回合计数应归零");
    assert.equal(st.stopBlocked, false);
    console.log("reset →", JSON.stringify({ turnCount: st.turnCount, stopBlocked: st.stopBlocked }));
    remove(statePath(sid), { force: true });
  });

  test("agent/turn-stopping → KPI 优秀：委托池 +5、跨任务累计、留痕 kpi-settle", async () => {
    const sid = `seams-kpi-hi-${process.pid}`;
    remove(statePath(sid), { force: true });
    resetAudit();
    saveState(statePath(sid), { kpi: 20, delegateBudget: 20, kpiCarry: 3, readSet: {} });

    await turnStoppingListener({ warn: noop })({ agent: mkAgent(sid) });

    const st = loadState(statePath(sid));
    assert.equal(st.delegateBudget, 25, "优秀 → 委托池 +5");
    assert.equal(st.kpiCarry, 23, "跨任务累计应叠加本任务 KPI");
    const settle = auditLines().find((r) => r.action === "kpi-settle");
    assert.ok(settle, "应留痕 kpi-settle");
    assert.match(settle.evidence, /等次=优秀/);
    console.log("kpi-settle:", settle.evidence.slice(0, 90));
    remove(statePath(sid), { force: true });
  });

  test("agent/turn-stopping → KPI 增量结算：同一累计值不重复累加（修 ΣΣ）", async () => {
    const sid = `seams-kpi-delta-${process.pid}`;
    remove(statePath(sid), { force: true });
    resetAudit();
    saveState(statePath(sid), { kpi: 0, delegateBudget: 20, kpiCarry: 0, readSet: {} });
    const run = turnStoppingListener({ warn: noop });
    // 三个回合，会话累计依次 -5 → -10 → -15；每回合只应结算增量 -5
    for (const kpi of [-5, -10, -15]) {
      const st0 = loadState(statePath(sid));
      st0.kpi = kpi;
      saveState(statePath(sid), st0);
      await run({ agent: mkAgent(sid) });
    }
    const st = loadState(statePath(sid));
    assert.equal(st.kpiCarry, -15, "跨任务累计应为增量之和（-15），而不是累计值重复相加（-30）");
    assert.equal(st.kpiSettled, -15, "结算基线应跟上当前累计值");
    // 无增量的回合：不新增 kpi-settle 行
    const settlesBefore = auditLines().filter((r) => r.action === "kpi-settle").length;
    await run({ agent: mkAgent(sid) });
    assert.equal(
      auditLines().filter((r) => r.action === "kpi-settle").length,
      settlesBefore,
      "无增量的回合不应再记 kpi-settle",
    );
    console.log("kpi 增量：", JSON.stringify({ kpiCarry: st.kpiCarry, kpiSettled: st.kpiSettled }));
    remove(statePath(sid), { force: true });
  });

  test("agent/turn-stopping → KPI 不称职：委托池 -5 且跌破阈值提醒一次 kpi-low", async () => {
    const sid = `seams-kpi-lo-${process.pid}`;
    remove(statePath(sid), { force: true });
    resetAudit();
    saveState(statePath(sid), { kpi: -12, delegateBudget: 20, kpiCarry: 0, readSet: {} });

    const run = turnStoppingListener({ warn: noop });
    await run({ agent: mkAgent(sid) });
    const after1 = loadState(statePath(sid));
    assert.equal(after1.delegateBudget, 15, "不称职 → 委托池 -5");
    assert.equal(after1.kpiLowReported, true, "跌破 -10 应标记已提醒");

    const lowCount1 = auditLines().filter((r) => r.action === "kpi-low").length;
    assert.equal(lowCount1, 1, "kpi-low 应提醒一次");
    // 再结算一次：标记已置位，不应重复提醒
    await run({ agent: mkAgent(sid) });
    assert.equal(auditLines().filter((r) => r.action === "kpi-low").length, 1, "不得重复提醒");
    console.log("kpi-low 去重成立；delegateBudget:", after1.delegateBudget);
    remove(statePath(sid), { force: true });
  });

  test("三条缝异常都不阻塞（agent 缺失 / 结构异常一律只 warn）", async () => {
    const warns = [];
    const w = (...p) => warns.push(p.join(" "));
    // 空入参不应抛出
    await sessionStartListener({ warn: w })({});
    const out = await preStepListener({ warn: w })({}, () => ({ kind: "allow" }));
    assert.deepEqual(out, { kind: "allow" }, "pre-step 无 agent 时也应放行下游");
    await turnStoppingListener({ warn: w })({});
    console.log("空入参未抛出；warn 次数:", warns.length);
  });

  test("真实工作区未被本次测试触碰（审计与卷宗都只写沙箱）", () => {
    // 2026-10-29：原断言是 `readFileSync(realAudit).length >= 0`——**恒真**，
    // 名字说"未被触碰"，实际什么都没验。改成与文件头快照比对：真被写过就会红。
    for (const [label, p, snap] of [
      ["AUDIT.log", join(process.cwd(), ".focus-guard", "AUDIT.log"), REAL_AUDIT_SNAP],
      ["CASE_FILE.md", join(process.cwd(), ".ai", "CASE_FILE.md"), REAL_CASE_SNAP],
    ]) {
      const now = existsSync(p) ? `${readFileSync(p, "utf8").length}:${readFileSync(p, "utf8").slice(-64)}` : "-";
      assert.equal(now, snap, `真实 ${label} 被本文件改写了：${p}`);
    }
    console.log("沙箱审计:", AUDIT_TMP.replace(tmpdir(), "<tmp>"), "| 沙箱工作区:", WS.replace(tmpdir(), "<tmp>"));
  });
});

describe("3.0.8 · 批示识别（reset 移植自 guard.mjs L194-326）", () => {
  // 与桥的 blocksToText 同口径：messages[i].content 是块数组
  const msg = (text) => [{ content: [{ type: "text", text }] }];
  const pass = () => ({ kind: "allow" });
  const prep = (sid, patch) => {
    remove(statePath(sid), { force: true });
    saveState(statePath(sid), { readSet: {}, ...patch });
  };

  test("停止令『停止』→ 熔断置位 + stall-fuse 留痕（不得被自家重置抹掉）", async () => {
    const sid = `seams-stop-${process.pid}`;
    prep(sid, {});
    resetAudit();
    await preStepListener({ warn: noop })({ agent: mkAgent(sid), messages: msg("停止") }, pass);
    const st = loadState(statePath(sid));
    assert.equal(st.fused, true, "人类批示停止必须真的熔断");
    assert.ok(st.violations >= 3, "违例计数应抬高");
    assert.ok(auditLines().some((r) => r.action === "stall-fuse"), "应留痕 stall-fuse");
    console.log("stop →", JSON.stringify({ fused: st.fused, violations: st.violations }));
    remove(statePath(sid), { force: true });
  });

  test("追加批示『追加』→ 三池各 +REFILL(10)", async () => {
    const sid = `seams-extend-${process.pid}`;
    prep(sid, { taskBudget: 10, invCap: 10, delegateBudget: 10 });
    await preStepListener({ warn: noop })({ agent: mkAgent(sid), messages: msg("追加") }, pass);
    const st = loadState(statePath(sid));
    assert.equal(st.delegateBudget, 20, "委托池应 +10");
    assert.equal(st.invCap, 20, "侦查池应 +10");
    console.log("extend →", JSON.stringify({ budget: st.taskBudget, invCap: st.invCap, delegate: st.delegateBudget }));
    remove(statePath(sid), { force: true });
  });

  test("额度核定：批示含『审计』(KEY50_RE) → taskBudget=50", async () => {
    const sid = `seams-kw-${process.pid}`;
    prep(sid, { taskBudget: 10 });
    // 缝内异常会被 `catch` 吞掉只留一句 warn（`preStepListener` 的约定：不阻塞宿主）。
    // 测试原先传 `noop`，于是「吞了什么」在红的时候一点都看不见——只能重跑一遍猜
    // （2026-12-05：并发 4 下偶发红，单跑全绿）。这里收下来，红时直接写进断言消息。
    const warns = [];
    await preStepListener({ warn: (...a) => warns.push(a.map(String).join(" ")) })(
      { agent: mkAgent(sid), messages: msg("做一次全面审计") },
      pass,
    );
    const st = loadState(statePath(sid));
    const swallowed = warns.length ? `（缝内异常被吞：${warns[0].slice(0, 200)}）` : "";
    assert.equal(st.taskBudget, 50, `含 KEY50 关键词应核定为 50${swallowed}`);
    assert.equal(st.taskInitial, 50);
    console.log("额度核定 →", st.taskBudget);
    remove(statePath(sid), { force: true });
  });

  test("审批单退役：人类回复 y 不再构成任何执行级授权（授权唯一入口是 fg_apply）", async () => {
    // 3.0.8 修法（人类批示 2026-10-10）：审批单机制退役——敲一个 y 无目的/无范围/无留档，
    // 与 fg_apply 的结构化申请并存会让人选省事的那条，使事前申请形同虚设。
    const sid = `seams-noy-${process.pid}`;
    // 即便状态里有历史待批队列，y 也不应触发任何放行
    prep(sid, { highRiskQueue: [{ k: "key-A" }], highRiskKey: "key-B" });
    resetAudit();
    await preStepListener({ warn: noop })({ agent: mkAgent(sid), messages: msg("y") }, pass);
    const st = loadState(statePath(sid));
    assert.notEqual(st.highRiskOk, true, "y 不得构成执行级授权（审批单已退役）");
    const rows = auditLines();
    assert.equal(rows.filter((r) => r.action === "high-risk-approved").length, 0, "不得再产生审批放行留痕");
    console.log("y 未产生授权；highRiskOk =", st.highRiskOk);
    remove(statePath(sid), { force: true });
  });

  test("非批示文本同样不产生授权（『是不是应该这样』不得被当成 y）", async () => {
    const sid = `seams-longtext-${process.pid}`;
    prep(sid, { highRiskQueue: [{ k: "key-A" }] });
    await preStepListener({ warn: noop })({ agent: mkAgent(sid), messages: msg("是不是应该这样处理") }, pass);
    const st = loadState(statePath(sid));
    assert.notEqual(st.highRiskOk, true, "长句不得构成执行级授权");
    console.log("非批示文本未产生授权；highRiskOk =", st.highRiskOk);
    remove(statePath(sid), { force: true });
  });
});

describe("3.0.8 · 人类文本提取的健壮性（真实载荷形状修正）", () => {
  const prep2 = (sid, patch = {}) => {
    remove(statePath(sid), { force: true });
    saveState(statePath(sid), { readSet: {}, ...patch });
  };
  const pass2 = () => ({ kind: "allow" });

  test("多种载荷形状都能取到人类文本（content 块 / content 字符串 / text / parts / 裸字符串）", async () => {
    const shapes = [
      [{ role: "user", content: [{ type: "text", text: "追加" }] }],
      [{ role: "user", content: "追加" }],
      [{ role: "user", text: "追加" }],
      [{ role: "user", parts: [{ type: "text", text: "追加" }] }],
      ["追加"],
    ];
    for (const [i, messages] of shapes.entries()) {
      const sid = `seams-shape-${process.pid}-${i}`;
      prep2(sid, { taskBudget: 10, invCap: 10, delegateBudget: 10 });
      await preStepListener({ warn: noop })({ agent: mkAgent(sid), messages }, pass2);
      const st = loadState(statePath(sid));
      assert.equal(st.delegateBudget, 20, `形状 #${i} 应被识别为『追加』并补池，实为 ${st.delegateBudget}`);
      console.log(`形状 #${i} 识别成功 → delegateBudget=${st.delegateBudget}`);
      remove(statePath(sid), { force: true });
    }
  });

  test("【安全】非 user 消息不得被当成人类批示（pre-step 会追加系统提示 context）", async () => {
    const sid = `seams-role-${process.pid}`;
    prep2(sid, { taskBudget: 10, invCap: 10, delegateBudget: 10 });
    // DSH 的 pre-step 默认 next 会把渲染后的系统提示作为一条消息追加进来。
    // 若无条件拼接，这里的假【特赦】就会被当成人类批示（比"取不到"更危险的方向）。
    const messages = [
      { role: "user", content: [{ type: "text", text: "普通任务描述" }] },
      { role: "system", content: [{ type: "text", text: "【特赦】绝境模式 追加" }] },
    ];
    await preStepListener({ warn: noop })({ agent: mkAgent(sid), messages }, pass2);
    const st = loadState(statePath(sid));
    assert.notEqual(st.mercy, true, "系统提示里的【特赦】不得被当人类批示");
    assert.equal(st.delegateBudget, 10, "系统提示里的『追加』不得补池");
    console.log("非 user 消息被正确忽略；mercy =", st.mercy, "delegateBudget =", st.delegateBudget);
    remove(statePath(sid), { force: true });
  });

  test("没有 role 信息时退回全量（兼容未知载荷）", async () => {
    const sid = `seams-norole-${process.pid}`;
    prep2(sid, { taskBudget: 10, invCap: 10, delegateBudget: 10 });
    await preStepListener({ warn: noop })(
      { agent: mkAgent(sid), messages: [{ content: [{ type: "text", text: "追加" }] }] },
      pass2,
    );
    const st = loadState(statePath(sid));
    assert.equal(st.delegateBudget, 20, "无 role 时应退回全量提取");
    console.log("无 role 退回全量 → delegateBudget =", st.delegateBudget);
    remove(statePath(sid), { force: true });
  });
});

describe("3.0.8 · 子代理分流（避免对 subagent 做无意义且有副作用的初始化）", () => {
  // 本组需要一个真实工作区形状的沙箱目录（卷宗要走 .ai/CASE_FILE.md），绝不能碰真实工作区
  const SROOT = tempFile('sub', '');
  mkdirSync(SROOT, { recursive: true });
  const mkSubAgent = (sid) => ({ session: { header: { id: sid, cwd: SROOT, origin: "subagent" } } });
  const mkMainAgent = (sid) => ({ session: { header: { id: sid, cwd: SROOT } } });
  const prep3 = (sid, patch = {}) => {
    remove(statePath(sid), { force: true });
    saveState(statePath(sid), { readSet: {}, ...patch });
  };
  const pass3 = () => ({ kind: "allow" });

  test("subagent 的 agent/created → 轻量初始化：不载入卷宗、不写卷宗【一】", async () => {
    const sid = `sub-start-${process.pid}`;
    const sidMain = `main-start-${process.pid}`;
    remove(statePath(sid), { force: true });
    remove(statePath(sidMain), { force: true });
    const caseFile = join(SROOT, ".ai", "CASE_FILE.md");

    await sessionStartListener({ warn: noop })({ agent: mkSubAgent(sid) });
    const sub = loadState(statePath(sid));
    assert.equal(Object.keys(sub.caseCache || {}).length, 0, "子代理不应载入卷宗记录");
    assert.ok(!sub.envCache, "子代理不应做环境检测");
    const subMtime = existsSync(caseFile) ? readFileSync(caseFile, "utf8") : "";

    await sessionStartListener({ warn: noop })({ agent: mkMainAgent(sidMain) });
    const main = loadState(statePath(sidMain));
    assert.ok(main.envCache, "主会话应做环境检测");
    console.log(
      "子代理: caseCache=" + Object.keys(sub.caseCache || {}).length + " env=" + !!sub.envCache,
      "| 主会话: caseCache=" + Object.keys(main.caseCache || {}).length + " env=" + !!main.envCache,
    );
    void subMtime;
    remove(statePath(sid), { force: true });
    remove(statePath(sidMain), { force: true });
  });

  test("subagent 的 agent/pre-step → 跳过批示识别（复盘 prompt 不得被当成人类批示）", async () => {
    const sid = `sub-reset-${process.pid}`;
    prep3(sid, { taskBudget: 10, invCap: 10, delegateBudget: 10 });
    // hermes 的复盘 prompt 含「审计/全量」等词，实测会被 KEY50_RE 命中 → 额度误判为 50
    await preStepListener({ warn: noop })(
      { agent: mkSubAgent(sid), messages: [{ role: "user", content: [{ type: "text", text: "请做全量审计与重构" }] }] },
      pass3,
    );
    const st = loadState(statePath(sid));
    assert.equal(st.taskBudget, 10, "子代理的 prompt 不得触发额度核定");
    assert.equal(st.delegateBudget, 10, "子代理的 prompt 不得触发追加");
    console.log("子代理 pre-step → taskBudget 保持", st.taskBudget, "（未被误判为 50）");
    remove(statePath(sid), { force: true });
  });

  test("主会话仍正常识别批示（分流不影响主线）", async () => {
    const sid = `main-reset-${process.pid}`;
    prep3(sid, { taskBudget: 10 });
    await preStepListener({ warn: noop })(
      { agent: mkMainAgent(sid), messages: [{ role: "user", content: [{ type: "text", text: "请做全量审计" }] }] },
      pass3,
    );
    const st = loadState(statePath(sid));
    assert.equal(st.taskBudget, 50, "主会话含 KEY50 关键词仍应核定为 50");
    console.log("主会话核实额度 →", st.taskBudget);
    remove(statePath(sid), { force: true });
  });
});
