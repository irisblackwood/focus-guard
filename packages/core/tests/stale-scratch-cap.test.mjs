// FocusGuard · tmpdir 根临时产物数量兜底
//
// 2026-11-16 建立：手动跑单个测试绕过 `audit-isolation` 沙箱，文件名带 pid + 时间戳，
// 每次都是新名字、跑完必留。
//
// 2026-11-28 补第二类：**目录**。原实现的判据是「前缀匹配 + 有 .log/.json 后缀」，
// 而 `mkdtempSync` 造的目录没有后缀，一条都匹配不上；`if (!st.isFile()) continue`
// 又把目录整类跳过。实测跑 3 个不自清的测试（lite-mode / prefix-stability /
// shell-and-retry）留下 8 个目录，每个装着 AUDIT.log，而 `capScratchRoot` 返回 0。
//
// 本条锁五件事：超限按 mtime 删最旧 / 1 小时内不碰 / 非 FG 命名不碰 /
// 目录同样受上限约束且连带内容一起删 / `tests/lib/tmp.mjs` 造的名字必须被兜底认得。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { capScratchRoot } from '../src/core/staleCleanup.mjs'
import { tmpDir } from './lib/tmp.mjs'

/** 跑 `fn` 时摘掉沙箱守卫——`capScratchRoot` 在沙箱里直接返回 0（整棵 tmpdir 都是临时的）。 */
function withoutSandbox(fn) {
  const saved = process.env.FG_STATE_DIR
  delete process.env.FG_STATE_DIR
  try {
    return fn()
  } finally {
    if (saved === undefined) delete process.env.FG_STATE_DIR
    else process.env.FG_STATE_DIR = saved
  }
}

test('文件：超上限按 mtime 删最旧；1 小时内 / 非 FG 命名一律不动', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fg-scratch-'))
  try {
    withoutSandbox(() => {
      const old = new Date(Date.now() - 2 * 3600e3)
      for (let i = 0; i < 5; i++) {
        const f = join(dir, `fg-old-${i}.log`)
        writeFileSync(f, 'x')
        utimesSync(f, old, old) // 全部拨到 2 小时前，越过 EVICT_FLOOR_MS
      }
      writeFileSync(join(dir, 'fg-fresh.log'), 'x') // 1 小时内 → 不删
      writeFileSync(join(dir, 'notes.txt'), 'x') // 后缀不在白名单 → 不删
      writeFileSync(join(dir, 'other.log'), 'x') // 前缀不是 FG → 不删

      const removed = capScratchRoot(dir, 2, 50) // 6 个匹配（5 老 + 1 新），over=4 → 删 4 个老的
      const left = readdirSync(dir)

      assert.equal(removed, 4, '6 个匹配文件按 cap=2 应删 4 个（新的一小时内不删，故软上限）')
      assert.ok(!left.includes('fg-old-0.log'), '最旧的必须被删')
      assert.ok(!left.includes('fg-old-3.log'), '第 4 旧的必须被删')
      assert.ok(left.includes('fg-old-4.log'), '最新的老文件应保留')
      assert.ok(left.includes('fg-fresh.log'), '1 小时内写的不许删')
      assert.ok(left.includes('notes.txt'), '后缀不在白名单的不许删')
      assert.ok(left.includes('other.log'), '前缀不是 FG 的不许删')
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('目录：超上限按 mtime 删最旧并连带内容；1 小时内的 / 非 FG 命名不动', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fg-scratch-dir-'))
  try {
    withoutSandbox(() => {
      const base = Date.now() - 2 * 3600e3
      for (let i = 0; i < 4; i++) {
        const d = join(dir, `fg-t-old-${i}`)
        mkdirSync(d)
        writeFileSync(join(d, 'AUDIT.log'), 'x') // 目录非空：验证 recursive 删除
        const t = new Date(base + i * 1000) // 递增，排序确定
        utimesSync(d, t, t) // 写在内容之后，否则 mtime 会被覆盖
      }
      mkdirSync(join(dir, 'fg-t-fresh')) // 1 小时内 → 不删
      mkdirSync(join(dir, 'other-dir')) // 前缀不是 FG → 不删

      const removed = capScratchRoot(dir, 200, 2) // 5 个匹配（4 老 + 1 新），over=3 → 删 3 个老的
      const left = readdirSync(dir)

      assert.equal(removed, 3, '5 个匹配目录按 dirCap=2 应删 3 个（新的一小时内不删，故软上限）')
      assert.ok(!left.includes('fg-t-old-0'), '最旧的目录必须被删')
      assert.ok(!left.includes('fg-t-old-2'), '第 3 旧的目录必须被删')
      assert.ok(left.includes('fg-t-old-3'), '最新的老目录应保留')
      assert.ok(left.includes('fg-t-fresh'), '1 小时内建的目录不许删')
      assert.ok(left.includes('other-dir'), '前缀不是 FG 的目录不许删')
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('统一入口造出的名字必须被兜底认得——否则等于两条赛道各清各的', () => {
  const d = tmpDir('probe')
  const base = d.split(/[\\/]/).pop()
  // 前缀 fg-t- 必须同时满足「目录正则」；否则 tmp.mjs 造的东西只能靠 exit 钩子，
  // 进程被 kill 时就成了永久残留。
  assert.match(base, /^fg-t-probe-[A-Za-z0-9]+$/, `临时目录命名不符：${base}`)
  assert.match(base, /^(?:focus-guard|fg|fg-t)-[A-Za-z0-9][A-Za-z0-9_-]{3,}$/, '必须匹配 FG_SCRATCH_DIR_RE')
})
