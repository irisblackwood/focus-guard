#!/usr/bin/env node
/**
 * 客户版验收：把「装出来的包」当对象查，不读源码树。开发期工具，不随包发布。
 *
 * 三种用法（仓根）：
 *   npm run client:verify                    # 验开发树本身——快，但**不是客户路径**
 *   npm run client:verify -- --root <包根>    # 验指定的解包目录 / node_modules/focus-guard
 *   npm run client:verify -- --as-client     # 自己 pack → 解包 → 在「用户机器」里验
 *
 * `--as-client` 才是真客户路径。前两种在开发机上跑，三个条件同时成立，缺陷照不到：
 *   ① 代码是开发树那份 → `../../..` 恰好指对地方（3.5.5 的 `status` 读包相对路径就靠这个藏住）
 *   ② 环境有历史 → `.gitignore` 早写好、`.git` 早存在（运行时忽略不设也看不出来）
 *   ③ 环境变量继承开发机 → `FG_*`、`DSH_HOME` 都指向真实工作区
 * `--as-client` 把这三条全断掉：只有 `files` 白名单里的文件、cwd 在包外、临时根在系统目录。
 *
 * 退出码：0 全过；1 有失败项。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tempDir, dispose } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'

const argv = process.argv.slice(2)
const argOf = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null)
const JSON_OUT = argv.includes('--json')
const AS_CLIENT = argv.includes('--as-client')
const WIN = process.platform === 'win32'
const BIN = (n) => (WIN ? `${n}.cmd` : n)

/** 开发树里的包根。`--as-client` 时只用来 pack，不当验的对象。 */
const SRC_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
let ROOT = argOf('--root') || SRC_ROOT
/** 「用户机器」的根。`--as-client` 才有；所有一次性目录都建在它下面。 */
let BOX = ''

const rows = []
const record = (name, ok, note, detail = '') => rows.push({ name, ok, note, detail })

/**
 * 造一台「用户机器」：pack 出来的 tgz 解到一个空目录。
 *
 * 根走 `tempDir()` 而不是自己 `mkdtempSync(tmpdir())`——临时资源只有一个入口，
 * 进程退出由 `dispose()` 收，`finally` 只是兜底。
 *
 * 落点不在 `ROOT` 内部就够：解包目录的 `../../..` 上溯三级是这台「机器」的根，
 * 不是开发树；`status` 那类读包相对路径的实现到这里立刻断。真实安装位置
 * （`node_modules/focus-guard/tools` 上三级是 `node_modules`）同形。
 */
function materializeClient() {
  const box = tempDir('clientbox')
  const pack = spawnSync(BIN('npm'), ['pack', '--pack-destination', box], {
    cwd: SRC_ROOT,
    encoding: 'utf8',
    shell: WIN,
    timeout: 180000,
  })
  if (pack.status !== 0) throw new Error(`npm pack 失败：${((pack.stderr || pack.stdout) || '').trim().slice(0, 300)}`)
  const tgz = readdirSync(box).find((f) => f.endsWith('.tgz'))
  if (!tgz) throw new Error('npm pack 没有产出 .tgz')
  const pkgRoot = join(box, 'pkg')
  mkdirSync(pkgRoot, { recursive: true })
  // 用相对路径 + cwd=box：Windows 的 tar 把 `C:\...` 当成 `host:path`（远程复制语法），
  // 报 "Cannot connect to C: resolve failed"。相对路径没有冒号，两边 tar 都认。
  const untar = spawnSync('tar', ['-xzf', tgz, '-C', 'pkg', '--strip-components=1'], {
    cwd: box,
    encoding: 'utf8',
    timeout: 120000,
  })
  if (untar.status !== 0) throw new Error(`解包失败：${((untar.stderr || untar.stdout) || '').trim().slice(0, 300)}`)
  return { box, pkgRoot }
}

/**
 * 一次性工作区。
 *
 * **绝不建在 ROOT 内部**：那是「假隔离」——cwd 换成 ROOT 的子目录，`../../..`
 * 往上爬三步又回到包根，第 8 条那类缺陷照样绿。`--as-client` 下建在「用户机器」里，
 * 其余情况走 `tempDir()`。
 */
function newWork(tag) {
  if (BOX) {
    const base = join(BOX, 'work')
    mkdirSync(base, { recursive: true })
    return mkdtempSync(join(base, `${tag}-`))
  }
  return tempDir(tag)
}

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
    'tools/focusguard.mjs',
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

/**
 * 入口：宿主 `import` 这个包拿到的是什么。
 *
 * `--as-client` 时改成**静态检查**：解包目录没有 `node_modules`，真 import 会因为
 * 缺 `cordis` 失败——那不是客户状态（客户由 pnpm 装依赖）。判据与 `install-check` 同形。
 */
