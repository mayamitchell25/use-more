import { test } from 'node:test'
import assert from 'node:assert/strict'
import { plan, planCollapse } from '../src/label-core.js'

// five 20px lines in a 300px-wide content box at x 0..300; each line's right edge given
const lay = (rights, extra = {}) => ({
  lh: 20, contentLeft: 0, contentRight: 300, bottomInset: 0, dir: 'ltr', space: 4,
  lines: rights.map((r, i) => ({ top: i * 20, bottom: i * 20 + 20, left: 0, right: r, endChar: (i + 1) * 50, lastWord: i === 1 ? 'back.' : 'word' })),
  ...extra,
})
const trig = { width: 60, height: 20 }

test('inline when the trigger fits in line N’s leftover space', () => {
  const p = plan(lay([290, 200, 280, 270, 120]), { lines: 2, trigger: trig })
  assert.equal(p.placement, 'inline')
  assert.equal(p.cut, 1)
  assert.equal(p.x, 204)                   // a space after the last word: nothing evicted
  assert.equal(p.collapsedHeight, 40)
  assert.equal(p.endsSentence, true)
})

test('below when it doesn’t fit, never evicting a word', () => {
  const p = plan(lay([290, 250, 280, 270, 120]), { lines: 2, trigger: trig })
  assert.equal(p.placement, 'below')
  assert.equal(p.x, 0)
  assert.equal(p.y, 40)
  assert.equal(p.rowHeight, 20)
})

test('exact fit counts, with half a pixel of tolerance', () => {
  assert.equal(plan(lay([290, 236.4, 280, 270, 120]), { lines: 2, trigger: trig }).placement, 'inline')
  assert.equal(plan(lay([290, 237, 280, 270, 120]), { lines: 2, trigger: trig }).placement, 'below')
})

test('hysteresis keeps an inline trigger inline across a 3px wobble', () => {
  assert.equal(plan(lay([290, 238, 280, 270, 120]), { lines: 2, trigger: trig, prev: 'inline' }).placement, 'inline')
  assert.equal(plan(lay([290, 238, 280, 270, 120]), { lines: 2, trigger: trig, prev: 'below' }).placement, 'below')
})

test('no cut when the text already fits', () => {
  assert.equal(plan(lay([290, 200]), { lines: 2, trigger: trig }), null)
})

test('grace: no cut when hiding one line would only make room for the trigger row', () => {
  assert.equal(plan(lay([290, 250, 120]), { lines: 2, trigger: trig }), null)            // saves 20 - 20 = 0
  assert.ok(plan(lay([290, 200, 120]), { lines: 2, trigger: trig }))                     // inline: saves a line
  assert.equal(plan(lay([290, 200, 120]), { lines: 2, trigger: trig, grace: 2 }), null)
})

test('grace never shows more than maxChars: a text over the limit is always cut', () => {
  // 4 lines ending at 50/100/150/200 chars; a 180 ceiling snaps back to 3 lines, and the trigger's row
  // below makes it as tall as the whole text, which grace alone would leave uncut
  const p = plan(lay([290, 290, 290, 120]), { lines: 99, maxChars: 180, trigger: trig })
  assert.ok(p)
  assert.equal(p.shown, 3)
  assert.equal(p.placement, 'below')
  // within the limit, grace still decides
  assert.equal(plan(lay([290, 250, 120]), { lines: 2, maxChars: 500, trigger: trig }), null)
})

test('maxChars snaps back to the last whole line within it', () => {
  const p = plan(lay([290, 200, 280, 270, 120]), { lines: 4, maxChars: 120, trigger: trig })
  assert.equal(p.shown, 2)                 // lines end at 50, 100, 150…: 120 falls in line 3
  assert.equal(plan(lay([290, 200, 280, 270, 120]), { lines: 4, maxChars: 10, trigger: trig }).shown, 1)   // at least one line
})

test('rtl: the leftover space is on the left', () => {
  const l = lay([0, 0, 0, 0, 0])
  l.dir = 'rtl'
  l.lines = l.lines.map((x, i) => ({ ...x, left: i === 1 ? 100 : 10, right: 300 }))
  const p = plan(l, { lines: 2, trigger: trig })
  assert.equal(p.placement, 'inline')
  assert.equal(p.x, 100 - 4 - 60)
  const b = plan(lay([0, 0, 0, 0, 0], { dir: 'rtl' }), { lines: 2, trigger: trig })
  assert.equal(b.placement, 'below')
  assert.equal(b.x, 240)
})

