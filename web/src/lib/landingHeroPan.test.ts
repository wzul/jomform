// Regression guard for "the landing hero still pans sideways at 320px with the
// browser font raised to 24px — 15px in ms (hero CTA row), 3px in ar (hero h1
// line)" (card t_51990bdc).
//
// THE DEFECT (measured on prod v1.23.0 @ d35f7b94, 2026-11-06, Chromium
// 320x844 dsf2 mobile viewport, root font 24px via CDP Page.setFontSizes,
// fresh browser state, `jf_lang` set and the page reloaded):
//
//   ms  documentElement.scrollWidth 335 vs clientWidth 320 — a 15px pan, with
//       innerWidth expanded to 335. The hero CTA row was `flex` without
//       `flex-wrap`, and its two buttons cannot shrink below their own
//       min-content (161.5px + 170.6px + the 18px gap = 350.1px in a 248px
//       column), so both overflowed it: "Mula percuma →" at left -15 /
//       right 146.4, "Macam mana ia berfungsi" at right 335.
//   ta  the same row pans 7px (334.6px of min-content) — not in the card, found
//       while measuring every locale. With the row fixed, ta still panned 6px
//       from a SECOND site: one run of the hero subtitle `land.sub`
//       ("மலேசிய சமூக விற்பனையாளர்களுக்கான …") is 289.9px wide at a 24px root,
//       i.e. past the 248px column and 5.9px past the 320px viewport (the h1's
//       own widest line stops at 318.7 and does not pan), so ta measured
//       scrollWidth 326 / innerWidth 326.
//   ar  the hero's SECOND LINE pans 3px, and it is not the CTA row: the Arabic
//       `land.hero2` carries one word whose min-content width is 286.8px in the
//       248px column, so the <h1> span box measured left -0.8 / right 286 and
//       the document 323px wide. `display:none` on that span in-page gives
//       pan 0.
//
//   All of it is raised-text specific: at a 16px root the three pages are pan 0
//   in every locale, because the column is `100vw - 3em` while the labels are a
//   fixed number of em wide — the two only collide when the root font grows.
//
// THE FIX, and why each half is shaped the way it is:
//   * the CTA row wraps only BELOW 14.7em of viewport
//     (`max-[14.7em]:flex-wrap`), not unconditionally. The pair needs 13.84em
//     of text+padding plus the 0.75em gap = 14.59em, so 14.7em is the first
//     viewport width at which the row has to reflow; and an `em` breakpoint
//     follows the browser's default font size, so the same 320px viewport is
//     20em at a 16px root and the 100%-text layout keeps its one-line,
//     two-button shape (measured: 112.05 / 147.95 at 16px before and after;
//     at 320px/24px the same row goes 161.5+170.6 with pan 15 -> wrapped onto
//     two rows with pan 0).
//   * the hero2 span breaks inside a word only in the direction that overflows
//     (`rtl:[overflow-wrap:anywhere]`). Applied unscoped it would also break
//     ms "tempahan" at 320px/24px (that line is 254.4px in a 248px column but
//     does not pan, because the 36px padding absorbs it), i.e. it would move a
//     line nobody reported. At a 16px root no word of any locale exceeds its
//     column, so no line break moves there either.
//
// WHY A SOURCE-CONTRACT TEST AND NOT A BROWSER TEST
//   This repo has no DOM/JSX unit runner (see src/lib/docsApiProseWrap.test.ts)
//   and the a11y gate cannot measure layout deformation. The pixel numbers above
//   were measured in a real browser and are re-checked in the card; what a unit
//   test can pin is the shape that carries the behaviour — a wrap that is
//   SCOPED in em (so it cannot silently start reflowing the 100% render), a
//   break guard that is SCOPED to RTL (so it cannot silently re-break LTR
//   lines), the two dictionary strings the measurements are derived from, and
//   that the sites are real so the assertions cannot pass vacuously.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const LANDING = "../app/landing/page.tsx";
const DICT = "../components/i18nDict.ts";

const landing = readFileSync(fileURLToPath(new URL(LANDING, import.meta.url)), "utf8");
const dict = readFileSync(fileURLToPath(new URL(DICT, import.meta.url)), "utf8");

/** The em widths the measurements below are stated in. */
const PAIR_EM = 14.59; // 13.84em of text+padding + 0.75em gap at a 24px root
const ROOT16_VIEWPORT_EM = 20; // 320px at a 16px root

/** A class name that permits a break inside an unbreakable run. */
const BREAK_GUARD = /\[overflow-wrap:(?:anywhere|break-word)\]|\bbreak-words\b|\bbreak-all\b/;

