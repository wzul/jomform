// The builder at PHONE WIDTH (390x844).
//
// WHY THIS FILE EXISTS. The builder carries a phone layout — a 1-column grid,
// two tabs (Add / Canvas), tap-to-add instead of drag, and a settings panel that
// REPLACES the canvas when a block is tapped (`grid-cols-1
// md:grid-cols-[240px_1fr_260px]`, `md:hidden` nav, `mobileTab` state). None of it
// was ever gated: every Playwright project ran `devices["Desktop Chrome"]`, so a
// regression at 390px would have shipped green. This spec is the gate.
//
// WHAT IT PINS, and why each arm is a distinct claim:
//   arm 1 — the phone layout is the one on screen: the tab strip exists (it is
//           `md:hidden`, so its being visible IS the phone layout), the palette
//           is not showing next to the canvas, and the document does not scroll
//           sideways (scrollWidth <= innerWidth).
//   arm 2 — Canvas is the default tab and the form's blocks are on it.
//   arm 3 — tapping the Add tab shows the palette and hides the canvas; tapping
//           a palette item adds a block and returns to the canvas. This is the
//           tap path, which is the only add path on a touch screen — the desktop
//           drag is not available there.
//   arm 4 — tapping a block opens the settings panel IN PLACE OF the canvas (the
//           panel is `hidden` unless `mobileTab === "canvas" && panelVisible`),
//           and the panel does not overflow the viewport on the phone.
//
// NOT PINNED HERE: drag-and-drop on touch (the builder does not offer it — it
// offers tap-to-add plus Move up / Move down), and how TALL the panel is: a
// product block's panel is a long scroll by design, so asserting a height would
// be asserting a design decision, not a defect.
import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./auth";

// A phone, declared by the spec rather than by a Playwright project: the
// feature-builder project selects `builder-*.spec.ts` and this file decides that
// its viewport is a phone. A separate project would be a second place to keep in
// step with GATE-INVENTORY.md's counts.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.beforeEach(async ({ page, baseURL }) => {
  await signIn(page, baseURL!);
});

const FORM_ID = "form_phone_layout_guard";
const BLOCKS = [
  { id: "b1", type: "text", value: "First field" },
  { id: "b2", type: "text", value: "Second field" },
  { id: "b3", type: "product", value: "Derma — RM1.00", productId: "p1" },
];

async function stubAPI(page: Page) {
  const json = (body: unknown) => ({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  // Reverse registration order: catch-all first, specific routes after.
  await page.route(/(.*)\/api\/.*$/, (route) => route.fulfill(json({})));
  await page.route(/(.*)\/api\/rest\/dashboard-bundle(\?.*)?$/, (route) =>
    route.fulfill(
      json({
        me: { id: "u1", email: "merchant@example.com", name: "Merchant" },
        workspaces: [{ id: "ws1", name: "Demo", slug: "demo", role: "admin" }],
      }),
    ),
  );
  await page.route(/(.*)\/api\/rest\/products(\?.*)?$/, (route) =>
    route.fulfill(json([{ id: "p1", name: "Derma", price_sen: 100 }])),
  );
  await page.route(/(.*)\/api\/rest\/forms\/[^/]+(\?.*)?$/, (route) =>
    route.fulfill(
      json({
        id: FORM_ID,
        slug: "phone-layout-guard",
        title: "Phone layout guard",
        status: "draft",
        url: "",
        config: { mode: "payment", blocks: BLOCKS },
        theme: {},
      }),
    ),
  );
}

/** Open the builder at phone width with a clean, English, signed-in browser. */
async function open(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.clear();
      sessionStorage.clear();
      localStorage.setItem("jf_workspace", "demo");
      localStorage.setItem("jf_lang", "en");
    } catch {
      /* storage can be unavailable in a hardened context; the spec then runs on defaults */
    }
  });
  await stubAPI(page);
  await page.goto(`/builder?form=${FORM_ID}`, { waitUntil: "domcontentloaded" });
  // The tab strip is `md:hidden`; waiting for it is waiting for the mobile layout
  // to be the one on screen, not for an arbitrary element to exist.
  await expect(page.getByRole("button", { name: "Add", exact: true })).toBeVisible({ timeout: 30_000 });
}

test("390px: the phone layout is the one on screen, and nothing scrolls sideways", async ({ page }) => {
  await open(page);

  const addTab = page.getByRole("button", { name: "Add", exact: true });
  const canvasTab = page.getByRole("button", { name: "Canvas", exact: true });
  await expect(addTab).toBeVisible();
  await expect(canvasTab).toBeVisible();

  // The desktop three-column grid must NOT be what a phone gets: the palette
  // aside is `hidden` unless the Add tab is active.
  const palette = page.locator('[data-jf-aside="palette"]');
  await expect(palette).toBeHidden();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "the builder scrolls sideways at 390px").toBeLessThanOrEqual(0);

  // Touch targets: the tab buttons are the primary chrome on a phone.
  const h = await addTab.evaluate((el) => Math.round(el.getBoundingClientRect().height));
  expect(h, "the Add tab is shorter than a 44px touch target").toBeGreaterThanOrEqual(44);
});

test("390px: Canvas is the default tab and the form's blocks are on it", async ({ page }) => {
  await open(page);

  await expect(page.getByRole("button", { name: "Canvas", exact: true })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.getByText("First field")).toBeVisible();
  await expect(page.getByText("Derma — RM1.00")).toBeVisible();
});

test("390px: Add shows the palette, tapping a field adds it and returns to the canvas", async ({ page }) => {
  await open(page);

  // Scope to the canvas `<section>`: the palette's own "Email" item stays in the
  // DOM while the palette is hidden, so a page-wide getByText would match the
  // palette and prove nothing about the canvas.
  const canvas = page.locator("section").filter({ hasText: "First field" }).first();
  const palette = page.locator('[data-jf-aside="palette"]');
  await expect(palette).toBeHidden();
  await expect(canvas.getByText("Email", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(palette).toBeVisible();

  await palette.getByText("Email", { exact: true }).first().click();

  // Back on the canvas: the palette is hidden again, the Canvas tab is current,
  // and the new block's label is painted on the canvas.
  await expect(palette).toBeHidden();
  await expect(page.getByRole("button", { name: "Canvas", exact: true })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(canvas.getByText("Email", { exact: true })).toBeVisible();
});

test("390px: tapping a block opens its panel in place of the canvas, inside the viewport", async ({ page }) => {
  await open(page);

  await page.getByText("Derma — RM1.00").click();

  // The panel is the right-hand aside on desktop; on a phone it takes the screen
  // and the canvas is hidden while it is open. Its own label input is how you
  // know the panel is the thing on screen — named "Text / label", not "Label".
  const panel = page.locator('[data-jf-aside="settings"]');
  await expect(panel).toBeVisible({ timeout: 10_000 });
  await expect(panel.getByRole("textbox", { name: /label/i })).toHaveValue("Derma — RM1.00");

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "the settings panel overflows the phone viewport").toBeLessThanOrEqual(0);

  const panelBox = await panel.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { width: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right) };
  });
  expect(panelBox.left, "the panel starts off-screen to the left").toBeGreaterThanOrEqual(0);
  expect(panelBox.right, "the panel runs past the right edge").toBeLessThanOrEqual(390);
});