test('a tall line (emoji, chip) clips at its own bottom', () => {
  const l = lay([290, 200, 280, 270, 120])
  l.lines[1] = { ...l.lines[1], bottom: 46 }
  assert.equal(plan(l, { lines: 2, trigger: trig }).collapsedHeight, 46)
})

test('placement: below forces a row even when it would fit', () => {
  assert.equal(plan(lay([290, 100, 280, 270, 120]), { lines: 2, trigger: trig, placement: 'below' }).placement, 'below')
})

test('collapse trigger: inline after the full text’s last line when it fits', () => {
  const c = planCollapse(lay([290, 200, 280, 270, 120]), { trigger: trig })
  assert.equal(c.placement, 'inline')
  assert.equal(c.x, 124)
  assert.equal(c.y, 80)
  assert.equal(c.rowHeight, 0)
})

test('collapse trigger: on a row below when the last line is full', () => {
  const c = planCollapse(lay([290, 200, 280, 270, 250]), { trigger: trig })
  assert.equal(c.placement, 'below')
  assert.equal(c.x, 0)
  assert.equal(c.y, 100)
  assert.equal(c.rowHeight, 20)
})

test('collapse trigger: rtl leftover on the left', () => {
  const l = lay([300, 300, 300, 300, 300], { dir: 'rtl' })
  l.lines[4] = { ...l.lines[4], left: 200 }
  const c = planCollapse(l, { trigger: trig })
  assert.equal(c.placement, 'inline')
  assert.equal(c.x, 200 - 4 - 60)
})

const blank = (l, i) => ({ ...l, blank: true, left: 0, right: 0, lastWord: '', endChar: l.endChar })

test('blank lines count toward N', () => {
  const l = lay([290, 120, 0, 280, 270, 250])
  l.lines[2] = blank(l.lines[2])
  const p = plan(l, { lines: 4, trigger: trig })
  assert.equal(p.shown, 4)
  assert.equal(p.cut, 3)
})

test('a blank line N steps the cut back to the last line with text', () => {
  const l = lay([290, 120, 0, 280, 270, 250])
  l.lines[2] = blank(l.lines[2])
  const p = plan(l, { lines: 3, trigger: trig })
  assert.equal(p.cut, 1)
  assert.equal(p.shown, 2)
  assert.equal(p.hidden, 4)
  assert.equal(p.placement, 'inline')   // after line 2's last word, never on the empty row
  assert.equal(p.collapsedHeight, 40)
})

test('inline trigger sits on line N’s baseline when both are known', () => {
  const l = lay([290, 200, 120, 270, 250])
  l.lines[2] = { ...l.lines[2], baseline: 55 }
  const p = plan(l, { lines: 3, trigger: { width: 60, height: 14, baseline: 11 } })
  assert.equal(p.placement, 'inline')
  assert.equal(p.y, 44)
})

test('a trigger wider than the column goes below', () => {
  const l = lay([290, 200, 0, 270, 250])
  l.lines[2] = { ...l.lines[2], right: 0 }   // even with the whole line free
  const p = plan(l, { lines: 3, trigger: { width: 400, height: 20 } })
  assert.equal(p.placement, 'below')
})

test('collapse trigger skips a trailing blank line', () => {
  const l = lay([290, 200, 120, 0])
  l.lines[3] = blank(l.lines[3])
  const c = planCollapse(l, { trigger: trig })
  assert.equal(c.placement, 'inline')
  assert.equal(c.x, 124)
})

test('line 1 shows whole when it alone runs past maxChars', () => {
  const p = plan(lay([290, 200, 280, 270, 120]), { lines: 3, maxChars: 30, trigger: trig })
  assert.equal(p.cut, 0)
  assert.equal(p.shown, 1)
})

test('placement below also holds for the collapse trigger', () => {
  const free = planCollapse(lay([290, 200, 280, 270, 120]), { trigger: trig })
  const forced = planCollapse(lay([290, 200, 280, 270, 120]), { trigger: trig, placement: 'below' })
  assert.equal(free.placement, 'inline')
  assert.equal(forced.placement, 'below')
})
