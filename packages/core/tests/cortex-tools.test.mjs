/**
 * 皮层两件的成对用例（2026-12-07，3.5.6 · B 组第 5 条）。
 *
 * 判据（照计划）：**只测区域映射与产物清单，不测渲染**。
 * 理由与生成器类同：渲染是给人看的，版式一改就红，而红的不一定是行为。
 *
 * 这里钉三件事：
 *   ① 产物二进制布局（magic / 版本 / 点数 / 总长）——它是**跨端契约**，
 *      `brain.mjs` 按这份布局解，改一处就是「脑壳变黑」；
 *   ② 没有源 PLY 时必须明说并退出，不许默默产出一个空资产；
 *   ③ 四区与半衰期的**相对关系**要和计划书写的一致（∞ > 慢 > 正常 > 快），
 *      改参数把顺序改翻了，那条「扫参找区间」的实验设计就先失效了。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir } from '../src/core/temp.mjs'
import { remove } from '../src/core/delete.mjs'
import { REGIONS } from '../tools/lib/brain-regions.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ASSET = join(HERE, '../tools/make-cortex-asset.mjs')
const COSMIC = join(HERE, '../tools/brain-cosmic.mjs')

const PLY = [
  'ply',
  'format ascii 1.0',
  'element vertex 4',
  'element face 1',
  'end_header',
  // 一个四面体的一角：4 顶点围成 1 面，够算归一化与法线
  '0 0 1',
  '1 0 0',
  '0 1 0',
  '-1 0 0',
  '3 0 1 2',
].join('\n')

test('两块假 PLY → 产物布局正确：FGCX / v1 / 8 点 / 36+7n 字节', () => {
  const dir = tempDir('cortex')
  writeFileSync(join(dir, 'lh.pial.ply'), PLY)
  writeFileSync(join(dir, 'rh.pial.ply'), PLY)
  const out = join(dir, 'cortex.bin')
  const r = spawnSync('node', [ASSET, dir, `--out=${out}`], { encoding: 'utf8' })
  const buf = (() => {
    try {
      return readFileSync(out)
    } catch {
      return null
    }
  })()
  remove(dir, { recursive: true, force: true })

  assert.equal(r.status, 0, r.stderr)
  assert.ok(buf, '产物必须落在 --out 指定的位置（真资产不许被测试写坏）')
  assert.equal(buf.subarray(0, 4).toString('latin1'), 'FGCX')
  assert.equal(buf.readUInt16LE(4), 1, '布局版本')
  const count = buf.readUInt32LE(8)
  assert.equal(count, 8, '两半球各 4 点，合计 8')
  assert.equal(buf.length, 36 + count * 7, '头 36 字节 + 每点 7 字节')
  for (const a of [12, 24]) assert.ok(Number.isFinite(buf.readFloatLE(a)), '包围盒必须是有限数')
})

test('没有源 PLY → exit 1 并说明「只能用模板版」，不许产出空资产', () => {
  const dir = tempDir('cortex-empty')
  const out = join(dir, 'cortex.bin')
  const r = spawnSync('node', [ASSET, join(dir, 'nope'), `--out=${out}`], { encoding: 'utf8' })
  const exists = (() => {
    try {
      readFileSync(out)
      return true
    } catch {
      return false
    }
  })()
  remove(dir, { recursive: true, force: true })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /找不到皮层源目录/)
  assert.match(r.stderr, /模板版/, '降级要说清降的是什么')
  assert.equal(exists, false, '没源就什么都不产——空资产比没有更坏')
})

test('无皮层资产时严格模式明说并退出（默认入口才退回椭球）', () => {
  const r = spawnSync('node', [COSMIC, '--strict'], {
    encoding: 'utf8',
    env: { ...process.env, FG_CORTEX: join(tempDir('no-cortex'), 'cortex.bin') },
  })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /找不到皮层资产/)
  assert.match(r.stderr, /退回解析椭球/, '要告诉人降级之后长什么样')
  assert.match(r.stderr, /npm run brain/, '要给出替代入口，不然人只看到一条死路')
})

test('四区与半衰期的相对关系与计划书写的一致', () => {
  const keys = Object.keys(REGIONS)
  assert.deepEqual(keys.sort(), ['cerebellum', 'left', 'right', 'stem'])
  const plan = readFileSync(join(HERE, '../docs/VERSION-PLAN.md'), 'utf8')
  // 计划书原话：「分区半衰期（脑干 ∞ / 小脑慢 / 左脑正常 / 右脑快）」
  assert.match(plan, /脑干 ∞ \/ 小脑慢 \/ 左脑正常 \/ 右脑快/, '这一段是这四区唯一的成文出处')
  assert.equal(REGIONS.stem.halfLife, Infinity)
  assert.ok(
    REGIONS.stem.halfLife > REGIONS.cerebellum.halfLife &&
      REGIONS.cerebellum.halfLife > REGIONS.left.halfLife &&
      REGIONS.left.halfLife > REGIONS.right.halfLife,
    '∞ > 慢 > 正常 > 快：顺序反了，「扫参找区间」的实验设计就失效了',
  )
})
