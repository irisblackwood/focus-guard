import { test } from 'node:test'
import assert from 'node:assert/strict'
import { countTasks, indexHeadings, sectionRefs } from '../tools/docs-refs.mjs'

/**
 * 这三条判据各自错过一次，都是首跑就报出来的假数字，所以钉在这里。
 * 不写「可能错」的输入（比如空文档、畸形表格）——那不是发生过的错。
 */

test('countTasks：层级归并认标题层级，不认编号深度', () => {
  // `### 1.7.1` 下面挂 `#### 3.5.4` 是另一套编号。按编号深度出栈会把 1.7.1 弹掉，
  // 于是「§1.7 声明 42 条，实际 0 条」——首跑的原样错误。
  const lines = [
    '### 1.7 测试债务',
    '| 1 | 3.5.4 | 先让尺子能用 |', // 定档表：长得像任务行，但不是
    '### 1.7.1 每档任务拆解',
    '#### 3.5.4 · 先让尺子能用',
    '| 1 | 甲 |',
    '| 2 | 乙 |',
    '#### 3.5.5 · 补零覆盖',
    '| 1 | 丙 |',
  ]
  const counts = countTasks(lines)
  // §1.7 与 §1.7.1 说的是同一批任务，两处都必须答 3；
  // §1.7 那张定档表不算任务，算进去就是 4。
  assert.equal(counts.get('1.7'), 3)
  assert.equal(counts.get('1.7.1'), 3)
})

test('indexHeadings：`2A.` 这种带字母的节号也进编号集', () => {
  // INSTALL.md 用 `### 2A. 原生插件`，README 写 `[INSTALL.md](INSTALL.md) §2A`。
  // 不认字母就会被报成「INSTALL.md 里没有 §2」。
  const { ids } = indexHeadings(['### 2A. 原生插件（推荐）', '### 2B. 官方桥'])
  assert.ok(ids.has('2A'))
  assert.ok(ids.has('2B'))
})

test('sectionRefs：`1.7 节` 与旧的 `§1.7` 都认', () => {
  // 2026-11-29 起新版文档一律写「编号 + 节」，归档交接单与会话导出里仍是 `§`。
  // 闸只认一种写法，换写法那天就等于被关掉一半——这是本节存在的理由。
  const refs = (s) => sectionRefs(s).map((r) => r.ref)
  assert.deepEqual(refs('见 VERSION-PLAN 1.7 节定档'), ['1.7'])
  assert.deepEqual(refs('（`X.md` 4.5.3 节）'), ['4.5.3'])
  assert.deepEqual(refs('旧写法 §1.11 仍要认'), ['1.11'])
  // 「第二节·补」只取节号「二」：`·补` 是那一节**名字**的一部分，而「节」字又是终止符，
  // 机器分不出「第二节 + ·补」和「第二节·补」两种读法。取数字最安全——
  // 校验那一侧按标题**包含**比，`二` 能命中标题「二·补」，不会漏判。
  assert.deepEqual(refs('第二节·补'), ['二'])
})

test('sectionRefs：节名不是节号，`P0 节` 不许读成「第 0 节」', () => {
  // ARCH-MAP 写「按 `AB-PROMPTS.md` P0 节采集」——P0 是那一节的名字，
  // 不挡前置边界就会被读成节号 0，报出「AB-PROMPTS.md 里没有 0 节」的假红（实测发生过一次）。
  assert.deepEqual(sectionRefs('按 `AB-PROMPTS.md` P0 节采集'), [])
})
