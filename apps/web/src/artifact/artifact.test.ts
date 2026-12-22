import { createDocument } from "@harie/model";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Saved } from "../save";
import { anchorName, parseAnchor, spotPoint } from "./comments";
import { openDriveFile, saveToDrive, searchDrive } from "./drive";
import { deleteGuide, type GuideRef, saveGuide, watchGuides } from "./guides";
import type { HostAssets, HostDb, HostMcp } from "./host";

const doc = createDocument({
  width: 1000,
  height: 500,
  docId: "c8be77cd-bc6d-4747-bf15-12e345a4b522",
  now: new Date("2026-12-22T00:00:00Z"),
});
const saved = (bytes = new Uint8Array([1, 2, 3])): Saved => ({
  fileName: "guide.harie.png",
  bytes,
  doc,
  format: "png",
});

/** メモリだけの db と assets。serve で、置いた画像が別のバイト列で返る場合も作れる */
function store(serve: (bytes: Uint8Array) => Uint8Array = (b) => b) {
  const docs = new Map<string, unknown>();
  const blobs = new Map<string, Uint8Array>();
  let n = 0;
  const db: HostDb = {
    doc: (path) => ({
      get: async () => ({
        id: path.split("/")[1] ?? "",
        exists: docs.has(path),
        data: () => docs.get(path),
      }),
      set: async (data) => void docs.set(path, data),
      delete: async () => void docs.delete(path),
    }),
    collection: () => ({
      onSnapshot: (next) => {
        next({
          docs: [...docs].map(([path, data]) => ({
            id: path.split("/")[1] ?? "",
            exists: true,
            data: () => data,
          })),
          metadata: { fromCache: false },
        });
        return () => {};
      },
    }),
  };
  const assets: HostAssets = {
    upload: async (blob) => {
      n += 1;
      blobs.set(`a${n}`, new Uint8Array(await blob.arrayBuffer()));
      return { id: `a${n}` };
    },
    delete: async (id) => void blobs.delete(id),
  };
  vi.stubGlobal("fetch", async (url: string) => {
    const bytes = blobs.get(url.replace("/_blob/", ""));
    return bytes === undefined
      ? new Response(null, { status: 404 })
      : new Response(serve(bytes) as Uint8Array<ArrayBuffer>);
  });
  return { db, assets, docs, blobs };
}
afterEach(() => vi.unstubAllGlobals());

describe("共有画像（ADR-0019）", () => {
  it("FR-TEAM-01: 置いた画像を更新すると、同じ行が新しい画像を指し、古い画像は消える", async () => {
    const s = store();
    const first = await saveGuide(s, saved(), null, "u1");
    const second = await saveGuide(s, saved(new Uint8Array([4, 5])), first.ref, "u2");
    expect(second).toEqual({ ref: { id: first.ref.id, asset: "a2" }, conflicted: false });
    expect(s.docs.size).toBe(1);
    expect([...s.blobs.keys()]).toEqual(["a2"]);
  });

  it("FR-TEAM-01: 開いた後にほかの人が更新していたら、上書きせず別の画像として置く", async () => {
    const s = store();
    const { ref } = await saveGuide(s, saved(), null, "u1");
    const other = await saveGuide(s, saved(new Uint8Array([4])), ref, "u2");
    const stale: GuideRef = ref;
    const mine = await saveGuide(s, saved(new Uint8Array([5])), stale, "u1");
    expect(mine.conflicted).toBe(true);
    expect(mine.ref.id).not.toBe(ref.id);
    expect(s.blobs.has(other.ref.asset)).toBe(true);
  });

  it("FR-TEAM-01: 置き場で画像が作り直される（注釈データが失われる）なら、一覧に載せず失敗にする", async () => {
    const s = store(() => new Uint8Array([9]));
    await expect(saveGuide(s, saved(), null, null)).rejects.toThrow();
    expect(s.docs.size).toBe(0);
    expect(s.blobs.size).toBe(0);
  });

  it("FR-TEAM-01: 画像を消せない人が削除しても、一覧からだけ消えることはない", async () => {
    const s = store();
    const { ref } = await saveGuide(s, saved(), null, "u1");
    const denied = { ...s.assets, delete: () => Promise.reject({ code: "not_uploader" }) };
    const guide = { ...ref, name: "a", updatedAt: "2026-12-22T00:00:00.000Z", updatedBy: "u1" };
    await expect(deleteGuide({ db: s.db, assets: denied }, guide)).rejects.toBeDefined();
    expect(s.docs.size).toBe(1);
    await deleteGuide(s, guide);
    expect(s.docs.size + s.blobs.size).toBe(0);
  });

  it("FR-TEAM-01: 形の違う行は一覧に出さず、新しい順に並べる", () => {
    const s = store();
    const row = { name: "a", asset: "a1", updatedBy: null };
    s.docs.set("guides/old", { ...row, updatedAt: "2026-12-01T00:00:00.000Z" });
    s.docs.set("guides/new", { ...row, updatedAt: "2026-12-02T00:00:00.000Z" });
    s.docs.set("guides/bad", { ...row, asset: "../x", updatedAt: "2026-12-03T00:00:00.000Z" });
    const seen: string[][] = [];
    watchGuides(
      s.db,
      (list) => seen.push(list.map((g) => g.id)),
      () => {},
    );
    expect(seen).toEqual([["new", "old"]]);
  });
});

