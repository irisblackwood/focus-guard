/**
 * 文件头必须自己说清是谁（2026-12-07 立）
 *
 * ## 为什么要在文件头写，而不是只在文档里写
 *
 * `BOUNDARY.md` 早就把全仓分成了九类，判据也写得很清楚。问题是**没人打开文件时会去翻它**。
 * 于是同一个目录里住着两个角色而无人察觉：`src/core/temp.mjs` 是外围（改它不会让任何一次
 * 调用从拦变放），`src/core/redlines.mjs` 是内核（改一行就是改判据）——两者并排放着，
 * 看起来一样重。
 *
 * 标签把这件事挪到**你正要看的那一行**：翻开文件第一眼就知道「这次改动该走哪道闸」。
 *
 * ## 四个名字，两个轴
 *
 * 角色：内核 / 外围。位置：母版 / 适配层 / 宿主缝。写成 `// @layer 内核 · 母版`。
 * 查表在 `tools/lib/layers.mjs`，本文件只判「盖了没、盖得对不对」。
 *
 * ## 为什么新文件不登记就红
 *
 * 新文件一进来就必须回答「改了你，会不会有一次调用从拦变放」。答不出来，说明还没想清楚
 * 它属于哪一层——那就先别写。这不是流程负担，是把分层从「文档里的说法」变成「写代码时的动作」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { COVERED, PLACES, ROLES, checkHeaders, layerOf, tagText } from '../tools/lib/layers.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..', '..')

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (e.endsWith('.mjs') || e.endsWith('.js')) out.push(p)
  }
  return out
}

const files = COVERED.map((pre) => join(ROOT, pre)).flatMap((d) => walk(d))

test('运行时文件的第一个非空行必须是 @layer，且与查表一致', () => {
  const bad = checkHeaders(ROOT, files)
  const detail = bad.map((b) => `${b.rel}：${b.why}`).join('\n  ')
  assert.deepEqual(bad, [], `层标签不合格（改完跑 node packages/core/tools/layer-stamp.mjs）：\n  ${detail}`)
})

test('四个名字都在用：内核 / 母版 / 宿主缝 / 适配层', () => {
  const seen = new Set(files.map((f) => tagText(layerOf(relative(ROOT, f).replace(/\\/g, '/')))))
  const flat = [...seen].join(' ')
  for (const w of ['内核', '母版', '宿主缝', '适配层']) {
    assert.ok(flat.includes(w), `全仓没有任何文件标「${w}」——这一层要么没了，要么查表写错了`)
  }
  for (const s of seen) {
    const [role, place] = String(s).split(' · ')
    assert.ok(ROLES.includes(role), `角色「${role}」不在词表里：${ROLES.join('/')}`)
    if (place) assert.ok(PLACES.includes(place), `位置「${place}」不在词表里：${PLACES.join('/')}`)
  }
})

test('没登记的新文件必须判红，不许兜底成「外围」', () => {
  // 唯一一条红路径：故意查一个不存在的文件名，确认返回 null 而不是猜一个角色。
  // 猜成外围最危险——外围可以随手改，而它可能是判据。
  assert.equal(layerOf('packages/core/src/core/this-file-does-not-exist.mjs'), null)
})
