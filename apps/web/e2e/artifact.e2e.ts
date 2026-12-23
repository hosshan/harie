// Claude のアーティファクトの中での動き。ホスト（window.claude）を偽物に置き換えて確かめる
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

const fixture = readFileSync(
  new URL("../../../packages/format/fixtures/large-base.jpg", import.meta.url),
);

type Fake = { calls: { name: string; args: unknown }[] };

/** `missing` に挙げた機能は null（使えない）を返す */
async function openArtifact(page: Page, missing: string[] = []) {
  await page.addInitScript(
    ({ missing, image }) => {
      const fake: Fake = { calls: [] };
      const record = (name: string, args: unknown) => fake.calls.push({ name, args });
      const capabilities: Record<string, unknown> = {
        downloads: {
          save: async ({ filename }: { filename: string }) => {
            record("download", filename);
            if ((window as { decline?: boolean }).decline) throw { code: "declined", message: "" };
          },
        },
        sample: {
          json: async (input: string, options: { images: Blob[] }) => {
            const image = options.images[0];
            const bitmap = image && (await createImageBitmap(image));
            record("sample", { input, pixels: bitmap ? bitmap.width * bitmap.height : 0 });
            if (!input.includes("suggestions")) return { findings: [] };
            const target = { x: 100, y: 100, width: 200, height: 80 };
            return { suggestions: [{ target, elementIndex: null, text: "通知をオンにします" }] };
          },
        },
        mcp: {
          listTools: async () => ({ servers: [{ server: "Google Drive" }], fileArgs: true }),
          callTool: async (_server: string, tool: string, input: Record<string, unknown>) => {
            record(tool, { title: input.title, query: input.query });
            return tool === "search_files"
              ? { payload: { files: [{ id: "f1", title: "drive.png" }] } }
              : tool === "download_file_content"
                ? { content: [{ type: "image", data: image }] }
                : {};
          },
        },
      };
      Object.assign(window, {
        fake,
        claude: {
          use: async (name: string) =>
            missing.includes(name) ? null : (capabilities[name] ?? null),
        },
      });
    },
    { missing, image: fixture.toString("base64") },
  );
  await page.goto("/");
}

const calls = (page: Page, name: string) =>
  page.evaluate(
    (n) =>
      (window as unknown as { fake: Fake }).fake.calls
        .filter((c) => c.name === n)
        .map((c) => c.args),
    name,
  );

async function openImage(page: Page) {
  await page
    .getByLabel("画像ファイル", { exact: true })
    .setInputFiles({ name: "large-base.jpg", mimeType: "image/jpeg", buffer: fixture });
  const surface = page.getByRole("application", { name: "注釈の編集面" });
  await expect(surface).toBeVisible();
  return surface;
}

async function drawRect(page: Page) {
  const box = await page.getByRole("application", { name: "注釈の編集面" }).boundingBox();
  if (box === null) throw new Error("編集面がない");
  await page.keyboard.press("r");
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 5 });
  await page.mouse.up();
  return box;
}

test("NFR-PLAT-07: アーティファクトの中では、連携やキーの案内を出さない", async ({ page }) => {
  await openArtifact(page);
  await expect(page.getByRole("button", { name: "Google Drive" })).toBeVisible();
  await expect(page.getByRole("button", { name: "連携" })).toHaveCount(0);
  await expect(page.getByText("クリップボード")).toHaveCount(0);
  await page.getByRole("button", { name: "設定" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").getByText(/API キー|OpenRouter/)).toHaveCount(0);
});

test("NFR-PLAT-07: 画像を開く前の画面から、表示言語のサイトと Chrome 拡張へ移れる", async ({
  page,
}) => {
  await openArtifact(page);
  const site = page.getByRole("link", { name: "Harie のサイト" });
  await expect(site).toHaveAttribute("href", "https://harie.studio/");
  await expect(page.getByRole("link", { name: "Chrome 拡張で画面を撮る" })).toHaveAttribute(
    "href",
    /^https:\/\/chromewebstore\.google\.com\/detail\/harie\//,
  );
  await openImage(page);
  await expect(site).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem("harie.locale", "pt-BR"));
  await page.reload();
  await expect(page.getByRole("link", { name: "Site do Harie" })).toHaveAttribute(
    "href",
    "https://harie.studio/pt-br/",
  );
});

test("NFR-PLAT-07: 保存はホストに渡し、断られたときや使えないときに保存済みにしない", async ({
  page,
}) => {
  await openArtifact(page);
  await openImage(page);
  await drawRect(page);
  const save = page.getByRole("button", { name: "保存", exact: true });
  await page.evaluate(() => Object.assign(window, { decline: true }));
  await save.click();
  await expect.poll(() => calls(page, "download")).toHaveLength(1);
  await expect(page.getByText(/保存しました/)).toHaveCount(0);
  await expect(page.getByText(/object Object/)).toHaveCount(0);
  await page.evaluate(() => Object.assign(window, { decline: false }));
  await save.click();
  await expect(page.getByText(/保存しました/)).toBeVisible();
});

test("NFR-PLAT-07: downloads が使えない人には、保存できないことを伝える", async ({ page }) => {
  await openArtifact(page, ["downloads"]);
  await openImage(page);
  await drawRect(page);
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText(/この画面では画像をダウンロードできません/)).toBeVisible();
});

