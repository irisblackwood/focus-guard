#!/usr/bin/env node
/**
 * release（2026-11-26）—— 发版单一入口：检查 → 打标签 → 建 Release →（工作流）发 npm。
 *
 * ## 起因
 *
 * 3.5.3 推到 GitHub 之后，tag 停在 `v3.5.2`、Release 没有、npm 也停在 3.5.2。
 * 链路本身是通的（`.github/workflows/publish.yml` 由 `release: published` 触发，
 * OIDC 受信发布 + provenance），**断在没人去做那三步**：仓库里连一条 `release:*`
 * 脚本都没有，全靠人记。人记的事就会漏，漏了还不会有任何闸门报红。
 *
 * ## 五个阶段，各有判据
 *
 * | 阶段 | 命令 | 判据 |
 * |---|---|---|
 * | 检查 | `npm run release` | 版本面一致 / CHANGELOG 有段 / `PUBLISHED_MAX` 等于上一发 / 工作区干净且与远端齐 / tag 不存在 / 文档 ack 新鲜 |
 * | 发版 | `npm run release -- --go` | 建附注标签 + 推 tag + `gh release create`（正文取 CHANGELOG 该段） |
 * | 回写 | `npm run release:sync` | 把 `PUBLISHED_MAX` 改成新版本，并列出仍需人工改的文案 |
 * | 回刷 | `npm run release:notes` | 发布页正文按 CHANGELOG 该段重取（段更正过就重跑，正文是快照） |
 * | 核对 | `npm run release:status` | tag / Release / registry / 工作流四面各一个真值，8 秒给结论 |
 *
 * ## 为什么 `--status` 与 `--notes` 都不走前置检查
 *
 * `--go` 跑完就结束，不管 `publish.yml` 要跑多久。以前最后一句是「应已在跑：gh run list …」，
 * 等于把人晾在 Actions 页面上——而 3.5.2 那次整体 4m36s，其中 **3m04s 只是确认步骤在等 CDN**。
 * 「发了没」本该是一秒钟能答的问题，所以拆成一条随时可跑、只读、不打乱工作区的核对命令：
 * 发版结束后什么时候想起就什么时候问，不用守着页面，也不用重跑那 7 项前置检查
 * （那时 `release:sync` 刚改过常量，工作区本来就不干净）。
 *
 * ## 为什么默认 dry-run
 *
 * 发版是**不可撤销**的公开动作：npm 版本推上去基本收不回，Release 通知会发到 watcher。
 * 检查是只读的，所以默认只检查；`--go` 要人显式打，且检查不全绿就拒绝执行。
 *
 * ## 为什么 `PUBLISHED_MAX` 要单独回写
 *
 * 它是「已分发最高版」的唯一真值（`changelog-audience.test.mjs:34`），`docs-lint` 的
 * `version-claim-stale`、`version-face-stale` 两条规则都读它。发完版不改它，第二天
 * 所有「当前版本」断言都会指向旧号——而且**没人会报红**，因为闸门拿旧号当真值比对。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempFile } from '../src/core/temp.mjs'
import { checkAckFreshness } from './lib/docs-ack.mjs'
// 产物面的四个真值在 `lib/release-faces.mjs`（注释比代码长，留在这里会把本文件顶过行数阈值）。
import { productStatus, publishRun } from './lib/release-faces.mjs'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const argv = process.argv.slice(2)
const GO = argv.includes('--go')
const SYNC = argv.includes('--sync')
const STATUS = argv.includes('--status')
const NOTES = argv.includes('--notes')
const OFFLINE = argv.includes('--offline')
const NOTE = (() => {
  const i = argv.indexOf('--note')
  return i >= 0 ? argv[i + 1] : null
})()

// `stdio: 'inherit'` 时 execFileSync 返回 null（不捕 stdout），别对 null 调 trim——
// 2026-11-26 首次 `--go` 就栽在这里：tag 推成功了，脚本在下一步崩掉，Release 没建。
const git = (args, opts = {}) => (execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', ...opts }) || '').trim()
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

/** 版本面：三份清单 + 引擎常量。少一处就会「装上去的号」与「跑起来的号」不一致。 */
function versionFaces() {
  const pkg = (rel) => JSON.parse(read(rel)).version
  const engine = (read('packages/core/src/core/constants.mjs').match(/ENGINE_VERSION\s*=\s*["']([^"']+)["']/) || [])[1]
  return {
    'package.json': pkg('package.json'),
    'packages/core/package.json': pkg('packages/core/package.json'),
    'packages/extended/package.json': pkg('packages/extended/package.json'),
    ENGINE_VERSION: engine || '(未找到)',
  }
}

