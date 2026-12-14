# use-more

A "show more" that never makes you read back.

**Read the essay: [More](https://mayakai.me/more).** It explains the problem and shows the fix in working demos.

Most apps cut long text by character count, so the cut lands mid-line, and opening it fills in words on lines the reader has already passed. `use-more` cuts at a whole line instead and puts your label where it fits, so when the text opens, no word moves. The new lines simply appear below.

It's headless: you keep your own text, your own button, your own words and styles. More only decides where the cut falls and where the button sits.

```sh
npm install use-more
```

## Quick start

```jsx
import { useRef } from 'react'
import { useMore } from 'use-more'
import 'use-more/label.css'

function Post({ text }) {
  const ref = useRef(null)
  const more = useMore(ref, { lines: 4 })
  return (
    <div>
      <p ref={ref} {...more.getTextProps()}>{text}</p>
      <button {...more.getTriggerProps()}>Show more</button>
    </div>
  )
}
```

Render the text and the button in the same parent. The button opens the text by itself; you don't need an `onClick`.

## Where the button goes

More lays the text out in full and shows the first `lines` lines. Your button goes:

- **inline**, in the empty space at the end of the last line shown, if it fits there with a word gap;
- **below**, on a row of its own, if it doesn't.

The text never re-wraps to make room, so it doesn't shift when the button appears or when the text opens. Use `placement: 'below'` to always put the button on its own row.

There's no shorter fallback label. If "Show more" doesn't fit inline, it goes below as "Show more".

## Options

```js
useMore(ref, {
  lines: 3,           // lines shown while closed
  maxChars: 280,      // your app's character limit (optional)
  grace: 1,           // skip a cut that would hide less than this many lines
  placement: 'auto',  // 'auto' (inline when it fits, else below) or 'below'
  fade: true,         // fade the new lines in, if your own CSS doesn't animate the opening
  onToggle: open => {},
})
```

- **`maxChars`.** Keep your app's own limit. The cut snaps back to the last whole line within it, so More never shows more characters than you allow. One exception: the first line always shows whole, even if it alone runs past the limit.
- **`grace`.** Cutting off a single line only to add a button row saves nothing. With the default `grace: 1`, More shows the text whole when the cut would hide less than one line, counting the button's own row. Grace only applies when the text already fits within `maxChars`.
- **`fade`.** If your text or its box has its own animation or transition, that runs on open. Otherwise the new lines fade in over 200ms, and the box takes its new height at once. Pass `false` to turn the fade off.

Blank lines count toward `lines`, and a closed post never ends on a blank line.

## What it returns

```js
const more = useMore(ref, options)
```

**State**

| | |
|---|---|
| `open` | the text is open |
| `truncated` | the text is cut (`false` when it all fits) |
| `placement` | where the button sits: `'inline'`, `'below'` or `null` |
| `collapsePlacement` | the same, for the collapse button |
| `endsSentence` | the last line shown ends a sentence (handy for dropping an ellipsis) |
| `shown`, `hidden` | lines shown and hidden while closed |

**Prop getters**

- `getTextProps(props?)`: spread on the text element.
- `getTriggerProps(props?)`: spread on your "more" button.
- `getCollapseTriggerProps(props?)`: spread on an optional "less" button.

Each getter takes your own props, `ref` included, and merges them in.

**Actions:** `expand()`, `collapse()` and `toggle()`.

## A "less" button

Collapsing is opt-in. With no collapse button, nothing is added once the text is open, as on X and Instagram. To offer one, as Facebook does with "See less", render it in the same parent:

```jsx
<div>
  <p ref={ref} {...more.getTextProps()}>{text}</p>
  <button {...more.getTriggerProps()}>See more</button>
  <button {...more.getCollapseTriggerProps()}>See less</button>
</div>
```

It's placed after the last word by the same rule: inline if it fits, else on its own row.

Either button can be rendered only when it's needed, for example `{more.truncated && …}` or `{more.open && …}`, and More picks it up or lets it go without losing its state. Rendering the "more" button all the time keeps a post from growing a row once it's measured.

Your own `onClick` on a button still runs, and calling `toggle()` from it doesn't undo the button's own click.

## First paint

Import `use-more/label.css` once. Before the script has measured (server-rendered HTML, or the frame before hydration), it shows the text at `lines` lines and holds the button's row, so nothing flashes open and the page doesn't jump when the script takes over. If your text element uses `box-sizing: border-box` with vertical padding, set `--more-pad` to that padding.

The CSS also prints the whole text, with no buttons.

## Also handled

- **Accessibility.** Screen readers get the lines that are shown, not the clipped ones. Focus is managed on open and close. A button operated from the keyboard opens and closes at once.
- **Reduced motion.** The fade is kept, since it involves no movement.
- **Scaled containers.** Measurements account for CSS transforms such as `scale()`.
- **Feeds.** One batched read/write pass and one shared `ResizeObserver` cover every post on the page.
- **Server rendering.** The hook is safe to render on the server.

## Not handled

Kept out to stay small: images that load late inside the text, and the browser's find-in-page opening hidden text.

## Requirements

React 18 or later.

## License

MIT
