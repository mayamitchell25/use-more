import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { attachLabel } from './label.js'

const useIsoLayoutEffect = typeof document !== 'undefined' ? useLayoutEffect : useEffect

/*
  useMore(ref, { lines = 3, maxChars, grace = 1, placement = 'auto', fade = true, onToggle })
  Headless: you render the text and your own trigger, in one parent.

    const more = useMore(ref, { lines: 3 })
    <div>
      <p ref={ref} {...more.getTextProps()}>{text}</p>
      <button {...more.getTriggerProps()}>{more.endsSentence ? 'more' : '… more'}</button>
    </div>

  Returns { open, truncated, placement, collapsePlacement, endsSentence, shown, hidden,
            getTextProps, getTriggerProps, getCollapseTriggerProps, expand, collapse, toggle }.

  First paint: spread getTextProps() on the text and import use-more/label.css,
  and server-rendered HTML shows the collapsed text with the trigger's row kept, before any script runs.
  Opening: your own animation or transition on the text runs if you have one; otherwise the new lines fade in
  (`fade: false` for neither).
  The trigger is placed over line N's leftover space when it fits, else on a row beneath; the text never
  re-wraps for it. It hides once the text is open. The trigger opens the text by itself: an onClick of your own
  runs too, and calling toggle() from it doesn't undo the click.

  Collapsing is opt-in: with no collapse trigger, nothing is added once open (as X and Instagram do). To
  offer one (Facebook's "See less"), render your own button in the same parent with
  getCollapseTriggerProps(); it's placed after the last word by the same inline-or-below rule.
  Either button may be rendered only when needed ({more.open && …}, {more.truncated && …}); rendering the
  trigger always keeps the post from growing a row once it's measured.
*/
const INITIAL = { open: false, truncated: false, placement: null, collapsePlacement: null, endsSentence: false, shown: 0, hidden: 0 }
const same = (a, b) => Object.keys(INITIAL).every(k => a[k] === b[k])

export function useMore(ref, { lines = 3, maxChars, grace = 1, placement = 'auto', fade = true, onToggle } = {}) {
  const inst = useRef(null)
  const attached = useRef(null)   // the element inst is attached to
  const toggled = useRef(onToggle)
  toggled.current = onToggle
  const opts = useRef({ lines, maxChars, grace, placement, fade })
  opts.current = { lines, maxChars, grace, placement, fade }
  const triggerNode = useRef(null), lessNode = useRef(null)
  const [state, setState] = useState(INITIAL)
  const onChange = useCallback(next => setState(s => (same(s, next) ? s : next)), [])

  // after every render: attach to the text element, and again if it has been replaced (a new key, another tag)
  useIsoLayoutEffect(() => {
    const el = ref.current
    if (el === attached.current) return
    inst.current?.destroy()
    inst.current = null
    attached.current = el
    if (!el) { onChange(INITIAL); return }
    inst.current = attachLabel(el, triggerNode.current, {
      ...opts.current, collapseTrigger: lessNode.current, onChange, onToggle: o => toggled.current?.(o),
    })
  })
  useIsoLayoutEffect(() => () => { inst.current?.destroy(); inst.current = null; attached.current = null }, [])

  useEffect(() => { inst.current?.update({ lines, maxChars, grace, placement, fade }) }, [lines, maxChars, grace, placement, fade])

  // stable ref callbacks: a button that comes or goes is handed to the engine, which carries on as it was
  const userRef = useRef(null), userLessRef = useRef(null)
  const pass = (r, node) => { if (typeof r === 'function') r(node); else if (r) r.current = node }
  const triggerRef = useCallback(node => {
    triggerNode.current = node
    inst.current?.setTrigger(node)
    pass(userRef.current, node)
  }, [])
  const lessRef = useCallback(node => {
    lessNode.current = node
    inst.current?.setCollapseTrigger(node)
    pass(userLessRef.current, node)
  }, [])
  const getTriggerProps = useCallback((props = {}) => {
    userRef.current = props.ref ?? null
    return { type: 'button', 'data-more-trigger': '', ...props, ref: triggerRef }
  }, [triggerRef])
  const getCollapseTriggerProps = useCallback((props = {}) => {
    userLessRef.current = props.ref ?? null
    return { type: 'button', 'data-more-collapse': '', ...props, ref: lessRef }
  }, [lessRef])
  const getTextProps = useCallback((props = {}) => (
    { 'data-more-lines': '', ...props, style: { '--more-lines': opts.current.lines, ...props.style } }
  ), [])
  const expand = useCallback(() => inst.current?.expand(), [])
  const collapse = useCallback(() => inst.current?.collapse(), [])
  const toggle = useCallback(() => inst.current?.toggle(), [])
  return { ...state, getTextProps, getTriggerProps, getCollapseTriggerProps, expand, collapse, toggle }
}
