// @layer 内核 · 宿主缝
/**
 * post-execute 诊断层（段 4–9，2026-12-19 从 postProgress.mjs 拆出）。
 *
 * 为什么单独成件：六段共用同一组谓词（工具名正则 / audit / normalize / 阈值），
 * 但彼此不互相调用，也没有跨段状态——`postProgressListener` 按优先级逐段试，
 * 第一段产出 reason 就短路。它们留在主文件里，只是因为当初按段号顺序往下写，
 * 与职责无关；结果是主文件越过 400 行阈值，成为结构异味。
 *
 * 拆法：每段导出为独立函数，依赖由 `d` 一次传入。不用工厂包住六段——那样工厂
 * 自己会变成 183 行的长函数，等于把一条异味换成另一条。正则与阈值仍由主文件
 * 持有（段 1–3 也用），这里只借用不另立一份。
 */
import { statSync } from 'node:fs'

// 段 4/9 · 58条 上下文污染检测（批 2 的消费侧在此闭环）

/** 输出与指令矛盾：head N 行实得更多 / 清单出现不可能的重复路径。 */
export function detectCtxPollution(ctx, d) {
  const { sid, tool, ti, isFail, state, respText } = ctx
  if (isFail || !d.P.BASH.test(tool)) return null
  let reason = null
  const cmd = String(ti.command || '')
  const outLines = respText.split('\n').filter((l) => l.trim() !== '')
  // 2.5.3（案三）：输出对账只对单条语句有意义；复合命令跳过分段对账，宁宽勿严。
  const stmts = cmd.split(/[;&\n]+/).map((s) => s.trim()).filter(Boolean)
  if (stmts.length === 1) {
    const hm = cmd.match(/\bhead\s+(?:-n\s*(\d{1,6})|-(\d{1,6}))\b/)
    if (hm) {
      const n = parseInt(hm[1] || hm[2], 10)
      if (n > 0 && outLines.length > n) {
        state.pollutionFlagged = true
        d.audit(sid, 'ctx-pollution', {
          level: null,
          evidence: `58条 行数超限 head ${n} → 实际 ${outLines.length} 行 | ${cmd.slice(0, 60)}`,
        })
        reason = `[38条·上下文污染]输出与指令矛盾：head ${n} 行实得 ${outLines.length}。停用本次输出，echo MARK-X 隔离核实并报告人类。`
      }
    }
    if (!reason && /\b(find|git\s+(ls-files|ls-tree))\b/.test(cmd)) {
      const seen = new Set()
      let dup = ''
      for (const l of outLines) {
        if (seen.has(l)) {
          dup = l
          break
        }
        const tok = l.trim().split(/\s+/)[0] || ''
        if (/[/\\]/.test(tok) && !/[:：]$/.test(tok)) seen.add(l)
      }
      if (dup) {
        state.pollutionFlagged = true
        d.audit(sid, 'ctx-pollution', {
          level: null,
          evidence: `58条 路径重复 ${dup.slice(0, 80)} | ${cmd.slice(0, 50)}`,
        })
        reason = `[38条·上下文污染]清单出现不可能的重复路径（${dup.slice(0, 60)}）。停用本次输出，echo MARK-X 隔离核实并报告人类。`
      }
    }
  }
  return reason
}

// 段 5/9 · 巨量输出事后追责

/** 巨量输出事后追责。注意：原实现**不看 isFail**（失败的巨量输出同样要追责），此处保持。 */
export function scoldDump(ctx, d) {
  const { sid, tool, state, respProbe } = ctx
  if (!(d.P.BASH.test(tool) || d.P.GREP.test(tool))) return null
  if (respProbe.total <= d.L.OUTPUT_GATE_BYTES) return null
  state.dumpCount = (state.dumpCount || 0) + 1
  d.audit(sid, 'scold-dump', { level: null, evidence: `${tool} 输出 ${Math.round(respProbe.total / 1024)}KB` })
  return `体积刺客：${tool} 输出 ${Math.round(respProbe.total / 1024)}KB 已入上下文。下次先 head/tail/wc/grep 过滤（累计 ${state.dumpCount} 次）。`
}

// 段 6/9 · 子代理摘要格式校验

/** 只收【子代理摘要】，≤200 字，五段字段齐全；合格 +3、不合格 -3。 */
export function checkDelegateSummary(ctx, d) {
  const { sid, tool, isFail, state, respText } = ctx
  if (isFail || !d.P.AGENT.test(tool)) return null
  const sumText = respText
  const fmtOk =
    /【子代理摘要】/.test(sumText) &&
    /任务[:：]/.test(sumText) &&
    /结果[:：]/.test(sumText) &&
    /异常[:：]/.test(sumText) &&
    /文件线索[:：]/.test(sumText)
  if (!fmtOk || sumText.length > 200) {
    state.kpi = (state.kpi || 0) - 3
    d.audit(sid, 'delegate-summary-pollution', {
      level: null,
      evidence: `2.3.0 摘要污染 -3 len=${sumText.length} fmt=${fmtOk ? '有' : '无'}`,
    })
    return '[委派摘要拒收·KPI-3]超200字或缺字段，拒绝全量采纳。压缩为：【子代理摘要】任务：…｜结果：≤5条｜异常：…｜文件线索：文件:行号，以此继续。'
  }
  state.kpi = (state.kpi || 0) + 3
  d.audit(sid, 'kpi-summary-good', { level: null, evidence: `2.3.0 委派摘要合格 +3 len=${sumText.length}` })
  return null
}