test("FR-AI-06: キーを登録しなくても、見ている人の Claude で AI 提案を使える", async ({ page }) => {
  await openArtifact(page);
  await openImage(page);
  // 何をどこへ送るかを、ボタンと一緒に出している（NFR-SEC-01）
  const bar = page.getByRole("form", { name: "AIでガイドを作成" });
  await expect(bar.getByText(/この画像を Claude（あなたのアカウント） に送信します/)).toBeVisible();
  expect(await calls(page, "sample")).toHaveLength(0);
  await bar.getByRole("textbox", { name: "説明したいこと" }).pressSequentially("rv 設定の手順");
  await bar.getByRole("button", { name: "AIで提案" }).click();
  await expect.poll(() => calls(page, "sample")).toHaveLength(1);
  const [sent] = (await calls(page, "sample")) as { input: string; pixels: number }[];
  expect(sent?.input).toContain("設定の手順");
  expect(sent?.pixels).toBeGreaterThan(0);
  expect(sent?.pixels).toBeLessThanOrEqual(1_150_000);

  // 提案は下書きとして載り、頼んだ場所でまとめて採用できる
  const pending = page.getByRole("region", { name: "AI提案" });
  await expect(pending.getByText("通知をオンにします")).toBeVisible();
  await bar.getByRole("button", { name: "すべて採用" }).click();
  await expect(pending).toHaveCount(0);
  await expect(page.locator(".harie-canvas-image rect[stroke]").first()).toBeVisible();
});

test("FR-AI-06: 個人情報も、送ることを示したうえで、チェックなしで探せる", async ({ page }) => {
  await openArtifact(page);
  await openImage(page);
  await page.getByRole("button", { name: "個人情報を隠す" }).click();
  const panel = page.getByRole("region", { name: "個人情報を探す" });
  await expect(panel.getByText(/個人情報が写っていても、そのまま送信されます/)).toBeVisible();
  await expect(panel.getByRole("checkbox")).toHaveCount(0);
  await panel.getByRole("button", { name: "AI で画像から探す" }).click();
  await expect.poll(() => calls(page, "sample")).toHaveLength(1);
  await expect(panel.getByText(/個人情報らしきものは見つかりませんでした/)).toBeVisible();
});

test("FR-AI-06: Claude を使えない人には、AI の操作を出さない", async ({ page }) => {
  await openArtifact(page, ["sample"]);
  await openImage(page);
  await expect(page.getByRole("form", { name: "AIでガイドを作成" })).toHaveCount(0);
});

test("FR-FILE-17: Drive の画像を探し、編集中の画像を Drive に保存できる", async ({ page }) => {
  await openArtifact(page);
  await openImage(page);
  await page.getByRole("button", { name: "Google Drive" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "探す" }).click();
  await expect(dialog.getByRole("button", { name: "drive.png" })).toBeVisible();
  await dialog.getByRole("button", { name: "Drive に保存" }).click();
  await expect(dialog.getByRole("status")).toContainText("Drive に保存しました");
  expect(await calls(page, "create_file")).toHaveLength(1);
  await dialog.getByRole("button", { name: "閉じる" }).click();

  // 保存していない変更があるときは、Drive の画像を開く前に確かめる
  await drawRect(page);
  const rects = page.locator(".harie-canvas-image rect[stroke]");
  await expect(rects).toHaveCount(1);
  await page.getByRole("button", { name: "Google Drive" }).click();
  await dialog.getByRole("button", { name: "探す" }).click();
  await dialog.getByRole("button", { name: "drive.png" }).click();
  await expect(dialog.getByText("保存していない変更は失われます。")).toBeVisible();
  await dialog.getByRole("button", { name: "保存せずに開く" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(rects).toHaveCount(0);
});
