// @layer 外围 · 宿主缝
/**
 * 版本一致性 + 成本相关两条缝（2026-10-27 从 pipeline.mjs 抽出，纯搬运）。
 *
 * ① system-prompt/assemble：峰谷成本提示行注入；
 * ② tools/post-execute：token 用量折算 → 成本台账落卷（只观测，不改决策）。
 * 外加「磁盘代码 vs 内存实例」一致性提示（FG 是 link 挂载，启动后改盘不会热更）。
 *
 * 2026-11-30 从 `guard/` 移入 `seams/`：本文件导出的是两条缝的监听器
 * （`systemPromptListener` / `postExecuteListener`），由 `index.js` 注册到
 * `system-prompt/assemble` 与 `tools/post-execute`，判定链上没有「版本/成本」这一段。
 * 此前住在闸目录里，`pipeline.mjs` 的头注释便把它当成「各层实现」之一列出——
 * 目录放错会让读代码的人误判判定链有几段。
 */
import { statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { appendCostRow } from '../cost-ledger.mjs'
import { projDirOf } from '../sessionScope.mjs'
import { isPeakAt, isSaveStreamEnabled } from '../../peak-cost.mjs'
import { recordToolResult } from '../guard/retryGuard.mjs'
import { noteVerificationProgress } from '../../core/verificationDiscipline.mjs'
import { modelIdOf } from '../guard/tooling.mjs'
import { fmtTime } from '../../core/state.mjs'

/** 每次改动流水线递增；用于磁盘/内存版本一致性提示 */
const PIPELINE_VERSION = '3.2.1-m1'

// 比对对象仍是 src/dsh/pipeline.mjs 的 mtime（本模块位于 src/dsh/guard/ 下）。
const PIPELINE_FILE = fileURLToPath(new URL('../pipeline.mjs', import.meta.url))

/**
 * 运行实例的"内存版本时间戳"：模块加载（DSH 启动）时采一次。
 * FG 是 link 挂载，启动后改盘不会重新加载 —— 与磁盘 mtime 比对即可发现"跑旧代码"。
 */
const MEM_PIPELINE_MTIME = (() => {
  try {
    return statSync(PIPELINE_FILE).mtimeMs
  } catch {
    return null
  }
})()

let diskVersionWarned = false

/** 单次检查：磁盘与内存不一致 → 警告一次（warn 只写日志，不抛错、不阻塞） */
export function warnIfStaleOnce(warn) {
  if (diskVersionWarned || MEM_PIPELINE_MTIME === null) return false
  try {
    const diskMtime = statSync(PIPELINE_FILE).mtimeMs
    if (diskMtime === MEM_PIPELINE_MTIME) return false
    diskVersionWarned = true
    warn(
      `[focus-guard] 磁盘代码已更新（${PIPELINE_VERSION}，磁盘 mtime=${diskMtime} ≠ 内存 mtime=${MEM_PIPELINE_MTIME}），当前运行实例为旧版，请重启 DSH`,
    )
    return true
  } catch (error) {
    warn('版本一致性检查失败（不阻塞）:', (error && error.message) || error)
    return false
  }
}

const PIPELINE_VERSION_INFO = { version: PIPELINE_VERSION, memoryMtime: MEM_PIPELINE_MTIME }

/** 供自检/诊断调用：返回本次是否检出磁盘更新 */
export function checkDiskVersion(warn = console.warn) {
  return warnIfStaleOnce(warn)
}

export { PIPELINE_VERSION_INFO }

/**
 * 成本提示行（≤30 字；省流开启时追加后缀）。
 *
 * 2026-11-21：**按会话冻结**。原先每步按当前时钟/省流开关重算，峰谷切换或开一次省流
 * 都会改写 system 段 → 宿主 `in-history` 追加一条新 system 消息（约 2.5k tokens）。
 * 冻结后同一会话内该段字节恒定，跨峰谷也不再抖。
 */
const costLineBySession = new Map()
const COST_LINE_MAX = 64

function promptCostLine(sid) {
  if (sid && costLineBySession.has(sid)) return costLineBySession.get(sid)
  let base
  try {
    base = isPeakAt(new Date()).inPeak
      ? '【成本】高峰时段，建议压缩输出。'
      : '【成本】低谷时段，可放心输出。'
  } catch {
    base = '【成本】低谷时段，可放心输出。'
  }
  let line
  try {
    line = isSaveStreamEnabled() ? base + '（主动省流已开）' : base
  } catch {
    line = base
  }
  if (sid) {
    if (costLineBySession.size >= COST_LINE_MAX) {
      costLineBySession.delete(costLineBySession.keys().next().value)
    }
    costLineBySession.set(sid, line)
  }
  return line
}

/** 兼容多家常字段名的用量提取；无用量返回 null */
function usageOf(u) {
  if (!u || typeof u !== 'object') return null
  const usage = {
    input: u.input ?? u.input_tokens ?? u.prompt_tokens,
    cacheRead: u.cacheRead ?? u.cache_read_input_tokens ?? u.prompt_cache_hit_tokens,
    output: u.output ?? u.output_tokens ?? u.completion_tokens,
  }
  return usage.input || usage.output ? usage : null
}

/** 成本台账停摆检测（2026-10-18）：连续多少条工具结果拿不到 usage 就告警一次。 */
const COST_MISS_WARN_AT = 5
let costMissStreak = 0

/**
 * 把成本行追加到下游装配结果里（形状见 dsh-system-prompt/lib/index.js:338-354）。
 * 官方 assembly 顶层没有 text/system 字段，因此优先以新增 section 的方式注入
 * （原实现遍历 text/system 等键，恒不命中）；其余形状为兼容分支。
 */
function appendCostLine(downstream, line) {
  if (typeof downstream === 'string') return downstream ? downstream + '\n' + line : line
  if (Array.isArray(downstream)) return [...downstream, line]
  if (!downstream || typeof downstream !== 'object') return downstream
  if (Array.isArray(downstream.sections)) {
    return { ...downstream, sections: [...downstream.sections, { name: 'focus-guard-cost', text: line }] }
  }
  for (const k of ['system', 'systemPrompt', 'text', 'prompt']) {
    if (typeof downstream[k] === 'string') return { ...downstream, [k]: downstream[k] + '\n' + line }
  }
  return downstream
}

/** ② 系统提示装配：追加成本提示行（改写失败原样放行下游） */
export function systemPromptListener({ warn }) {
  return async (assembly, context, next) => {
    warnIfStaleOnce(warn)
    let downstream
    try {
      downstream = await next()
      const header = context && context.agent && context.agent.session ? context.agent.session.header : null
      return appendCostLine(downstream, promptCostLine(header ? header.id : null))
    } catch (error) {
      warn('system-prompt 注入异常，原样放行：', (error && error.message) || error)
    }
    return downstream
  }
}

/** ③ 工具执行后：用量折算落台账（只观测；next 缺失时兜底 undefined，不影响下游默认决策） */
export function postExecuteListener({ warn }) {
  return async (exec, result, next) => {
    try {
      recordToolResult(exec, result)
    } catch {
      /* 重复命令闸记录失败不影响成本核算 */
    }
    try {
      noteVerificationProgress(exec, result)
    } catch {
      /* 改动后清验证计数失败不阻断 */
    }
    try {
      const usage =
        usageOf(result && result.usage) ||
        usageOf(exec && exec.usage) ||
        usageOf(result && result.meta && result.meta.usage)
      if (usage) {
        costMissStreak = 0
        // 模型标识与画像共用同一个出口（tooling.modelIdOf）：两处各写一份时，补了会话头路径的
        // 那份会生效、漏补的那份恒记 unknown——成本台账与画像就会指向两个不同的模型。
        const model = modelIdOf(exec) || (result && result.model) || 'unknown'
        const { inPeak } = isPeakAt(new Date())
        // 传会话项目目录：成本台账必须落进**这份**卷宗，而不是插件安装目录下的另一份。
        // 时间走 fmtTime（本地、无 `Z`）：同一份卷宗里【一】【三】【四】都是本地时间，
        // 只有【五】写 `toISOString()`——实测同一时刻两处差 8 小时，读者会以为成本行来自别的会话。
        // 判据：一份文档只允许一种时间写法。
        appendCostRow(fmtTime(Date.now(), true), model, inPeak, usage, projDirOf(exec))
      } else {
        // 2026-10-18 修（REPORT-2026-10-12「成本台账静默停摆」）：原实现无 else——
        // 宿主不提供 usage 时整条成本核算静默失效（台账 10-08 起零新增，没人发现）。
        // 连续多次拿不到就 warn 一次，把"停摆"变成可见信号。
        costMissStreak += 1
        if (costMissStreak === COST_MISS_WARN_AT) {
          warn(
            `成本台账停摆：连续 ${COST_MISS_WARN_AT} 次工具结果都没有 usage 字段（宿主未提供），本会话成本未记账。`,
          )
        }
      }
    } catch (error) {
      warn('成本核算异常（不阻塞）:', (error && error.message) || error)
    }
    return next()
  }
}
