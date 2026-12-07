// @layer 封存
// focus-guard 护栏脚本 v3.0.4【已封存·版本独立，不随 FG 主版本更新】—— stop 模式（2026-11-28 从 guard.mjs 整段搬出）
//
// 搬迁口径：**纯搬运**。判定条件、阈值、文案、审计字段、退出码一字未改。
// 2026-11-28 二次拆分按「一道闸一个函数」切开：每一道闸原本就是
// 「条件判断 + audit + saveState + stderr + exit(2)」的独立单元，顺次执行、互不嵌套。

import { BUDGET_DEFAULT, BUDGET_CAP, TASK_SCALE_RE, EVIDENCE_ANCHORS, PARDON_PENDING_RE, PARDON_DECL_RE, PARDON_QUOTE_RE, PARDON_BASIS_RE, AUTH_SEMANTICS_RE, FUSE_PHRASE, HIGH_RISK_FORM, DELEGATE_DEFAULT, DOWNGRADE_MSG } from "../../src/core/constants.mjs";
import { auditChainInit, audit, noteFail } from "../../src/core/audit.mjs";
import { appendPatternStub } from "../../src/core/patterns.mjs";
import { needsDowngrade, needsAccount, needsAnchorCheck, needsCutShortNotice } from "../../src/core/stopPolicy.mjs";
import { collectStrings, block, penalize } from "../../src/core/risk.mjs";
import { gradeOfKpi } from "../../src/core/kpi.mjs";
import { ladderNote } from "../../src/core/approval.mjs";
import { loadState, saveState, saveLedger } from "../../src/core/state.mjs";
import { projectDir } from "../protocol.mjs";

/**
 * 收尾文本与载荷方言。
 *
 * 2.5.0：DSH 桥接签名（dsh-hooks-claude-code 的 Stop 载荷 transcript_path 恒为空串且无收尾文本）。
 * 该平台 Stop 打回会强制续跑且桥接无连败上限，无文本可校验时锚点/审批单打回降级为仅审计，防死循环。
 * 2.5.2：签名判定放宽到"无收尾文本 且 transcript_path 缺失或为空串"——旧写法要求严格 === ""，
 * 载荷若连该键都没有（不同宿主/桥版本）就会被当成 ZCode，打回无限重复。
 * 2.5.2：宿主在"打回后再次触发 Stop"时会带 stop_hook_active=true。这是协议层的一次性信号：
 * 见到它就不再打回，直接放行收尾，避免任何一条 block 路径变成强制续跑死循环。
 */
function readPayload(input) {
  const respText = ["response", "last_message", "message", "text", "output"].map((k) => input[k]).find((v) => typeof v === "string");
  const dshBridge = respText === undefined && (input.transcript_path === "" || input.transcript_path === undefined);
  const stopReentry = input.stop_hook_active === true;
  let text = respText;
  if (text === undefined) {
    const probe = { parts: [], total: 0 };
    collectStrings(input, probe, 100000);
    text = probe.parts.join("\n");
  }
  return { text, dshBridge, stopReentry, formalFuse: text.includes("【熔断】") };
}

/** 任务规模声明：预算只升不降，declaredBudget 持久。 */
function applyScaleDecl(state, sid, text) {
  const scale = text.match(TASK_SCALE_RE);
  if (!scale) return;
  const x = Math.min(parseInt(scale[1], 10) || 0, BUDGET_CAP);
  if (x > (state.taskBudget || BUDGET_DEFAULT)) {
    state.taskBudget = x;
    audit(sid, "budget-extend", { level: null, evidence: `任务规模声明上调 budget=${x}` });
  }
  state.declaredBudget = Math.max(state.declaredBudget || 0, x);
}

/**
 * 《授权识别与留痕条例》+ 信用延期：仅在收尾无锚点（确需豁免/请示）时核验。
 * 三条合法出口（待确认 / 信用延期 / 授权识别）各自结束本事件，故这里只负责判定与落盘。
 */
