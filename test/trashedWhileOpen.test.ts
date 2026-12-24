import { describe, it, expect, vi, beforeEach } from 'vitest'

const inkling = vi.hoisted(() => {
  const api = {
    notes: { restore: vi.fn(), remove: vi.fn(async () => undefined), get: vi.fn() },
    app: {}
  }
  ;(globalThis as unknown as { window: unknown }).window = { inkling: api }
  return api
})

import { useApp, deleteNote } from '../src/renderer/src/stores/app'
import { keepTrashedNote, loadNote } from '../src/renderer/src/lib/calls'

const note = { id: 4, title: 'Lab plan', content: '{}', deleted_at: null }
const toast = (): string | undefined => useApp.getState().toast?.message

beforeEach(() => {
  vi.clearAllMocks()
  useApp.setState({ toast: null })
})

// A save that lands on a note moved to the trash elsewhere, an assistant say, while it is open and written in.
describe('a note trashed while it is being written in', () => {
  it('keeps the text typed into a note that was trashed meanwhile', async () => {
    inkling.notes.restore.mockResolvedValueOnce(note)
    await expect(keepTrashedNote(4)).resolves.toBe(true)
    expect(inkling.notes.restore).toHaveBeenCalledWith(4)
    expect(toast()).toBe('This note was moved to the trash while you were writing in it, so it was brought back.')
  })

  // The editor's save then fails, which takes "Saved" down and says "Could not save the note."
  it('keeps nothing back when the note is gone for good', async () => {
    inkling.notes.restore.mockResolvedValueOnce(null)
    await expect(keepTrashedNote(4)).resolves.toBe(false)
    expect(toast()).toBeUndefined()
  })

  it('leaves a note the app itself deleted in the trash', async () => {
    await deleteNote(7, 'Old list')
    useApp.setState({ toast: null })
    await expect(keepTrashedNote(7)).resolves.toBe(false)
    expect(inkling.notes.restore).not.toHaveBeenCalled()
    expect(toast()).toBeUndefined()
  })

  it('keeps the text of a note it deleted once the note was brought back elsewhere and opened here', async () => {
    await deleteNote(9, 'Reading list')
    // An assistant brings it back, it is opened and written in here, and the assistant trashes it again.
    inkling.notes.get.mockResolvedValueOnce({ ...note, id: 9 })
    await loadNote(9)
    useApp.setState({ toast: null })
    inkling.notes.restore.mockResolvedValueOnce({ ...note, id: 9 })
    await expect(keepTrashedNote(9)).resolves.toBe(true)
    expect(inkling.notes.restore).toHaveBeenCalledWith(9)
  })
})
