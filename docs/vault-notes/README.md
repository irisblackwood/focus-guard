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

以上前 7 份已按 `##` 节拆为积木并入本地图书馆 `.ai/library/`（16 份研读源共 103 块），
其中本批对应索引中的两组：`研读精华（FG3）` 与 `厂商研读（FG3）`。

> 重建：`npm run library -- --src <私有明文库目录> --out .ai/library`

第 8 份（`LITERATURE-AGENT-MEMORY.md`）**不切积木**，因为它不是研读精华而是**检索登记**：
用途是「这句结论哪来的、怎么核回去」，按 `##` 切碎后恰好丢掉唯一有用的东西——逐条的一对一对应。
它由 arXiv Atom API 直接生成，重生成走 `.ai/scripts/gen-lit-notes.mjs`，不手工编辑。
