import { describe, it, expect } from 'vitest'
import { clozeNumbers, hasCloze, renderCloze, separatorIndex } from '../src/shared/cloze'

describe('clozeNumbers', () => {
  it('lists each cloze number once, in order', () => {
    expect(clozeNumbers('{{c2::b}} and {{c1::a}} and {{c2::c}}')).toEqual([1, 2])
  })
  it('is empty for plain text and for broken or empty markup', () => {
    expect(clozeNumbers('Mitochondria :: the powerhouse')).toEqual([])
    expect(clozeNumbers('{{c1::}} {{c0::x}} {{c1:x}} {{cx::y}}')).toEqual([])
    expect(hasCloze('{{c1::x}}')).toBe(true)
  })
})

describe('renderCloze', () => {
  const text = 'The {{c1::mitochondria}} is the {{c2::powerhouse::what?}} of the cell'

  it('hides only the asked cloze and shows the others as text', () => {
    expect(renderCloze(text, 1, false)).toEqual([
      { text: 'The ', kind: 'plain' },
      { text: '[…]', kind: 'blank' },
      { text: ' is the powerhouse of the cell', kind: 'plain' }
    ])
  })
  it('shows the hint in the blank', () => {
    expect(renderCloze(text, 2, false)[1]).toEqual({ text: '[what?]', kind: 'blank' })
  })
  it('reveals the answer in place', () => {
    expect(renderCloze(text, 2, true)).toEqual([
      { text: 'The mitochondria is the ', kind: 'plain' },
      { text: 'powerhouse', kind: 'answer' },
      { text: ' of the cell', kind: 'plain' }
    ])
  })
  it('hides every span of the same number', () => {
    const parts = renderCloze('{{c1::a}}, {{c1::b}}', 1, false)
    expect(parts.filter((p) => p.kind === 'blank')).toHaveLength(2)
  })
})

describe('separatorIndex', () => {
  it('skips the :: inside cloze markup', () => {
    const line = 'The {{c1::cell}} wall :: plants only'
    expect(separatorIndex(line)).toBe(line.indexOf(' :: ') + 1)
    expect(separatorIndex('{{c1::a::hint}} only')).toBe(-1)
  })
  it('skips the :: inside a cloze with an empty answer', () => {
    expect(separatorIndex('Capital {{c1::}} is {{c2::Bern}}')).toBe(-1)
    const line = 'Capital {{c1:: }} is {{c2::Bern}} :: Switzerland'
    expect(separatorIndex(line)).toBe(line.indexOf(' :: ') + 1)
  })
  it('finds a plain separator', () => {
    expect(separatorIndex('Term :: Definition')).toBe(5)
  })
})

describe('braces inside a cloze', () => {
  it('keeps a formula with braces whole, in the question and in the answer', () => {
    expect(renderCloze('{{c1::x^{2}}} is a square', 1, false)).toEqual([
      { text: '[…]', kind: 'blank' },
      { text: ' is a square', kind: 'plain' }
    ])
    expect(renderCloze('{{c1::x^{2}}} is a square', 1, true)[0]).toEqual({ text: 'x^{2}', kind: 'answer' })
    expect(renderCloze('{{c1::\\frac{a}{b}}} is a fraction', 1, true)[0]).toEqual({ text: '\\frac{a}{b}', kind: 'answer' })
  })
  it('keeps code with braces whole, also with a hint and next to another cloze', () => {
    const text = 'In C, {{c1::int main() { return 0; }::a program}} and {{c2::{}}} is empty'
    expect(renderCloze(text, 1, false).map((p) => p.text)).toEqual(['In C, ', '[a program]', ' and {} is empty'])
    expect(renderCloze(text, 2, true).map((p) => p.text)).toEqual(['In C, int main() { return 0; } and ', '{}', ' is empty'])
    expect(clozeNumbers(text)).toEqual([1, 2])
  })
  it('ends at the first }} when the braces inside do not pair up, as before', () => {
    expect(renderCloze('{{c1::a { b}} rest', 1, true)).toEqual([
      { text: 'a { b', kind: 'answer' },
      { text: ' rest', kind: 'plain' }
    ])
    expect(renderCloze('{{c1::a}}} rest', 1, true).map((p) => p.text)).toEqual(['a', '} rest'])
  })
  it('reads an unpaired brace as before, also with a later }} in the text', () => {
    const jinja = 'Jinja: {{c1::{{}} opens a print tag, }} closes it'
    expect(renderCloze(jinja, 1, true).map((p) => p.text)).toEqual(['Jinja: ', '{{', ' opens a print tag, }} closes it'])
    const two = 'Tags open with {{c1::{{}} and {{c2::{%}}, and close with }} and %}'
    expect(renderCloze(two, 2, true).map((p) => p.text)).toEqual(['Tags open with {{ and ', '{%', ', and close with }} and %}'])
    expect(separatorIndex('{{c1::{{}} :: opens a Jinja print tag, }} closes it')).toBe(11)
  })
  it('takes only as many closing braces as the answer opened', () => {
    expect(renderCloze('{{c1::d = {"k": {"v": 1}}}} done', 1, true).map((p) => p.text)).toEqual(['d = {"k": {"v": 1}}', ' done'])
    expect(renderCloze('{{c1::x{a}}}} rest', 1, true).map((p) => p.text)).toEqual(['x{a}', '} rest'])
  })
})
