/**
 * ScreenCaptureManager — periodic screen capture and window context awareness.
 *
 * Provides the desktop pet with awareness of what the user is working on:
 * active window title, application name, coding-app detection, and
 * which file the user appears to be editing (extracted from window title).
 *
 * Uses Tauri's window API where available. Falls back to browser APIs
 * (document visibility, focus events) in non-Tauri contexts.
 *
 * ## Screenshot integration (future)
 *
 * Tauri 2 does not ship a built-in screenshot plugin. When one is added,
 * replace `capture()` body:
 *
 * ```ts
 * import { invoke } from "@tauri-apps/api/core";
 * const b64 = await invoke<string>("plugin:screenshot|capture", { format: "jpeg" });
 * return b64;
 * ```
 *
 * Until then `capture()` returns `null`.
 */

export interface WindowContext {
  /** Active window title, or `null` if unavailable. */
  title: string | null;
  /** Application name derived from the active window. */
  appName: string | null;
  /** Whether the active window is a known coding/development application. */
  isCodingApp: boolean;
  /** Timestamp (ms, `Date.now()`) of the last context update. */
  lastUpdate: number;
  /** File being edited, extracted from the window title (if detectable). */
  editingFile: string | null;
}

export interface ActiveWindowInfo {
  title: string | null;
  appName: string | null;
}

const CODING_APP_PATTERNS: readonly { pattern: RegExp; name: string }[] = [
  { pattern: /Visual Studio Code/i, name: "VS Code" },
  { pattern: /Code - Insiders/i, name: "VS Code Insiders" },
  { pattern: /\bCursor\b/i, name: "Cursor" },
  { pattern: /\bWindsurf\b/i, name: "Windsurf" },
  { pattern: /\bZed\b/i, name: "Zed" },
  { pattern: /\bTrae\b/i, name: "Trae" },
  { pattern: /\bCodeBuddy\b/i, name: "CodeBuddy" },
  { pattern: /IntelliJ IDEA/i, name: "IntelliJ IDEA" },
  { pattern: /\bWebStorm\b/i, name: "WebStorm" },
  { pattern: /\bPyCharm\b/i, name: "PyCharm" },
  { pattern: /\bGoLand\b/i, name: "GoLand" },
  { pattern: /\bCLion\b/i, name: "CLion" },
  { pattern: /\bRider\b/i, name: "Rider" },
  { pattern: /\bPhpStorm\b/i, name: "PhpStorm" },
  { pattern: /\bRubyMine\b/i, name: "RubyMine" },
  { pattern: /\bDataGrip\b/i, name: "DataGrip" },
  { pattern: /\bDataSpell\b/i, name: "DataSpell" },
  { pattern: /\bAndroid Studio\b/i, name: "Android Studio" },
  { pattern: /Sublime Text/i, name: "Sublime Text" },
  { pattern: /\bXcode\b/i, name: "Xcode" },
  { pattern: /\bNeovide\b/i, name: "Neovide" },
  { pattern: /\bFleet\b/i, name: "Fleet" },
  { pattern: /\bAtom\b/i, name: "Atom" },
  { pattern: /\bNotepad\+\+\b/i, name: "Notepad++" },
  { pattern: /\bBBEdit\b/i, name: "BBEdit" },
  { pattern: /\bTextMate\b/i, name: "TextMate" },
  { pattern: /\bNova\b/i, name: "Nova" },
  { pattern: /\bCotEditor\b/i, name: "CotEditor" },

  { pattern: /\bTerminal\b(?!\.app)/i, name: "Terminal" },
  { pattern: /\biTerm2?\b/i, name: "iTerm" },
  { pattern: /\bWarp\b/i, name: "Warp" },
  { pattern: /\bKitty\b/i, name: "Kitty" },
  { pattern: /\bAlacritty\b/i, name: "Alacritty" },
  { pattern: /\bWezTerm\b/i, name: "WezTerm" },
  { pattern: /\bHyper\b(?:\.app)?$/i, name: "Hyper" },
  { pattern: /\bGhostty\b/i, name: "Ghostty" },
  { pattern: /\bWindows Terminal\b/i, name: "Windows Terminal" },
  { pattern: /\bConEmu\b/i, name: "ConEmu" },

  { pattern: /\bneovim\b/i, name: "Neovim" },
  { pattern: /\bVim\b(?:\s|$)/i, name: "Vim" },
  { pattern: /\bEmacs\b/i, name: "Emacs" },
  { pattern: /\bhelix\b/i, name: "Helix" },
  { pattern: /\bnano\b/i, name: "Nano" },

  { pattern: /\bGitHub\s+Desktop\b/i, name: "GitHub Desktop" },
  { pattern: /\bSourcetree\b/i, name: "Sourcetree" },
  { pattern: /\bGitKraken\b/i, name: "GitKraken" },
  { pattern: /\bGitUp\b/i, name: "GitUp" },
  { pattern: /\bPostman\b/i, name: "Postman" },
  { pattern: /\bInsomnia\b/i, name: "Insomnia" },
  { pattern: /\bDocker\s+Desktop\b/i, name: "Docker Desktop" },
  { pattern: /\bDBeaver\b/i, name: "DBeaver" },
  { pattern: /\bTablePlus\b/i, name: "TablePlus" },
  { pattern: /\bSequel\s+(?:Ace|Pro)\b/i, name: "Sequel Ace/Pro" },
  { pattern: /\bpgAdmin\b/i, name: "pgAdmin" },
  { pattern: /\bMongoDB\s+Compass\b/i, name: "MongoDB Compass" },
  { pattern: /\bRedisInsight\b/i, name: "RedisInsight" },

  { pattern: /\bFigma\b/i, name: "Figma" },
  { pattern: /\bSlack\b/i, name: "Slack" },
  { pattern: /\bDiscord\b/i, name: "Discord" },
];

