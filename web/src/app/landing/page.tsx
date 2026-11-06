"use client";

// Marketing landing page — i18n (EN default, BM toggle in-shell).
import { useEffect } from "react";
import { useI18n } from "../../components/i18n";
import OperatorNotice from "../../components/OperatorNotice";

const FEATURES = [
  { icon: "✏️", key: "land.f1" as const },
  { icon: "💳", key: "land.f2" as const },
  { icon: "🤖", key: "land.f3" as const },
  { icon: "📊", key: "land.f4" as const },
  { icon: "🤝", key: "land.f5" as const },
];

const STEPS = [
  { t: "land.step1t" as const, b: "land.step1b" as const },
  { t: "land.step2t" as const, b: "land.step2b" as const },
  { t: "land.step3t" as const, b: "land.step3b" as const },
];

export default function Landing() {
  const { t, lang } = useI18n();

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  return (
    <main className="min-h-screen bg-white">
      {/* nav
          `flex-wrap` + `gap-y-2` (card t_68456ead): a nav row is three items —
          the wordmark, the language switch and Log in — and every one of them
          grows with the browser's default font size while the 320px viewport
          does not. At a 24px root the three needed ~317px of a 260px content
          box, so the row could not shrink (each item's min-content is its own
          text) and the Log in button was pushed 26.7px past the right edge,
          clipped on screen and dragging the whole page into a 64px sideways
          pan. Wrapping moves it to a second row instead of off the page; at
          100% text size the three items still fit on one row, so nothing
          changes there (measured: pan 0 at 16px, both before and after). */}
      <nav className="flex flex-wrap items-center justify-between gap-y-2 border-b border-slate-100 px-5 py-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--jf-primary)] text-sm font-bold text-white">
            JF
          </div>
          <span className="text-jf-md font-semibold">
            Jom<span className="text-[var(--jf-primary)]">Form</span>
          </span>
        </div>
        <div className="flex items-center gap-4">
          <a href="/builder" className="hidden text-sm text-slate-500 hover:text-slate-800 sm:block">
            {t("land.buildForm")}
          </a>
          <LangButtons />
        </div>
        {/* `whitespace-nowrap` (card t_68456ead): at a raised root font the
            label used to break to two lines inside the button ("Log" / "in"),
            because the button was the item the flex row squeezed last. The
            label is one unit; the row wraps instead of the words. */}
        <a href="/login" className="whitespace-nowrap rounded-lg bg-[var(--jf-primary)] px-4 py-2 text-sm font-medium text-white hover:opacity-90">
          {t("land.login")}
        </a>
      </nav>

      {/* hero */}
      <section className="mx-auto max-w-3xl px-6 pb-16 pt-20 text-center">
        <p className="mb-3 inline-block rounded-full border border-indigo-100 bg-indigo-50 px-3 py-1 text-xs font-medium text-[var(--jf-primary-on-tint)]">
          {t("land.badge")}
        </p>
        <h1 className="text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          {t("land.hero1")}{" "}
          {/* `rtl:[overflow-wrap:anywhere]` (card t_51990bdc): one word of the
              Arabic `land.hero2` ("اقبل المدفوعات عبر CHIP") has a 286.8px
              min-content width at the 54px h1 size and the hero column is only
              248px at a 24px root, so the unbreakable run made the document
              323px wide (scrollWidth 323 vs clientWidth 320 — a 3px pan, and
              innerWidth expanded to 323). Permitting a break inside that line
              removes the pan (scrollWidth 320) and is inert everywhere else:
              LTR locales keep `overflow-wrap: normal`, and at a 16px root no
              word of any locale is wider than its column, so no line breaks
              move. Scoped to the direction rather than applied to the h1 so the
              en/ms hero stays byte-identical (ms would break "tempahan" at
              320px/24px: its line is 254.4px in the 248px column). */}
          <span className="text-[var(--jf-primary)] rtl:[overflow-wrap:anywhere]">{t("land.hero2")}</span>
        </h1>
        {/* The subtitle carries the same break guard for the same reason (card
            t_51990bdc): in ta one run of `land.sub` is 289.9px wide at a 24px
            root — past the 248px column AND 5.9px past the 320px viewport (the
            H1's own overflow stops at 318.7 and does not pan), so a ta document
            measured scrollWidth 326 / innerWidth 326 after the CTA row was
            fixed. Unlike the h1 line above, the offending locale here is LTR,
            so the guard is scoped to the width band where it overflows
            (`max-[14.7em]`, the em-scaled band the CTA row uses) instead of to
            a direction: it is inert in en/ms/ar/zh, which have no subtitle run
            wider than the column at this size, and inert at a 16px root. */}
        <p className="mx-auto mt-5 max-w-xl text-lg text-slate-500 max-[14.7em]:[overflow-wrap:anywhere]">{t("land.sub")}</p>
        {/* hero CTAs — `max-[14.7em]:flex-wrap` (card t_51990bdc): the pair of
            labels is 13.84em of text+padding plus the 0.75em gap at any root
            size, while the 1.5em side padding leaves the row 100vw - 3em wide,
            so below 14.7em of viewport it cannot fit — and `flex` without
            `flex-wrap` pushed the second button off the page instead of
            reflowing. Measured at 320px with a 24px root: ms "Start free →"
            left -15 / right 146.4 and "Macam mana ia berfungsi" right 335,
            documentElement scrollWidth 335 vs clientWidth 320 (a 15px pan; ta
            pans 7 and ar 3 at the same size). Wrapping moves the second button
            to its own row: scrollWidth 320, pan 0. The breakpoint is stated in
            `em`, not px, so it follows the browser's default font size: at a
            16px root the same 320px viewport is 20em, so the 100%-text layout
            (two squeezed buttons on one row) is untouched. */}
        <div className="mt-8 flex items-center justify-center gap-3 max-[14.7em]:flex-wrap">
          <a href="/login" className="rounded-xl bg-[var(--jf-primary)] px-6 py-3 text-sm font-semibold text-white hover:opacity-90">
            {t("land.cta1")}
          </a>
          <a href="#how" className="rounded-xl border border-slate-200 px-6 py-3 text-sm font-medium text-slate-600 hover:bg-slate-50">
            {t("land.cta2")}
          </a>
        </div>
      </section>

      {/* how it flows */}
      <section id="how" className="mx-auto max-w-4xl border-t border-slate-100 px-6 py-16">
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-3">
          {STEPS.map((s) => (
            <div key={s.t}>
              <p className="text-sm font-semibold text-[var(--jf-primary)]">{t(s.t)}</p>
              <p className="mt-2 text-sm text-slate-500">{t(s.b)}</p>
            </div>
          ))}
        </div>
      </section>

      {/* MCP selling point — the headline differentiator */}
      <section className="mx-auto max-w-4xl px-6 py-10">
        <div className="rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 via-white to-white p-8 text-center">
          <p className="text-3xl">🤖</p>
          <h2 className="mt-2 text-xl font-bold text-slate-900 sm:text-2xl">
            {t("land.mcptitle")}
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-slate-600">
            {t("land.mcpbody")}
          </p>
          <p className="mt-4 break-all rounded-xl bg-slate-900 p-4 font-mono text-jf-xs text-emerald-300">
            {t("land.mcpsnippet")}
          </p>
          <a
            href="/mcp"
            className="mt-5 inline-block rounded-lg bg-[var(--jf-primary)] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
          >
            {t("land.mcpguide")}
          </a>
        </div>
      </section>

      {/* use case showcase — wedding / RSVP (issue #381) */}
      <section className="mx-auto max-w-4xl border-t border-slate-100 px-6 py-16">
        <p className="text-center text-xs font-semibold uppercase tracking-widest text-[var(--jf-primary)]">
          {t("land.usecasetitle")}
        </p>
        <div className="mt-6 rounded-2xl border border-slate-200 bg-gradient-to-br from-rose-50 via-white to-white p-8">
          <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-rose-100 text-4xl">
              💍
            </div>
            <div className="text-center sm:text-left">
              <h2 className="text-xl font-bold text-slate-900 sm:text-2xl">
                {t("land.weddingtitle")}
              </h2>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-600">
                {t("land.weddingbody")}
              </p>
              <ul className="mt-5 grid grid-cols-1 gap-2 text-sm text-slate-600 sm:grid-cols-2">
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.wedding1")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.wedding2")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.wedding3")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.wedding4")}
                </li>
              </ul>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                <a
                  href="/builder"
                  className="rounded-lg bg-[var(--jf-primary)] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
                >
                  {t("land.weddingcta")}
                </a>
                <a
                  href="/mcp"
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
                >
                  {t("land.weddingmcp")}
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* use case showcase — QR ordering / restaurant (issue #441) */}
      <section className="mx-auto max-w-4xl border-t border-slate-100 px-6 py-16">
        <div className="mt-6 rounded-2xl border border-slate-200 bg-gradient-to-br from-emerald-50 via-white to-white p-8">
          <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 text-4xl">
              🍽️
            </div>
            <div className="text-center sm:text-left">
              <h2 className="text-xl font-bold text-slate-900 sm:text-2xl">
                {t("land.qrtitle")}
              </h2>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-600">
                {t("land.qrbody")}
              </p>
              <ul className="mt-5 grid grid-cols-1 gap-2 text-sm text-slate-600 sm:grid-cols-2">
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.qr1")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.qr2")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.qr3")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.qr4")}
                </li>
              </ul>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                <a
                  href="/builder"
                  className="rounded-lg bg-[var(--jf-primary)] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
                >
                  {t("land.qrcta")}
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* use case showcase — recurring class / tuition fees (card t_345b0c87).
          Every bullet is a behaviour that exists today, and this is the mapping:
            * "registration form: student, subject / level, session date & time"
              — two sources, because no shipped template carries a date or time
              block: `tpl-tuition` (Education) ships the registration form —
              student name, parent email/phone, subject/level and the
              registration-fee product — in its `blocks` JSON
              (api/internal/db/migrations/000027_template_library.up.sql:55-57).
              The session date & time is added in the builder from the palette's
              own `date`/`time` blocks (web/src/app/builder/page.tsx:145-146,
              PALETTE_GROUPS), painted by
              api/internal/httpapi/render_blocks.go `dateInputType` (:443).
            * "one-off registration fee, receipt emailed on payment" — a
              `one_time` product pays on submit and the buyer receipt is sent for
              it: sendReceiptAsync runs for every sale that is NOT a subscription
              (api/internal/payments/purchases.go:229).
            * "monthly class fee auto-charged to the saved card" — a product with
              type=subscription + billing_period month (api/internal/dbstore/product.go:25-26)
              saves the card at checkout (ForceRecurring for SaleTypeSubscription,
              purchases.go:113) and the hourly due-charge sweep charges that token,
              with the 3-attempt/24h retry ladder and cancel at day 7
              (api/internal/payments/recurring.go).
            * "subscriptions managed from the dashboard or MCP" — the
              /subscriptions page and the list_subscriptions / cancel_subscription /
              retry_subscription / update_subscription_card MCP tools
              (api/internal/mcpsrv/tools.go:122-134).
          Deliberately NOT written, because the code has no such feature: class
          slots with remaining seats, a real-time calendar, attendance, or tiered
          membership. The receipt is claimed for the one-off fee only — a recurring
          charge sends no buyer receipt (purchases.go, `cur.SaleType !=
          dbstore.SaleTypeSubscription`). The seat cap in the body is the existing
          entry limit (forms.entry_limit, api/internal/httpapi/restrictions.go:41). */}
      <section className="mx-auto max-w-4xl border-t border-slate-100 px-6 py-16">
        <div className="mt-6 rounded-2xl border border-slate-200 bg-gradient-to-br from-sky-50 via-white to-white p-8">
          <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-sky-100 text-4xl">
              🎓
            </div>
            <div className="text-center sm:text-left">
              <h2 className="text-xl font-bold text-slate-900 sm:text-2xl">
                {t("land.tuitiontitle")}
              </h2>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-600">
                {t("land.tuitionbody")}
              </p>
              <ul className="mt-5 grid grid-cols-1 gap-2 text-sm text-slate-600 sm:grid-cols-2">
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.tuition1")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.tuition2")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.tuition3")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.tuition4")}
                </li>
              </ul>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                <a
                  href="/builder"
                  className="rounded-lg bg-[var(--jf-primary)] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
                >
                  {t("land.tuitioncta")}
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* use case showcase — Canva→Claude→MCP customization (issue #441) */}
      <section className="mx-auto max-w-4xl border-t border-slate-100 px-6 py-16">
        <div className="mt-6 rounded-2xl border border-slate-200 bg-gradient-to-br from-violet-50 via-white to-white p-8">
          <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-violet-100 text-4xl">
              🎨
            </div>
            <div className="text-center sm:text-left">
              <h2 className="text-xl font-bold text-slate-900 sm:text-2xl">
                {t("land.canvatitle")}
              </h2>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-600">
                {t("land.canvabody")}
              </p>
              <ul className="mt-5 grid grid-cols-1 gap-2 text-sm text-slate-600 sm:grid-cols-2">
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.canva1")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.canva2")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.canva3")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.canva4")}
                </li>
              </ul>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                <a
                  href="/mcp"
                  className="rounded-lg bg-[var(--jf-primary)] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
                >
                  {t("land.canvacta")}
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* use case showcase — affiliate marketing (issue #450) */}
      <section className="mx-auto max-w-4xl border-t border-slate-100 px-6 py-16">
        <div className="mt-6 rounded-2xl border border-slate-200 bg-gradient-to-br from-amber-50 via-white to-white p-8">
          <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-4xl">
              🤝
            </div>
            <div className="text-center sm:text-left">
              <h2 className="text-xl font-bold text-slate-900 sm:text-2xl">
                {t("land.afftitle")}
              </h2>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-600">
                {t("land.affbody")}
              </p>
              <ul className="mt-5 grid grid-cols-1 gap-2 text-sm text-slate-600 sm:grid-cols-2">
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.aff1")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.aff2")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.aff3")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.aff4")}
                </li>
              </ul>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                <a
                  href="/settings"
                  className="rounded-lg bg-[var(--jf-primary)] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
                >
                  {t("land.affcta")}
                </a>
                <a
                  href="/mcp"
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
                >
                  {t("land.affmcp")}
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* use case showcase — club / society membership with recurring fees
          (card t_72d8fbac). Every bullet is a behaviour that exists today: the
          month|year billing period and the hourly due-charge sweep
          (api/internal/payments/recurring.go), the card token saved at
          checkout, the /subscriptions dashboard, and the subscription MCP
          tools. No receipt bullet — a subscription payment sends no buyer
          receipt (api/internal/payments/purchases.go skips it for
          SaleTypeSubscription). */}
      <section className="mx-auto max-w-4xl border-t border-slate-100 px-6 py-16">
        <div className="mt-6 rounded-2xl border border-slate-200 bg-gradient-to-br from-teal-50 via-white to-white p-8">
          <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-teal-100 text-4xl">
              🎟️
            </div>
            <div className="text-center sm:text-left">
              <h2 className="text-xl font-bold text-slate-900 sm:text-2xl">
                {t("land.membershiptitle")}
              </h2>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-600">
                {t("land.membershipbody")}
              </p>
              <ul className="mt-5 grid grid-cols-1 gap-2 text-sm text-slate-600 sm:grid-cols-2">
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.membership1")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.membership2")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.membership3")}
                </li>
                <li className="flex items-center gap-2">
                  <span className="text-[var(--jf-primary)]">✓</span> {t("land.membership4")}
                </li>
              </ul>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                <a
                  href="/builder"
                  className="rounded-lg bg-[var(--jf-primary)] px-4 py-2 text-sm font-medium text-white hover:opacity-90"
                >
                  {t("land.membershipcta")}
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* features */}
      <section className="mx-auto max-w-4xl border-t border-slate-100 px-6 py-16">
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
          {FEATURES.map((f) => (
            <div key={f.key} className="flex gap-3">
              <span className="text-2xl">{f.icon}</span>
              <p className="text-sm leading-relaxed text-slate-600">{t(f.key)}</p>
            </div>
          ))}
        </div>
      </section>

      {/* footer */}
      <footer className="border-t border-slate-100 px-6 py-8 text-center text-xs text-slate-500">
        {/* `flex-wrap` + `gap-y-1` (card t_68456ead): the five links are
            min-content ("Brand" cannot break at all) plus four gaps that scale
            with the root font; at a 24px root they need 394px inside a 248px
            footer, and a `nowrap` row SHRINKS its items, so the row overflowed
            on both sides of `justify-center` and dragged the page 64px sideways
            with it. At 100% text the same squeeze was already visible: the row
            is 272px wide and the five intact labels plus four 24px gaps need
            354px, so `nowrap` compressed "Privacy Policy" into a 49.7px box and
            "Terms of Service" into 60.5px, breaking each label onto two lines
            inside its own link. Wrapping gives every link its natural width on
            one line and puts the overflow on a second row, which is the honest
            shape at 320px: pan stays 0, the footer grows 4px (201 -> 205) for
            the row gap, and no label is broken. */}
        <div className="flex flex-wrap justify-center gap-x-6 gap-y-1 pb-4 text-xs text-slate-500">
          <a href="/legal/privacy" className="hover:underline">Privacy Policy</a>
          <a href="/legal/terms" className="hover:underline">Terms of Service</a>
          <a href="/docs" className="hover:underline">Docs</a>
          {/* t_bac29e18: the REST API is a product surface, so it is reachable
              from the public footer as well as the docs nav. */}
          <a href="/docs/api" className="hover:underline">API</a>
          <a href="/brand" className="hover:underline">Brand</a>
        </div>
        <p>
          {t("land.footer")}
        </p>
        {/* Who runs JomForm. The landing page is also the logged-out home page,
            so this is the home footer too. One shared component — see
            src/lib/operator.ts for the single source of the identifiers. */}
        <OperatorNotice className="mt-2" />
      </footer>
    </main>
  );
}

function LangButtons() {
  const { lang, setLang } = useI18n();
  return (
    <div className="flex overflow-hidden rounded-md border border-slate-200 text-xs">
      {(["en", "ms"] as const).map((l) => (
        <button
          key={l}
          onClick={() => setLang(l)}
          className={`px-2 py-1 font-medium transition-colors ${
            lang === l ? "bg-[var(--jf-primary)] text-white" : "bg-white text-slate-500"
          }`}
        >
          {l === "en" ? "EN" : "BM"}
        </button>
      ))}
    </div>
  );
}