import { runtime } from "../live2d/runtime";

interface ToolCardState {
  toolName: string;
  fileName?: string;
  status: "running" | "completed" | "error";
  progress?: string;
  diffSummary?: string;
  duration?: number;
}

const TOOL_ICONS: Record<string, string> = {
  read_file: "\uD83D\uDCD6",
  write_file: "\u270F\uFE0F",
  edit: "\u270F\uFE0F",
  bash: "\uD83D\uDCBB",
  shell: "\uD83D\uDCBB",
  grep: "\uD83D\uDD0D",
  glob: "\uD83D\uDD0D",
  web_search: "\uD83C\uDF10",
  web_fetch: "\uD83C\uDF10",
  task: "\uD83D\uDC65",
  todo_write: "\uD83D\uDCCB",
};

function getToolIcon(toolName: string): string {
  if (TOOL_ICONS[toolName]) return TOOL_ICONS[toolName];
  for (const [key, icon] of Object.entries(TOOL_ICONS)) {
    if (toolName.startsWith(key)) return icon;
  }
  return "\uD83D\uDD27";
}

function shortToolName(toolName: string): string {
  const spaceIdx = toolName.indexOf(" ");
  return spaceIdx > 0 ? toolName.slice(0, spaceIdx) : toolName;
}

class ToolCardManager {
  private container: HTMLDivElement;
  private currentCard: HTMLElement | null = null;
  private startTime: number = 0;
  private autoHideTimer: ReturnType<typeof setTimeout> | null = null;
  private currentStatus: "running" | "completed" | "error" = "running";
  private petBounds: { x: number; y: number; w: number; h: number } | null =
    null;

  constructor() {
    this.container = document.createElement("div");
    this.container.id = "aemeath-tool-cards";
    document.body.appendChild(this.container);
    this.injectStyles();
  }

  showTool(toolName: string, fileName?: string): void {
    this.clearAutoHide();
    this.removeCard();

    this.startTime = Date.now();
    this.currentStatus = "running";

    const card = document.createElement("div");
    card.className = "aemeath-tool-card aemeath-tool-card--running";

    const icon = getToolIcon(toolName);
    const shortName = shortToolName(toolName);

    const fileRow = fileName
      ? `<div class="aemeath-tool-card-row aemeath-tool-card-file">\uD83D\uDCC4 ${fileName}</div>`
      : "";

    card.innerHTML =
      `<div class="aemeath-tool-card-row aemeath-tool-card-header">` +
      `<span class="aemeath-tool-card-icon">${icon}</span>` +
      `<span class="aemeath-tool-card-name">Running: ${shortName}</span>` +
      `</div>` +
      fileRow +
      `<div class="aemeath-tool-card-row aemeath-tool-card-progress"></div>`;

    this.container.appendChild(card);
    this.currentCard = card;

    this.positionCard();

    requestAnimationFrame(() => {
      card.classList.add("aemeath-tool-card--visible");
    });
  }

  updateProgress(progress: string): void {
    if (!this.currentCard) return;

    const progressEl = this.currentCard.querySelector(
      ".aemeath-tool-card-progress"
    );
    if (!progressEl) return;

    const truncated =
      progress.length > 80 ? "\u2026" + progress.slice(-77) : progress;
    progressEl.textContent = truncated;

    this.positionCard();
  }

  showResult(summary: string, isError: boolean = false): void {
    if (!this.currentCard) return;

    this.currentStatus = isError ? "error" : "completed";

    const card = this.currentCard;
    const duration = Date.now() - this.startTime;

    card.classList.remove("aemeath-tool-card--running");
    card.classList.add(
      isError
        ? "aemeath-tool-card--error"
        : "aemeath-tool-card--completed"
    );

    const nameEl = card.querySelector(
      ".aemeath-tool-card-header .aemeath-tool-card-name"
    );
    if (nameEl) {
      nameEl.textContent = `Done: ${summary}`;
    }

    const progressEl = card.querySelector(".aemeath-tool-card-progress");
    if (progressEl) {
      const secs = (duration / 1000).toFixed(1);
      progressEl.textContent = `\u23F1 ${secs}s`;
    }

    this.positionCard();

    this.autoHideTimer = setTimeout(() => {
      this.hide();
    }, 3000);
  }

  showError(message: string): void {
    this.showResult(message, true);
  }

  showDiff(diffSummary: string): void {
    if (!this.currentCard) return;

    this.currentCard.dataset.diffSummary = diffSummary;

    const progressEl = this.currentCard.querySelector(
      ".aemeath-tool-card-progress"
    );
    if (progressEl) {
      progressEl.textContent = diffSummary;
    }
  }