/** 已分发最高版：唯一真值在测试常量里，别在这里另立一份。 */
function publishedMax() {
  const m = read('packages/core/tests/changelog-audience.test.mjs').match(/PUBLISHED_MAX\s*=\s*["']([^"']+)["']/)
  return m ? m[1] : null
}

/** 取 CHANGELOG 该版本的整段正文（release notes 直接用，不另写一份）。 */
function changelogSection(version) {
  const lines = read('CHANGELOG.md').split(/\r?\n/)
  const start = lines.findIndex((l) => new RegExp(`^## ${version.replace(/\./g, '\\.')} · `).test(l))
  if (start < 0) return null
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^## /.test(lines[i])) {
      end = i
      break
    }
  }
  return { title: lines[start], body: lines.slice(start + 1, end).join('\n').trim() }
}

/**
 * 发布页正文：把 CHANGELOG 该段原样搬过去，只换「发布状态」那一行。
 *
 * 为什么必须换：CHANGELOG 里发之前写的是「未发布」（发版前置检查就是靠这个字判断
 * 「这一版还没出去」）。原样搬到发布页，等于在公开发布页上钉一句「未发布」——
 * 3.5.3 的发布页就这么错了两周，没人发现。
 *
 * 2026-12-07 补回：3.5.5 拆 release.mjs（400→304 行）时这个函数被当成「只给 --notes 用」
 * 一起删了，而 `--go` 与 `--notes` 两条路径都调它。`--go` 只在真发版时走，所以一路没人发现，
 * 直到打 v3.5.5 时炸在 `ReferenceError`。教训：只读路径（dry-run）永远测不到写路径的符号。
 */
function releaseNotes(body) {
  const settled =
    '> 发布状态：**随本 Release 发布**——npm 由 `publish.yml` 触发（OIDC + provenance），四面核对 `npm run release:status`。'
  return body
    .split(/\r?\n/)
    .map((l) => (/^>\s*发布状态[：:]/.test(l) && /未发布/.test(l) ? settled : l))
    .join('\n')
}

const cmp = (a, b) => {
  const pa = String(a).split('.').map(Number)
  const pb = String(b).split('.').map(Number)
  for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1
  return 0
}

// ── 检查 ──
const faces = versionFaces()
const version = faces['packages/core/package.json']
const tag = `v${version}`
const published = publishedMax()
const section = changelogSection(version)
const ok = []
const bad = []

// `--status` 只读产物面，不跑那 7 项前置检查：它是发完之后回头核对的命令，
// 那时工作区多半已经不干净（`release:sync` 刚改过常量），用检查项挡人等于逼人去开浏览器。
if (STATUS) {
  const status = await productStatus({ root: ROOT, version, tag })
  console.log(`[release] 产物面 ${version}（真源 packages/core/package.json）`)
  for (const line of status.lines) console.log(line)
  console.log(`  结论     ${status.verdict}`)
  process.exit(status.published && status.tagOk ? 0 : 1)
}

