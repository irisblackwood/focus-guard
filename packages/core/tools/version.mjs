#!/usr/bin/env node
/**
 * 版本号单点（tools/version.mjs，2026-11-02）——一处改动，十处跟随。
 *
 * 为什么要这个东西：
 *   版本号散在 10 个地方：8 个清单（`VERSION_FILES`）+ `ENGINE_VERSION` + CHANGELOG 最新段。
 *   此前每次发版靠手工同步 7 次，`docs-lint` 只负责事后喊「你们不一样」——它是**比对器**，
 *   不是**写入器**。比对器能抓住错误，但抓不住「忘了改」这件事本身，因为它每次都只是红。
 *
 * 唯一真源 = `packages/core/src/core/constants.mjs` 的 `ENGINE_VERSION`。
 *   理由不是"我觉得"，是 `docs/ARCHITECTURE.md:135` 已经写死的那句：
 *   **「版本以 `ENGINE_VERSION` 为准，代码即事实」**。运行时读的就是它，
 *   其余 7 个清单是**宿主与发布面的副本**，只能由本工具写，不许手改。
 *
 * 用法：
 *   node tools/version.mjs                 # 打印十处现状（不一致 exit 1）
 *   node tools/version.mjs --set 3.4.0     # 写 6 个清单 + ENGINE_VERSION + CHANGELOG 新段
 *   node tools/version.mjs --set 3.4.0 --dry   # 只看会改什么，不落盘
 *
 * 为什么 `--set` 连 CHANGELOG 的标题一起写：
 *   标题是**机械的**（`## 3.4.0 · 2026-11-02`），正文才是人的。把它拆开写，等于每次都留
 *   一个"代码已是新版、记录还是旧版"的中间态，而那个中间态正是版本混乱的产地。
 *   正文只放一行 `> 待填`，逼着人回来补——比让标题对不上更诚实。
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { baseVersion, isPrerelease } from './lib/semver.mjs'
import { changelogHeadVersion } from './lib/changelog-head.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')

/** 八个清单（2026-11-22 补 `package-lock.json`：此前它一直停在 3.0.4 没人管）。 */
const VERSION_FILES = [
  'package.json',
  'package-lock.json',
  'marketplace.json',
  '.zcode-plugin/plugin.json',
  '.claude-plugin/plugin.json',
  '.claude-plugin/marketplace.json',
  'packages/core/package.json',
  'packages/extended/package.json',
]

const CONSTANTS = 'packages/core/src/core/constants.mjs'
const CHANGELOG = 'CHANGELOG.md'
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/** 读清单里的版本。根 `marketplace.json` 与 `.claude-plugin/marketplace.json` 的版本在
 *  `plugins[0].version`，其余是顶层 `version`——两种形状都认，读不到就报错，不静默算 undefined。 */
function readManifest(rel) {
  const json = JSON.parse(readFileSync(join(ROOT, rel), 'utf8'))
  const value = json.version ?? (Array.isArray(json.plugins) ? json.plugins[0]?.version : undefined)
  return { value, json }
}

function readEngineVersion() {
  const text = readFileSync(join(ROOT, CONSTANTS), 'utf8')
  const m = text.match(/ENGINE_VERSION\s*=\s*["']([^"']+)["']/)
  if (!m) throw new Error(`${CONSTANTS} 里找不到 ENGINE_VERSION`)
  return m[1]
}

/**
 * CHANGELOG 里**已推送**那一段的版本号。
 *
 * 判据本体在 `lib/changelog-head.mjs`（纯函数，可测）。为什么不在本文件里判：
 * 这里是 CLI，顶层无条件 `main()`，import 一次就跑一遍，测试没法喂构造文本。
 * 详细来由（为什么不能取「第一个带号的 `##`」、与 `docs-lint` 的口径关系）见那个文件。
 */
function readChangelogHead() {
  return changelogHeadVersion(readFileSync(join(ROOT, CHANGELOG), 'utf8'))
}

/** 十处现状。每处带 `authority` 标记：真源那处为 true，其余是副本。 */
function survey() {
  const rows = []
  for (const rel of VERSION_FILES) {
    try {
      rows.push({ where: rel, value: readManifest(rel).value, authority: false })
    } catch (error) {
      rows.push({ where: rel, value: `读取失败：${error.message}`, authority: false })
    }
  }
  rows.push({ where: CONSTANTS, value: readEngineVersion(), authority: true })
  rows.push({ where: `${CHANGELOG} 最新段`, value: readChangelogHead(), authority: false })
  return rows
}

function print(rows) {
  const truth = rows.find((r) => r.authority).value
  // 2026-12-06：预发布版本（`3.5.5-vega.1`）进来之后，**清单必须逐字相等**——npm 认的就是
  // 完整串；但 CHANGELOG 段标题只写正式版本号（发布记录记的是版本，不是第几次构建），
  // 所以那一行按 base 比。混着用全等，要么逼 CHANGELOG 每次预发布新开一段，
  // 要么把清单的差异放过——两种都是在制造第二套真值。
  const same = (r) => (r.where.startsWith(CHANGELOG) ? baseVersion(r.value) === baseVersion(truth) : r.value === truth)
  const bad = rows.filter((r) => !same(r))
  const pad = Math.max(...rows.map((r) => r.where.length))
  for (const r of rows) {
    const mark = same(r) ? '✓' : '✗'
    const tag = r.authority ? '（真源）' : ''
    console.log(`  ${mark} ${r.where.padEnd(pad)}  ${r.value}${tag}`)
  }
  if (bad.length) {
    console.log(`\n✗ ${bad.length} 处与真源 ${truth} 不一致：`)
    for (const r of bad) console.log(`    ${r.where} = ${r.value}`)
    console.log('\n  修法：node tools/version.mjs --set ' + truth + '   （以真源为准写回副本）')
  } else if (isPrerelease(truth)) {
    console.log(`\n✓ 十处一致：${truth}（预发布；CHANGELOG 段为 ${baseVersion(truth)}）`)
  } else {
    console.log(`\n✓ 十处一致：${truth}`)
  }
  return bad.length
}