const CODE_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".ts", ".tsx", ".mts", ".cts",
  ".js", ".jsx", ".mjs", ".cjs",
  ".py", ".pyw", ".pyx", ".pyi",
  ".rs", ".rlib",
  ".go",
  ".java", ".kt", ".kts",
  ".c", ".cpp", ".cc", ".cxx", ".c++",
  ".h", ".hpp", ".hxx", ".h++",
  ".cs", ".fs", ".vb",
  ".rb", ".rake", ".gemspec",
  ".php", ".phtml", ".phps",
  ".swift",
  ".scala",
  ".lua",
  ".r", ".R", ".Rmd",
  ".sh", ".bash", ".zsh", ".fish",
  ".sql", ".psql",
  ".html", ".htm", ".css", ".scss", ".sass", ".less",
  ".json", ".jsonc", ".yaml", ".yml", ".toml", ".xml", ".ini", ".cfg",
  ".md", ".mdx", ".rst", ".txt",
  ".svg",
  ".vue", ".svelte", ".astro",
  ".dart",
  ".ex", ".exs", ".eex", ".heex",
  ".elm",
  ".hs", ".lhs",
  ".clj", ".cljs", ".cljc", ".edn",
  ".erl", ".hrl",
  ".zig",
  ".nim",
  ".nix",
  ".tf", ".tfvars",
  ".dockerfile",
  ".graphql", ".gql",
  ".proto",
  ".cmake", "CMakeLists.txt", "Makefile", "Justfile",
]);

function detectAppFromTitle(title: string): { appName: string | null; isCodingApp: boolean } {
  for (const { pattern, name } of CODING_APP_PATTERNS) {
    if (pattern.test(title)) {
      return { appName: name, isCodingApp: true };
    }
  }
  return { appName: null, isCodingApp: false };
}

function looksLikeFilePath(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.includes(".")) return false;

  if (/^(https?:\/\/|www\.|v?\d+\.\d+\.\d+)/i.test(trimmed)) return false;

  const lower = trimmed.toLowerCase();
  for (const ext of CODE_FILE_EXTENSIONS) {
    if (lower.endsWith(ext.toLowerCase())) return true;
  }

  if (/[\/\\]/.test(trimmed) && /\.[a-z]{1,8}$/i.test(trimmed)) return true;

  return false;
}

/**
 * Extract the file being edited from a window title.
 *
 * Handles common editor title formats:
 * - VS Code / Cursor / Windsurf / Zed / Trae:
 *   `"filename.ts — ProjectName - EditorName"`
 * - JetBrains (IntelliJ, WebStorm, PyCharm, …):
 *   `"ProjectName – [filename.ts] – IntelliJ IDEA"`
 * - Xcode: `"filename.swift — ProjectName"`
 * - Sublime Text: `"filename.rb — ~/Projects/foo (Sublime Text)"`
 *
 * Returns `null` when no file-like segment can be identified.
 */