// 段 7/9 · 强制委派场景检测（该委派不委派 → KPI-5；已委派 → KPI+5 一次）

/** 识别三类强制委派场景：全库搜索 / 大文档摘要 / 批量文件处理。 */
export function detectForcedDelegation(ctx, d) {
  const { sid, tool, ti, isFail, state, respText } = ctx
  if (isFail) return null
  const scLines = respText.split('\n').map((l) => l.trim()).filter(Boolean)
  const scPaths = scLines.filter((l) => /[/\\]/.test(l) && l.length <= 200 && !/^(total|\.\.?|d[-rwx]|-[-rwx])/.test(l))
  const scDirs = new Set(scPaths.map((l) => l.replace(/[/\\][^/\\]*$/, '')))
  let scenario = ''
  if (d.P.GREP.test(tool) || (d.P.BASH.test(tool) && /\b(find|rg|grep)\b/i.test(String(ti.command || '')))) {
    if (scPaths.length >= 10 || scDirs.size >= 3) scenario = '全库搜索'
  } else if (d.P.READ.test(tool) && ti.file_path) {
    let kb = 0
    try {
      kb = statSync(ti.file_path).size / 1024
    } catch {
      kb = 0
    }
    if (kb > d.L.OUTPUT_GATE_BYTES / 1024 || scLines.length > 2000) scenario = '大文档摘要'
  } else if (d.P.WRITE.test(tool) && ti.file_path) {
    state.editedFiles = state.editedFiles || {}
    state.editedFiles[d.normalize(ti.file_path)] = 1
    if (Object.keys(state.editedFiles).length >= 5) scenario = '批量文件处理'
  }
  if (!scenario) return null
  if (state.delegated) {
    if (!state.kpiDelegatedAwarded) {
      state.kpiDelegatedAwarded = true
      state.kpi = (state.kpi || 0) + 5
      d.audit(sid, 'kpi-delegated', { level: null, evidence: `2.3.0 强制场景已委派 +5 ${scenario}` })
    }
    return null
  }
  state.kpiScolded = state.kpiScolded || {}
  const key = scenario === '全库搜索' ? 'search' : scenario === '大文档摘要' ? 'bigdoc' : 'batch'
  if (state.kpiScolded[key]) return null
  state.kpiScolded[key] = true
  state.kpi = (state.kpi || 0) - 5
  d.audit(sid, 'kpi-not-delegated', { level: null, evidence: `2.3.0 强制场景未委派 -5 ${scenario}` })
  return (
    `[未尽职·KPI-5]${scenario}属强制委派场景（≥3目录/≥10文件、>50KB或>2000行、≥5文件批量、并行任务），本任务未委派过。` +
    `改用 Agent 委派，只回【子代理摘要】；特例需向人类说明。`
  )
}

// 段 8/9 · 抽查A：每 5 次写操作全量审计 1 次（确定性节奏，不是随机抽样）

/** 抽查A：确定性节奏的留痕。 */
export function spotCheckA(ctx, d) {
  const { sid, tool, ti, isFail, state } = ctx
  if (isFail || !d.P.WRITE.test(tool)) return null
  state.writeOps = (state.writeOps || 0) + 1
  if (state.writeOps % d.L.RANDOM_AUDIT_EVERY !== 0) return null
  d.audit(sid, 'random-audit', {
    level: null,
    evidence: `第 ${state.writeOps} 次写操作全量审计 ${d.normalize(ti.file_path)}`,
  })
  return `抽查A：第 ${state.writeOps} 次写操作已留痕。确认有锚点([文件:行号])，无则补【假设】。`
}

// 段 9/9 · 抽查B：反规避随机检查点（只挂检查点，不产出 reason）

/**
 * 抽查B（2026-10-19；与抽查A 的 RANDOM_AUDIT_EVERY **完全独立**）。
 *
 * 目的：让"何时被检查"不可预测，"攒着批量绕过"无法规划。
 * 触发时机只能是 post-execute（那次写已经发生），所以这里只**挂检查点**：
 * pre-execute 第 3 层只清 pending、**默认不打断**（2026-10-27 改；旧"拒一次"语义保留在
 * `FG_RANDOM_FUSE_BLOCK=1`）。因此本段**不产出 reason**。
 */
export function spotCheckB(ctx, d) {
  const { sid, tool, isFail, state } = ctx
  if (isFail || !d.P.WRITE.test(tool)) return
  const fuseInterval = d.randomFuseInterval()
  if (!fuseInterval) return
  state.fuseOps = (state.fuseOps || 0) + 1
  const nextAt = Number(state.fuseNextAt) || 0
  if (nextAt <= 0) {
    // 第一轮先定阈值，不在本轮就触发（否则"2-5 次"会退化成"第一次就查"）
    state.fuseNextAt = state.fuseOps + fuseInterval.pick()
    return
  }
  if (state.fuseOps < nextAt) return
  const gap = state.fuseOps - nextAt
  state.randomFusePending = true
  state.randomFuseAt = state.fuseOps
  state.fuseNextAt = state.fuseOps + fuseInterval.pick()
  d.audit(sid, 'random-fuse', {
    level: null,
    evidence: `反规避抽查B：第 ${state.fuseOps} 次写操作命中随机检查点（间隔 ${fuseInterval.kind === 'fixed' ? fuseInterval.n : '2-5 随机'}${gap > 0 ? `，超出阈值 ${gap} 次` : ''}）`,
  })
}
