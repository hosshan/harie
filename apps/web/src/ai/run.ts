// AI の呼び出し。Claude API の SDK を含むので、AI を使うときにだけ読み込む（AiPanel から import() する）。
// 接続先は Anthropic（API キー）か OpenRouter（ADR-0012）、アーティファクトの中では見ている人の Claude（ADR-0019）
import {
  createAnthropicClient,
  createClaudeHostClient,
  createOpenRouterClient,
  type DomSnapshot,
  detectPii,
  HOST_MAX_PIXELS,
  type LlmClient,
  type PiiCandidate,
  type SuggestContext,
  type Suggestion,
  suggestAnnotations,
} from "@harie/ai";
import type { HarieDocument } from "@harie/model";
import type { AiCredential } from "./api-key";
import { prepareImage } from "./image";

type Base = { bytes: Uint8Array; mediaType: "image/jpeg" | "image/png" };

function client(credential: AiCredential): LlmClient {
  switch (credential.provider) {
    case "claude":
      return createClaudeHostClient(credential.sample);
    case "openrouter":
      return createOpenRouterClient({ apiKey: credential.key, appUrl: window.location.origin });
    case "anthropic":
      return createAnthropicClient({ apiKey: credential.key, browser: true });
  }
}

const maxPixels = (credential: AiCredential) =>
  credential.provider === "claude" ? HOST_MAX_PIXELS : undefined;

export async function runSuggest(
  credential: AiCredential,
  base: Base,
  doc: HarieDocument,
  request: { intent: string; context: readonly SuggestContext[] },
  language: string,
  dom?: DomSnapshot,
  scale = 1,
): Promise<Suggestion[]> {
  const image = await prepareImage(base, doc.canvas, maxPixels(credential));
  return suggestAnnotations({
    client: client(credential),
    image,
    doc,
    intent: request.intent,
    context: request.context,
    language,
    scale,
    ...(dom === undefined ? {} : { dom }),
  });
}

export async function runDetectPii(
  credential: AiCredential,
  base: Base,
  doc: HarieDocument,
  dom?: DomSnapshot,
): Promise<PiiCandidate[]> {
  const image = await prepareImage(base, doc.canvas, maxPixels(credential));
  return detectPii({
    client: client(credential),
    image,
    canvas: doc.canvas,
    ...(dom === undefined ? {} : { dom }),
  });
}
