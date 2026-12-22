// Claude のアーティファクトとして動いているときのホストの機能（ADR-0019）。window.claude.use(name) で受け取る。
// アーティファクトの外（Web・拡張・デスクトップ）では claude がなく、どれも null になる
import type { HostSample } from "@harie/ai";
import { useEffect, useState } from "react";

export type HostDownloads = { save: (req: { filename: string; data: Blob }) => Promise<unknown> };

export type HostAssets = {
  upload: (blob: Blob) => Promise<{ id: string }>;
  delete: (id: string) => Promise<unknown>;
};

type DocSnapshot = { id: string; exists: boolean; data: () => unknown };
export type HostDb = {
  doc: (path: string) => {
    get: () => Promise<DocSnapshot>;
    set: (data: Record<string, unknown>) => Promise<void>;
    delete: () => Promise<void>;
  };
  collection: (path: string) => {
    onSnapshot: (
      next: (snap: { docs: DocSnapshot[]; metadata: { fromCache: boolean } }) => void,
      error?: (e: unknown) => void,
    ) => () => void;
  };
};

export type HostUser = {
  id: () => Promise<string | null>;
  profiles: (ids: readonly string[]) => Promise<Record<string, { name: string }>>;
};

export type HostMcp = {
  callTool: (
    server: string,
    tool: string,
    input: Record<string, unknown>,
    options?: { cache: false },
  ) => Promise<{ content?: unknown; payload?: unknown }>;
  listTools: () => Promise<{ servers: { server: string }[]; fileArgs?: boolean }>;
};

export type HostPoint = { x: number; y: number };
export type HostThread = { id: string; anchor: string };
export type HostAnchors = {
  compose: (anchor: string, at: HostPoint) => Promise<unknown>;
  placed: (map: Record<string, HostPoint>) => void;
  release: () => void;
};
export type HostComments = {
  customAnchors: (callbacks: {
    mode: (on: boolean) => void;
    threads: (list: HostThread[]) => void;
    reveal: (id: string) => void;
  }) => Promise<HostAnchors>;
};

type Capabilities = {
  downloads: HostDownloads;
  sample: HostSample;
  assets: HostAssets;
  db: HostDb;
  user: HostUser;
  mcp: HostMcp;
  comments: HostComments;
};

type Host = { use: (name: string) => Promise<unknown> };

function host(): Host | null {
  const claude = (globalThis as { claude?: Partial<Host> }).claude;
  return typeof claude?.use === "function" ? (claude as Host) : null;
}

/** アーティファクトの中か。開いている間に変わらない */
export function inArtifact(): boolean {
  return host() !== null;
}

/** ホストの機能を受け取る。使えない（宣言していない・見ている人に許可がない）ときは null */
export async function hostCapability<K extends keyof Capabilities>(
  name: K,
): Promise<Capabilities[K] | null> {
  try {
    return ((await host()?.use(name)) ?? null) as Capabilities[K] | null;
  } catch {
    return null;
  }
}

/** 描画で使う版。受け取るまでと、使えないときは null */
export function useHostCapability<K extends keyof Capabilities>(name: K): Capabilities[K] | null {
  // 機能は関数のことがある（sample）ので、setState に関数と取り違えられないよう包む
  const [held, setHeld] = useState<{ value: Capabilities[K] | null }>({ value: null });
  useEffect(() => {
    let alive = true;
    void hostCapability(name).then((value) => {
      if (alive) setHeld({ value });
    });
    return () => {
      alive = false;
    };
  }, [name]);
  return held.value;
}

/** ホストの失敗の種類（Error ではなく { code, message } で届く） */
export function hostErrorCode(e: unknown): string | null {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
}
