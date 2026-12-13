/* small DOM helpers used by the engine (label.js) */

export const SR_ONLY = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap'
export const FOCUSABLE = 'a[href], button, input, select, textarea, iframe, [tabindex], [contenteditable="true"]'

/* a range from the start of el to the first character below y (client coordinates) */
export function rangeAbove(el, y) {
  const out = document.createRange()
  out.selectNodeContents(el)
  const probe = document.createRange()
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    probe.selectNodeContents(n)
    const rs = [...probe.getClientRects()].filter(r => r.height > 0)
    if (!rs.length || rs[rs.length - 1].bottom <= y) continue
    let lo = 0, hi = n.length
    while (lo < hi) {
      const m = (lo + hi) >> 1
      probe.setStart(n, m)
      probe.setEnd(n, m + 1)
      const r = probe.getBoundingClientRect()
      if (r.height > 0 && (r.top + r.bottom) / 2 > y) hi = m
      else lo = m + 1
    }
    out.setEnd(n, lo)
    return out
  }
  return out
}
