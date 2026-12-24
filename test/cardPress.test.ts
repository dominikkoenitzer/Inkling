import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The editor cannot load outside Electron here, so its order of steps is read from the source.
const editor = readFileSync(join(import.meta.dirname, '../src/renderer/src/components/notes/PageEditor.tsx'), 'utf8')

describe('making flashcards from a note', () => {
  it('reads the card lines after the save, which can merge in an assistant\'s line', () => {
    const start = editor.indexOf('const makeFlashcards = async')
    const press = editor.slice(start, editor.indexOf('\n  }\n', start))
    const saved = press.indexOf('await doSave()')
    expect(saved).toBeGreaterThan(0)
    expect(press.indexOf('const lines = ')).toBeGreaterThan(saved)
    expect(press.indexOf('const read = ')).toBeGreaterThan(saved)
  })
})
