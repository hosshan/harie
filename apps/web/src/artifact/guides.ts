// 共有画像（FR-TEAM-01, ADR-0019）。Harie の画像ファイルそのものをアーティファクトの assets に置き、
// db には一覧に出す情報と置き場所だけを書く。注釈の正は、これまでどおり画像ファイルの中にある
import { z } from "zod";
import type { Saved } from "../save";
import type { HostAssets, HostDb } from "./host";

const COLLECTION = "guides";

/** db は同じアーティファクトを使う人が書ける外部入力なので、形を確かめてから使う */
const GuideSchema = z.object({
  name: z.string().min(1).max(300),
  asset: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  updatedAt: z.iso.datetime(),
  updatedBy: z.string().max(200).nullable(),
});

export type Guide = z.infer<typeof GuideSchema> & { id: string };
/** 開いている画像が、共有画像のどれか。asset は開いた（最後に保存した）時点のもの */
export type GuideRef = { id: string; asset: string };

export const guideUrl = (asset: string) => `/_blob/${asset}`;

function parseGuide(id: string, data: unknown): Guide | null {
  const parsed = GuideSchema.safeParse(data);
  return parsed.success ? { ...parsed.data, id } : null;
}

/** 一覧を受け取り続ける。新しい順。戻り値で止める */
export function watchGuides(
  db: HostDb,
  onGuides: (guides: Guide[], confirmed: boolean) => void,
  onError: () => void,
): () => void {
  return db.collection(COLLECTION).onSnapshot((snap) => {
    const guides = snap.docs.flatMap((d) => parseGuide(d.id, d.data()) ?? []);
    guides.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    onGuides(guides, !snap.metadata.fromCache);
  }, onError);
}

async function fetchBytes(asset: string): Promise<Uint8Array> {
  const response = await fetch(guideUrl(asset));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

export async function openGuide(guide: Guide): Promise<File> {
  const bytes = await fetchBytes(guide.asset);
  return new File([bytes as Uint8Array<ArrayBuffer>], guide.name);
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export type SavedGuide = {
  ref: GuideRef;
  /** ほかの人が先に更新していたので、上書きせず別の画像として置いた */
  conflicted: boolean;
};

/**
 * 画像を置く。`current` があればその画像を更新する。開いた後にほかの人が更新していたら、
 * その変更を消さないよう別の画像として置く
 */
export async function saveGuide(
  { db, assets }: { db: HostDb; assets: HostAssets },
  saved: Saved,
  current: GuideRef | null,
  userId: string | null,
  now = new Date(),
): Promise<SavedGuide> {
  const { id: asset } = await assets.upload(
    new Blob([saved.bytes as Uint8Array<ArrayBuffer>], {
      type: saved.format === "png" ? "image/png" : "image/jpeg",
    }),
  );
  let id: string;
  let conflicted: boolean;
  try {
    // 画像が作り直されると注釈データが失われる。一覧に載せる前に、同じバイト列で戻ってくることを確かめる
    if (!sameBytes(await fetchBytes(asset), saved.bytes)) throw new Error("stored bytes differ");
    const latest = current === null ? null : await db.doc(`${COLLECTION}/${current.id}`).get();
    conflicted =
      latest?.exists === true && parseGuide(latest.id, latest.data())?.asset !== current?.asset;
    id = current === null || conflicted ? crypto.randomUUID() : current.id;
  } catch (e) {
    await assets.delete(asset).catch(() => {});
    throw e;
  }
  // 失敗しても書けていることがあるので、ここからは上げた画像を消さない（一覧から開けなくなるため）
  await db.doc(`${COLLECTION}/${id}`).set({
    name: saved.fileName,
    asset,
    updatedAt: now.toISOString(),
    updatedBy: userId,
  });
  // 置き換えた古い画像は、もうどこからも参照されない。ほかの人が置いたものは消せないことがある
  if (current !== null && !conflicted) await assets.delete(current.asset).catch(() => {});
  return { ref: { id, asset }, conflicted };
}

/**
 * 画像そのものを先に消す。共有した本人とページの編集者しか消せないので、
 * 断られたのに一覧からだけ消えて「削除できた」と見えることがないようにする
 */
export async function deleteGuide(
  { db, assets }: { db: HostDb; assets: HostAssets },
  guide: Guide,
): Promise<void> {
  await assets.delete(guide.asset);
  await db.doc(`${COLLECTION}/${guide.id}`).delete();
}
