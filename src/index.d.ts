import type { ButtonHTMLAttributes, CSSProperties, HTMLAttributes, Ref, RefObject } from 'react'

export interface UseMoreOptions {
  /** Lines shown while closed. Default 3. */
  lines?: number
  /** Your app's character limit. The cut snaps back to the last whole line within it; line 1 always shows whole. */
  maxChars?: number
  /** Skip a cut that would save less than this many lines. Default 1. */
  grace?: number
  /** Where the triggers go. Default 'auto': inline in the last line's leftover space when they fit, else on a
   *  row of their own. 'below': always on a row of their own. */
  placement?: 'auto' | 'below'
  /** Fade the new lines in when your CSS doesn't animate the opening. Default true. */
  fade?: boolean
  onToggle?: (open: boolean) => void
}

type TriggerProps = ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement> }

export interface UseMore {
  open: boolean
  truncated: boolean
  placement: 'inline' | 'below' | null
  collapsePlacement: 'inline' | 'below' | null
  endsSentence: boolean
  /** Lines shown while closed. */
  shown: number
  /** Lines hidden while closed. */
  hidden: number
  getTextProps(props?: HTMLAttributes<HTMLElement>): HTMLAttributes<HTMLElement> & { style: CSSProperties; 'data-more-lines': string }
  getTriggerProps(props?: TriggerProps): TriggerProps & { ref: Ref<HTMLButtonElement> }
  getCollapseTriggerProps(props?: TriggerProps): TriggerProps & { ref: Ref<HTMLButtonElement> }
  expand(): void
  collapse(): void
  toggle(): void
}

export function useMore(ref: RefObject<HTMLElement | null>, options?: UseMoreOptions): UseMore
export default useMore
