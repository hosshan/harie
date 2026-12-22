// Claude のアーティファクトの中で使う LlmClient（ADR-0019）。ページを見ている人の Claude アカウントで呼ぶので、API キーは要らない。
// ホストの sample 機能（claude.use("sample")）だけに依存し、ホストの取得は呼び出し側が行う
import { AiError, type LlmClient, type LlmRequest } from "./llm";
import { jsonSchemaFor } from "./openrouter";

/** ホストの `sample` のうち使う部分 */
export type HostSample = {
  json: (
    input: string,
    options: { images: Blob[]; modelTier: "complex"; cache: false },
  ) => Promise<unknown>;
};

/**
 * ホストは約 1.2 メガピクセルを超える画像を縮めてから Claude に渡す。縮められると返ってくる座標がずれるため、
 * 呼び出し側でこの大きさに収めてから渡す
 */
export const HOST_MAX_PIXELS = 1_100_000;

export function createClaudeHostClient(sample: HostSample): LlmClient {
  return {
    model: "claude-host",
    async generate<T>(request: LlmRequest<T>): Promise<T> {
      let output: unknown;
      try {
        output = await sample.json(promptFor(request), {
          images: [
            new Blob([request.image.bytes as Uint8Array<ArrayBuffer>], {
              type: request.image.mediaType,
            }),
          ],
          // ほかの接続先と同じく、画像から位置を読み取れる上位のモデルを使う
          modelTier: "complex",
          cache: false,
        });
      } catch (e) {
        throw hostError(e);
      }
      // 外部入力なので、スキーマで検証してから使う（CLAUDE.md）
      const parsed = request.schema.safeParse(output);
      if (!parsed.success) throw new AiError("AI の応答の形式が違います", "invalid-output");
      return parsed.data;
    },
  };
}

/** ホストの呼び出しには system と構造化出力の指定がないので、1 つの文にまとめる */
function promptFor<T>(request: LlmRequest<T>): string {
  return `${request.system}\n\n${request.prompt}\n\n次の JSON スキーマに合う JSON の値だけを返してください。前後に文章を付けないでください。\n${JSON.stringify(jsonSchemaFor(request.schema))}`;
}

/** ホストの失敗は Error ではなく { code, message } で届く */
function hostError(e: unknown): AiError {
  const code = (e as { code?: unknown } | null)?.code;
  switch (code) {
    case "not_granted":
    case "sampling_disabled":
    case "not_declared":
    case "capability_disabled":
    case "capability_removed":
    case "images_unavailable":
    case "session_expired":
      return new AiError("Claude の利用が許可されていません", "not-allowed");
    case "rate_limited":
      return new AiError("利用の上限に達しました", "rate-limit");
    case "refused":
      return new AiError("この画像は AI で処理できませんでした", "refusal");
    case "invalid_json":
    case "empty_completion":
      return new AiError("AI の応答を読み取れませんでした", "invalid-output");
    case "upstream_error":
      return new AiError("Claude に接続できませんでした", "network");
    default:
      return new AiError("AI の呼び出しに失敗しました", "other");
  }
}
