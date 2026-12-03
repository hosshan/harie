import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

const FIXTURES = new URL("../../../packages/format/fixtures/", import.meta.url);

/** クリップボードに PNG を入れる（Mac の ⌃⌘⇧4 で撮った後の状態） */
async function putImage(page: Page) {
  const png = readFileSync(new URL("base.png", FIXTURES)).toString("base64");
  await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const blob = new Blob([bytes], { type: "image/png" });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  }, png);
}

test.describe("読み取りを許可済み", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test("FR-CAP-13: 画面に戻るとクリップボードの画像を見つけ、1 クリックで開ける", async ({
    page,
  }) => {
    await page.goto("/");
    await putImage(page);
    // 別のアプリで撮って戻ってきた
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByRole("img", { name: "クリップボードの画像" })).toBeVisible();
    await page.getByRole("button", { name: "クリップボードの画像を開く" }).click();
    await expect(page.locator(".app-file-name")).toHaveText("clipboard.png");
  });

  test("FR-CAP-13: クリップボードに画像がなければ、押したときにそう伝える", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => navigator.clipboard.writeText("hello"));
    await page.getByRole("button", { name: "クリップボードの画像を開く" }).click();
    await expect(page.getByRole("status")).toHaveText("クリップボードに画像がありません。");
    await expect(page.getByRole("img", { name: "クリップボードの画像" })).toHaveCount(0);
  });
});
