import { describe, expect, it } from 'vitest'
import { hostComponent, type Element } from './hookHost'
import type { AssistantStatus } from '../src/shared/types'

const row = (state: AssistantStatus['state']): AssistantStatus => ({ id: 'desktop', name: 'Desktop app', state, file: 'desktop.json' })
let onDisk: AssistantStatus[] = [row('off')]
;(globalThis as unknown as { window: unknown }).window = {
  inkling: {
    assistants: {
      list: async () => onDisk,
      connect: async () => {
        throw new Error("Error invoking remote method 'assistants.connect': Error: The assistant's settings file is not valid JSON, so it was left alone.")
      },
      disconnect: async () => {
        throw new Error("Error invoking remote method 'assistants.disconnect': Error: Could not write the assistant's settings file.")
      }
    }
  }
}
;(globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = '0.0.0'

const { SettingsModal } = await import('../src/renderer/src/components/shell/SettingsModal')
const { useApp } = await import('../src/renderer/src/stores/app')

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const textOf = (n: unknown): string =>
  Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' && 'props' in n ? textOf((n as Element).props.children) : typeof n === 'string' ? n : ''

async function assistants(): Promise<{ text(): string; press(label: string): Promise<void> }> {
  const modal = hostComponent(SettingsModal as (p: object) => unknown, {})
  modal.render()
  const inner = modal.find((e) => typeof e.type === 'function' && (e.type as { name: string }).name === 'Assistants')[0]
  const host = hostComponent(inner.type as (p: object) => unknown, {})
  host.render()
  await tick()
  host.render()
  const all = (): Element[] => host.find(() => true)
  return {
    text: () => all().map((e) => (e.type === 'p' ? textOf(e.props.children) : '')).join('|'),
    press: async (label) => {
      const button = all().find((e) => typeof e.type === 'function' && textOf(e.props.children) === label)
      if (!button) throw new Error(`no ${label} button`)
      ;(button.props.onClick as () => void)()
      for (let i = 0; i < 3; i++) await tick()
      host.render()
    }
  }
}

describe('an assistant row in Settings after Connect or Disconnect fails', () => {
  it('shows what the settings file holds now, not what it held when Settings opened', async () => {
    onDisk = [row('off')]
    const view = await assistants()
    expect(view.text()).toContain('Not connected')
    onDisk = [row('unreadable')]
    await view.press('Connect')
    expect(useApp.getState().toast?.message).toMatch(/^The assistant's settings file is not valid JSON/)
    expect(view.text()).toContain('Its settings file cannot be read')
    expect(view.text()).not.toContain('Not connected')
  })

  it('drops the row of an app taken off the computer since', async () => {
    onDisk = [row('on')]
    const view = await assistants()
    onDisk = [row('missing')]
    await view.press('Disconnect')
    expect(view.text()).not.toContain('Desktop app')
  })
})
