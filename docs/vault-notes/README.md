# vault-notes（私有研读笔记 · 空壳清单）

> **状态**：归档 · 适用版本 — · 最后核对 —

> 本目录正文为**私有研读精华**，已由 `.git/info/exclude`（本机私有、不入库）屏蔽，不入库、不展示。
> 为什么不在 `.gitignore` 里：那份文件进版本库、是公开的，点名一条就等于向外界宣告一类私有数据。
> 校验：`npm run privacy:gate`；换机器 clone 后重装清单：`node packages/core/tools/privacy-guard.mjs --install`。
> 此处仅保留清单做**版本保护**：本地资料若丢失或结构被改动，可据此发现。
> 正文正本存放于项目外的私有明文库（vault-plain），不进本仓库。

| 文件 | 主题 |
|---|---|
| `TOP-TAKEAWAYS-FG3.md` | FG 3.0 精华分级（S 级 / A 级 / B 级） |
| `vendors/Anthropic.md` | Anthropic 提示词研读 |
| `vendors/Google.md` | Google 提示词研读 |
| `vendors/Misc.md` | 杂项厂商研读 |
| `vendors/OpenAI.md` | OpenAI 提示词研读 |
| `vendors/Others.md` | 其他厂商研读 |
| `vendors/xAI.md` | xAI 提示词研读 |
| `LITERATURE-AGENT-MEMORY.md` | Agent 记忆与规则 5 篇外部文献登记（arXiv 元数据 + 摘要原文，摘要级） |
| `AI-SAFETY-PAPERS.md` | AI 安全权威论文 15 篇精读（控制论 / 欺骗伪装 / 监控可信度 / 工程基线，摘要级） |
| `MEMORY-PAPERS.md` | 记忆模块论文 12 篇精读（AI 记忆架构 4 / 人脑记忆约束 5 / 容量与遗忘 3，含四处误读纠正） |

以上前 7 份已按 `##` 节拆为积木并入本地图书馆 `.ai/library/`（16 份研读源共 103 块），
其中本批对应索引中的两组：`研读精华（FG3）` 与 `厂商研读（FG3）`。

第 9 份（`AI-SAFETY-PAPERS.md`）**切积木**：它的每个 `##` 节都是一组可直接引用的判据，
按节切开后才有「这条结论出自哪一组论文」的对应关系。它与第 8 份的分工不同——
第 8 份是检索登记（一对一核回原摘要），这份是判据提炼（结论 → 接入点 → 出处）。

第 10 份（`MEMORY-PAPERS.md`）同样**切积木**，但多一条硬限定：它给 fg 的每一条接入判断
都标 `未实验`，切出来的块也带着这个标记。理由在正文第六节——论文给的是形状，
本项目的数要自己采。它与第 9 份的分工：那份管「防绕」，这份管「记得对」。

> 重建：`npm run library -- --src <私有明文库目录> --out .ai/library`

第 8 份（`LITERATURE-AGENT-MEMORY.md`）**不切积木**，因为它不是研读精华而是**检索登记**：
用途是「这句结论哪来的、怎么核回去」，按 `##` 切碎后恰好丢掉唯一有用的东西——逐条的一对一对应。
它由 arXiv Atom API 直接生成，重生成走 `.ai/scripts/gen-lit-notes.mjs`，不手工编辑。
