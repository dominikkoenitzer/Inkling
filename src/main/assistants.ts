/**
 * One-click setup of Inkling's MCP server in the assistant apps on this computer. Each app
 * keeps a JSON file with an "mcpServers" list; connecting adds one entry there and leaves
 * everything else in the file exactly as it was. No Electron here, so tests point it at a
 * folder of their own.
 */
import fs from 'fs'
import os from 'os'
import { dirname, join } from 'path'
import type { AssistantId, AssistantStatus } from '@shared/types'

export type { AssistantId, AssistantStatus }

/** How an assistant starts Inkling's server. */
export interface Launch {
  command: string
  args: string[]
  env?: Record<string, string>
}

/** Where to look. Tests set `home` to a temporary folder and everything else follows from it. */
export interface Places {
  home: string
  appData: string
  localAppData: string
  platform: NodeJS.Platform
  /** Set when the terminal assistant keeps its files somewhere else than the home folder. */
  cliConfigDir?: string
}

type AssistantState = AssistantStatus['state']

const KEY = 'inkling'

/** The places of this computer, or of a stand-in home folder. */
export function placesFor(home?: string): Places {
  if (home) {
    return { home, appData: join(home, 'AppData', 'Roaming'), localAppData: join(home, 'AppData', 'Local'), platform: process.platform }
  }
  const h = os.homedir()
  return {
    home: h,
    appData: process.env['APPDATA'] || join(h, 'AppData', 'Roaming'),
    localAppData: process.env['LOCALAPPDATA'] || join(h, 'AppData', 'Local'),
    platform: process.platform,
    cliConfigDir: process.env['CLAUDE_CONFIG_DIR'] || undefined
  }
}

/** The desktop app's settings folder. The Store build on Windows keeps it inside its package. */
function desktopDir(p: Places): string {
  if (p.platform === 'darwin') return join(p.home, 'Library', 'Application Support', 'Claude')
  if (p.platform !== 'win32') return join(p.home, '.config', 'Claude')
  const packages = join(p.localAppData, 'Packages')
  try {
    for (const name of fs.readdirSync(packages)) {
      if (!name.startsWith('Claude_')) continue
      const dir = join(packages, name, 'LocalCache', 'Roaming', 'Claude')
      if (fs.existsSync(dir)) return dir
    }
  } catch {
    // no Packages folder
  }
  return join(p.appData, 'Claude')
}

interface Target {
  id: AssistantId
  name: string
  file: string
  installed: boolean
  entry: (l: Launch) => Record<string, unknown>
}

function targets(p: Places): Target[] {
  const desktop = desktopDir(p)
  const cliFile = join(p.cliConfigDir ?? p.home, '.claude.json')
  return [
    {
      id: 'desktop',
      name: 'Desktop assistant',
      file: join(desktop, 'claude_desktop_config.json'),
      installed: fs.existsSync(desktop),
      entry: (l) => ({ command: l.command, args: l.args, ...(l.env ? { env: l.env } : {}) })
    },
    {
      id: 'terminal',
      name: 'Terminal assistant',
      file: cliFile,
      // The terminal assistant writes this file on its first run.
      installed: fs.existsSync(cliFile),
      entry: (l) => ({ type: 'stdio', command: l.command, args: l.args, env: l.env ?? {} })
    }
  ]
}

/** The setup any MCP client takes, for "Copy setup". */
export function setupJson(l: Launch): string {
  return JSON.stringify({ mcpServers: { [KEY]: { command: l.command, args: l.args, ...(l.env ? { env: l.env } : {}) } } }, null, 2)
}

type Json = Record<string, unknown>

const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)

/** The file's JSON, its text without a BOM, and how it was laid out. Missing or empty reads as {}. Throws on anything else. */
function readJson(file: string): { data: Json; text: string; bom: boolean; indent: string | number; newline: boolean; exists: boolean } {
  if (!fs.existsSync(file)) return { data: {}, text: '', bom: false, indent: 2, newline: true, exists: false }
  const raw = fs.readFileSync(file, 'utf8')
  const bom = raw.startsWith('\uFEFF')
  const text = bom ? raw.slice(1) : raw
  const data: unknown = text.trim() ? JSON.parse(text) : {}
  if (!isObject(data)) throw new Error('not a JSON object')
  const lead = /\n([ \t]+)"/.exec(text)?.[1]
  const indent = !lead ? 2 : lead.startsWith('\t') ? '\t' : lead.length
  return { data, text, bom, indent, newline: text.endsWith('\n') || !text.trim(), exists: true }
}

