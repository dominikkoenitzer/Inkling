import { describe, expect, it } from 'vitest'
import fs from 'fs'
import { join } from 'path'
import { nextBackupName } from '../src/main/backupNames'
import { takeShortcut } from '../src/renderer/src/lib/keys'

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