describe("Google Drive（ADR-0019）", () => {
  const mcp = (result: unknown, fileArgs = false) => {
    const calls: { tool: string; input: Record<string, unknown> }[] = [];
    const host: HostMcp = {
      callTool: async (_server, tool, input) => {
        calls.push({ tool, input });
        return result as { content?: unknown; payload?: unknown };
      },
      listTools: async () => ({ servers: [{ server: "Google Drive" }], fileArgs }),
    };
    return { host, calls };
  };

  it("FR-TEAM-03: 検索の言葉の引用符で、検索式を壊さない", async () => {
    const { host, calls } = mcp({ payload: { files: [{ id: "f1", title: "a.png" }] } });
    expect(await searchDrive(host, " it's \\ ")).toEqual([{ id: "f1", title: "a.png" }]);
    expect(calls[0]?.input.query).toContain("title contains 'it\\'s \\\\'");
  });

  it.each([
    ["resource", { content: [{ type: "resource", resource: { blob: "AQID" } }] }],
    ["image", { content: [{ type: "image", data: "AQID" }] }],
    ["payload", { content: [], payload: { content: "AQID" } }],
  ])("FR-TEAM-03: %s で届いた画像を開く", async (_name, result) => {
    const file = await openDriveFile(mcp(result).host, { id: "f1", title: "a.png" });
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it("FR-TEAM-03: 画像が届かなければ、開けないと伝える", async () => {
    const { host } = mcp({ content: [{ type: "text", text: "-" }], payload: {} });
    await expect(openDriveFile(host, { id: "f1", title: "a.png" })).rejects.toMatchObject({
      kind: "unreadable",
    });
  });

  it("FR-TEAM-03: 小さい画像は base64 で送り、送れない大きさなら呼ぶ前に断る", async () => {
    const { host, calls } = mcp({});
    await saveToDrive(host, saved());
    expect(calls[0]).toMatchObject({
      tool: "create_file",
      input: { title: "guide.harie.png", base64Content: "AQID" },
    });
    await expect(saveToDrive(host, saved(new Uint8Array(800 * 1024)))).rejects.toMatchObject({
      kind: "too-large",
    });
    expect(calls).toHaveLength(1);
  });
});

describe("コメントの場所（ADR-0019）", () => {
  it("FR-TEAM-02: 場所の名前から、画像と位置を元に戻せる", () => {
    expect(parseAnchor(anchorName("g1", { annotation: "n1" }))).toEqual({
      guide: "g1",
      spot: { annotation: "n1" },
    });
    const point = parseAnchor(anchorName("g1", { x: 0.25, y: 0.5 }));
    expect(point).toEqual({ guide: "g1", spot: { x: 0.25, y: 0.5 } });
    if (point !== null) expect(spotPoint(doc, point.spot)).toEqual({ x: 250, y: 250 });
  });

  it("FR-TEAM-02: ホストの既定の場所や、消えた注釈には、ピンを置かない", () => {
    expect(parseAnchor("body > main:nth-child(2)")).toBeNull();
    expect(parseAnchor("g1/point/a,b")).toBeNull();
    expect(spotPoint(doc, { annotation: "gone" })).toBeNull();
  });
});
