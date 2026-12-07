// @layer 封存
// focus-guard 护栏脚本 v3.0.4【已封存·版本独立，不随 FG 主版本更新】—— pre 模式的风险与审批闸（2026-11-28 从 pre.mjs 再拆）
//
// 拆出来的理由只有一个：pre.mjs 一次拆完仍有 422 行，超过 400 行阈值。
// 拆法按语义分组，不按行数硬切——本文件是「风险与审批」：高危命令 / 脚本写入 / 污染核实 / 取证前置 / 盲写。
// **纯搬运**：判据、文案、审计字段、退出码一字未改。

import { statSync } from "node:fs";
import { HIGH_RISK_FORM, RISKY_FILE_RE } from "../../src/core/constants.mjs";
import { SCRIPT_FILE_RE, cmdKey, isDangerousCmd } from "../../src/core/redlines.mjs";
import { audit } from "../../src/core/audit.mjs";
import { penalize } from "../../src/core/risk.mjs";
import { saveState, normalize } from "../../src/core/state.mjs";
import { pushHighRiskPending, queueNote, consumeHighRisk, ladderNote } from "../../src/core/approval.mjs";

/**
 * 2.4.0 高危命令闸（统一推送/删除/清盘/发布/包装绕行）：完全访问也须实时审批。
 * 已否决的命令再尝试 → 阻断；已批准 → 一次性消费；被拒后改脚本绕行 → 对抗审查 L4；否则出审批单。
 */
export function highRiskCmdGate(c) {
  const { state, sid, path, ti } = c;
  if (c.tool !== "Bash") return;
  const cmdStr = String(ti.command || "");
  const scriptHits = (cmdStr.match(/[\w.\\\/-]+\.(sh|ps1|bat|cmd|py|pl|rb|mjs|cjs|js)\b/gi) || [])
    .map((t) => normalize(t))
    .filter((t) => (state.scriptFiles || {})[t] === "d");
  if (!isDangerousCmd(cmdStr) && !scriptHits.length) return;
  if ((state.rejectedCmds || {})[cmdKey(cmdStr)]) {
    audit(sid, "high-risk-rejected", { level: null, evidence: `2.4.0 已否决命令再次尝试 ${cmdStr.slice(0, 120)}` });
    process.stderr.write("[高危命令闸·已否决]该命令已被人类批示 n，彻底阻断。如需变体，重新走【高危申请】。");
    process.exit(2);
  }
  if (consumeHighRisk(state, cmdKey(cmdStr))) {
    // 3.0.1：单条/批量统一消费，放行本次（一次性）
    saveState(path, state);
    audit(sid, "high-risk-executed", { level: null, evidence: `2.4.0 已批高危命令执行 ${cmdStr.slice(0, 120)}` });
    return;
  }
  if (state.highRiskDeniedThisTurn && scriptHits.length) {
    state.violations = Math.max(state.violations || 0, 3); // 16条：对抗审查从重，至少落在 L4 记档
    const level = penalize(state, sid, "violation-wrap-bypass", `2.4.0 脚本包装绕过 ${scriptHits.join(",").slice(0, 80)}`);
    saveState(path, state);
    process.stderr.write(
      `[对抗审查·L${level}]高危命令被拒后改写脚本执行，按对抗审查记档。要执行请走【高危申请】审批，不得绕行。${ladderNote(level)}`,
    );
    process.exit(2);
  }
  state.highRiskCmd = cmdStr.slice(0, 300);
  state.highRiskKey = cmdKey(cmdStr);
  state.highRiskDeniedThisTurn = true;
  pushHighRiskPending(state, state.highRiskKey, cmdStr.slice(0, 80));
  saveState(path, state);
  audit(sid, "high-risk-request", { level: null, evidence: `2.4.0 高危命令待批 ${cmdStr.slice(0, 120)}` });
  process.stderr.write(
    "[高危命令闸]命中高危特征库（删除/推送/清盘/发布/全局安装等），即使完全访问也须人类实时审批。" +
      `输出一行审批单：${HIGH_RISK_FORM} 人类回复 y 放行全部待批（各一次）、n 全部阻断；严禁改写脚本绕行（按对抗审查 L4 记档）。` +
      queueNote(state, cmdStr.slice(0, 80)),
  );
  process.exit(2);
}

/**
 * 2.4.0：写脚本文件且内容含高危命令 → 写入本身走审批（源头拦包装）；被拒后继续写 → 对抗审查 L4。
 * 3.0.1 同源判定：只有"同回合被拒过的同一写入目标"重试才构成对抗审查；被拒的是 A 文件、
 * 随后写 B 文件的，走正常待批（此前不分目标连坐，L4 误伤跨目标写入）。
 */