async function checkEntry() {
  const abs = join(ROOT, 'src/dsh/index.js')
  if (AS_CLIENT) {
    if (!existsSync(abs)) return record('入口', false, 'src/dsh/index.js 不在包里')
    const src = readFileSync(abs, 'utf8')
    const hasName = /export\s+(?:const|let)\s+name\s*=/.test(src)
    const hasApply = /export\s+(?:async\s+)?function\s+apply\s*\(/.test(src)
    return record('入口', hasName && hasApply, `静态：name=${hasName} apply=${hasApply}`, hasName && hasApply ? '' : '不是 cordis 插件形态')
  }
  try {
    const mod = await import(pathToFileURL(abs).href)
    record('入口', mod.name === 'focus-guard' && typeof mod.apply === 'function', `name=${mod.name} apply=${typeof mod.apply}`)
  } catch (e) {
    record('入口', false, `${e.code || ''} ${e.message}`.trim())
  }
}

/**
 * bin：命令必须在包里，且能在**包外 cwd** 跑通。
 *
 * 这一项专门打「读包相对路径」的实现（3.5.5 的 `status`）：开发树里 `../../..`
 * 指回仓根，`--as-client` 下 cwd 在包外、包也没有上层目录，上溯立刻断。
 */
function checkBin() {
  let pkg
  try {
    pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  } catch (e) {
    return record('bin', false, `读不到 package.json：${e.code || e.message}`)
  }
  const entries = Object.entries(pkg.bin || {})
  if (!entries.length) return record('bin', false, 'package.json 没有 bin——客户装完没有命令可用')
  const missing = entries.filter(([, rel]) => !existsSync(join(ROOT, rel)))
  if (missing.length) {
    return record('bin', false, `bin 指向的文件不在包里：${missing.map(([k, v]) => `${k}→${v}`).join('、')}`)
  }
  const [name, rel] = entries.find(([n]) => n === 'focusguard') || entries[0]
  const work = newWork('bin')
  try {
    const p = spawnSync(process.execPath, [join(ROOT, rel), 'status'], { cwd: work, encoding: 'utf8', timeout: 90000 })
    const out = `${p.stdout || ''}${p.stderr || ''}`
    record('bin·status', p.status === 0, `${name} status exit ${p.status}`, p.status === 0 ? '' : out.slice(-500))
  } finally {
    remove(work)
  }
}

/** 自检：包内 `selftest` 是唯一跟着包走的验收，它绿才谈得上"模块按预期工作"。 */
function checkSelftest() {
  const work = newWork('selftest')
  try {
    const p = spawnSync(process.execPath, [join(ROOT, 'tools/selftest.mjs')], { cwd: work, encoding: 'utf8', timeout: 180000 })
    const out = `${p.stdout || ''}${p.stderr || ''}`
    const passed = (out.match(/✓/g) || []).length
    const failed = (out.match(/✗/g) || []).length
    record('自检', p.status === 0 && failed === 0, `${passed} 项通过${failed ? ` / ${failed} 项失败` : ''}`, p.status === 0 ? '' : out.slice(-400))
  } finally {
    remove(work)
  }
}

/**
 * 跑装配声明里的原串——不自己拼路径，拼了就测不到「第一跳指向哪」。
 *
 * cwd 必须是一次性目录：hook 进程拿不到工作区时会退到 cwd，而这个 cwd 就是包根——
 * 一次验收下来，包里会多出 `.focus-guard/` 与一条 `.gitignore`。
 */
function runHookIn(work, event, payload, index = 0) {
  const hooks = JSON.parse(readFileSync(join(ROOT, 'hooks/hooks.json'), 'utf8')).hooks
  const cmd = hooks[event][index].hooks[0].command
  return spawnSync(cmd, {
    shell: true,
    cwd: work,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: ROOT, ZCODE_PROJECT_DIR: work, CLAUDE_PROJECT_DIR: '' },
  })
}

