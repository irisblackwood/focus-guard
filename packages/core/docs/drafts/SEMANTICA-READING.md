# Semantica 全量阅读记录（SEMANTICA-READING）

> **状态**：草稿 · 适用版本 3.5.4 · 最后核对 2026-12-01

> **位置**：`packages/core/docs/drafts/`，分支 `wip/exp-lab-*`，不进 `docs/INDEX.md`。
> **性质**：阅读证据，不是计划。结论供 `4.6` / `4.7` 引用，**不占版本号、不构成承诺**。
>
> **读的是哪一版**：`semantica-agi/semantica` 默认分支 `main`，2026-12-01 全量镜像。
> 许可证 MIT。下面每条结论都带文件名与行号，可回原文核对。

## 零、一句话判断

**它不是一个「成熟到可以照着抄」的项目，是一个精品与名不副实并存的混合体。**

同一棵树里：`erasure.py` 的诚实部分失败报告、`ssrf.py` 的 DNS pin 与凭据剥离、
`EXCLUSION_REASONS` 的固定判定顺序、provenance 的哈希链——这四件是真正的工程水准；
而 `detect_communities_leiden` 只是把 Louvain 的 `algorithm` 字段改个名、
指数退避的延迟永远等于初始值、`export_seed_data` 永远导出空文件、Rete 引擎的 README 示例跑不通。

**所以「全量阅读」的产出不是「可以抄了」，是一张「抄哪几段、绕开哪几段」的清单。**
下面的结论都按这个目标组织：先说它对 4.6 / 4.7 的影响，再说能不能搬。

## 一、规模与读法

| 项 | 数 |
|---|---|
| 文件（镜像，0 失败） | 1024 个 `.py` + 188 个 `.md` |
| Python 总行数 | **436,108** |
| 包内（`semantica/`） | 428 文件 / **231,635 行** |
| 测试（`tests/`） | 546 文件 / **191,960 行** |
| 测试:源码 | 按行 0.83，按文件 1.28 |

231k 行不可能一次读进上下文，所以采用**分区全文 + 手读核心**：

- 按 29 个子系统切成 8 块，每块要求逐文件读完、字段级保留；
- `context_graph.py`、`causal_analyzer.py`、`erasure.py`、`agent_memory.py` 由本人逐行读；
- `ingest` / `parse` 这类高度重复的连接器，允许「读一个样板 + 逐类读签名」，**报告里必须标出读取级别**。

**读法本身就是一条结论**：一个能这么写的仓库（436k 行、测试占一半），它的可靠性来自规模与纪律，
不来自单个算法有多聪明。想抄「一个绝招」的人会失望。

## 二、结论（按对 4.6 / 4.7 的影响排序）

### 1. 它不是「一个图库」，是 22 个硬依赖的 Python 平台 —— 只能抄设计

`pyproject.toml` 的 `dependencies` 有 **22 个**：`numpy` / `pandas` / `scipy` / `scikit-learn` /
`rdflib` / `networkx` / `grpcio` / `pyarrow` / `pillow`……

本仓库是零依赖 Node。**结论很硬：没有任何一行代码可以照搬。** 能搬的只有公式、遍历结构与边界判断。
先前那句「一个依赖都不引」说的是「不引图数据库」，但它自己不引的东西远不止图数据库——
这句话不能原样留着，会被读成「抄过来不用装东西」。

### 2. 来源与置信度是成熟件，但**记忆条目那条路没接上**

- `provenance/schemas.py:36-173`：一条记录 **40 个字段**，对齐 W3C PROV-O。
- `provenance/storage.py:587-676`：SQLite 单表 + 8 个索引 + 在线 `ALTER TABLE` 迁移。
- `provenance/integrity.py` + `manager.py:1506-1613`：每行 SHA-256 + 全局哈希链，`verify_chain` 查三件事
  （自身摘要、`previous_checksum` 衔接、`sequence_id` 连续）。

**但 `agent_memory.py:127-137` 的 `MemoryItem` 只有 7 个字段**：
`content / timestamp / metadata / entities / relationships / embedding / memory_id`。

**没有 `source`，没有 `confidence`，没有 `type`**——`type` 藏在 `metadata["type"]`，默认 `"general"`
（`agent_memory.py:431`）。也就是说：走 `AgentMemory.store()` 存进去的记忆，**默认不带来源**；
要带，得调用方自己另外调 `provenance.track_entity()`，而这两者之间没有任何强制关系。

这是本仓库最该记的一课：**两块各自都对，拼起来不对。** 与发布闸那次「判据对、输入面没管住」同型。

### 3. 冲突检测是离线批处理，裁决是占位 —— 写入侧检测确实没人做

- `conflicts/conflict_detector.py` 全部 `detect_*` 只吃 `List[Dict]`，结果存在 `self.detected_conflicts`
  内存 dict（`:134, :288`），`clear_conflicts()` 即失忆。**不在写路径上，不落盘。**