// The edits below work on the file's text, so every byte outside Inkling's entry stays as it was.
// They only run on text JSON.parse has already taken.

/** Where one member of a JSON object stands in the text. */
interface Member {
  key: string
  start: number
  keyEnd: number
  valueStart: number
  valueEnd: number
}

/** Where a JSON object stands in the text: its braces and its members. */
interface Span {
  open: number
  close: number
  members: Member[]
}

interface Layout {
  unit: string
  nl: string
}

const skipSpace = (text: string, i: number): number => {
  while (i < text.length && ' \t\r\n'.includes(text[i])) i++
  return i
}

function skipString(text: string, i: number): number {
  for (let end = text.indexOf('"', i + 1); ; end = text.indexOf('"', end + 1)) {
    let slashes = 0
    while (text[end - 1 - slashes] === '\\') slashes++
    if (slashes % 2 === 0) return end + 1
  }
}

// A string, or a bracket outside strings; lets a list or object be skipped without a step per character.
const TOKENS = /"[^"\\]*(?:\\.[^"\\]*)*"|[[\]{}]/g

function skipValue(text: string, i: number): number {
  if (text[i] === '"') return skipString(text, i)
  if (text[i] === '{' || text[i] === '[') {
    let depth = 0
    TOKENS.lastIndex = i
    for (let m = TOKENS.exec(text); m; m = TOKENS.exec(text)) {
      if (m[0] === '{' || m[0] === '[') depth++
      else if ((m[0] === '}' || m[0] === ']') && --depth === 0) return TOKENS.lastIndex
    }
    return text.length
  }
  while (i < text.length && !',]} \t\r\n'.includes(text[i])) i++
  return i
}

function objectAt(text: string, open: number): Span {
  const members: Member[] = []
  let i = skipSpace(text, open + 1)
  while (text[i] !== '}') {
    const keyEnd = skipString(text, i)
    const valueStart = skipSpace(text, skipSpace(text, keyEnd) + 1)
    const valueEnd = skipValue(text, valueStart)
    members.push({ key: JSON.parse(text.slice(i, keyEnd)) as string, start: i, keyEnd, valueStart, valueEnd })
    i = skipSpace(text, valueEnd)
    if (text[i] === ',') i = skipSpace(text, i + 1)
  }
  return { open, close: i, members }
}

/** The member JSON.parse reads for `key`: the last one of that name. */
const memberOf = (span: Span, key: string): Member | undefined => span.members.filter((m) => m.key === key).pop()

/** The white space the line holding position `i` starts with. */
function indentAt(text: string, i: number): string {
  const start = text.lastIndexOf('\n', i - 1) + 1
  return /^[ \t]*/.exec(text.slice(start))?.[0] ?? ''
}

const render = (value: unknown, indent: string, layout: Layout | null): string =>
  layout ? JSON.stringify(value, null, layout.unit).split('\n').join(layout.nl + indent) : JSON.stringify(value)

/** Sets `key` in the object at `span` to `value`: its value text is replaced, or one member is added after the last. */
function setMember(text: string, span: Span, key: string, value: unknown, layout: Layout): string {
  const found = memberOf(span, key)
  // A value that already holds what it should keeps its text.
  if (found && JSON.stringify(JSON.parse(text.slice(found.valueStart, found.valueEnd))) === JSON.stringify(value)) return text
  if (found) {
    const multi = text.slice(found.valueStart, found.valueEnd).includes('\n')
    return text.slice(0, found.valueStart) + render(value, indentAt(text, found.start), multi ? layout : null) + text.slice(found.valueEnd)
  }
  const last = span.members[span.members.length - 1]
  if (last) {
    let gapStart = last.start
    while (' \t\r\n'.includes(text[gapStart - 1])) gapStart--
    const gap = text.slice(gapStart, last.start)
    const member = JSON.stringify(key) + text.slice(last.keyEnd, last.valueStart) + render(value, indentAt(text, last.start), gap.includes('\n') ? layout : null)
    return text.slice(0, last.valueEnd) + ',' + gap + member + text.slice(last.valueEnd)
  }
  // An empty object: laid out on lines like the rest of the file, or on one line in a file that is one line.
  if (span.open !== skipSpace(text, 0) && !text.trim().includes('\n')) return text.slice(0, span.open + 1) + `${JSON.stringify(key)}:${JSON.stringify(value)}` + text.slice(span.close)
  const outer = indentAt(text, span.open)
  const inner = outer + layout.unit
  const member = `${JSON.stringify(key)}: ${render(value, inner, layout)}`
  return text.slice(0, span.open + 1) + layout.nl + inner + member + layout.nl + outer + text.slice(span.close)
}

/** Takes `key` out of the object at `span`, with the comma and the white space that came with it. */
function removeMember(text: string, span: Span, key: string): string {
  const found = memberOf(span, key)
  if (!found) return text
  const at = span.members.indexOf(found)
  if (span.members.length === 1) return text.slice(0, span.open + 1) + text.slice(span.close)
  if (at === span.members.length - 1) return text.slice(0, span.members[at - 1].valueEnd) + text.slice(found.valueEnd)
  return text.slice(0, found.start) + text.slice(span.members[at + 1].start)
}

/** Whether an entry starts Inkling's server: this copy's command, or a program file named Inkling, with --mcp. */
function startsInkling(value: unknown, l: Launch): boolean {
  if (!isObject(value) || typeof value.command !== 'string' || !Array.isArray(value.args) || !value.args.includes('--mcp')) return false
  const file = value.command.split(/[\\/]/).pop() ?? ''
  return value.command === l.command || /^inkling(\.exe)?$/i.test(file) || /^inkling.*\.appimage$/i.test(file)
}

/** Inkling's key in a server list: an entry that starts Inkling, under its own name first. Another program's entry is never ours. */
function findKey(servers: Json, l: Launch): string | null {
  if (startsInkling(servers[KEY], l)) return KEY
  return Object.keys(servers).find((key) => startsInkling(servers[key], l)) ?? null
}

/** Inkling's own variables in an entry's env; any other a person added is theirs. */
const ownEnv = (env: unknown): string =>
  JSON.stringify(Object.entries(isObject(env) ? env : {}).filter(([k]) => k.startsWith('INKLING_')).sort())

const sameLaunch = (value: unknown, l: Launch): boolean =>
  isObject(value) && value.command === l.command && JSON.stringify(value.args) === JSON.stringify(l.args) && ownEnv(value.env) === ownEnv(l.env)

function stateOf(t: Target, l: Launch): AssistantState {
  if (!t.installed) return 'missing'
  let data: Json
  try {
    data = readJson(t.file).data
  } catch {
    return 'unreadable'
  }
  // A list in a shape Inkling does not know is not Inkling's to replace.
  if (data.mcpServers !== undefined && !isObject(data.mcpServers)) return 'unreadable'
  const servers = isObject(data.mcpServers) ? data.mcpServers : {}
  const key = findKey(servers, l)
  if (key === null) return 'off'
  return sameLaunch(servers[key], l) ? 'on' : 'stale'
}

export function assistantStatus(p: Places, l: Launch): AssistantStatus[] {
  return targets(p).map((t) => ({ id: t.id, name: t.name, state: stateOf(t, l), file: t.file }))
}

const WRITE_FAILED = "Could not write the assistant's settings file."
const TAKEN = 'The assistant already has another server called inkling, so the file was left alone.'
const ODD_LIST = "The assistant's server list is not in a form Inkling knows, so the file was left alone."

/**
 * Rewrites a JSON file through `change`, which gets its text and returns the new text. The
 * original is copied next to it while the new one is written and checked, put back if anything
 * fails, and removed afterwards.
 */
function rewrite(path: string, change: (text: string, data: Json, layout: Layout) => string): void {
  // A settings file that is a link is written where the link points, so the link stays.
  let file = path
  try {
    if (fs.lstatSync(path).isSymbolicLink() && fs.existsSync(path)) file = fs.realpathSync(path)
  } catch {
    // not there yet
  }
  let current: ReturnType<typeof readJson>
  try {
    current = readJson(file)
  } catch {
    throw new Error("The assistant's settings file is not valid JSON, so it was left alone. Fix it, or use Copy setup and add Inkling by hand.")
  }
  const layout = {
    unit: typeof current.indent === 'number' ? ' '.repeat(current.indent) : current.indent,
    nl: current.text.includes('\r\n') ? '\r\n' : '\n'
  }
  const empty = !current.text.trim()
  const base = empty ? '{}' : current.text
  const changed = change(base, current.data, layout)
  if (current.exists && changed === base) return
  const text = (current.bom ? '\uFEFF' : '') + changed + (empty && current.newline ? layout.nl : '')

  const copy = `${file}.inkling-backup`
  const temp = `${file}.inkling-tmp`
  let mode = 0o600
  try {
    if (current.exists) {
      mode = fs.statSync(file).mode & 0o777
      fs.copyFileSync(file, copy)
    } else fs.mkdirSync(dirname(file), { recursive: true })
  } catch (err) {
    throw new Error(WRITE_FAILED, { cause: err })
  }
  try {
    fs.writeFileSync(temp, text, { mode })
    try {
      fs.renameSync(temp, file)
    } catch {
      // Another program has the file open: write it in place, the copy still covers us.
      fs.writeFileSync(file, text)
    }
    JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch (err) {
    try {
      if (current.exists) fs.copyFileSync(copy, file)
      else fs.rmSync(file, { force: true })
    } catch {
      // a file another program holds; the write's own error is the one kept
    }
    throw new Error(WRITE_FAILED, { cause: err })
  } finally {
    for (const f of current.exists ? [temp, copy] : [temp]) {
      try {
        fs.rmSync(f, { force: true })
      } catch {
        // not ours to remove (a folder of that name)
      }
    }
  }
}

function target(p: Places, id: AssistantId): Target {
  const t = targets(p).find((x) => x.id === id)
  if (!t) throw new Error(`unknown assistant: ${String(id)}`)
  if (!t.installed) throw new Error(`The ${t.name.toLowerCase()} is not on this computer.`)
  return t
}

/** Adds Inkling to the assistant's list, or points an old entry at this copy. */
export function connectAssistant(p: Places, id: AssistantId, l: Launch): AssistantStatus[] {
  const t = target(p, id)
  rewrite(t.file, (text, data, layout) => {
    if (data.mcpServers !== undefined && !isObject(data.mcpServers)) throw new Error(ODD_LIST)
    const top = objectAt(text, skipSpace(text, 0))
    if (!isObject(data.mcpServers)) return setMember(text, top, 'mcpServers', { [KEY]: t.entry(l) }, layout)
    const servers = data.mcpServers
    const key = findKey(servers, l)
    if (key === null && KEY in servers) throw new Error(TAKEN)
    const old = key === null ? undefined : servers[key]
    // Every edit below falls inside the list, so where the list starts stays put.
    const start = (memberOf(top, 'mcpServers') as Member).valueStart
    const list = (s: string): Span => objectAt(s, start)
    if (key === null || !isObject(old)) return setMember(text, list(text), key ?? KEY, t.entry(l), layout)
    // Inkling's own entry: only what starts Inkling changes, and what a person added to it stays.
    const entry = (s: string): Span => objectAt(s, (memberOf(list(s), key) as Member).valueStart)
    const { env: _env, ...fields } = t.entry(l)
    for (const [field, value] of Object.entries(fields)) text = setMember(text, entry(text), field, value, layout)
    const want = l.env ?? {}
    if (!isObject(old.env)) return Object.keys(want).length ? setMember(text, entry(text), 'env', want, layout) : text
    const envAt = (s: string): Span => objectAt(s, (memberOf(entry(s), 'env') as Member).valueStart)
    for (const k of Object.keys(old.env)) if (k.startsWith('INKLING_') && !(k in want)) text = removeMember(text, envAt(text), k)
    for (const [k, v] of Object.entries(want)) text = setMember(text, envAt(text), k, v, layout)
    return text
  })
  return assistantStatus(p, l)
}

/** Takes Inkling out of the assistant's list; every other server stays. */
export function disconnectAssistant(p: Places, id: AssistantId, l: Launch): AssistantStatus[] {
  const t = target(p, id)
  rewrite(t.file, (text, data) => {
    if (!isObject(data.mcpServers)) return text
    const key = findKey(data.mcpServers, l)
    if (key === null) return text
    const top = objectAt(text, skipSpace(text, 0))
    // A list that only ever held Inkling goes too, so the file is as it was before Connect.
    if (Object.keys(data.mcpServers).length === 1) return removeMember(text, top, 'mcpServers')
    const list = memberOf(top, 'mcpServers') as Member
    return removeMember(text, objectAt(text, list.valueStart), key)
  })
  return assistantStatus(p, l)
}
