import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { saveOnLeave } from '../src/renderer/src/lib/leave'

describe('saveOnLeave', () => {
  it('saves an edited card when the window is about to close', () => {
    const window = new EventTarget()
    const save = vi.fn()
    saveOnLeave(save, window)
    window.dispatchEvent(new Event('beforeunload'))
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('saves once more when the row goes away, and stops listening', () => {
    const window = new EventTarget()
    const save = vi.fn()
    const cleanup = saveOnLeave(save, window)
    cleanup()
    expect(save).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event('beforeunload'))
    expect(save).toHaveBeenCalledTimes(1)
  })

  // The card row and the deck name save on blur, which a closing window never sends.
  it('is used by every field of the deck view that saves on blur', () => {
    const view = readFileSync(join(import.meta.dirname, '../src/renderer/src/components/study/StudyView.tsx'), 'utf8')
    const blurSaves = view.match(/onBlur=\{(save|rename)\}/g) ?? []
    expect(blurSaves.length).toBeGreaterThan(0)
    for (const name of new Set(blurSaves.map((b) => b.slice(8, -1)))) expect(view).toMatch(new RegExp(`saveOnLeave\\(\\(\\) => ${name}Ref\\.current\\(\\)\\)`))
  })
})