- 判定规则只有一条：同 ID 下该属性出现 ≥2 个不同 `str()`（`:271-273`）。
  后果：`1` 与 `"1"` **不算冲突**；`1` 与 `1.0` **算冲突**。
- 裁决（`conflict_resolver.py`）7 种策略都只返回一个 `resolved_value`，落选值丢弃；
  `conflict_detector.py:1346-1418` 的 `resolve_conflicts` 自承 "This is a placeholder"，只做计数。
- `confidence_threshold` 参数（`:115`）**全文件再未被使用**——死配置。
- `source_tracker.py:210-233` 的 `track_property_source` 遇到不同值直接覆盖成最新值，
  **「保留双方」在 tracker 层被销毁**。

所以 4.6 第 2 条「写入侧冲突检测」的缺口是真的，不是我没找到。

### 4. 没有「整批回滚」——只有撤回、墓碑、整图快照三样

三者语义完全不同，常被混为一谈：

| 机制 | 位置 | 真实语义 | 能不能撤销 |
|---|---|---|---|
| `retract_node/edge` | `context_graph.py:2700` | **关闭有效期窗口**（`valid_until`），记录仍在 | 改窗口即可再开 |
| `purge_node` | `context_graph.py:2862` | 真删 + 留墓碑 | 不能 |
| `restore_snapshot` | `change_management/managers.py:480` | 整图覆盖到某个快照标签 | 能，但有四个坑 |

**`retract` 是这个仓库最好的一个设计**：它让「回滚」变成**查询期属性**，不是数据变更。
`state_at(t)` 回到任意时刻，写入路径永远只追加。这比「撤销上一次写入」安全得多。

`restore_snapshot` 的四个坑，都要避开：

1. **粒度是整图**，不是某一批——没有「撤销最近 N 次导入」；
2. **不原子**：`graph.from_dict` 在数据库事务之外，中途抛异常会留半新半旧（`:504-509`）；
3. **不验 checksum**：`get()` 完直接用（对比 `verify_checksum` 存在却没人调）；
4. **不同步索引**：恢复后不碰 embedding / 向量索引 / 缓存。

`mutation_log` 其实已经带批次标签（`version_storage.py:562-581` 把两次快照间的变更回填同一个
`version_label`），`get_node_history` 也能正序重放——**差的只是一个消费它的回滚函数**。

### 5. 因果强度公式是**死代码**，活着的是边权连乘

`causal_analyzer.py:508` 的 `_calculate_influence_strength`（`confidence × 系数 × 1/(1+0.1×跳数)`）
**全仓只有测试在调**，生产路径一次都没用。

真正在用的是 `interpret_causal_distance`（`:757`）：BFS 沿路把 `edge.weight` 连乘，
再报 `weakest_link`（最弱一环）。这两个不是一回事：前者按「跳数」衰减，后者按「边权」衰减。

我方 4.7 的「可信度模型」写的是前者——**等于抄了一段没人用的函数**。要改。

### 6. 词表「单点定义」失败：常量建了，副本还有 6 处

`context_graph.py:544-559` 确实定义了 `_CAUSAL_EDGE_ALIASES` 与 `_CAUSAL_TRAVERSAL_TYPES`，
并在 3 处用它修了「只匹配规范名会静默漏边」的老问题。**但同一个词表另有手写副本**：

`agent_context.py:2195`、`agent_context.py:2448`、`context_graph.py:4172`、
`causal_analyzer.py:771`、`decision_query.py:1152/1198/1205`、`graph_schema.py:356`。

所以 4.7 第 1 条不能只写「遍历按并集匹配」——那只是修了症状。要写**词表单点定义 + 断言仓内无第二份字面量**。

### 7. 同一个坏时间串，两条路径两种失败语义

- `_parse_iso_dt`（`context_graph.py:204`）docstring 明写「解析失败返回 None，**调用方按『永远有效』处理**」；
- `normalize_temporal_input`（`:246-249`）对同一个坏串 **直接抛 ValueError**。

后果：`valid_until` 写错一个字符，节点/边就**永不过期**，且没有告警。
这是 fail-open——判定闸不能这么写，但记忆的 TTL 这么写是有意的取舍，值得在 4.6 里明确选边。

### 8. 静默失败是气候，不是个案

包内 **1418 处 `except Exception`**（约每 163 行一处），其中 **78 处**处理体只有 `pass` / `continue`。
例子：`manager.py:716-746` 的批量写入每 1000 条一事务、每条一 SAVEPOINT，
单条异常 `pass` 掉继续——**部分成功、部分静默丢弃，事后无法整批回滚**（丢的连 ID 都没记）。

另有两处「伪造置信度」值得单独记：

- `conflict_resolver.py:529-551`：`most_recent` 策略在所有来源都没有时间戳时，返回 index 0，
  却报 `confidence=0.8`；