  hide(immediate: boolean = false): void {
    if (!this.currentCard) return;

    this.clearAutoHide();

    const card = this.currentCard;

    if (immediate) {
      card.remove();
      this.currentCard = null;
      return;
    }

    card.classList.add("aemeath-tool-card--hiding");
    card.classList.remove("aemeath-tool-card--visible");

    const removeDelay = this.currentStatus === "running" ? 0 : 300;

    setTimeout(() => {
      if (card.parentNode) card.remove();
      if (this.currentCard === card) this.currentCard = null;
    }, removeDelay);
  }

  destroy(): void {
    this.clearAutoHide();
    this.removeCard();

    const style = document.getElementById("aemeath-tool-card-styles");
    if (style) style.remove();

    if (this.container.parentNode) {
      this.container.remove();
    }
  }

  setPetBounds(x: number, y: number, w: number, h: number): void {
    this.petBounds = { x, y, w, h };
    this.positionCard();
  }

  private removeCard(): void {
    if (this.currentCard) {
      this.currentCard.remove();
      this.currentCard = null;
    }
  }

  private clearAutoHide(): void {
    if (this.autoHideTimer) {
      clearTimeout(this.autoHideTimer);
      this.autoHideTimer = null;
    }
  }

  private positionCard(): void {
    if (!this.currentCard) return;

    let petX: number;
    let petY: number;
    let petW: number;
    let petH: number;

    if (this.petBounds) {
      ({ x: petX, y: petY, w: petW, h: petH } = this.petBounds);
    } else {
      const model = runtime.getModel();
      if (model) {
        const scaleX = model.scale?.x ?? 1;
        const scaleY = model.scale?.y ?? 1;
        petX = model.x;
        petY = model.y;
        petW = (model.width ?? 100) * scaleX;
        petH = (model.height ?? 200) * scaleY;
      } else {
        petX = window.innerWidth / 2;
        petY = window.innerHeight * 0.7;
        petW = 100;
        petH = 200;
      }
    }

    const cardRect = this.currentCard.getBoundingClientRect();
    const cardW = cardRect.width || 280;
    const cardH = cardRect.height || 60;

    const bubbleBottomY = petY - 10;
    const offsetFromBubble = 50;
    let cardX = petX + petW / 2 - cardW / 2;
    let cardY = bubbleBottomY + offsetFromBubble;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    cardX = Math.max(10, Math.min(vw - cardW - 10, cardX));
    cardY = Math.max(10, Math.min(vh - cardH - 10, cardY));

    this.currentCard.style.left = `${cardX}px`;
    this.currentCard.style.top = `${cardY}px`;
  }

  private injectStyles(): void {
    if (document.getElementById("aemeath-tool-card-styles")) return;

    const style = document.createElement("style");
    style.id = "aemeath-tool-card-styles";
    style.textContent = `
#aemeath-tool-cards {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 9998;
}

.aemeath-tool-card {
  position: absolute;
  background: rgba(30, 30, 30, 0.85);
  border-radius: 8px;
  padding: 10px 14px;
  color: #e0e0e0;
  font: 12px monospace;
  max-width: 280px;
  pointer-events: none;
  opacity: 0;
  transform: translateY(6px) scale(0.96);
  transition: opacity 0.2s ease, transform 0.2s ease;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
  white-space: nowrap;
}

.aemeath-tool-card--visible {
  opacity: 1;
  transform: translateY(0) scale(1);
}

.aemeath-tool-card--hiding {
  opacity: 0;
  transform: translateY(4px) scale(0.97);
  transition: opacity 0.3s ease, transform 0.3s ease;
}

.aemeath-tool-card--running {
  border-left: 3px solid #4fc3f7;
}

.aemeath-tool-card--completed {
  border-left: 3px solid #66bb6a;
}

.aemeath-tool-card--error {
  border-left: 3px solid #ef5350;
}

.aemeath-tool-card-row {
  margin-bottom: 3px;
  line-height: 1.4;
}

.aemeath-tool-card-row:last-child {
  margin-bottom: 0;
}

.aemeath-tool-card-header {
  display: flex;
  align-items: center;
  gap: 6px;
}

.aemeath-tool-card-icon {
  font-size: 14px;
  flex-shrink: 0;
}

.aemeath-tool-card-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aemeath-tool-card-file {
  color: #aaa;
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aemeath-tool-card-progress {
  color: #999;
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.aemeath-tool-card--error .aemeath-tool-card-progress {
  color: #ef5350;
}

.aemeath-tool-card--completed .aemeath-tool-card-progress {
  color: #66bb6a;
}
`;
    document.head.appendChild(style);
  }
}

export { ToolCardManager, type ToolCardState, getToolIcon };
export const toolCard = new ToolCardManager();
