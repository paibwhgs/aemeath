export interface BubbleOptions {
  duration?: number;
  speed?: number;
  maxWidth?: number;
  maxChars?: number;
}

export interface PetBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface HistoryEntry {
  el: HTMLDivElement;
  fadingOut: boolean;
}

const DEFAULTS: Required<BubbleOptions> = {
  duration: 8000,
  speed: 40,
  maxWidth: 340,
  maxChars: 5000,
};

const CONTAINER_CLASS = "aemeath-bubble";
const CONTENT_CLASS = "aemeath-bubble-content";
const FADE_DURATION_MS = 300;
const HISTORY_MAX = 20;
const HISTORY_OFFSET_Y = 35;
const TYPEWRITER_THRESHOLD = 100;
const SCROLLABLE_MAX_HEIGHT = 280;

let stylesInjected = false;

function injectStyles(): void {
  if (stylesInjected || typeof document === "undefined") return;
  stylesInjected = true;

  const css = `
.${CONTAINER_CLASS} {
  position: absolute;
  z-index: 9999;
  pointer-events: none;
  opacity: 0;
  transition: opacity ${FADE_DURATION_MS / 1000}s ease-in-out,
              transform ${FADE_DURATION_MS / 1000}s ease-in-out;
  max-width: 340px;
}
.${CONTAINER_CLASS}.${CONTAINER_CLASS}--visible {
  opacity: 1;
}
.${CONTENT_CLASS} {
  background: rgba(40, 40, 40, 0.92);
  border-radius: 12px;
  padding: 8px 14px;
  color: #fff;
  font: 13px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  word-wrap: break-word;
  word-break: break-word;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  max-height: ${SCROLLABLE_MAX_HEIGHT}px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba(255,255,255,0.3) transparent;
}
.${CONTENT_CLASS}::-webkit-scrollbar {
  width: 5px;
  height: 5px;
}
.${CONTENT_CLASS}::-webkit-scrollbar-thumb {
  background: rgba(255,255,255,0.3);
  border-radius: 3px;
}
.${CONTENT_CLASS}::-webkit-scrollbar-track {
  background: transparent;
}
.${CONTENT_CLASS}::after {
  content: "";
  position: absolute;
  left: 50%;
  bottom: -8px;
  transform: translateX(-50%);
  width: 0;
  height: 0;
  border-left: 8px solid transparent;
  border-right: 8px solid transparent;
  border-top: 8px solid rgba(40, 40, 40, 0.92);
}
.${CONTENT_CLASS} b {
  font-weight: 700;
}
.${CONTENT_CLASS} i {
  font-style: italic;
}
.${CONTENT_CLASS} code {
  background: rgba(255, 255, 255, 0.15);
  border-radius: 3px;
  padding: 1px 4px;
  font-family: "SF Mono", "Fira Code", "Cascadia Code", monospace;
  font-size: 12px;
}
.${CONTENT_CLASS} pre {
  background: rgba(0, 0, 0, 0.35);
  border-radius: 5px;
  padding: 6px 10px;
  margin: 4px 0;
  overflow-x: auto;
  font-size: 11px;
  white-space: pre;
}
.${CONTENT_CLASS} pre code {
  background: none;
  padding: 0;
  font-size: inherit;
}
@keyframes aemeath-pulse {
  0%, 100% { opacity: 0.3; }
  50% { opacity: 1; }
}
.aemeath-loading-dots {
  animation: aemeath-pulse 1s ease-in-out infinite;
  font-size: 20px;
  letter-spacing: 5px;
  display: inline-block;
}
`;

  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function parseMarkdown(raw: string): string {
  let html = escapeHtml(raw);

  // Code blocks (```lang\n...```) — do before inline code
  html = html.replace(
    /```(\w*)\n([\s\S]*?)```/g,
    (_full: string, _lang: string, code: string) => {
      return `<pre><code>${code}</code></pre>`;
    },
  );

  // Inline code
  html = html.replace(/`([^`\n]+?)`/g, "<code>$1</code>");

  // Bold
  html = html.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

  // Italic (single asterisk, but not double-asterisk leftovers)
  html = html.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, "<i>$1</i>");

  // Line breaks
  html = html.replace(/\n/g, "<br>");

  return html;
}

function buildBubbleDom(petBounds: PetBounds, maxWidth: number): HTMLDivElement {
  injectStyles();

  const container = document.createElement("div");
  container.className = CONTAINER_CLASS;

  const content = document.createElement("div");
  content.className = CONTENT_CLASS;
  container.appendChild(content);

  positionContainer(container, petBounds, maxWidth);

  document.body.appendChild(container);
  return container;
}

function positionContainer(
  container: HTMLDivElement,
  _petBounds: PetBounds,
  maxWidth: number,
  _historyOffset: number = 0,
): void {
  container.style.left = "50%";
  container.style.top = "5px";
  container.style.transform = "translateX(-50%)";
  container.style.maxWidth = `${maxWidth}px`;
}

export class BubbleManager {
  private history: HistoryEntry[] = [];
  private historyMessages: string[] = [];
  private loadingEl: HTMLDivElement | null = null;
  private hideTimeout: ReturnType<typeof setTimeout> | null = null;
  private typewriterInterval: ReturnType<typeof setInterval> | null = null;
  private currentPetBounds: PetBounds = { x: 0, y: 0, width: 300, height: 320 };

  constructor() {
    injectStyles();
  }

  // ── Smart speed: short → typewriter, long → instant ──

  private shouldTypewriter(text: string): boolean {
    return text.length < TYPEWRITER_THRESHOLD;
  }

  private displayText(
    contentEl: HTMLElement,
    text: string,
    speed: number,
  ): void {
    if (this.shouldTypewriter(text)) {
      this.animateTypewriter(contentEl, parseMarkdown(text), speed);
    } else {
      // Instant: show all, fade in
      contentEl.innerHTML = parseMarkdown(text);
      const container = contentEl.parentElement as HTMLDivElement | null;
      if (container) {
        requestAnimationFrame(() => {
          container.classList.add(`${CONTAINER_CLASS}--visible`);
        });
      }
    }
  }

  // ── Public API ──

  showMessage(text: string, options?: BubbleOptions): void {
    const opts = { ...DEFAULTS, ...options };
    const html = parseMarkdown(text);

    this.stopTypewriter();

    // Build new bubble on top of history
    const maxWidth = opts.maxWidth;
    const container = buildBubbleDom(this.currentPetBounds, maxWidth);
    const contentEl = container.querySelector(`.${CONTENT_CLASS}`) as HTMLDivElement | null;
    if (!contentEl) return;

    // Push current history back
    this.addToHistory(container);

    // Store raw text for history panel
    this.historyMessages.push(text);
    if (this.historyMessages.length > 20) {
      this.historyMessages.shift();
    }

    // Animate visible
    requestAnimationFrame(() => {
      container.classList.add(`${CONTAINER_CLASS}--visible`);
    });

    // Display with smart speed
    if (this.shouldTypewriter(text)) {
      contentEl.innerHTML = "";
      this.animateTypewriter(contentEl, html, opts.speed);
    } else {
      contentEl.innerHTML = html;
    }

    // Auto-hide after duration
    if (opts.duration > 0) {
      this.hideTimeout = setTimeout(() => {
        this.removeFromHistory(container);
      }, opts.duration);
    }
  }

  hide(): void {
    // Fade out the most recent history entry
    if (this.history.length > 0) {
      const entry = this.history[0];
      this.removeFromHistory(entry.el);
    }
  }

  showHistoryPanel(): void {
    const existing = document.querySelector(".aemeath-history-panel");
    if (existing) { existing.remove(); return; }

    const panel = document.createElement("div");
    panel.className = "aemeath-history-panel";
    panel.style.cssText = `
      position: fixed; top: 10px; left: 5%; width: 90%; max-height: 70%;
      background: rgba(30,30,30,0.95); border-radius: 12px; padding: 12px;
      color: #e0e0e0; font: 12px/1.6 system-ui; z-index: 20000;
      overflow-y: auto; pointer-events: auto;
      box-shadow: 0 4px 20px rgba(0,0,0,0.4);
    `;

    const close = document.createElement("div");
    close.textContent = "\u2715";
    close.style.cssText = "position:sticky;top:0;text-align:right;cursor:pointer;font-size:16px;color:#999;padding:0 4px 8px;z-index:1";
    close.onclick = () => panel.remove();
    panel.appendChild(close);

    const msgs = [...this.historyMessages].reverse();
    if (msgs.length === 0) {
      const empty = document.createElement("div");
      empty.textContent = "\u6682\u65e0\u804a\u5929\u8bb0\u5f55";
      empty.style.cssText = "color:#666;text-align:center;padding:20px";
      panel.appendChild(empty);
    } else {
      msgs.forEach((msg, i) => {
        const div = document.createElement("div");
        div.style.cssText = `
          padding: 6px 8px; border-bottom: 1px solid rgba(255,255,255,0.06);
          opacity: ${1 - i * 0.03};
        `;
        div.innerHTML = parseMarkdown(msg);
        panel.appendChild(div);
      });
    }

    const bondDiv = document.createElement("div");
    bondDiv.style.cssText = `
      margin-top: 12px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.1);
      font-size: 11px; color: #999; text-align: center;
    `;

    const bondMeter = (window as any).__aemeath_bond || 0;
    const filled = Math.floor(bondMeter / 5);
    const bar = "█".repeat(filled) + "░".repeat(20 - filled);

    bondDiv.innerHTML = `❤️ 好感度: ${bar} ${bondMeter}/100`;
    panel.appendChild(bondDiv);

    document.body.appendChild(panel);

    setTimeout(() => {
      if (panel.parentElement) panel.remove();
    }, 10000);

    const closeOnClick = (e: MouseEvent) => {
      if (!panel.contains(e.target as Node)) {
        panel.remove();
        document.removeEventListener("click", closeOnClick);
      }
    };
    setTimeout(() => document.addEventListener("click", closeOnClick), 100);
  }

  // ── Loading state ──

  showLoading(): void {
    this.hideLoading();

    this.loadingEl = document.createElement("div");
    this.loadingEl.className = CONTAINER_CLASS;
    this.loadingEl.innerHTML = `<div class="${CONTENT_CLASS}" style="text-align:center">
      <span class="aemeath-loading-dots">...</span>
    </div>`;

    const left = this.currentPetBounds.x + this.currentPetBounds.width / 2;
    const top = this.currentPetBounds.y - 10;
    this.loadingEl.style.left = `${left}px`;
    this.loadingEl.style.top = `${top}px`;
    this.loadingEl.style.transform = "translate(-50%, -100%)";
    this.loadingEl.style.maxWidth = `${DEFAULTS.maxWidth}px`;

    document.body.appendChild(this.loadingEl);

    requestAnimationFrame(() => {
      this.loadingEl?.classList.add(`${CONTAINER_CLASS}--visible`);
    });
  }

  showResponse(text: string): void {
    this.hideLoading();
    this.showMessage(text);
  }

  hideLoading(): void {
    if (!this.loadingEl) return;

    const el = this.loadingEl;
    this.loadingEl = null;

    el.classList.remove(`${CONTAINER_CLASS}--visible`);
    setTimeout(() => {
      if (el.parentNode) {
        el.parentNode.removeChild(el);
      }
    }, FADE_DURATION_MS);
  }

  destroy(): void {
    this.stopTypewriter();
    this.clearAutoHide();
    this.hideLoading();

    for (const entry of this.history) {
      entry.el.remove();
    }
    this.history = [];
  }

  setPetBounds(bounds: PetBounds): void {
    this.currentPetBounds = { ...bounds };

    // Reposition history entries
    for (let i = 0; i < this.history.length; i++) {
      const offset = HISTORY_OFFSET_Y * i;
      positionContainer(
        this.history[i].el,
        this.currentPetBounds,
        DEFAULTS.maxWidth,
        offset,
      );
    }

    // Reposition loading if visible
    if (this.loadingEl) {
      const left = bounds.x + bounds.width / 2;
      const top = bounds.y - 10;
      this.loadingEl.style.left = `${left}px`;
      this.loadingEl.style.top = `${top}px`;
    }
  }

  // ── History management ──

  private addToHistory(el: HTMLDivElement): void {
    this.history.forEach((entry, i) => {
      entry.el.style.transform = `translateX(-50%)`;
      entry.el.style.top = `${5 + (i + 1) * HISTORY_OFFSET_Y}px`;
      entry.el.style.opacity = String(Math.max(0.08, 0.5 - i * 0.03));
    });

    this.history.unshift({ el, fadingOut: false });

    if (this.history.length > HISTORY_MAX) {
      const removed = this.history.pop()!;
      removed.el.style.opacity = "0";
      setTimeout(() => {
        if (removed.el.parentNode) {
          removed.el.parentNode.removeChild(removed.el);
        }
      }, 300);
    }
  }

  private removeFromHistory(el: HTMLDivElement): void {
    const idx = this.history.findIndex((e) => e.el === el);
    if (idx === -1) return;

    const [removed] = this.history.splice(idx, 1);
    removed.el.classList.remove(`${CONTAINER_CLASS}--visible`);
    setTimeout(() => {
      if (removed.el.parentNode) {
        removed.el.parentNode.removeChild(removed.el);
      }
    }, FADE_DURATION_MS);

    // Re-stack remaining
    for (let i = 0; i < this.history.length; i++) {
      this.history[i].el.style.transform = `translateX(-50%)`;
      this.history[i].el.style.top = `${5 + i * HISTORY_OFFSET_Y}px`;
      this.history[i].el.style.opacity = String(Math.max(0.08, 0.5 - i * 0.03));
    }
  }

  // ── Typewriter animation ──

  private animateTypewriter(element: HTMLElement, html: string, speed: number): void {
    const intervalMs = 1000 / speed;
    let position = 0;

    element.innerHTML = "";

    this.typewriterInterval = setInterval(() => {
      if (position >= html.length) {
        this.stopTypewriter();
        return;
      }

      position++;
      position = this.jumpPastTag(html, position);

      element.innerHTML = html.slice(0, position);
      element.scrollTop = element.scrollHeight;
    }, intervalMs);
  }

  private jumpPastTag(html: string, pos: number): number {
    if (pos < html.length && html[pos] === "<") {
      const close = html.indexOf(">", pos);
      if (close !== -1) {
        return close + 1;
      }
    }
    return pos;
  }

  // ── Cleanup ──

  private stopTypewriter(): void {
    if (this.typewriterInterval !== null) {
      clearInterval(this.typewriterInterval);
      this.typewriterInterval = null;
    }
  }

  private clearAutoHide(): void {
    if (this.hideTimeout !== null) {
      clearTimeout(this.hideTimeout);
      this.hideTimeout = null;
    }
  }
}
