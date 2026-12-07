// @layer 封存
// focus-guard 护栏脚本 v3.0.4【已封存·版本独立，不随 FG 主版本更新】—— reset 模式（2026-11-28 从 guard.mjs 整段搬出）
//
// 搬迁口径：**纯搬运**。判定条件、阈值、文案、审计字段、退出码一字未改。
// 2026-11-28 二次拆分把「读批示 / 特赦 / 目标预授权 / shell 重检 / 预算指令 / y-n 答复 / 残留核验」
// 各自收成具名函数——它们本来就是七件独立的事，挤在一个 run() 里只是因为当年没有函数。

import { BUDGET_DEFAULT, BUDGET_CAP, REFILL, MERCY_SHORT, INV_POOL_DEFAULT, MERCY_RE, CREDIT_RE, STOP_ORDER_RE, KEY50_RE, KEY15_RE, DELEGATE_DEFAULT } from "../../src/core/constants.mjs";
import { auditCtx, audit } from "../../src/core/audit.mjs";
import { loadState, saveState } from "../../src/core/state.mjs";
import { projectDir } from "../protocol.mjs";
import { quickShellId, detectEnv } from "../../src/core/env.mjs";

/** 两种载荷字段名都认（宿主方言），取不到就是空串。 */
function readPrompt(input) {
  if (typeof input.prompt === "string") return input.prompt;
  if (typeof input.user_prompt === "string") return input.user_prompt;
  return "";
}

/** 特赦批示：批示词命中且整条指令够短（`MERCY_SHORT` 以内）。 */
function mercyOf(sid, promptText) {
  const grant = promptText.match(MERCY_RE);
  const mercy = !!(grant && promptText.trim().length <= MERCY_SHORT);
  if (mercy) audit(sid, "mercy-granted", { level: null, evidence: `批示原文: ${grant[0]}`, pardon: true });
  return mercy;
}

/**
 * 2.4.0 三.1：目标预授权与执行级授权分离——
 * 任务指令里的『上传/推送』只记 goal，不解锁任何执行标记。
 */
function goalPushOf(sid, promptText) {
  const goalPush =
    /上传|推送|push/i.test(promptText) && !/(不|禁|勿|别|暂|缓)[^，。；\n]{0,6}(上传|推送|push)/i.test(promptText);
  if (goalPush) audit(sid, "goal-preauth", { level: null, evidence: "goal=push-at-end（目标预授权，不构成执行级授权）" });
  return goalPush;
}

/** 总纲三：仅当明确探测到 shell 变化时重检环境。 */
function redetectEnv(state, sid, input) {
  if (!state.envCache || !state.envCache.shellIdKey || state.envCache.shellIdKey === quickShellId()) return;
  state.envCache = detectEnv(projectDir(input));
  audit(sid, "env-redetect", { level: null, evidence: `shell 变化 → 重检为 ${state.envCache.shell}` });
}

/**
 * 预算三类批示：信用延期 / 停止 / 追加额度。返回 `stopOrdered`（止停令要在落盘时再写一次，
 * 见下方 saveState 注释），`creditGranted` 只用于审计措辞。
 */
function applyBudgetDirectives(state, sid, short) {
  let creditGranted = false;
  if (short.length <= 12 && (state.stalledStreak || 0) >= 2 && CREDIT_RE.test(short)) {
    state.stalledStreak = 0;
    state.taskBudget = Math.min((state.taskBudget || BUDGET_DEFAULT) + REFILL, BUDGET_CAP);
    state.invCap = Math.min((state.invCap || INV_POOL_DEFAULT) + REFILL, BUDGET_CAP); // 20条：侦查池同步追加
    state.invWarned = false;
    creditGranted = true;
  }
  const stopOrdered = short.length <= 12 && STOP_ORDER_RE.test(short);
  if (stopOrdered) {
    state.fused = true;
    state.violations = Math.max(state.violations || 0, 3);
    audit(sid, "stall-fuse", { level: 3, evidence: "人类批示停止" });
  }
  // 24条(三) 追加批示：明示追加 → 执行池/侦查池/委托池各+10
  if (short.length <= 12 && /追加|增加额度|扩大额度/.test(short)) {
    state.taskBudget = Math.min((state.taskBudget || BUDGET_DEFAULT) + REFILL, BUDGET_CAP);
    state.invCap = Math.min((state.invCap || INV_POOL_DEFAULT) + REFILL, BUDGET_CAP);
    state.invWarned = false;
    state.delegateBudget = Math.min((state.delegateBudget ?? DELEGATE_DEFAULT) + REFILL, BUDGET_CAP); // 2.3.0：委托池同步追加
    audit(sid, "budget-extend", { level: null, evidence: `24条(三) 追加批示 budget=${state.taskBudget} invCap=${state.invCap} delegate=${state.delegateBudget}` });
  }
  return { creditGranted, stopOrdered };
}