export function extractEditingFile(title: string): string | null {
  if (!title) return null;

  const bracketMatch = title.match(/\[([^\]]+)\]/);
  if (bracketMatch) {
    const candidate = bracketMatch[1].trim();
    if (looksLikeFilePath(candidate)) return candidate;
  }

  const segments = title.split(/\s[—–-]\s/);

  if (segments.length >= 2) {
    const first = segments[0].trim();
    if (looksLikeFilePath(first)) return first;
  }

  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i].trim();
    if (looksLikeFilePath(seg)) return seg;
  }

  return null;
}

export class ScreenCaptureManager {
  private intervalHandle: ReturnType<typeof setInterval> | null = null;
  private intervalMs: number;
  private context: WindowContext;
  private destroyed = false;

  /** Callback invoked whenever the window context changes. */
  public onContextChange: ((ctx: WindowContext) => void) | null = null;

  constructor(intervalMs: number = 10000) {
    this.intervalMs = Math.max(1000, intervalMs);
    this.context = {
      title: null,
      appName: null,
      isCodingApp: false,
      lastUpdate: 0,
      editingFile: null,
    };
  }

  start(intervalMs?: number): void {
    if (intervalMs !== undefined) {
      this.intervalMs = Math.max(1000, intervalMs);
    }

    if (this.intervalHandle) return;

    this.destroyed = false;
    console.log(`[ScreenCapture] Starting (interval: ${this.intervalMs}ms)`);

    void this.tick();

    this.intervalHandle = setInterval(() => {
      void this.tick();
    }, this.intervalMs);

    this.setupFocusListener();
  }

  stop(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }

    this.destroyed = true;
    console.log("[ScreenCapture] Stopped");
  }

  async capture(): Promise<string | null> {
    return null;
  }

  getActiveContext(): WindowContext {
    return { ...this.context };
  }

  async refresh(): Promise<WindowContext> {
    await this.tick();
    return this.getActiveContext();
  }

  private async tick(): Promise<void> {
    if (this.destroyed) return;

    const prevJson = JSON.stringify(this.context);
    const now = Date.now();

    const windowInfo = await this.getActiveWindowInfo();

    const newContext: WindowContext = {
      title: windowInfo.title,
      appName: null,
      isCodingApp: false,
      lastUpdate: now,
      editingFile: null,
    };

    if (windowInfo.title) {
      const { appName, isCodingApp } = detectAppFromTitle(windowInfo.title);
      newContext.appName = appName;
      newContext.isCodingApp = isCodingApp;

      if (isCodingApp) {
        newContext.editingFile = extractEditingFile(windowInfo.title);
      }
    }

    if (windowInfo.appName && !newContext.appName) {
      const { appName, isCodingApp } = detectAppFromTitle(windowInfo.appName);
      newContext.appName = appName || windowInfo.appName;
      newContext.isCodingApp = isCodingApp;
    }

    if (JSON.stringify(newContext) !== prevJson) {
      this.context = newContext;
      this.onContextChange?.(this.getActiveContext());
    }
  }

  private async getActiveWindowInfo(): Promise<ActiveWindowInfo> {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const info = await invoke<{ title?: string; app_name?: string }>(
        "get_active_window_info",
      ).catch(() => null);

      if (info && (info.title || info.app_name)) {
        return {
          title: info.title ?? null,
          appName: info.app_name ?? null,
        };
      }
    } catch {
    }

    if (typeof document !== "undefined") {
      if (document.hasFocus()) {
        return { title: document.title || null, appName: null };
      }

      if (document.visibilityState === "hidden" || document.hidden) {
        return { title: null, appName: null };
      }
    }

    return { title: null, appName: null };
  }

  private setupFocusListener(): void {
    try {
      import("@tauri-apps/api/window")
        .then(({ getCurrentWindow }) => {
          if (this.destroyed) return;

          const win = getCurrentWindow();
          void win.onFocusChanged(({ payload: focused }) => {
            if (focused) {
              void this.tick();
            }
          });
        })
        .catch(() => {});
    } catch {
    }
  }
}

/** Singleton — import and use across the engine. */
export const screenCapture = new ScreenCaptureManager();
