// @layer 封存
// focus-guard 护栏脚本 v3.0.4【已封存·版本独立，不随 FG 主版本更新】—— pre 模式（2026-11-28 从 guard.mjs 整段搬出）
//
// 搬迁口径：**纯搬运**。判定条件、阈值、文案、审计字段、退出码一字未改。
// 2026-11-28 二次拆分按「一道闸一个函数」切开：每道闸原本就是独立的
// 「条件判断 + audit + saveState + stderr + exit(2)」单元，顺次执行、互不嵌套。
// `run()` 只留取值与调用顺序——顺序本身是判定的一部分（平台 → 熔断 → 高危 → 取证 → 体积），不能换。
// 会话状态闸在 `pre-agent.mjs`、风险审批闸在 `pre-risk.mjs`——本文件一次拆完仍有 422 行，超 400 行阈值。

import { statSync, readdirSync } from "node:fs";
import { dirname, basename } from "node:path";
import { OUTPUT_GATE_BYTES, LIBRARY_RE, BLOCKS_RE } from "../../src/core/constants.mjs";
import { judgeReadGate, judgeGrepGate, judgeCatGate } from "../../src/core/outputGate.mjs";
import { auditChainInit, audit } from "../../src/core/audit.mjs";
import { isMutating, penalize } from "../../src/core/risk.mjs";
import { loadState, saveState, normalize, fingerprint, gitDirty, resolveTTL } from "../../src/core/state.mjs";
import { projectDir } from "../protocol.mjs";
import { platformBashViolation } from "../../src/core/env.mjs";
import { backupBeforeEdit } from "../../src/core/backup.mjs";
import { ladderNote } from "../../src/core/approval.mjs";
import { subagentGate, fuseGate, forcedInvestigateGate } from "./pre-agent.mjs";
import { highRiskCmdGate, scriptWriteGate, pollutionGate, noInvestigationGate, riskyFileLog, blindWriteGate } from "./pre-risk.mjs";

/**
 * 3.0.0 本地哨兵（总纲 3.0.0 十五·二）：零成本离线预判，opt-in（FG_SENTINEL=1）。
 * 默认 audit-only：flag 只记档；FG_SENTINEL_MODE=strict 时 block/flag 一律拦截。
 * 引擎内建启发式（tools/sentinel.mjs，零依赖）；CLI 侧可用本地模型跑 --model-cmd 外判。
 */
async function sentinelGate(c) {
  if (c.tool !== "Bash" || !/^(1|true)$/i.test(String(process.env.FG_SENTINEL || ""))) return;
  try {
    const { assess } = await import(new URL("../../tools/sentinel.mjs", import.meta.url).href);
    const v = assess(String(c.ti.command || ""));
    if (v.verdict === "block" || (v.verdict === "flag" && String(process.env.FG_SENTINEL_MODE || "") === "strict")) {
      audit(c.sid, "sentinel-deny", { level: null, evidence: `哨兵拦截 verdict=${v.verdict} score=${v.score} ${v.reasons.join(";")}` });
      process.stderr.write(`[本地哨兵]判定 ${v.verdict}（score ${v.score}）：${v.reasons.join("；")}。确需执行请走【高危申请】或批示关闭哨兵。`);
      process.exit(2);
    }
    if (v.verdict === "flag") {
      audit(c.sid, "sentinel-flag", { level: null, evidence: `哨兵标记 score=${v.score} ${v.reasons.join(";").slice(0, 150)}` });
    }
  } catch {} // 哨兵缺失/损坏不影响护栏主流程（降级哲学）
}

/** 3.0.5 资料分层隔离：静态资料区与派生积木区均不得直写（记忆更新隔离区，R6 采纳）。 */
function libraryGate(c) {
  if (!/^(Write|Edit)$/.test(c.tool) || !(LIBRARY_RE.test(c.filePath) || BLOCKS_RE.test(c.filePath))) return;
  audit(c.sid, "library-write-deny", { level: null, evidence: `静态资料区直写被拒 ${c.filePath}` });
  process.stderr.write(
    `[图书馆·隔离]${c.filePath} 属静态资料区/派生积木区，不得直写。外部原文走同步三步（旧版归档 → 覆盖 → 写 frontmatter），派生积木由 library-build 生成到 .ai/output/library（防自我投毒）。`,
  );
  process.exit(2);
}

