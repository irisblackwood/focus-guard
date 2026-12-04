/**
 * 模块清单（tools/lib/modules-list.mjs，2026-11-19）
 *
 * **全仓唯一手写的模块划分**。算法在 `modules.mjs`，渲染在 `modules-doc.mjs`——
 * 清单是数据，那两个是代码，混在一起会让两边都改不动。
 *
 * 数据按关注面分两册：`modules-engine.mjs`（运行时链路，21 个）与
 * `modules-support.mjs`（适配 / 工具 / 自检 / 文档，14 个），本文件只做合并与列元数据。
 * 合在一处时清单 427 行，顶到 file-length 阈值的边；拆开也不是为了行数好看——
 * 回答「哪个模块落后」时，运行时那批要放在一起比，配套那批跟它们不同节奏。
 *
 * ## 划分依据是「功能」，不是「目录」
 *
 * 2026-11-19 首版按目录切（core / dsh / tools …），切出 15 个大桶。问题有两个：
 *
 * ① **桶太大，个别文件一活跃就把整桶刷绿**。实测 `tools` 最新文件 0 天、中位文件 16 天；
 *    `src/core` 最新 0 天、中位 21 天。取「最新」等于只统计最勤快的那一个文件。
 * ② **一个桶里装着互不相干的东西**。`core` 里同时有红线、审批、资格、审计、状态机、清理、
 *    环境常量——它们各自该被独立盯，谁落后跟别人无关。
 *
 * 所以改按功能切：一个模块 = **一块会一起变的功能**。红线改了审批不该跟着动，
 * 压缩监控坏了跟会话诊断没关系。切细之后「中位文件」才有意义——同模块的文件本就同质。
 *
 * ## 路径必须互不重叠
 *
 * 一个文件只能属于一个模块，否则同一份改动会同时点亮两行，判定就假了。
 * `tests/modules-attribution.test.mjs` 会核对：无重叠、无遗漏（除 `META_FILES`）。
 */

/** 仓根元数据：不属于任何功能模块，但也是受管文件。列出来是为了「未归属」能归零。 */
export const META_FILES = [
  '.claude-plugin',
  '.githooks',
  '.github',
  '.zcode-plugin',
  '.gitattributes',
  '.gitignore',
  'CONTRIBUTING.md',
  'LICENSE',
  'NOTICE',
  'cordis.patch.yml',
  'marketplace.json',
  'package-lock.json',
  'package.json',
  'stryker.config.json',
  'packages/core/LICENSE',
  'packages/core/NOTICE',
  'packages/core/README.md',
  'packages/core/README.zh-CN.md',
  'packages/core/package.json',
  'packages/extended/LICENSE',
  'packages/extended/NOTICE',
  'packages/extended/package.json',
]

import { ENGINE_MODULES } from "./modules-engine.mjs";
import { SUPPORT_MODULES } from "./modules-support.mjs";

/** 两册数据合并。顺序即文档里的出现顺序：运行时在前，配套在后。 */
export const MODULES = [...ENGINE_MODULES, ...SUPPORT_MODULES];