// `--notes` 与 `--status` 同类：发完之后的修补动作，只碰发布页，不碰工作区，
// 也就不跑那 7 项前置检查（那时 `PUBLISHED_MAX` 已被回写，检查必红）。
if (NOTES) {
  const i = argv.indexOf('--tag')
  const target = i >= 0 ? argv[i + 1] : tag
  const ver = target.replace(/^v/, '')
  const sec = changelogSection(ver)
  if (!sec) {
    console.error(`[release] CHANGELOG 里没有 ${ver} 段——发布页的正文没有可回刷的来源`)
    process.exit(2)
  }
  const file = tempFile("notes", "md")
  writeFileSync(file, `${releaseNotes(sec.body)}\n`)
  execFileSync('gh', ['release', 'edit', target, '--notes-file', file], { cwd: ROOT, stdio: 'inherit' })
  console.log(`[release] ${target} 正文已按 CHANGELOG ${ver} 段回刷（正文是快照，段改过就重跑这条）`)
  process.exit(0)
}

const facesSame = Object.values(faces).every((v) => v === version)
if (facesSame) ok.push(`版本面一致：${version}（3 份清单 + ENGINE_VERSION）`)
else bad.push(`版本面不一致：${Object.entries(faces).map(([k, v]) => `${k}=${v}`).join(' / ')}`)

if (section) ok.push(`CHANGELOG 有 ${version} 段：${section.title}`)
else bad.push(`CHANGELOG 缺 \`## ${version} · <日期>\` 段——发出去的版本在记录里不存在`)

// 已发布常量应停在**上一个**版本：等于当前版本说明 tag 早该存在；低于上一个 tag 说明漏回写。
if (!published) bad.push('读不到 PUBLISHED_MAX（changelog-audience.test.mjs）')
else if (published === version) bad.push(`PUBLISHED_MAX 已是 ${version}：要么早发过（tag 应存在），要么常量提前改了`)
else ok.push(`PUBLISHED_MAX = ${published}（上一个已发布版本，符合预期）`)

const tagExists = (() => {
  try {
    git(['rev-parse', '-q', '--verify', `refs/tags/${tag}`])
    return true
  } catch {
    return false
  }
})()
// 续跑而不是重打：tag 已在且指向当前 HEAD 时，只剩 Release 没建（或建失败）。
// 政策原文就写了「漏了 Release 也能补建」，脚本没理由逼人先删标签。
const tagAtHead = tagExists && git(['rev-list', '-n', '1', tag]) === git(['rev-parse', 'HEAD'])
if (tagExists && tagAtHead) ok.push(`tag ${tag} 已存在且指向 HEAD——本次只补 Release，不重打标签`)
else if (tagExists) bad.push(`tag ${tag} 已存在但不在 HEAD——同一版本不重打；确要重打先 \`git tag -d ${tag}\` 并删远端`)
else ok.push(`tag ${tag} 不存在（可以打）`)

const dirty = git(['status', '--porcelain'])
if (dirty) bad.push(`工作区不干净：\n${dirty.split('\n').slice(0, 8).join('\n')}`)
else ok.push('工作区干净')

try {
  const behind = Number(git(['rev-list', '--count', '@{u}..HEAD']))
  if (behind === 0) ok.push('与上游同步（没有未推送的提交）')
  else bad.push(`有 ${behind} 个提交未推送——先推再发，否则 tag 指不到公开的树`)
} catch {
  bad.push('当前分支没有上游——先 `git push -u origin <branch>`')
}

const ack = checkAckFreshness(ROOT)
if (ack.length) bad.push(`文档状态头过期 ${ack.length} 条：\n${ack.slice(0, 5).map((f) => `  ${f.file}: ${f.detail}`).join('\n')}`)
else ok.push('文档状态头新鲜（权威文档的最后核对都不早于最后提交）')

