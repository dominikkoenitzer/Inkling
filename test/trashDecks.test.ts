import { describe, expect, it, vi } from 'vitest'

// Set before the store loads, which reads window.inkling once.
const inkling = {
  settings: { all: vi.fn(async (): Promise<Record<string, string>> => ({})), set: vi.fn(async () => undefined) },
  notebooks: { home: vi.fn(async () => 3) },
  notes: {
    restore: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    dropIfEmpty: vi.fn(async () => false),
    create: vi.fn(async () => ({ id: 77 }))
  }
}
;(globalThis as unknown as { window: unknown }).window = { inkling }
const { useApp, useData, deleteNote } = await import('../src/renderer/src/stores/app')

const decks = (): number => useData.getState().versions['decks'] ?? 0

describe('a note with a deck goes to the trash and comes back', () => {
  it('refreshes the due count of the decks both times, as its deck is hidden and shown with it', async () => {
    useApp.setState({ view: 'notes', selectedNoteId: 5, toast: null, homeNotebookId: 3 })
    const before = decks()
    await deleteNote(5, 'Plants')
    expect(inkling.notes.remove).toHaveBeenCalledWith(5)
    expect(decks()).toBe(before + 1)

    useApp.getState().toast?.onAction?.()
    await vi.waitFor(() => expect(useApp.getState().selectedNoteId).toBe(5))
    expect(decks()).toBe(before + 2)
  })

  it('refreshes them again for a second note deleted while the first toast is up, and for the undo of both', async () => {
    useApp.setState({ view: 'notes', selectedNoteId: 6, toast: null })
    const before = decks()
    await deleteNote(6, 'One')
    await deleteNote(8, 'Two')
    expect(decks()).toBe(before + 2)
    expect(useApp.getState().toast?.message).toBe('Deleted 2 notes')
    useApp.getState().toast?.onAction?.()
    await vi.waitFor(() => expect(useApp.getState().selectedNoteId).toBe(8))
    expect(decks()).toBe(before + 3)
  })

  it('leaves the count alone when the note could not be deleted', async () => {
    inkling.notes.remove.mockRejectedValueOnce(new Error('disk'))
    useApp.setState({ view: 'notes', selectedNoteId: 9, toast: null })
    const before = decks()
    await deleteNote(9, 'Kept')
    expect(decks()).toBe(before)
  })
})
