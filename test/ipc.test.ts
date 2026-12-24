import { beforeEach, describe, expect, it, vi } from 'vitest'
import fs, { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The IPC handlers, called the way the renderer calls them, over mocked repos. */
const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  setSetting: vi.fn(),
  reviewCard: vi.fn(),
  showSaveDialog: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => void mocks.handlers.set(channel, fn) },
  BrowserWindow: { fromWebContents: vi.fn() },
  dialog: { showSaveDialog: mocks.showSaveDialog }
}))
vi.mock('better-sqlite3', () => ({ default: class {} }))
vi.mock('../src/main/repos', async (orig) => ({ ...(await orig<object>()), setSetting: mocks.setSetting, reviewCard: mocks.reviewCard }))

const { registerIpc } = await import('../src/main/ipc')

const call = (channel: string, ...args: unknown[]): unknown => mocks.handlers.get(channel)!({}, ...args)

beforeEach(() => {
  vi.clearAllMocks()
  mocks.handlers.clear()
  registerIpc()
})

describe('app.saveFile', () => {
  it('writes an export beside the target and renames it into place', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'inkling-export-'))
    const target = join(dir, 'out.md')
    writeFileSync(target, 'text kept from an earlier export')
    mocks.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: target })
    // The disk fills up halfway through the write, whichever way the file is written.
    const half = (fd: unknown): never => {
      if (typeof fd === 'string') writeFileSync(fd, 'half')
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    }
    const whole = vi.spyOn(fs, 'writeFileSync').mockImplementation((file) => half(file))
    const part = vi.spyOn(fs, 'writeSync').mockImplementation((fd) => half(fd))
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await expect(call('app.saveFile', 'out.md', '# New')).resolves.toMatchObject({ saved: false })
      whole.mockRestore()
      expect(readFileSync(target, 'utf8')).toBe('text kept from an earlier export')
      expect(readdirSync(dir)).toEqual(['out.md'])
      mocks.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: target })
      part.mockRestore()
      await expect(call('app.saveFile', 'out.md', '# New')).resolves.toEqual({ saved: true, path: target })
      expect(readFileSync(target, 'utf8')).toBe('# New')
      expect(readdirSync(dir)).toEqual(['out.md'])
    } finally {
      whole.mockRestore()
      part.mockRestore()
      quiet.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('app.saveFile where the file cannot be replaced', () => {
  it('writes over a file another program holds open', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'inkling-export-'))
    const target = join(dir, 'out.md')
    writeFileSync(target, 'open in another program')
    mocks.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: target })
    const held = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
    })
    try {
      await expect(call('app.saveFile', 'out.md', '# New')).resolves.toEqual({ saved: true, path: target })
      expect(readFileSync(target, 'utf8')).toBe('# New')
      expect(readdirSync(dir)).toEqual(['out.md'])
    } finally {
      held.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('saves under a name as long as the system allows', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'inkling-export-'))
    const name = `${'n'.repeat(252)}.md`
    const target = join(dir, name)
    mocks.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: target })
    try {
      await expect(call('app.saveFile', name, '# New')).resolves.toEqual({ saved: true, path: target })
      expect(readFileSync(target, 'utf8')).toBe('# New')
      expect(readdirSync(dir)).toEqual([name])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('settings.set', () => {
  it('writes the theme', () => {
    call('settings.set', 'theme', 'dark')
    expect(mocks.setSetting).toHaveBeenCalledWith('theme', 'dark')
  })

  it('refuses a key the app does not write', () => {
    expect(() => call('settings.set', 'fsrs_params', '[1,2,3]')).toThrow()
    expect(mocks.setSetting).not.toHaveBeenCalled()
  })

  it('takes only light or dark for the theme', () => {
    call('settings.set', 'theme', 'light')
    expect(mocks.setSetting).toHaveBeenCalledWith('theme', 'light')
    mocks.setSetting.mockClear()
    for (const value of ['blue', '', 'Dark', 'toString', 1]) expect(() => call('settings.set', 'theme', value)).toThrow()
    for (const key of ['toString', '__proto__']) expect(() => call('settings.set', key, 'dark')).toThrow()
    expect(mocks.setSetting).not.toHaveBeenCalled()
  })
})

describe('decks.review', () => {
  it('passes a known grade on', () => {
    call('decks.review', 4, 'good')
    expect(mocks.reviewCard).toHaveBeenCalledWith(4, 'good')
  })

  it('refuses a grade that is not one of the four', () => {
    for (const grade of ['perfect', 3, 'toString', undefined]) expect(() => call('decks.review', 4, grade)).toThrow()
    expect(mocks.reviewCard).not.toHaveBeenCalled()
  })
})
