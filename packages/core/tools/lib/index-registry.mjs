/**
 * 索引登记表（tools/lib/index-registry.mjs，2026-11-29）
 *
 * **全仓唯一手写的「本仓有哪些索引」清单。** 读它的是 `tools/index-stale.mjs`。
 *
 * ## 登记的是「谁是谁」，不是索引内容
 *
 * 2026-11-29 之前，仓里四份索引各自躺在四处，没有任何一处写着「哪份是什么、
 * 谁产、谁读、坏了怎么重建」。代价是实测出来的：`.ai/output/library/index.json`
 * 被 `knowledge.json` 取代后 29 天无人读取，没人发现；而 `knowledge.json` 自己
 * 停在 10-31，同样没人发现——因为**没有一条闸问过「索引落后于源了吗」**。
 *
 * ## 为什么不合并成一个索引文件
 *
 * 四份的差别不在格式，在**更新方式**：
 *
 *   - `knowledge` 全量重算（每次扫 156 个文件）
 *   - `brain` 增量游标（记每个 AUDIT.log 读到第几字节，`seen` 上万）
 *   - `blocks` 渲染（从积木重生成，带 sha256）
 *   - `docs` 手写
 *
 * 塞进一个文件就是三个写者抢一个 inode：`npm run knowledge` 全量重写时
 * 会把 `brain` 的游标一起冲掉，反之亦然。这是写者冲突，不是审美取舍。
 * 能统一的是**外层**——一张表 + 一条闸，也就是本文件与 `index-stale.mjs`。
 *
 * ## 字段
 *
 *   id         短名，输出用
 *   path       产物路径（相对仓根；工具一律以仓根为 cwd）
 *   kind       人读类别
 *   update     `full` 全量 / `incremental` 增量 / `render` 渲染 / `hand` 手写
 *   producedBy 产出它的代码；手写为 null
 *   rebuild    重建命令；手写为 null
 *   gate       守它的闸；`index-stale` 之外还有专门闸的写在这里
 *   consumers  读者（代码路径或 npm 脚本）
 *   sources    决定「落后」的源；手写填 null（由 gate 覆盖，不测时间）
 *   note       一句话，说清楚它凭什么存在
 *
 * `sources` 是「哪些路径变了，这份索引就该重建」。每项可以是目录字符串，
 * 或 `{ dir, test }`——`test` 用来排除同目录里的兄弟产物：`.ai/output/library/`
 * 里除了 28 块积木，还有 `INDEX.md` 和 `book*.html`，而积木清单不该因为书重渲染就判落后。
 *
 * 目录取**递归文件**的最新 mtime，不看目录自身——否则在同目录里删一个无关文件
 * 也会被判落后（2026-11-29 归档 `library/index.json` 时正好踩到这一条）。
 *
 * `knowledge` 的源清单**不在这里重抄**，直接从 `knowledge.mjs` 借 `SOURCES`：
 * 「哪些目录算它的源」只能有一个答案。
 */
import { SOURCES } from '../knowledge.mjs'
import { BLOCK_RE } from './parse-block.mjs'

export const INDEXES = [
  {
    id: 'knowledge',
    path: '.ai/output/knowledge.json',
    kind: '内容清单',
    update: 'full',
    producedBy: 'packages/core/tools/knowledge.mjs',
    rebuild: 'npm run knowledge',
    gate: 'npm run knowledge:gate',
    consumers: ['npm run knowledge:gate'],
    sources: SOURCES.map(({ dir, test }) => ({ dir, test })),
    note: '四命名空间 src/note/block/hist；block 复用 lib/parse-block 的解析，不另写一套',
  },
  {
    id: 'brain',
    path: '.focus-guard/brain-index.json',
    kind: '事件共现图',
    update: 'incremental',
    producedBy: 'packages/core/tools/brain-cosmic.mjs',
    rebuild: 'npm run brain:index',
    gate: null,
    consumers: ['packages/core/tools/memory-distill.mjs'],
    sources: ['.focus-guard/AUDIT.log'],
    note: '增量游标（cursors 记每个流水读到哪）；读者是记忆蒸馏，只读不写',
  },
  {
    id: 'blocks',
    path: '.ai/output/library/INDEX.md',
    kind: '积木清单（人读）',
    update: 'render',
    producedBy: 'packages/core/tools/library-build.mjs',
    rebuild: 'npm run library',
    gate: null,
    consumers: ['packages/core/hooks/guard.mjs'],
    sources: [{ dir: '.ai/output/library', test: BLOCK_RE }],
    note: 'sha256 前 16 位在此固化；guard 靠它认「积木内容不可变」，故不为其记卷宗',
  },
  {
    id: 'docs',
    path: 'docs/INDEX.md',
    kind: '文档目录',
    update: 'hand',
    producedBy: null,
    rebuild: null,
    gate: 'npm run docs:lint:gate',
    consumers: ['packages/core/tools/lib/docs-core.mjs'],
    sources: null,
    note: '手写；覆盖性由 docs-core 的 D2 判据守（权威文档必须能从本表到达），故不测时间',
  },
]
