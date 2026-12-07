// @layer 封存
// focus-guard 护栏脚本 v3.0.4【已封存·版本独立，不随 FG 主版本更新】—— post / postfail 模式（2026-11-28 从 guard.mjs 整段搬出）
//
// 搬迁口径：**纯搬运**。判定条件、阈值、文案、审计字段、退出码一字未改。
// 2026-11-28 二次拆分按「一次检查一个函数」切开：取证登记 / 进度检测 / 预算核算 /
// 污染检测 / 巨量追责 / 摘要校验 / 强制委派 / 抽查A 各自独立，`run()` 只负责按序调用。
// 顺序有意义（后一道只在前一道没给 reason 时执行），用 `reason ??=` 保持原语义。

import { statSync } from "node:fs";
import { OUTPUT_GATE_BYTES, RANDOM_AUDIT_EVERY, BUDGET_DEFAULT, BUDGET_CAP, REFILL, STALL_FUSE, INV_POOL_DEFAULT, CASE_MAX_ROWS, FUSE_PHRASE, BLOCKS_RE } from "../../src/core/constants.mjs";
import { SCRIPT_FILE_RE, isDangerousCmd } from "../../src/core/redlines.mjs";
import { auditChainInit, audit } from "../../src/core/audit.mjs";
import { isInvestigation, callHash, collectStrings, block } from "../../src/core/risk.mjs";
import { loadState, saveState, normalize, casePath, loadCaseRecords, saveCaseRecords, fingerprint, gitDirty } from "../../src/core/state.mjs";
import { projectDir } from "../protocol.mjs";

/** 2.4.1：本回合已读/已写文件集合（供盲写检测）；自己刚写过的文件内容已知，不构成盲写。 */
function registerRead(state, tool, ti) {
  state.readSet = state.readSet || {};
  if (ti.file_path && ["Read", "Write", "Edit"].includes(tool)) state.readSet[normalize(ti.file_path)] = 1;
  // 2.4.0：登记写入过的脚本文件及内容危险性（供脚本包装绕行检测）
  if ((tool === "Write" || tool === "Edit") && ti.file_path && SCRIPT_FILE_RE.test(String(ti.file_path))) {
    state.scriptFiles = state.scriptFiles || {};
    const body = String(ti.content ?? "") + String(ti.old_string ?? "") + String(ti.new_string ?? "");
    state.scriptFiles[normalize(ti.file_path)] = isDangerousCmd(body) ? "d" : "c";
  }
  if (tool === "Grep" && typeof ti.path === "string") state.readSet[normalize(ti.path)] = 1;
}

/**
 * 2.0 总纲四/七：更新侦查取证记录（指纹 + TTL 依据）。
 * 3.0.5：派生积木不进卷宗【三】——积木内容不可变（指纹固化在 INDEX.md），动态卷宗只管动态工作区。
 */
function recordCaseEntry(state, input, tool, ti) {
  if (tool !== "Read" || !ti.file_path || BLOCKS_RE.test(String(ti.file_path))) return;
  try {
    const fp = fingerprint(ti.file_path);
    const key = normalize(ti.file_path);
    const cc = state.caseCache || {};
    const prev = cc[key];
    const changedFp = !!(prev && (prev.mtime !== fp.mtime || prev.size !== fp.size || (prev.sha && fp.sha && prev.sha !== fp.sha)));
    cc[key] = {
      path: ti.file_path,
      mtime: fp.mtime,
      size: fp.size,
      sha: fp.sha || "",
      gitDirty: fp.sha ? null : gitDirty(projectDir(input), ti.file_path),
      readAt: Date.now(),
      changes: (prev ? prev.changes || 0 : 0) + (changedFp ? 1 : 0),
      lastChange: prev ? (changedFp ? Date.now() : prev.lastChange || 0) : 0,
      ttlOverride: prev ? prev.ttlOverride || "" : "",
      via: fp.sha ? "mtime+size+sha" : "mtime+size+git",
    };
    state.caseCache = cc;
    trimCaseCache(cc);
    const pDir = projectDir(input);
    if (pDir) saveCaseRecords(pDir, { ...loadCaseRecords(casePath(pDir)), ...cc });
  } catch {}
}

/** 2.4.1 极限加固：卷宗缓存上限裁剪（按取证时间淘汰最旧），防长会话无界增长。 */
function trimCaseCache(cc) {
  const keys = Object.keys(cc);
  if (keys.length <= CASE_MAX_ROWS) return;
  keys.sort((a, b) => (cc[a].readAt || 0) - (cc[b].readAt || 0));
  for (const k of keys.slice(0, keys.length - CASE_MAX_ROWS)) delete cc[k];
}

