import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.hoisted(() => {
  const api = { notebooks: { home: vi.fn(async () => 1) }, notes: { create: vi.fn(async () => ({ id: 31 })), dropIfEmpty: vi.fn(async () => false) } }
  ;(globalThis as unknown as { window: unknown }).window = { inkling: api }
})

import { useApp, watchClose } from '../src/renderer/src/stores/app'

/** A focused field whose blur records the page that was still showing, as its own save would see it. */
function focus(tagName: string): { blurredOn: Array<string | null> } {
  const field = {
    tagName,
    blurredOn: [] as Array<string | null>,
    blur: vi.fn(() => {
      const s = useApp.getState()
      field.blurredOn.push(`${s.view}:${s.selectedDeckId ?? ''}`)
      ;(globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement = null
    })
  }
  ;(globalThis as unknown as { document: unknown }).document = { activeElement: field }
  return field
}

beforeEach(() => {
  useApp.setState({ view: 'study', selectedDeckId: 4, selectedNoteId: null, reviewingDeckId: null, homeNotebookId: 1 })
})
afterEach(() => {
  delete (globalThis as unknown as { document?: unknown }).document
})

describe('leaving a deck page while a card or the deck name is being typed in', () => {
  it('blurs the field while its page still shows, so the edit saves, on every way out', async () => {
    const ways: Array<() => unknown> = [
      () => useApp.getState().setView('today'),
      () => useApp.getState().setView('study'),
      () => useApp.getState().openNote(8),
      () => useApp.getState().openDeck(null),
      () => useApp.getState().reviewDeck(4),
      () => useApp.getState().newNote()
    ]
    for (const leave of ways) {
      useApp.setState({ view: 'study', selectedDeckId: 4, selectedNoteId: null, reviewingDeckId: null })
      const field = focus('INPUT')
      await leave()
      expect(field.blurredOn).toEqual(['study:4'])
    }
  })

  it('blurs it on Back too, and a deck name, which is a textarea', () => {
    useApp.getState().setView('today')
    useApp.getState().openDeck(4)
    const field = focus('TEXTAREA')
    useApp.getState().back()
    expect(field.blurredOn).toEqual(['study:4'])
    expect(useApp.getState().view).toBe('today')
  })

  it('blurs it when the window closes', () => {
    const field = focus('INPUT')
    const win = new EventTarget()
    const stop = watchClose(win)
    win.dispatchEvent(new Event('beforeunload'))
    expect(field.blurredOn).toEqual(['study:4'])
    stop()
    focus('INPUT')
    win.dispatchEvent(new Event('beforeunload'))
    expect(field.blurredOn).toHaveLength(1)
  })

  it('leaves focus alone on a button, and in a field whose page stays', () => {
    const button = focus('BUTTON')
    useApp.getState().setView('today')
    expect(button.blurredOn).toEqual([])
    const field = focus('INPUT')
    useApp.getState().setView('today')
    expect(field.blurredOn).toEqual([])
  })
})
