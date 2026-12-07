// @layer 内核 · 宿主缝
/**
 * 第 1.5 层：命令硬校验（规则来源 = .ai/env-fingerprint.json 的 map 表）。
 * 2026-10-27 从 pipeline.mjs 抽出，纯搬运。
 *
 * 指纹是规则来源、本层是执行层：mtime 变化立即生效，无需重启；指纹缺失/损坏一律 fail-open + warn。
 *
 * 2026-12-03 补（KERNEL-DEFECTS C5）：fail-open 必须留审计行。
 * 此前缺指纹只 `warn` 一次，而 warn 只进 stderr、事后不可查——「这层今天醒没醒」在日志里
 * 与「醒着但没命中」完全同形，clean clone 上整层睡着却看不出来。现在跳过时写一行
 * `stage-skipped`（trigger=`hardCheck`，reason=`no-fingerprint`，带实际查找路径），每会话一行。
 */
import { statSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { auditDeny, auditSkip } from '../audit.mjs'
import { cwdOf } from './tooling.mjs'

/**
 * 指纹生成器的**实际位置**（2026-12-03）。
 *
 * 原提示写 `node packages/core/tools/env-fingerprint.mjs`——开发树布局。装进
 * `node_modules` 后该路径不存在，而这条提示是「发现这层睡着」时唯一的修复指引：
 * 照着敲只会 cannot find module，人以为修过了，层还睡着。
 */
const ENV_FP_TOOL = fileURLToPath(new URL('../../../tools/env-fingerprint.mjs', import.meta.url))

const ENV_FINGERPRINT_REL = join('.ai', 'env-fingerprint.json')
let envFpCache = { path: null, mtimeMs: 0, map: null }
let envFpMissingWarned = false

/**
 * 指纹文件位置：`FG_ENV_FP_FILE` 是**测试隔离口**（与 `FG_AUDIT_FILE` / `FG_CASE_FILE` 同思路）。
 *
 * 为什么需要它：真实调用夹具把录制时的 `map` 一起存了下来，重放时必须能指到那份 map，
 * 否则同一条 `cat` 在录制机 deny、在干净 clone 上 allow（该闸按设计 fail-open），
 * 样本会被判成「漏拦回归」。没有这个口，那几条样本只能在作者机器上成立。
 */
function fingerprintPath(cwd) {
  return process.env.FG_ENV_FP_FILE || join(cwd || process.cwd(), ENV_FINGERPRINT_REL)
}

/** 读环境指纹的 map 表；缺失或损坏返回 null（fail-open）。
 *
 * 2026-12-03 起同时回报「为什么没有」——只回 null 的话，调用方分不清
 * 「文件在、map 空」与「文件不在」，而这两者一个是层醒着没命中、一个是层整层睡着。 */
function readEnvMapResult(warn, cwd = process.cwd()) {
  const p = fingerprintPath(cwd)
  try {
    const mtimeMs = statSync(p).mtimeMs
    if (envFpCache.path !== p || envFpCache.mtimeMs !== mtimeMs) {
      const parsed = JSON.parse(readFileSync(p, 'utf8'))
      const map = parsed && parsed.map && typeof parsed.map === 'object' && !Array.isArray(parsed.map) ? parsed.map : null
      envFpCache = { path: p, mtimeMs, map }
    }
    return { map: envFpCache.map, path: p }
  } catch {
    envFpCache = { path: null, mtimeMs: 0, map: null }
    if (warn && !envFpMissingWarned) {
      envFpMissingWarned = true
      warn(`环境指纹缺失（${p}）：命令硬校验跳过（fail-open）。生成：node "${ENV_FP_TOOL}"`)
    }
    return { map: null, path: p }
  }
}

function readEnvMap(warn, cwd = process.cwd()) {
  return readEnvMapResult(warn, cwd).map
}

/**
 * 命令硬校验：任一段（|、;、&&、||、换行）的段首命令词命中 map 的 key → deny。
 * 白名单：① 引号内字符串字面量（先剥离）② 参数值（只判段首 token）③ 文件路径（含分隔符或以 . 开头）。
 */
export function hardCheck(cmd, map, warn, cwd) {
  // cwd 缺省时落回 readEnvMap 的 process.cwd()。DSH Desktop 的进程 cwd 是应用安装目录
  // （E:\DSH\DSH Desktop），不是工作区，故调用点必须传会话 cwd，否则工作区里的
  // .ai/env-fingerprint.json 永远读不到 → 本层等于没开（fail-open）。
  const m = map || readEnvMap(warn, cwd)
  if (!m) return null
  const stripped = String(cmd || '').replace(/'[^']*'|"[^"]*"/g, ' ')
  for (const seg of stripped.split(/\|\||&&|[|;\n]/)) {
    const first = seg.trim().split(/\s+/)[0]
    if (!first) continue
    if (/[\\/]/.test(first) || first.startsWith('.')) continue
    if (Object.prototype.hasOwnProperty.call(m, first)) {
      return { kind: 'deny', reason: `本机环境：用 ${m[first]} 替代 ${first}。命令：${String(cmd).slice(0, 120)}` }
    }
  }
  return null
}

/** pre-execute 阶段：段首命令词命中替代表 → 拒绝；异常 fail-open 继续。 */
export async function hardCheckStage(ctx) {
  const { exec, warn, cmd } = ctx
  if (!cmd) return null
  try {
    const cwd = cwdOf(exec)
    const { map, path } = readEnvMapResult(warn, cwd)
    if (!map) {
      // 层睡着也要留痕（C5）：这一行只表示「有命令到过这层、但没判」，
      // 不表示放行是安全的。auditSkip 按「会话 × 段」去重，缺指纹的环境里不会每条命令一行。
      auditSkip(exec, {
        trigger: 'hardCheck',
        reason: 'no-fingerprint',
        evidence: `环境指纹不可用：${path}`,
        path,
      })
      return null
    }
    const hard = hardCheck(cmd, map, warn, cwd)
    if (hard) {
      warn('硬校验拦截：', hard.reason)
      auditDeny(exec, cmd, { trigger: 'env-substitute', level: 2 })
      return hard
    }
  } catch (error) {
    warn('硬校验异常，fail-open 放行：', (error && error.message) || error)
  }
  return null
}
