/**
 * 配套模块清单（adapters … docs）
 *
 * 适配层、工具、自检、基准、隐私、安装、测试夹具与文档。与引擎模块的区别不是重要性，
 * 是**变化节奏**：这些多半跟着外部面（宿主 schema、发布流程、文档）动，不跟判定逻辑动。
 * 拆分理由见 `modules-engine.mjs` 头注释。
 */
export const SUPPORT_MODULES = [
  {
    id: 'adapters',
    name: '适配层（工具面）',
    note: '宿主工具名/参数 → 母版语义的翻译；宿主改名先炸这里',
    paths: ['packages/core/src/adapters/dsh/tool-kinds.mjs', 'packages/core/src/adapters/dsh/toolName.mjs'],
  },
  {
    id: 'brain',
    name: '3D 脑',
    note: '皮层可视化：资产构建、区域映射、文档生成',
    paths: [
      'packages/core/tools/brain-cosmic.mjs',
      'packages/core/tools/brain.mjs',
      'packages/core/tools/lib/brain-core.mjs',
      'packages/core/tools/lib/brain-docs.mjs',
      'packages/core/tools/lib/brain-regions.mjs',
      'packages/core/tools/lib/brain-relate.mjs',
      'packages/core/tools/lib/brain-text.mjs',
      'packages/core/tools/make-cortex-asset.mjs',
      'packages/core/tools/brain-view.html',
      'packages/core/assets',
    ],
  },
  {
    id: 'extended',
    name: '外接三包（桥接扩展）',
    note: 'Viking 积木同步桥 / Needle2 本地模型外判 / Semantica 图谱导出；核心包不依赖本包',
    paths: ['packages/extended/bridges', 'packages/extended/tests'],
  },
  {
    id: 'skill',
    name: '技能文本',
    note: 'focus-thinking 等 SKILL.md——写给模型的指令，不是代码',
    paths: ['packages/core/skills'],
  },
  {
    id: 'hooks',
    name: '封存引擎（ZCode 路径）',
    note: '已封存、版本独立。**故意不动**——久未动是它的正常状态，不是遗忘',
    paths: ['packages/core/hooks'],
  },
  {
    id: 'selfcheck',
    name: '自检与变异',
    note: '尺子本身：lint / 退役惯用法 / smells / selftest / mutate / 指纹 / 结构图 / 报点定位 / 入口事实',
    paths: [
      'packages/core/tools/lint.mjs',
      'packages/core/tools/lib/idioms.mjs',
      'packages/core/tools/lib/where.mjs',
      'packages/core/tools/lib/cli.mjs',
      'packages/core/tools/lib/dup-block.mjs',
      'packages/core/tools/smells.mjs',
      'packages/core/tools/selftest.mjs',
      'packages/core/tools/gate-fast.mjs',
      'packages/core/tools/check-chain.mjs',
      // 验收套件的冒烟子集：与 check-chain 同一件事（把该跑的跑起来），只是范围小。
      'packages/core/tools/acceptance-smoke.mjs',
      'packages/core/tools/client-verify.mjs',
      'packages/core/tools/client-pack.mjs',
      'packages/core/tools/mutate.mjs',
      'packages/core/tools/lib/mutation-ops.mjs',
      'packages/core/tools/lib/mutate-plan.mjs',
      'packages/core/tools/lib/mutate-run.mjs',
      'packages/core/tools/lib/repo-copy.mjs',
      'packages/core/tools/lib/survey-report.mjs',
      'packages/core/tools/health.mjs',
      'packages/core/tools/quality-audit.mjs',
      'packages/core/tools/capture-fixtures.mjs',
      'packages/core/tools/schema-fingerprint.mjs',
      'packages/core/tools/env-fingerprint.mjs',
      'packages/core/tools/lib/health-core.mjs',
      'packages/core/tools/lib/ratchet.mjs',
      'packages/core/tools/lib/source-text.mjs',
      'packages/core/tools/lib/reach.mjs',
      'packages/core/tools/lib/import-graph.mjs',
      'packages/core/tools/lib/envMap.mjs',
    ],
  },
  {
    id: 'structure-audit',
    name: '结构审计',
    note: '闸核对、分层、链路、死导出、模块台账、面板——量的是骨架',
    paths: [
      'packages/core/tools/gate-audit.mjs',
      'packages/core/tools/gate-inputs.mjs',
      'packages/core/tools/layering-audit.mjs',
      // 层归属的唯一真源与盖章器：判据（tests/layer-header.test.mjs）只读，工具只写。
      'packages/core/tools/lib/layers.mjs',
      'packages/core/tools/layer-stamp.mjs',
      'packages/core/tools/audit-chain.mjs',
      'packages/core/tools/log-audit.mjs',
      'packages/core/tools/dead-export.mjs',
      'packages/core/tools/module-audit.mjs',
      'packages/core/tools/modules-audit.mjs',
      'packages/core/tools/lib/modules.mjs',
      'packages/core/tools/lib/modules-doc.mjs',
      'packages/core/tools/lib/modules-list.mjs',
      // 清单的数据两册：与 modules-list 同一件事，归属跟着它走，不另立模块。
      'packages/core/tools/lib/modules-engine.mjs',
      'packages/core/tools/lib/modules-support.mjs',
      'packages/core/tools/lib/index-io.mjs',
      'packages/core/tools/lib/sessionDump.mjs',
      // 本机路径的唯一解析点（2026-12-05）：会话目录 / 仓根，替代 9 处各写一份的硬编码盘符。
      'packages/core/tools/lib/local-paths.mjs',
      'packages/core/tools/collect-panel.mjs',
      // 面板算术（2026-12-07）：峰谷价、汇率、中位数、命中率。抽出去才能用夹具问「算得对不对」，
      // 否则一 import 就在模块加载期读会话目录。
      'packages/core/tools/lib/panel-core.mjs',
      'packages/core/tools/handoff.mjs',
    ],
  },
  {
    id: 'tools-docs',
    name: '文档与书',
    note: '文档判据、状态总表、退役台账、资料书与全仓成书——管的是文字产物',
    paths: [
      'packages/core/tools/docs-lint.mjs',
      // 生成物刷新的定点循环：钩子与 docs-status 同属「文档产物自己会变」这条线。
      'packages/core/tools/gate-refresh.mjs',
      'packages/core/tools/lib/refresh-loop.mjs',
      'packages/core/tools/docs-drift.mjs',
      'packages/core/tools/docs-refs.mjs',
      'packages/core/tools/legacy-audit.mjs',
      'packages/core/tools/lib/legacy-core.mjs',
      'packages/core/tools/docs-book.mjs',
      'packages/core/tools/lib/docs-core.mjs',
      'packages/core/tools/lib/docs-scope.mjs',
      'packages/core/tools/lib/docs-files.mjs',
      'packages/core/tools/lib/docs-paths.mjs',
      'packages/core/tools/lib/docs-status.mjs',
      'packages/core/tools/lib/docs-version.mjs',
      'packages/core/tools/lib/docs-ack.mjs',
      'packages/core/tools/lib/docs-typography.mjs',
      'packages/core/tools/lib/markdown.mjs',
      'packages/core/tools/lib/book-style.mjs',
      'packages/core/tools/library-build.mjs',
      'packages/core/tools/lib/parse-block.mjs',
      'packages/core/tools/library-book.mjs',
      'packages/core/tools/knowledge.mjs',
      'packages/core/tools/lib/index-registry.mjs',
      'packages/core/tools/index-stale.mjs',
      'packages/core/tools/lib/open.mjs',
    ],
  },
  {
    id: 'bench',
    name: '基准评测',
    note: 'A/B 与成本基准：证明改动真的更好，而不是感觉更好',
    paths: ['packages/core/tools/bench-ab.mjs', 'packages/core/tools/panel-baseline.mjs'],
  },
  {
    id: 'privacy',
    name: '隐私面',
    note: '私有规则与已跟踪文件扫描；一次泄漏就够致命',
    paths: ['packages/core/tools/privacy-guard.mjs'],
  },
  {
    id: 'install',
    name: '安装与清单',
    note: '装得上、清单对得上、版本一致；CLI 入口也在这里',
    paths: [
      'packages/core/tools/install-check.mjs',
      // 打包面判据（包内 import 闭包 / 入口是否进包）：与「装得上」同一件事的另一半——
      // 前一条问「装得进吗」，这条问「装进去的东西齐吗」。纯函数才能测，故从 CLI 抽出。
      'packages/core/tools/lib/pack-surface.mjs',
      // 钩子自动挂载（`npm install` 的 prepare 调起）：同属「装得上」，只是装的是本仓的闸。
      'packages/core/tools/install-hooks.mjs',
      // 交付面判据（机器路径 / 包内死链）：与安装自检同一件事——「客户手里那份对不对」。
      'packages/core/tools/lib/delivery-surface.mjs',
      'packages/core/tools/manifest-sync.mjs',
      'packages/core/tools/version.mjs',
      // CHANGELOG「已发布段」解析：version.mjs 判号真值的唯一入口。
      // 抽成纯函数是为了能测「攒批段不逼升号」，与版本一致是同一件事。
      'packages/core/tools/lib/changelog-head.mjs',
      // 版本比较（含预发布语义）：version.mjs / docs-core / 验收套件共用一份，
      // 与「版本一致」是同一件事，放一起才会一起变。
      'packages/core/tools/lib/semver.mjs',
      'packages/core/tools/release.mjs',
      // 发布确认：与 release.mjs 同一件事的两端（发出去 / 发成功没），放一起才会一起变。
      'packages/core/tools/registry-check.mjs',
      // 产物面四真值（tag / Release / registry / workflow）：从 release.mjs 拆出，同一件事。
      'packages/core/tools/lib/release-faces.mjs',
      'packages/core/tools/ci-parity.mjs',
      'packages/core/tools/focusguard.mjs',
      'packages/core/src/dsh/cordis.patch.yml',
    ],
  },
  {
    id: 'tests',
    name: '测试',
    note: '回归、等变、验收、真实参数夹具',
    paths: ['packages/core/tests', ':(exclude)packages/core/tests/fixtures'],
  },
  {
    id: 'fixtures',
    name: '真实参数夹具',
    note: '从宿主实际调用里采下来的参数；宿主 schema 一变它们就过期，最容易被忘',
    paths: ['packages/core/tests/fixtures'],
  },
  {
    id: 'docs',
    name: '文档',
    note: '权威文档与索引；由 `docs:lint` 另有判据，这里只看「多久没动」',
    paths: ['docs', 'packages/core/docs', 'README.md', 'INSTALL.md', 'CHANGELOG.md'],
  },
]
