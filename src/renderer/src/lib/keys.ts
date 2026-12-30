import type { KeyboardEvent } from 'react'
import type { AppCommand } from '@shared/api'

const TEXT_ENTRY = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

/** On a Mac the app's shortcuts sit on Command and read as the system's glyphs. */
export const isMac = typeof navigator !== 'undefined' && /^Mac/.test(navigator.platform)

// Control, Option, Shift and Command, in the order the system writes them; Ctrl in a label means Command there.
const MAC_MODIFIERS: Record<string, string> = { Ctrl: '⌘', Alt: '⌥', Shift: '⇧' }
const MAC_ORDER = ['⌃', '⌥', '⇧', '⌘']
const MAC_KEYS: Record<string, string> = { Enter: '↩' }

/** A shortcut written as "Ctrl+Shift+8", as this keyboard labels it: unchanged, or "⇧⌘8" on a Mac. */
export function keyLabel(combo: string, mac = isMac): string {
  if (!mac || !combo.includes('+')) return combo
  const parts = combo.split('+')
  const key = parts.pop() as string
  const mods = parts.map((m) => MAC_MODIFIERS[m] ?? m).sort((a, b) => MAC_ORDER.indexOf(a) - MAC_ORDER.indexOf(b))
  return mods.join('') + (MAC_KEYS[key] ?? key)
}

/** A shortcut written as "Ctrl+K", in the names `aria-keyshortcuts` takes: "Meta+K" on a Mac. */
export function ariaKeys(combo: string, mac = isMac): string {
  return combo
    .split('+')
    .map((part) => (part === 'Ctrl' ? (mac ? 'Meta' : 'Control') : part))
    .join('+')
}

/** The key for the shortcuts list: F1, or Command and slash on a Mac, whose F1 needs fn. */
export function shortcutsKey(mac = isMac): string {
  return mac ? 'Ctrl+/' : 'F1'
}

/** The modifier of the app's own shortcuts: Command on a Mac, where Control edits text, and Ctrl elsewhere. */
export function isCommandKey(e: { ctrlKey: boolean; metaKey: boolean }, mac = isMac): boolean {
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey || e.metaKey
}

/**
 * Whether a keydown closes the sheet in front: Escape, and on a Mac also Command+W, which there
 * closes the frontmost panel before any window. Escape that drops a half-typed word stays with the input method.
 */
export function closesSheet(
  e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; isComposing: boolean },
  mac = isMac
): boolean {
  if (e.isComposing) return false
  if (e.key === 'Escape') return true
  return mac && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'w'
}

const COMMAND_KEYS: Record<string, AppCommand> = { k: 'search', n: 'new-note', '1': 'today', '2': 'study', ',': 'settings' }

/** Where a key sits, when its letter is not a Latin one (Russian, Greek) or the upper row writes no digit without Shift (French); never for AltGr. */
function keyPlace(e: { key: string; code?: string; shiftKey?: boolean; getModifierState?(key: string): boolean }): string | undefined {
  const code = e.code ?? ''
  if ([...e.key].length !== 1 || e.getModifierState?.('AltGraph')) return undefined
  const digit = /^Digit(\d)$/.exec(code)
  if (digit) return e.shiftKey || /\d/.test(e.key) ? undefined : digit[1]
  if (!/\p{L}/u.test(e.key) || /\p{Script=Latin}/u.test(e.key)) return undefined
  return code === 'Comma' ? ',' : /^Key([A-Z])$/.exec(code)?.[1].toLowerCase()
}

/**
 * A window keydown that is one of the app's shortcuts is taken from the page and runs once. A
 * held key is taken too, or a Mac hands each repeat on to the menu, which runs it again. A key
 * the editor already took stays its own.
 */
export function takeShortcut(
  e: {
    key: string
    code?: string
    ctrlKey: boolean
    metaKey: boolean
    altKey: boolean
    shiftKey?: boolean
    repeat: boolean
    defaultPrevented?: boolean
    getModifierState?(key: string): boolean
    preventDefault(): void
  },
  run: (command: AppCommand) => void,
  mac = isMac
): void {
  if (e.defaultPrevented) return
  let command: AppCommand | undefined
  if (e.key === 'F1') command = 'shortcuts'
  else if (isCommandKey(e, mac) && !e.altKey) {
    command = mac && e.key === '/' ? 'shortcuts' : COMMAND_KEYS[e.key.toLowerCase()]
    // The letter first, and where the key sits only when no letter names a shortcut.
    const place = command ? undefined : keyPlace(e)
    if (place) command = COMMAND_KEYS[place]
  }
  if (!command) return
  e.preventDefault()
  if (!e.repeat) run(command)
}

/**
 * Whether a window-level single-key shortcut should leave this keystroke alone: it is
 * going into a field, an open overlay owns the keyboard, a handler already took it, or it
 * is held with a modifier and so belongs to some other shortcut.
 */
