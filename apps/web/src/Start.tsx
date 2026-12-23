// 画像を開く前の画面と、画像の取り込み（ファイルを選ぶ・ドラッグ＆ドロップ・貼り付け）。Web と Chrome 拡張の空のエディタで共通
import {
  EDITOR_MESSAGES,
  formatShortcut,
  getLocale,
  isMacPlatform,
  matchesShortcut,
  useLocale,
} from "@harie/editor";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useAiCredential } from "./ai/api-key";
import { inArtifact } from "./artifact/host";
import { canReadClipboard, canReadClipboardSilently, readClipboardImage } from "./clipboard-image";
import { Button } from "./components/ui/button";
import { IMAGE_ACCEPT, IMAGE_ACCEPT_ATTR } from "./import-image";
import { EXTENSION_STORE_URL, siteUrl } from "./links";
import { useWebMessages, webMessages } from "./messages";

type PickerWindow = Window & {
  showOpenFilePicker?: (options?: object) => Promise<FileSystemFileHandle[]>;
};

function imageTypes() {
  return [
    {
      description: webMessages().open.imageFiles,
      accept: IMAGE_ACCEPT,
    },
  ];
}

/** 取り込んだファイル。ファイルを選んだときだけ、上書き保存に使えるハンドルが付く（File System Access API があるとき） */
export type OnImageFile = (file: File, handle: FileSystemFileHandle | null) => void;

/**
 * ドラッグ＆ドロップと貼り付けで画像を取り込む（FR-CAP-05）。`pick` はファイルを選ぶ画面を出す。
 * `input` は隠したファイル入力（File System Access API がない環境で使う）なので、画面のどこかに置く
 */
export function useImageIntake(onFile: OnImageFile): {
  pick: () => Promise<void>;
  input: ReactNode;
} {
  const m = useWebMessages();
  const ref = useRef<HTMLInputElement>(null);
  const latest = useRef(onFile);
  latest.current = onFile;

  useEffect(() => {
    const onDragOver = (e: DragEvent) => e.preventDefault();
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer?.files[0];
      if (file !== undefined) latest.current(file, null);
    };
    const onPaste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (file === undefined) return;
      e.preventDefault();
      latest.current(new File([file], file.name || "clipboard.png", { type: file.type }), null);
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("paste", onPaste);
    };
  }, []);

  const pick = useCallback(async () => {
    const w = window as PickerWindow;
    // アーティファクト（別オリジンの iframe）ではファイル選択画面を出せないので、<input type="file"> を使う
    if (w.showOpenFilePicker === undefined || inArtifact()) {
      ref.current?.click();
      return;
    }
    try {
      const [h] = await w.showOpenFilePicker({ types: imageTypes() });
      if (h !== undefined) latest.current(await h.getFile(), h);
    } catch {
      // 選択をやめた
    }
  }, []);

  const input = (
    <input
      ref={ref}
      type="file"
      accept={IMAGE_ACCEPT_ATTR}
      aria-label={m.open.fileInput}
      hidden
      onChange={(e) => {
        const file = e.target.files?.[0];
        if (file !== undefined) latest.current(file, null);
        e.target.value = "";
      }}
    />
  );
  return { pick, input };
}

/**
 * 画像を開く前の画面で、Ctrl / ⌘ + O でファイルを選ぶ（FR-EDIT-12）。
 * 画像を開いた後は Workspace が同じキーを受け持つ（保存していない変更の確認を挟む）ので、`enabled` で切り替える
 */
