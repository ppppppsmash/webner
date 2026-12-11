/**
 * Management smoke test (Playwright, headless Chromium).
 * Requires: dev server on BASE_URL (default http://localhost:3000), the realtime relay (`pnpm live:dev`,
 * with LIVE_HOST=localhost:1999 and LIVE_SECRET in .env) and a seeded owner
 * (SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD from .env).
 *
 *   pnpm e2e
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Page } from "playwright";
import postgres from "postgres";
import { readSheet } from "read-excel-file/node";
import { buildXlsx, IMPORT_HEADINGS } from "./xlsx";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const EMAIL = process.env.SEED_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? "";
const OUT = process.env.E2E_OUT ?? path.resolve("e2e/output");

const log = (msg: string) => console.log(`• ${msg}`);

async function shot(page: Page, name: string) {
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
}

async function main() {
  if (!EMAIL || !PASSWORD) throw new Error("SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD are required");
  await mkdir(OUT, { recursive: true });

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });

  try {
    // --- login -------------------------------------------------------------
    await page.goto(`${BASE_URL}/management/products`);
    await page.waitForURL(/\/management\/login/);
    await shot(page, "01-login");
    await page.fill("#email", EMAIL);
    await page.fill("#password", "wrong-password");
    await page.click('button[type="submit"]');
    await page.getByText("電子郵件或密碼不正確").waitFor();
    log("wrong password is rejected");

    // --- login limit: 10 wrong passwords lock the address for that IP ----------
    // A made-up IP and address, so repeated runs never lock the real login used by this test.
    const lockedEmail = `e2e-locked-${Date.now().toString(36)}@example.com`;
    const lockedIp = `198.51.100.${1 + Math.floor(Math.random() * 250)}`;
    const attacker = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": lockedIp } });
    const apage = await attacker.newPage();
    await apage.goto(`${BASE_URL}/management/login`);
    for (let attempt = 1; attempt <= 11; attempt++) {
      await apage.fill("#email", lockedEmail);
      await apage.fill("#password", `wrong-${attempt}`);
      // the message of the previous attempt is still on screen: wait for this attempt's answer before reading it
      const answered = apage.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/management/login"));
      await apage.click('button[type="submit"]');
      await answered;
      await apage.getByText(attempt < 10 ? "電子郵件或密碼不正確" : "嘗試次數過多").waitFor();
      if (attempt < 10 && (await apage.getByText("嘗試次數過多").count())) throw new Error(`locked too early (attempt ${attempt})`);
    }
    await attacker.close();
    log("login is locked after 10 wrong passwords");

    await page.fill("#password", PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL(/\/management\/products$/);
    log("login ok (other addresses and IPs are not affected by the lock)");
    await shot(page, "02-products-empty");

    // --- category -----------------------------------------------------------
    const stamp = Date.now().toString(36);
    await page.goto(`${BASE_URL}/management/categories/new`);
    await page.getByRole("tab", { name: "English" }).click();
    await page.fill('input[name="name.en"]', `E2E Category ${stamp}`);
    await page.getByRole("tab", { name: "繁體中文" }).click();
    await page.fill('input[name="name.zh-TW"]', `測試分類 ${stamp}`);
    await page.fill("#slug", `e2e-category-${stamp}`);
    await page.getByRole("button", { name: "建立" }).click();
    await page.waitForURL(/\/management\/categories$/);
    await page.getByText(`測試分類 ${stamp}`).waitFor();
    log("category created");

    // ordering: a new category is the last top-level one; moving it up with the keyboard is saved
    const catRow = page.getByRole("row").filter({ hasText: `測試分類 ${stamp}` });
    const catPosition = catRow.getByTestId("category-position");
    const lastPosition = Number((await catPosition.innerText()).trim());
    if (!Number.isInteger(lastPosition) || lastPosition < 2) throw new Error(`unexpected category position: ${lastPosition}`);
    await catRow.getByRole("button", { name: /拖曳調整排序/ }).focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(300);
    await page.keyboard.press("Space");
    await page.getByText("排序已更新").waitFor();
    await page.reload();
    await catRow.waitFor();
    if (Number((await catPosition.innerText()).trim()) !== lastPosition - 1) throw new Error("category order was not saved");
    log("category order: new category last, drag & drop is saved");
    await shot(page, "03-categories");

    // --- product ------------------------------------------------------------
    await page.goto(`${BASE_URL}/management/products/new`);
    await page.fill('input[name="name.de"]', `E2E Produkt ${stamp}`);
    await page.getByRole("tab", { name: "繁體中文" }).first().click();
    await page.fill('input[name="name.zh-TW"]', `測試商品 ${stamp}`);

    // rich text (zh-TW tab is active for description too, each LocalizedField has its own tabs)
    const editor = page.locator(".tiptap").first();
    await editor.click();
    await page.keyboard.type("這是商品說明。");
    await page.getByRole("button", { name: "粗體" }).first().click();
    await page.keyboard.type("重點");
    // HTML source toggle shows the markup and restores the editor
    await page.getByRole("button", { name: "HTML 原始碼" }).first().click();
    const source = await page.getByRole("textbox", { name: "HTML 原始碼" }).inputValue();
    if (!source.includes("<strong>重點</strong>")) throw new Error(`html source unexpected: ${source}`);
    await page.getByRole("button", { name: "HTML 原始碼" }).first().click();
    await page.locator(".tiptap").first().waitFor();

    // image upload (圖片與影片 tab)
    await page.getByRole("tab", { name: "圖片與影片" }).click();
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      "base64",
    );
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: "上傳圖片" }).click(),
    ]);
    await chooser.setFiles({ name: `e2e-${stamp}.png`, mimeType: "image/png", buffer: png });
    await page.locator('img[src^="/uploads/images/"]').first().waitFor();
    log("image uploaded");

    // pick an existing image from the media library (the one just uploaded is marked 已加入)
    await page.getByRole("button", { name: "從媒體庫選擇" }).click();
    const picker = page.getByRole("dialog");
    await picker.getByRole("button", { name: `e2e-${stamp}.png` }).waitFor();
    if (!(await picker.getByRole("button", { name: `e2e-${stamp}.png` }).isDisabled())) throw new Error("uploaded image should be marked as already added");
    await picker.getByRole("list", { name: "從媒體庫選擇圖片" }).getByRole("button").filter({ hasNot: page.getByText("已加入") }).first().click();
    await picker.getByRole("button", { name: "加入 1 張" }).click();
    await picker.waitFor({ state: "hidden" });
    if ((await page.locator('img[src^="/uploads/images/"]').count()) !== 2) throw new Error("library image was not added");
    log("image picked from library");

    // embed video
    await page.getByPlaceholder("https://www.youtube.com/watch?v=…").fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    await page.getByRole("button", { name: "加入影片網址" }).click();
    await page.getByText("外部連結").waitFor();

    // categories (checkbox tree, several allowed) + volume (分類與規格 tab), publish switch in the save bar
    await page.getByRole("tab", { name: "分類與規格" }).click();
    const categoryTab = page.locator('[data-slot="tabs-content"]:not([hidden])');
    await categoryTab.locator("label", { hasText: `測試分類 ${stamp}` }).click();
    // a second category: the first ticked one stays the main category
    await categoryTab.locator("label:has([role=checkbox][aria-checked=false])").first().click();
    await categoryTab.getByText("主要", { exact: true }).waitFor();
    await page.fill("#volume", "100ml");
    // related products: pick the first candidate, chip appears with counter 1 / 4
    const relatedList = page.locator('[data-slot="tabs-content"]:not([hidden]) ul.max-h-56');
    await relatedList.getByRole("button").first().click();
    await page.getByText("1 / 4").waitFor();
    await page.getByRole("combobox", { name: "狀態" }).first().click(); // visibility in the save bar
    await page.getByRole("option", { name: "公開" }).click();
    await shot(page, "04-product-form");

    await page.getByRole("button", { name: "建立" }).first().click();
    await page.waitForURL(/\/management\/products\/[0-9a-f-]{36}$/);
    await page.getByText("商品已建立").waitFor();
    const productUrl = page.url();
    log(`product created: ${productUrl}`);
    await page.getByRole("tab", { name: "網址與 SEO" }).click();
    const productSlug = await page.inputValue("#slug");
    if (!productSlug) throw new Error("slug not generated");

    // reload edit page: data persisted?
    await page.goto(productUrl);
    // react-hook-form fills uncontrolled inputs after hydration, so poll for the value.
    await page.waitForFunction(
      (expected) => (document.querySelector('input[name="name.de"]') as HTMLInputElement | null)?.value === expected,
      `E2E Produkt ${stamp}`,
    );
    const html = await page.locator(".tiptap").first().innerHTML();
    await page.getByRole("tab", { name: "圖片與影片" }).click();
    await page.locator('img[src^="/uploads/images/"]').first().waitFor();
    if (!html.includes("<strong>重點</strong>")) throw new Error(`rich text not persisted: ${html}`);
    await page.getByRole("tab", { name: "分類與規格" }).click();
    const tickedCategories = await page.locator('[data-slot="tabs-content"]:not([hidden]) [role=checkbox][aria-checked=true]').count();
    if (tickedCategories !== 2) throw new Error(`expected 2 categories to persist, got ${tickedCategories}`);
    log("product persisted (name, image, rich text, 2 categories)");

    // a picture placed inside the description: the media library counts it as used by this product
    await page.getByRole("tab", { name: "基本資訊" }).click();
    await page.locator(".tiptap").first().click();
    const [descriptionChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: "插入圖片" }).first().click(),
    ]);
    await descriptionChooser.setFiles({
      name: `e2e-desc-${stamp}.png`,
      mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"),
    });
    await page.locator('.tiptap img[src^="/uploads/images/"]').first().waitFor();
    await page.getByRole("button", { name: "儲存變更" }).first().click();
    await page.getByText("商品已更新").waitFor();
    await page.goto(`${BASE_URL}/management/media`);
    await page.getByPlaceholder("搜尋檔名").fill(`e2e-desc-${stamp}.png`);
    const descriptionCard = page.getByTestId("media-card").filter({ hasText: `e2e-desc-${stamp}.png` });
    await descriptionCard.getByText("1 個商品使用中").waitFor();
    if (!(await descriptionCard.getByRole("button", { name: `刪除 e2e-desc-${stamp}.png` }).isDisabled())) {
      throw new Error("a picture used inside a description must not be deletable");
    }
    await page.getByRole("tab", { name: /^未使用/ }).click();
    await descriptionCard.waitFor({ state: "detached" });
    log("media library: a picture inside a description counts as used");
    // back to the edit page for the steps below
    await page.goto(productUrl);
    await page.waitForFunction(
      (expected) => (document.querySelector('input[name="name.de"]') as HTMLInputElement | null)?.value === expected,
      `E2E Produkt ${stamp}`,
    );
    await shot(page, "05-product-edit");

    // scheduled go-live: published + future publishAt must not be reachable yet
    await page.getByRole("tab", { name: "設定" }).click();
    // management tag: Enter adds a chip
    await page.getByPlaceholder("輸入標籤後按 Enter 加入").fill(`e2e-tag-${stamp}`);
    await page.getByPlaceholder("輸入標籤後按 Enter 加入").press("Enter");
    await page.getByRole("list", { name: "管理標籤" }).getByText(`e2e-tag-${stamp}`).waitFor();
    const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    // date picker: calendar in a popover (next month when tomorrow is not on the page shown), then the time
    await page.click("#publishAt");
    const datePicker = page.getByTestId("date-picker");
    const tomorrowCell = datePicker.locator(`button[data-day="${tomorrow.toLocaleDateString("zh-TW")}"]`);
    await datePicker.locator("button[data-day]").first().waitFor();
    if (!(await tomorrowCell.count())) await datePicker.locator(".rdp-button_next").click();
    await tomorrowCell.click();
    await datePicker.locator('input[type="time"]').fill(`${pad(tomorrow.getHours())}:${pad(tomorrow.getMinutes())}`);
    await shot(page, "05b-date-picker");
    await datePicker.getByRole("button", { name: "完成" }).click();
    const expectedLabel = `${tomorrow.getFullYear()}/${pad(tomorrow.getMonth() + 1)}/${pad(tomorrow.getDate())} ${pad(tomorrow.getHours())}:${pad(tomorrow.getMinutes())}`;
    await page.locator("#publishAt").getByText(expectedLabel).waitFor();
    await page.getByRole("button", { name: "儲存變更" }).first().click();
    await page.getByText("商品已更新").waitFor();
    // not-found renders inside the streamed shell (status stays 200), so check the body instead
    const scheduledHtml = await (await page.request.get(`${BASE_URL}/de/products/${productSlug}`)).text();
    if (scheduledHtml.includes(`E2E Produkt ${stamp}`)) throw new Error("scheduled product is visible before its publish time");
    // let the first toast disappear so the next wait sees the new one
    await page.getByText("商品已更新").waitFor({ state: "hidden", timeout: 15000 });
    await page.click("#publishAt");
    await datePicker.getByRole("button", { name: "清除" }).click();
    await page.locator("#publishAt").getByText("選擇日期與時間").waitFor();
    await page.getByRole("button", { name: "儲存變更" }).first().click();
    await page.getByText("商品已更新").waitFor();
    const liveHtml = await (await page.request.get(`${BASE_URL}/de/products/${productSlug}`)).text();
    if (!liveHtml.includes(`E2E Produkt ${stamp}`)) throw new Error("product should be live again after clearing publish time");
    log("scheduled publish gates the public page");

    // list shows product + inline visibility select (公開 → 隱藏)
    await page.goto(`${BASE_URL}/management/products`);
    // .first(): while the page streams in, the hidden streamed copy and the revealed one can coexist for a moment
    await page.getByText(`測試商品 ${stamp}`).first().waitFor();
    const row = page.getByRole("row").filter({ hasText: `測試商品 ${stamp}` });
    await row.getByText(`e2e-tag-${stamp}`).waitFor();
    await page.getByPlaceholder("搜尋商品名稱或管理標籤").fill(`e2e-tag-${stamp}`);
    await row.waitFor();
    if ((await page.getByRole("row").count()) !== 2) throw new Error("tag search should match exactly one product row");
    await page.getByPlaceholder("搜尋商品名稱或管理標籤").fill("");
    log("management tag saved, shown in list and searchable");

    // translation status: de has a name and a description, zh-TW only a name, en / zh-CN nothing
    for (const [locale, state] of [["de", "complete"], ["zh-TW", "partial"], ["en", "empty"], ["zh-CN", "empty"]]) {
      const actual = await row.locator(`[data-testid="product-translation"] [data-locale="${locale}"]`).getAttribute("data-state");
      if (actual !== state) throw new Error(`translation chip ${locale}: expected ${state}, got ${actual}`);
    }
    const translationFilter = page.getByRole("combobox", { name: "翻譯狀態" });
    await translationFilter.click();
    await page.getByRole("option", { name: /Deutsch 未完成/ }).click();
    await row.waitFor({ state: "detached" });
    await translationFilter.click();
    await page.getByRole("option", { name: /繁體中文 未完成/ }).click();
    await row.waitFor();
    await translationFilter.click();
    await page.getByRole("option", { name: "翻譯：全部" }).click();
    log("translation status: chips per language, filter by incomplete language");

    // ordering: a new product is first; moving it with the keyboard (Space, ArrowDown, Space) saves position 2
    const position = row.getByTestId("product-position");
    if ((await position.innerText()).trim() !== "1") throw new Error("a new product should be first in the list");
    await row.getByRole("button", { name: /拖曳調整排序/ }).focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(300);
    await page.keyboard.press("Space");
    await page.getByText("排序已更新").waitFor();
    await page.reload();
    await row.waitFor();
    if ((await position.innerText()).trim() !== "2") throw new Error("drag & drop order was not saved");
    // row menu: back to the top
    await row.getByRole("button", { name: "操作" }).click();
    await page.getByRole("menuitem", { name: "移到最前" }).click();
    await page.getByText("排序已更新").first().waitFor();
    await page.reload();
    await row.waitFor();
    if ((await position.innerText()).trim() !== "1") throw new Error("move to top was not saved");
    log("list order: new product first, drag & drop and move-to-top are saved");
    await row.getByRole("combobox", { name: "狀態" }).click();
    await page.getByRole("option", { name: "隱藏" }).click();
    await row.getByRole("combobox", { name: "狀態" }).filter({ hasText: "隱藏" }).waitFor();
    // hidden product is still reachable by direct URL on the public site
    const hiddenHtml = await (await page.request.get(`${BASE_URL}/de/products/${productSlug}`)).text();
    if (!hiddenHtml.includes(`E2E Produkt ${stamp}`)) throw new Error("hidden product not reachable by direct URL");
    const listHtml = await (await page.request.get(`${BASE_URL}/de/products`)).text();
    if (listHtml.includes(`E2E Produkt ${stamp}`)) throw new Error("hidden product must not be listed");
    log("visibility changed to hidden, direct URL still works");
    await shot(page, "06-products-list");

    // duplicate via row menu: opens the copy, a draft right below the original with its own slug
    await row.getByRole("button", { name: "操作" }).click();
    await page.getByRole("menuitem", { name: "建立副本" }).click();
    await page.waitForURL((u) => /\/management\/products\/[0-9a-f-]{36}$/.test(u.pathname) && !productUrl.endsWith(u.pathname));
    if ((await page.inputValue('input[name="name.de"]')) !== `E2E Produkt ${stamp}`) throw new Error("copy should keep the name");
    await page.locator('img[src^="/uploads/images/"]').first().waitFor({ state: "attached" });
    await page.getByRole("tab", { name: "網址與 SEO" }).click();
    const copySlug = await page.inputValue("#slug");
    if (copySlug !== `${productSlug}-copy`) throw new Error(`copy slug unexpected: ${copySlug}`);
    // preview: the draft is shown to the logged-in administrator only, and not on the public address
    const previewHref = await page.getByTestId("product-preview").first().getAttribute("href");
    if (!previewHref || !/^\/de\/preview\/[0-9a-f-]{36}$/.test(previewHref)) throw new Error(`unexpected preview link: ${previewHref}`);
    const previewPage = page;
    await previewPage.goto(`${BASE_URL}${previewHref}`);
    await previewPage.getByTestId("preview-banner").getByText("這個商品是草稿").waitFor();
    await previewPage.getByRole("heading", { level: 1, name: `E2E Produkt ${stamp}` }).waitFor();
    await shot(previewPage, "05c-product-preview");
    const draftHtml = await (await page.request.get(`${BASE_URL}/de/products/${copySlug}`)).text();
    if (draftHtml.includes(`E2E Produkt ${stamp}`)) throw new Error("a draft must not be reachable on its public address");
    const loggedOut = await browser.newContext();
    const anonymousHtml = await (await loggedOut.request.get(`${BASE_URL}${previewHref}`)).text();
    await loggedOut.close();
    if (anonymousHtml.includes(`E2E Produkt ${stamp}`)) throw new Error("the preview must not be shown without a login");
    log("preview: a draft is shown on the public layout, to administrators only");
    await page.goto(`${BASE_URL}/management/products`);
    const copyRow = row.filter({ hasText: "草稿" });
    await copyRow.waitFor();
    if ((await copyRow.getByTestId("product-position").innerText()).trim() !== "2") throw new Error("the copy should sit right below the original");
    log("product duplicated as a draft below the original");

    // bulk actions: check the original and the copy, publish both, add a category, then delete the copy
    await page.goto(`${BASE_URL}/management/products`);
    await page.getByPlaceholder("搜尋商品名稱或管理標籤").fill(`e2e-tag-${stamp}`);
    await row.first().waitFor();
    await page.getByRole("checkbox", { name: "選取列表中的全部商品" }).click();
    const bulk = page.getByTestId("bulk-actions");
    await bulk.getByText("已選取 2 件").waitFor();
    await bulk.getByRole("button", { name: "變更狀態" }).click();
    await page.getByRole("menuitem", { name: "公開" }).click();
    await page.getByText("已更新 2 件商品").waitFor();
    await bulk.waitFor({ state: "detached" });
    // both rows: wait for the refreshed list instead of counting right away
    await row.getByRole("combobox", { name: "狀態" }).filter({ hasText: "公開" }).nth(1).waitFor();
    await page.getByRole("checkbox", { name: "選取列表中的全部商品" }).click();
    await bulk.getByRole("button", { name: "加入分類" }).click();
    const categoryDialog = page.getByRole("dialog");
    await categoryDialog.getByRole("combobox", { name: "分類" }).click();
    const bulkCategory = (await page.getByRole("option").first().innerText()).trim();
    await page.getByRole("option").first().click();
    await categoryDialog.getByRole("button", { name: "加入" }).click();
    await page.getByText(/已更新 \d 件商品|沒有需要變更的商品/).last().waitFor();
    await categoryDialog.waitFor({ state: "hidden" });
    await row.filter({ hasText: bulkCategory }).nth(1).waitFor();
    // selection follows the rows on screen: only the copy (position 2) is checked and deleted
    await row.nth(1).getByRole("checkbox").click();
    await bulk.getByText("已選取 1 件").waitFor();
    await bulk.getByRole("button", { name: "刪除" }).click();
    await page.getByRole("alertdialog").getByText("確定要刪除 1 件商品嗎？").waitFor();
    await page.getByRole("alertdialog").getByRole("button", { name: "刪除" }).click();
    await page.getByText("已刪除 1 件商品").waitFor();
    await page.getByRole("alertdialog").waitFor({ state: "hidden" });
    await page.getByPlaceholder("搜尋商品名稱或管理標籤").fill("");
    // the refreshed list: the copy's row goes away, one row is left
    await row.nth(1).waitFor({ state: "detached" });
    await row.waitFor();
    if ((await row.getByTestId("product-position").innerText()).trim() !== "1") throw new Error("bulk delete removed the wrong product");
    await page.getByText("已刪除 1 件商品").waitFor({ state: "hidden" });
    log("bulk actions: status, category and delete for the checked products");

    // restore from the history: a saved change is taken back, the status stays as it is
    const volumeOf = () => page.waitForFunction(() => (document.querySelector("#volume") as HTMLInputElement | null)?.value || null);
    const restoreFrom = async (action: string, button: string, toast: string) => {
      await page.goto(`${BASE_URL}/management/history`);
      await page.getByTestId("history-row").filter({ hasText: action }).filter({ hasText: `測試商品 ${stamp}` }).first().getByRole("button", { name: "顯示詳細內容" }).click();
      await page.getByTestId("history-restore").first().getByText(button).waitFor();
      await page.getByTestId("history-restore").first().click();
      await page.getByRole("alertdialog").getByRole("button", { name: "還原", exact: true }).click();
      await page.getByText(toast, { exact: true }).waitFor();
    };
    await page.goto(productUrl);
    if ((await (await volumeOf()).jsonValue()) !== "100ml") throw new Error("expected the volume of the test product to be 100ml");
    await page.getByRole("tab", { name: "分類與規格" }).click();
    await page.fill("#volume", "250ml");
    await page.getByRole("button", { name: "儲存" }).first().click();
    await page.getByText("商品已更新").waitFor();
    await restoreFrom("更新商品", "還原到這次變更之前", "商品已還原");
    await page.getByTestId("history-row").filter({ hasText: "還原商品" }).filter({ hasText: `測試商品 ${stamp}` }).first().waitFor();
    await page.goto(productUrl);
    const restoredVolume = await (await volumeOf()).jsonValue();
    if (restoredVolume !== "100ml") throw new Error(`restore did not bring the volume back: ${restoredVolume}`);
    log("history restore: a saved change is taken back");
    await page.goto(`${BASE_URL}/management/products`);
    await row.first().waitFor();

    // delete product via row menu
    const deleteTestProduct = async () => {
      await row.getByRole("button", { name: "操作" }).click();
      await page.getByRole("menuitem", { name: "刪除" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "刪除" }).click();
      await page.getByText("商品已刪除").waitFor();
      await page.getByText("商品已刪除").waitFor({ state: "hidden" });
    };
    await deleteTestProduct();
    log("product deleted");

    // restore from the history: the deleted product comes back under the same address, as a draft with its picture
    await restoreFrom("刪除商品", "還原已刪除的商品", "商品已還原為草稿");
    await page.waitForURL(productUrl);
    await page.waitForFunction(
      (expected) => (document.querySelector('input[name="name.de"]') as HTMLInputElement | null)?.value === expected,
      `E2E Produkt ${stamp}`,
    );
    await page.getByRole("tab", { name: "圖片與影片" }).click();
    await page.locator('img[src^="/uploads/images/"]:visible').first().waitFor();
    await page.goto(`${BASE_URL}/management/products`);
    await row.getByText("草稿").first().waitFor();
    await deleteTestProduct();
    log("history restore: a deleted product is created again as a draft");

    // media library: uploaded file survives product deletion, is unused, and can be deleted there
    await page.goto(`${BASE_URL}/management/media`);
    await page.getByPlaceholder("搜尋檔名").fill(`e2e-${stamp}.png`);
    const card = page.getByTestId("media-card").filter({ hasText: `e2e-${stamp}.png` });
    await card.getByText("未使用").waitFor();
    await card.getByRole("button", { name: `刪除 e2e-${stamp}.png` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "刪除" }).click();
    await page.getByText("檔案已刪除").waitFor();
    await card.waitFor({ state: "hidden" });

    // clean-up of unused files. The search narrows it to this run's file, so nothing else in the library is touched.
    await page.getByPlaceholder("搜尋檔名").fill(`e2e-desc-${stamp}.png`);
    const leftover = page.getByTestId("media-card").filter({ hasText: `e2e-desc-${stamp}.png` });
    await leftover.getByText("未使用").waitFor(); // its product is gone
    const cleanupButton = page.getByRole("button", { name: "刪除未使用的檔案（1）" });
    // uploaded a moment ago: left alone, it could belong to a form that is not saved yet
    await cleanupButton.click();
    const cleanupDialog = page.getByRole("alertdialog");
    await cleanupDialog.getByText("沒有可以刪除的檔案").waitFor();
    await cleanupDialog.getByText("另外有 1 個檔案是 24 小時內上傳的").waitFor();
    await cleanupDialog.getByRole("button", { name: "取消" }).click();
    await cleanupDialog.waitFor({ state: "hidden" });
    // two days later (the upload time is moved back in the database) it is deleted
    const sql = postgres(process.env.DATABASE_URL ?? "", { max: 1 });
    await sql`update media set created_at = now() - interval '2 days' where file_name = ${`e2e-desc-${stamp}.png`}`;
    await sql.end();
    await page.reload();
    await page.getByPlaceholder("搜尋檔名").fill(`e2e-desc-${stamp}.png`);
    await cleanupButton.click();
    await cleanupDialog.getByText("確定要刪除 1 個未使用的檔案嗎？").waitFor();
    await cleanupDialog.getByRole("button", { name: "刪除" }).click();
    await page.getByText("已刪除 1 個檔案").waitFor();
    await leftover.waitFor({ state: "detached" });
    await page.getByPlaceholder("搜尋檔名").fill("");
    await shot(page, "06-media");
    log("media library lists uploads, deletes unused files one by one and in a clean-up");

    // delete category
    await page.goto(`${BASE_URL}/management/categories`);
    const crow = page.getByRole("row").filter({ hasText: `測試分類 ${stamp}` });
    await crow.getByRole("button", { name: "操作" }).click();
    await page.getByRole("menuitem", { name: "刪除" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "刪除" }).click();
    await page.getByText("分類已刪除").waitFor();
    log("category deleted");

    // --- product import from Excel ------------------------------------------
    const itemA = `E2E匯入A ${stamp} 30ml`;
    const itemB = `E2E匯入B ${stamp}`;
    const importCategory = `匯入分類 ${stamp}`;
    const sheet = (summaryA: string) =>
      buildXlsx([
        ...IMPORT_HEADINGS,
        ["1", importCategory, itemA, "R", `匯入商品A ${stamp}`, summaryA, "中文內文", "Import Kategorie", `Import Produkt A ${stamp}`, "", "Erster Absatz\nzweite Zeile\n\nZweiter Absatz <b>"],
        ["2", importCategory, `E2E匯入無名 ${stamp}`, "A"], // no name in any language: skipped
        ["3", "臉部保養", itemB, "", `匯入商品B ${stamp}`],
      ]);
    const importFile = (buffer: Buffer) => ({
      name: `e2e-${stamp}.xlsx`,
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer,
    });
    await page.goto(`${BASE_URL}/management/products/import`);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("import-file").setInputFiles(importFile(sheet("‧ 重點一\n‧ 重點二")));
    const summary = page.getByTestId("import-summary");
    await summary.getByText("新增 2 件").waitFor();
    await summary.getByText("略過 1 件").waitFor();
    await summary.getByText("新增分類 1 個").waitFor();
    await page.getByTestId("import-row").filter({ hasText: "沒有品名" }).waitFor();
    await shot(page, "06b-import-preview");
    await page.getByRole("button", { name: "開始匯入（2 件）" }).click();
    await page.getByTestId("import-result").getByText("新增 2 件").waitFor({ timeout: 60_000 });
    log("excel import: preview, 2 products created, 1 row without a name skipped");

    // imported as a draft with the item name, the volume taken from it, the new category and the text as paragraphs
    await page.goto(`${BASE_URL}/management/products`);
    const irow = page.getByRole("row").filter({ hasText: `匯入商品A ${stamp}` });
    await irow.getByText(itemA).waitFor();
    await irow.getByText(importCategory).waitFor();
    await irow.getByRole("combobox", { name: "狀態" }).filter({ hasText: "草稿" }).waitFor();
    await irow.getByRole("link", { name: `匯入商品A ${stamp}` }).click();
    await page.waitForURL(/\/management\/products\/[0-9a-f-]{36}$/);
    const importedHtml = await page.locator(".ProseMirror").first().innerHTML();
    // the form opens on the German tab
    if (!/<p>Erster Absatz<br[^>]*>zweite Zeile<\/p><p>Zweiter Absatz &lt;b&gt;<\/p>/.test(importedHtml)) throw new Error(`imported description is ${importedHtml}`);
    await page.getByRole("tab", { name: "分類與規格" }).click();
    // react-hook-form fills the inputs after hydration, so poll for the value
    await page
      .waitForFunction(() => (document.querySelector("#volume") as HTMLInputElement | null)?.value === "30ml", null, { timeout: 10000 })
      .catch(() => {
        throw new Error("volume was not taken from the item name");
      });
    if ((await page.locator("#itemName").inputValue()) !== itemA) throw new Error("item name was not saved");
    log("imported product: draft, item name, volume, new category, paragraphs");

    // the same file again with one text changed: nothing is duplicated, only that product is updated
    await page.goto(`${BASE_URL}/management/products/import`);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("import-file").setInputFiles(importFile(sheet("‧ 重點一\n‧ 改過的重點")));
    await page.getByTestId("import-summary").getByText("更新 2 件").waitFor();
    await page.getByRole("button", { name: "開始匯入（2 件）" }).click();
    const importResult = page.getByTestId("import-result");
    await importResult.getByText("更新 1 件").waitFor({ timeout: 60_000 });
    await importResult.getByText("內容相同 1 件").waitFor();
    await importResult.getByText("新增 0 件").waitFor();
    log("excel import again: 1 updated, 1 unchanged, nothing duplicated");

    // --- product export: the layout of the import, texts as plain text -------
    const exportUrl = `${BASE_URL}/management/products/export`;
    const download = async () => {
      const response = await page.request.get(exportUrl);
      if (!response.ok() || !(response.headers()["content-disposition"] ?? "").includes(".xlsx")) throw new Error("export did not return an .xlsx");
      const cells = (await readSheet(await response.body())) as unknown[][];
      const found = cells.find((cells) => cells[2] === itemA);
      if (!found) throw new Error("exported sheet has no row for the imported product");
      return { cells, row: found.map((cell) => (cell == null ? "" : String(cell))) };
    };
    const first = await download();
    if (String(first.cells[1]?.[2]) !== "品項") throw new Error("exported sheet has no heading row");
    if (first.row[8] !== `Import Produkt A ${stamp}` || first.row[10] !== "Erster Absatz\nzweite Zeile\n\nZweiter Absatz <b>") {
      throw new Error(`exported row is ${JSON.stringify(first.row)}`);
    }
    const anonymous = await browser.newContext();
    const anonymousExport = await anonymous.request.get(exportUrl);
    if ((anonymousExport.headers()["content-type"] ?? "").includes("spreadsheet")) throw new Error("export must require a login");
    await anonymous.close();

    // a description formatted in the editor survives "export → change another cell → import"
    await page.goto(`${BASE_URL}/management/products`);
    await page.getByRole("link", { name: `匯入商品A ${stamp}` }).first().click();
    await page.waitForURL(/\/management\/products\/[0-9a-f-]{36}$/);
    const importedUrl = page.url();
    await page.locator(".ProseMirror").first().click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.getByRole("button", { name: "粗體" }).first().click();
    await page.keyboard.type("fett");
    await page.getByRole("button", { name: "儲存變更" }).first().click();
    await page.getByText("商品已更新").waitFor();
    const formatted = await download();
    if (!formatted.row[10].endsWith("fett")) throw new Error(`exported description is ${JSON.stringify(formatted.row[10])}`);
    formatted.row[5] = "‧ 匯出後修改的簡介";
    await page.goto(`${BASE_URL}/management/products/import`);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("import-file").setInputFiles(importFile(buildXlsx([...IMPORT_HEADINGS, formatted.row])));
    await page.getByTestId("import-summary").getByText("更新 1 件").waitFor();
    await page.getByRole("button", { name: "開始匯入（1 件）" }).click();
    await page.getByTestId("import-result").getByText("更新 1 件").waitFor({ timeout: 60_000 });
    await page.goto(importedUrl);
    const keptHtml = await page.locator(".ProseMirror").first().innerHTML();
    if (!keptHtml.includes("<strong>fett</strong>")) throw new Error(`formatting was lost on re-import: ${keptHtml}`);
    log("excel export: same layout as the import, formatted descriptions survive a re-import");

    // clean up what the import created
    await page.goto(`${BASE_URL}/management/products`);
    for (const name of [`匯入商品A ${stamp}`, `匯入商品B ${stamp}`]) {
      const r = page.getByRole("row").filter({ hasText: name });
      await r.getByRole("button", { name: "操作" }).click();
      await page.getByRole("menuitem", { name: "刪除" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "刪除" }).click();
      await r.waitFor({ state: "detached" });
    }
    await page.goto(`${BASE_URL}/management/categories`);
    const icrow = page.getByRole("row").filter({ hasText: importCategory });
    await icrow.getByRole("button", { name: "操作" }).click();
    await page.getByRole("menuitem", { name: "刪除" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "刪除" }).click();
    await icrow.waitFor({ state: "detached" });
    await page.waitForTimeout(4500); // let the toasts go before the settings steps read theirs

    // --- settings -----------------------------------------------------------
    await page.goto(`${BASE_URL}/management/settings`);
    await page.waitForFunction(() => (document.querySelector("#siteName") as HTMLInputElement | null)?.value !== "");
    await page.fill("#siteName", `webner ${stamp}`);
    await page.getByRole("button", { name: "儲存" }).click();
    await page.getByText("設定已儲存").waitFor();
    await page.reload();
    await page.waitForFunction(
      (expected) => (document.querySelector("#siteName") as HTMLInputElement | null)?.value === expected,
      `webner ${stamp}`,
    );
    // the name is what the public site shows: logo text and browser tab title
    {
      const visitor = await browser.newContext();
      const site = await visitor.newPage();
      await site.goto(`${BASE_URL}/de`);
      const logo = await site.locator("header a").first().innerText();
      const title = await site.title();
      await visitor.close();
      if (!logo.includes(`webner ${stamp}`) || !title.startsWith(`webner ${stamp}`)) throw new Error(`site name not shown on the public site (logo "${logo}", title "${title}")`);
    }
    // logo colour: the default, a custom one on the public site, and a wrong code is refused
    {
      if ((await page.inputValue("#siteNameColor")) !== "#333333") throw new Error("default site name colour is not #333333");
      await page.fill("#siteNameColor", "#12");
      await page.getByRole("tab", { name: "購買連結" }).click();
      await page.getByRole("button", { name: "儲存" }).click(); // the error is on another tab: the form switches back to it
      await page.getByText("請輸入 # 加 6 位數的色碼").waitFor();
      await page.fill("#siteNameColor", "#aa3322");
      await page.getByRole("button", { name: "儲存" }).click();
      await page.getByText("設定已儲存").last().waitFor();
      const visitor = await browser.newContext();
      const site = await visitor.newPage();
      await site.goto(`${BASE_URL}/de`);
      const colour = await site.locator("header a span span").first().evaluate((el) => getComputedStyle(el).color);
      await visitor.close();
      if (colour !== "rgb(170, 51, 34)") throw new Error(`logo colour on the public site is ${colour}`);
      await page.getByRole("button", { name: "恢復預設" }).click();
      log("site name colour is applied to the logo");
    }
    // logo picture: replaces the text logo on the public site; removing it brings the text back
    {
      const saveSettings = async () => {
        await page.getByText("設定已儲存").first().waitFor({ state: "hidden" });
        await page.getByRole("button", { name: "儲存" }).click();
        await page.getByText("設定已儲存").waitFor();
      };
      const logoOnSite = async () => {
        const visitor = await browser.newContext();
        const site = await visitor.newPage();
        await site.goto(`${BASE_URL}/de`);
        const home = site.locator("header a").first();
        const found = { picture: await home.getByTestId("site-logo").count(), text: (await home.innerText()).trim() };
        await visitor.close();
        return found;
      };
      const [logoChooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "上傳標誌圖片" }).click()]);
      await logoChooser.setFiles({ name: `e2e-logo-${stamp}.png`, mimeType: "image/png", buffer: png });
      await page.getByTestId("logo-preview").waitFor();
      await saveSettings();
      const withPicture = await logoOnSite();
      if (withPicture.picture !== 1 || withPicture.text) throw new Error(`logo picture not shown on the public site (${JSON.stringify(withPicture)})`);
      await page.getByRole("button", { name: "移除圖片" }).first().click();
      await page.getByTestId("logo-preview").waitFor({ state: "detached" });
      await saveSettings();
      const withText = await logoOnSite();
      if (withText.picture !== 0 || !withText.text) throw new Error(`text logo not back on the public site (${JSON.stringify(withText)})`);
      log("logo picture replaces the text logo, and removing it brings the text back");
    }
    await page.fill("#siteName", "webner");
    // unsaved changes: a link in the sidebar is held until the question is answered
    const leaveDialog = page.getByRole("alertdialog").filter({ hasText: "有尚未儲存的變更" });
    await page.getByRole("link", { name: "媒體庫" }).click();
    await leaveDialog.getByRole("button", { name: "繼續編輯" }).click();
    await leaveDialog.waitFor({ state: "hidden" });
    if (!page.url().endsWith("/management/settings")) throw new Error("staying must keep the settings page");
    if ((await page.inputValue("#siteName")) !== "webner") throw new Error("staying must keep the unsaved value");
    // the toast of an earlier save must be gone first, or it is taken for this one while the save is still running
    await page.getByText("設定已儲存").first().waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "儲存" }).click();
    await page.getByText("設定已儲存").waitFor();
    log("settings saved");
    // saved: leaving is not questioned any more
    await page.getByRole("link", { name: "媒體庫" }).click();
    await page.waitForURL(/\/management\/media$/);
    // changed again: "leave without saving" goes on to the link that was clicked
    await page.goto(`${BASE_URL}/management/settings`);
    await page.waitForFunction(() => (document.querySelector("#siteName") as HTMLInputElement | null)?.value !== "");
    await page.fill("#siteName", `unsaved ${stamp}`);
    await page.getByRole("link", { name: "媒體庫" }).click();
    await leaveDialog.getByRole("button", { name: "不儲存並離開" }).click();
    await page.waitForURL(/\/management\/media$/);
    await page.goto(`${BASE_URL}/management/settings`);
    log("unsaved changes: asked before leaving, not asked after saving");

    // colour theme: chosen here, applied to the public site, then put back to the default
    const themeOnSite = async () => {
      const visitor = await browser.newContext();
      const site = await visitor.newPage();
      await site.goto(`${BASE_URL}/de`);
      const theme = await site.locator("html").getAttribute("data-theme");
      await visitor.close();
      return theme;
    };
    await page.getByRole("tab", { name: "外觀" }).click();
    for (const [name, id] of [["海軍藍", "a-marine"], ["冷杉綠", "d-tanne"]] as const) {
      await page.getByRole("button", { name: "預覽與更換" }).click();
      await page.locator("label").filter({ hasText: name }).click();
      // the preview frame is repainted at once, before anything is saved
      await page.waitForFunction((expected) => document.querySelector("iframe")?.contentDocument?.documentElement?.dataset.theme === expected, id);
      await page.getByRole("button", { name: "使用這個配色" }).click();
      await page.getByText("設定已儲存").first().waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "儲存" }).click();
      await page.getByText("設定已儲存").last().waitFor();
      // the toast of an earlier save may still be showing: give this save a moment to land
      let applied = await themeOnSite();
      for (let i = 0; i < 10 && applied !== id; i++) {
        await page.waitForTimeout(500);
        applied = await themeOnSite();
      }
      if (applied !== id) {
        // saved but not shown (stale cache of the public site), or not saved at all?
        const db = postgres(process.env.DATABASE_URL ?? "", { max: 1 });
        const saved = JSON.stringify(await db`select value from site_settings`).match(/siteTheme[^a-z]+([a-z-]+)/)?.[1];
        await db.end();
        throw new Error(`public site theme is ${applied}, expected ${id} (saved in the database: ${saved})`);
      }
      await page.waitForTimeout(4500); // let the toast go, so the next save is seen on its own
    }
    log("colour theme is applied to the public site");
    await shot(page, "07-settings");

    // --- admins: invite -> set password -> login as invitee ------------------
    const inviteeEmail = `e2e-${stamp}@example.com`;
    await page.goto(`${BASE_URL}/management/admins`);
    await page.getByRole("button", { name: "邀請管理員" }).click();
    await page.fill("#invite-email", inviteeEmail);
    await page.fill("#invite-name", "E2E Invitee");
    await page.getByRole("dialog").getByRole("button", { name: "邀請管理員" }).click();
    await page.getByText("邀請連結", { exact: true }).waitFor();
    const inviteUrl = await page.locator('input[readonly]').first().inputValue();
    if (!/\/management\/invite\/[a-f0-9]{64}$/.test(inviteUrl)) throw new Error(`unexpected invite url: ${inviteUrl}`);
    log("admin invited");
    await shot(page, "08-invite-link");
    await page.getByRole("dialog").getByRole("button", { name: "確認" }).click();

    // accept the invitation in a fresh (logged-out) context
    const guest = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const gpage = await guest.newPage();
    await gpage.goto(inviteUrl);
    await gpage.fill("#password", "invitee-pass-123");
    await gpage.fill("#passwordConfirm", "invitee-pass-123");
    await gpage.getByRole("button", { name: "完成設定" }).click();
    await gpage.waitForURL(/\/management\/login/);
    await gpage.fill("#email", inviteeEmail);
    await gpage.fill("#password", "invitee-pass-123");
    await gpage.click('button[type="submit"]');
    await gpage.waitForURL(/\/management$/);
    await gpage.goto(`${BASE_URL}/management/admins`);
    // a non-owner must not see the invite button
    if (await gpage.getByRole("button", { name: "邀請管理員" }).count()) throw new Error("invitee can see owner controls");
    log("invitee set password, logged in, owner controls hidden");

    // the invitee changes their own password from the user menu (the current one is checked)
    await gpage.getByRole("button", { name: /E2E Invitee/ }).click();
    await gpage.getByRole("menuitem", { name: "變更密碼" }).click();
    const pw = gpage.getByRole("dialog");
    await pw.locator("#currentPassword").fill("wrong-pass-000");
    await pw.locator("#newPassword").fill("invitee-pass-456");
    await pw.locator("#newPasswordConfirm").fill("invitee-pass-456");
    await pw.getByRole("button", { name: "儲存" }).click();
    await pw.getByText("目前的密碼不正確").waitFor();
    await pw.locator("#currentPassword").fill("invitee-pass-123");
    await pw.getByRole("button", { name: "儲存" }).click();
    await gpage.getByText("密碼已更新").waitFor();
    await pw.waitFor({ state: "hidden" });
    log("own password changed from the user menu");

    // --- presence: the two see each other, and a warning on a shared edit screen ---
    await gpage.goto(`${BASE_URL}/management/settings`);
    await gpage.waitForLoadState("networkidle");
    await page.goto(`${BASE_URL}/management/settings`);
    const notice = page.getByTestId("presence-notice");
    await notice.getByText("E2E Invitee 也開著這個畫面").waitFor();
    await page.getByTestId("presence-menu").getByText(/線上 [2-9] 人/).waitFor(); // more than 2 while somebody really has the local panel open
    await page.getByTestId("presence-menu").click();
    await page.getByTestId("presence-user").filter({ hasText: "E2E Invitee" }).getByText("設定").waitFor();
    await page.keyboard.press("Escape");
    // unsaved changes on the other side turn the warning into "is editing" (relayed at once by the Worker)
    await gpage.fill("#siteName", `presence ${stamp}`);
    await notice.getByText("E2E Invitee 正在編輯這個畫面").waitFor({ timeout: 5_000 });
    // the field the other one is typing in gets a frame with their name; on another tab the frame sits on the tab that hides it
    const liveField = page.locator('[data-testid="live-field"][data-visible]');
    await liveField.and(page.locator('[data-label="網站名稱"][data-on="field"]')).getByText("E2E Invitee").waitFor();
    await page.getByRole("tab", { name: "外觀" }).click();
    await liveField.and(page.locator('[data-on="tab"]')).waitFor();
    await page.getByRole("tab", { name: "網站名稱與標誌" }).click();
    await liveField.and(page.locator('[data-on="field"]')).waitFor();
    // their pointer is drawn as a named cursor, and goes away when it leaves the content area
    const liveCursor = page.locator('[data-testid="live-cursor"][data-visible]');
    await gpage.mouse.move(700, 420);
    await gpage.mouse.move(720, 440);
    await liveCursor.getByText("E2E Invitee").waitFor();
    await shot(page, "08a-presence");
    await gpage.mouse.move(40, 420);
    await liveCursor.waitFor({ state: "detached" });
    await page.getByTestId("presence-menu").click();
    await page.getByTestId("presence-user").filter({ hasText: "E2E Invitee" }).getByText("正在輸入：網站名稱").waitFor();
    await page.keyboard.press("Escape");
    // on another screen there is no warning
    await page.goto(`${BASE_URL}/management/media`);
    await page.getByTestId("presence-menu").getByText(/線上 [2-9] 人/).waitFor(); // more than 2 while somebody really has the local panel open
    if (await page.getByTestId("presence-notice").count()) throw new Error("presence warning shown on a screen nobody shares");
    // somebody on another screen is still drawn, faint and with the name of that screen
    await gpage.mouse.move(700, 420);
    await gpage.mouse.move(730, 450);
    const elsewhere = page.locator('[data-testid="live-cursor"][data-visible][data-elsewhere]');
    await elsewhere.getByText("設定").waitFor();
    await shot(page, "08b-presence-elsewhere");
    log("presence: online list, shared-screen warning, editing state, field frame, cursor (also from another screen)");

    // save conflict: the owner saves the settings while the invitee still has the older version open (with an unsaved name)
    const siteNameOf = (p: Page) => p.evaluate(() => (document.querySelector("#siteName") as HTMLInputElement | null)?.value ?? "");
    await page.goto(`${BASE_URL}/management/settings`);
    await page.waitForFunction(() => (document.querySelector("#siteName") as HTMLInputElement | null)?.value !== "");
    const savedName = await siteNameOf(page);
    await page.getByRole("button", { name: "儲存" }).click();
    await page.getByText("設定已儲存").waitFor();
    // the invitee is told at once, before trying to save
    await gpage.getByTestId("live-change").getByText("剛剛儲存了這個畫面的內容").waitFor();
    if (await page.getByTestId("live-change").count()) throw new Error("the one who saved must not get the notice");
    await gpage.getByRole("button", { name: "儲存" }).click();
    const conflictDialog = gpage.getByTestId("save-conflict");
    await conflictDialog.getByText(/於 .+ 更新了這筆資料/).waitFor();
    // "reload" drops the unsaved name and shows what the owner saved
    await conflictDialog.getByRole("button", { name: "重新載入" }).click();
    await gpage.waitForFunction((expected) => (document.querySelector("#siteName") as HTMLInputElement | null)?.value === expected, savedName);
    // "save anyway" goes through, and the next save is not questioned again
    await page.getByText("設定已儲存").waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "儲存" }).click();
    await page.getByText("設定已儲存").waitFor();
    await gpage.getByRole("button", { name: "儲存" }).click();
    await conflictDialog.getByRole("button", { name: "仍然儲存" }).click();
    await gpage.getByText("設定已儲存").waitFor();
    await gpage.getByText("設定已儲存").waitFor({ state: "hidden" });
    await gpage.getByRole("button", { name: "儲存" }).click();
    await gpage.getByText("設定已儲存").waitFor();
    if (await conflictDialog.count()) throw new Error("a save right after one's own save must not be a conflict");
    if ((await siteNameOf(gpage)) !== savedName) throw new Error("the unsaved name of the losing side must not be written");
    log("save conflict: refused, reload shows the other save, save anyway overwrites");
    await guest.close();

    // owner: a reset link for the active invitee; the new password works, the previous one no longer does
    await page.goto(`${BASE_URL}/management/admins`);
    const resetRow = page.getByRole("row").filter({ hasText: inviteeEmail });
    await resetRow.getByRole("button", { name: "操作" }).click();
    await page.getByRole("menuitem", { name: "產生重設密碼連結" }).click();
    await page.getByRole("dialog").getByText("重設密碼連結", { exact: true }).waitFor();
    const resetUrl = await page.getByRole("dialog").locator("input[readonly]").inputValue();
    if (!/\/management\/invite\/[a-f0-9]{64}$/.test(resetUrl)) throw new Error(`unexpected reset url: ${resetUrl}`);
    await page.getByRole("dialog").getByRole("button", { name: "確認" }).click();
    const forgetful = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const fpage = await forgetful.newPage();
    await fpage.goto(resetUrl);
    await fpage.getByText("請為這個帳號設定新密碼").waitFor();
    await fpage.fill("#password", "invitee-pass-789");
    await fpage.fill("#passwordConfirm", "invitee-pass-789");
    await fpage.getByRole("button", { name: "更新密碼" }).click();
    await fpage.waitForURL(/\/management\/login/);
    await fpage.fill("#email", inviteeEmail);
    await fpage.fill("#password", "invitee-pass-456");
    await fpage.click('button[type="submit"]');
    await fpage.getByText("電子郵件或密碼不正確").waitFor();
    await fpage.fill("#password", "invitee-pass-789");
    await fpage.click('button[type="submit"]');
    await fpage.waitForURL(/\/management$/);
    await forgetful.close();
    log("owner's reset link sets a new password");

    // owner: disable, then delete the invitee
    await page.goto(`${BASE_URL}/management/admins`);
    const arow = page.getByRole("row").filter({ hasText: inviteeEmail });
    await arow.getByText("使用中").waitFor();
    await arow.getByRole("button", { name: "操作" }).click();
    await page.getByRole("menuitem", { name: "停用" }).click();
    await arow.getByText("已停用").waitFor();
    await arow.getByRole("button", { name: "操作" }).click();
    await page.getByRole("menuitem", { name: "刪除帳號" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "刪除" }).click();
    await page.getByText("帳號已刪除").waitFor();
    log("invitee disabled and deleted");

    // --- history: every step above left a line ------------------------------
    await page.goto(`${BASE_URL}/management/history`);
    const hrow = (text: string) => page.getByTestId("history-row").filter({ hasText: text });
    await hrow("刪除管理員").filter({ hasText: inviteeEmail }).first().waitFor();
    await hrow("邀請管理員").filter({ hasText: inviteeEmail }).first().waitFor();
    await hrow("啟用帳號").filter({ hasText: inviteeEmail }).first().waitFor();
    await hrow("變更密碼").filter({ hasText: inviteeEmail }).first().waitFor();
    await hrow("產生重設密碼連結").filter({ hasText: inviteeEmail }).first().waitFor();
    await hrow("重設密碼（透過連結）").filter({ hasText: inviteeEmail }).first().waitFor();
    await hrow("匯入商品（Excel）").filter({ hasText: `e2e-${stamp}.xlsx` }).first().waitFor();
    for (const action of ["新增分類", "新增商品", "更新設定", "上傳檔案"]) {
      if (!(await hrow(action).count())) throw new Error(`history has no "${action}" line`);
    }
    // details: the invitation shows the address and the role that were entered
    await hrow("邀請管理員").filter({ hasText: inviteeEmail }).first().click();
    const details = page.getByTestId("history-details").first();
    await details.getByText("電子郵件").waitFor();
    await details.getByText("IP 位址").waitFor();
    await shot(page, "08b-history-operations");
    // filter by date: today keeps the lines of this run, and the choice goes into the URL
    await page.getByRole("button", { name: "開始日期" }).click();
    const today = new Date();
    await page.getByTestId("date-picker").locator(`button[data-day="${today.toLocaleDateString("zh-TW")}"]`).click();
    await page.waitForURL(/from=\d{4}-\d{2}-\d{2}/);
    await hrow("邀請管理員").filter({ hasText: inviteeEmail }).first().waitFor();
    // filter by type
    await page.getByRole("combobox", { name: "種類" }).click();
    await page.getByRole("option", { name: "管理員" }).click();
    await page.waitForURL(/type=admin/);
    await hrow("刪除管理員").first().waitFor();
    if (await hrow("新增商品").count()) throw new Error("type filter did not narrow the history");
    // logins: the wrong password at the start, the login, and the invitee's login
    await page.getByRole("tab", { name: "登入紀錄" }).click();
    await page.waitForURL(/tab=logins/);
    await hrow("登入失敗").filter({ hasText: "密碼錯誤" }).filter({ hasText: EMAIL }).first().waitFor();
    await hrow("登入成功").filter({ hasText: EMAIL }).first().waitFor();
    await hrow("登入成功").filter({ hasText: inviteeEmail }).first().waitFor();
    await hrow("登入失敗").filter({ hasText: "已暫時鎖定" }).filter({ hasText: lockedEmail }).first().waitFor();
    await shot(page, "08c-history-logins");
    log("history lists operations (with details) and logins");

    // --- dashboard ----------------------------------------------------------
    await page.goto(`${BASE_URL}/management`);
    await page.getByText("商品總數").first().waitFor();

    // visit counters: a visitor is counted, a crawler and a logged-in administrator are not
    const todayViews = async () => {
      await page.goto(`${BASE_URL}/management`);
      const text = await page.locator("dl div").filter({ hasText: "今天" }).locator("dd").innerText();
      return Number(text.replace(/\D/g, ""));
    };
    const visit = async (userAgent: string) => {
      const visitor = await browser.newContext({ userAgent });
      const site = await visitor.newPage();
      const counted = site.waitForResponse((r) => r.url().endsWith("/api/track"));
      await site.goto(`${BASE_URL}/de`);
      await counted;
      await visitor.close();
    };
    const before = await todayViews();
    await visit("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15");
    await visit("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)");
    const adminCounted = page.waitForResponse((r) => r.url().endsWith("/api/track"));
    await page.goto(`${BASE_URL}/de`); // still logged in
    await adminCounted;
    const after = await todayViews();
    if (after !== before + 1) throw new Error(`visit counter went from ${before} to ${after}, expected +1`);
    log("visits are counted (crawlers and administrators are not)");
    // statistics period: 30 days by default, the switch reloads the numbers for 90 days
    await page.goto(`${BASE_URL}/management`);
    const period = page.getByTestId("stats-period").first();
    await period.getByRole("link", { name: "90 天" }).click();
    await page.waitForURL(/\/management\?days=90$/);
    await page.locator("dl div").filter({ hasText: "最近 90 天" }).first().waitFor();
    await page.getByTestId("stats-period").first().getByRole("link", { name: "30 天" }).click();
    await page.waitForURL(/\/management$/);
    await page.locator("dl div").filter({ hasText: "最近 30 天" }).first().waitFor();
    log("dashboard statistics switch between periods");

    // translation progress: the "n 件未完成" link opens the product list filtered by that language
    const progress = page.getByTestId("translation-progress").first();
    if (await progress.count()) {
      const todo = progress.locator("a").first();
      if (await todo.count()) {
        await todo.click();
        await page.waitForURL(/\/management\/products\?translation=/);
        await page.getByRole("combobox", { name: "翻譯狀態" }).filter({ hasText: "未完成" }).waitFor();
        await page.goto(`${BASE_URL}/management`);
        await progress.waitFor();
      }
      log("translation progress links to the filtered product list");
    }
    await shot(page, "09-dashboard");
    log("dashboard ok");
  } catch (err) {
    console.error(`Failed at ${page.url()}`);
    await shot(page, "99-failure").catch(() => {});
    throw err;
  } finally {
    await writeFile(path.join(OUT, "browser-errors.log"), errors.join("\n"));
    await browser.close();
  }

  if (errors.length) {
    console.warn(`\n${errors.length} browser console error(s) recorded in e2e/output/browser-errors.log`);
    for (const e of errors.slice(0, 5)) console.warn("  " + e);
  }
  console.log("\nSmoke test passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