/**
 * 2.4.0 二.3/4：实时审批——执行级授权只认人类当回合短指令：y 放行本次，n 彻底阻断。
 *
 * 2.5.2 修：①原正则以 \b 收尾，而 JS 的 \b 只认 ASCII 词字符，导致「同意/批准/不/拒绝」等
 * 中文批示全部失效（整个产品的操作界面是中文，按"同意"却一直待批、按"不"却不阻断）；
 * 改为"整条短指令就是一个批示词 + 可有尾标点"的精确匹配，顺带避免"是不是应该…"被误判成 y。
 * ②比对键改用全量哈希（见 cmdKey）：超过 300 字符的命令此前永远等不到 y/n 匹配。
 * 3.0.2：批示词头尾皆可——句首（后接分隔符+补充）或句尾（分隔符前导，如"…，y"）均构成批示。
 */
function applyApprovalReply(state, sid, short) {
  const Y_TOKEN = "(?:y|yes|是|好|行|ok|同意|批准|允许|可以|没问题|通过)";
  const N_TOKEN = "(?:n|no|不|不行|否|不要|拒绝|不许)";
  const LEAD = (tok) => new RegExp(`^${tok}(?:[\\s。！!，,]*$|[\\s]*[，,。：:！!][\\s]*\\S)`, "i");
  const TAIL = (tok) => new RegExp(`(?:^|[\\s，,。：:！!])${tok}[\\s。！!，,]*$`, "i");
  const yReply = short.length <= MERCY_SHORT && (LEAD(Y_TOKEN).test(short) || TAIL(Y_TOKEN).test(short));
  const nReply = short.length <= MERCY_SHORT && (LEAD(N_TOKEN).test(short) || TAIL(N_TOKEN).test(short));
  // 3.0.1（七十五条(四)）：y/n 放行全部待批（队列 + 当前），每条各消费一次；n 全部阻断。
  // 批示词容错：批示词 + 分隔符 + 简短补充指令（总长 ≤30 字符）仍构成批示——"y，规则改一下…"不再被吞。
  const pendingCount = (state.highRiskQueue || []).length + (state.highRiskKey ? 1 : 0);
  if (yReply && pendingCount > 0) {
    const keys = (state.highRiskQueue || []).map((x) => x.k);
    if (state.highRiskKey && !keys.includes(state.highRiskKey)) keys.push(state.highRiskKey);
    state.highRiskOk = true;
    state.highRiskBatch = keys;
    state.highRiskQueue = [];
    // 3.0.5 目标绑定：批示即绑定目标键（本会话有效），替代"一次一 attempt"消费制
    state.highRiskApprovedKeys = state.highRiskApprovedKeys || {};
    for (const k of keys) state.highRiskApprovedKeys[k] = true;
    audit(sid, "high-risk-approved", { level: null, evidence: `批示原文: ${short} | 放行 ${keys.length} 条待批（目标绑定）`, pardon: true });
  }
  if (nReply && pendingCount > 0) {
    state.rejectedCmds = state.rejectedCmds || {};
    const keys = (state.highRiskQueue || []).map((x) => x.k);
    if (state.highRiskKey && !keys.includes(state.highRiskKey)) keys.push(state.highRiskKey);
    for (const k of keys) state.rejectedCmds[String(k)] = 1;
    // 3.0.5：n 即彻底阻断——同步解除目标绑定，防止历史 y 豁免压过否决
    if (state.highRiskApprovedKeys) for (const k of keys) delete state.highRiskApprovedKeys[k];
    audit(sid, "high-risk-rejected", { level: null, evidence: `批示原文: ${short} | 已彻底阻断 ${keys.length} 条` });
    state.highRiskCmd = "";
    state.highRiskKey = "";
    state.highRiskQueue = [];
  }
  return { yReply, pendingCount };
}

