// アーティファクトだけの画面共有画像（FR-TEAM-01, 03, ADR-0019）。
// 置いた画像の一覧と、Google Drive の画像の出し入れを 1 つのダイアログにまとめる
import { useLocale } from "@harie/editor";
import { type ReactNode, type RefObject, useEffect, useState } from "react";
import type { HeaderAction } from "../Header";
import { Modal } from "../Modal";
import { useWebMessages, type WebMessages } from "../messages";
import type { WorkspaceHandle } from "../Workspace";
import { DriveError, type DriveFile, openDriveFile, saveToDrive, searchDrive } from "./drive";
import {
  deleteGuide,
  type Guide,
  type GuideRef,
  guideUrl,
  openGuide,
  saveGuide,
  watchGuides,
} from "./guides";
import {
  type HostAssets,
  type HostDb,
  type HostMcp,
  type HostUser,
  useHostCapability,
} from "./host";

/** 一覧が届かないときに、読み込み中のまま待たせない時間 */
const LOADING_LIMIT_MS = 10_000;

type OpenFile = (file: File, guide: GuideRef | null) => Promise<void>;

export type SharedImagesOptions = {
  current: GuideRef | null;
  onCurrentChange: (guide: GuideRef) => void;
  onOpen: OpenFile;
  /** 編集中の画像。開く前の画面では null */
  workspace: RefObject<WorkspaceHandle | null>;
};

type Guides = { list: Guide[] | null; unreachable: boolean };