- `provenance/manager.py:445-474`：`track_entity` 失败时返回「失败前的旧状态」，
  调用方**无法与「成功但内容未变」区分**。

### 9. 引擎层：三处「声明好看、实现不符」

`reasoning/` 共 6643 行，其中最像卖点的三样都有出入：

| 声明 | 实际 | 证据 |
|---|---|---|
| `ReteEngine` 是 Rete 网络 | **正则匹配器**，无节点共享、无 agenda、无 retract | `rete_engine.py:49-87` `_build_condition_regex`；变量一律 `(?P<name>.+?)` |
| README 示例用 `{"operator": ">", "value": 5}` | 非字符串 condition 被 `str(condition)`，生成 dict 的 repr，**永远匹配不到** | `rete_engine.py:247`；README:543-553 |
| 「前向链跑到不动为止」 | `max_iterations` 默认 **50**，超限静默截断不报错 | `reasoner.py:589-600` |

支持的「operator」只有四种：常量精确相等、变量绑定、同名变量相等、arity 相等。
`>` / `<` / `!=` / `in` / 区间 / 字段取值，一个都没有。

`DatalogReasoner` 是全仓少数实现干净的部分（半朴素自底向上、`frozen` dataclass 去重、
靠集合饱和收敛，无递归深度上限），但有两个坑：传入 `DatalogFact` 对象会被**静默丢弃**
（`:77-114`）；dict 参数被 `replace(' ','_').lower()` 而规则头不做 lower，大小写不一致就匹配失败。

另有一处死分支：`ConfigManager.reload` 的 `if not hasattr(self, "_last_file_path")` 恒为 False
（`__init__` 已把它置 None），走到 `load_from_file(None)` 会 `Path(None)` 抛 TypeError。

### 10. 我方 4.7 B 组要造的三件：能取的只有两个公式，CJK 得自己写

**先纠正我先前写错的一条**：这个仓库**没有稀疏检索**。`hybrid_search` 的 "hybrid" 是
「稠密向量 + 元数据过滤」——`search()` 先按 `k*4`（带过滤）或 `k*2` 多取，再用
`MetadataFilter.matches` 逐条筛（`hybrid_search.py:402-415`）。全仓 `bm25|tf-idf|splade|tantivy|whoosh`
只在 `benchmarks/` 命中 2 个文件，`vector_store / embeddings / split / deduplication`
四个子系统里 **0 条**。

三件的真实状态：

| 件 | 位置 | 能不能直接取 |
|---|---|---|
| BM25 公式 | `benchmarks/text.py:56-70, 91-109` | **公式能取，实现要重写** |
| RRF 公式 | `vector_store/hybrid_search.py:181-219` | **公式能取，且要修一个 id 的坑** |
| CJK 分词 / 句子边界 | 无 | **上游完全没有，自己写** |

BM25 那 50 行的 `_TOKEN_RE` 是 `[a-z0-9]+`（`text.py:12`），`tokenize("记忆加固")` 返回 `[]`——
对中文**恒返回空结果**，不是效果差，是不进循环。它的 docstring 自己写着
"Only ever used by the dependency-free reference system; it is not part of semantica's
production retrieval path"（`:59-60`）。

要抄的只有两行：

```
idf   = ln((n - df + 0.5) / (df + 0.5) + 1)                      # Lucene 变体，恒正
score += idf * tf * (k1+1) / (tf + k1*(1 - b + b*len(d)/avgdl))  # k1=1.2, b=0.75
```

三个实现细节：`set(tokenize(query))` 查词去重（否则长查询里重复词被重复计分）；
`(self._avgdl or 1)` 防零除；`if not tf: continue` 跳过零命中文档而不是加 0。
**一个不能照抄**：`search()` 返回 `List[str]`（正文），不带 id 也不带分——
RRF 要的是 `(id, rank)`，取它等于重写返回结构。

RRF 是标准式 `1/(k+rank)`，`k` 默认 60（`:182, 199`）。但有一个**只在后端路径炸**的坑：

```python
result_id = result.get("id", str(id(result)))   # :198, :210
```

`dict.get` 的默认值只在**键不存在**时生效。后端归一化那一步写的是 `"id": result.get("id")`
（`:427`）——键在、值是 `None`。于是所有缺 id 的后端结果**共用同一个键 `None`**，
`scores[None]` 累加、`result_map[None]` 只留最后一条，融合结果塌成 **1 条，不报错**。
我方写 RRF 必须显式判空并丢弃或生成稳定 id。

还有一处语义要看清：`multi_source_search`（`:569-605`）融合的是**多个向量源**，
不是「稀疏 + 稠密」。所以「照它的 hybrid 抄」不成立——它的融合对象和我们要的不是一回事。

CJK 的四条缺失，一条不漏：

