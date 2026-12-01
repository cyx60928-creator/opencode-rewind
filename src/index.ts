/**
 * rewind — 不依赖 Git 的检查点回滚插件（OpenCode V2 插件 API）
 *
 * 行为：
 *  - 每次你提交普通提示词（非 / 命令）前，把当前工作目录完整快照到
 *    .opencode/rewind/snapshots/<id>/
 *  - 记录到 .opencode/rewind/history.json，最多保留 20 个
 *  - 提供工具 rewind_list / rewind_restore
 *  - 提供命令 /rewind（由 agent 调用工具完成交互）
 *
 * 安全设计：
 *  - 恢复前会自动再拍一个 pre-restore 快照，误操作还能再回滚
 *  - 跳过 .git / node_modules / .opencode 等大目录，单文件 >50MB 跳过
 *  - 文件数超过上限则跳过本次快照并记录原因，避免拖慢编辑器
 */

import { Plugin } from "@opencode/plugin"
import { promises as fs } from "node:fs"
import * as path from "node:path"

const REwind_DIR = ".opencode/rewind"
const SNAP_ROOT = ".opencode/rewind/snapshots"
const HISTORY_FILE = ".opencode/rewind/history.json"

const MAX_ENTRIES = 20
const MAX_FILES = 5000
const MAX_FILE_BYTES = 50 * 1024 * 1024

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".opencode",
  ".cache",
  "dist",
  "build",
  ".next",
  "coverage",
  "tmp",
  "logs",
  ".turbo",
  "out",
  ".parcel-cache",
  ".vite",
  ".idea",
  ".vscode",
])

type Entry = {
  id: string
  index: number
  ts: number
  prompt: string
  dir: string
  files: number
  note?: string
}

let queue: Promise<unknown> = Promise.resolve()

function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => {})
  return run
}

function newId(): string {
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6)
}

function displayTime(ts: number): string {
  return new Date(ts).toLocaleString()
}

function short(text: string, n = 50): string {
  const t = text.replace(/\s+/g, " ").trim()
  return t.length > n ? t.slice(0, n) + "…" : t
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

async function readHistory(root: string): Promise<Entry[]> {
  try {
    const raw = await fs.readFile(path.join(root, HISTORY_FILE), "utf-8")
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const out: Entry[] = []
    for (const e of parsed) {
      if (e && typeof e.dir === "string" && (await exists(path.join(root, e.dir)))) out.push(e)
    }
    out.forEach((e, i) => (e.index = i + 1))
    return out
  } catch {
    return []
  }
}

async function writeHistory(root: string, entries: Entry[]): Promise<void> {
  const file = path.join(root, HISTORY_FILE)
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = file + ".tmp"
  await fs.writeFile(tmp, JSON.stringify(entries, null, 2), "utf-8")
  await fs.rename(tmp, file)
}

/** 列出可快照的文件（相对路径），超过上限则返回 null */
async function collect(root: string): Promise<string[] | null> {
  const out: string[] = []
  async function walk(dir: string): Promise<boolean> {
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return true
    }
    for (const e of entries) {
      if (out.length > MAX_FILES) return false
      const full = path.join(dir, e.name)
      if (e.isSymbolicLink()) continue
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue
        if (!(await walk(full))) return false
        continue
      }
      if (!e.isFile()) continue
      try {
        const st = await fs.stat(full)
        if (st.size > MAX_FILE_BYTES) continue
      } catch {
        continue
      }
      out.push(path.relative(root, full))
    }
    return true
  }
  const ok = await walk(root)
  return ok ? out : null
}

async function copyFile(root: string, rel: string, destRoot: string): Promise<void> {
  const dest = path.join(destRoot, rel)
  await fs.mkdir(path.dirname(dest), { recursive: true })
  await fs.copyFile(path.join(root, rel), dest)
}

async function createSnapshot(
  root: string,
  prompt: string,
  entries: Entry[],
  tag?: string,
): Promise<Entry | null> {
  const files = await collect(root)
  const id = (tag ? tag + "-" : "") + newId()
  if (!files) {
    const entry: Entry = {
      id,
      index: entries.length + 1,
      ts: Date.now(),
      prompt,
      dir: "",
      files: 0,
      note: `跳过：文件数超过 ${MAX_FILES}`,
    }
    entries.push(entry)
    return entry
  }
  const relDir = path.join(SNAP_ROOT, id)
  const absDir = path.join(root, relDir)
  await fs.mkdir(absDir, { recursive: true })
  for (const rel of files) {
    try {
      await copyFile(root, rel, absDir)
    } catch {}
  }
  const entry: Entry = { id, index: entries.length + 1, ts: Date.now(), prompt, dir: relDir, files: files.length }
  entries.push(entry)
  return entry
}

async function prune(root: string, entries: Entry[]): Promise<void> {
  while (entries.length > MAX_ENTRIES) {
    const removed = entries.shift()
    if (removed?.dir) {
      await fs.rm(path.join(root, removed.dir), { recursive: true, force: true }).catch(() => {})
    }
  }
  entries.forEach((e, i) => (e.index = i + 1))
}

