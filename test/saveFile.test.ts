import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs, { chmodSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The export's save handler, over a save dialog that picks a file in a scratch folder. */
const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  picked: ''
}))

vi.mock('electron', () => ({
  app: {},
  clipboard: {},
  nativeTheme: {},
  ipcMain: { handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => void mocks.handlers.set(channel, fn) },
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showSaveDialog: async () => ({ canceled: false, filePath: mocks.picked }) }
}))
vi.mock('better-sqlite3', () => ({ default: class {} }))

const { registerIpc } = await import('../src/main/ipc')

let dir = ''
beforeEach(() => {
  mocks.handlers.clear()
  registerIpc()
  dir = mkdtempSync(join(tmpdir(), 'inkling-export-'))
  mocks.picked = join(dir, 'Lab notes.md')
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const save = (contents: string): Promise<{ saved: boolean; error?: string }> =>
  mocks.handlers.get('app.saveFile')!({ sender: {} }, 'Lab notes.md', contents) as Promise<{ saved: boolean; error?: string }>

describe('saving the export over a file that is there', () => {
  it('writes the new text and keeps the mode of the file', async () => {
    writeFileSync(mocks.picked, '# Older made-up notes\n')
    chmodSync(mocks.picked, 0o664)
    expect(await save('# Lab\n')).toMatchObject({ saved: true })
    expect(readFileSync(mocks.picked, 'utf8')).toBe('# Lab\n')
    if (process.platform !== 'win32') expect(statSync(mocks.picked).mode & 0o777).toBe(0o664)
    expect(readdirSync(dir)).toEqual(['Lab notes.md'])
  })

  it('leaves the file as it was when the write fails', async () => {
    writeFileSync(mocks.picked, '# Older made-up notes\n')
    // A full disk: the file is opened, and so emptied, before the write fails.
    vi.spyOn(fs, 'writeFileSync').mockImplementation((file) => {
      writeFileSync(file as string, '')
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
    })
    expect(await save('# Lab\n')).toMatchObject({ saved: false })
    expect(readFileSync(mocks.picked, 'utf8')).toBe('# Older made-up notes\n')
    expect(readdirSync(dir)).toEqual(['Lab notes.md'])
  })

  it.skipIf(process.platform === 'win32')('gives a new file the rights any new file gets', async () => {
    writeFileSync(join(dir, 'plain.md'), '')
    expect(await save('# Lab\n')).toMatchObject({ saved: true })
    expect(statSync(mocks.picked).mode & 0o777).toBe(statSync(join(dir, 'plain.md')).mode & 0o777)
  })

  it('saves under a name as long as the disk allows', async () => {
    mocks.picked = join(dir, `${'a'.repeat(252)}.md`)
    expect(await save('# Lab\n')).toMatchObject({ saved: true })
    expect(await save('# Again\n')).toMatchObject({ saved: true })
    expect(readFileSync(mocks.picked, 'utf8')).toBe('# Again\n')
    expect(readdirSync(dir)).toHaveLength(1)
  })

  // root writes through the read-only bit
  it.skipIf(process.getuid?.() === 0)('still refuses a file that is read-only', async () => {
    writeFileSync(mocks.picked, '# Older made-up notes\n', { mode: 0o444 })
    expect(await save('# Lab\n')).toMatchObject({ saved: false })
    expect(readFileSync(mocks.picked, 'utf8')).toBe('# Older made-up notes\n')
    expect(readdirSync(dir)).toEqual(['Lab notes.md'])
  })

  it('writes a new file and keeps a link to the file it points at', async () => {
    expect(await save('# New\n')).toMatchObject({ saved: true })
    expect(readFileSync(mocks.picked, 'utf8')).toBe('# New\n')
    const link = join(dir, 'link.md')
    symlinkSync(mocks.picked, link)
    mocks.picked = link
    expect(await save('# Again\n')).toMatchObject({ saved: true })
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(dir, 'Lab notes.md'), 'utf8')).toBe('# Again\n')
    expect(readdirSync(dir).sort()).toEqual(['Lab notes.md', 'link.md'])
  })
})