| 缺什么 | 证据 | 后果 |
|---|---|---|
| BM25 分词 | `_TOKEN_RE = re.compile(r"[a-z0-9]+")`（`benchmarks/text.py:12`） | 中文 → 空 token，检索恒空 |
| 句子切分 | `re.split(r"(?<=[.!?])\s+", ...)`（`split/methods.py:427`、`semantic_chunker.py:314`、`text.py:13`） | 中文「。」后无空格且不在字符类里 → **整段 = 1 句** |
| `language` 参数 | `SemanticChunker` 收下了 `config["language"]` 存进 `self.language`（`semantic_chunker.py:72`），**全文件再未读** | 传 `language="zh"` 无任何作用 |
| 空白处理 | `_char_bigrams` 先 `"".join(text.lower().split())` 抹掉全部空白再切两字（`context_graph.py:5514`） | 中英混排词边界被抹掉：`用 Jest 测` → `用j / je / es / st / t测` |

最后一条对我方是真伤害：记忆里中英混合是常态（命令、路径、库名、标识符），照抄会
**制造假相似**——`jest` 与 `test` 共享 `es`/`st`。正确做法是先按「CJK 段 / 非 CJK 段」切块：
CJK 段切 bigram，非 CJK 段按原词切并小写，两段进同一个倒排，但**不跨段生成 bigram**。

所以 4.7 B 组的真实分工是：**BM25 公式抄，RRF 公式抄，CJK 分词与句子边界自己写**。
前两件各约十行，第三件是这次唯一需要设计的部分——不要在计划里把它写成「抄一遍」。

还有一处值得抄的是**相似度分层**（`_calculate_decision_content_similarity`）：
主通道 Jaccard(query, scenario)，次通道 `0.8 ×` Jaccard(query, 全文)，取 `max`。
它把「为什么次通道打八折」写进了 docstring，并算出了后果
（阈值 0.3 时，全文相似度须 ≥0.54 才活下来）。**这是本仓库最好的注释风格**：
不是解释代码在做什么，而是解释这个数字调错会怎样。

### 11. 双时态有两个互不兼容的实现，同一问题两个相反答案

这是全仓最严重的一处内部矛盾，且直接砸在 4.7 的 `--as-of` 上。

同一个问题——「快照时刻恰好等于 `valid_until` 时，这条事实算不算存在」——有两个答案：

| 路径 | 比较 | `t == valid_until` |
|---|---|---|
| `kg/temporal_query.py` → `temporal_reasoning.active_at:113` | `start <= t < end`（**右开**） | **不存在** |
| `kg/graph_builder.py:1293-1302` `create_temporal_snapshot` | `valid_from <= t <= valid_until`（**双闭**） | **存在** |

更糟的是后者用 `_compare_times`（`:1592`）做**字符串字典序比较**，而它取的 `now` 是
`datetime.now().isoformat()`（本机时区、无 tzinfo），`temporal_model` 那边一律规整到 UTC；
`_compare_times` 任一侧为 `None` 还直接 `return 0`（当成相等，静默）。

也就是说：**换台机器、换个时区，快照结果可能不同，而且不报错。**

这正是本仓库反复踩的那一类：判据本身对，输入面（时间字符串的时区与解析）没管住。
所以 4.7 第 6 条不能只写「事后插边结果须相同」——得先钉死**区间开闭**，并给时区不一致写一条用例。

上游做得对的那一半是 `temporal_reasoning.active_at`：**把所有时间比较收进一个函数**，
其余各层只许调它。这半条要抄。

### 12. 有一份「名不副实清单」，抄之前必须核名

这些不是小瑕疵，是**名字与实现不符**，照名字抄会抄错：

| 声明 | 实际 | 位置 |
|---|---|---|
| `detect_communities_louvain` | 调的是 `greedy_modularity_communities` | `community_detector.py` |
| `detect_communities_leiden` | 跑一遍 Louvain，然后把 `algorithm` 字段改成 `"leiden"` | `community_detector.py:282` |
| `find_shortest_path` | 是 BFS 的别名，不是 Dijkstra | `path_finder.py` |
| 指数退避重试 | `_calculate_retry_delay` 没传 `attempt`，**每轮延迟恒为初始值** | `failure_handler.py:168, 314-325` |
| `RecoveryAction.skip_step` | 从不被执行，引擎只读 `retry` / `retry_delay` | `execution_engine.py:412-414` |
| `seed.export_seed_data` | `seed_data` 只在 `__init__` 赋值，load 从不写入 → **永远导出空文件** | `seed_manager.py:136, 1039` |
| `_validate_against_template` | 空实现 `return foundation`，却被当成「已按模板校验」 | `seed_manager.py:1011` |
| `screening.baseline_scan` | 传 `rule_id=` 而 dataclass 字段是 `id` → **命中即 TypeError** | `screening.py:65` / `:27` |
| `amazon_neptune.create_index` | 只打日志 `return True`，什么都没做 | `amazon_neptune.py` |
| `integrate_with_extracted` 三策略 | 关系的 `extracted_first` 与 `merge` 分支**与 `seed_first` 逐字相同** | `seed_manager.py:802-811` |

