import { beforeEach, describe, expect, it } from 'vitest'
import { hostComponent, type Element } from './hookHost'

const task = { id: 7, notebook_id: 1, note_id: 3, note_title: 'Biology', title: 'Read chapter 2', status: 'todo', due_date: null, created_at: '', completed_at: null }
const other = { ...task, id: 8, title: 'Plan the essay' }
// What the database holds open, and the saves still on their way, answered by the test.
let open: (typeof task)[] = []
let saves: Array<() => void> = []
let failNext = false
;(globalThis as unknown as { window: unknown }).window = {
  inkling: {
    tasks: {
      open: async () => open.map((t) => ({ ...t })),
      setDone: (id: number, done: boolean) =>
        new Promise((resolve, reject) =>
          saves.push(() => {
            if (failNext) return (failNext = false), reject(new Error('disk full'))
            const row = [task, other].find((t) => t.id === id)!
            open = [task, other].filter((t) => (t.id === id ? !done : open.some((o) => o.id === t.id)))
            resolve({ ...row, status: done ? 'done' : 'todo' })
          })
        )
    },
    decks: { list: async () => [] }
  }
}
;(globalThis as unknown as { document: unknown }).document = { activeElement: null, hidden: false, addEventListener() {}, removeEventListener() {} }

const { TodayView } = await import('../src/renderer/src/components/today/TodayView')
const { bumpData } = await import('../src/renderer/src/stores/app')

const wait = (): Promise<void> => new Promise((r) => setTimeout(r, 5))

async function today(): Promise<{ box(at?: number): Element; count(): unknown; settle(): Promise<void> }> {
  const view = hostComponent(TodayView as (p: object) => unknown, {})
  const settle = async (): Promise<void> => {
    view.render()
    await wait()
    view.render()
  }
  await settle()
  return {
    box: (at = 0) => view.find((e) => e.type === 'input')[at],
    count: () => view.find((e) => (e.props as { title?: string }).title === 'To-do')[0]?.props.count,
    settle
  }
}

describe('a to-do ticked on Today', () => {
  beforeEach(() => {
    open = [task]
    saves = []
    failNext = false
  })

  it('shows open again once an assistant opened it again, and only that one', async () => {
    open = [task, other]
    const t = await today()
    ;(t.box(0).props.onChange as () => void)()
    ;(t.box(1).props.onChange as () => void)()
    saves.shift()!()
    saves.shift()!()
    await t.settle()
    expect([t.box(0).props.checked, t.box(1).props.checked, t.count()]).toEqual([true, true, 0])
    // An assistant opens the first again and the window hears of the write.
    open = [task]
    bumpData('tasks')
    await t.settle()
    expect(t.box(0).props.checked).toBe(false)
    expect(t.box(0).props['aria-label']).toBe('Mark "Read chapter 2" done')
    expect(t.box(1).props.checked).toBe(true)
    expect(t.count()).toBe(1)
  })

  it('shows open again after an untick whose save failed, once an assistant opened it', async () => {
    const t = await today()
    ;(t.box().props.onChange as () => void)()
    saves.shift()!()
    await t.settle()
    ;(t.box().props.onChange as () => void)()
    failNext = true
    saves.shift()!()
    await t.settle()
    expect(t.box().props.checked).toBe(true)
    open = [task]
    bumpData('tasks')
    await t.settle()
    expect(t.box().props.checked).toBe(false)
  })

  it('stays ticked while its save is on its way, whatever loads meanwhile', async () => {
    const t = await today()
    ;(t.box().props.onChange as () => void)()
    await t.settle()
    bumpData('decks')
    await t.settle()
    expect(t.box().props.checked).toBe(true)
    saves.shift()!()
    await t.settle()
    expect(t.box().props.checked).toBe(true)
  })

  it('ends as the last click when ticked, unticked and ticked again quickly', async () => {
    const t = await today()
    for (let i = 0; i < 3; i++) {
      ;(t.box().props.onChange as () => void)()
      await t.settle()
    }
    while (saves.length) {
      saves.shift()!()
      await t.settle()
    }
    expect(open).toEqual([])
    expect(t.box().props.checked).toBe(true)
    expect(t.count()).toBe(0)
  })
})