function runHook(event, payload, index = 0) {
  const work = newWork('hook')
  try {
    return runHookIn(work, event, payload, index)
  } finally {
    remove(work)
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

/**
 * 运行时忽略：SessionStart 必须在**真实 git 仓库**里把 `.focus-guard/` 与 `.ai/` 设成忽略。
 *
 * 开发树里这条永远绿——`.git/info/exclude` 早在第一次跑时就写好了。所以 cwd 必须
 * `git init` 一个新的：客户的项目目录本来就是个仓库，那才是真实条件。
 * 不设的后果：一次 `git add .` 就把带命令原文的审计行提交进（可能是公开的）仓库。
 */
function checkRuntimeIgnored() {
  const work = newWork('ignore')
  const init = spawnSync('git', ['init', '-q'], { cwd: work, encoding: 'utf8', stdio: 'ignore' })
  if (init.status !== 0) return record('运行时忽略', false, '本机没有 git，无法造出仓库条件')
  try {
    const r = runHookIn(work, 'SessionStart', { session_id: 'client-verify', cwd: work })
    // 钩子自己的输出要带进失败详情（2026-12-05）：此前这项红只说「缺两条」，
    // 不说钩子为什么没写——人只能重跑一遍去猜。栈里第一个非框架帧同理，
    // 报点必须一次给全，否则红一次就回查一次。
    const hookSaid = `${r.stdout || ''}${r.stderr || ''}`.trim().slice(-400)
    const exclude = join(work, '.git', 'info', 'exclude')
    if (!existsSync(exclude)) {
      return record('运行时忽略', false, '.git/info/exclude 没被创建——用户项目第一次跑就留未跟踪文件', hookSaid)
    }
    const text = readFileSync(exclude, 'utf8')
    const need = ['.focus-guard/', '.ai/']
    const missing = need.filter((n) => !text.includes(n))
    record(
      '运行时忽略',
      !missing.length,
      missing.length ? `缺 ${missing.join('、')}` : `${need.join('、')} 已设`,
      missing.length ? `exit ${r.status} · exclude 内容：\n${text.trim() || '（空）'}\n钩子输出：\n${hookSaid || '（空）'}` : '',
    )
  } finally {
    remove(work)
  }
}

/**
 * 审计契约：观察模式放行必须记成 `risk-observed`，**不是 `deny`**。
 *
 * 3.5.4 的真缺陷：高危分支调 `auditDeny(...)` 之后 `return null`（放行）——
 * 日志说「拒绝」、工具照跑。端到端触发它需要 dsh 宿主，太重；这里验的是
 * **包里那份 `audit.mjs` 的分支还在不在**——判据只有一条：写出来的 action 名。
 */
function checkAuditContract() {
  const work = newWork('audit')
  const log = join(work, 'audit.log')
  const probe = join(work, 'probe.mjs')
  try {
    const target = pathToFileURL(join(ROOT, 'src/dsh/audit.mjs')).href
    writeFileSync(
      probe,
      [
        `import { auditObserved } from ${JSON.stringify(target)}`,
        `auditObserved({ session_id: 'client-verify', name: 'Bash' }, 'shutil.rmtree("/x")', {`,
        `  trigger: 'risk:destructive_api', level: 2, risk: 0.9, category: 'destructive_api', backend: 'heuristic',`,
        `})`,
      ].join('\n'),
    )
    const p = spawnSync(process.execPath, [probe], {
      cwd: work,
      encoding: 'utf8',
      timeout: 60000,
      env: { ...process.env, FG_AUDIT_FILE: log },
    })
    if (!existsSync(log)) {
      return record('审计契约', false, `没有写出审计文件（exit ${p.status}）：${((p.stderr || p.stdout) || '').slice(-300)}`)
    }
    const actions = readFileSync(log, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line).action
        } catch {
          return '?'
        }
      })
    const hit = actions.includes('risk-observed')
    record('审计契约', hit, hit ? 'action=risk-observed（观察放行不写成 deny）' : `没有 risk-observed 行（实际：${actions.join('、') || '空'}）`)
  } finally {
    remove(work)
  }
}

const t0 = Date.now()
if (AS_CLIENT) {
  try {
    const m = materializeClient()
    BOX = m.box
    ROOT = m.pkgRoot
  } catch (e) {
    console.error(`[client-verify] 造客户环境失败：${e.message}`)
    process.exit(1)
  }
}

try {
  checkFiles()
  checkVersion()
  await checkEntry()
  checkBin()
  checkSelftest()
  checkHookInject()
  checkHookBlock()
  checkRuntimeIgnored()
  checkAuditContract()
} finally {
  // 收掉本次造的全部临时资源（「用户机器」根 + 各处一次性工作区）。
  // `exit` 钩子还会再跑一次 `dispose()`，幂等。
  //
  // 删失败不改变判定——解包目录一次 160+ 个文件，宿主的批量删除保护
  // （`SAFE_DELETE_BULK_CONFIRM_REQUIRED`）会拒掉整批，那不是产品缺陷。
  // 但不能吞：名字符合 `fg-t-*` 契约，下次会话启动的 TTL 兜底会收走它，
  // 而「以为删了、其实还在」正是这条兜底最容易被误读的地方。
  const r = dispose()
  if ((r.failed || r.leaked) && !JSON_OUT) {
    console.error(`[client-verify] 临时资源未完全释放：失败 ${r.failed}、仍存在 ${r.leaked}（下次会话启动兜底清理）`)
  }
}

const failed = rows.filter((r) => !r.ok)
const ms = Date.now() - t0
const mode = AS_CLIENT ? '客户路径（pack → 解包 → 包外 cwd）' : '开发树（不是客户路径）'

if (JSON_OUT) {
  console.log(JSON.stringify({ root: ROOT, mode, ok: !failed.length, ms, rows }, null, 2))
} else {
  console.log(`\n客户版验收  ${mode}\n  ${ROOT}\n`)
  for (const r of rows) console.log(`  ${r.ok ? '✓' : '✗'} ${r.name.padEnd(10, '　')} ${r.note}`)
  if (failed.length) {
    console.log('')
    for (const r of failed) if (r.detail) console.log(`  [${r.name}] ${r.detail.split('\n').slice(-6).join('\n    ')}`)
  }
  console.log(`\n  ${rows.length - failed.length}/${rows.length} 通过 · ${(ms / 1000).toFixed(1)}s\n`)
}
process.exit(failed.length ? 1 : 0)
