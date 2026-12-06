#!/usr/bin/env node
/**
 * acceptance 冒烟子集（2026-12-06）
 *
 * 为什么要它：`acceptance.test.mjs` 有 102 个用例、每个都 spawn 真进程，全量 38s——
 * 它此前**不在任何闸里**，于是 13 条红挂了很久没人知道（12-04/05 起）。
 * 全量塞进 `check` 会把 20s 变 45s，所以拆两层：
 *
 *   · 本文件 = 冒烟子集，14 个用例 / 14s，进 `check-chain` 的并发组（与 `test:all` 并行，
 *     总时间由 `test:all` 的 18.5s 决定，基本不涨）。
 *   · `test:acceptance` = 全量，进 pre-push（见 `.githooks/pre-push`）。
 *
 * 选这 14 个的判据是「**每个 suite 至少有一个代表**」，不是按速度挑：
 *   会话启动（状态落点 / 卷宗初始化）、env-bash2（环境检测）、高危写法一律拦截（高危库双向锁定）、
 *   30 次有效调用（预算棘轮）、卷宗继承（跨会话指纹）、子代理委派、中文批示词（批示语义）、
 *   桥接签名（DSH 桥）、原子写（状态文件完整性）、caseCache 上限（卷宗裁剪）。
 *
 * 为什么用脚本而不是把 pattern 写进 package.json：pattern 里的 `|` 在 Windows 的
 * `cmd.exe` 下会被当管道符，加引号又要过 npm 的两层转义。脚本里 `spawn` 用参数数组，
 * 不经过 shell，没有这个问题。
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const PATTERN = [
  '会话启动',
  'env-bash2',
  '高危写法一律拦截',
  '30 次有效调用',
  '卷宗继承',
  '子代理委派',
  '中文批示词',
  '桥接签名',
  '原子写',
  'caseCache 上限',
].join('|')

const TEST_FILE = fileURLToPath(new URL('../tests/acceptance.test.mjs', import.meta.url))

const child = spawn(
  process.execPath,
  ['--test', `--test-name-pattern=${PATTERN}`, TEST_FILE],
  { stdio: 'inherit' },
)
child.on('close', (code) => process.exit(code ?? 1))