export function ignoresShortcut(
  e: { target: EventTarget | null; defaultPrevented: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean },
  overlayOpen: boolean
): boolean {
  if (e.defaultPrevented || overlayOpen || e.ctrlKey || e.metaKey || e.altKey) return true
  const el = e.target as { tagName?: string; isContentEditable?: boolean } | null
  return !!el && (el.isContentEditable === true || TEXT_ENTRY.has(el.tagName ?? ''))
}

/** The one note Tab stops at, the open one or the first: a year of notes would take a Tab each. */
export function tabStop(ids: number[], open: number | null): number | undefined {
  return open !== null && ids.includes(open) ? open : ids[0]
}

/** Every element that might take focus from Tab; `canTab` says which really do. */
export const TAB_STOPS = 'a[href], button, input, select, textarea, [tabindex]'

/** Whether Tab reaches the element: in the order, not disabled, not inside something inert. */
export function canTab(el: { tabIndex: number; disabled?: boolean; closest: (selector: string) => unknown }): boolean {
  return el.tabIndex >= 0 && !el.disabled && !el.closest('[inert]')
}

/** Back: Alt+Left, Command+[ on a Mac, or a keyboard's own Back key. */
export function isBackKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }, mac = isMac): boolean {
  if (e.key === 'BrowserBack') return true
  if (e.shiftKey || e.ctrlKey) return false
  return mac ? e.metaKey && !e.altKey && e.key === '[' : e.altKey && !e.metaKey && e.key === 'ArrowLeft'
}

/** On the last screen of a review, Escape or Enter ends it; Enter on a button stays with the button. */
export function endsReview(e: { key: string; target: EventTarget | null }): boolean {
  if (e.key === 'Escape') return true
  const tag = (e.target as { tagName?: string } | null)?.tagName
  return e.key === 'Enter' && tag !== 'BUTTON' && tag !== 'A'
}

/**
 * What a key does on a card under review: Space or Enter shows the answer, then Enter or 3
 * grades it Good and 1 to 4 pick a grade; Esc stops. Enter on a focused button stays with it.
 */
export function reviewKey(
  e: { key: string; code?: string; shiftKey?: boolean; target: EventTarget | null; getModifierState?(key: string): boolean },
  showBack: boolean
): 'reveal' | 'again' | 'hard' | 'good' | 'easy' | 'finish' | null {
  if (e.key === 'Escape') return 'finish'
  const tag = (e.target as { tagName?: string } | null)?.tagName
  const enter = e.key === 'Enter' && tag !== 'BUTTON' && tag !== 'A'
  if (!showBack) return e.key === ' ' || enter ? 'reveal' : null
  if (enter) return 'good'
  // The digit written, or on a French keyboard the upper-row key that writes it with Shift.
  return (['again', 'hard', 'good', 'easy'] as const)[Number(/\d/.test(e.key) ? e.key : keyPlace(e)) - 1] ?? null
}

/** The row Up or Down moves to from row `at` of `count`; null when the key is not for the rows. */
export function nextRow(at: number, count: number, key: string): number | null {
  if (at < 0 || (key !== 'ArrowDown' && key !== 'ArrowUp')) return null
  return Math.max(0, Math.min(count - 1, at + (key === 'ArrowDown' ? 1 : -1)))
}

/**
 * Up and Down between the `[data-row]` rows inside the element, onto the control in the same
 * place in the next row, or its last one when it has fewer.
 */
export function stepRows(e: KeyboardEvent<HTMLElement>): void {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
  const from = e.target as HTMLElement
  const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-row]')).filter((r) => !r.closest('[inert]'))
  const row = from.closest<HTMLElement>('[data-row]')
  const to = row ? nextRow(rows.indexOf(row), rows.length, e.key) : null
  if (to === null || !row) return
  e.preventDefault()
  const stops = (r: HTMLElement): HTMLElement[] => Array.from(r.querySelectorAll<HTMLElement & { disabled?: boolean }>(TAB_STOPS)).filter(canTab)
  const next = stops(rows[to])
  next[Math.min(Math.max(stops(row).indexOf(from), 0), next.length - 1)]?.focus()
}

/** Whether a key lands on a focused button, which Space and Enter press by themselves. */
export function onButton(e: { target: EventTarget | null }): boolean {
  return (e.target as { tagName?: string } | null)?.tagName === 'BUTTON'
}

/**
 * Enter and Space on a focused `role="button"` element, the way a real button behaves. Keys
 * that start on a control nested inside it are left to that control.
 */
export function onActivateKey(run: () => void): (e: KeyboardEvent<HTMLElement>) => void {
  return (e) => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      run()
    }
  }
}

/** A keydown in a text field: Enter commits it, and Escape cancels its edit when `cancel` is given. */
export function editKey<T extends HTMLInputElement | HTMLTextAreaElement>(
  e: KeyboardEvent<T>,
  commit: (field: T) => void,
  cancel?: (field: T) => void
): void {
  // Enter that ends a word in an input method belongs to the input method.
  if (e.nativeEvent.isComposing) return
  if (e.key === 'Enter') {
    e.preventDefault()
    commit(e.currentTarget)
  } else if (e.key === 'Escape' && cancel) {
    e.preventDefault()
    cancel(e.currentTarget)
  }
}
