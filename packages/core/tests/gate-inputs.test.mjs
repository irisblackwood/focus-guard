/**
 * `gate-inputs` 的成对用例（2026-12-07，3.5.6 · A 组第 1 条）。
 *
 * 判据：闸门输入缺失时**不许静默放行**。
 *
 * 这条工具量的是「闸门看到了多少个样本」——样本变少，闸门绿的也是假的。
 * 但它的反面更危险：三条闸门**一条样本都没取到**时，原先照样打印
 * 「PASS：样本量未缩水」——那不是没缩水，是什么都没测到。
 *
 * 夹具走 `FG_REPO_ROOT`：指到一个空目录，三条闸门脚本都不存在，正好模拟「全取不到」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'

const TOOL = join(dirname(fileURLToPath(import.meta.url)), '../tools/gate-inputs.mjs')

test('三条闸门全取不到样本数 → 不许报 PASS，必须非零退出', () => {
  const dir = tempDir('gate-inputs')
  const r = spawnSync('node', [TOOL], {
    encoding: 'utf8',
    env: { ...process.env, FG_REPO_ROOT: dir },
  })
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 1, `取不到样本必须红：${r.stdout}${r.stderr}`)
  assert.match(r.stderr, /全部取不到样本数/)
  assert.doesNotMatch(r.stdout, /PASS/, '一条都没测到还说 PASS，比缩水更假')
})

test('真仓库 → 三条闸门都取得到，报 PASS', () => {
  const r = spawnSync('node', [TOOL], { encoding: 'utf8' })
  assert.equal(r.status, 0, `真仓库应当正常：${r.stderr}`)
  assert.match(r.stdout, /结构异味 \d+ \/ 房规 \d+ \/ 文档口径 \d+/)
  assert.match(r.stdout, /PASS：样本量未缩水/)
})
