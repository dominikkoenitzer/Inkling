import { app, clipboard, ipcMain, BrowserWindow, dialog, nativeTheme } from 'electron'
import { dirname, join } from 'path'
import fs from 'fs'
import * as repos from './repos'
import { dropUnlessKept, removeWithEdit, saveLast, saveOrKeep } from './unsaved'
import { assistantStatus, connectAssistant, disconnectAssistant, placesFor, setupJson, type AssistantId, type Launch } from './assistants'
import { CHROME, TITLEBAR_HEIGHT, themeOf } from './window'
import { RATINGS } from '@shared/fsrs'
import type { Note, NoteBase, NoteTaskItem, ReviewGrade } from '@shared/types'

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

export function registerIpc(): void {
  handle('notebooks.home', repos.homeNotebookId)

  handle('notes.list', repos.listNotes)
  handle('notes.get', repos.getNote)
  handle('notes.create', repos.createNote)
  // A save the database refuses is kept beside it, so the text outlives the window.
  handle('notes.update', (id: number, patch: Partial<Pick<Note, 'title' | 'content' | 'notebook_id'>>, base?: NoteBase) => {
    const { content, title = null } = patch
    if (content === undefined) return repos.updateNote(id, patch, base)
    return saveOrKeep(
      app.getPath('userData'),
      { id, title, content, base },
      () => repos.updateNote(id, patch, base),
      (note) => note.content === content && note.title === title
    )
  })
  handle('notes.remove', removeWithEdit)
  handle('notes.saveLast', (id: number, patch: { title: string | null; content: string }, base?: NoteBase, sent?: NoteBase) =>
    saveLast(app.getPath('userData'), { id, ...patch, base }, sent)
  )
  handle('notes.restore', repos.restoreNote)
  handle('notes.dropIfEmpty', dropUnlessKept)
  handle(
    'notes.saveWithTasks',
    (id: number, notebookId: number, patch: { title: string | null; content: string }, items: NoteTaskItem[], base?: NoteBase) =>
      saveOrKeep(
        app.getPath('userData'),
        { id, title: patch.title, content: patch.content, base },
        () => repos.saveNoteWithTasks(id, notebookId, patch, items, base),
        (saved) => saved.ids !== null
      )
  )
  handle('notes.syncCards', repos.syncNoteCards)

  handle('tasks.open', repos.openTasks)
  handle('tasks.setDone', repos.setTaskDone)

  handle('decks.list', repos.listDecks)
  handle('decks.create', repos.createDeck)
  handle('decks.rename', repos.renameDeck)
  handle('decks.remove', repos.removeDeck)
  handle('decks.cards', repos.listCards)
  handle('decks.dueCards', repos.dueCards)
  handle('decks.addCard', repos.addCard)
  handle('decks.updateCard', repos.updateCard)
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
    // A file that is there is replaced only once the new text is written in full; a link is written where it points.
    let file = result.filePath
    let mode: number | undefined
    let writable = true
    try {
      file = fs.realpathSync(file)
      mode = fs.statSync(file).mode & 0o777
      writable = false
      fs.accessSync(file, fs.constants.W_OK)
      writable = true
    } catch {
      // not there yet, or read-only: then the write in place below refuses it as before
    }
    // a short name of its own: the picked name may already be as long as the disk allows
    const temp = join(dirname(file), `.inkling-${process.pid}.tmp`)
    try {
      try {
        if (!writable) throw Object.assign(new Error('read-only'), { code: 'EACCES' })
        fs.writeFileSync(temp, contents, { encoding: 'utf8', mode })
        // a new file keeps the rights the system gives it; only one that was there passes its own on
        if (mode !== undefined) fs.chmodSync(temp, mode)
        fs.renameSync(temp, file)
      } catch (err) {
        try {
          fs.rmSync(temp, { force: true })
        } catch {
          // a scanner holding the temp file; the write's own error decides below
        }
        // A folder that takes no second file, or a file another program holds, is written in place as before.
        if (!['EACCES', 'EPERM', 'EBUSY'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
        fs.writeFileSync(file, contents, 'utf8')
      }
      return { saved: true, path: result.filePath }
    } catch (err) {
      console.error('saveFile failed', err)
      return { saved: false, path: null, error: String(err) }
    }
  })
}
