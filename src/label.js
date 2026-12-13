/*
  The label trigger, without React: keep your app's own "… more" / "See more" / "Show more" and still never
  make the reader jump back.

    attachLabel(textEl, triggerEl, { lines: 3, maxChars, grace: 1, placement: 'auto', collapseTrigger })

  textEl and triggerEl share a parent (it becomes the positioning box). The text is laid out once, in full,
  at its real width, and only clipped under line N, so no word moves, ever. The trigger is placed over line
  N's leftover space when it fits there, else on a row of its own beneath, and hides as the text opens.

  Collapsing is opt-in. By default nothing is added once the text is open (as X and Instagram do). Pass your
  own collapse trigger (Facebook's "See less") in the same parent as `collapseTrigger`, and it's placed after
  the full text's last line by the same rule, inline in that line's leftover space or on a row beneath.
  Either trigger can come and go later (setTrigger, setCollapseTrigger) without the text losing its state.

  Several posts may share a parent: the one that ends it keeps its trigger's row in the parent's bottom
  padding, the others in their own bottom margin.

  Opening: the app's own styling comes first. If its CSS (or script) animates or transitions the text or its box
  as it opens, that is all that happens. If nothing does, the text takes its new height at once and the new
  lines fade in. Closing is one step: the box folds, the lines go and the label is back, all at once (unless the
  app animates the close itself). A fade turned around partway carries on from where it is. A trigger worked from
  the keyboard opens at once. Reduced motion keeps the fade, which moves
  nothing. `fade: false` turns that fallback off.

  measure(el) reads; plan() (label-core.js) decides; apply writes styles. Nothing here edits the text.
*/
import { plan, planCollapse } from './label-core.js'
import { SR_ONLY, FOCUSABLE, rangeAbove } from './dom.js'

export { plan, planCollapse, SENTENCE_END } from './label-core.js'

/* the first-paint rules (label.css) as a string, for a <style> tag in server-rendered HTML */
export const LABEL_CSS = `[data-more-lines]:not([data-more-ready]) {
  max-height: calc(var(--more-lines, 3) * 1lh + var(--more-pad, 0px));
  overflow: hidden;
  overflow: clip;
  overflow-clip-margin: content-box;
}
@supports not (height: 1lh) {
  [data-more-lines]:not([data-more-ready]) { max-height: calc(var(--more-lines, 3) * var(--more-lh, 1.5em) + var(--more-pad, 0px)); }
}
[data-more-lines]:not([data-more-ready]) ~ [data-more-trigger] { visibility: hidden; }
[data-more-collapse] { visibility: hidden; }

/* printing: the whole text, no triggers, no row kept for them (attachLabel marks these elements) */
@media print {
  [data-more-label], [data-more-lines] { max-height: none !important; overflow: visible !important; }
  [data-more-root] { padding-bottom: var(--more-base-pad, 0px) !important; }
  [data-more-label] { margin-bottom: var(--more-base-mb, 0px) !important; }
  [data-more-trigger], [data-more-collapse] { display: none !important; }
}`

const scaleOf = el => { const w = el.offsetWidth; return w ? el.getBoundingClientRect().width / w || 1 : 1 }
const MEDIA = /^(img|svg|video|canvas|picture|iframe)$/i
const FADE_IN = 200, TRIGGER_BACK = 160, EASE = 'cubic-bezier(0.23, 1, 0.32, 1)'

let seg = null, ctx = null
const graphemes = s => {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) { seg ??= new Intl.Segmenter(); let n = 0; for (const _ of seg.segment(s)) n++; return n }
  return [...s].length
}

/* a font's descent, for baselines: a text Range's rect spans the font's ascent + descent */
const descents = new Map()
function descentOf(cs) {
  const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
  if (!descents.has(font)) {
    ctx ??= document.createElement('canvas').getContext('2d')
    ctx.font = font
    const d = ctx.measureText('x').fontBoundingBoxDescent
    descents.set(font, Number.isFinite(d) ? d : null)
  }
  return descents.get(font)
}

/* the closest block-level box holding node, within el (el itself if none): blank lines are counted only
   between lines of one block, so a margin between paragraphs isn't taken for an empty line */
function blockOf(node, el) {
  for (let e = node.parentElement; e && e !== el; e = e.parentElement) {
    const d = getComputedStyle(e).display
    if (!d.startsWith('inline') && d !== 'contents') return e
  }
  return el
}

/* a button's text baseline, from its top, in px divided by k (null for an icon-only button) */
function baselineIn(b, k) {
  const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const i = n.data.search(/\S/)
    if (i < 0) continue
    const r = document.createRange()
    r.setStart(n, i)
    r.setEnd(n, n.data.length)
    const rect = r.getClientRects()[0]
    const d = rect && descentOf(getComputedStyle(n.parentElement))
    if (rect == null || d == null) return null
    return (rect.bottom - d * k - b.getBoundingClientRect().top) / k
  }
  return null
}