async function restoreSnapshot(root: string, entry: Entry): Promise<string> {
  if (!entry.dir) return `检查点 [${entry.index}] 没有文件快照（${entry.note ?? "无快照"}），无法恢复文件`
  const snapAbs = path.join(root, entry.dir)
  if (!(await exists(snapAbs))) return `快照目录丢失：${entry.dir}`

  const snapshotFiles = await collect(snapAbs)
  if (!snapshotFiles) return "快照文件数异常，已中止恢复"
  const currentFiles = (await collect(root)) ?? []
  const keep = new Set(snapshotFiles)

  let removed = 0
  const touchedDirs = new Set<string>()
  for (const rel of currentFiles) {
    if (keep.has(rel)) continue
    try {
      await fs.rm(path.join(root, rel), { force: true })
      removed++
      touchedDirs.add(path.dirname(rel))
    } catch {}
  }
  // 清理因此变空的目录（由深到浅，不越过项目根目录）
  const dirs = [...touchedDirs].sort((a, b) => b.split(path.sep).length - a.split(path.sep).length)
  for (const rel of dirs) {
    let cur = rel
    while (cur && cur !== "." && cur !== path.sep) {
      try {
        const abs = path.join(root, cur)
        const left = await fs.readdir(abs)
        if (left.length > 0) break
        await fs.rmdir(abs)
      } catch {
        break
      }
      cur = path.dirname(cur)
    }
  }

  let restored = 0
  for (const rel of snapshotFiles) {
    try {
      await copyFile(snapAbs, rel, root)
      restored++
    } catch {}
  }
  return `已恢复 [${entry.index}] ${displayTime(entry.ts)} "…${short(entry.prompt, 30)}"：写入 ${restored} 个文件，删除 ${removed} 个新增文件`
}

export default Plugin.define({
  id: "rewind",
  async setup(ctx) {
    const root = ctx.location.directory
    let entries: Entry[] = await readHistory(root)

    // —— 每次用户提示词前快照 ——
    await ctx.session.hook("prompt", async (event: any) => {
      const text: string = (event?.prompt?.text ?? "").toString().trim()
      if (!text) return
      if (text.startsWith("/")) return
      if (text.startsWith("[rewind]")) return
      try {
        await serial(async () => {
          entries = await readHistory(root)
          const entry = await createSnapshot(root, text, entries)
          if (entry) {
            await prune(root, entries)
            await writeHistory(root, entries)
          }
        })
      } catch (err) {
        console.error("[rewind] snapshot failed:", err)
      }
    })

    // —— 工具 ——
    await ctx.tool.transform((editor: any) => {
      editor.add({
        name: "rewind_list",
        description: "列出当前项目最近的回滚检查点（提示词快照），用于 /rewind 回滚",
        input: { type: "object", properties: {}, additionalProperties: false },
        async execute() {
          entries = await readHistory(root)
          if (entries.length === 0) return { content: "暂无检查点" }
          const lines = [...entries]
            .reverse()
            .slice(0, 10)
            .map(
              (e) =>
                `${e.index}. [${displayTime(e.ts)}] "${short(e.prompt, 60)}" — ${e.dir ? `${e.files} 个文件` : e.note ?? "无文件快照"}`,
            )
          return { content: lines.join("\n") }
        },
      })

      editor.add({
        name: "rewind_restore",
        description: "把项目文件恢复到指定检查点（恢复前会自动再拍一个 pre-restore 快照）",
        input: {
          type: "object",
          properties: {
            steps: { type: "number", description: "检查点编号，见 rewind_list" },
          },
          required: ["steps"],
          additionalProperties: false,
        },
        async execute(input: any) {
          const idx = Number(input?.steps)
          if (!Number.isFinite(idx)) return { content: "steps 必须是数字" }
          return serial(async () => {
            entries = await readHistory(root)
            const target = entries.find((e) => e.index === idx)
            if (!target) return { content: `检查点 ${idx} 不存在，请先调用 rewind_list` }
            const guard = await createSnapshot(root, `pre-restore before [${idx}]`, entries, "pre-restore")
            if (guard) await prune(root, entries)
            const message = await restoreSnapshot(root, target)
            await writeHistory(root, entries)
            return { content: message }
          })
        },
      })
    })

    // —— /rewind 命令 ——
    await ctx.command.transform((editor: any) => {
      editor.add({
        name: "rewind",
        description: "回滚到某个检查点（不依赖 Git）",
        execute: async ({ sessionID, delivery }: any) => {
          await ctx.session.prompt({
            sessionID,
            delivery,
            text: "[rewind] 用户想回滚。请依次执行：1) 调用 rewind_list 列出检查点；2) 用 question 工具让用户选择要恢复的编号并确认（提醒会删除该检查点之后新建的文件）；3) 调用 rewind_restore 恢复；4) 简要汇报结果。不要做其他改动，不要运行 shell 命令。",
          })
        },
      })
    })
  },
})