export function useOpenShortcut(pick: () => unknown, enabled = true): void {
  const latest = useRef(pick);
  latest.current = pick;
  useEffect(() => {
    if (!enabled) return;
    const mac = isMacPlatform();
    const onKey = (e: KeyboardEvent) => {
      if (!matchesShortcut(e, "open", mac)) return;
      e.preventDefault();
      void latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

/** 「画像を開く」ボタンの title（ショートカットを添える） */
export function openButtonTitle(label: string): string {
  return EDITOR_MESSAGES[getLocale()].withKey(label, formatShortcut("open", isMacPlatform()));
}

/** 画像を開く前の画面の「クリップボードの画像を開く」（FR-CAP-13）。useClipboardImage が返す */
export type ClipboardIntake = {
  /** 画面に戻ったときに見つけたクリップボードの画像（確認なしで読めるときだけ。なければ null） */
  found: File | null;
  /** 押したときに読む。画像がなければ `empty` を true にする */
  open: () => Promise<void>;
  empty: boolean;
};

/**
 * クリップボードの画像を開く（FR-CAP-13）。読み取りを許可済みなら、画面を開いたときと画面に戻ったときに
 * クリップボードを見て、画像があれば `found` に入れる（ボタンに縮小画像を添える）。許可前やほかのブラウザは、
 * ボタンを押したときだけ読む（そこで許可を求められる）。`enabled` が false の間（画像を開いた後）は読まない。
 * 読み取りの API がない環境では null を返し、ボタンを出さない
 */
export function useClipboardImage(onFile: OnImageFile, enabled = true): ClipboardIntake | null {
  const latest = useRef(onFile);
  latest.current = onFile;
  const [found, setFound] = useState<File | null>(null);
  const [empty, setEmpty] = useState(false);
  // アーティファクトの中では、ページからクリップボードを読めない（貼り付けは使える）
  const supported = canReadClipboard() && !inArtifact();

  useEffect(() => {
    if (!enabled || !supported) return;
    let alive = true;
    const look = async () => {
      if (document.visibilityState !== "visible" || !(await canReadClipboardSilently())) return;
      try {
        const file = await readClipboardImage();
        if (alive) setFound(file);
      } catch {
        // フォーカスが外れた・拒否された。見つからなかったことにする
      }
    };
    void look();
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      alive = false;
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [enabled, supported]);

  const open = useCallback(async () => {
    setEmpty(false);
    let file: File | null = null;
    try {
      file = await readClipboardImage();
    } catch {
      // 許可しなかった。画像がないときと同じ案内を出す
    }
    if (file === null) {
      setFound(null);
      setEmpty(true);
      return;
    }
    latest.current(file, null);
  }, []);

  if (!supported) return null;
  return { found, open, empty };
}

function ClipboardButton({ clipboard }: { clipboard: ClipboardIntake }) {
  const m = useWebMessages();
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (clipboard.found === null) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(clipboard.found);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [clipboard.found]);

  return (
    <div className="app-clipboard">
      {preview !== null && (
        <img className="app-clipboard-preview" src={preview} alt={m.open.clipboardPreview} />
      )}
      <Button
        variant={preview !== null ? "default" : "outline"}
        onClick={() => void clipboard.open()}
      >
        {m.open.clipboardButton}
      </Button>
      {clipboard.empty && (
        <p className="harie-muted" role="status">
          {m.open.clipboardEmpty}
        </p>
      )}
      {isMacPlatform() && <p className="harie-muted">{m.open.clipboardMacTip}</p>}
    </div>
  );
}

/** アーティファクトで初めて Harie を知った人に、サイトと Chrome 拡張を案内する（NFR-PLAT-07） */
function ArtifactLinks() {
  const m = useWebMessages().artifact;
  const locale = useLocale();
  return (
    <p className="app-start-links">
      <a href={siteUrl(locale)} target="_blank" rel="noreferrer">
        {m.site}
      </a>
      <a href={EXTENSION_STORE_URL} target="_blank" rel="noreferrer">
        {m.extension}
      </a>
    </p>
  );
}

/**
 * 画像を開く前の案内（ドロップ・貼り付けの説明）。`integrations` は Web だけで出す（拡張には「連携」がない）。
 * `clipboard` を渡すと「クリップボードの画像を開く」を出す（FR-CAP-13）
 */
export function StartHint({
  integrations = true,
  clipboard = null,
}: {
  integrations?: boolean;
  clipboard?: ClipboardIntake | null;
}) {
  const m = useWebMessages();
  const ai = useAiCredential() !== null;
  return (
    <div className="app-drop">
      <p>{m.open.dropHint(formatShortcut("paste", isMacPlatform()))}</p>
      {clipboard !== null && <ClipboardButton clipboard={clipboard} />}
      {inArtifact() ? (
        <>
          {ai && <p>{m.artifact.hintAi}</p>}
          <p className="harie-muted">{m.artifact.hint}</p>
          <ArtifactLinks />
        </>
      ) : (
        <>
          <p className="harie-muted">{m.open.formats}</p>
          {integrations && <p className="harie-muted">{m.open.integrations}</p>}
        </>
      )}
    </div>
  );
}