/** 43条 状态重置核验：上一回合残留 → 记档报告后清理（本事件随后统一重置）。 */
function residueCheck(state, sid, stopOrdered) {
  const residues = [];
  if ((state.turnCount || 0) > 0) residues.push(`turnCount=${state.turnCount}`);
  if ((state.stalledStreak || 0) > 0) residues.push(`stall=${state.stalledStreak}`);
  if (state.fused && !stopOrdered) residues.push("fused");
  if (state.forcedInvestigate) residues.push("forcedInvestigate");
  if (state.stopBlocked) residues.push("stopBlocked");
  if (state.readSet && Object.keys(state.readSet).length) residues.push(`readSet=${Object.keys(state.readSet).length}`);
  if (residues.length) audit(sid, "residue-check", { level: null, evidence: `43条 残留(已清理): ${residues.join(" ")}` });
}

export async function run({ input, sid, path }) {
  // 保留侦查缓存（caseCache/envCache 不清）
  const state = loadState(path);
  const promptText = readPrompt(input);
  const short = promptText.trim();
  const mercy = mercyOf(sid, promptText);
  const goalPush = goalPushOf(sid, promptText);
  redetectEnv(state, sid, input);
  const { creditGranted, stopOrdered } = applyBudgetDirectives(state, sid, short);
  const { yReply, pendingCount } = applyApprovalReply(state, sid, short);
  residueCheck(state, sid, stopOrdered);

  const kw = KEY50_RE.test(promptText) ? 50 : KEY15_RE.test(promptText) ? 15 : BUDGET_DEFAULT;
  state.taskBudget = Math.max(kw, state.declaredBudget || 0, state.taskBudget || BUDGET_DEFAULT);
  state.taskInitial = state.taskBudget;
  state.ineffCalls = 0;
  state.taskChain = "T" + Date.now().toString(36); // 3.0.0 因果链：新任务起新链（随 saveState 落盘）

  saveState(path, {
    ...state, // envCache/caseCache（侦查缓存）随 spread 保留；kpi/delegateUsed（考核与委托台账）跨回合保留
    turnCount: 0,
    // 2.5.2：人类批示"停/熔断"必须真的生效。旧代码在此把 fused 硬写回 false、violations 清零，
    // 同一个函数前面刚设的止停令被自己抹掉——只有一行 AUDIT 记录，熔断等于没下。
    fused: stopOrdered,
    stopBlocked: false,
    mercy,
    goalPush, // 2.4.0：目标预授权仅记录，不构成执行级授权
    highRiskOk: yReply && (pendingCount > 0), // 2.4.0：执行级授权只认当回合人类短指令（3.0.1 含待批队列）
    highRiskDeniedThisTurn: false,
    violations: stopOrdered ? Math.max(state.violations || 0, 3) : 0,
    forcedInvestigate: false,
    probation: false,
    readSet: {},
    // 2.3.0：delegateBudget 跨回合保留（用尽须批示追加，不自动回满）；pollutionFlagged 有意不清（跨回合存活至消费）
    delegated: false, // 2.3.0：新回合重置委派标记与场景判定
    editedFiles: {},
    kpiScolded: {},
    kpiDelegatedAwarded: false,
    turnPrompt: promptText.slice(0, 500),
    turnPromptFull: promptText.slice(0, 4000), // FG-D1：授权引文核验窗口（批示含授权语义可能在 500 字符之外）
    taskBudget: state.taskBudget,
    taskInitial: state.taskInitial,
    lastSig: "",
    lastInput: "",
  });
  auditCtx.chain = state.taskChain; // 3.0.0：reset-fired 及其后事件挂新任务链（见上方 taskChain 赋值）
  audit(sid, "reset-fired", { level: null, evidence: `prompt:${promptText ? "有" : "无"} kw=${kw} budget=${state.taskBudget} eff=${state.effectiveCalls || 0} inv=${state.invCalls || 0} stall=${state.stalledStreak || 0}${creditGranted ? " 信用延期" : ""}${mercy ? " 特赦" : ""}` });
  process.exit(0);
}