/** 写 JSON 时保留原有缩进**与行尾**——工具写出来的文件不该和手写的长得不一样。
 *  行尾这条不是洁癖：本仓清单是 CRLF，`JSON.stringify` 吐 LF，写一次就在 `git status` 里
 *  留一条"改过"的假记录，`git diff` 却是空的。噪音会训练人忽略 status。 */
function writeManifest(rel, version, dry) {
  const path = join(ROOT, rel)
  const raw = readFileSync(path, 'utf8')
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'
  const { json } = readManifest(rel)
  if (Array.isArray(json.plugins) && json.version === undefined) json.plugins[0].version = version
  else json.version = version
  // npm v3 lockfile 的根包版本另存一份；只改顶层会让 `packages[""].version` 继续落后。
  if (json.packages && json.packages[''] && typeof json.packages[''] === 'object') {
    json.packages[''].version = version
  }
  const after = (JSON.stringify(json, null, 2) + '\n').replace(/\n/g, eol)
  if (after === raw) return false
  if (!dry) writeFileSync(path, after)
  return true
}

function writeEngineVersion(version, dry) {
  const path = join(ROOT, CONSTANTS)
  const text = readFileSync(path, 'utf8')
  const next = text.replace(/(ENGINE_VERSION\s*=\s*["'])([^"']+)(["'])/, `$1${version}$3`)
  if (next === text) return false
  if (!dry) writeFileSync(path, next)
  return true
}

/**
 * 在第一个 `## ` 之前插入新版本段。标题机械、正文留白——正文是人写的，工具不代笔。
 *
 * 2026-12-06：预发布（`3.5.5-vega.1`）**不新开段**——CHANGELOG 是发布记录，一个版本一段，
 * 预发布只是这个版本的第 N 次构建。所以标题取 `baseVersion`；代号（`vega`）写进标题，
 * 正式版发布时那一行就是它的归宿，不需要另立一张代号对照表。
 */
function writeChangelogSection(version, dry) {
  const path = join(ROOT, CHANGELOG)
  const text = readFileSync(path, 'utf8')
  const base = baseVersion(version)
  // 不用 RegExp 拼版本号：CodeQL js/regex-injection 的正确解法是不把变量塞进正则。
  const marker = `## ${base}`
  const exists = text.split(/\r?\n/).some((line) => line === marker || line.startsWith(`${marker} `) || line.startsWith(`${marker}·`))
  if (exists) return false
  const at = text.search(/^## /m)
  if (at < 0) throw new Error(`${CHANGELOG} 里找不到任何 ## 段，不敢插`)
  const day = new Date().toISOString().slice(0, 10)
  // 代号 = 预发布后缀的第一段（`vega.1` → `vega`）。没有预发布后缀就没有代号。
  const codename = isPrerelease(version) ? version.slice(version.indexOf('-') + 1).split('.')[0] : ''
  const heading = codename ? `## ${base} · ${codename} · ${day}` : `## ${base} · ${day}`
  const block = `${heading}\n\n> 待填：本段正文（工具只写标题，正文必须人写）。\n\n`
  if (!dry) writeFileSync(path, text.slice(0, at) + block + text.slice(at))
  return true
}

/** 本文件的清单与 docs-core 的清单必须同源。两边各写一份就是"七个版本号"的同一个病换个地方犯。 */
function assertSingleList() {
  const core = readFileSync(join(ROOT, 'packages/core/tools/lib/docs-core.mjs'), 'utf8')
  const m = core.match(/VERSION_FILES\s*=\s*\[([\s\S]*?)\]/)
  if (!m) return null
  const theirs = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])
  const same = theirs.length === VERSION_FILES.length && theirs.every((v, i) => v === VERSION_FILES[i])
  return same ? null : { theirs, mine: VERSION_FILES }
}

function main() {
  const argv = process.argv.slice(2)
  const dry = argv.includes('--dry')
  const setAt = argv.indexOf('--set')
  const target = setAt >= 0 ? argv[setAt + 1] : null

  const mismatch = assertSingleList()
  if (mismatch) {
    console.error('✗ 清单不同源：本文件的 VERSION_FILES 与 tools/lib/docs-core.mjs 不一致')
    console.error('  本文件:', mismatch.mine.join(', '))
    console.error('  docs-core:', mismatch.theirs.join(', '))
    process.exit(1)
  }

  if (!target) {
    const bad = print(survey())
    process.exit(bad ? 1 : 0)
  }

  if (!SEMVER.test(target)) {
    console.error(`✗ 不是合法语义化版本：${target}`)
    process.exit(1)
  }

  const changed = []
  for (const rel of VERSION_FILES) if (writeManifest(rel, target, dry)) changed.push(rel)
  if (writeEngineVersion(target, dry)) changed.push(CONSTANTS)
  if (writeChangelogSection(target, dry)) changed.push(`${CHANGELOG}（新增段）`)

  console.log(`${dry ? '（演练，未落盘）' : ''}版本 → ${target}`);
  for (const c of changed) console.log(`  ✎ ${c}`)
  if (!changed.length) console.log('  （十处本来就是它，无需改动）')
  console.log('')
  print(survey())
}

main()
