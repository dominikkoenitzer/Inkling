import { create } from 'zustand'
import { parseParams } from '@shared/fsrs'
import { localDay } from '@shared/day'

const api = window.inkling

export type Theme = 'light' | 'dark'
export type View = 'today' | 'notes' | 'study'

/** A transient message at the bottom of the window, optionally with one undo action. */
export interface Toast {
  id: number
  message: string
  actionLabel?: string
  onAction?: () => void
  durationMs?: number
}
let toastSeq = 0
let creatingNote = false

/** A page the main pane showed, for Back. A review session is not one: going back into it would start it over. */
interface Place {
  view: View
  noteId: number | null
  deckId: number | null
}
let past: Place[] = []
const placeOf = (s: { view: View; selectedNoteId: number | null; selectedDeckId: number | null }): Place => ({
  view: s.view,
  noteId: s.view === 'notes' ? s.selectedNoteId : null,
  deckId: s.view === 'study' ? s.selectedDeckId : null
})
const samePlace = (a: Place, b: Place): boolean => a.view === b.view && a.noteId === b.noteId && a.deckId === b.deckId

/** A deleted note is no page to go back to. */
export function forgetPlace(noteId: number): void {
  past = past.filter((p) => p.noteId !== noteId)
}

/** Milliseconds from `now` to the next local midnight, by the calendar (23 or 25 h across DST). */
export function msUntilNextLocalDay(now: Date = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime()
}

/** Logs a failed call and tells the user in `message`. */
function sayFailed(message: string, err: unknown): void {
  console.error(message, err)
  useApp.getState().showToast({ message })
}

function systemTheme(): Theme {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

interface AppState {
  ready: boolean
  /** Set when the data could not be read at start. */
  failed: boolean
  /** localDay() of the day the UI is showing; moves at local midnight and on focus. */
  today: string
  theme: Theme
  /** FSRS parameters, mirrored from the settings for the interval preview. */
  fsrsParams: number[]
  /** Where new notes and decks are stored. */
  homeNotebookId: number | null
  view: View
  selectedNoteId: number | null
  selectedDeckId: number | null
  /** The deck whose review session Flashcards is showing. Any navigation leaves the session. */
  reviewingDeckId: number | null
  paletteOpen: boolean
  settingsOpen: boolean
  shortcutsOpen: boolean
  toast: Toast | null

  init(): Promise<void>
  /** Re-read the calendar day, e.g. after midnight or when the window returns. */
  syncDay(): void
  setTheme(t: Theme): void
  setView(v: View): void
  openNote(noteId: number): void
  /** Makes a note and opens it. */
  newNote(): Promise<void>
  /** Undo a note delete and open it again. */
  restoreNote(noteId: number): Promise<void>
  openDeck(deckId: number | null): void
  reviewDeck(deckId: number | null): void
  /** Back to the page shown before this one. */
  back(): void
  setPaletteOpen(v: boolean): void
  setSettingsOpen(v: boolean): void
  setShortcutsOpen(v: boolean): void
  showToast(t: Omit<Toast, 'id'>): void
  dismissToast(): void
}

/** A field that saves on blur gets that blur before its page goes, as a removed field sends none. */
export function leaveField(): void {
  const el = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) el.blur()
}

