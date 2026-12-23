// 設定（ヘッダー右端、狭い画面では三点メニュー）。表示言語と、AI に関する設定（OpenRouter の接続か API キー）を持つ
import { LOCALE_NAMES, LOCALES, setLocale, useLocale } from "@harie/editor";
import { type ReactNode, useState } from "react";
import { storeCredential, useStoredCredential } from "./ai/api-key";
import { canConnectOpenRouter, connectOpenRouter } from "./ai/openrouter-auth";
import { inArtifact } from "./artifact/host";
import { Button } from "./components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu";
import { HeaderIcon } from "./Header";
import { Modal } from "./Modal";
import { useWebMessages } from "./messages";

/** API キーを作る画面（Anthropic Console） */
const KEYS_URL = "https://platform.claude.com/settings/keys";

/** 言語の名前は、その言語自身で書く（今の表示言語が読めない人でも選べるように） */
const LANGUAGES = LOCALES.map((locale) => ({ locale, name: LOCALE_NAMES[locale] }));

/** 設定のダイアログ。開くボタンはヘッダーが画面の幅に合わせて出す（ボタンか、三点メニューの項目） */
export function useSettingsDialog(): { open: () => void; dialog: ReactNode } {
  const m = useWebMessages();
  const [open, setOpen] = useState(false);
  return {
    open: () => setOpen(true),
    dialog: (
      <Modal
        open={open}
        label={m.settings.title}
        onClose={() => setOpen(false)}
        className="app-settings"
      >
        <LanguageSettings />
        {/* アーティファクトの中では見ている人の Claude を使うので、つなぐ設定は要らない（ADR-0019） */}
        {!inArtifact() && <AiSettings />}
        <p className="app-modal-actions">
          <button type="button" onClick={() => setOpen(false)}>
            {m.settings.close}
          </button>
        </p>
      </Modal>
    ),
  };
}

/** 表示言語はドロップダウンで選ぶ（言語が増えても欄の高さが変わらないように） */
function LanguageSettings() {
  const m = useWebMessages();
  const locale = useLocale();
  // メニューはダイアログ（最前面）の中に出す。body に出すとダイアログの下に隠れる
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const current = LANGUAGES.find((l) => l.locale === locale);
  return (
    <section ref={setContainer} className="app-settings-section" aria-label={m.settings.language}>
      <h2 id="app-settings-language">{m.settings.language}</h2>
      <p className="harie-muted">{m.settings.languageNote}</p>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            className="app-settings-language justify-between"
            aria-describedby="app-settings-language"
            lang={locale}
          >
            {current?.name ?? locale}
            <HeaderIcon icon="chevron" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          container={container}
          className="min-w-(--radix-dropdown-menu-trigger-width)"
        >
          <DropdownMenuRadioGroup
            value={locale}
            onValueChange={(v) => {
              const next = LOCALES.find((l) => l === v);
              if (next !== undefined) setLocale(next);
            }}
          >
            {LANGUAGES.map((l) => (
              <DropdownMenuRadioItem key={l.locale} value={l.locale} lang={l.locale}>
                {l.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </section>
  );
}

function AiSettings() {
  const m = useWebMessages();
  const credential = useStoredCredential();
  return (
    <section className="app-settings-section" aria-label={m.settings.ai}>
      <h2>{m.settings.ai}</h2>
      {credential === null ? (
        <>
          <p className="harie-muted">
            {canConnectOpenRouter() ? m.settings.aiNote : m.settings.aiNoteKeyOnly}
          </p>
          {canConnectOpenRouter() && <OpenRouterConnect />}
          <AnthropicKeyForm />
        </>
      ) : (
        <p className="app-settings-row">
          <span>
            {credential.provider === "openrouter"
              ? m.settings.openRouterConnected
              : m.settings.registered}
          </span>
          <button type="button" onClick={() => storeCredential(null)}>
            {credential.provider === "openrouter"
              ? m.settings.openRouterDisconnect
              : m.settings.remove}
          </button>
        </p>
      )}
    </section>
  );
}

/** OpenRouter の OAuth で接続する（ADR-0012）。許可は別のウィンドウで行い、終わるとこの画面が接続済みに変わる */
function OpenRouterConnect() {
  const m = useWebMessages();
  const [state, setState] = useState<"idle" | "waiting" | "blocked">("idle");
  return (
    <div className="app-settings-option">
      <h3>{m.settings.openRouterTitle}</h3>
      <p className="harie-muted">{m.settings.openRouterNote}</p>
      <button
        type="button"
        onClick={async () => setState((await connectOpenRouter()) ? "waiting" : "blocked")}
      >
        {m.settings.openRouterConnect}
      </button>
      {state !== "idle" && (
        <p className="harie-muted" role="status">
          {state === "waiting" ? m.settings.openRouterWaiting : m.settings.openRouterBlocked}
        </p>
      )}
    </div>
  );
}

function AnthropicKeyForm() {
  const m = useWebMessages();
  const [draft, setDraft] = useState("");
  return (
    <div className="app-settings-option">
      <h3>{m.settings.anthropicTitle}</h3>
      <ol className="app-settings-steps">
        {m.settings.keySteps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p className="app-settings-link">
        <a href={KEYS_URL} target="_blank" rel="noreferrer">
          {m.settings.keyLink}
        </a>
      </p>
      <p className="harie-muted">{m.settings.keyBilling}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const key = draft.trim();
          if (key === "") return;
          storeCredential({ provider: "anthropic", key });
          setDraft("");
        }}
      >
        <label>
          {m.settings.apiKey}
          <input
            type="password"
            autoComplete="off"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <button type="submit" disabled={draft.trim() === ""}>
          {m.settings.register}
        </button>
      </form>
    </div>
  );
}