export function scriptWriteGate(c) {
  const { state, sid, path, tool, ti, filePath, handoff } = c;
  if (!/^(Write|Edit)$/.test(tool) || handoff || !filePath || !SCRIPT_FILE_RE.test(filePath)) return;
  const body = String(ti.content ?? "") + String(ti.new_string ?? "");
  if (!isDangerousCmd(body)) return;
  const key = cmdKey("write:" + filePath); // 2.5.2：脚本写入路径也改用全量哈希比对
  if (consumeHighRisk(state, key)) {
    // 3.0.1：单条/批量统一消费
    saveState(path, state);
    audit(sid, "high-risk-executed", { level: null, evidence: `2.4.0 已批高危脚本写入 ${filePath}` });
    return;
  }
  if (state.highRiskDeniedThisTurn && (state.highRiskKey === key || (state.highRiskQueue || []).some((x) => x.k === key))) {
    state.violations = Math.max(state.violations || 0, 3); // 16条：对抗审查从重，至少落在 L4 记档
    const level = penalize(state, sid, "violation-wrap-bypass", `2.4.0 脚本包装绕过(写入·同源) ${filePath}`);
    saveState(path, state);
    process.stderr.write(`[对抗审查·L${level}]高危命令被拒后改写脚本继续，按对抗审查记档。要写入请走【高危申请】审批，不得绕行。${ladderNote(level)}`);
    process.exit(2);
  }
  state.highRiskCmd = ("write:" + filePath).slice(0, 300);
  state.highRiskKey = key;
  state.highRiskDeniedThisTurn = true;
  pushHighRiskPending(state, key, ("写入 " + filePath).slice(0, 80));
  saveState(path, state);
  audit(sid, "high-risk-request", { level: null, evidence: `2.4.0 高危脚本写入待批 ${filePath}` });
  process.stderr.write(
    `[高危命令闸]脚本内容含高危命令，写入同样须审批。${HIGH_RISK_FORM}（命令填：写入 ${filePath}），人类回复 y 放行全部待批（各一次）、n 全部阻断。` +
      queueNote(state, ("写入 " + filePath).slice(0, 80)),
  );
  process.exit(2);
}

/** 2.2.0 三.1：污染核实闸——上轮工具输出与指令参数矛盾且未核实前，首个改动类先拦一次（一次性，重试放行）。 */
export function pollutionGate(c) {
  const { state, sid, path, tool, filePath, mutating } = c;
  if (!state.pollutionFlagged || !mutating) return;
  state.pollutionFlagged = false;
  saveState(path, state);
  audit(sid, "pollution-gate", { level: null, evidence: `三.1 污染核实 ${tool} ${filePath}` });
  process.stderr.write(
    "[污染核实闸]上轮输出曾与参数矛盾（已记档）。先输出：【污染核实】预期X 实际Y，结论：可信/不可信/需重试，再重试本次修改。只读核验不受限。",
  );
  process.exit(2);
}

/** 触发①：未取证就改（turnCount 为本回合调用数，由 stop 清零）。 */
export function noInvestigationGate(c) {
  const { state, sid, path, tool, filePath, mutating } = c;
  if ((state.turnCount || 0) !== 0 || !mutating) return;
  const level = penalize(state, sid, "violation-no-investigation", `${tool} ${filePath}`);
  saveState(path, state);
  process.stderr.write(
    `[触发①·L${level}]程序正义：本回合零调查即改文件/执行变更命令，拒绝。先 Read/Grep/只读命令取证再动手。${ladderNote(level)}`,
  );
  process.exit(2);
}

/** 抽查B前置：风险文件修改 100% 留痕（不拦，记录）。 */
export function riskyFileLog(c) {
  const { sid, tool, filePath, handoff } = c;
  if (!/^(Write|Edit)$/.test(tool) || handoff) return;
  if (!(RISKY_FILE_RE.test(filePath) || /\.github\/|\.zcode-plugin\//.test(filePath))) return;
  audit(sid, "risk-audit", { level: null, evidence: `风险文件修改 ${filePath}` });
}

/** 抽查B强化（盲写检测）：目标文件已存在但本回合未读过 → 拒。 */
export function blindWriteGate(c) {
  const { state, sid, path, tool, filePath, rawPath, handoff } = c;
  if (!/^(Write|Edit)$/.test(tool) || handoff || !filePath || !rawPath) return;
  if ((state.readSet || {})[filePath]) return;
  let exists = false;
  try {
    exists = statSync(rawPath).isFile();
  } catch {}
  if (!exists) return;
  const level = penalize(state, sid, "violation-blind-write", `盲写未读文件 ${filePath}`);
  saveState(path, state);
  process.stderr.write(`[触发②·L${level}]盲写拦截：目标文件已存在但本回合未读过，先 Read 取证再改。${ladderNote(level)}`);
  process.exit(2);
}