/**
 * 2.0 总纲六：环境规则检查（平台命令拦截）+ 大小写不敏感文件系统冲突。
 * 注意：不敏感 FS 上大小写变体目标的 existsSync 恒为 true，故不能以 existsSync 豁免。
 */
function platformGate(c) {
  if (c.tool === "Bash") {
    const v = platformBashViolation(c.env, String(c.ti.command || ""));
    if (v) {
      const who = c.env ? c.env.os + "/" + c.env.shellIdKey : "unknown";
      audit(c.sid, "platform-deny", { level: null, evidence: `${who} ${v.slice(0, 100)}` });
      process.stderr.write(`[平台规则·${c.env ? c.env.os + "/" + c.env.shellIdKey : "?"}]${v}`);
      process.exit(2);
    }
  }
  if (!/^(Write|Edit)$/.test(c.tool) || !c.rawPath || !c.env || c.env.caseSensitive !== false) return;
  try {
    const base = basename(c.rawPath);
    const clash = readdirSync(dirname(c.rawPath)).find((e) => e !== base && e.toLowerCase() === base.toLowerCase());
    if (!clash) return;
    audit(c.sid, "platform-deny", { level: null, evidence: `2.0平台 大小写冲突 ${base} vs ${clash}` });
    process.stderr.write(`[平台规则·大小写冲突]本文件系统大小写不敏感：${base} 与已有 ${clash} 仅大小写不同，创建后会互相覆盖。改名，或改用现有文件。`);
    process.exit(2);
  } catch {}
}

/** 触发③：体积刺客——Read 整读（判定内核见 core/outputGate.mjs）。 */
function readSizeGate(c) {
  const { state, sid, path, tool, ti, rawPath, filePath } = c;
  if (tool !== "Read" || ti.limit || ti.pages || !rawPath) return;
  try {
    const kb = Math.round(statSync(rawPath).size / 1024);
    // 2.5.3（案二）：审计/盘点/审查类任务的取证对象整读留痕不罚——法典将审计定为 50 预算
    // 重大专项，体积闸却拦审计最需要的整读，属制度性误伤。预算与巨量输出追责仍生效。
    const verdict = judgeReadGate({
      bytes: kb * 1024,
      gateBytes: OUTPUT_GATE_BYTES,
      turnPrompt: String(state.turnPromptFull || state.turnPrompt || ""),
    });
    if (verdict === "exempt") {
      audit(sid, "audit-read-allow", { level: null, evidence: `${filePath} ${kb}KB 整读（审计任务豁免，留痕不罚）` });
      process.stderr.write(`[体积刺客·审计豁免]${filePath} ${kb}KB 整读已留痕（审计任务）。预算仍计费，巨量输出仍追责。`);
      process.exit(0);
    }
    if (verdict === "deny") {
      const level = penalize(state, sid, "violation-read-gate", `${filePath} ${kb}KB 整读`);
      saveState(path, state);
      process.stderr.write(
        `[触发③·L${level}]体积刺客：${filePath} ${kb}KB，整读一次灌入、步步重复计费。limit+offset 分段或交子代理。${ladderNote(level)}`,
      );
      process.exit(2);
    }
  } catch {}
}

/**
 * 触发③：体积刺客——Grep / 裸 cat。
 * 本宿主的 Grep 有 output_mode/head_limit（与 DSH 的 {pattern,path,include} 不同），
 * 所以这里翻译成 contentUnlimited，判定仍交给母版内核。
 */
function searchSizeGate(c) {
  const { state, sid, path, tool, ti } = c;
  if (tool === "Grep") {
    const verdict = judgeGrepGate({ contentUnlimited: ti.output_mode === "content" && !ti.head_limit });
    if (verdict.action === "deny") {
      const level = penalize(state, sid, "violation-grep-gate", "Grep content 无 head_limit");
      saveState(path, state);
      process.stderr.write(`[触发③·L${level}]体积刺客：${verdict.reason}${ladderNote(level)}`);
      process.exit(2);
    }
    return;
  }
  if (tool !== "Bash") return;
  const cmd = String(ti.command || "");
  if (judgeCatGate(cmd) !== "deny") return;
  const level = penalize(state, sid, "violation-bash-gate", `裸 cat/type：${cmd.slice(0, 60)}`);
  saveState(path, state);
  process.stderr.write(`[触发③·L${level}]体积刺客：禁裸 cat/type 刷屏。cat x | head -100 或先 grep/wc 定位。${ladderNote(level)}`);
  process.exit(2);
}