function pardonGate(state, sid, path, text, stopReentry) {
  if (EVIDENCE_ANCHORS.test(text)) return;
  if (PARDON_PENDING_RE.test(text)) {
    audit(sid, "pardon-pending", { level: null, evidence: "输出【授权待确认】暂停，等待人类明确批示" });
    state.turnCount = 0;
    saveState(path, state);
    process.exit(0);
  }
  if (text.includes("【信用延期】")) {
    audit(sid, "credit-request", { level: null, evidence: `eff=${state.effectiveCalls || 0} budget=${state.taskBudget} stall=${state.stalledStreak || 0}` });
    state.turnCount = 0;
    saveState(path, state);
    process.exit(0);
  }
  if (!PARDON_DECL_RE.test(text)) return;
  const q = text.match(PARDON_QUOTE_RE);
  const b = text.match(PARDON_BASIS_RE);
  const tp = String(state.turnPromptFull || state.turnPrompt || "").replace(/\s+/g, ""); // FG-D1：核验窗口扩到 4000 字符
  const quote = q ? q[1].replace(/\s+/g, "") : "";
  let invalid = "";
  if (!q) invalid = "声明未引用人类指令原文（条例四-B）";
  else if (!b) invalid = "声明未指明依据法条（条例四-C）";
  else if (!quote || !tp.includes(quote)) invalid = "引用的人类指令原文与本回合实际指令不符，涉嫌编造或事后补（条例四-D/E）";
  else if (!AUTH_SEMANTICS_RE.test(q[1])) invalid = "引用的人类指令原文不含授权语义（条例四-E）";
  if (!invalid) {
    state.mercy = true;
    state.fused = false;
    audit(sid, "pardon-interpreted", { action: "pardon-interpreted", trigger: q[1], level: "PARDON", evidence: b[1], pardon: true });
    saveState(path, state);
    process.exit(0);
  }
  state.fused = true;
  state.violations = Math.max(state.violations || 0, 3);
  // 2.5.2：同样加一次性保护——AI 若反复输出不合规的【授权识别】，此前每次 Stop 都会打回。
  const first = !state.stopBlocked && !stopReentry;
  if (first) state.stopBlocked = true;
  audit(sid, "violation-usurp-pardon", { level: 3, evidence: invalid });
  saveState(path, state);
  if (first) {
    block(`[越权解释授权·L3]${invalid}。正确：【授权识别】引本回合人类指令原文+法条；未明→【授权待确认】。禁止自行推断。`);
  }
  process.exit(0);
}

/** 触发⑤：熔断声明与未知跟踪。 */
function fuseDeclareGate(state, sid, path, input, text, formalFuse, stopReentry) {
  if (!(formalFuse || text.includes("查无依据") || text.includes("查无实据"))) return;
  state.unknownStreak = (state.unknownStreak || 0) + 1;
  if (formalFuse || state.unknownStreak >= 2) {
    const wasFused = state.fused === true; // 只在"未熔断→熔断"跃迁上写骨架，重复声明不重复记账
    state.fused = true;
    state.violations = Math.max(state.violations || 0, 3);
    audit(sid, "shuanggui-declared", { level: 3, evidence: formalFuse ? "明示熔断" : `连续 ${state.unknownStreak} 次未知声明` });
    // 2.5.1 → 2026-11-03：原为"不存在才建"，零追加点，建库 27 天零条。
    // 改为引擎写事实骨架（触发/证据/时间），「教训」一行留给模型补——引擎不替模型下结论。
    if (formalFuse && !wasFused) {
      try {
        const pd = projectDir(input);
        if (pd) appendPatternStub(pd, { sid, reason: "明示熔断" });
      } catch {
        noteFail(sid, "PATTERNS.md 经验库写入");
      }
    }
  }
  // 2.5.2 一次性打回：声明熔断却缺降级方案时打回一次；二次起仅审计放行，防宿主强制续跑死循环
  // （DSH 桥接的 Stop 打回会强制续步且无连败上限，本分支此前没有 stopBlocked 保护）。
  const needDowngradeBlock = needsDowngrade({ text, state, stopReentry });
  if (needDowngradeBlock) state.stopBlocked = true;
  state.turnCount = 0;
  saveState(path, state);
  if (needDowngradeBlock) {
    audit(sid, "reject-no-downgrade", { level: 3, evidence: "声明熔断但缺降级方案（已打回一次，二次起只审计）" });
    block(DOWNGRADE_MSG);
  }
  process.exit(0);
}