/* The text's rendered lines, in the element's own px (a scaled ancestor divided out), relative to its border
   box. Every word's rects, grouped into lines by their middles; a line box is never shorter than the
   line-height, and grows to hold a taller inline item (an emoji image, a chip). Each line keeps its last
   word's baseline. Empty lines inside one block (<br><br>, a pre-line "\n\n") become blank lines. */
export function measure(el, { chars = false } = {}) {
  const k = scaleOf(el), box = el.getBoundingClientRect(), cs = getComputedStyle(el)
  const px = v => parseFloat(v) || 0
  let lh = px(cs.lineHeight)
  if (!(lh > 0)) lh = px(cs.fontSize) * 1.2
  const rects = []   // { top, bottom, left, right, end, word }
  const range = document.createRange()
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let at = 0, full = ''
  const blocks = new Map(), info = p => {
    if (!blocks.has(p)) blocks.set(p, { block: blockOf({ parentElement: p }, el), desc: descentOf(getComputedStyle(p)) })
    return blocks.get(p)
  }
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeType === 3) {
      const s = n.data, re = /\S+/g
      const { block, desc } = info(n.parentElement)
      for (let m; (m = re.exec(s));) {
        range.setStart(n, m.index)
        range.setEnd(n, m.index + m[0].length)
        for (const r of range.getClientRects()) if (r.width > 0 && r.height > 0) rects.push({ top: r.top, bottom: r.bottom, left: r.left, right: r.right, end: at + m.index + m[0].length, word: m[0], block, base: desc == null ? null : r.bottom - desc * k })
      }
      full += s
      at += s.length
    } else if (MEDIA.test(n.tagName)) {
      const r = n.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) rects.push({ top: r.top, bottom: r.bottom, left: r.left, right: r.right, end: at, word: '', block: info(n.parentElement).block, base: null })
    }
  }
  rects.sort((a, b) => (a.top + a.bottom) - (b.top + b.bottom))
  const rows = []
  for (const r of rects) {
    const mid = (r.top + r.bottom) / 2
    const row = rows.find(l => mid >= l.top && mid <= l.bottom)
    if (row) {
      row.top = Math.min(row.top, r.top); row.bottom = Math.max(row.bottom, r.bottom)
      row.left = Math.min(row.left, r.left); row.right = Math.max(row.right, r.right)
      if (r.end >= row.end) { row.end = r.end; if (r.word) { row.word = r.word; row.base = r.base } }
    } else rows.push({ ...r })
  }
  rows.sort((a, b) => a.top - b.top)
  const lines = rows.map(r => {
    const c = ((r.top + r.bottom) / 2 - box.top) / k
    return {
      top: Math.min(c - lh / 2, (r.top - box.top) / k),
      bottom: Math.max(c + lh / 2, (r.bottom - box.top) / k),
      left: (r.left - box.left) / k,
      right: (r.right - box.left) / k,
      endChar: chars ? graphemes(full.slice(0, r.end)) : r.end,
      lastWord: r.word,
      baseline: r.base == null ? null : (r.base - box.top) / k,
      block: r.block,
    }
  })
  // the browser rounds a line's half-leading unevenly, so a glyph box's middle can sit a fraction of a px off its
  // line box's: lines read that way land up to ~0.3px high, and a collapsed post comes out that much shorter than
  // the app's. The first line starts at the content box's top, so line everything up by that (only a sub-px offset:
  // anything bigger is real, a margin or a tall inline item)
  if (lines.length) {
    const d = px(cs.borderTopWidth) + px(cs.paddingTop) - lines[0].top
    if (d !== 0 && Math.abs(d) < 1) for (const l of lines) { l.top += d; l.bottom += d }
  }
  // a glyph box can be taller than the line-height (Safari draws a 14.9px font's 19px tall on 18px lines), so
  // neighbouring lines overlap: a line ends where the next one starts, or a cut lands that far low
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1], b = lines[i]
    if (a.block === b.block && a.bottom > b.top) a.bottom = b.top
  }
  // empty lines between two lines of one block: as many blank lines as line-heights fit in the gap
  for (let i = lines.length - 1; i > 0; i--) {
    const a = lines[i - 1], b = lines[i]
    if (a.block !== b.block) continue
    const count = Math.round((b.top - a.bottom) / lh)
    if (count < 1) continue
    const blanks = Array.from({ length: count }, (_, j) => ({
      top: a.bottom + j * lh, bottom: a.bottom + (j + 1) * lh, left: a.left, right: a.left,
      endChar: a.endChar, lastWord: '', baseline: null, blank: true, block: a.block,
    }))
    lines.splice(i, 0, ...blanks)
  }
  for (const l of lines) delete l.block
  ctx ??= document.createElement('canvas').getContext('2d')
  ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
  const width = box.width / k
  return {
    lines, lh,
    contentLeft: px(cs.borderLeftWidth) + px(cs.paddingLeft),
    contentRight: width - px(cs.borderRightWidth) - px(cs.paddingRight),
    bottomInset: px(cs.paddingBottom) + px(cs.borderBottomWidth),
    dir: cs.direction,
    space: ctx.measureText(' ').width + px(cs.wordSpacing),
  }
}

