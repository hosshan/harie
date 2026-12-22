// Claude のアーティファクトの中での動き。ホスト（window.claude）を偽物に置き換えて確かめる
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

const fixture = readFileSync(
  new URL("../../../packages/format/fixtures/large-base.jpg", import.meta.url),
);

type Fake = {
  calls: { name: string; args: unknown }[];
  comments: {
    mode: (on: boolean) => void;
    threads: (list: { id: string; anchor: string }[]) => void;
  } | null;
};

/** `missing` に挙げた機能は null（使えない）を返す */
async function openArtifact(page: Page, missing: string[] = []) {
  await page.addInitScript((missing) => {
    const fake: Fake = { calls: [], comments: null };
    const record = (name: string, args: unknown) => fake.calls.push({ name, args });
    const rows = new Map<string, unknown>();
    const blobs = new Map<string, Blob>();
    const listeners = new Set<() => void>();
    const changed = () => {
      for (const l of listeners) l();
    };
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const blob = blobs.get(String(input).replace("/_blob/", ""));
      return blob === undefined ? realFetch(input, init) : new Response(blob);
    };
    const snapshot = (id: string) => ({ id, exists: rows.has(id), data: () => rows.get(id) });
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
          return { suggestions: [] };
        },
      },
      assets: {
        upload: async (blob: Blob) => {
          const id = `asset${blobs.size + 1}`;
          blobs.set(id, blob);
          return { id };
        },
        delete: async () => {},
      },
      db: {
        doc: (path: string) => {
          const id = path.split("/")[1] ?? "";
          return {
            get: async () => snapshot(id),
            set: async (data: unknown) => {
              rows.set(id, data);
              changed();
            },
            delete: async () => {
              rows.delete(id);
              changed();
            },
          };
        },
        collection: () => ({
          onSnapshot: (next: (s: unknown) => void) => {
            const send = () =>
              next({ docs: [...rows.keys()].map(snapshot), metadata: { fromCache: false } });
            listeners.add(send);
            send();
            return () => listeners.delete(send);
          },
        }),
      },
      user: { id: async () => "u1", profiles: async () => ({ u1: { name: "テスト 太郎" } }) },
      comments: {
        customAnchors: async (callbacks: NonNullable<Fake["comments"]>) => {
          fake.comments = callbacks;
          return {
            compose: async (anchor: string) => record("compose", anchor),
            placed: (map: unknown) => record("placed", map),
            release: () => {
              fake.comments = null;
            },
          };
        },
      },
      mcp: {
        listTools: async () => ({ servers: [{ server: "Google Drive" }], fileArgs: true }),
        callTool: async (_server: string, tool: string, input: Record<string, unknown>) => {
          record(tool, { title: input.title, query: input.query });
          return tool === "search_files"
            ? { payload: { files: [{ id: "f1", title: "drive.png" }] } }
            : {};
        },
      },
    };
    Object.assign(window, {
      fake,
      claude: {
        use: async (name: string) => (missing.includes(name) ? null : (capabilities[name] ?? null)),
      },
    });
  }, missing);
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
  await expect(page.getByRole("button", { name: "このページで共有" })).toBeVisible();
  await expect(page.getByRole("button", { name: "連携" })).toHaveCount(0);
  await expect(page.getByText("クリップボード")).toHaveCount(0);
  await page.getByRole("button", { name: "設定" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").getByText(/API キー|OpenRouter/)).toHaveCount(0);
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
  await page.getByRole("button", { name: "AI提案" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/あなたのアカウント/)).toBeVisible();
  await dialog.getByRole("checkbox").first().check();
  await dialog.getByRole("textbox").first().fill("設定の手順");
  await dialog.getByRole("button", { name: /提案/ }).click();
  await expect.poll(() => calls(page, "sample")).toHaveLength(1);
  const [sent] = (await calls(page, "sample")) as { input: string; pixels: number }[];
  expect(sent?.input).toContain("設定の手順");
  expect(sent?.pixels).toBeGreaterThan(0);
  expect(sent?.pixels).toBeLessThanOrEqual(1_150_000);
});

test("FR-AI-06: Claude を使えない人には、AI の操作を出さない", async ({ page }) => {
  await openArtifact(page, ["sample"]);
  await openImage(page);
  await expect(page.getByRole("button", { name: "AI提案" })).toHaveCount(0);
});

test("FR-TEAM-01, FR-TEAM-02: 画像を置いて開き直し、注釈にコメントを付け、削除できる", async ({
  page,
}) => {
  await openArtifact(page);
  await openImage(page);
  await drawRect(page);
  const shared = page.getByRole("button", { name: "このページで共有" });
  await shared.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/このアーティファクトを開ける人です/)).toBeVisible();
  await expect(dialog.getByText(/元の画像が残り/)).toBeVisible();
  await dialog.getByRole("button", { name: "この画像を共有する" }).click();
  await expect(dialog.getByRole("status")).toContainText("共有しました");
  await expect(dialog.getByText("テスト 太郎")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "共有中の画像を更新" })).toBeVisible();
  await dialog.getByRole("button", { name: "閉じる" }).click();

  // 保存していない変更があるときは、開く前に確かめる
  await drawRect(page);
  await shared.click();
  await dialog.getByRole("button", { name: /を開く$/ }).click();
  await expect(dialog.getByText("保存していない変更は失われます。")).toBeVisible();
  await dialog.getByRole("button", { name: "保存せずに開く" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".harie-canvas-image rect[stroke]")).toHaveCount(1);

  // コメントモードのクリックは注釈の名前で伝わり、注釈は増えない
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { fake: Fake }).fake.comments !== null))
    .toBe(true);
  await page.evaluate(() => (window as unknown as { fake: Fake }).fake.comments?.mode(true));
  const box = await page.getByRole("application", { name: "注釈の編集面" }).boundingBox();
  if (box === null) throw new Error("編集面がない");
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.8);
  const anchors = (await calls(page, "compose")) as string[];
  expect(anchors[0]).toMatch(/\/annotation\//);
  expect(anchors[1]).toMatch(/\/point\/0\.80\d\d,0\.80\d\d$|\/point\/0\.79\d\d,0\.79\d\d$/);
  await page.evaluate((anchor) => {
    (window as unknown as { fake: Fake }).fake.comments?.threads([{ id: "t1", anchor }]);
  }, anchors[0] ?? "");
  const placed = (await calls(page, "placed")) as Record<string, { x: number; y: number }>[];
  const pin = placed.at(-1)?.t1;
  // 注釈の右上に付く
  expect(Math.abs((pin?.x ?? 0) - (box.x + box.width * 0.5))).toBeLessThan(4);
  expect(Math.abs((pin?.y ?? 0) - (box.y + box.height * 0.3))).toBeLessThan(4);

  await shared.click();
  await dialog.getByRole("button", { name: /を削除$/ }).click();
  await dialog.getByRole("button", { name: "削除する" }).click();
  await expect(dialog.getByText("共有している画像はまだありません。")).toBeVisible();
});

test("FR-TEAM-03: Drive の画像を探し、編集中の画像を Drive に保存できる", async ({ page }) => {
  await openArtifact(page, ["db"]);
  await openImage(page);
  await page.getByRole("button", { name: "Google Drive" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "探す" }).click();
  await expect(dialog.getByRole("button", { name: "drive.png" })).toBeVisible();
  await dialog.getByRole("button", { name: "Drive に保存" }).click();
  await expect(dialog.getByRole("status")).toContainText("Drive に保存しました");
  expect(await calls(page, "create_file")).toHaveLength(1);
});