/** 动态预算：进度判定（内容或入参任一变化即算进展）。 */
function detectProgress(state, input, tool, respText) {
  const contentSig = respText.slice(0, 1500);
  const inputSig = callHash(input);
  const progress = (tool === "Write" || tool === "Edit") || contentSig !== (state.lastSig ?? "") || inputSig !== (state.lastInput ?? "");
  state.lastSig = contentSig;
  state.lastInput = inputSig;
  return progress;
}

/**
 * 20条 三预算池：侦查(只读)/执行(改动)/委托(子代理，pre 阶段核算) 三池分列，不互相挤占。
 * 有进展则分池计次并在触顶时熔断/续杯；无进展则累计停滞，到 `STALL_FUSE` 熔断。
 */
function chargePools(state, sid, tool, inv, progress) {
  let reason = null;
  if (!progress) {
    state.stalledStreak = (state.stalledStreak || 0) + 1;
    state.ineffCalls = (state.ineffCalls || 0) + 1;
    if ((state.stalledStreak || 0) >= STALL_FUSE) {
      state.fused = true;
      state.violations = Math.max(state.violations || 0, 3);
      audit(sid, "stall-fuse", { level: 3, evidence: `连续 ${state.stalledStreak} 次无效调用 eff=${state.effectiveCalls || 0}` });
      return `[触发④·L3]真失控：连续 ${state.stalledStreak} 次无效调用。停止探索，输出『${FUSE_PHRASE}』+三行降级方案，或等批示。`;
    }
    if ((state.stalledStreak || 0) === STALL_FUSE - 1) {
      audit(sid, "stall-warning", { level: null, evidence: `停滞 ${state.stalledStreak} 次 eff=${state.effectiveCalls || 0}` });
      return `[触发④]停滞预警：连续 ${state.stalledStreak} 次无效，再有一次即熔断。换有证据的方法，或结束回合发【信用延期】请批示。`;
    }
    return null;
  }
  if (tool === "Agent") {
    // 2.3.0：委派不占主会话执行池（委托池已在 pre 核算），仅计入进度
    state.stalledStreak = 0;
  } else if (inv) {
    state.invCalls = (state.invCalls || 0) + 1;
    state.stalledStreak = 0;
  } else {
    state.effectiveCalls = (state.effectiveCalls || 0) + 1;
    state.stalledStreak = 0;
  }
  if ((state.effectiveCalls || 0) >= BUDGET_CAP) {
    state.fused = true;
    state.violations = Math.max(state.violations || 0, 3);
    audit(sid, "stall-fuse", { level: 3, evidence: `硬上限：有效调用达 ${BUDGET_CAP}` });
    reason = `[触发④·L3]硬上限 ${BUDGET_CAP} 次，强制熔断。输出『${FUSE_PHRASE}』+三行降级方案，等批示。`;
  } else if ((state.effectiveCalls || 0) >= (state.taskBudget || BUDGET_DEFAULT)) {
    state.taskBudget = Math.min((state.taskBudget || BUDGET_DEFAULT) + REFILL, BUDGET_CAP);
    audit(sid, "budget-extend", { level: null, evidence: `自动续杯 budget=${state.taskBudget} eff=${state.effectiveCalls} stall=0` });
    reason = `[触发④]续杯：执行池 ${state.effectiveCalls} 次达阈值，预算+${REFILL}→${state.taskBudget}。任务继续，自查是否收敛。`;
  }
  if (inv && !state.invWarned && (state.invCalls || 0) > (state.invCap || INV_POOL_DEFAULT)) {
    state.invWarned = true;
    audit(sid, "inv-pool-exceeded", { level: null, evidence: `20条 侦查池超限 inv=${state.invCalls}/${state.invCap || INV_POOL_DEFAULT}` });
    reason = `[20条]侦查池（${state.invCap || INV_POOL_DEFAULT}次）超限。汇总证据请示追加（『追加额度』+10），或交子代理压缩侦查成本。`;
  }
  return reason;
}

/** head 行数对账：单条语句里 `head -n N` 承诺 N 行，实际却更多。返回 {n, reason} 或 null。 */
function headMismatch(cmd, outLines) {
  const hm = cmd.match(/\bhead\s+(?:-n\s*(\d{1,6})|-(\d{1,6}))\b/);
  if (!hm) return null;
  const n = parseInt(hm[1] || hm[2], 10);
  if (!(n > 0 && outLines.length > n)) return null;
  return { n, reason: `[38条·上下文污染]输出与指令矛盾：head ${n} 行实得 ${outLines.length}。停用本次输出，echo MARK-X 隔离核实并报告人类。` };
}

/**
 * 清单重复路径：`find` / `git ls-files` 的产物里出现"不可能的重复"。
 *
 * 2.5.1：判定标准为"首 token 本身是路径"（./x/a.js、hooks/guard.mjs、C:\x\y 均算）：
 * 既排除 git 警告/说明等散文行（首 token 形如 warning:），又不放过 git ls-files 的裸相对路径。
 */