判断方法很简单：**看它有没有测试**。上面十条里，能跑通测试的都活着，跑不通的就是死的。

### 13. 抽取的置信度：默认 0.9 + 一堆写死的常数

`semantic_extract/schemas.py:12` 的 `confidence: float = Field(0.9, ...)`——模型没返回分时，
**静默变成 0.9**；解析失败也 `return 0.9`（`:22-32`）。

其余是硬编码：pattern `0.7`、regex `0.75`、rules `0.6`、共现 `0.5`、依赖句法 `0.8`、
最后兜底「相邻实体」`0.3`、HF 三元组 `0.9`（注释直说模型不给逐条置信度）。

一个值得抄的建模（`types.py:41-50`，81 行）：**`confidence = None` 表示「未知」，不等于「低分」**，
`meets_confidence_threshold(None)` 恒放行。这是「未知 ≠ 坏」的正确写法，我们做记忆置信度可以直接用。

一个必须避开的设计：`_extract_entities_chunked` 无条件 `start_char += chunk.start_index`
（`methods.py:1477-1479`），而 LLM 路径的偏移默认就是 0 —— **分块场景下会产出指向无关位置的假偏移**。
偏移对了才叫溯源，偏移错了比没有更坏。

### 14. 全仓最成熟的一块是 SSRF 防护，不是图算法

`ingest/ssrf.py`（768 行）：DNS 解析结果 pin 到连接（防 TOCTOU 重绑定）、
逐跳重定向重新校验、跨源时把 `headers` / `session.headers` / `auth` / `session.auth` /
`trust_env`（netrc）**五个凭据来源全部剥离**，`finally` 无条件恢复，共享 session 加锁串行化。

一个「guard」类项目要抄的优先级里，这块排在因果遍历前面。

### 15. 没有断点续跑，失败不回滚

`pipeline/` 全库搜 `checkpoint|resume|save_state|rollback`，只命中 `resume_pipeline`
（仅把状态从 PAUSED 改回 RUNNING）；步骤抛错 → 重试耗尽 → `raise` → 返回 `success=False`，
**已写入外部存储的副作用不回滚**。

这一条对我们的 `5.x` 实验有直接含义：**批量跑实验必须有自己的一层「可重入」设计**，
不能指望任何上游编排器替你续跑。

### 16. 语义层比我们计划的更松——不能拿它当权威

这一条改变了「抄谁」的定位。它的**工程骨架**（报告对象、安全原语单真源、别名索引用 set）
值得抄；它的**语义层**恰恰是我们 4.6 要收紧的地方，照抄等于反着做：

| 项 | 它的做法 | 我方 4.6 该怎么走 |
|---|---|---|
| 谓词词表 | **全开放**：`_resolve_iri` 兜底 `urn:{kind}:{local}`，任何拼错的谓词都能写进去，永不报错 | 封闭词表 + 注册即校验 + 未注册即拒 |
| 实体归一 | 只有 strip + 空白折叠 + Person 才 title + **精确**别名查表；无编辑距离、无阈值、无 blocking | 至少要 blocking 键，否则 10 万条是 O(n²) |
| 单复数 | `_to_singular` 三条正则 + 白名单，且 `analysis` 与 `class` 两份白名单**互相不一致** | 要么上词形表，要么明确不做 |
| 置信度 | `Triplet.confidence` **单个标量**，无证据数、无来源分布、无时间衰减 | 拆成 `{score, evidence_count, sources{}, last_seen}` |
| 来源 | `metadata["source"]` 裸字符串，各后端自己塞（`"blazegraph"` / `"anzo"` / …），无统一常量 | 定常量、集中读写 |
| 校验 | `OntologyValidator.validate` 是空壳（`check_constraint` 恒 True）；`QualityGate` 只出报告，**从不阻断** | schema 违约必须阻断写入，或进死信队列 |

另外三处「静默改数据」，我方都不能有：

- `text_cleaner.remove_special_chars` 只保留 `[a-zA-Z0-9]`，**把中文全删了**（`text_cleaner.py`）；
- `QueryEngine.optimize_query` 用 `" ".join(query.split())` 归一化，**把字面量里的连续空格压掉**
  （`"John  Doe"@en` → `"John Doe"@en`），语义已变（`query_engine.py:327-352`）；
- 同处**自动追加 `LIMIT 1000`**，静默截断结果。
- `date_normalizer` 解析失败返回 `reference_date`——**把「解析不了」伪装成「就是今天」**。

反过来，**它有两件骨架我们必须抄**，而且现在就能用：

