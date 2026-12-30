import { describe, expect, it } from 'vitest'
import { reviewKey, takeShortcut } from '../src/renderer/src/lib/keys'
import type { AppCommand } from '../src/shared/api'

/** A keydown as Chromium reports it: `key` is what the layout writes, `code` where the key sits. */
type Press = { key: string; code: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; repeat?: boolean; altGraph?: boolean }

const shortcut = (p: Press, mac = false): { ran: AppCommand[]; prevented: boolean } => {
  const ran: AppCommand[] = []
  let prevented = false
  const { altGraph, ...init } = p
  takeShortcut(
    {
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      ...init,
      getModifierState: (k: string) => k === 'AltGraph' && !!altGraph,
      preventDefault: () => (prevented = true)
    },
    (c) => ran.push(c),
    mac
  )
  return { ran, prevented }
}

describe('takeShortcut on other keyboards', () => {
  it('opens Today and Flashcards from the upper row of a French or Czech keyboard', () => {
    expect(shortcut({ key: '&', code: 'Digit1', ctrlKey: true }).ran).toEqual(['today'])
    expect(shortcut({ key: 'é', code: 'Digit2', ctrlKey: true }).ran).toEqual(['study'])
    expect(shortcut({ key: '+', code: 'Digit1', ctrlKey: true }).ran).toEqual(['today'])
    expect(shortcut({ key: 'ě', code: 'Digit2', ctrlKey: true }).ran).toEqual(['study'])
    expect(shortcut({ key: '&', code: 'Digit1', metaKey: true }, true).ran).toEqual(['today'])
  })

  it('finds and makes notes from a Russian, Greek or Hebrew keyboard', () => {
    expect(shortcut({ key: 'л', code: 'KeyK', ctrlKey: true }).ran).toEqual(['search'])
    expect(shortcut({ key: 'т', code: 'KeyN', ctrlKey: true }).ran).toEqual(['new-note'])
    expect(shortcut({ key: 'Л', code: 'KeyK', ctrlKey: true, shiftKey: true }).ran).toEqual(['search'])
    expect(shortcut({ key: 'б', code: 'Comma', ctrlKey: true }).ran).toEqual(['settings'])
    expect(shortcut({ key: 'κ', code: 'KeyK', ctrlKey: true }).ran).toEqual(['search'])
    expect(shortcut({ key: 'ν', code: 'KeyN', metaKey: true }, true).ran).toEqual(['new-note'])
    expect(shortcut({ key: 'ל', code: 'KeyK', ctrlKey: true }).ran).toEqual(['search'])
    expect(shortcut({ key: 'מ', code: 'KeyN', ctrlKey: true }).ran).toEqual(['new-note'])
  })

  it('takes a held key once on every keyboard', () => {
    expect(shortcut({ key: 'л', code: 'KeyK', ctrlKey: true, repeat: true })).toEqual({ ran: [], prevented: true })
  })

  it('reads the letter first, so a Latin letter keeps its own meaning wherever its key sits', () => {
    // German and Swiss: z sits where y is in English; Turkish F: k sits on J and m on K.
    expect(shortcut({ key: 'z', code: 'KeyY', ctrlKey: true })).toEqual({ ran: [], prevented: false })
    expect(shortcut({ key: 'k', code: 'KeyJ', ctrlKey: true }).ran).toEqual(['search'])
    expect(shortcut({ key: 'm', code: 'KeyK', ctrlKey: true })).toEqual({ ran: [], prevented: false })
    expect(shortcut({ key: 'k', code: 'KeyK', ctrlKey: true }).ran).toEqual(['search'])
    expect(shortcut({ key: '1', code: 'Digit1', ctrlKey: true }).ran).toEqual(['today'])
    expect(shortcut({ key: '1', code: 'Numpad1', ctrlKey: true }).ran).toEqual(['today'])
  })

  it('leaves the upper row with Shift as it was on English, German and Swiss keyboards', () => {
    expect(shortcut({ key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true })).toEqual({ ran: [], prevented: false })
    expect(shortcut({ key: '"', code: 'Digit2', ctrlKey: true, shiftKey: true })).toEqual({ ran: [], prevented: false })
    expect(shortcut({ key: '+', code: 'Digit1', ctrlKey: true, shiftKey: true })).toEqual({ ran: [], prevented: false })
    expect(shortcut({ key: '1', code: 'Digit1', ctrlKey: true, shiftKey: true }).ran).toEqual(['today'])
  })

  it('leaves AltGr, other keys and an input method alone', () => {
    // Windows reports AltGr as Ctrl and Alt; elsewhere it is a modifier state of its own.
    expect(shortcut({ key: 'ł', code: 'KeyL', ctrlKey: true, altKey: true })).toEqual({ ran: [], prevented: false })
    expect(shortcut({ key: '~', code: 'Digit1', ctrlKey: true, altGraph: true })).toEqual({ ran: [], prevented: false })
    expect(shortcut({ key: 'Process', code: 'KeyK', ctrlKey: true })).toEqual({ ran: [], prevented: false })
    expect(shortcut({ key: 'л', code: 'KeyK' })).toEqual({ ran: [], prevented: false })
    expect(shortcut({ key: 'л', code: 'KeyK', ctrlKey: true }, true)).toEqual({ ran: [], prevented: false })
    expect(shortcut({ key: 'и', code: 'KeyB', ctrlKey: true })).toEqual({ ran: [], prevented: false })
    expect(shortcut({ key: '.', code: 'Slash', metaKey: true }, true)).toEqual({ ran: [], prevented: false })
  })
})

describe('reviewKey on other keyboards', () => {
  const grade = (key: string, code: string, mods: { shiftKey?: boolean; altGraph?: boolean } = {}): ReturnType<typeof reviewKey> =>
    reviewKey({ key, code, shiftKey: !!mods.shiftKey, target: { tagName: 'BODY' } as unknown as EventTarget, getModifierState: (k) => k === 'AltGraph' && !!mods.altGraph }, true)

  it('grades with the keys 1 to 4 of a French or Czech upper row', () => {
    expect(['&', 'é', '"', "'"].map((k, i) => grade(k, `Digit${i + 1}`))).toEqual(['again', 'hard', 'good', 'easy'])
    expect(['+', 'ě', 'š', 'č'].map((k, i) => grade(k, `Digit${i + 1}`))).toEqual(['again', 'hard', 'good', 'easy'])
    expect(grade('1', 'Digit1', { shiftKey: true })).toBe('again')
  })

  it('grades nothing from the upper row with Shift or AltGr, beyond 4, or from a letter', () => {
    expect(grade('!', 'Digit1', { shiftKey: true })).toBe(null)
    expect(grade('+', 'Digit1', { shiftKey: true })).toBe(null)
    expect(grade('~', 'Digit2', { altGraph: true })).toBe(null)
    expect(grade('(', 'Digit5')).toBe(null)
    expect(grade('à', 'Digit0')).toBe(null)
    expect(grade('л', 'KeyK')).toBe(null)
    expect(grade('a', 'KeyQ')).toBe(null)
    expect(grade('4', 'Numpad4')).toBe('easy')
  })

  it('still only shows the answer before it is shown', () => {
    expect(reviewKey({ key: '&', code: 'Digit1', target: null }, false)).toBe(null)
  })
})
