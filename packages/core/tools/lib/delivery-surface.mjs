/**
 * 交付面审计（2026-12-05）
 *
 * 两个只在「装出来的包」上才成立的缺陷，各自都真发出去过：
 *   ① **机器相关绝对路径**——3.5.4 的 `risk.mjs` 写着 `HF_HOME || 'E:\venvs\hf-cache'`，
 *      开发机的盘符结构随包发给了所有人；本机跑得通，别人拿到的是一个指向虚空的环境变量。
 *   ② **包内文档死链**——`ARCH-MAP.md` 链到 `VERSION-PLAN.md` 这类不随包的规划文档，
 *      仓库里点得开，客户装完点开是 404。
 *
 * 判据只在 `files` 白名单展开后的文件集上跑，问的就是「客户手里那份」。
 * 注释里的历史说明不算：`.mjs` 里写着「原来写死 `E:\venvs\hf-cache`」是在记录教训，
 * 不是行为——按行首判注释，比写一个能认出正则字面量的词法器便宜得多，也不会因为
 * 一个引号判错就把整份文件当成字符串。文档（`.md`）不扫路径：那是散文，扫了只会逼人改历史。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'

/** 代码类文件才扫路径；文档只查链接。 */
const CODE_EXT = new Set(['.mjs', '.js', '.cjs', '.py'])
const SCAN_EXT = new Set([...CODE_EXT, '.json', '.yml', '.yaml'])
const MAX_BYTES = 1024 * 1024

/** 系统根不是「开发机私有目录」：产品文案里举 `C:\Windows` 的例子是合法的。 */
const SYSTEM_ROOTS = /^[A-Za-z]:[\\/](Windows|WINDOWS|Program Files|Program Files \(x86\))\b/
const DEV_PATH =
  /\b[A-Za-z]:[\\/][^\s'"`)]{2,}|\/Users\/[A-Za-z0-9._-]+|\/home\/[A-Za-z0-9._-]+/g

/** `files` 白名单展开成实际文件清单（相对包根，POSIX 分隔符）。 */
function shippedFiles(root, entries) {
  const out = new Set(['package.json'])
  const walk = (abs, rel) => {
    let st
    try {
      st = statSync(abs)
    } catch {
      return
    }
    if (st.isDirectory()) {
      for (const name of readdirSync(abs)) {
        if (name === 'node_modules' || name === '.git') continue
        walk(join(abs, name), `${rel}/${name}`)
      }
      return
    }
    if (st.size <= MAX_BYTES) out.add(rel)
  }
  for (const entry of entries || []) {
    const clean = String(entry).replace(/^\.\//, '').replace(/\/$/, '')
    walk(join(root, ...clean.split('/')), clean)
  }
  return [...out].sort()
}

/** 这一处命中是不是在注释里：看它所在行、命中之前那段前缀。 */
function inComment(text, index) {
  const start = text.lastIndexOf('\n', index) + 1
  const head = text.slice(start, index).trimStart()
  return head.startsWith('//') || head.startsWith('*') || head.startsWith('#') || head.startsWith('/*')
}

/** ① 代码里的机器相关路径（注释不算，系统根不算）。 */
function auditDevPaths(root, files) {
  const hits = []
  for (const rel of files) {
    const ext = rel.slice(rel.lastIndexOf('.'))
    if (!SCAN_EXT.has(ext)) continue
    let text = ''
    try {
      text = readFileSync(join(root, ...rel.split('/')), 'utf8')
    } catch {
      continue
    }
    for (const m of text.matchAll(DEV_PATH)) {
      if (inComment(text, m.index)) continue
      // 源码里的 `C:\\Windows` 是转义写法，判系统根前先还原成运行时形态。
      if (SYSTEM_ROOTS.test(m[0].replace(/\\\\/g, '\\'))) continue
      hits.push({ rule: 'surface-dev-path', detail: `${rel}: ${m[0]}（开发机路径随包发出，别人拿到是空的）` })
    }
  }
  return hits
}

/** ② 包内 markdown 的相对链接必须落在包内——客户点开不能是 404。 */
function auditMdLinks(root, files) {
  const have = new Set(files)
  const hits = []
  for (const rel of files.filter((f) => f.endsWith('.md'))) {
    let text = ''
    try {
      text = readFileSync(join(root, ...rel.split('/')), 'utf8')
    } catch {
      continue
    }
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      let target = m[1]
      if (/^(https?:|mailto:|#)/.test(target)) continue
      target = target.split('#')[0]
      if (!target) continue
      const abs = posix.normalize(posix.join(posix.dirname(rel), target))
      if (abs.startsWith('..')) {
        hits.push({ rule: 'surface-dead-link', detail: `${rel} → ${target}（出包，客户点开是 404）` })
        continue
      }
      const ok = have.has(abs) || [...have].some((p) => p.startsWith(`${abs}/`))
      if (!ok) hits.push({ rule: 'surface-dead-link', detail: `${rel} → ${target}（不在包里）` })
    }
  }
  return hits
}

/**
 * 跑完两项，返回 findings（空数组即通过）。
 * @param {string} root 包根（`packages/core` 或解包目录）
 * @param {{files?: string[]}} pkg 包清单；`files` 缺省时按 npm 默认（全部文件）
 */
export function auditDeliverySurface(root, pkg) {
  const files = shippedFiles(root, pkg.files)
  return [...auditDevPaths(root, files), ...auditMdLinks(root, files)]
}