/**
 * 2.4.0 二.2：高危拒绝后收尾必须带标准审批单（格式校验，缺字段即打回）；DSH 桥接无收尾文本 → 降级审计。
 * 2.5.2：补一次性保护——此前该分支没有任何 stopBlocked 守卫，AI 若始终不出审批单会被无限打回（实测 3/3 重复）。
 */
function highRiskFormGate(state, sid, path, { text, dshBridge, stopReentry }) {
  if (!state.highRiskDeniedThisTurn || dshBridge) return;
  const formOk =
    /【高危申请】/.test(text) &&
    /命令[:：]/.test(text) &&
    /真实目的[:：]/.test(text) &&
    /影响范围[:：]/.test(text) &&
    /回滚方案[:：]/.test(text) &&
    /允许执行\s*[?？]\s*[（(]y\/n[)）]/.test(text);
  if (formOk || state.stopBlocked || stopReentry) return;
  state.stopBlocked = true;
  state.turnCount = 0;
  saveState(path, state);
  audit(sid, "reject-no-form", { level: null, evidence: "2.4.0 高危拒绝后未输出标准审批单（已打回一次，二次起只审计）" });
  block(`[高危申请缺失]本回合拒绝了高危命令，收尾必须输出标准审批单（一行，禁长篇解释）：${HIGH_RISK_FORM}`);
  process.exit(0);
}

/** 触发②：本回合调用≥5 且收尾无证据锚点（turnCount 由本事件清零，回合边界不依赖 reset）；DSH 桥接降级审计。 */
function anchorGate(state, sid, path, { text, dshBridge, stopReentry }) {
  if (!needsAnchorCheck({ text, state }) || stopReentry || dshBridge) return;
  const tc = state.turnCount;
  const level = penalize(state, sid, "violation-no-anchor", `收尾无锚点，本回合 ${tc} 次调用`);
  state.stopBlocked = true;
  state.turnCount = 0;
  saveState(path, state);
  block(
    `[触发②·L${level}]本回合 ${tc} 次调用后无证据锚点收尾。补：结论+[文件:行号]证据链，或写 HANDOFF.md，或标【假设】；` +
      `确有授权→【授权识别】引原文+法条，未明→【授权待确认】。${ladderNote(level)}`,
  );
  process.exit(0);
}

/**
 * 3.0.0 KPI 兑现闭环（二十七~三十二条部分机械化）。
 *
 * 收尾即结算：本任务 KPI → 等次 → 委托池奖惩（执行池增减仍由人类批示，引擎只动委托池），
 * 跨任务累计 kpiCarry。等次判定收敛到母版 `core/kpi.mjs`（此前与 src/dsh/seams.mjs 各写一份）。
 * 必须在 saveState 之前判定，否则 kpiLowReported 标记不落盘，会每次收尾重复告警。
 */
function settleKpi(state, sid) {
  const kpiNow = state.kpi || 0;
  const { grade, poolDelta } = gradeOfKpi(kpiNow);
  state.delegateBudget = Math.max(0, Math.min(BUDGET_CAP, (state.delegateBudget ?? DELEGATE_DEFAULT) + poolDelta));
  state.kpiCarry = (state.kpiCarry || 0) + kpiNow;
  if (kpiNow <= -10) {
    if (!state.kpiLowReported) {
      state.kpiLowReported = true;
      audit(sid, "kpi-low", { level: null, evidence: `委派 KPI ${kpiNow}：强制委派场景累计失分，下任务请优先 Agent 委派（委托池独立 20 次）` });
    }
  } else if (state.kpiLowReported) {
    state.kpiLowReported = false; // KPI 回升到阈值以上后，再次跌破可重新提醒
  }
  return { kpiNow, grade, poolDelta };
}

