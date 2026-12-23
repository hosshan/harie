// アーティファクトだけの画面「Google Drive」（FR-FILE-17, ADR-0019）。Drive の画像を開く・編集した画像を保存する
import { type ReactNode, type RefObject, useState } from "react";
import type { HeaderAction } from "../Header";
import { Modal } from "../Modal";
import { useWebMessages, type WebMessages } from "../messages";
import type { WorkspaceHandle } from "../Workspace";
import { DriveError, type DriveFile, openDriveFile, saveToDrive, searchDrive } from "./drive";
import { type HostMcp, useHostCapability } from "./host";

export type DriveOptions = {
  onOpen: (file: File) => Promise<void>;
  /** 編集中の画像。開く前の画面では null */
  workspace: RefObject<WorkspaceHandle | null>;
};

/** Google Drive コネクタを使えないときは、操作も画面も出さない */
export function useDrive(options: DriveOptions): { actions: HeaderAction[]; dialog: ReactNode } {
  const mcp = useHostCapability("mcp");
  const [open, setOpen] = useState(false);
  if (mcp === null) return { actions: [], dialog: null };
  const close = () => setOpen(false);
  return {
    actions: [{ icon: "images", label: "Google Drive", onSelect: () => setOpen(true) }],
    dialog: (
      <Modal open={open} label="Google Drive" onClose={close} className="app-guide">
        <DrivePanel {...options} mcp={mcp} onClose={close} />
      </Modal>
    ),
  };
}

function DrivePanel({
  onOpen,
  workspace,
  mcp,
  onClose,
}: DriveOptions & { mcp: HostMcp; onClose: () => void }) {
  const m = useWebMessages().artifact;
  const [text, setText] = useState("");
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  /** 保存していない変更を捨てて開くか、確かめている画像 */
  const [confirming, setConfirming] = useState<DriveFile | null>(null);

  /** 1 つずつ実行し、結果（文）か失敗を下に出す */
  const run = async (task: () => Promise<string | null>) => {
    setBusy(true);
    setMessage(null);
    setConfirming(null);
    try {
      const done = await task();
      if (done !== null) setMessage({ text: done, failed: false });
    } catch (e) {
      setMessage({ text: failure(m, e), failed: true });
    } finally {
      setBusy(false);
    }
  };

  const search = () =>
    run(async () => {
      const found = await searchDrive(mcp, text);
      setFiles(found);
      return found.length === 0 ? m.driveNone : null;
    });

  const openFile = (file: DriveFile) =>
    run(async () => {
      await onOpen(await openDriveFile(mcp, file));
      onClose();
      return null;
    });

  const save = () =>
    run(async () => {
      let name = "";
      await workspace.current?.saveTo(async (saved) => {
        await saveToDrive(mcp, saved);
        name = saved.fileName;
      });
      return m.driveSaved(name);
    });

  return (
    <>
      <h2>Google Drive</h2>
      <form
        className="app-drive-search"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <input
          type="search"
          aria-label={m.driveSearch}
          placeholder={m.driveSearch}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" disabled={busy}>
          {m.driveFind}
        </button>
        {workspace.current !== null && (
          <button type="button" disabled={busy} onClick={() => void save()}>
            {m.driveSave}
          </button>
        )}
      </form>
      <ul className="app-drive-files">
        {files.map((f) => (
          <li key={f.id}>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (workspace.current?.isDirty() === true) setConfirming(f);
                else void openFile(f);
              }}
            >
              {f.title}
            </button>
          </li>
        ))}
      </ul>
      {message !== null && <p role={message.failed ? "alert" : "status"}>{message.text}</p>}
      {confirming !== null && (
        <div className="app-drive-confirm" role="alert">
          <p>{m.unsaved}</p>
          <p className="app-modal-actions">
            <button type="button" onClick={() => setConfirming(null)}>
              {m.cancel}
            </button>
            <button type="button" className="app-primary" onClick={() => void openFile(confirming)}>
              {m.discard}
            </button>
          </p>
        </div>
      )}
      <p className="app-modal-actions">
        <button type="button" onClick={onClose}>
          {m.close}
        </button>
      </p>
    </>
  );
}

function failure(m: WebMessages["artifact"], e: unknown): string {
  if (e instanceof DriveError) return e.kind === "too-large" ? m.driveTooLarge : m.openFailed;
  return m.driveFailed;
}
