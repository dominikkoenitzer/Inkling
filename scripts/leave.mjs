// Proves on the real app that a card and a deck name still being typed are saved when the window closes.
// Each round types without leaving the field, ends the app one way, and reads the same profile in a new start.
// Needs `bun run build` first.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const electronDir = join(root, 'node_modules', 'electron')
const electron = join(electronDir, 'dist', readFileSync(join(electronDir, 'path.txt'), 'utf8').trim())
const sandbox = process.platform === 'linux' ? ['--no-sandbox'] : []

const evalOf = (body) => `
(async function () {
  const until = (what, look) => new Promise((res, rej) => {
    const end = Date.now() + 20000
    const tick = () => {
      const found = look()
      if (found) return res(found)
      if (Date.now() > end) return rej(new Error('waited in vain for ' + what))
      setTimeout(tick, 50)
    }
    tick()
  })
  const type = (input, text) => {
    input.focus()
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  try {
    await until('the app', () => window.__app && window.inkling)
    const api = window.inkling
    const field = (label, value) => until(label + ' ' + value, () =>
      [...document.querySelectorAll('[aria-label="' + label + '"]')].find((i) => i.value === value))
${body}
  } catch (e) {
    return 'error ' + e.message
  }
})()
`

function launch(profile, body) {
  const resultFile = join(profile, 'result.txt')
  rmSync(resultFile, { force: true })
  const run = spawnSync(electron, [root, ...sandbox], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: undefined,
      INKLING_USERDATA: profile,
      INKLING_SCREENSHOT: join(profile, 'shot.png'),
      INKLING_EVAL: evalOf(body),
      INKLING_EVAL_RESULT: resultFile
    },
    stdio: 'ignore',
    timeout: 90_000
  })
  return { status: run.status, result: existsSync(resultFile) ? readFileSync(resultFile, 'utf8') : '' }
}

const edit = (label, from, to, end) => `
    const deck = await api.decks.create(await api.notebooks.home(), 'Deck before')
    await api.decks.addCard(deck.id, 'front before', 'back before')
    window.__app.getState().openDeck(deck.id)
    type(await field('${label}', '${from}'), '${to}')
    await new Promise((res) => setTimeout(res, 300))
    ${end}
`
const read = `
    const deck = (await api.decks.list()).find((d) => d.name.startsWith('Deck '))
    const card = (await api.decks.cards(deck.id))[0]
    return [deck.name, card.front, card.back].join('|')
`
const ends = {
  'the app quits': `return 'typed'`,
  'the window closes': `window.close(); await new Promise(() => {})`
}
const edits = [
  ['a card', 'Front', 'front before', 'front after', 'Deck before|front after|back before'],
  ['a deck name', 'Deck name', 'Deck before', 'Deck after', 'Deck after|front before|back before']
]

let failed = 0
for (const [end, code] of Object.entries(ends)) {
  for (const [what, label, from, to, want] of edits) {
    const profile = mkdtempSync(join(tmpdir(), 'inkling-leave-'))
    const typed = launch(profile, edit(label, from, to, code))
    const after = launch(profile, read)
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
    const ok = after.result === want && !typed.result.startsWith('error')
    if (!ok) failed++
    console.log(`${ok ? 'PASS' : 'FAIL'} ${what} in the middle of an edit is saved when ${end}${ok ? '' : ` (exit ${typed.status}, ${typed.result || 'no result'}; stored: ${after.result})`}`)
  }
}
if (failed) process.exit(1)