/* ── one scheduler for every post on the page ──
   A feed may attach dozens of posts at once, and resize them all at once. Each asks for a layout; the
   requests gather in one queue, flushed in a microtask (still before the next paint, so nothing flashes):
   every post's read() first, then every post's write(), so the page lays out once, not once per post.
   One ResizeObserver watches every element for every post. */
const queue = new Set()
let pending = false
function schedule(job) {
  queue.add(job)
  if (pending) return
  pending = true
  queueMicrotask(flush)
}
function flush() {
  pending = false
  const jobs = [...queue]
  queue.clear()
  const reads = jobs.map(j => j.read())
  jobs.forEach((j, i) => j.write(reads[i]))
}
const watchers = new Map()   // element → Set of callbacks
let shared = null
function watch(target, cb) {
  shared ??= new ResizeObserver(entries => { for (const e of entries) for (const fn of watchers.get(e.target) ?? []) fn() })
  if (!watchers.has(target)) { watchers.set(target, new Set()); shared.observe(target) }
  watchers.get(target).add(cb)
}
function unwatch(target, cb) {
  const set = watchers.get(target)
  if (!set) return
  set.delete(cb)
  if (!set.size) { watchers.delete(target); shared.unobserve(target) }
}

/* the fallback fade animates how opaque the lines under the cut are, inside a mask: that needs a typed custom
   property, so an engine without one simply opens with no fade */
let typed = null
function canFade() {
  if (typed == null) {
    typed = typeof CSS !== 'undefined' && !!CSS.registerProperty && typeof Element.prototype.animate === 'function'
    if (typed) try { CSS.registerProperty({ name: '--more-fade', syntax: '<number>', inherits: false, initialValue: '1' }) }
    catch (e) { typed = e.name === 'InvalidModificationError' }   // already registered by another copy
  }
  return typed
}
const MOVES = /opacity|height|mask|clip|transform|translate|scale|filter|grid|visibility/

let uid = 0

const TRIGGER_STYLE = ['position', 'left', 'top', 'margin', 'visibility', 'opacity', 'transition', 'whiteSpace', 'maxWidth', 'clipPath']
const EL_STYLE = ['maxHeight', 'overflow', 'overflowClipMargin', 'transition', 'marginBottom', 'outline']
const SWAP_STYLE = ['paddingBottom', 'borderBottomWidth', 'borderBottomStyle', 'borderBottomColor',
  'backgroundImage', 'backgroundPosition', 'backgroundSize', 'backgroundRepeat', 'backgroundOrigin', 'backgroundClip']
const px = v => parseFloat(v) || 0
// a comma list from computed style, commas inside cubic-bezier(…) and gradients kept
const list = v => String(v ?? '').split(/,(?![^(]*\))/).map(s => s.trim())
let clipMargin = null
const hasClipMargin = () => (clipMargin ??= typeof CSS !== 'undefined' && !!CSS.supports?.('overflow-clip-margin', 'content-box'))

/* the app's own transitions kept, with `props` held at 0s (the later entry wins for a property) */
function held(cs, props) {
  const p = list(cs.transitionProperty), d = list(cs.transitionDuration), f = list(cs.transitionTimingFunction), w = list(cs.transitionDelay)
  return [...p.map((x, i) => `${x} ${d[i % d.length]} ${f[i % f.length]} ${w[i % w.length]}`), ...props.map(x => `${x} 0s`)].join(', ')
}

/* posts that share a parent share its bookkeeping: its position, and the bottom padding that only the post
   that ends the parent uses for its trigger's row (a post with more after it uses its own margin instead) */
const roots = new WeakMap()
function claimRoot(root) {
  let r = roots.get(root)
  if (!r) {
    const cs = getComputedStyle(root)
    r = { n: 0, posts: new Set(), owner: null, held: false, marked: !('moreRoot' in root.dataset),
      position: root.style.position, padding: root.style.paddingBottom, transition: root.style.transition, basePad: px(cs.paddingBottom) }
    if (cs.position === 'static') root.style.position = 'relative'
    if (r.marked) root.dataset.moreRoot = ''
    root.style.setProperty('--more-base-pad', `${r.basePad}px`)
    roots.set(root, r)
  }
  r.n++
  return r
}
function releaseRoot(root, r) {
  if (--r.n) return
  root.style.position = r.position
  root.style.paddingBottom = r.padding
  root.style.transition = r.transition
  root.style.removeProperty('--more-base-pad')
  if (r.marked) delete root.dataset.moreRoot
  roots.delete(root)
}