/** Moves the main pane and remembers the page it leaves. */
function go(next: Partial<AppState>): void {
  const before = useApp.getState()
  if (!samePlace(placeOf(before), placeOf({ ...before, ...next })) || (next.reviewingDeckId ?? null) !== before.reviewingDeckId) leaveField()
  useApp.setState({ ...next, paletteOpen: false })
  const from = placeOf(before)
  if (before.reviewingDeckId === null && !samePlace(from, placeOf(useApp.getState()))) past.push(from)
}

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  failed: false,
  today: localDay(),
  theme: 'light',
  fsrsParams: parseParams(null),
  homeNotebookId: null,
  view: 'today',
  selectedNoteId: null,
  selectedDeckId: null,
  reviewingDeckId: null,
  paletteOpen: false,
  settingsOpen: false,
  shortcutsOpen: false,
  toast: null,

  init: async () => {
    // Asked for on its own, so a failed start can still show the saved theme.
    const stored = api.settings.all()
    try {
      const [settings, home] = await Promise.all([stored, api.notebooks.home()])
      set({
        ready: true,
        failed: false,
        theme: settings['theme'] === 'dark' ? 'dark' : 'light',
        fsrsParams: parseParams(settings['fsrs_params']),
        homeNotebookId: home
      })
    } catch (err) {
      console.error('could not load settings', err)
      const settings = await stored.catch(() => null)
      // The saved theme if it could be read, otherwise the system's.
      const theme: Theme = settings ? (settings['theme'] === 'dark' ? 'dark' : 'light') : systemTheme()
      set({ failed: true, theme })
    }
  },

  syncDay: () => {
    const today = localDay()
    if (today !== get().today) set({ today })
  },

  setTheme: (theme) => {
    set({ theme })
    // Not saved: it stays on screen until the app starts again.
    api.settings.set('theme', theme).catch((err: unknown) => sayFailed('Could not save the theme.', err))
  },

  setView: (view) => go({ view, selectedDeckId: null, reviewingDeckId: null }),
  openNote: (noteId) => go({ view: 'notes', selectedNoteId: noteId, reviewingDeckId: null }),
  newNote: async () => {
    // One at a time: a held Ctrl+N or a double Enter makes one note, not a pile.
    if (creatingNote) return
    creatingNote = true
    try {
      const home = get().homeNotebookId ?? (await api.notebooks.home())
      const note = await api.notes.create({ notebook_id: home })
      bumpData('notes')
      set({ paletteOpen: false, settingsOpen: false, shortcutsOpen: false })
      get().openNote(note.id)
    } catch (err) {
      sayFailed('Could not create the note.', err)
    } finally {
      creatingNote = false
    }
  },
  restoreNote: async (noteId) => {
    try {
      await api.notes.restore(noteId)
    } catch (err) {
      sayFailed('Could not bring the note back.', err)
      return
    }
    bumpData('notes')
    get().openNote(noteId)
  },
  openDeck: (deckId) => go({ view: 'study', selectedDeckId: deckId, reviewingDeckId: null }),
  reviewDeck: (deckId) => go({ view: 'study', selectedDeckId: null, reviewingDeckId: deckId }),
  back: () => {
    const s = get()
    const now = s.reviewingDeckId === null ? placeOf(s) : null
    let to = past.pop()
    while (to && now && samePlace(to, now)) to = past.pop()
    if (!to) return
    leaveField()
    set({ view: to.view, selectedNoteId: to.view === 'notes' ? to.noteId : s.selectedNoteId, selectedDeckId: to.deckId, reviewingDeckId: null, paletteOpen: false })
  },
  // One overlay at a time.
  setPaletteOpen: (paletteOpen) => set(paletteOpen ? { paletteOpen, settingsOpen: false, shortcutsOpen: false } : { paletteOpen }),
  setSettingsOpen: (settingsOpen) => set(settingsOpen ? { settingsOpen, paletteOpen: false, shortcutsOpen: false } : { settingsOpen }),
  setShortcutsOpen: (shortcutsOpen) => set(shortcutsOpen ? { shortcutsOpen, paletteOpen: false, settingsOpen: false } : { shortcutsOpen }),

  showToast: (t) => {
    const id = ++toastSeq
    set({ toast: { ...t, id } })
    // Only the toast still on screen may close itself; a newer one keeps its full time.
    setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null })
    }, t.durationMs ?? 6000)
  },
  dismissToast: () => set({ toast: null })
}))

/* Per-domain change counters: bump on any mutation (local or from another window). */
interface DataState {
  versions: Record<string, number>
  bump(domain: string): void
}

export const useData = create<DataState>((set) => ({
  versions: {},
  bump: (domain) => set((s) => ({ versions: { ...s.versions, [domain]: (s.versions[domain] ?? 0) + 1 } }))
}))

/** Keeps `today` current: at each local midnight and whenever the window regains focus. */
export function watchDay(target: EventTarget = window): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  const arm = (): void => {
    // A second past midnight, so the new day has surely begun when the timer lands.
    timer = setTimeout(() => {
      useApp.getState().syncDay()
      arm()
    }, msUntilNextLocalDay() + 1000)
  }
  const onFocus = (): void => useApp.getState().syncDay()
  arm()
  target.addEventListener('focus', onFocus)
  return () => {
    if (timer) clearTimeout(timer)
    target.removeEventListener('focus', onFocus)
  }
}

/** Closing the window saves the field being typed in, as leaving its page does. */
export function watchClose(target: EventTarget = window): () => void {
  target.addEventListener('beforeunload', leaveField)
  return () => target.removeEventListener('beforeunload', leaveField)
}

/**
 * Refetches notes, tasks and decks when the window regains focus, or when the main process
 * reports a write from another process: an assistant may have changed them.
 */
export function watchFocus(target: EventTarget = window): () => void {
  const onFocus = (): void => {
    const { bump } = useData.getState()
    for (const domain of ['notes', 'tasks', 'decks']) bump(domain)
  }
  target.addEventListener('focus', onFocus)
  target.addEventListener('inkling:outside-write', onFocus)
  return () => {
    target.removeEventListener('focus', onFocus)
    target.removeEventListener('inkling:outside-write', onFocus)
  }
}

/* Note saves on their way to the main process, so a delete can wait for the last edit. */
const pendingSaves = new Map<number, Set<Promise<unknown>>>()
const flushers = new Map<number, () => void>()

/** Registers a note save until it lands or fails; returns the same promise. */
export function trackSave<T>(noteId: number, save: Promise<T>): Promise<T> {
  const set = pendingSaves.get(noteId) ?? new Set()
  pendingSaves.set(noteId, set)
  set.add(save)
  const done = (): void => {
    set.delete(save)
    if (set.size === 0 && pendingSaves.get(noteId) === set) pendingSaves.delete(noteId)
  }
  save.then(done, done)
  return save
}

