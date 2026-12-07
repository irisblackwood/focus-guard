/**
 * `manifest-sync` 的成对用例（2026-12-07，3.5.6 · A 组第 7 条）。
 *
 * 判据：副本与真源漂移必须报。
 *
 * 这条工具管的是「同一段文案写在五份清单里」：真源是 `packages/core/package.json`，
 * 四份副本是市场清单与插件清单。副本漂了不报，用户装到的插件描述就和真源不一样——
 * 而且这种事**不会让任何闸门变红**，只有这条工具在看。
 *
 * 夹具走 `FG_REPO_ROOT`：造一份五件套的临时仓库，改其中一份的 description。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/manifest-sync.mjs')

const TRUTH = { name: 'focus-guard', version: '3.5.5', description: '真源描述' }

/** 造五件套：真源 + 四份副本。`over` 用来故意改坏某一份。 */
function repoWith(over = {}) {
  const dir = tempDir('manifest-sync')
  const write = (rel, obj) => {
    const p = join(dir, rel)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, `${JSON.stringify(obj, null, 2)}\n`)
  }
  write('packages/core/package.json', TRUTH)
  write('marketplace.json', { plugins: [{ ...TRUTH, ...over.market }] })
  write('.claude-plugin/marketplace.json', { plugins: [{ ...TRUTH, ...over.claudeMarket }] })
  write('.claude-plugin/plugin.json', { ...TRUTH, ...over.claudePlugin })
  write('.zcode-plugin/plugin.json', { ...TRUTH, ...over.zcodePlugin })
  return dir
}

function run(dir) {
  const r = spawnSync('node', [TOOL], {
    encoding: 'utf8',
    env: { ...process.env, FG_REPO_ROOT: dir },
  })
  remove(dir, { recursive: true, force: true })
  return r
}

test('副本 description 漂移 → 必须报，并指出是哪一份', () => {
  const r = run(repoWith({ claudePlugin: { description: '旧描述' } }))
  assert.equal(r.status, 1, `漂移必须红：${r.stdout}`)
  assert.match(r.stdout, /漂移 1 处/)
  assert.match(r.stdout, /\.claude-plugin\/plugin\.json\s+description/)
})

test('副本 name 漂移 → 也要报（名字错了比文案错了更严重）', () => {
  const r = run(repoWith({ market: { name: 'focus-guard-typo' } }))
  assert.equal(r.status, 1, `名字漂移必须红：${r.stdout}`)
  assert.match(r.stdout, /marketplace\.json\s+name/)
})

test('五份一致 → 必须静默（无漂移）', () => {
  const r = run(repoWith())
  assert.equal(r.status, 0, `一致就不该红：${r.stdout}`)
  assert.match(r.stdout, /无漂移/)
})
