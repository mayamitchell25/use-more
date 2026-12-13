/*
  The label trigger's plan: pure, no DOM. Given the text's measured lines, decide where to cut and where the
  app's own trigger ("… more", "See more", "Show more") goes.

  The rules:
  - The text is never re-laid out. The cut is a line boundary of the full text as it already wraps, so no
    word ever leaves line N to make room for the trigger, and nothing backfills when it opens.
  - The trigger goes inline, in line N's natural leftover space, only when it fits there with a word gap.
    Otherwise it drops onto a row of its own under line N. It never pushes a word.
  - A character ceiling (maxChars) snaps back to the last line that ends within it. Line 1 always shows
    whole, even when it alone runs past the ceiling: a cut never falls inside a line.
  - If cutting would save less than `grace` lines of height (the trigger's own row counted), nothing is cut,
    unless the whole text runs past maxChars: then the cut stays.
  - A collapse trigger ("See less") is opt-in: none is added by default (X and Instagram just hide the
    trigger once open). When the app passes one, planCollapse() places it after the full text's last line
    by the same rule: inline in that line's leftover space when it fits, else on a row of its own beneath.

  - Blank lines (an empty line between paragraphs of one block, from <br><br> or a pre-line "\n\n") count
    toward N, as they do on X and Facebook. If line N is blank, the cut steps back to the last line with
    text, so a collapsed post never ends on an empty row and the trigger always follows a word.
  - An inline trigger sits on line N's baseline when both baselines are known, else centred on the line.
  - A trigger wider than the text column can only go below (the engine lets it wrap to the column).

  layout (from measure(), in the element's own px, relative to its border box):
    lines: [{ top, bottom, left, right, endChar, lastWord, baseline?, blank? }]   top/bottom: the line box,
      never less than the line-height; baseline: the last word's baseline; blank: an empty line
    lh, contentLeft, contentRight, bottomInset (padding + border under the text), dir, space (a space's width)
*/

// a line that ends a sentence: the app may want "more" rather than "… more" after it
export const SENTENCE_END = /[.!?…。！？]["'”’»)\]]*$/

export function plan(layout, o = {}) {
  const { lines, lh, contentLeft, contentRight, bottomInset = 0, dir, space = 4 } = layout
  const L = lines.length
  if (!L) return null
  let n = Math.min(Math.max(1, Math.floor(o.lines ?? 3)), L)
  if (o.maxChars != null) {
    let fit = 0
    while (fit < L && lines[fit].endChar <= o.maxChars) fit++
    n = Math.min(n, Math.max(1, fit))   // snap back to the last whole line within the ceiling
  }
  if (n >= L) return null

  let cut = n - 1
  while (cut > 0 && lines[cut].blank) cut--   // never end a collapsed post on an empty row
  if (lines[cut].blank) return null
  n = cut + 1
  const last = lines[cut]
  const tw = o.trigger?.width ?? 0, th = o.trigger?.height ?? lh
  const gap = o.gap ?? space
  const collapsedHeight = last.bottom + bottomInset
  const fullHeight = Math.max(...lines.map(l => l.bottom)) + bottomInset
  const at = spot(layout, last, collapsedHeight, { width: tw, height: th, baseline: o.trigger?.baseline }, gap, o.prev, o.placement)
  const overLimit = o.maxChars != null && lines[L - 1].endChar > o.maxChars
  if (!overLimit && fullHeight - (collapsedHeight + at.rowHeight) < (o.grace ?? 1) * lh - 0.5) return null   // not worth a cut
  return {
    cut, shown: n, hidden: L - n, ...at,
    collapsedHeight, fullHeight,
    endsSentence: SENTENCE_END.test(last.lastWord ?? ''),
  }
}

/* Where an opt-in collapse trigger goes once the text is open: after the full text's last line, by the same
   inline-or-below rule. Returns { placement, x, y, rowHeight }, or null when there are no lines. */
export function planCollapse(layout, o = {}) {
  const { lines, lh, bottomInset = 0, space = 4 } = layout
  const words = lines.filter(l => !l.blank)
  if (!words.length) return null
  const last = words.reduce((a, l) => (l.bottom > a.bottom ? l : a))
  const fullHeight = Math.max(...lines.map(l => l.bottom)) + bottomInset
  const t = { width: o.trigger?.width ?? 0, height: o.trigger?.height ?? lh, baseline: o.trigger?.baseline }
  return spot(layout, last, fullHeight, t, o.gap ?? space, o.prev, o.placement)
}

/* a trigger after `last`: in its leftover space (start-to-end: right in ltr, left in rtl) when it fits with
   a word gap, else on a row of its own under `bottom` (the element's height there), aligned to the text's start */
function spot({ lh, contentLeft, contentRight, dir }, last, bottom, t, gap, prev, force) {
  const rtl = dir === 'rtl'
  const leftover = rtl ? last.left - contentLeft : contentRight - last.right
  // a little hysteresis, so a width right at the threshold doesn't flip the trigger back and forth while resizing
  const slack = prev === 'inline' ? 3 : 0
  const fits = leftover + slack + 0.5 >= gap + t.width && t.width <= contentRight - contentLeft
  const placement = force === 'below' || !fits ? 'below' : 'inline'
  const rowHeight = placement === 'below' ? Math.max(t.height, lh) : 0
  const x = placement === 'inline'
    ? (rtl ? last.left - gap - t.width : last.right + gap)
    : (rtl ? Math.max(contentLeft, contentRight - t.width) : contentLeft)
  // inline: baseline to baseline, so a trigger in another size or font still sits on line N's text
  const y = placement === 'inline'
    ? (last.baseline != null && t.baseline != null ? last.baseline - t.baseline : (last.top + last.bottom) / 2 - t.height / 2)
    : bottom + (rowHeight - t.height) / 2
  return { placement, x, y, rowHeight }
}