1. **`QualityIssue(code, message, severity, element_id, element_type, details)` + `Report(passed, issues, stats, thresholds, threshold_failures)`**（`quality_gate.py:40-95`）。
   这是「校验不抛错、全部结构化报出，由上层决定是否 fail」的最佳形态。我们的 schema 迁移与
   记忆校验直接照这个来：**每条问题带稳定 code + 元素定位 + 严重度**。
2. **`_term_aliases` 的三切分别名生成**（`#` / `/` / `:` 各取局部名，再各加小写版，共 6 个变体）。
   「别名不遗漏」最容易漏的就是这一环，六行覆盖。

### 17. `context/` 里最值钱的 200 行，与最该避开的 6165 行

**最值钱**：`grounded_context_types.EXCLUSION_REASONS` + `_context_dependencies.evaluate_candidate`。
12 个稳定原因码 + **固定判定顺序**（schema → namespace → facts → supports）：

```
missing_annotation / invalid_annotation / wrong_namespace / missing_fact / missing_support /
unknown_artifact / content_mismatch / snapshot_mismatch / invalid_citation /
budget_exceeded / empty_content / duplicate
```

每个候选返回 `Exclusion(object_id, reason)`，**不抛异常、不中断整批、原因可统计**。
固定顺序的价值在于：同一份数据永远给出同一个原因，不会今天报「快照不符」明天报「缺事实」。
我方「无来源条目不注入」正好需要这个形态——**不注入要给理由码，不能只消失**。

另有三件同级别的：

| 件 | 出处 | 为什么值 |
|---|---|---|
| stat 五元组 + 加载后二次比对 | `_graph_cache._revision` | `(dev, ino, size, mtime_ns, ctime_ns)`，检测「文件被原子替换」 |
| 对称差增量失效 | `context_artifact_index._affected_ids` | `_pending ∪ (old ^ new)` 的 fact/support 索引，规则变了只重算受影响项 |
| 原子落盘 | `context_graph.save_to_file` | `mkstemp` + `fsync` + `os.replace`，失败清理临时文件 |

还有一条诊断经验值得单独记：`tiers.TierCalculator` 把 **`1.0` 当作「从未评分」**
（`_DEFAULT_TREAT_AS_MISSING={1.0}`）。「默认满分被当成高可信」是置信度设计里最经典的坑，
它用一行常量解决。

**最该避开**：`context_graph.py` 6165 行，图存储 + 时序 + 决策索引 + Markdown 持久化 + 分析
全在一个类里。代价不是「长」，是**四套派生索引**（`_decisions` / `_decision_index` /
`_entity_index` / `_temporal_index`）必须在 `clear()` / `load_from_file()` / `from_dict()` /
`add_node_attribute()` / `apply_node_markdown()` **五处手工同步**。
我方若要做缓存，用「单一 revision + 惰性重建」，不要多索引手工对齐。

第二处避开：`hybrid_alpha` 直接线性加权两个来源（cosine 与图路径 decay 乘积），**量纲不同未校准**。
多信号融合要么先归一化，要么用 RRF——这也是我方才决定用 RRF 的另一条理由。

第三处：同一个坏时间戳，这里又出现第三种处置——`_normalize_timestamp` 解析失败**回退成
`datetime.now()`**，docstring 自己承认与公开 `state_at()` 的行为不一致。加上前面第 7 条的
「None 当永不过期」与「抛错」，**同一个坏串有三条路径三种结果**。

### 18. 查询面与导出：三处需要先纠正的预期

**（1）`explorer` 不是「查询库」，是一个 HTTP 服务，而且它的前端根本不在仓库里。**

`explorer/__init__.py` 直接 `uvicorn.run`，`app.py` 把 `/` 硬编码指向
`parent.parent/"static"/"index.html"`——**`semantica/static/` 这个目录不存在**。
所以它的 UI 在任何 clone 上都是「Explorer UI not available」，API 照常可用。

这解释了它为什么没有 CLI 查询子命令：**查询能力长在路由上，不在函数上**。
要抄只能抄内核（`session.py` 的 `from_file` / `build_graph_dict` / `get_neighbors` /
`search`，加 `search_index.py` 的三级倒排），裁掉二级扫描与 LRU 后约 120 行。
服务层唯一值得抄的是 `dependencies.py`：`hmac.compare_digest` + 未配 key 返回 **503**、
key 错返回 **401**（分开，不混成一个 401）。

**（2）它说的「LPG 导出」是 Cypher `CREATE` 语句，不是 LPG JSON。**

`export/lpg_exporter.py` 生成的是：

```cypher
CREATE (n0:Type {id:'…', name:'…', …})
MATCH (a {id:'…'}), (b {id:'…'}) CREATE (a)-[r:TYPE {…}]->(b)
```

