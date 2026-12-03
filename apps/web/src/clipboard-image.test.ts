import { describe, expect, it } from "vitest";
import {
  type ClipboardEnv,
  canReadClipboard,
  canReadClipboardSilently,
  readClipboardImage,
} from "./clipboard-image";

function item(entries: Record<string, string>): ClipboardItem {
  return {
    types: Object.keys(entries),
    getType: async (type: string) => new Blob([entries[type] ?? ""], { type }),
    presentationStyle: "unspecified",
  } as ClipboardItem;
}

function env(items: ClipboardItem[], state?: PermissionState | "throw"): ClipboardEnv {
  const clipboard = { read: async () => items };
  if (state === undefined) return { clipboard };
  return {
    clipboard,
    permissions: {
      query: async () => {
        if (state === "throw") throw new TypeError("unsupported permission");
        return { state };
      },
    },
  };
}

describe("クリップボードの画像を開く（FR-CAP-13）", () => {
  it("read がない環境では読めない", async () => {
    expect(canReadClipboard({})).toBe(false);
    expect(await canReadClipboardSilently({})).toBe(false);
    expect(await readClipboardImage({})).toBeNull();
  });

  it("許可済み（granted）のときだけ確認なしで読む", async () => {
    expect(await canReadClipboardSilently(env([], "granted"))).toBe(true);
    expect(await canReadClipboardSilently(env([], "prompt"))).toBe(false);
    expect(await canReadClipboardSilently(env([], "denied"))).toBe(false);
  });

  it("clipboard-read を問い合わせられないブラウザ（Safari・Firefox）は確認なしでは読まない", async () => {
    expect(await canReadClipboardSilently(env([], "throw"))).toBe(false);
    expect(await canReadClipboardSilently(env([]))).toBe(false);
  });

  it("最初の画像をファイルにする（文字だけの項目は飛ばす）", async () => {
    const file = await readClipboardImage(
      env([item({ "text/plain": "hello" }), item({ "text/html": "<b>x</b>", "image/png": "png" })]),
    );
    expect(file?.name).toBe("clipboard.png");
    expect(file?.type).toBe("image/png");
    expect(await file?.text()).toBe("png");
  });

  it("JPEG は拡張子 jpg にする", async () => {
    const file = await readClipboardImage(env([item({ "image/jpeg": "jpg" })]));
    expect(file?.name).toBe("clipboard.jpg");
  });

  it("画像がなければ null", async () => {
    expect(await readClipboardImage(env([item({ "text/plain": "hello" })]))).toBeNull();
  });
});
