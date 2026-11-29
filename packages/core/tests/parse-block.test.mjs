// 积木文件名解析（2026-10-31 建 / 2026-11-29 随 library-index 降级改名）
// 两条被测物：`parseBlock` 认不认得出分级/来源；`diffKeys` 能不能报漂移。
//
// 原来的 `diffIndex` 随 `library-index.mjs` 一起退役：漂移比对早已统一到
// `lib/index-io.mjs` 的 `diffKeys`，`knowledge.mjs --check` 走的就是它。
// 改测那个真函数，比测一层包装更实在——包装没了，覆盖还在。
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBlock } from "../tools/lib/parse-block.mjs";
import { diffKeys } from "../tools/lib/index-io.mjs";

test("解析：分级结论与「主题-来源」两种写法都要认出来", () => {
  assert.deepEqual(parseBlock("B001-s-级-改改措辞就能进-rules-注入前缀.md", 900), {
    id: "B001",
    file: "B001-s-级-改改措辞就能进-rules-注入前缀.md",
    grade: "s",
    topic: "改改措辞就能进-rules-注入前缀",
    source: null,
    chars: 900,
  });
  const themed = parseBlock("B006-核心机制-anthropic.md", 1200);
  assert.equal(themed.topic, "核心机制");
  assert.equal(themed.source, "anthropic");
  assert.equal(themed.grade, null);
});

test("零漂移判据：少一块、改一个字都必须报", () => {
  // 用 knowledge.mjs 的键形，NS 前缀就是它防「源文件与积木都叫 B001」的那一层。
  const key = (e) => `${e.ns}:${e.id}:${e.path}:${e.chars}`;
  const before = { entries: [{ ns: "block", id: "B001", path: "a.md", chars: 10 }] };
  assert.deepEqual(diffKeys(before, before, key, "entries"), { missing: [], extra: [] });
  const edited = { entries: [{ ns: "block", id: "B001", path: "a.md", chars: 11 }] };
  assert.equal(diffKeys(before, edited, key, "entries").missing.length, 1);
  assert.equal(diffKeys(before, { entries: [] }, key, "entries").missing.length, 1);
});
