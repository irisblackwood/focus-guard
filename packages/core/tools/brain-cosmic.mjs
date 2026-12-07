#!/usr/bin/env node
/**
 * 脑的**唯一入口**（2026-11-11 起；2026-12-05 判据收拢）
 *
 * 数据层先跑（`brain.mjs --data-only`），再渲染 `brain.html`；有皮层资产就内联真网格。
 *
 * 为什么收拢判据：此前「有没有皮层资产」看的是 `.focus-guard/viz/build-brain2.mjs`
 * ——开发机的本地实验产物，不入库、不进包。于是同一句话有两个答案：`brain.mjs` 按
 * `assets/cortex.bin` 判、说「真皮层网格」，这里按生成器判、说「模板版」，
 * 一次输出里两条并存。判据要问的是「包里有没有皮层数据」，那就只看那一个文件。
 *
 * 边界（硬性）：
 *   ① **资产随包走**：`assets/` 在 `files` 白名单里（3.5.5），源码装与 npm 装拿到的脑壳一致；
 *      授权按 CC BY-SA 3.0 与代码并列分发，见 `assets/NOTICE.md`。
 *   ② **没资产不报错**：退回解析椭球，`.focus-guard` 删掉、`assets/` 单删也一样跑得起来；
 *      有没有由 `brain.mjs` 在输出里如实写，这里不再复述，免得多一句话就多一处矛盾。
 *   ③ **不改判定**：只读审计、只写自己的 HTML，与 `brain.mjs` 同一口径。
 *
 * 用法：
 *   npm run brain            # 增量重算 → 渲染 → 打开
 *   npm run brain:build      # 同上，不打开（脚本 / 无桌面环境）
 *   npm run brain:cosmic     # 强制皮层版：没资产就明说并 exit 1（给有资产的人确认用）
 *   npm run brain:index      # 只推进游标与索引，不渲染（闸门用）
 */

import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
// 资产路径可注入（`FG_CORTEX`）：用例要验「没资产时严格模式必须明说并退出」，
// 而真仓库里资产是在的——不改这一处就只能去删真资产再放回去，那种测法迟早删坏。
const CORTEX = process.env.FG_CORTEX || join(resolve(HERE, ".."), "assets", "cortex.bin");

const strict = process.argv.includes("--strict");
const indexOnly = process.argv.includes("--index-only");
const quiet = process.argv.includes("--quiet");

if (!existsSync(CORTEX) && strict) {
  process.stderr.write(
    `找不到皮层资产：${CORTEX}\n` +
      `  它随包分发（files 白名单里的 assets/）。没有它脑仍能出，只是壳退回解析椭球。\n` +
      `  换默认入口：npm run brain（没资产时自动用模板版）\n`,
  );
  process.exit(1);
}

if (indexOnly) process.argv.push("--data-only");
/* `npm run brain` 是给人用的：默认替他把图打开。`brain:build` 传 `--quiet` 就是"只出图不开窗"。 */
else if (!quiet) process.argv.push("--open");

await import("./brain.mjs");