const HERO = landing.match(/<section\b[^>]*>([\s\S]*?)<\/section>/);
const HERO_BODY = HERO?.[1] ?? "";
const CTA_ROW = HERO_BODY.match(/<div className="([^"]*)"[^>]*>\s*<a href="\/login"/);
const CTA_BLOCK = HERO_BODY.match(
  /<div className="[^"]*"[^>]*>\s*<a href="\/login"[\s\S]*?<\/a>\s*<a href="#how"[\s\S]*?<\/a>\s*<\/div>/,
);
const HERO2_SPAN = HERO_BODY.match(/<span className="([^"]*)">\{t\("land\.hero2"\)\}<\/span>/);
const HERO_SUB = HERO_BODY.match(/<p className="([^"]*)">\{t\("land\.sub"\)\}<\/p>/);

/** The `ms` value of a dictionary key (the label width the wrap threshold is derived from). */
function dictValue(key: string, lang: string): string | undefined {
  const entry = dict.match(new RegExp(`"${key.replace(".", "\\.")}":\\s*\\{([^}]*)\\}`));
  return entry?.[1].match(new RegExp(`\\b${lang}:\\s*"([^"]*)"`))?.[1];
}

test("the guard is looking at the real render sites (it cannot pass vacuously)", () => {
  assert.ok(HERO, `no <section> found in ${LANDING} — the hero assertions would be pinning nothing`);
  assert.match(
    HERO_BODY,
    /land\.badge[\s\S]*land\.hero1[\s\S]*land\.hero2[\s\S]*land\.cta2/,
    `${LANDING}: the first <section> no longer looks like the hero (badge / hero1 / hero2 / cta2) — ` +
      "every assertion below is anchored on it",
  );
  assert.ok(
    CTA_ROW,
    `no CTA row (a <div className="…"> opening immediately before the href="/login" hero button) in ` +
      `${LANDING} — the wrap assertion below would be pinning nothing`,
  );
  assert.ok(
    CTA_BLOCK,
    `the hero CTA row could not be read as the /login + #how pair in ${LANDING} — the wrap assertion ` +
      "below depends on both buttons living in that row",
  );
  assert.ok(
    HERO2_SPAN,
    `no <span className="…">{t("land.hero2")}</span> in ${LANDING} — that span is the 286.8px-wide ` +
      "Arabic run that made the ar document 323px wide",
  );
  assert.ok(
    HERO_SUB,
    `no <p className="…">{t("land.sub")}</p> in ${LANDING} — that paragraph is the 289.9px-wide ` +
      "Tamil run that left the ta document 326px wide",
  );
  // The numbers below are measurements of these two labels; if the copy moves,
  // the threshold has to be re-measured rather than silently inherited.
  assert.equal(
    dictValue("land.cta2", "ms"),
    "Macam mana ia berfungsi",
    `${DICT}: land.cta2.ms changed — the CTA row's 13.84em pair width was measured on this exact label ` +
      `at 320px / a 24px root; re-measure the row and update the max-[…em] breakpoint and this test`,
  );
  assert.equal(
    dictValue("land.hero2", "ar"),
    "اقبل المدفوعات عبر CHIP",
    `${DICT}: land.hero2.ar changed — the 286.8px min-content run that pans ar by 3px was measured on ` +
      "this exact string; re-measure the hero line and update this test",
  );
});

test("the hero CTA row wraps into two rows, but only below 14.7em of viewport", () => {
  const cls = (CTA_ROW as RegExpMatchArray)[1];
  const scopedWrap = cls.match(/max-\[([0-9.]+)em\]:flex-wrap/);

  assert.match(
    cls,
    /(^|\s)flex(\s|$)/,
    `the hero CTA row has className "${cls}" and is no longer a flex row — the wrap arm below assumes ` +
      "the two buttons are flex items (min-content floors are what make the pair overflow)",
  );
  assert.ok(
    scopedWrap,
    `the hero CTA row has className "${cls}" with no em-scoped wrap — without it the two buttons ` +
      "(350.1px of min-content in a 248px column at 320px / a 24px root) are pushed past the " +
      "viewport edge: ms pans 15px, ta 7px (measured)",
  );
  // Unconditional wrap is a regression of its own: at 320px / a 16px root the
  // row currently fits (112.05 + 147.95 + 12 = 272px in a 272px column), and
  // `flex-wrap` reflows it there too, changing the 100%-text render on a page
  // nobody reported.
  assert.doesNotMatch(
    cls,
    /(^|\s)flex-wrap(\s|$)/,
    `the hero CTA row has className "${cls}" with an UNCONDITIONAL flex-wrap — that also reflows the ` +
      "16px render (320px is 20em at a 16px root: the pair fits and must stay on one row). Scope the " +
      "wrap to a max-[…em] variant instead",
  );

  const threshold = Number(scopedWrap?.[1]);
  assert.ok(
    Number.isFinite(threshold) && threshold > PAIR_EM && threshold < ROOT16_VIEWPORT_EM,
    `the hero CTA row wraps below ${scopedWrap?.[1]}em, outside the only window that both fixes the pan ` +
      `and leaves the 100% render alone: it must be above the ${PAIR_EM}em the two labels actually ` +
      `need (otherwise ms still pans 15px at 320px / a 24px root) and below the ` +
      `${ROOT16_VIEWPORT_EM}em that the same 320px viewport measures at a 16px root (otherwise the ` +
      "two-button 100%-text row reflows)",
  );

  // Wrapping must stay centred — the original row centred the pair, and a
  // wrapped line that is left-aligned under a centred one reads as a bug.
  assert.match(
    cls,
    /\bjustify-center\b/,
    `the hero CTA row has className "${cls}" without justify-center — the wrapped second row would ` +
      "sit against the left edge under a centred first row",
  );
  assert.match(
    cls,
    /(^|\s)gap-3(\s|$)/,
    `the hero CTA row has className "${cls}" without gap-3 — once the row can wrap (below 14.7em) the ` +
      "two rows need a vertical gap, which gap-3 already provides (measured row-gap 18px at a 24px root)",
  );
});

