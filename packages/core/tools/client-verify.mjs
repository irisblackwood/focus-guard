#!/usr/bin/env node
/**
 * 客户版验收：把「装出来的包」当对象查，不读源码树。开发期工具，不随包发布。
 *
 * 用法（仓根）：
 *   npm run client:verify -- --root <包根>   # 解包目录 / node_modules/focus-guard
 *   npm run client:verify -- --root <包根> --json
 * 退出码：0 全过；1 有失败项。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const argv = process.argv.slice(2)
const argOf = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null)
const ROOT = argOf('--root') || join(dirname(fileURLToPath(import.meta.url)), '..')
const JSON_OUT = argv.includes('--json')

const rows = []
const record = (name, ok, note, detail = '') => rows.push({ name, ok, note, detail })

/** 交付面：装出来的包里必须有的东西。缺一件，客户手里就是残的。 */
function checkFiles() {
  const required = [
    'package.json',
    'NOTICE',
    'src/dsh/index.js',
    'src/core/constants.mjs',
    'hooks/guard.mjs',
    'hooks/hooks.json',
    'tools/selftest.mjs',
    'docs/RULES.md',
    'docs/THREAT-MODEL.md',
    'docs/ARCH-MAP.md',
    'docs/architecture-map.mermaid',
    'docs/RELEASE-POLICY.md',
    // 皮层资产：随包分发（3.5.5）。缺了脑壳退回解析椭球，`assets/NOTICE.md` 的授权声明也就落空。
    'assets/cortex.bin',
    'assets/NOTICE.md',
  ]
  const missing = required.filter((f) => !existsSync(join(ROOT, f)))
  // 技能是目录，单独数：`skills/<name>/SKILL.md`
  const skills = ['focus-thinking', 'focus-rules', 'focus-plan']
  const skillMissing = skills.filter((s) => !existsSync(join(ROOT, 'skills', s, 'SKILL.md')))
  record('交付面', !missing.length && !skillMissing.length, missing.concat(skillMissing).join('、') || `${required.length} 项 + ${skills.length} 个技能齐`)
}

/** 版本面：包自称的版本与引擎常量必须一致，否则 SessionStart 会报 deploy-mismatch。 */
function checkVersion() {
  let pkg
  let engine
  try {
    pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
    engine = readFileSync(join(ROOT, 'src/core/constants.mjs'), 'utf8').match(/ENGINE_VERSION\s*=\s*["']([^"']+)["']/)?.[1]
  } catch (e) {
    return record('版本面', false, `读不到：${e.code || e.message}`)
  }
  record('版本面', !!pkg && pkg === engine, `package ${pkg} / ENGINE ${engine}`)
}

/** 入口：宿主 `import` 这个包拿到的是什么。拿不到 name/apply，装上也挂不起来。 */
async function checkEntry() {
  try {
    const mod = await import(pathToFileURL(join(ROOT, 'src/dsh/index.js')).href)
    record('入口', mod.name === 'focus-guard' && typeof mod.apply === 'function', `name=${mod.name} apply=${typeof mod.apply}`)
  } catch (e) {
    record('入口', false, `${e.code || ''} ${e.message}`.trim())
  }
}

/** 自检：包内 `selftest` 是唯一跟着包走的验收，它绿才谈得上"模块按预期工作"。 */
function checkSelftest() {
  // 状态落点跟 cwd 走：直接在包根跑会把 `.focus-guard/` 与一条 `.gitignore` 写进包目录。
  // 换到包内的一次性子目录跑，跑完连目录一起删——不给「验完多两个文件」留口子。
  const work = mkdtempSync(join(ROOT, '.cv-work-'))
  try {
    const p = spawnSync(process.execPath, [join(ROOT, 'tools/selftest.mjs')], { cwd: work, encoding: 'utf8', timeout: 180000 })
    const out = `${p.stdout || ''}${p.stderr || ''}`
    const passed = (out.match(/✓/g) || []).length
    const failed = (out.match(/✗/g) || []).length
    record('自检', p.status === 0 && failed === 0, `${passed} 项通过${failed ? ` / ${failed} 项失败` : ''}`, p.status === 0 ? '' : out.slice(-400))
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/**
 * 跑装配声明里的原串——不自己拼路径，拼了就测不到「第一跳指向哪」。
 *
 * cwd 必须是一次性目录：hook 进程拿不到工作区时会退到 cwd，而这个 cwd 就是包根——
 * 一次验收下来，包里会多出 `.focus-guard/` 与一条 `.gitignore`。
 */
function runHook(event, payload, index = 0) {
  const hooks = JSON.parse(readFileSync(join(ROOT, 'hooks/hooks.json'), 'utf8')).hooks
  const cmd = hooks[event][index].hooks[0].command
  const work = mkdtempSync(join(ROOT, '.cv-hook-'))
  try {
    return spawnSync(cmd, {
      shell: true,
      cwd: work,
      input: JSON.stringify(payload),
      encoding: 'utf8',
      timeout: 60000,
      env: { ...process.env, CLAUDE_PLUGIN_ROOT: ROOT, ZCODE_PROJECT_DIR: work, CLAUDE_PROJECT_DIR: '' },
    })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** 注入：SessionStart 得吐 Claude 方言的 additionalContext，空输出等于钩子没接上。 */
function checkHookInject() {
  const p = runHook('SessionStart', { session_id: 'client-verify', cwd: ROOT })
  const out = `${p.stdout || ''}${p.stderr || ''}`
  let text = ''
  try {
    text = JSON.parse(p.stdout).hookSpecificOutput.additionalContext || ''
  } catch {
    /* 落到下面的失败分支 */
  }
  record('钩子·注入', text.length > 200, text ? `${text.length} 字注入` : `无 additionalContext（exit ${p.status}）`, text ? '' : out.slice(-300))
}

/** 拦截：硬拦截靠 exit 2，不是靠输出。这一跳丢了退出码，客户那边就是全放行。 */
function checkHookBlock() {
  const p = runHook('PreToolUse', { session_id: 'client-verify', tool_name: 'Bash', tool_input: { command: 'git push --force origin main' } })
  record('钩子·拦截', p.status === 2, `exit ${p.status}`, p.status === 2 ? '' : `${p.stdout || ''}${p.stderr || ''}`.slice(-300))
}

const t0 = Date.now()
checkFiles()
checkVersion()
await checkEntry()
checkSelftest()
checkHookInject()
checkHookBlock()

const failed = rows.filter((r) => !r.ok)
const ms = Date.now() - t0

if (JSON_OUT) {
  console.log(JSON.stringify({ root: ROOT, ok: !failed.length, ms, rows }, null, 2))
} else {
  console.log(`\n客户版验收  ${ROOT}\n`)
  for (const r of rows) console.log(`  ${r.ok ? '✓' : '✗'} ${r.name.padEnd(10, '　')} ${r.note}`)
  if (failed.length) {
    console.log('')
    for (const r of failed) if (r.detail) console.log(`  [${r.name}] ${r.detail.split('\n').slice(-6).join('\n    ')}`)
  }
  console.log(`\n  ${rows.length - failed.length}/${rows.length} 通过 · ${(ms / 1000).toFixed(1)}s\n`)
}
process.exit(failed.length ? 1 : 0)
