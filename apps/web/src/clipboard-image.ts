// クリップボードの画像を読む（FR-CAP-13）。Mac の ⌃⌘⇧4 などでクリップボードに撮った画像を、
// 画像を開く前の画面から 1 クリックで開けるようにする

/** 使うのは navigator.clipboard.read と navigator.permissions.query だけ（テストで差し替える） */
export type ClipboardEnv = {
  clipboard?: { read?: () => Promise<ClipboardItems> };
  permissions?: { query: (desc: { name: PermissionName }) => Promise<{ state: PermissionState }> };
};

/** クリップボードから画像を読める環境か（Async Clipboard API の read があるか） */
export function canReadClipboard(env: ClipboardEnv = navigator): boolean {
  return typeof env.clipboard?.read === "function";
}

/**
 * 確認なしで読めるか。Chrome で一度許可していれば granted になり、画面に戻ったときに中身を見に行ける。
 * Safari・Firefox は "clipboard-read" を問い合わせられない（例外）ので false にし、ボタンを押したときだけ読む
 */
export async function canReadClipboardSilently(env: ClipboardEnv = navigator): Promise<boolean> {
  if (!canReadClipboard(env) || env.permissions === undefined) return false;
  try {
    const status = await env.permissions.query({ name: "clipboard-read" as PermissionName });
    return status.state === "granted";
  } catch {
    return false;
  }
}

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

/** クリップボードの最初の画像をファイルにする。画像がなければ null。読めない（拒否された等）ときは例外 */
export async function readClipboardImage(env: ClipboardEnv = navigator): Promise<File | null> {
  const read = env.clipboard?.read;
  if (read === undefined) return null;
  const items = await read.call(env.clipboard);
  for (const item of items) {
    const type = item.types.find((t) => t.startsWith("image/"));
    if (type === undefined) continue;
    const blob = await item.getType(type);
    return new File([blob], `clipboard.${EXTENSIONS[type] ?? "png"}`, { type });
  }
  return null;
}