test("the hero's second line may break inside a word, but only in RTL", () => {
  const cls = (HERO2_SPAN as RegExpMatchArray)[1];

  assert.match(
    cls,
    /\brtl:\[overflow-wrap:anywhere\]/,
    `the hero2 <span> has className "${cls}" without rtl:[overflow-wrap:anywhere] — one Arabic word ` +
      "is 286.8px wide in the 248px hero column at a 24px root and drags the whole document to 323px " +
      "(an ar pan of 3px; the span measured left -0.8 / right 286)",
  );
  // Unscoped, the guard also breaks ms "tempahan" (254.4px line in a 248px
  // column at 320px/24px) — a line that does not pan, because the 36px padding
  // absorbs the 6.4px overhang.
  const unscoped = cls.replace(/\brtl:\[overflow-wrap:anywhere\]/g, "");
  assert.doesNotMatch(
    unscoped,
    BREAK_GUARD,
    `the hero2 <span> has className "${cls}" with an UNSCOPED break guard — that also re-breaks the ` +
      'ms line ("tempahan" is 254.4px in a 248px column at 320px / a 24px root) and moves a line that ' +
      "does not pan. Keep the guard on the rtl: variant",
  );
  // The scoped utility compiles to `&:where(:dir(rtl), [dir="rtl"], [dir="rtl"] *)`,
  // so it only fires because the provider sets the attribute on the document
  // element; if that moves, the guard stops matching and this test says so.
  assert.match(
    cls,
    /text-\[var\(--jf-primary\)\]/,
    `the hero2 <span> has className "${cls}" and lost its primary colour — the span is the second ` +
      "half of the hero headline; if the site is restyled, keep the rtl guard on whatever class the " +
      "span ends up carrying",
  );
});

test("the hero subtitle breaks inside a word, but only in the narrow/raised-text band", () => {
  const cls = (HERO_SUB as RegExpMatchArray)[1];
  const band = cls.match(/max-\[([0-9.]+)em\]:\[overflow-wrap:anywhere\]/);

  assert.ok(
    band,
    `the hero subtitle has className "${cls}" with no em-scoped break guard — in ta one run of ` +
      `land.sub is 289.9px wide at a 24px root, 5.9px past the 320px viewport, so the document ` +
      "measures scrollWidth 326 / innerWidth 326 (a 6px pan)",
  );
  // Band, not unconditional: at 360px / a 24px root the same Tamil run is
  // 289.9px in a 288px column — it overflows the column by 1.9px but the 36px
  // padding absorbs it and the page does not pan, so breaking there would move
  // a line nobody reported.
  const unscoped = cls.replace(/max-\[[0-9.]+em\]:\[overflow-wrap:anywhere\]/g, "");
  assert.doesNotMatch(
    unscoped,
    BREAK_GUARD,
    `the hero subtitle has className "${cls}" with an UNSCOPED break guard — that also re-breaks the ` +
      "ta subtitle at 360px / a 24px root, where the run overflows the 288px column by 1.9px but the " +
      "padding absorbs it and nothing pans",
  );
  // One band, one reason: the subtitle and the CTA row overflow at the same
  // em-scaled viewport widths, so they must agree on the breakpoint.
  const ctaBand = (CTA_ROW as RegExpMatchArray)[1].match(/max-\[([0-9.]+)em\]:flex-wrap/);
  assert.equal(
    band?.[1],
    ctaBand?.[1],
    `the hero subtitle breaks below ${band?.[1]}em but the CTA row wraps below ${ctaBand?.[1]}em — ` +
      "both are the same raised-text overflow, so they share one band (and one re-measurement when " +
      "the copy changes)",
  );
  // The measurement is of the 1.125rem subtitle at a 24px root; if the type
  // scale moves, the 289.9px run and its band have to be re-measured.
  assert.match(
    cls,
    /(^|\s)text-lg(\s|$)/,
    `the hero subtitle has className "${cls}" without text-lg — the 289.9px Tamil run was measured at ` +
      "this type step (1.125rem = 27px at a 24px root); re-measure before changing it",
  );
});
