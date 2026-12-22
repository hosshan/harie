// Google Drive の画像を開く・Drive に保存する（FR-FILE-17, ADR-0019）。
// 見ている人が Claude につないだ Google Drive コネクタを、ホストの mcp 機能から呼ぶ
import { toBase64 } from "@harie/render";
import { z } from "zod";
import type { Saved } from "../save";
import type { HostMcp } from "./host";

const SERVER = "Google Drive";
/** ファイルを別送りできないホストでは、引数全体で 1 MiB が上限。base64 は元の 4/3 倍になる */
const MAX_INLINE_BYTES = 700 * 1024;
/** 別送りできるファイルの上限 */
const MAX_FILE_BYTES = 16 * 1024 * 1024;

const FileSchema = z.object({ id: z.string().min(1), title: z.string() });
const SearchSchema = z.object({ files: z.array(FileSchema).default([]) });
export type DriveFile = z.infer<typeof FileSchema>;

/** 画像の本体は、payload の content か、resource / image のブロックで届く */
const BlockSchema = z.union([
  z.object({ type: z.literal("resource"), resource: z.object({ blob: z.string().min(1) }) }),
  z.object({ type: z.literal("image"), data: z.string().min(1) }),
]);

export class DriveError extends Error {
  constructor(readonly kind: "too-large" | "unreadable") {
    super(kind);
    this.name = "DriveError";
  }
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const quote = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export async function searchDrive(mcp: HostMcp, text: string): Promise<DriveFile[]> {
  const title = text.trim();
  const query = [
    "(mimeType = 'image/png' or mimeType = 'image/jpeg')",
    ...(title === "" ? [] : [`title contains '${quote(title)}'`]),
  ].join(" and ");
  // 保存したばかりの画像も見つかるよう、控えを使わない
  const { payload } = await mcp.callTool(
    SERVER,
    "search_files",
    { query, pageSize: 20, orderBy: "modifiedTime desc", excludeContentSnippets: true },
    { cache: false },
  );
  return SearchSchema.parse(payload).files;
}

export async function openDriveFile(mcp: HostMcp, file: DriveFile): Promise<File> {
  const { content, payload } = await mcp.callTool(
    SERVER,
    "download_file_content",
    { fileId: file.id },
    { cache: false },
  );
  const candidates: string[] = [];
  for (const block of Array.isArray(content) ? content : []) {
    const parsed = BlockSchema.safeParse(block);
    if (!parsed.success) continue;
    candidates.push(parsed.data.type === "image" ? parsed.data.data : parsed.data.resource.blob);
  }
  const inline = z.object({ content: z.string().min(1) }).safeParse(payload);
  if (inline.success) candidates.push(inline.data.content);
  for (const base64 of candidates) {
    try {
      return new File([fromBase64(base64) as Uint8Array<ArrayBuffer>], file.title);
    } catch {
      // base64 ではない（本体を別に送ったという案内の文など）。次の候補を見る
    }
  }
  throw new DriveError("unreadable");
}

/** Drive に新しいファイルとして置く（コネクタは既存のファイルの中身を置き換えられない） */
export async function saveToDrive(mcp: HostMcp, saved: Saved): Promise<void> {
  const type = saved.format === "png" ? "image/png" : "image/jpeg";
  const { fileArgs } = await mcp.listTools();
  const limit = fileArgs === true ? MAX_FILE_BYTES : MAX_INLINE_BYTES;
  if (saved.bytes.length > limit) throw new DriveError("too-large");
  await mcp.callTool(SERVER, "create_file", {
    title: saved.fileName,
    contentMimeType: type,
    disableConversionToGoogleType: true,
    base64Content:
      fileArgs === true
        ? {
            $file: {
              data: new Blob([saved.bytes as Uint8Array<ArrayBuffer>], { type }),
              name: saved.fileName,
              type,
            },
          }
        : toBase64(saved.bytes),
  });
}