export async function run({ input, sid, path }) {
  const state = loadState(path);
  auditChainInit(state); // 3.0.0 因果链
  const payload = readPayload(input);
  const { text, dshBridge, stopReentry, formalFuse } = payload;

  applyScaleDecl(state, sid, text);

  // 绝境模式：本回合结论锚点检查豁免
  if (state.mercy) {
    state.turnCount = 0;
    saveState(path, state);
    process.exit(0);
  }

  pardonGate(state, sid, path, text, stopReentry);
  fuseDeclareGate(state, sid, path, input, text, formalFuse, stopReentry);

  // 双规后必须交代（2.5.2：加 stop_hook_active 一次性信号；否则打回→放行→再打回来回震荡）
  if (needsAccount({ text, state, stopReentry })) {
    state.stopBlocked = true;
    state.turnCount = 0;
    saveState(path, state);
    audit(sid, "reject-no-account", { level: 3, evidence: "双规后未交代" });
    block(`[触发⑤]熔断已触发未交代。输出『${FUSE_PHRASE}』+三行降级方案，禁静默结束。`);
    process.exit(0);
  }

  highRiskFormGate(state, sid, path, payload);

  // 2.5.0：DSH 桥接降级审计（有本应校验的事项时留痕，供人类复核）
  if (dshBridge && ((state.turnCount || 0) >= 5 || state.highRiskDeniedThisTurn)) {
    audit(sid, "dsh-stop-observe", { level: null, evidence: `2.5.0 DSH 桥接无收尾文本，锚点/审批单校验降级审计 turnCalls=${state.turnCount || 0} formPending=${!!state.highRiskDeniedThisTurn}` });
  }

  state.unknownStreak = 0;

  anchorGate(state, sid, path, payload);

  // 3.4 回合出口：被打回后重入（stop_hook_active），收尾仍未说明「剩下什么没做」。
  // **只审计，不出声，不再 block**：走到这里已是第二次机会，再打回就是震荡（2.5.2 在
  // reject-no-form 上踩过，实测 3/3 重复）；打回那次已经把话说过了，重入再提示一遍就是重复。
  // 验收测试当场抓到这一条（断言第二次 stderr 为空）。DSH 桥接没有收尾文本，排除。
  if (needsCutShortNotice({ text, state, cutShort: stopReentry }) && !dshBridge) {
    state.turnCount = 0;
    saveState(path, state);
    audit(sid, "turn-cut-short", { level: null, evidence: "被打回后重入，收尾仍未说明剩余什么没做（只审计）" });
  }

  state.stopBlocked = false;
  state.turnCount = 0;
  const { kpiNow, grade, poolDelta } = settleKpi(state, sid);
  saveState(path, state);
  // 2.0 总纲七：更新工作额度台账到卷宗
  const pDir = projectDir(input);
  if (pDir) saveLedger(pDir, state);
  // 回合诊断：与 reset-fired 对照，定位 UserPromptSubmit 是否触发
  const settleSeq = audit(sid, "stop-fired", { level: null, evidence: `turnCalls=${input && input.stop_hook_active !== undefined ? "有" : "?"} eff=${state.effectiveCalls || 0} inv=${state.invCalls || 0} budget=${state.taskBudget} kpi=${kpiNow}` });
  audit(sid, "kpi-settle", {
    ref: settleSeq,
    level: null,
    evidence: `二十七~三十二条 兑现 KPI=${kpiNow} 等次=${grade} 委托池${poolDelta >= 0 ? "+" : ""}${poolDelta}（现=${state.delegateBudget}）跨任务累计=${state.kpiCarry}`,
  });
  process.exit(0);
}
