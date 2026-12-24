import { app, clipboard, ipcMain, BrowserWindow, dialog, nativeTheme } from 'electron'
import fs from 'fs'
import { dirname, join } from 'path'
import { randomBytes } from 'crypto'
import * as repos from './repos'
import { assistantStatus, connectAssistant, disconnectAssistant, placesFor, setupJson, type AssistantId, type Launch } from './assistants'
import { dropEdit, holdEdit, noteLive, noteRead, noteRemovedHere, noteSaved, noteStamped, windowGone } from './heldEdits'
import { CHROME, TITLEBAR_HEIGHT, themeOf } from './window'
import { RATINGS } from '@shared/fsrs'
import type { NoteBase, ReviewGrade } from '@shared/types'

/**
 * Writes a file through a hidden copy beside it, on disk before it takes the file's place, so a
 * full disk or a power cut in the write leaves the earlier file as it was.
 */
function writeBeside(target: string, contents: string): void {
  // A short name of its own, so a target named as long as the system allows still gets one.
  const temp = join(dirname(target), `.inkling-${randomBytes(6).toString('hex')}.tmp`)
  try {
    const fd = fs.openSync(temp, 'wx')
    try {
      const bytes = Buffer.from(contents, 'utf8')
      for (let at = 0; at < bytes.length; ) at += fs.writeSync(fd, bytes, at, bytes.length - at)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
  } catch (err) {
    fs.rmSync(temp, { force: true })
    throw err
  }
  try {
    fs.renameSync(temp, target)
  } catch (err) {
    fs.rmSync(temp, { force: true })
    // A file another program holds open cannot be replaced, only written over, as before.
    if (!['EPERM', 'EACCES', 'EBUSY'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
    fs.writeFileSync(target, contents)
  }
}

/** The only setting the renderer writes and the values it may take; the rest are read-only from there. */
const WRITABLE_SETTINGS = new Map([['theme', new Set(['light', 'dark'])]])
const GRADES = new Set(Object.keys(RATINGS))

type Handler = (...args: never[]) => unknown

const ASSISTANTS = new Set<AssistantId>(['desktop', 'terminal'])

/** How an assistant starts this copy of Inkling's MCP server, with the profile it shows. */
function mcpLaunch(): Launch {
  const profile = process.env['INKLING_USERDATA']
  const env = profile ? { INKLING_USERDATA: profile } : undefined
  // An AppImage runs from a temporary mount; the file itself is what stays.
  const appImage = process.env['APPIMAGE']
  if (appImage) return { command: appImage, args: ['--mcp'], env }
  if (app.isPackaged) return { command: process.execPath, args: ['--mcp'], env }
  return { command: process.execPath, args: [app.getAppPath(), '--mcp'], env }
}

// INKLING_ASSISTANT_HOME stands in for the home folder, so tests never touch real settings.
const places = (): ReturnType<typeof placesFor> => placesFor(process.env['INKLING_ASSISTANT_HOME'] || undefined)

function assistantId(id: unknown): AssistantId {
  if (!ASSISTANTS.has(id as AssistantId)) throw new Error(`unknown assistant: ${String(id)}`)
  return id as AssistantId
}

function handle(channel: string, fn: Handler): void {
  ipcMain.handle(channel, (_event, ...args) => (fn as (...a: unknown[]) => unknown)(...args))
}

/** For a page already closing, which waits for no reply. */
const unanswered = new Promise<never>(() => undefined)

export function registerIpc(): void {
  handle('notebooks.home', repos.homeNotebookId)

  handle('notes.list', repos.listNotes)
  handle('notes.get', (id: number) => {
    const note = repos.getNote(id)
    if (note && !note.deleted_at) noteLive(id)
    if (note) noteRead(note)
    return note
  })
  handle('notes.create', repos.createNote)
  handle('notes.update', (id: number, patch: Partial<NoteBase>, base?: NoteBase) => {
    if (windowGone()) return unanswered
    const note = repos.updateNote(id, patch, base)
    // Another version came back: the save did not land, and the page merges and sends it again.
    if (note && note.content === patch.content && note.title === patch.title) noteSaved(note, note, base)
    else if (note) noteRead(note)
    return note
  })
  handle('notes.remove', (id: number) => {
    repos.removeNote(id)
    noteRemovedHere(id)
  })
  handle('notes.restore', (id: number) => {
    noteLive(id)
    return repos.restoreNote(id)
  })
  handle('notes.dropIfEmpty', repos.dropIfEmpty)
  handle('notes.saveWithTasks', (...args: Parameters<typeof repos.saveNoteWithTasks>) => {
    if (windowGone()) return unanswered
    const [, , patch, , base] = args
    const saved = repos.saveNoteWithTasks(...args)
    if (saved?.ids) noteSaved(saved.note, patch, base)
    else if (saved) noteRead(saved.note)
    return saved
  })
  handle('notes.syncCards', (...args: Parameters<typeof repos.syncNoteCards>) => {
    const before = repos.getNote(args[0])
    const synced = repos.syncNoteCards(...args)
    const after = repos.getNote(args[0])
    if (before && after && after.content !== before.content) noteStamped(before, after)
    return synced
  })

  handle('tasks.open', repos.openTasks)
  handle('tasks.setDone', repos.setTaskDone)

  handle('decks.list', repos.listDecks)
  handle('decks.create', repos.createDeck)
  handle('decks.rename', (id: number, name: string) => {
    repos.renameDeck(id, name)
    dropEdit('deck', id)
  })
  handle('decks.remove', repos.removeDeck)
  handle('decks.cards', repos.listCards)
  handle('decks.dueCards', repos.dueCards)
  handle('decks.addCard', repos.addCard)
  handle('decks.updateCard', (id: number, front: string, back: string) => {
    repos.updateCard(id, front, back)
    dropEdit('card', id)
  })
  handle('decks.removeCard', repos.removeCard)
  handle('decks.review', (cardId: number, grade: ReviewGrade) => {
    if (!GRADES.has(grade)) throw new Error(`unknown grade: ${String(grade)}`)
    return repos.reviewCard(cardId, grade)
  })

  handle('settings.all', repos.allSettings)
  handle('settings.set', (key: string, value: string) => {
    if (!WRITABLE_SETTINGS.get(key)?.has(value)) throw new Error(`setting cannot be written: ${String(key)}`)
    repos.setSetting(key, value)
  })

  handle('search.query', repos.searchQuery)

  handle('assistants.list', () => assistantStatus(places(), mcpLaunch()))
  handle('assistants.connect', (id: string) => connectAssistant(places(), assistantId(id), mcpLaunch()))
  handle('assistants.disconnect', (id: string) => disconnectAssistant(places(), assistantId(id), mcpLaunch()))
  handle('assistants.copySetup', () => clipboard.writeText(setupJson(mcpLaunch())))

  handle('app.holdEdit', holdEdit)
  handle('app.dropEdit', dropEdit)

  ipcMain.handle('app.setTitlebar', (event, theme: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    win?.setBackgroundColor(CHROME[themeOf(theme)].color)
    // The Mac draws its buttons, menus and sheets in the native theme, which follows the app's.
    if (process.platform === 'darwin') nativeTheme.themeSource = themeOf(theme)
    else win?.setTitleBarOverlay({ ...CHROME[themeOf(theme)], height: TITLEBAR_HEIGHT })
  })

  // Native "save as" for exporting text (e.g. a note as Markdown).
  ipcMain.handle('app.saveFile', async (event, defaultName: string, contents: string) => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const result = await dialog.showSaveDialog(win!, {
      defaultPath: defaultName,
      filters: [
        { name: 'Markdown', extensions: ['md'] },
        { name: 'All files', extensions: ['*'] }
      ]
    })
    if (result.canceled || !result.filePath) return { saved: false, path: null }
    try {
      writeBeside(result.filePath, contents)
      return { saved: true, path: result.filePath }
    } catch (err) {
      console.error('saveFile failed', err)
      return { saved: false, path: null, error: String(err) }
    }
  })
}
