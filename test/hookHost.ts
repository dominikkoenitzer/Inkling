import * as React from 'react'

// Runs a function component without a DOM: hooks answered here, effects run after each render, handlers callable.
type Slot = { value?: unknown; current?: unknown; deps?: unknown[]; cleanup?: () => void }
const internals = (React as unknown as Record<string, { H: unknown }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE

export interface Element {
  type: unknown
  props: Record<string, unknown> & { children?: unknown }
}

export function hostComponent<P>(component: (props: P) => unknown, props: P): { render(): void; find(test: (e: Element) => boolean): Element[] } {
  const slots: Slot[] = []
  let at = 0
  let dirty = false
  let effects: Array<() => void> = []
  let tree: unknown = null
  const changed = (a?: unknown[], b?: unknown[]): boolean => !a || !b || a.length !== b.length || a.some((d, i) => !Object.is(d, b[i]))
  const effect = (fn: () => unknown, deps?: unknown[]): void => {
    const k = at++
    const prev = slots[k]
    if (prev && !changed(deps, prev.deps)) return
    effects.push(() => {
      prev?.cleanup?.()
      const cleanup = fn()
      slots[k] = { deps, cleanup: typeof cleanup === 'function' ? (cleanup as () => void) : undefined }
    })
  }
  const memo = (make: () => unknown, deps: unknown[]): unknown => {
    const k = at++
    if (!slots[k] || changed(deps, slots[k].deps)) slots[k] = { value: make(), deps }
    return slots[k].value
  }
  const dispatcher = {
    useState(init: unknown) {
      const k = at++
      if (!slots[k]) slots[k] = { value: typeof init === 'function' ? (init as () => unknown)() : init }
      const slot = slots[k]
      return [
        slot.value,
        (next: unknown) => {
          const value = typeof next === 'function' ? (next as (v: unknown) => unknown)(slot.value) : next
          if (!Object.is(value, slot.value)) {
            slot.value = value
            dirty = true
          }
        }
      ]
    },
    useRef(init: unknown) {
      const k = at++
      if (!slots[k]) slots[k] = { current: init }
      return slots[k]
    },
    useEffect: effect,
    useLayoutEffect: effect,
    useInsertionEffect: effect,
    useCallback: (fn: unknown, deps: unknown[]) => memo(() => fn, deps),
    useMemo: memo,
    useId: () => memo(() => `:r${at}:`, []),
    useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => (at++, get()),
    useDebugValue: () => {}
  }
  const once = (): void => {
    at = 0
    effects = []
    const before = internals.H
    internals.H = dispatcher
    try {
      tree = component(props)
    } finally {
      internals.H = before
    }
    for (const run of effects) run()
  }
  return {
    // Renders until no state changes any more, the way React settles after an event.
    render() {
      let rounds = 0
      do {
        dirty = false
        once()
        if (++rounds > 50) throw new Error('render loop')
      } while (dirty)
    },
    find(test) {
      const out: Element[] = []
      const walk = (n: unknown): void => {
        if (Array.isArray(n)) return n.forEach(walk)
        if (!n || typeof n !== 'object' || !('props' in n)) return
        if (test(n as Element)) out.push(n as Element)
        walk((n as Element).props.children)
      }
      walk(tree)
      return out
    }
  }
}