/** A note's text the database refused, with the title and content it started from. */
export interface UnsavedEdit {
  title: string | null
  content: string
  base: { title: string | null; content: string }
}
// Kept here once the page is left, so opening the note again shows it.
const unsavedEdits = new Map<number, UnsavedEdit>()
export const unsavedEdit = (noteId: number): UnsavedEdit | undefined => unsavedEdits.get(noteId)
export function setUnsavedEdit(noteId: number, edit: UnsavedEdit | null): void {
  if (edit) unsavedEdits.set(noteId, edit)
  else unsavedEdits.delete(noteId)
}

/** The open editor's way to start its pending save now. Returns the unregister call. */
export function registerFlush(noteId: number, flush: () => void): () => void {
  flushers.set(noteId, flush)
  return () => {
    if (flushers.get(noteId) === flush) flushers.delete(noteId)
  }
}

/** How long a delete waits for a save that does not come back. */
const SETTLE_TIMEOUT_MS = 4000

/**
 * Starts a note's pending save, then resolves once every save of it has landed or failed,
 * or after a few seconds, so a save that hangs cannot hold the delete up for good.
 */
export async function settleNote(noteId: number): Promise<void> {
  flushers.get(noteId)?.()
  const saves = [...(pendingSaves.get(noteId) ?? [])]
  if (saves.length === 0) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => (timer = setTimeout(resolve, SETTLE_TIMEOUT_MS)))
  await Promise.race([Promise.allSettled(saves), timeout])
  clearTimeout(timer)
}

export const useVersion = (domain: string): number => useData((s) => s.versions[domain] ?? 0)
export const bumpData = (domain: string): void => useData.getState().bump(domain)

// Notes deleted while one undo toast is up: its Undo brings all of them back.
let undoable: number[] = []
// Notes on their way to the trash, which the empty-note cleanup leaves to the delete.
const deleting = new Set<number>()
export const isDeleting = (noteId: number): boolean => deleting.has(noteId)

// A note left completely empty goes once the user moves on and its last edit has landed.
const showing = (s: AppState): number | null => (s.view === 'notes' ? s.selectedNoteId : null)
useApp.subscribe((state, prev) => {
  const left = showing(prev)
  if (left === null || left === showing(state) || deleting.has(left)) return
  void settleNote(left).then(async () => {
    // Empty in the database only, while its text waits to be saved: it stays.
    if (showing(useApp.getState()) === left || deleting.has(left) || unsavedEdits.has(left)) return
    if (!(await api.notes.dropIfEmpty(left))) return
    forgetPlace(left)
    bumpData('notes')
    if (useApp.getState().selectedNoteId === left) useApp.setState({ selectedNoteId: null })
  }).catch((err: unknown) => console.error('Could not clear the empty note.', err)) // it stays, and goes on a later leave
})

/** Moves a note to the trash once its last edit has landed, with an undo toast. */
export async function deleteNote(noteId: number, title: string | null): Promise<void> {
  deleting.add(noteId)
  // The open editor's last edit lands first, then the note goes.
  const settled = settleNote(noteId)
  const wasOpen = useApp.getState().selectedNoteId === noteId
  if (wasOpen) useApp.setState({ selectedNoteId: null })
  await settled
  try {
    await api.notes.remove(noteId)
  } catch (err) {
    sayFailed('Could not delete the note.', err)
    // Still there: open it again, unless the user has gone on to something else.
    const s = useApp.getState()
    if (wasOpen && s.view === 'notes' && s.selectedNoteId === null) useApp.setState({ selectedNoteId: noteId })
    return
  } finally {
    deleting.delete(noteId)
  }
  // The main process put it into the note on its way to the trash, or keeps it.
  unsavedEdits.delete(noteId)
  bumpData('notes')
  bumpData('tasks')
  bumpData('decks') // the note's deck is hidden with it
  forgetPlace(noteId)
  // Opened again in the meantime: it is gone now, so close it.
  if (useApp.getState().selectedNoteId === noteId) useApp.setState({ selectedNoteId: null })
  // The list only grows while its own toast is still the one on screen.
  if (!useApp.getState().toast?.message.startsWith('Deleted')) undoable = []
  if (!undoable.includes(noteId)) undoable = [...undoable, noteId]
  const ids = undoable
  useApp.getState().showToast({
    message: ids.length === 1 ? `Deleted “${title?.trim() || 'Untitled'}”` : `Deleted ${ids.length} notes`,
    actionLabel: 'Undo',
    onAction: () => {
      undoable = []
      Promise.all(ids.map((id) => api.notes.restore(id))).then(
        () => {
          bumpData('notes')
          bumpData('tasks')
          bumpData('decks')
          useApp.getState().openNote(ids[ids.length - 1])
        },
        () => useApp.getState().showToast({ message: 'Could not bring the note back.' })
      )
    }
  })
}