if (!OFFLINE) {
  try {
    const exists = execFileSync('npm', ['view', `focus-guard@${version}`, 'version'], { cwd: ROOT, encoding: 'utf8' }).trim()
    if (exists === version) bad.push(`registry 已有 focus-guard@${version}——重发会被 npm 拒绝`)
    else ok.push(`registry 上没有 ${version}（可以发）`)
  } catch {
    ok.push(`registry 上没有 ${version}（可以发）`)
  }
}

// ── 回写：发版之后 ──
if (SYNC) {
  const target = 'packages/core/tests/changelog-audience.test.mjs'
  const text = read(target)
  if (!published) {
    console.error('[release] 读不到 PUBLISHED_MAX，无法回写')
    process.exit(2)
  }
  if (cmp(published, version) >= 0) {
    console.log(`[release] PUBLISHED_MAX 已是 ${published}（≥ ${version}），无需回写。`)
  } else {
    writeFileSync(join(ROOT, target), text.replace(/(PUBLISHED_MAX\s*=\s*["'])[^"']+(["'])/, `$1${version}$2`))
    console.log(`[release] PUBLISHED_MAX：${published} → ${version}`)
  }
  // 文案里的旧号不自动改：写成「已发 3.5.2」还是「当前 3.5.2」要看句子，机器判断不了。
  const stale = []
  for (const rel of ['README.md', 'INSTALL.md', 'packages/core/docs/ARCH-MAP.md', 'packages/core/docs/RELEASE-POLICY.md']) {
    read(rel)
      .split(/\r?\n/)
      .forEach((line, i) => {
        if (line.includes(published)) stale.push(`${rel}:${i + 1}\t${line.trim().slice(0, 90)}`)
      })
  }
  if (stale.length) {
    console.log(`\n[release] 以下 ${stale.length} 处仍写着旧号 ${published}，需人工判断该改成 ${version} 还是保留为历史：`)
    for (const s of stale) console.log(`  ${s}`)
  }
  // 该段的「发布状态」发之前必须写「未发布」，所以回写时它还没改——这一步机器代不了：
  // 「已发布」后面要跟日期与三面证据。不提醒就会一直留着，而 3.5.3 的发布页已经因此错了两周。
  const stillUnreleased = section?.body.split(/\r?\n/).some((l) => /^>\s*发布状态[：:]/.test(l) && /未发布/.test(l))
  if (stillUnreleased) {
    console.log(`\n[release] CHANGELOG ${version} 段仍写「发布状态：未发布」——改成已发布（附日期与证据），再跑`)
    console.log('           `npm run release:notes` 把更正同步到发布页。发布页不会自己跟着 CHANGELOG 变。')
  }
  console.log('\n[release] 改完跑 `npm run gate:fast`；`docs:lint` 会用新常量重算所有版本面。')
  process.exit(0)
}

// ── 输出 ──
console.log(`[release] 树里版本 ${version}；已分发最高 ${published ?? '(未读到)'}；目标 tag ${tag}`)
for (const line of ok) console.log(`  ✅ ${line}`)
for (const line of bad) console.log(`  ❌ ${line}`)

if (bad.length) {
  console.log(`\n[release] ${bad.length} 项未通过，未做任何改动。`)
  process.exit(1)
}

const note = NOTE || `v${version} · ${new Date().toISOString().slice(0, 10)}：见 CHANGELOG 段`
// 预发布（`3.5.5-vega.1`）：GitHub 上必须标成 prerelease，否则 `release: released` 会把它
// 当成正式版触发发布；且不钉 Latest——Latest 是给「用户该装的那一版」留的位子。
const isPre = version.includes('-')

// 正文**在 dry-run 里就渲染出来**（2026-12-07 补）：以前只在 --go 分支里调 `releaseNotes()`，
// 于是「函数被删了」这件事 dry-run 看不见——v3.5.5 真发时炸在 `ReferenceError`，
// 而那一刻 tag 已经推出去了。纯函数就该在预演阶段跑一遍：跑不动，就别打 tag。
const notesBody = releaseNotes(section.body)
if (/^>\s*发布状态[：:].*未发布/m.test(notesBody)) {
  console.log('\n[release] 正文里「发布状态：未发布」没被改写——发布页会钉着一句假话，停止。')
  process.exit(1)
}