字段映射（要抄就照这个）：`id` ← `id` | `entity_id` | `node_{idx}`；label ← `type` | `entity_type` |
`"Entity"`；`name` ← `label` | `name` | `text`；**其余键只保留 str/int/float/bool，
dict / list / None 全部丢弃**；边类型**大写 + 空格转下划线**，
`_escape_cypher_string` **只转义 `\` 与 `'`，不处理换行与反引号**。

最后这条是实打实的注入面：一段带换行的记忆内容就能让整条 Cypher 语法出错，或被拼进第二条语句。
我方若要输出图格式，**宁可输出 JSON，不要拼 Cypher**——拼字符串的代价从来不在写的时候。

**（3）它自己的基准与评测，在 CI 里一次都不跑。**

- `ci.yml` 里 grep `eval|benchmark` **零命中**；
- `benchmark.yml` 只有 `workflow_dispatch`，且执行 `python benchmarks/benchmarks_runner.py`——
  **这个路径不存在**（包在 `semantica/benchmarks/`，入口是 `__main__.py`），
  文件注释自己写着「this job already fails on any real invocation」。

也就是说：一个 1.5 万星的项目，它的「性能评测」是**手动跑、且手动的入口也是坏的**。

这对我们 `5.x` 是直接的警告，不是花边：**台账与汇总器如果只靠人跑，结局就是这一条**。
所以 `5.0` 的退出判据里必须有一条「汇总器在 `check` 链里跑，且失败会红」，
否则三个月后它和 `benchmarks_runner.py` 一样——存在、能读、从不执行。

**顺带两条死文件**（`import` 即崩，全仓零调用）：
`visualization/visualization_provenance.py` 与 `export/export_provenance.py`，
都写 `from .visualizer import ...` / `from .exporter import ...`，而这两个模块不存在。
另 `visualization/__init__.py` 的 `__all__` 列了 `D3Visualizer`，**该类在仓库里不存在**——
它用的是 Plotly，不是 D3。

### 19. 去重合并：留痕留到了「哪些实体」，没留到「哪个字段」

`deduplication/` 有一件真做对的事：合并结果把来源写在自己身上——
`metadata.provenance.merged_from`（每条含 `id` / `name` / `source`）+ `merge_count`
（`entity_merger.py:475-518`），另加内存里的 `merge_history`（`MergeOperation` 列表，读时 `.copy()` 防外部改）。

**但粒度只到实体，不到属性。** 你能回答「这条记忆由 A、B、C 合并而来」，
不能回答「`name` 这个值最终来自 B」。`_resolve_property_conflict` 返回的
`{"resolved": True, "value": ..., "resolution": "keep_last"}`（`merge_strategy.py:468-510`）
只记了**规则名**，不记**胜出值的提供者**。

另有一条同型 bug，是「声明好看、实现不符」的又一例：

| 层 | `keep_most_complete` / `keep_highest_confidence` |
|---|---|
| 实体选择 `_select_base_entity:383-400` | **实现了**（按 properties+relationships 数量 / `confidence` 取 max） |
| 属性裁决 `_resolve_property_conflict:468-510` | **没实现**，落进 `else: keep first`，还标 `"resolution": "default"` |

同一个枚举，两个消费者，一个全实现一个半实现。配置写 `keep_highest_confidence` 的人
会以为高置信度值胜出，实际拿到的是**输入序第一个**——而它返回 `resolved: True`，
不报错也不警告。4.6 若要做「合并时按置信度取优」，这条不能照抄。

我方要的是第三层粒度：**值级**。每条记忆属性带 `(value, source_id, recorded_at, confidence)`，
合并时留全部候选 + 选中理由，而不是只留赢家。

## 三、可移植性分级