/* trigger and collapseTrigger may be null and swapped later (setTrigger / setCollapseTrigger): an app can render
   its button only while it's needed. Without a trigger the plan assumes one of no width, and redoes it once one comes. */
export function attachLabel(el, firstTrigger, options = {}) {
  let opts = { lines: 3, grace: 1, placement: 'auto', fade: true, ...options }
  let trigger = null, less = null
  const root = el.parentElement
  const me = { el }
  const R = claimRoot(root)
  R.posts.add(me)
  // the posts after this one in the same parent: when this one changes height or margin they move, so their
  // triggers (placed in the parent) are placed again
  const nudge = () => { for (const o of R.posts) if (o !== me && el.compareDocumentPosition(o.el) & Node.DOCUMENT_POSITION_FOLLOWING) o.layout() }
  const state = { open: false, truncated: false, placement: null, collapsePlacement: null, endsSentence: false, shown: 0, hidden: 0 }
  let current = null, back = null, inset = 0, fading = null, frame = 0, turn = 0, dead = false, atEnd = true, lastClick = null

  const saved = { el: Object.fromEntries(EL_STYLE.map(k => [k, el.style[k]])), id: el.id, hidden: el.getAttribute('aria-hidden'), tab: el.getAttribute('tabindex') }
  const baseMargin = px(getComputedStyle(el).marginBottom)
  if (!el.id) el.id = `more-label-${++uid}`
  const markedEl = !('moreLabel' in el.dataset)
  if (markedEl) el.dataset.moreLabel = ''   // for the print rules in label.css
  el.style.setProperty('--more-base-mb', `${baseMargin}px`)

  /* what assistive tech gets: closed, the element is hidden and a visually hidden copy of the lines that show
     (links kept, out of the tab order) is read instead, then the trigger; open, the element itself. So a screen
     reader never reads words a sighted reader can't see. */
  const srCopy = document.createElement('span')
  srCopy.style.cssText = SR_ONLY
  el.after(srCopy)
  const savedTabindex = new Map()
  // the lines that show, cloned (a read: it measures where line N ends)
  const copyOf = p => rangeAbove(el, el.getBoundingClientRect().top + (p.collapsedHeight - inset) * scaleOf(el)).cloneContents()
  function a11yClosed(frag) {
    el.setAttribute('aria-hidden', 'true')
    for (const n of el.querySelectorAll(FOCUSABLE)) {
      if (!savedTabindex.has(n)) savedTabindex.set(n, n.getAttribute('tabindex'))
      n.setAttribute('tabindex', '-1')
    }
    for (const n of frag.querySelectorAll('[id]')) n.removeAttribute('id')
    for (const n of frag.querySelectorAll(FOCUSABLE)) n.setAttribute('tabindex', '-1')
    srCopy.replaceChildren(frag)
  }
  function a11yOpen() {
    if (saved.hidden == null) el.removeAttribute('aria-hidden')
    else el.setAttribute('aria-hidden', saved.hidden)
    for (const [n, t] of savedTabindex) t == null ? n.removeAttribute('tabindex') : n.setAttribute('tabindex', t)
    savedTabindex.clear()
    srCopy.replaceChildren()
  }

  // only a change reaches the app: a resize that moves nothing re-renders nothing
  let sent = null
  const emit = () => {
    const key = JSON.stringify(state)
    if (key === sent) return
    sent = key
    opts.onChange?.({ ...state })
  }
  // drop whatever is under way; says how opaque a fade had got, so the next one starts there
  const stop = () => {
    cancelAnimationFrame(frame)
    turn++
    const at = fading ? parseFloat(getComputedStyle(el).getPropertyValue('--more-fade')) : NaN
    unfade()
    return Number.isFinite(at) ? at : null
  }
  // max-height counts the content box unless the element is border-box (read in the read pass, kept)
  let boxAdj = 0
  const readBox = () => {
    const cs = getComputedStyle(el)
    boxAdj = cs.boxSizing === 'border-box' ? 0 : px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.borderTopWidth) + px(cs.borderBottomWidth)
  }
  const maxFor = h => h - boxAdj

  /* while the engine sizes things itself, nothing may animate them: the sizes it sets are held at 0s, and the
     app's own transitions on everything else carry on. To open or close, the app's transitions come back whole. */
  let elHeld = false
  const hold = () => {
    if (!elHeld) { el.style.transition = held(getComputedStyle(el), ['max-height', 'margin-bottom', 'padding-bottom', 'border-bottom-width', 'border-bottom-color']); elHeld = true }
    if (atEnd && !R.held) { root.style.transition = held(getComputedStyle(root), ['padding-bottom']); R.held = true }
  }
  const release = () => {
    if (elHeld) { el.style.transition = saved.el.transition; elHeld = false }
    if (R.held && R.owner === me) { root.style.transition = R.transition; R.held = false }
  }

  /* Safari has no overflow-clip-margin, so a clip stops at the padding box and a bottom padding shows the top of
     the next line. There, while clipped, the bottom padding becomes a transparent bottom border of the same width
     (the text's background shows through it, and overflow is never painted on a border), and any borders that
     border meets are painted back as background layers. Nothing moves: padding plus border is the same sum.
     Skipped (the sliver stays) for dashed or dotted borders, rounded bordered corners, or a background clipped
     inside the border. */
  let swapped = null
  function swap(on) {
    if (on === !!swapped || hasClipMargin()) return
    if (!on) { Object.assign(el.style, swapped); swapped = null; return }
    const cs = getComputedStyle(el), P = px(cs.paddingBottom)
    if (!P) return
    const B = px(cs.borderBottomWidth), L = px(cs.borderLeftWidth), Rt = px(cs.borderRightWidth)
    const bad = [[B, cs.borderBottomStyle], [L, cs.borderLeftStyle], [Rt, cs.borderRightStyle]].some(([w, s]) => w && s !== 'solid')
    const round = px(cs.borderBottomLeftRadius) || px(cs.borderBottomRightRadius)
    const clips = list(cs.backgroundClip)
    if (bad || ((B || L || Rt) && round) || clips[clips.length - 1] !== 'border-box') return
    const layers = []
    if (B) layers.push([cs.borderBottomColor, '0% 100%', `100% ${B}px`])
    if (L) layers.push([cs.borderLeftColor, '0% 100%', `${L}px ${B + P}px`])
    if (Rt) layers.push([cs.borderRightColor, '100% 100%', `${Rt}px ${B + P}px`])
    swapped = Object.fromEntries(SWAP_STYLE.map(k => [k, el.style[k]]))
    if (layers.length) {
      const add = (k, ours) => { el.style[k] = [...ours, ...list(cs[k])].join(', ') }
      add('backgroundImage', layers.map(([c]) => `linear-gradient(${c}, ${c})`))
      add('backgroundPosition', layers.map(l => l[1]))
      add('backgroundSize', layers.map(l => l[2]))
      add('backgroundRepeat', layers.map(() => 'no-repeat'))
      add('backgroundOrigin', layers.map(() => 'border-box'))
      add('backgroundClip', layers.map(() => 'border-box'))
    }
    Object.assign(el.style, { paddingBottom: '0px', borderBottomWidth: `${B + P}px`, borderBottomStyle: 'solid', borderBottomColor: 'transparent' })
  }
  // clipped at the content box: a bottom padding would otherwise show the top of the next line
  const clip = () => {
    el.style.overflow = 'hidden'   // for an engine without overflow: clip, which ignores the next line
    el.style.overflow = 'clip'
    if (hasClipMargin()) el.style.overflowClipMargin = 'content-box'
    else swap(true)
  }
  const unclipStyle = () => {
    el.style.overflow = saved.el.overflow
    el.style.overflowClipMargin = saved.el.overflowClipMargin
    if (swapped) {   // back to padding at once, never eased by the app's own transitions
      const t = el.style.transition
      el.style.transition = 'none'
      swap(false)
      void el.offsetHeight
      el.style.transition = t
    }
  }

  const show = (b, on, ms = 160) => {
    if (!b) return
    b.style.transition = `opacity ${ms}ms ${EASE}`
    b.style.opacity = on ? '1' : '0'
    b.style.visibility = on ? 'visible' : 'hidden'
    b.inert = !on
  }

  /* the fallback: the lines under the cut fade as a whole, the ones above stay solid. Not used when the app
     already masks the text or asked for no fade */
  const fade = (from, to, ms) => {
    if (!opts.fade || !canFade()) return false
    const cs = getComputedStyle(el), mask = cs.maskImage || cs.webkitMaskImage
    if (mask && mask !== 'none') return false
    const edge = `${current.collapsedHeight - inset}px`
    const image = `linear-gradient(#000 ${edge}, rgb(0 0 0 / var(--more-fade)) ${edge})`
    const was = { mask: el.style.maskImage, webkit: el.style.webkitMaskImage }
    el.style.webkitMaskImage = image
    el.style.maskImage = image
    const anim = el.animate([{ '--more-fade': from }, { '--more-fade': to }], { duration: ms, easing: EASE, fill: 'both' })
    fading = { anim, was }
    return true
  }
  function unfade() {
    if (!fading) return
    fading.anim.cancel()
    el.style.maskImage = fading.was.mask
    el.style.webkitMaskImage = fading.was.webkit
    fading = null
  }

  /* what the app itself set moving: anything new on the text, inside it, or on its box since `before`
     (our own fade and the triggers aside; a link's color change is not a reveal) */
  const running = () => (root.getAnimations ? root.getAnimations({ subtree: true }) : [])
  const appMotion = before => running().filter(a => {
    const t = a.effect?.target
    if (!t || a === fading?.anim || before.has(a) || trigger?.contains(t) || less?.contains(t)) return false
    if (t !== root && !el.contains(t)) return false
    return a.transitionProperty == null || MOVES.test(a.transitionProperty)
  })
  // the app's own transition on the text's height, which only starts once the height changes
  const appSizes = () => {
    const cs = getComputedStyle(el), times = list(cs.transitionDuration)
    return list(cs.transitionProperty).some((p, i) => /^(all|max-height)$/.test(p) && parseFloat(times[i % times.length]) > 0)
  }
  let off = { x: 0, y: 0 }
  const place = (b, at) => { if (!b) return; b.style.left = `${off.x + at.x}px`; b.style.top = `${off.y + at.y}px` }
  /* room for a trigger's row under the text: the parent's bottom padding when the text ends the parent (the
     trigger then sits inside the parent's box), else the text's own bottom margin, so a post below makes room */
  let usesMargin = false
  const reserve = row => {
    if (atEnd) {
      if (usesMargin) { el.style.marginBottom = saved.el.marginBottom; usesMargin = false }
      R.owner = me
      root.style.paddingBottom = row ? `${R.basePad + row}px` : R.padding
    } else {
      if (R.owner === me) { root.style.paddingBottom = R.padding; R.owner = null }
      usesMargin = row > 0
      const mb = usesMargin ? `${baseMargin + row}px` : saved.el.marginBottom
      if (el.style.marginBottom !== mb) { el.style.marginBottom = mb; nudge() }
    }
  }
  const endsRoot = () => {
    for (let n = el.nextElementSibling; n; n = n.nextElementSibling) {
      if (n === srCopy) continue
      const cs = getComputedStyle(n)
      if (cs.display !== 'none' && cs.position !== 'absolute' && cs.position !== 'fixed') return false
    }
    return true
  }

  /* the buttons: taken on (styled, labelled, watched) when they arrive, handed back as they were when they go.
     A trigger's natural (one-line) width is kept while it's wrapped, so a label too wide for the column wraps
     inside it, and goes back to one line once the column has room again. */
  const btns = new Map()
  const keep = b => ({ style: Object.fromEntries(TRIGGER_STYLE.map(k => [k, b.style[k]])), inert: b.inert, expanded: b.getAttribute('aria-expanded'), controls: b.getAttribute('aria-controls') })
  function adopt(b, collapser) {
    const mark = collapser ? 'moreCollapse' : 'moreTrigger'
    const info = { kept: keep(b), nat: 0, wrapped: false, mark: !(mark in b.dataset) ? mark : null, onClick: collapser ? onLess : onTrigger }
    btns.set(b, info)
    if (info.mark) b.dataset[mark] = ''
    Object.assign(b.style, { position: 'absolute', margin: '0', whiteSpace: 'nowrap', visibility: 'hidden', opacity: '0' })
    b.inert = true
    b.setAttribute('aria-controls', el.id)
    b.setAttribute('aria-expanded', collapser ? 'true' : String(state.open))
    b.addEventListener('click', info.onClick)
    watch(b, onResize)
    // a new label: back to one line, so its natural width is measured afresh
    info.mo = new MutationObserver(() => { info.wrapped = false; b.style.whiteSpace = 'nowrap'; b.style.maxWidth = ''; layout() })
    info.mo.observe(b, { childList: true, subtree: true, characterData: true })
  }
  function drop(b) {
    const info = btns.get(b)
    if (!info) return
    btns.delete(b)
    info.mo.disconnect()
    unwatch(b, onResize)
    b.removeEventListener('click', info.onClick)
    Object.assign(b.style, info.kept.style)
    b.inert = info.kept.inert
    for (const [a, v] of [['aria-expanded', info.kept.expanded], ['aria-controls', info.kept.controls]]) v == null ? b.removeAttribute(a) : b.setAttribute(a, v)
    if (info.mark) delete b.dataset[info.mark]
  }
  const size = (b, k, lh) => {
    if (!b) return { width: 0, height: lh, baseline: null }
    const f = btns.get(b)
    if (!f.wrapped) f.nat = b.offsetWidth
    // the height exact, not offsetHeight's whole px: a 23.5px row reserved as 24 left the text 0.5px short of it once open,
    // so everything below moved half a pixel (and re-rendered) on every open and close
    return { width: f.nat, height: b.getBoundingClientRect().height / k, baseline: baselineIn(b, k) }
  }
  const fit = (b, col) => {
    if (!b) return
    const f = btns.get(b), wrap = f.nat > col + 0.5
    if (wrap !== f.wrapped) { f.wrapped = wrap; b.style.whiteSpace = wrap ? 'normal' : 'nowrap' }
    b.style.maxWidth = wrap ? `${col}px` : ''
  }
  const clear = () => {
    el.style.maxHeight = saved.el.maxHeight
    unclipStyle()
    reserve(0)
    show(trigger, false)
    show(less, false)
  }

  /* Layout in two passes, so a feed of many posts reads all of them, then writes all of them, once per
     frame (see the scheduler at the top): read() only measures, write() only sets styles. */
  function read() {
    if (dead || !el.isConnected || !el.offsetWidth) return null   // hidden (display: none, a closed tab): measure once it shows
    readBox()
    const m = measure(el, { chars: opts.maxChars != null })
    inset = m.bottomInset
    const k = scaleOf(el)
    const p = plan(m, { ...opts, trigger: size(trigger, k, m.lh), prev: current?.placement })
    const b = p && less ? planCollapse(m, { trigger: size(less, k, m.lh), prev: back?.placement, placement: opts.placement }) : null
    const col = m.contentRight - m.contentLeft
    return { p, b, col, end: endsRoot(), off: { x: el.offsetLeft, y: el.offsetTop }, frag: p && !state.open ? copyOf(p) : null }
  }

  function write(r) {
    if (!r || dead) return
    const { p, b } = r
    current = p
    back = b
    off = r.off
    if (r.end !== atEnd) { hold(); reserve(0); atEnd = r.end }   // the text no longer ends its parent, or now does
    el.dataset.moreReady = ''   // from here the engine sizes it; the first-paint CSS steps back
    if (!p) {
      Object.assign(state, { truncated: false, open: false, placement: null, collapsePlacement: null, endsSentence: false, shown: 0, hidden: 0 })
      hold()
      clear()
      a11yOpen()
      emit()
      return
    }
    Object.assign(state, { truncated: true, placement: p.placement, collapsePlacement: b?.placement ?? null, endsSentence: p.endsSentence, shown: p.shown, hidden: p.hidden })
    fit(trigger, r.col)
    fit(less, r.col)
    place(trigger, p)
    if (b) place(less, b)
    if (!state.open) {
      hold()
      unfade()
      clip()
      el.style.maxHeight = `${maxFor(p.collapsedHeight)}px`
      reserve(p.rowHeight)
      show(trigger, true)
      show(less, false)
      a11yClosed(r.frag)   // the copy follows the lines that show, at this width
    } else {
      reserve(b?.rowHeight ?? 0)
      if (less && less.style.visibility !== 'visible') show(less, true, FADE_IN)   // a "See less" rendered once open
    }
    emit()
  }

  const job = { read, write }
  const layout = () => { if (!dead) schedule(job) }
  me.layout = layout

  // `keyed`: from the keyboard, so no fade of ours
  function expand(keyed = false) {
    if (!state.truncated || state.open || !current) return
    const at = stop()
    state.open = true
    const hadFocus = trigger != null && document.activeElement === trigger
    trigger?.setAttribute('aria-expanded', 'true')
    a11yOpen()
    if (hadFocus) {   // the trigger is going away: a keyboard or screen-reader user carries on in the text
      if (saved.tab == null) el.setAttribute('tabindex', '-1')
      el.style.outline = 'none'
      el.focus({ preventScroll: true })
    }
    release()
    const before = new Set(running())
    show(trigger, false, 0)
    el.style.maxHeight = `${maxFor(current.fullHeight)}px`
    reserve(back?.rowHeight ?? 0)   // the trigger's row gives way as the text grows into it; a collapse trigger's row takes its place
    const faded = !keyed && fade(at ?? 0, 1, FADE_IN)
    show(less, true, faded ? FADE_IN : 0)
    const mine = turn
    const unclip = () => {
      if (mine !== turn) return
      el.style.maxHeight = 'none'
      unclipStyle()
      unfade()
    }
    emit()
    opts.onToggle?.(true)
    // a frame later, before anything is painted, the app has had its say (its own classes, its own state)
    frame = requestAnimationFrame(() => {
      const theirs = appMotion(before)
      if (theirs.length) {   // the app has a reveal of its own: ours steps aside
        unfade()
        show(less, true, 0)
        Promise.allSettled(theirs.map(a => a.finished)).then(unclip)
      } else if (fading) fading.anim.finished.then(unclip, () => {})
      else unclip()
    })
  }

  function collapse(keyed = false) {
    if (!state.truncated || !state.open || !current) return
    stop()
    state.open = false
    trigger?.setAttribute('aria-expanded', 'false')
    const focusInside = el.contains(document.activeElement) || document.activeElement === el || (less != null && document.activeElement === less)
    show(less, false, 0)   // closing is one step: the collapse trigger goes with the lines
    a11yClosed(copyOf(current))
    hold()
    clip()
    el.style.maxHeight = `${maxFor(el.getBoundingClientRect().height / scaleOf(el))}px`   // from its open height, as a number
    void el.offsetHeight
    release()
    const theirSize = appSizes()
    const mine = turn
    // `theirs`: the app is animating the close, so "… more" eases back in with it; otherwise it's there as the box folds
    const fold = (theirs = theirSize) => {
      if (mine !== turn) return
      el.style.maxHeight = `${maxFor(current.collapsedHeight)}px`
      reserve(current.rowHeight)
      unfade()
      show(trigger, true, theirs && !keyed ? TRIGGER_BACK : 0)
    }
    if (trigger) {   // focusable at once, so focus can land on it; it shows once the text has folded
      trigger.style.visibility = 'visible'
      trigger.inert = false
      if (focusInside) trigger.focus({ preventScroll: true })   // focus doesn't fall to the page
    }
    if (saved.tab == null && document.activeElement !== el) el.removeAttribute('tabindex')
    el.style.outline = saved.el.outline
    emit()
    opts.onToggle?.(false)
    // closing is one step, never a fade then a fold: the box, its lines and the label change together, at once.
    // If the app animates the close itself (its CSS transitions the box), "… more" eases back in with it
    fold()
  }

  /* Enter and Space on a button arrive as a click with no click count. The click is remembered for the length
     of its dispatch, so an app's own onClick={toggle} on the same button, which runs after ours, isn't a
     second toggle that undoes the first. */
  function onTrigger(e) { lastClick = e; expand(e.detail === 0) }
  function onLess(e) { lastClick = e; collapse(e.detail === 0) }
  const handled = () => { const e = globalThis.event; return e != null && e === lastClick }

  // re-measure on width changes (not height: clipping changes that), either trigger's own size (a new label),
  // text changes and font loads
  const sig = () => `${el.offsetWidth}|${trigger ? `${trigger.offsetWidth}x${trigger.offsetHeight}` : ''}|${less ? `${less.offsetWidth}x${less.offsetHeight}` : ''}`
  let last = sig()
  let lastH = el.offsetHeight
  function onResize() {
    if (dead) return
    const h = el.offsetHeight
    if (h !== lastH) { lastH = h; if (R.posts.size > 1) nudge() }
    const s = sig()
    if (s === last) return
    last = s
    layout()
  }
  watch(el, onResize)
  const mo = new MutationObserver(() => layout())
  mo.observe(el, { childList: true, subtree: true, characterData: true })
  const onFonts = () => layout()
  document.fonts?.addEventListener('loadingdone', onFonts)
  document.fonts?.ready.then(onFonts)   // a no-op once destroyed

  function setTrigger(b) {
    b ??= null
    if (b === trigger || dead) return
    if (trigger) drop(trigger)
    trigger = b
    if (b) adopt(b, false)
    last = sig()
    layout()
  }
  function setCollapseTrigger(b) {
    b ??= null
    if (b === less || dead) return
    if (less) drop(less)
    less = b
    if (b) adopt(b, true)
    last = sig()
    layout()
  }
  setTrigger(firstTrigger)
  setCollapseTrigger(opts.collapseTrigger)
  layout()   // batched with every other post attached in this task, and done before the next paint

  return {
    expand: () => { if (!handled()) expand() },
    collapse: () => { if (!handled()) collapse() },
    toggle: () => { if (!handled()) (state.open ? collapse() : expand()) },
    setTrigger, setCollapseTrigger,
    update(next) { opts = { ...opts, ...next }; layout() },
    get state() { return { ...state } },
    destroy() {
      if (dead) return
      stop()
      dead = true
      queue.delete(job)
      a11yOpen()
      srCopy.remove()
      if (saved.tab == null) el.removeAttribute('tabindex')
      unwatch(el, onResize)
      mo.disconnect()
      document.fonts?.removeEventListener('loadingdone', onFonts)
      if (trigger) drop(trigger)
      if (less) drop(less)
      if (swapped) swap(false)
      Object.assign(el.style, saved.el)
      el.style.removeProperty('--more-base-mb')
      delete el.dataset.moreReady
      if (markedEl) delete el.dataset.moreLabel
      if (R.owner === me) { root.style.paddingBottom = R.padding; root.style.transition = R.transition; R.owner = null; R.held = false }
      R.posts.delete(me)
      nudge()
      releaseRoot(root, R)
      if (!saved.id) el.removeAttribute('id')
    },
  }
}
