/**
 * Interaction Handler — pointer-based drag, click, touch, hover detection.
 *
 * Adapted from repos/live2dpet/desktop-pet.html hit-detection + drag system.
 * Uses screenX/screenY for drag offsets to avoid jitter when the canvas
 * host (e.g. an Electron BrowserWindow) is being repositioned during drag.
 *
 * Hit areas are proportional canvas-relative zones:
 *   - top 25%  → "head"
 *   - 25%-70%  → "body"
 *   - bottom   → "feet"
 *
 * Gesture classification on pointerup (when movement never crossed the
 * drag threshold):
 *   - elapsed < CLICK_MS  && movement < DRAG_THRESHOLD → click/poke
 *   - elapsed ≥ CLICK_MS  && movement < DRAG_THRESHOLD → touch/long-press
 *   - movement ≥ DRAG_THRESHOLD                       → drag
 */

export const DRAG_THRESHOLD = 8;
export const CLICK_MS = 300;

export type HitArea = "head" | "body" | "feet";

export interface InteractionCallbacks {
  /** Fires once when pointer-move first crosses DRAG_THRESHOLD. */
  onDragStart?: (x: number, y: number) => void;
  /** Fires each frame the pointer moves while dragging.
   *  dx/dy are relative to the initial pointer-down position. */
  onDragMove?: (dx: number, dy: number, x: number, y: number) => void;
  /** Fires on pointerup/pointercancel after a drag gesture. */
  onDragEnd?: () => void;
  /** Short tap with no significant movement. */
  onClick?: (area: HitArea) => void;
  /** Long press or hover-hold with no significant movement. */
  onTouch?: (area: HitArea) => void;
  /** Canvas cursor enters/leaves. */
  onHoverChange?: (hovering: boolean) => void;
  /** Right-click / contextmenu (default prevented). */
  onContextMenu?: (x: number, y: number) => void;
  /** Double-click (two rapid clicks within 400ms, same ~20px area). */
  onDoubleClick?: () => void;
}

export class InteractionHandler {
  private canvas: HTMLCanvasElement | null = null;
  private callbacks: InteractionCallbacks | null = null;
  private destroyed = false;

  // pointer-down state (screen coords to avoid window-move jitter)
  private downScreenX = 0;
  private downScreenY = 0;
  private downClientX = 0;
  private downClientY = 0;
  private downTime = 0;
  private isDragging = false;

  // double-click detection
  private lastClickTime = 0;
  private lastClickX = 0;
  private lastClickY = 0;
  private readonly doubleClickMs = 400;
  private clickTimeout: ReturnType<typeof setTimeout> | null = null;

  // bound handlers for clean add/remove matching
  private handlers: {
    pointerdown: (e: PointerEvent) => void;
    pointermove: (e: PointerEvent) => void;
    pointerup: (e: PointerEvent) => void;
    pointercancel: (e: PointerEvent) => void;
    contextmenu: (e: MouseEvent) => void;
    mouseenter: () => void;
    mouseleave: () => void;
  } | null = null;

  // ---- public API ---------------------------------------------------------

  init(canvas: HTMLCanvasElement, callbacks: InteractionCallbacks): void {
    this.destroy();

    this.canvas = canvas;
    this.callbacks = callbacks;
    this.destroyed = false;

    this.handlers = {
      pointerdown: this.onPointerDown.bind(this),
      pointermove: this.onPointerMove.bind(this),
      pointerup: this.onPointerUp.bind(this),
      pointercancel: this.onPointerCancel.bind(this),
      contextmenu: this.onContextMenu.bind(this),
      mouseenter: this.onMouseEnter.bind(this),
      mouseleave: this.onMouseLeave.bind(this),
    };

    canvas.addEventListener("pointerdown", this.handlers.pointerdown);
    canvas.addEventListener("pointermove", this.handlers.pointermove);
    canvas.addEventListener("pointerup", this.handlers.pointerup);
    canvas.addEventListener("pointercancel", this.handlers.pointercancel);
    canvas.addEventListener("contextmenu", this.handlers.contextmenu as EventListener);
    canvas.addEventListener("mouseenter", this.handlers.mouseenter);
    canvas.addEventListener("mouseleave", this.handlers.mouseleave);
  }

