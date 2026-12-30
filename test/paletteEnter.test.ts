import { beforeEach, describe, expect, it } from 'vitest'
import { hostComponent, type Element } from './hookHost'

const made: number[] = []
const hits = [{ source_type: 'note', source_id: 7, note_id: 7, title: 'Rivers', snippet: '' }]
;(globalThis as unknown as { window: unknown }).window = {
  inkling: {
    search: { query: async () => hits },
    notebooks: { home: async () => 1 },
    notes: { create: async () => (made.push(1), { id: 99 }), dropIfEmpty: async () => false }
  }
}
;(globalThis as unknown as { document: unknown }).document = { activeElement: null, hidden: false }

const { CommandPalette } = await import('../src/renderer/src/components/shell/CommandPalette')
const { useApp } = await import('../src/renderer/src/stores/app')

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const press = (key: string) => ({ key, preventDefault: () => {}, nativeEvent: { key, isComposing: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false } })

function open(): { type(text: string): void; key(key: string): void; settle(): Promise<void> } {
  const palette = hostComponent(CommandPalette as (p: object) => unknown, {})
  palette.render()
  const input = (): Element => palette.find((e) => e.type === 'input')[0]
  return {
    type: (text) => ((input().props.onChange as (e: unknown) => void)({ target: { value: text } }), palette.render()),
    key: (key) => ((input().props.onKeyDown as (e: unknown) => void)(press(key)), palette.render()),
    // Past the wait before a search goes out, and its answer.
    settle: async () => (await wait(200), palette.render(), await wait(0), palette.render())
  }
}

describe('Enter in the search box before the answer is there', () => {
  beforeEach(() => {
    made.length = 0
    useApp.setState({ view: 'today', selectedNoteId: null, paletteOpen: true })
  })

  it('opens the first hit once the answer for what was typed comes', async () => {
    const p = open()
    p.type('riv')
    p.key('Enter')
    await p.settle()
    expect(useApp.getState().selectedNoteId).toBe(7)
  })

  it('still opens the first hit when only a space follows the Enter', async () => {
    const p = open()
    p.type('riv')
    p.key('Enter')
    p.type('riv ')
    await p.settle()
    expect(useApp.getState().selectedNoteId).toBe(7)
  })

  it('makes no note when the box is emptied before the answer', async () => {
    const p = open()
    p.type('x')
    p.key('Enter')
    p.type('')
    await p.settle()
    expect(made).toEqual([])
    expect(useApp.getState().view).toBe('today')
  })

  it('opens nothing when typing goes on after Enter', async () => {
    const p = open()
    p.type('ri')
    p.key('Enter')
    p.type('riv')
    await p.settle()
    expect(useApp.getState().selectedNoteId).toBe(null)
    expect(useApp.getState().paletteOpen).toBe(true)
    p.key('Enter')
    expect(useApp.getState().selectedNoteId).toBe(7)
  })
})
