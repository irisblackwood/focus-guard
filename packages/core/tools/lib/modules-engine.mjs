/**
 * 引擎模块清单（redline … session）
 *
 * 从 `modules-list.mjs` 拆出：清单一度 427 行，顶到 file-length 阈值的边。
 * 拆分依据是**关注面**，不是行数——这 22 个模块都在运行时链路上（判定、状态、审计、
 * 落点、会话），改动常常跨模块联动，要一起看；后面那批是适配器 / 工具 / 自检 / 文档，
 * 各自独立演进。两类同处一文件时，回答「哪个模块落后」要在一屏里翻 400 行。
 *
 * 路径互不重叠的约束不变，由 `tests/modules-attribution.test.mjs` 核对。
 */
export const ENGINE_MODULES = [
  {
    id: 'redline',
    name: '红线判定',
    note: '红线清单与匹配模式：哪些动作绝对不许做，命中即拦',
    paths: ['packages/core/src/core/redlines.mjs', 'packages/core/src/core/patterns.mjs', 'packages/core/src/dsh/guard/redline.mjs'],
  },
  {
    id: 'approval',
    name: '审批与授权',
    note: '审批单、一次性授权、按范围放行；谁能替谁点头',
    paths: ['packages/core/src/core/approvals.mjs', 'packages/core/src/core/approval.mjs', 'packages/core/src/core/grants.mjs', 'packages/core/src/dsh/guard/authz.mjs'],
  },
  {
    id: 'eligibility',
    name: '资格闸',
    note: '一个动作够不够格做：工具面翻译 + 资格判定，闸里最大的一块',
    paths: ['packages/core/src/core/checkEligibility.mjs', 'packages/core/src/adapters/dsh/eligibility-gate.mjs'],
  },
  {
    id: 'risk',
    name: '风险与体积',
    note: '风险分级、改动体积、工具分类、整文件判据——决定要不要拦',
    paths: [
      'packages/core/src/core/risk.mjs',
      'packages/core/src/dsh/guard/risk.mjs',
      'packages/core/src/dsh/guard/volume.mjs',
      'packages/core/src/dsh/guard/tooling.mjs',
      'packages/core/src/dsh/guard/wholeFile.mjs',
      'packages/core/src/dsh/guard/hardCheck.mjs',
      'packages/core/src/dsh/guard/writing-gate.mjs',
      'packages/core/src/dsh/guard/retryGuard.mjs',
      'packages/core/src/dsh/guard/value-gate.mjs',
      // 验证纪律闸（2026-12-15）：同一会话重复验证到阈值即拒，与 retryGuard 同类——
      // 都决定「这次调用放不放行」，挂在流水线判定段之前。
      'packages/core/src/core/verificationDiscipline.mjs',
    ],
  },
  {
    id: 'sentinel',
    name: '本地哨兵',
    note: '第 2 层风险后端：接一条待执行命令，回风险分与类别；Python 实现 + JS 调用方',
    paths: ['packages/core/src/dsh/sentinel.py', 'packages/core/tools/sentinel.mjs'],
  },
  {
    id: 'evidence',
    name: '取证与闸运行时',
    note: '拦之前先把证据抓实，以及闸的加载、版本、注册',
    paths: ['packages/core/src/dsh/guard/evidence.mjs'],
  },
  {
    id: 'audit',
    name: '审计写入与卷宗',
    note: 'AUDIT.log 的行契约、卷宗落盘、策略审计——出了事能倒查',
    paths: [
      'packages/core/src/core/audit-writer.mjs',
      'packages/core/src/core/audit.mjs',
      'packages/core/src/core/auditActions.mjs',
      'packages/core/src/dsh/audit.mjs',
      'packages/core/src/dsh/cost-ledger.mjs',
      'packages/core/src/dsh/policy-audit.mjs',
      'packages/core/tools/lib/case-tool.mjs',
      'packages/core/tools/case-audit.mjs',
      'packages/core/tools/verify-case-paths.mjs',
    ],
  },
  {
    id: 'state',
    name: '状态机与决策',
    note: '会话状态、阶段图、停止策略、决策引擎——下一步做什么',
    paths: [
      'packages/core/src/core/state.mjs',
      'packages/core/src/core/decisionEngine.mjs',
      'packages/core/src/core/stageGraph.mjs',
      'packages/core/src/core/stopPolicy.mjs',
      'packages/core/src/core/kpi.mjs',
    ],
  },
  {
    id: 'output',
    name: '输出闸与进度策略',
    note: '什么能说出口、说到第几步该收——管的是话，不是动作',
    paths: ['packages/core/src/core/outputGate.mjs', 'packages/core/src/core/progressPolicy.mjs'],
  },
  {
    id: 'env',
    name: '环境与常量',
    note: '宿主环境探测、全局常量、schema 漂移、临时路径',
    paths: [
      'packages/core/src/core/env.mjs',
      'packages/core/src/core/constants.mjs',
      'packages/core/src/core/schemaDrift.mjs',
      'packages/core/src/core/tempPath.mjs',
      'packages/core/src/core/session.mjs',
    ],
  },
  {
    id: 'profiles',
    name: '画像',
    note: '五份纯参数画像 + 加载器；只在有人批准调参时才会动',
    paths: ['packages/core/src/profiles', 'packages/core/src/core/profileLoader.mjs'],
  },
  {
    id: 'memory',
    name: '记忆与工作区',
    note: '记忆条目、标签、会话暂存、工作区快照与蒸馏',
    paths: [
      'packages/core/src/memory',
      'packages/core/src/core/sessionScratch.mjs',
      'packages/core/tools/memory-audit.mjs',
      'packages/core/tools/memory-distill.mjs',
      'packages/core/tools/memory-recall-eval.mjs',
      'packages/core/tools/lib/text-sim.mjs',
    ],
  },
  {
    id: 'cleanup',
    name: '清理与备份',
    note: '陈旧产物清理、反查、备份、首跑清扫——不显眼，脏了才发现',
    paths: [
      'packages/core/src/core/scratch.mjs',
      'packages/core/src/core/temp.mjs',
      // 删除的**唯一入口**（2026-12-05 收口）：判据、执行、失败归码都在这里。
      // `scratch.mjs` 决定删哪些，`temp.mjs` 删自己造的，tools 删自己的中间文件——
      // 全都调 `remove()`，不许各自拼 `rmSync`（有测试钉住）。
      'packages/core/src/core/delete.mjs',
      // 账本的**读侧**单独成文件，是因为 `temp.mjs` 已贴 400 行阈值（结构异味闸）：
      // 「造/删」与「读/判定」是两件事，分开放才不用抬阈值。
      'packages/core/src/core/tempLedger.mjs',
      // 多轴查询（tag/run/site/argv/cwd）独立，同理：再塞回去就把阈值顶破
      'packages/core/src/core/tempQuery.mjs',
      // 忽略规则也是独立判据（写进用户仓库的东西得先被忽略），与清扫不是一件事
      'packages/core/src/core/ignoreRules.mjs',
      'packages/core/src/core/backup.mjs',
      'packages/core/tools/first-run-sweep.mjs',
      'packages/core/tools/baseline.mjs',
      // `tmp-why.mjs` 是账本与 `scratch.mjs` 判据的读侧：跟着这三个文件变。
      'packages/core/tools/tmp-why.mjs',
      // 反查的输出层：判据在 tmp-why、排版在这里，分开是为了不顶行数阈值
      'packages/core/tools/lib/tmp-report.mjs',
      // `文件:行` → 「模块 / 函数 / 测试标题」：只依赖源码，不依赖账本，与查账本不是一类
      'packages/core/tools/lib/site-locate.mjs',
      // 命名契约的唯一出处（`fg-t-<函数名>-<时区时间>-<后缀>` 与路径预算退让）：
      // `temp.mjs` 只管造，名字怎么拼是独立判据，塞回去又顶阈值。
      'packages/core/src/core/tempName.mjs',
      // 定位端（2026-12-07）：一条路径在不在临时树里、属于哪个盒子、裸名落到哪。
      // 两层命名之后「名字不再是身份证」，能不能反查全看这一层——与读账本分开。
      'packages/core/src/core/tempLocate.mjs',
      // 反查的源码侧（候选调用点、git 追溯）与「为什么还在」的结论：都是纯计算，
      // 留在 CLI 里只能靠注释分隔，搬出来才不顶 400 行阈值。
      'packages/core/tools/lib/tmp-source.mjs',
      'packages/core/tools/lib/tmp-fate.mjs',
      // 调用点清单的产出侧（`npm run tmp:sites`）：把父文件的可校验参数预先入库，反查直接读
      'packages/core/tools/tmp-sites.mjs',
      // 回收站反查（2026-12-07）：读出「谁进了回收站、原路径是什么」。清理端不造临时目录，
      // 只按 `fg-t-` 前缀认本仓产物——所以它属于这一组，而不是另立一个「清理」模块。
      'packages/core/tools/recycle-audit.mjs',
      'packages/core/tools/lib/recycle-info.mjs',
    ],
  },
  {
    id: 'prefix',
    name: '前缀稳定',
    note: '系统提示前缀分歧点检测与审计；单文件，只在宿主改提示结构时才需要动',
    paths: [
      'packages/core/src/core/prefixStability.mjs',
      'packages/core/tools/prefix-audit.mjs',
      'packages/core/tools/prefix-drift.mjs',
      // 量法本体（2026-12-07）：段锚点、三类「量不到」的判据、`≈` 近似值。抽出去是因为
      // 工具本体只剩排版，判据得能被用例单独问一遍。
      'packages/core/tools/lib/prefix-segments.mjs',
    ],
  },
  {
    id: 'cost',
    name: '峰谷成本',
    note: 'DeepSeek 峰谷价目核算与成本基准',
    paths: ['packages/core/src/peak-cost.mjs', 'packages/core/tools/bench-cost.mjs', 'packages/core/tools/lib/prefix-cost.mjs'],
  },
  {
    id: 'pipeline',
    name: '宿主编排',
    note: 'PRE_STAGES 编排、宿主入口、工具清单注入、判定路径解释',
    paths: [
      'packages/core/src/dsh/pipeline.mjs',
      'packages/core/src/dsh/index.js',
      'packages/core/src/dsh/tools.mjs',
      'packages/core/src/dsh/seams.mjs',
      // 2026-12-03：`why.mjs` 只读讲解 `PRE_STAGES` 的执行路径，跟编排一起变——放这个模块，
      // 不新开模块（它的正确性由 pipeline 的钩子决定，独立成模块会掩盖这层依赖）。
      'packages/core/tools/why.mjs',
    ],
  },
  {
    id: 'seams',
    name: '宿主缝',
    note: '挂到宿主生命周期上的入口：pre-step / pre-execute / session-start 等',
    paths: ['packages/core/src/dsh/seams', 'packages/core/src/dsh/bridgeCheck.mjs'],
  },
  {
    id: 'compaction',
    name: '压缩监控',
    note: '上下文压缩前后数锚点、报丢失——压缩是静默丢信息的高发区',
    paths: ['packages/core/src/dsh/compactionWatch.mjs', 'packages/core/src/dsh/compactionWatch'],
  },
  {
    id: 'progress',
    name: '进度与心跳',
    note: '任务进度上报、心跳、状态行',
    paths: ['packages/core/src/dsh/postProgress.mjs', 'packages/core/src/dsh/lib/postDiagnostics.mjs', 'packages/core/src/dsh/heartbeat.mjs', 'packages/core/src/dsh/status.mjs'],
  },
  {
    id: 'guards',
    name: '守卫入口',
    note: 'pre / stop / repeat 三道入口守卫：自注册监听器、活在流水线段之外',
    paths: [
      'packages/core/src/dsh/preGuard.mjs',
      'packages/core/src/dsh/stopGuard.mjs',
      'packages/core/src/dsh/repeatGuard.mjs',
    ],
  },
  {
    id: 'session',
    name: '会话与诊断',
    note: '会话作用域、追踪元数据、搜索提示、hook 顺序、工具分类审计',
    paths: [
      'packages/core/src/adapters/dsh/session.mjs',
      'packages/core/src/dsh/sessionScope.mjs',
      'packages/core/src/dsh/traceMeta.mjs',
      'packages/core/src/dsh/search-hints.mjs',
      'packages/core/src/dsh/hookOrder.mjs',
      'packages/core/src/dsh/toolKindAudit.mjs',
      'packages/core/src/dsh/testRuntime.mjs',
    ],
  },
]