console.log('\n[release] 将要执行（--go 才真做）：')
console.log(`  git tag -a ${tag} -m "${note}"`)
console.log(`  git push origin ${tag}`)
console.log(`  gh release create ${tag} --title "${tag}" --notes-file <CHANGELOG 该段>${isPre ? ' --prerelease' : ''}`)
console.log(`  （正文 ${notesBody.length} 字符，发布状态行已改写为「随本 Release 发布」）`)
console.log(isPre
  ? '  随后 GitHub Actions **不触发**：预发布只发 prereleased，publish.yml 挂的是 released。'
  : '  随后 GitHub Actions `publish.yml` 由 release:released 触发 → npm publish（OIDC + provenance）')

if (!GO) {
  console.log('\n[release] 这是 dry-run。确认无误后：npm run release -- --go')
  process.exit(0)
}

if (tagAtHead) {
  console.log(`[release] 跳过打标签：${tag} 已在 HEAD`)
} else {
  git(['tag', '-a', tag, '-m', note])
  console.log(`[release] 已建标签 ${tag}`)
  git(['push', 'origin', tag], { stdio: 'inherit' })
  console.log(`[release] 已推送 ${tag}`)
}

const notesFile = tempFile("release", "md")
writeFileSync(notesFile, `${notesBody}\n`)
// Release 也可能已经存在（上次 `create` 失败、或补建历史版本）：那就只更新正文，不重建。
const releaseExists = (() => {
  try {
    execFileSync('gh', ['release', 'view', tag], { cwd: ROOT, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()
if (releaseExists) {
  execFileSync('gh', ['release', 'edit', tag, '--notes-file', notesFile, ...(isPre ? ['--prerelease'] : [])], { cwd: ROOT, stdio: 'inherit' })
  console.log(`[release] Release ${tag} 已存在，正文已刷新`)
} else {
  execFileSync('gh', ['release', 'create', tag, '--title', `${tag} · ${new Date().toISOString().slice(0, 10)}`, '--notes-file', notesFile, ...(isPre ? ['--prerelease'] : [])], {
    cwd: ROOT,
    stdio: 'inherit',
  })
  console.log(`[release] 已建 Release ${tag}${isPre ? '（预发布）' : ''}`)
}
// 补建历史版本时，`gh release create` 会把最后创建的那个标成 Latest——所以每次显式钉一次。
// 预发布不钉：Latest 是「用户该装的那一版」，让构建版占住它，等于把预发布摆到门面上。
if (isPre) {
  console.log('[release] 预发布不钉 Latest（Latest 留给正式版）')
} else {
  execFileSync('gh', ['release', 'edit', tag, '--latest'], { cwd: ROOT, stdio: 'inherit' })
  console.log(`[release] 已钉 Latest`)
}

// 2026-11-26：**不在这里等发布跑完**。以前最后一句是「应已在跑：gh run list …」，等于把人
// 晾在 Actions 页面上——而 3.5.2 那次整体 4m36s，其中 3m04s 只是确认步骤在等 CDN 缓存。
// 现在只把 run 的地址交出来（3~8 秒就能拿到），结论用 `--status` 一秒查。
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
let run = null
for (let i = 0; i < 10 && !run; i += 1) {
  run = publishRun(ROOT, tag, 5 * 60 * 1000)
  if (!run) await sleep(2000)
}
if (run) console.log(`[release] publish.yml 已触发：${run.url}\n          结论：npm run release:status（不用守页面）`)
else console.log('[release] publish.yml 尚未出现在运行列表——稍后用 npm run release:status 查')
console.log('[release] 发完记得回写：npm run release:sync')