| 层 | 能不能搬 | 说明 |
|---|---|---|
| 双时态数据模型（`valid_from` / `valid_until` / `recorded_at`） | **能** | 纯字段设计，零依赖 |
| 撤回 vs 擦除的语义分离（`retract` / `purge` / tombstone） | **能** | 本仓库最该抄的一条 |
| 路径衰减 + 最弱一环报告 | **能** | 就是两个循环 |
| ErasureReceipt 的「诚实部分失败报告」 | **能** | 状态枚举 + `complete` 属性，与 4.6 熔断同构 |
| 哈希链 + `verify_chain` | **能，需补 HMAC** | 上游自己承认「能改库的人可以重算链」 |
| 冲突检测的规则表 | **能，但别抄裁决** | 规则可搬，「只返回一个值」的裁决不行 |
| 合并留痕 `merged_from` / `merge_count` | **能，但需下沉一层** | 记到实体不够，要记到字段与值 |
| 字段级溯源（`f"{entity}_{prop}"` 拼主键） | **不能** | 会撞键、无法索引、值藏 JSON |
| DRIFT 检索 / 图原生记忆 | **不能** | 依赖 LLM 生成 facets；离线只剩 `_extractive_facets_fallback` |
| `ReteEngine` 整套 | **不能** | 正则冒充规则引擎，README 示例都跑不通 |
| 真值维护（TM）会话 | **不能** | 603 行 + 禁环禁递归禁非确定性，除非要「可解释撤销推理」 |
| 幂等去重：`_make_activation_key` | **能** | 把 (rule, bindings, facts) 规范化成可哈希 key，副作用只触发一次 |
| 模板变量替换 `substitute_variables` | **能** | 正则 `\?(\w+)` 一次替换，避免 `?x` 误伤 `?xy` |
| 缓存键 `_cache_key` + 深拷贝返回 | **能** | `json.dumps(sort_keys, default=str)` 兜底，返回值深拷贝防篡改 |
| 质量报告结构 `QualityIssue` + `Report` | **能，且优先** | 稳定 code + 元素定位 + 严重度，上层决定 fail |
| 别名三切分 `_term_aliases` | **能** | `#` / `/` / `:` 各取局部名 + 小写，一次覆盖 6 变体 |
| 多值别名索引 `alias -> {types}` | **能** | 用 set 而非单值，命中 >1 自动成为「歧义」 |
| SSRF 防护 `ingest/ssrf.py` | **能** | DNS pin + 逐跳重定向校验 + 剥离 5 个凭据来源 |
| `confidence = None` 表示未知 | **能** | 未知 ≠ 低分，阈值检查恒放行 |
| BM25 打分公式 | **公式能，实现不能** | 只取 `idf` 与分母两项；它自己的分词器对中文恒空 |
| RRF 融合公式 | **公式能，实现要修** | `1/(k+rank)`、`k=60`；`get("id", str(id()))` 兜不住 `id=None` |
| CJK 分词 / 句子边界 | **不能** | 上游零覆盖：`[a-z0-9]+` 分词、`(?<=[.!?])\s+` 切句、`language` 参数是摆设 |
| 谓词开放词表 / 单标量 confidence / 只 warn 不阻断 | **不能，且要反着做** | 见第 16 条 |
| 任何具体代码 | **不能** | 22 个硬依赖，零依赖环境跑不起来 |

## 四、对我方既有论断的更正

| # | 原说法 | 核对结果 | 处置 |
|---|---|---|---|
| 1 | 「一个依赖都不引」 | 上游 22 个硬依赖；不引的只是图数据库 | 改成「我方不新增依赖」，删掉对上游的表述 |
| 2 | 可信度 `strength = confidence × 系数 × 1/(1+0.1×跳数)` | 该函数**只被测试调用**，生产未用 | 改抄「边权连乘 + 最弱一环」 |
| 3 | 「七个遍历操作」 | `CausalChainAnalyzer` 有 **9 个**公开遍历方法 | 改数字 |
| 4 | 「`inf` 边的 `v` 直接当 confidence」 | 800 条里有 **2 条 `v > 1`**（max 1.261） | 必须先钳位，否则衰减不单调 |
| 5 | 「`--as-of` 只算该时刻前记录过的边」 | 我方边的字段只有 `s/t/w/k/v`，**没有任何时间字段**（节点有 `f`/`l`，边没有） | 要么改 `brain` 构建侧记 `recorded_at`，要么这条做不了 |

第 5 条最要紧：它不是「加个开关」，是**上游数据结构缺一列**。写成查询功能会低估工作量。

## 五、没读的部分

8 个分区 **全部回齐**（`context` / `provenance+conflicts+change_management` /
`kg+graph_store` / `reasoning+core+utils+llms` / `normalize+ontology+triplet_store` /
`explorer+visualization+export+evals+benchmarks` / `ingest+parse+semantic_extract+pipeline+seed+mcp_server` /
`vector_store+embeddings+split+deduplication`）。

最后回来的那份（检索四子系统）结论最难信，所以**关键几条我逐条回原文复核过**，
不是照抄报告：`hybrid_search.py` 的 `search()` / `SearchRanker` / `multi_source_search` 三段全文，
`benchmarks/text.py` 全文 109 行，`split/methods.py:424-427` 与 `semantic_chunker.py:72,314`，
`merge_strategy.py:354-510`，`entity_merger.py:475-522`。第 10 条与第 19 条的每个行号都可回原文对。

分区内部仍有如实声明的缺口：`agent_memory.py` 的 1680–2400（Markdown 导入导出）、
`agent_context.py` 的 960–2615、`drift_search.py` 的 620–1110 只读了签名级；
`export/` 的 9 个导出器只读了骨架与分派分支（约 4300 行里的 850 行）。
去重那边我只读了**合并**（`merge_strategy` / `entity_merger` 接线），
`duplicate_detector` / `similarity_calculator` / `cluster_builder` 只读了签名与阈值常量，
**没读打分实现**——所以第 19 条只对合并留痕负责，不对「它判重的准确率」负责。

这些缺口不影响本文结论（结论只落在已读段落），但要做对应改动时需重读。