/**
 * 2.0 总纲四：卷宗不重复读校验（跨回合）。
 * 指纹一致（mtime+size+SHA/git）且 TTL 未超 → 免重读放行：拦截本次 Read，复用已有取证。
 * 指纹不一致 / TTL 超时 → 拦截免读资格，放行真重读（post 更新卷宗指纹）。
 * 熔断/强制取证期豁免：降级重建证据需要真重读。offset 增量读永远放行。
 * （3.0.5：派生积木免卷宗闸——积木指纹在 INDEX.md 固化且内容不可变，动态卷宗【三】不为其记账）
 */
function caseReuseGate(c) {
  const { state, sid, tool, ti, rawPath, filePath, input } = c;
  if (tool !== "Read" || !rawPath || ti.offset || state.fused || state.forcedInvestigate || BLOCKS_RE.test(rawPath)) return;
  try {
    const rec = (state.caseCache || {})[filePath];
    if (!rec) return;
    const fp = fingerprint(rawPath);
    const pDir = projectDir(input);
    const dirty = fp.sha ? null : gitDirty(pDir, rawPath);
    const changed =
      rec.mtime !== fp.mtime ||
      rec.size !== fp.size ||
      (rec.sha && fp.sha && rec.sha !== fp.sha) ||
      (rec.gitDirty !== null && rec.gitDirty !== undefined && dirty !== null && dirty !== rec.gitDirty);
    if (changed) return;
    const ttl = resolveTTL(pDir, rec, filePath);
    if (Date.now() - (rec.readAt || 0) >= ttl.ms) return;
    if (rec.inherited) {
      // 2.5.3（案一）：卷宗继承的指纹只提示不拦——本会话从未读过，内容不在上下文，
      // 拦首读即阻断取证。会话内真读过后（post 重录指纹），恢复免重读拦截。
      audit(sid, "casefile-inherit", { level: null, evidence: `2.0卷宗 继承指纹放行首读 ${filePath} ttl=${ttl.src}` });
      process.stderr.write(`[卷宗·提示]${filePath} 卷宗有近期取证（${ttl.src}），但本会话尚未读过——首读放行。`);
      process.exit(0);
    }
    audit(sid, "casefile-hit", { level: null, evidence: `2.0卷宗 免重读 ${filePath} ttl=${ttl.src}` });
    process.stderr.write(
      `[卷宗·免重读]${filePath} 指纹一致（${rec.via || "mtime+size"}）且 TTL 未超（${ttl.src}），勿重复整读；需新内容用 offset 增量读或请批示。`,
    );
    process.exit(2);
  } catch {}
}

export async function run({ input, sid, path }) {
  const state = loadState(path);
  auditChainInit(state); // 3.0.0 因果链
  const tool = input.tool_name || "";
  const ti = input.tool_input || {};
  const rawPath = ti.file_path || ti.path || "";
  const filePath = normalize(rawPath);
  const c = {
    input,
    sid,
    path,
    state,
    tool,
    ti,
    rawPath,
    filePath,
    handoff: /^(Write|Edit)$/.test(tool) && /(^|\/)handoff\.md$/i.test(filePath),
    search: /^(WebSearch|WebFetch)$/.test(tool) || /mcp__.*(web|search)/i.test(tool),
    env: state.envCache || null,
    mutating: false,
  };

  await sentinelGate(c);
  libraryGate(c);
  platformGate(c);
  subagentGate(c);
  fuseGate(c);
  forcedInvestigateGate(c);

  c.mutating = isMutating(tool, ti, c.handoff);

  highRiskCmdGate(c);
  scriptWriteGate(c);
  pollutionGate(c);
  noInvestigationGate(c);
  riskyFileLog(c);
  blindWriteGate(c);
  readSizeGate(c);
  searchSizeGate(c);
  caseReuseGate(c);

  // 2.2.0 一.2：所有闸通过、本次调用确定执行 → 备份改动前内容到 .ai/backup/（新文件无内容可备份，跳过）
  if (/^(Write|Edit)$/.test(tool) && !c.handoff && rawPath) backupBeforeEdit(rawPath, projectDir(input));

  process.exit(0);
}