function useGuides(db: HostDb | null): Guides {
  const [state, setState] = useState<Guides>({ list: null, unreachable: false });
  useEffect(() => {
    if (db === null) return;
    const unreachable = () => setState((s) => ({ ...s, unreachable: true }));
    const timer = setTimeout(unreachable, LOADING_LIMIT_MS);
    const stop = watchGuides(
      db,
      (list, confirmed) => {
        // 手元の控えが空でも、まだ何も置かれていないとは限らない
        if (!confirmed && list.length === 0) return;
        if (confirmed) clearTimeout(timer);
        setState((s) => ({ list, unreachable: confirmed ? false : s.unreachable }));
      },
      () => {
        clearTimeout(timer);
        unreachable();
      },
    );
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [db]);
  return state;
}

export function useSharedImages(options: SharedImagesOptions): {
  actions: HeaderAction[];
  dialog: ReactNode;
  /** コメントの一覧から選ばれた画像を開く。保存していない変更があるときは一覧を出すだけにする */
  reveal: (id: string) => void;
} {
  const m = useWebMessages().artifact;
  const db = useHostCapability("db");
  const assets = useHostCapability("assets");
  const mcp = useHostCapability("mcp");
  const user = useHostCapability("user");
  const guides = useGuides(db);
  const [open, setOpen] = useState(false);
  if (db === null && mcp === null) return { actions: [], dialog: null, reveal: () => {} };
  // 共有が使えず Drive だけのときは、共有できるように見せない
  const label = db === null ? "Google Drive" : m.images;
  return {
    actions: [{ icon: "images", label, onSelect: () => setOpen(true) }],
    reveal: (id) => {
      const guide = guides.list?.find((g) => g.id === id);
      if (guide === undefined) return;
      if (options.workspace.current?.isDirty() === true) {
        setOpen(true);
        return;
      }
      void openGuide(guide)
        .then((file) => options.onOpen(file, guide))
        .catch(() => setOpen(true));
    },
    dialog: (
      <Modal
        open={open}
        label={label}
        onClose={() => setOpen(false)}
        className="app-guide app-shared"
      >
        <SharedImages
          {...options}
          guides={guides}
          db={db}
          assets={assets}
          mcp={mcp}
          user={user}
          onClose={() => setOpen(false)}
        />
      </Modal>
    ),
  };
}

type Confirm = { text: string; ok: string; run: () => Promise<void> };

function SharedImages({
  current,
  onCurrentChange,
  onOpen,
  workspace,
  guides,
  db,
  assets,
  mcp,
  user,
  onClose,
}: SharedImagesOptions & {
  guides: Guides;
  db: HostDb | null;
  assets: HostAssets | null;
  mcp: HostMcp | null;
  user: HostUser | null;
  onClose: () => void;
}) {
  const m = useWebMessages().artifact;
  const names = useNames(user, guides.list);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const editing = workspace.current !== null;

  /** 1 つずつ実行し、結果（文）か失敗を下に出す */
  const run = async (task: () => Promise<string | null>, failed: (e: unknown) => string) => {
    setBusy(true);
    setMessage(null);
    setConfirm(null);
    try {
      const text = await task();
      if (text !== null) setMessage({ text, failed: false });
    } catch (e) {
      setMessage({ text: failed(e), failed: true });
    } finally {
      setBusy(false);
    }
  };

  const openWith = (
    load: () => Promise<File>,
    guide: GuideRef | null,
    failed: (e: unknown) => string,
  ) => {
    const start = () =>
      run(async () => {
        await onOpen(await load(), guide);
        onClose();
        return null;
      }, failed);
    if (workspace.current?.isDirty() === true) {
      setConfirm({ text: m.unsaved, ok: m.discard, run: start });
    } else void start();
  };

  const put = (to: { db: HostDb; assets: HostAssets }) =>
    run(
      async () => {
        let done = "";
        await workspace.current?.saveTo(async (saved) => {
          const result = await saveGuide(to, saved, current, await userId(user));
          onCurrentChange(result.ref);
          done = result.conflicted ? m.conflicted : m.putDone(saved.fileName);
        });
        return done;
      },
      () => m.putFailed,
    );

  const drive = mcp;
  const canPut = db !== null && assets !== null;
  return (
    <>
      {db !== null && (
        <section aria-label={m.imagesHeading}>
          <h2>{m.imagesHeading}</h2>
          <p className="harie-muted">{m.imagesNote}</p>
          {editing && canPut && <p>{m.imagesWarning}</p>}
          {editing && canPut && (
            <p>
              <button
                type="button"
                className="app-primary"
                disabled={busy}
                onClick={() => void put({ db, assets })}
              >
                {current === null ? m.put : m.update}
              </button>
            </p>
          )}
          {guides.unreachable && <p role="alert">{m.unreachable}</p>}
          {guides.list === null
            ? !guides.unreachable && <p className="harie-muted">{m.loading}</p>
            : guides.list.length === 0 && <p className="harie-muted">{m.empty}</p>}
          <ul className="app-shared-list">
            {guides.list?.map((g) => (
              <GuideItem
                key={g.id}
                guide={g}
                by={g.updatedBy === null ? "" : (names[g.updatedBy] ?? "")}
                disabled={busy}
                onOpen={() =>
                  openWith(
                    () => openGuide(g),
                    g,
                    () => m.openFailed,
                  )
                }
                {...(canPut && {
                  onRemove: () =>
                    setConfirm({
                      text: m.removeConfirm(g.name),
                      ok: m.removeOk,
                      run: () =>
                        run(
                          async () => {
                            await deleteGuide({ db, assets }, g);
                            return null;
                          },
                          () => m.removeFailed,
                        ),
                    }),
                })}
              />
            ))}
          </ul>
        </section>
      )}
      {drive !== null && (
        <DriveSection
          mcp={drive}
          busy={busy}
          run={run}
          onPick={(file) =>
            openWith(
              () => openDriveFile(drive, file),
              null,
              (e) => driveFailure(m, e),
            )
          }
          {...(editing && {
            onSave: () =>
              void run(
                async () => {
                  let name = "";
                  await workspace.current?.saveTo(async (saved) => {
                    await saveToDrive(drive, saved);
                    name = saved.fileName;
                  });
                  return m.driveSaved(name);
                },
                (e) => driveFailure(m, e),
              ),
          })}
        />
      )}
      {message !== null && <p role={message.failed ? "alert" : "status"}>{message.text}</p>}
      {confirm !== null && (
        <div className="app-shared-confirm" role="alert">
          <p>{confirm.text}</p>
          <p className="app-modal-actions">
            <button type="button" onClick={() => setConfirm(null)}>
              {m.cancel}
            </button>
            <button type="button" className="app-primary" onClick={() => void confirm.run()}>
              {confirm.ok}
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

function driveFailure(m: WebMessages["artifact"], e: unknown): string {
  if (e instanceof DriveError) return e.kind === "too-large" ? m.driveTooLarge : m.openFailed;
  return m.driveFailed;
}

/** 誰が置いたかが分からなくても、置くこと自体は続ける */
async function userId(user: HostUser | null): Promise<string | null> {
  try {
    return (await user?.id()) ?? null;
  } catch {
    return null;
  }
}

/** 更新した人の名前。保存するのは ID だけで、名前は見るたびにホストから受け取る */
function useNames(user: HostUser | null, guides: Guide[] | null): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({});
  const ids = [...new Set(guides?.flatMap((g) => g.updatedBy ?? []))].sort().join("\n");
  useEffect(() => {
    if (user === null || ids === "") return;
    let alive = true;
    user.profiles(ids.split("\n")).then(
      (profiles) => {
        if (!alive) return;
        setNames(Object.fromEntries(Object.entries(profiles).map(([id, p]) => [id, p.name])));
      },
      () => {
        // 名前が分からなくても、日付だけで一覧は使える
      },
    );
    return () => {
      alive = false;
    };
  }, [user, ids]);
  return names;
}

function GuideItem({
  guide,
  by,
  disabled,
  onOpen,
  onRemove,
}: {
  guide: Guide;
  by: string;
  disabled: boolean;
  onOpen: () => void;
  onRemove?: () => void;
}) {
  const m = useWebMessages().artifact;
  const locale = useLocale();
  const date = new Date(guide.updatedAt).toLocaleDateString(locale, { dateStyle: "medium" });
  return (
    <li>
      <button
        type="button"
        className="app-shared-open"
        aria-label={m.open(guide.name)}
        disabled={disabled}
        onClick={onOpen}
      >
        <img src={guideUrl(guide.asset)} alt="" loading="lazy" />
        <span className="app-shared-name">{guide.name}</span>
        <span className="harie-muted">{by === "" ? date : `${date} · ${by}`}</span>
      </button>
      {onRemove !== undefined && (
        <button
          type="button"
          className="app-shared-remove"
          aria-label={m.remove(guide.name)}
          title={m.remove(guide.name)}
          disabled={disabled}
          onClick={onRemove}
        >
          ×
        </button>
      )}
    </li>
  );
}

function DriveSection({
  mcp,
  busy,
  run,
  onPick,
  onSave,
}: {
  mcp: HostMcp;
  busy: boolean;
  run: (task: () => Promise<string | null>, failed: (e: unknown) => string) => Promise<void>;
  onPick: (file: DriveFile) => void;
  onSave?: () => void;
}) {
  const m = useWebMessages().artifact;
  const [text, setText] = useState("");
  const [files, setFiles] = useState<DriveFile[]>([]);
  return (
    <section className="app-guide-section" aria-label="Google Drive">
      <h2>Google Drive</h2>
      <form
        className="app-shared-search"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            async () => {
              const found = await searchDrive(mcp, text);
              setFiles(found);
              return found.length === 0 ? m.driveNone : null;
            },
            (error) => driveFailure(m, error),
          );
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
        {onSave !== undefined && (
          <button type="button" disabled={busy} onClick={onSave}>
            {m.driveSave}
          </button>
        )}
      </form>
      <ul className="app-shared-files">
        {files.map((f) => (
          <li key={f.id}>
            <button type="button" disabled={busy} onClick={() => onPick(f)}>
              {f.title}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