  destroy(): void {
    if (this.clickTimeout) {
      clearTimeout(this.clickTimeout);
      this.clickTimeout = null;
    }
    if (this.handlers && this.canvas) {
      const c = this.canvas;
      c.removeEventListener("pointerdown", this.handlers.pointerdown);
      c.removeEventListener("pointermove", this.handlers.pointermove);
      c.removeEventListener("pointerup", this.handlers.pointerup);
      c.removeEventListener("pointercancel", this.handlers.pointercancel);
      c.removeEventListener("contextmenu", this.handlers.contextmenu as EventListener);
      c.removeEventListener("mouseenter", this.handlers.mouseenter);
      c.removeEventListener("mouseleave", this.handlers.mouseleave);
    }

    try {
      this.canvas?.releasePointerCapture(1); // best-effort cleanup
    } catch {
      /* pointer may already be released */
    }

    this.destroyed = true;
    this.canvas = null;
    this.callbacks = null;
    this.handlers = null;
    this.isDragging = false;
    this.downTime = 0;
  }

  // ---- hit-area helpers ----------------------------------------------------

  private getHitArea(clientX: number, clientY: number): HitArea {
    if (!this.canvas) return "feet";

    const rect = this.canvas.getBoundingClientRect();
    const y = clientY - rect.top;
    const h = rect.height;

    if (h <= 0) return "body";

    if (y < 0.25 * h) return "head";
    if (y < 0.7 * h) return "body";
    return "feet";
  }

  // ---- pointer event handlers ----------------------------------------------

  private onPointerDown(e: PointerEvent): void {
    this.downScreenX = e.screenX;
    this.downScreenY = e.screenY;
    this.downClientX = e.clientX;
    this.downClientY = e.clientY;
    this.downTime = Date.now();
    this.isDragging = false;

    try {
      (e.target as HTMLElement)?.setPointerCapture?.(e.pointerId);
    } catch {
      /* capture not supported or element detached */
    }
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.downTime === 0) return;

    const dx = e.screenX - this.downScreenX;
    const dy = e.screenY - this.downScreenY;

    if (!this.isDragging && (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD)) {
      this.isDragging = true;
      this.callbacks?.onDragStart?.(this.downScreenX, this.downScreenY);
    }

    if (this.isDragging) {
      this.callbacks?.onDragMove?.(dx, dy, e.screenX, e.screenY);
    }
  }

  private onPointerUp(e: PointerEvent): void {
    const elapsed = Date.now() - this.downTime;
    const dx = Math.abs(e.screenX - this.downScreenX);
    const dy = Math.abs(e.screenY - this.downScreenY);

    this.downTime = 0;

    if (this.isDragging) {
      this.callbacks?.onDragEnd?.();
      this.isDragging = false;
      return;
    }

    const now = Date.now();
    const isDoubleClick =
      now - this.lastClickTime < this.doubleClickMs &&
      Math.abs(e.screenX - this.lastClickX) < 20 &&
      Math.abs(e.screenY - this.lastClickY) < 20;

    if (isDoubleClick) {
      if (this.clickTimeout) {
        clearTimeout(this.clickTimeout);
        this.clickTimeout = null;
      }
      this.callbacks?.onDoubleClick?.();
      this.lastClickTime = 0;
      this.isDragging = false;
      return;
    }

    this.lastClickTime = now;
    this.lastClickX = e.screenX;
    this.lastClickY = e.screenY;

    if (elapsed < CLICK_MS && dx < DRAG_THRESHOLD && dy < DRAG_THRESHOLD) {
      const area = this.getHitArea(this.downClientX, this.downClientY);
      if (this.clickTimeout) clearTimeout(this.clickTimeout);
      this.clickTimeout = setTimeout(() => {
        this.callbacks?.onClick?.(area);
        this.clickTimeout = null;
      }, this.doubleClickMs);
    } else if (elapsed >= CLICK_MS && dx < DRAG_THRESHOLD && dy < DRAG_THRESHOLD) {
      const area = this.getHitArea(this.downClientX, this.downClientY);
      this.callbacks?.onTouch?.(area);
    }

    this.isDragging = false;
  }

  private onPointerCancel(_e: PointerEvent): void {
    if (this.isDragging) {
      this.callbacks?.onDragEnd?.();
    }

    this.downTime = 0;
    this.isDragging = false;
  }

  // ---- context menu --------------------------------------------------------

  private onContextMenu(e: MouseEvent): void {
    // Let native browser context menu show for debugging (Inspect Element, etc.)
    this.callbacks?.onContextMenu?.(e.clientX, e.clientY);
  }

  // ---- hover ---------------------------------------------------------------

  private onMouseEnter(): void {
    this.callbacks?.onHoverChange?.(true);
  }

  private onMouseLeave(): void {
    this.callbacks?.onHoverChange?.(false);
  }
}

/** Singleton — import and use across the engine. */
export const interaction = new InteractionHandler();
