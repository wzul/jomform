// The control surface shared by Input, Textarea and Select (card t_f2e231d3).
//
// WHY THIS IS ONE CONSTANT AND NOT THREE COPIES: a border colour, a padding and a
// focus treatment written three times is how the app ended up with two border
// colours and three focus treatments across 61 pages. The three primitives differ
// only in the ELEMENT they render; everything about how a control looks is here.
//
// `jf-control` is a real class in `app/globals.css` (and it is the one piece that
// cannot be a utility): the global `:focus-visible` rule sets `border-radius: 4px`,
// and it is unlayered, so it outranks any Tailwind radius utility on the same
// element. `.jf-control:focus-visible` re-declares the radius at the same
// specificity from a block that sits below it, so a focused 8px control keeps an
// 8px ring instead of snapping to 4px.

export const CONTROL_CLASS =
  "jf-control w-full rounded-jf-md border border-[var(--jf-border-strong)] " +
  "bg-[var(--jf-surface)] px-jf-3 py-jf-2 text-jf-read-sm text-[var(--jf-text)] " +
  "placeholder:text-[var(--jf-muted)] transition-colors " +
  "focus:border-[var(--jf-primary)] " +
  "disabled:cursor-not-allowed disabled:opacity-60 " +
  "aria-invalid:border-[var(--jf-danger-text)]";