function duplicatePathMismatch(cmd, outLines) {
  if (!/\b(find|git\s+(ls-files|ls-tree))\b/.test(cmd)) return null;
  const seen = new Set();
  for (const l of outLines) {
    if (seen.has(l)) {
      return { dup: l, reason: `[38条·上下文污染]清单出现不可能的重复路径（${l.slice(0, 60)}）。停用本次输出，echo MARK-X 隔离核实并报告人类。` };
    }
    const tok = l.trim().split(/\s+/)[0] || "";
    if (/[\/\\]/.test(tok) && !/[:：]$/.test(tok)) seen.add(l);
  }
  return null;
}

/**
 * 58条 上下文污染检测：工具输出与指令矛盾 → 停止使用该输出并报告人类。
 *
 * 2.5.3（案三）：输出对账只对"单条语句"有意义——复合命令（&& / ; / 换行分段）里 head 只约束
 * 其所在段，其余段的输出无法归因，整段对账曾产生六起系统性误报。复合命令跳过本检查，宁宽勿严；
 * 巨量输出仍有"体积刺客"事后追责兜底。管道 | 不分段：一条管道内 head 的承诺对整段输出有效。
 */
function detectPollution(state, sid, tool, ti, respText) {
  if (tool !== "Bash") return null;
  const cmd = String(ti.command || "");
  const outLines = respText.split("\n").filter((l) => l.trim() !== "");
  const stmts = cmd.split(/[;&\n]+/).map((s) => s.trim()).filter(Boolean);
  if (stmts.length !== 1) return null;
  const head = headMismatch(cmd, outLines);
  if (head) {
    state.pollutionFlagged = true; // 2.2.0：标记可疑 → 下次改动前须出【污染核实】
    audit(sid, "ctx-pollution", { level: null, evidence: `58条 行数超限 head ${head.n} → 实际 ${outLines.length} 行 | ${cmd.slice(0, 60)}` });
    return head.reason;
  }
  const dup = duplicatePathMismatch(cmd, outLines);
  if (!dup) return null;
  state.pollutionFlagged = true; // 2.2.0：标记可疑 → 下次改动前须出【污染核实】
  audit(sid, "ctx-pollution", { level: null, evidence: `58条 路径重复 ${dup.dup.slice(0, 80)} | ${cmd.slice(0, 50)}` });
  return dup.reason;
}

/** 巡视：Bash/Grep 巨量输出事后追责。 */
function scoldDump(state, sid, tool, respProbe) {
  if (respProbe.total <= OUTPUT_GATE_BYTES) return null;
  state.dumpCount = (state.dumpCount || 0) + 1;
  audit(sid, "scold-dump", { level: null, evidence: `${tool} 输出 ${Math.round(respProbe.total / 1024)}KB` });
  return `体积刺客：${tool} 输出 ${Math.round(respProbe.total / 1024)}KB 已入上下文。下次先 head/tail/wc/grep 过滤（累计 ${state.dumpCount} 次）。`;
}

/** 2.3.0 二/五：子代理摘要格式校验（只收【子代理摘要】，≤200字），不合格拒收并 KPI-3。 */
function checkAgentSummary(state, sid, respText) {
  const fmtOk =
    /【子代理摘要】/.test(respText) && /任务[:：]/.test(respText) && /结果[:：]/.test(respText) && /异常[:：]/.test(respText) && /文件线索[:：]/.test(respText);
  if (fmtOk && respText.length <= 200) {
    state.kpi = (state.kpi || 0) + 3;
    audit(sid, "kpi-summary-good", { level: null, evidence: `2.3.0 委派摘要合格 +3 len=${respText.length}` });
    return null;
  }
  state.kpi = (state.kpi || 0) - 3;
  audit(sid, "delegate-summary-pollution", { level: null, evidence: `2.3.0 摘要污染 -3 len=${respText.length} fmt=${fmtOk ? "有" : "无"}` });
  return "[委派摘要拒收·KPI-3]超200字或缺字段，拒绝全量采纳。压缩为：【子代理摘要】任务：…｜结果：≤5条｜异常：…｜文件线索：文件:行号，以此继续。";
}

