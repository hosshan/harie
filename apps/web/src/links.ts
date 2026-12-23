// 画面から案内する Harie の公開ページ
import type { Locale } from "@harie/editor";

export const EXTENSION_STORE_URL =
  "https://chromewebstore.google.com/detail/harie/dgbghdgnmjcgjdmhfnmcdphkafkbefll";

/** 表示言語に合わせた LP。日本語はルート、ほかの言語は小文字のパスに置いてある（apps/site） */
export function siteUrl(locale: Locale): string {
  return locale === "ja"
    ? "https://harie.studio/"
    : `https://harie.studio/${locale.toLowerCase()}/`;
}
