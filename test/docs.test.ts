import { describe, expect, it } from 'vitest'
import fs from 'fs'
import { join } from 'path'
import { nextBackupName } from '../src/main/backupNames'
import { takeShortcut } from '../src/renderer/src/lib/keys'
import { schedule } from '../src/shared/fsrs'

// Reads the documents as shipped, so a sentence that tells someone what to do is checked against the code.
const root = join(import.meta.dirname, '..')
const read = (file: string): string => fs.readFileSync(join(root, file), 'utf8')
const readme = read('README.md')
const skill = read('site/skill/inkling/SKILL.md')
const data = read('site/skill/inkling/references/data.md')

describe('the backup names in the documents', () => {
  it('match the names the app and the MCP server give their copies', () => {
    const named = [...data.matchAll(/`backups\/((inkling|assistant)-[^`]+)`/g)]
    expect(named.map((m) => m[2]).sort()).toEqual(['assistant', 'inkling'])
    for (const [, pattern, prefix] of named) {
      const shape = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/YYYY|MM|DD|HH|SS|N/g, '\\d+')}$`)
      expect(nextBackupName([`${prefix}-4.db`], prefix)).toMatch(shape)
    }
  })

  it('do not promise a date in the name of an assistant copy', () => {
    for (const doc of [readme, skill]) {
      const sentence = doc.split('\n').find((line) => line.includes('`assistant-`'))
      expect(sentence).toBeDefined()
      expect(sentence).not.toMatch(/date/)
    }
  })
})

describe('the Mac keys in the skill', () => {
  it('claim nothing for Control that only Command does there', () => {
    const ran: string[] = []
    for (const key of ['k', 'n', '1', '2', ',']) {
      takeShortcut({ key, ctrlKey: true, metaKey: false, altKey: false, repeat: false, preventDefault: () => undefined }, (c) => ran.push(c), true)
    }
    expect(ran).toEqual([])
    expect(skill).not.toMatch(/work with either key/)
  })
})

describe('the review rules in the skill', () => {
  it('say what Again does: the card stays due, with no wait of minutes', () => {
    const now = new Date('2026-08-16T12:00:00.000Z')
    for (const card of [
      { state: 'new' as const, stability: null, difficulty: null, lastReview: null },
      { state: 'review' as const, stability: 20, difficulty: 5, lastReview: '2026-07-27T12:00:00.000Z' }
    ]) {
      const r = schedule(card, 1, now)
      expect(r.scheduledDays).toBe(0)
      expect(Date.parse(r.due)).toBeLessThanOrEqual(now.getTime())
    }
    expect(skill).not.toMatch(/Again brings the card back in 10 minutes/)
    expect(skill).toMatch(/Again keeps the card due today/)
  })
})

describe('the toolbar names in the skill', () => {
  // The names the buttons above a note show and give a screen reader: the part of a tooltip before its shortcut, or the label.
  const editor = read('src/renderer/src/components/notes/PageEditor.tsx')
  const toolbar = editor.slice(editor.indexOf('function Toolbar('), editor.indexOf('function Divider('))
  const names = new Set([
    ...[...toolbar.matchAll(/title=\{`([^`·]+?) ·/g)].map((m) => m[1]),
    ...[...toolbar.matchAll(/(?:label|title)="([^"]+)"/g)].map((m) => m[1])
  ])

  it('lists only buttons the toolbar has', () => {
    expect(names.has('Bold')).toBe(true)
    const sentence = skill.split('\n').find((line) => line.startsWith('- The toolbar above the body has '))!
    const listed = sentence.replace('- The toolbar above the body has ', '').replace(/\.$/, '').split(/, | and /)
    expect(listed.filter((name) => !names.has(name))).toEqual([])
  })

  it('tells the user to click only buttons the toolbar has', () => {
    const clicked = [...skill.matchAll(/\bclick(?:s|ing)? ([A-Z][\w-]*(?: [a-z][\w-]*)?)/g)].map((m) => m[1])
    expect(clicked.length).toBeGreaterThan(0)
    expect(clicked.filter((said) => ![...names].some((name) => said === name || said.startsWith(`${name} `)))).toEqual([])
  })

  it('match the button the MCP server tells the assistant about', () => {
    const server = read('src/main/mcp/server.ts') + read('src/main/mcp/tools.ts')
    const told = [...server.matchAll(/the ([A-Z][\w-]*(?: [a-z][\w-]*)*) button|press ([A-Z][\w-]*(?: [a-z][\w-]*)*) in the note/g)].map((m) => m[1] ?? m[2])
    expect(told.length).toBeGreaterThan(0)
    expect(told.filter((name) => !names.has(name))).toEqual([])
  })
})
