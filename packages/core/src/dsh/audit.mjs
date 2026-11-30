/**
 * focus-guard 原生插件 · 审计接入（3.0.5；3.0.8 起底层下沉；2026-11-30 拆出成本台账）
 *
 * 卷宗写入口：`AUDIT.log` **拦截留痕**。成本台账已拆到 `cost-ledger.mjs`——
 * 两个册子、两种语义，此前共处一文件让 14 个只写留痕的调用方间接依赖了计费与状态。
 *
 * 一切写入独立 try/catch：留痕失败只 warn，绝不阻断宿主主流程；
 * 也绝不因写失败把拦截降级成放行（见 pipeline.mjs 调用次序）。
 *
 * 2026-10-18 架构修正：通用的"JSONL 追加 + 体积轮转"下沉到 `src/core/audit-writer.mjs`，
 * 本文件只保留 **DSH 语义**（exec → session 口径、deny/红线豁免字段）。
 * 理由：适配层 `eligibility-gate.mjs` 需要写审计，但适配层不能反向依赖宿主缝。
 *
 * 依赖纪律（2026-11-30）：只依赖 `sessionScope`、`guard/tooling`、`core/audit-writer` 三者。
 * 此前还 import `peak-cost` 与 `core/state`（取卷宗路径），使**审计出口反向依赖状态**——
 * 改状态的人可能被动改到审计。拆出成本后这两个依赖一并消失。
 */
import { sidOf as sidOfAny } from './sessionScope.mjs'
import { commandOf } from './guard/tooling.mjs'
import {
  AUDIT_FILE,
  AUDIT_MAX_BYTES,
  AUDIT_ARCHIVE_KEEP,
  auditFilePath,
  appendAudit,
  buildAuditRow,
  rotateAuditIfNeeded,
} from '../core/audit-writer.mjs'

// 兼容旧的引用面：底层实现已下沉，这里继续对外暴露同名符号。
export {
  AUDIT_FILE,
  AUDIT_MAX_BYTES,
  AUDIT_ARCHIVE_KEEP,
  auditFilePath,
  appendAudit,
  buildAuditRow,
  rotateAuditIfNeeded,
}

/** 从 exec 取会话标识（三处写入共用的口径）。 */
function sessionOf(exec) {
  // ⚠ 取值口径必须与官方桥一致（lib/index.js:349-354）——真实会话 id 在 agent.session.header.id。
  // 2026-10-10 实测：只认 exec.sessionId / agent.sessionId / agent.id 会全部取空，
  // 于是所有会话退化成同一个哨兵值（真实 AUDIT.log 里 439 条记录都记在它名下，
  // 而取值正确的 seams 写的是 sess_<uuid>）——这会造成跨会话状态与审计互相污染。
  // 2026-11-25：实现搬到 `sessionScope.mjs`，与另外 6 个模块共用一份。
  return sidOfAny(exec)
}

/**
 * ask（需审批）写入一条审计（2026-11-21，ARCH-MAP #11）。
 *
 * 病根：此前只有 deny 落审计；riskStage 返回 `{kind:'ask'}` 时不落任何行——
 * 宿主审批策略为 never 时 ask 被自动拒绝，模型看到 `user rejected tool`，
 * FG 侧却没有任何"我提过审批"的证据（手机端 92 步被拒后 AUDIT.log 只有 startup 一行）。
 */
export function auditAsk(exec, cmd, detail = {}) {
  return appendAudit(
    buildAuditRow(sessionOf(exec), 'needApproval', {
      trigger: detail.trigger || 'risk',
      level: detail.level ?? 2,
      evidence: cmd,
      evidenceLimit: 120,
    }),
  )
}

/**
 * 拦截写入一条审计记录（JSONL 追加，字段与 hooks/guard.mjs 口径一致）。
 * 2026-10-18 修（REPORT-2026-10-12 P2）：trigger/level 原为常量 'high-risk-rm'/3，
 * 与真实拦截规则无关 —— `ls -la` 也被记成 "high-risk-rm"，审计无法回答"为什么被拦"。
 * 现由调用点传 detail.trigger（规则名），缺省才退回 'unspecified'。
 * @param {unknown} exec
 * @param {unknown} cmd
 * @param {{ trigger?: string, level?: number|null }} [detail]
 */
export function auditDeny(exec, cmd, detail = {}) {
  // 2026-11-28：拦截行补 `tool` + `command` 指纹。
  //
  // 原状只有 `evidence`（人写的理由）+ `turn`/`step`，**拦的是哪个工具、哪条命令一概不留**。
  // 后果是「拦下之后发生了什么」无从对账：既没法把拦截与后一次调用配对，也分不出
  // 「同一条命令原样重试」和「换了写法」。实测 2104 行日志里 48 条拦截，全部没有指纹——
  // 收益侧无数据，一半缺口在这里，不在统计方法上。
  //
  // 口径与 `eligibility-gate` 已有的 `tool`/`command` 一致，不另起名字。
  // 命令取 `commandOf`（write/read 类工具没有命令文本，记 null，不编造）。
  const raw = commandOf(exec)
  return appendAudit(
    buildAuditRow(sessionOf(exec), 'deny', {
      trigger: detail.trigger || 'unspecified',
      level: detail.level ?? 3,
      evidence: cmd,
      evidenceLimit: 120,
      extra: {
        tool: String((exec && exec.name) || 'unknown'),
        command: raw === null ? null : String(raw).slice(0, 120),
      },
    }),
  )
}

/**
 * 红线上下文豁免留痕（3.0.6 P0，HANDOFF §八）。
 * 命中绝对红线但被判为"被引用的命令字符串"而豁免时调用——豁免不是静默放行，必须可审计。
 */
export function auditRedlineExempt(exec, cmd, detail = {}) {
  return appendAudit(
    buildAuditRow(sessionOf(exec), 'redline-exempt', {
      trigger: detail.redline || 'absolute-redline',
      level: null,
      evidence: `${detail.detail || ''} | ${String(cmd).slice(0, 120)}`,
      evidenceLimit: 300,
      extra: { basis: detail.basis || null },
    }),
  )
}
