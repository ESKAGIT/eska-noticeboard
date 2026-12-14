// Run with Playwright on NODE_PATH. All requests, including saves, stay in memory.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const root = path.join(__dirname, "..", "public");
const keys = ["image", "imageLeft", "imageRight", "image4", "image5", "image6", "image7", "image8"];
const files = keys.map((key) => ({
  name: key + ".svg", mimeType: "image/svg+xml",
  buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>')
}));
let board = require("../data/noticeboard.json");
board.slides = ["carousel", "collage"].map((template) => ({
  id: template, template, visible: true, duration: 5000, animation: "fade-up",
  fields: { heading: template, galleryInterval: "5000" }
}));
let uploads = 0;
async function mock(route) {
  const req = route.request();
  const { origin, pathname } = new URL(req.url());
  if (origin !== "https://eska.test") return route.abort();
  if (pathname === "/api/noticeboard") {
    if (req.method() === "PUT") {
      board = req.postDataJSON();
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: board });
  }
  if (pathname === "/api/upload") return route.fulfill({ json: { url: "/test-" + (++uploads) + ".svg" } });
  if (pathname.startsWith("/api/")) {
    return route.fulfill({ json: { persistent: true, noticeboard: { slideCount: 2 }, media: [], backups: [] } });
  }
  if (pathname.startsWith("/test-")) return route.fulfill({ body: files[0].buffer, contentType: "image/svg+xml" });
  const file = ["/admin", "/screen"].includes(pathname) ? "index.html" : pathname.slice(1);
  return route.fulfill({ path: path.join(root, file) });
}

(async () => {
  const browser = await chromium.launch();
  try {
    const errors = [];
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", mock);
    await page.goto("https://eska.test/admin");
    await page.locator("#mediaUpload").setInputFiles(files);
    await page.locator("#applyToImage").evaluate((button) => button.click());
    const last = page.locator('.preview-wrap .photo-carousel-item[data-image-key="image8"]');
    await last.waitFor({ state: "attached" });
    assert.equal(uploads, 8);
    assert.equal(await page.locator("#mediaLibraryTarget option[value=image8]").count(), 1);
    const toggle = page.locator("#quickTextEditor [data-quick-toggle]");
    if (await toggle.textContent() === "Show") await toggle.click();
    for (const key of ["image7", "image8"]) {
      await page.locator("[data-image-pick=" + key + "]").click();
      assert.equal(await page.locator(".preview-wrap .photo-carousel-item.is-active").getAttribute("data-image-key"), key);
    }
    const save = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith("/api/noticeboard"));
    await page.locator('[data-image-control="Width"]').fill("650");
    await page.locator('[data-carousel-control="image8:Duration"]').evaluate((input) => {
      input.value = "6";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.locator("#saveBoard").evaluate((button) => button.click());
    await save;
    const fields = board.slides[0].fields;
    assert.deepEqual(keys.map((key) => fields[key]), keys.map((_, i) => "/test-" + (i + 1) + ".svg"));
    assert.equal(fields.image8Width, "650px");
    assert.equal(Number(fields.carouselImage8Duration), 6000);
    await page.reload();
    await last.waitFor({ state: "attached" });
    assert.equal(await last.evaluate((el) => getComputedStyle(el).width), "650px");
    await page.locator('.slide-list-item[data-id="collage"]').click();
    await page.locator("[data-image-pick=image8]").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#applyToImage7, #mediaLibraryTarget option[value=image8]").count(), 0);

    await page.clock.install({ time: new Date("2026-12-14T12:00:00Z") });
    await page.clock.pauseAt(new Date("2026-12-14T12:00:05Z"));
    await page.goto("https://eska.test/screen");
    const active = page.locator("#screenStage .photo-carousel-item.is-active");
    for (const key of keys) {
      assert.equal(await active.getAttribute("data-image-key"), key);
      await page.clock.fastForward(key === "image8" ? 5999 : 4999);
      assert.equal(await active.getAttribute("data-image-key"), key);
      await page.clock.fastForward(1);
    }
    await page.locator('#screenStage [data-slide-id="collage"]').waitFor();
    assert.deepEqual(errors, []);
    console.log("Eight uploads, preview, sizing, save/reload, timing, advance and six-slot collage passed.");
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
