import { createDocument } from "@harie/model";
import { describe, expect, it } from "vitest";
import type { Saved } from "../save";
import { openDriveFile, saveToDrive, searchDrive } from "./drive";
import type { HostMcp } from "./host";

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

  it("FR-FILE-17: 検索の言葉の引用符で、検索式を壊さない", async () => {
    const { host, calls } = mcp({ payload: { files: [{ id: "f1", title: "a.png" }] } });
    expect(await searchDrive(host, " it's \\ ")).toEqual([{ id: "f1", title: "a.png" }]);
    expect(calls[0]?.input.query).toContain("title contains 'it\\'s \\\\'");
  });

  it.each([
    ["resource", { content: [{ type: "resource", resource: { blob: "AQID" } }] }],
    ["image", { content: [{ type: "image", data: "AQID" }] }],
    ["payload", { content: [], payload: { content: "AQID" } }],
  ])("FR-FILE-17: %s で届いた画像を開く", async (_name, result) => {
    const file = await openDriveFile(mcp(result).host, { id: "f1", title: "a.png" });
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it("FR-FILE-17: 画像が届かなければ、開けないと伝える", async () => {
    const { host } = mcp({ content: [{ type: "text", text: "-" }], payload: {} });
    await expect(openDriveFile(host, { id: "f1", title: "a.png" })).rejects.toMatchObject({
      kind: "unreadable",
    });
  });

  it("FR-FILE-17: 小さい画像は base64 で送り、送れない大きさなら呼ぶ前に断る", async () => {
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