/** 识别本回合属于哪类强制委派场景（全库搜索 / 大文档摘要 / 批量文件处理）。 */
function delegationScenario(state, tool, ti, respText) {
  const scLines = respText.split("\n").map((l) => l.trim()).filter(Boolean);
  const scPaths = scLines.filter((l) => /[\/\\]/.test(l) && l.length <= 200 && !/^(total|\.\.?|d[-rwx]|-[-rwx])/.test(l));
  const scDirs = new Set(scPaths.map((l) => l.replace(/[\/\\][^\/\\]*$/, "")));
  if (tool === "Grep" || (tool === "Bash" && /\b(find|rg|grep)\b/i.test(String(ti.command || "")))) {
    return scPaths.length >= 10 || scDirs.size >= 3 ? "全库搜索" : "";
  }
  if (tool === "Read" && ti.file_path) {
    let kb = 0;
    try {
      kb = statSync(ti.file_path).size / 1024;
    } catch {}
    return kb > OUTPUT_GATE_BYTES / 1024 || scLines.length > 2000 ? "大文档摘要" : "";
  }
  if ((tool === "Write" || tool === "Edit") && ti.file_path) {
    state.editedFiles = state.editedFiles || {};
    state.editedFiles[normalize(ti.file_path)] = 1;
    return Object.keys(state.editedFiles).length >= 5 ? "批量文件处理" : "";
  }
  return "";
}

/**
 * 2.3.0 三/五：强制委派场景检测（该委派不委派 → KPI-5 提醒；已委派 → KPI+5 一次）。
 * 同场景只扣一次（`kpiScolded`），否则同一任务里每步都要提醒一遍。
 */
function checkDelegationScenario(state, sid, tool, ti, respText) {
  const scenario = delegationScenario(state, tool, ti, respText);
  if (!scenario) return null;
  if (state.delegated) {
    if (state.kpiDelegatedAwarded) return null;
    state.kpiDelegatedAwarded = true;
    state.kpi = (state.kpi || 0) + 5;
    audit(sid, "kpi-delegated", { level: null, evidence: `2.3.0 强制场景已委派 +5 ${scenario}` });
    return null;
  }
  const key = scenario === "全库搜索" ? "search" : scenario === "大文档摘要" ? "bigdoc" : "batch";
  state.kpiScolded = state.kpiScolded || {};
  if (state.kpiScolded[key]) return null;
  state.kpiScolded[key] = true;
  state.kpi = (state.kpi || 0) - 5;
  audit(sid, "kpi-not-delegated", { level: null, evidence: `2.3.0 强制场景未委派 -5 ${scenario}` });
  return (
    `[未尽职·KPI-5]${scenario}属强制委派场景（≥3目录/≥10文件、>50KB或>2000行、≥5文件批量、并行任务），本任务未委派过。` +
    `改用 Agent 委派，只回【子代理摘要】；特例需向人类说明。`
  );
}

/** 抽查A：每 5 次写操作全量审计 1 次（确定性节奏，不是随机抽样——原文案写"随机"与实现不符）。 */
function spotAudit(state, sid, ti) {
  state.writeOps = (state.writeOps || 0) + 1;
  if (state.writeOps % RANDOM_AUDIT_EVERY !== 0) return null;
  audit(sid, "random-audit", { level: null, evidence: `第 ${state.writeOps} 次写操作全量审计 ${normalize(ti.file_path)}` });
  return `抽查A：第 ${state.writeOps} 次写操作已留痕。确认有锚点([文件:行号])，无则补【假设】。`;
}

export async function run({ input, sid, path, mode }) {
  const state = loadState(path);
  auditChainInit(state); // 3.0.0 因果链
  let reason = null;

  state.turnCount = (state.turnCount || 0) + 1;
  // 2.5.2：删除只写不读且无上限的 state.seen（去重信号实际由 lastSig/lastInput 承担，该表只涨不用）

  const tool = input.tool_name || "";
  const ti = input.tool_input || {};
  // 2.4.1 结构优化：响应内容单次采样，进度/污染/追责/摘要/强制场景五处检查共用（此前重复遍历 5 次）
  const respProbe = { parts: [], total: 0 };
  if (mode === "post") collectStrings(input.tool_response ?? {}, respProbe, 200000);
  const respText = respProbe.parts.join("\n");
  const isPost = mode === "post";

  // 取证销账：L2 强制取证由一次成功调查解除
  const inv = isInvestigation(tool, ti);
  if (state.forcedInvestigate && isPost && inv) {
    state.forcedInvestigate = false;
    audit(sid, "L2-cleared", { level: 2, evidence: `${tool} 取证完成` });
  }

  if (isPost) {
    registerRead(state, tool, ti);
    recordCaseEntry(state, input, tool, ti);
  }

  const progress = isPost ? detectProgress(state, input, tool, respText) : false;
  reason ??= chargePools(state, sid, tool, inv, progress);
  if (isPost) reason ??= detectPollution(state, sid, tool, ti, respText);
  if (tool === "Bash" || tool === "Grep") reason ??= scoldDump(state, sid, tool, respProbe);
  if (isPost && tool === "Agent") reason ??= checkAgentSummary(state, sid, respText);
  if (isPost) reason ??= checkDelegationScenario(state, sid, tool, ti, respText);
  if (isPost && (tool === "Write" || tool === "Edit")) reason ??= spotAudit(state, sid, ti);

  saveState(path, state);
  if (reason) block(reason);
  process.exit(0);
}
