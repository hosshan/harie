import { createDocument } from "@harie/model";
import { describe, expect, it } from "vitest";
import { createClaudeHostClient, HOST_MAX_PIXELS, type HostSample } from "./claude-host";
import { type AiError, fitWithin, type ImageInput } from "./llm";
import { suggestAnnotations } from "./suggest";

const doc = createDocument({
  width: 1600,
  height: 1000,
  docId: "c8be77cd-bc6d-4747-bf15-12e345a4b522",
  now: new Date("2026-12-22T00:00:00Z"),
});
const image: ImageInput = {
  bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
  mediaType: "image/jpeg",
  width: 800,
  height: 500,
};
const suggest = (json: HostSample["json"]) =>
  suggestAnnotations({ client: createClaudeHostClient({ json }), image, doc, intent: "設定" });

describe("アーティファクトの Claude クライアント（ADR-0019）", () => {
  it("FR-AI-06: 画像と、出力の JSON スキーマを含む指示を渡し、応答を検証して返す", async () => {
    const calls: Parameters<HostSample["json"]>[] = [];
    const result = await suggest(async (...args) => {
      calls.push(args);
      return { suggestions: [] };
    });
    expect(result).toEqual([]);
    const [input, options] = calls[0] ?? [];
    expect(input).toContain("設定");
    expect(input).toContain('"suggestions"');
    expect(options?.images[0]?.type).toBe("image/jpeg");
    expect(options?.images[0]?.size).toBe(4);
  });

  it("FR-AI-06: スキーマに合わない応答は使わない", async () => {
    await expect(suggest(async () => ({ suggestions: "x" }))).rejects.toMatchObject({
      kind: "invalid-output",
    } satisfies Partial<AiError>);
  });

  it.each([
    ["not_granted", "not-allowed"],
    ["images_unavailable", "not-allowed"],
    ["rate_limited", "rate-limit"],
    ["refused", "refusal"],
    ["invalid_json", "invalid-output"],
    ["upstream_error", "network"],
    ["something_new", "other"],
  ])("FR-AI-06: ホストの失敗 %s を %s として伝える", async (code, kind) => {
    await expect(
      suggest(() => Promise.reject({ code, message: "host detail" })),
    ).rejects.toMatchObject({ kind });
  });

  it("FR-AI-06: ホストに縮められない大きさに収め、元の座標に戻せる", () => {
    const fit = fitWithin(3000, 2000, 1568, HOST_MAX_PIXELS);
    expect(fit.width * fit.height).toBeLessThanOrEqual(HOST_MAX_PIXELS * 1.01);
    expect(fit.width * fit.scale).toBeCloseTo(3000, -1);
  });
});
