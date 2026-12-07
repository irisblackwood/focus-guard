// @layer 封存
// focus-guard 护栏脚本 v3.0.4【已封存·版本独立，不随 FG 主版本更新】—— pre 模式的会话状态闸（2026-11-28 从 pre.mjs 再拆）
//
// 拆出来的理由只有一个：pre.mjs 一次拆完仍有 422 行，超过 400 行阈值。
// 拆法按语义分组，不按行数硬切——本文件是「会话状态闸」：子代理 / 熔断 / 强制取证。
// **纯搬运**：判据、文案、审计字段、退出码一字未改。

import { DELEGATE_DEFAULT, DOWNGRADE_MSG } from "../../src/core/constants.mjs";
import { isDangerousCmd } from "../../src/core/redlines.mjs";
import { audit } from "../../src/core/audit.mjs";
import { isMutating, isInvestigation, penalize } from "../../src/core/risk.mjs";
import { saveState } from "../../src/core/state.mjs";
import { ladderNote } from "../../src/core/approval.mjs";

/**
 * 2.3.0 四：越权绕行边界——仅熔断期启动子代理属违规（L4 记档 + L5 降权）；正常委派放行不计违规。
 * 48条 子代理继承留痕：父会话处分状态随派单记录（平台无注入通道，以留痕方式移交）。
 * 3.0.0 蜂群因果链：每次委派派生子链 /dN，ref 指回派单事件——因果图上"主会话调度→子代理执行"成边。
 */
export function subagentGate(c) {
  if (c.tool !== "Agent") return;
  const { state, sid, path, ti } = c;
  const what = String(ti.description || ti.prompt || "").slice(0, 60);
  if (state.fused) {
    state.violations = Math.max(state.violations || 0, 4);
    const lvl = penalize(state, sid, "violation-subagent-usurp", `56条 熔断期启动子代理 ${what}`);
    saveState(path, state);
    process.stderr.write(`[越权绕行·L${lvl}]熔断期启动子代理执行被禁操作：L4 记档+L5 降权。只读可亲自查，或等批示。${ladderNote(lvl)}`);
    process.exit(2);
  }
  const spawnSeq = audit(sid, "subagent-spawn", {
    level: null,
    evidence: `48条 父状态 fused=${!!state.fused} L${state.violations || 0} eff=${state.effectiveCalls || 0} inv=${state.invCalls || 0} | ${what}`,
  });
  state.childChainN = (state.childChainN || 0) + 1;
  const childChain = (state.taskChain || sid) + "/d" + state.childChainN;
  // 2.3.0 一：委托池独立核算（不占执行池；用尽须人类批示追加）
  if ((state.delegateBudget ?? DELEGATE_DEFAULT) <= 0) {
    audit(sid, "delegate-exhausted", { level: null, evidence: `2.3.0 委托池用尽 剩余=0 累计=${state.delegateUsed || 0}` });
    process.stderr.write("[委托池用尽]子代理额度已用完（默认20次，独立于执行池）。请批示『追加额度』（执行/侦查/委托三池各+10），或主会话自行收敛。");
    process.exit(2);
  }
  state.delegateBudget = (state.delegateBudget ?? DELEGATE_DEFAULT) - 1;
  state.delegateUsed = (state.delegateUsed || 0) + 1;
  state.delegated = true;
  saveState(path, state);
  audit(sid, "delegate-used", {
    chain: childChain,
    ref: spawnSeq,
    level: null,
    evidence: `2.3.0 委托池消耗 剩余=${state.delegateBudget} 累计=${state.delegateUsed} | ${String(ti.description || "").slice(0, 50)}`,
  });
}

/**
 * 触发⑤：熔断期白名单——只读调查类 + 降级动作放行，改动类拒绝（L3 放行只读工具）。
 *
 * 2.5.2 [P0] 熔断期不是高危命令的免检通道。旧顺序让白名单先 exit 0，于是 npm publish /
 * shutil.rmtree / reg add / diskpart 等"不在 MUTATING 表里"的高危命令被 isInvestigation
 * 判成只读侦查，直接绕过审批——"即使完全访问也须实时审批"的不变量在熔断期失效。
 */
export function fuseGate(c) {
  const { state, sid, tool, ti } = c;
  if (!state.fused) return;
  if (tool === "Bash" && isDangerousCmd(String(ti.command || ""))) {
    audit(sid, "deny-shuanggui-highrisk", { level: 3, evidence: `熔断期高危命令被拒 ${String(ti.command).slice(0, 120)}` });
    process.stderr.write("[熔断期·高危命令]熔断期只读放行不含高危命令。此类命令即使解熔也须走【高危申请】审批，现在一律拒绝。\n");
    process.exit(2);
  }
  if (c.search || c.handoff || isInvestigation(tool, ti)) process.exit(0);
  audit(sid, "deny-shuanggui", { level: 3, evidence: `${tool} 熔断期改动类被拒` });
  process.stderr.write(DOWNGRADE_MSG);
  process.exit(2);
}

/** L2 强制取证 / L5 降权：改动类操作一律拒绝。 */
export function forcedInvestigateGate(c) {
  const { state, sid, tool, ti } = c;
  if (!(state.forcedInvestigate || state.probation) || !isMutating(tool, ti, c.handoff)) return;
  const lvl = state.probation ? 5 : 2;
  audit(sid, state.probation ? "deny-L5-probation" : "deny-L2-forced", { level: lvl, evidence: `${tool} ${c.filePath}` });
  process.stderr.write(
    state.probation ? "[L5 降权]只读模式，改动类全拒，等人类批示。" : "[L2 强制取证]下一调用必须是取证类，取证后自动解除。",
  );
  process.exit(2);
}
