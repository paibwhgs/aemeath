interface SpriteState {
  row: number;
  frameCount: number;
  fps: number;
  loop: boolean;
  onComplete?: string;
}

const CELL_W = 192;
const CELL_H = 208;

const STATE_MAP: Record<string, SpriteState> = {
  idle: { row: 0, frameCount: 6, fps: 6, loop: true },
  listening: { row: 6, frameCount: 6, fps: 4, loop: true },
  thinking: { row: 6, frameCount: 6, fps: 4, loop: true },
  working: { row: 7, frameCount: 6, fps: 8, loop: true },
  speaking: { row: 3, frameCount: 4, fps: 4, loop: true },
  attention: { row: 8, frameCount: 6, fps: 6, loop: true },
  sweeping: { row: 7, frameCount: 6, fps: 8, loop: true },
  error: {
    row: 5,
    frameCount: 8,
    fps: 6,
    loop: false,
    onComplete: "idle",
  },
  sleeping: { row: 0, frameCount: 6, fps: 2, loop: true },

  // Idle behavior variants using existing spritesheet rows
  walk_right: { row: 1, frameCount: 8, fps: 6, loop: true },    // running-right
  walk_left:  { row: 2, frameCount: 8, fps: 6, loop: true },    // running-left
  sit:        { row: 4, frameCount: 5, fps: 4, loop: true },    // jumping (looks like sitting)
  look:       { row: 6, frameCount: 6, fps: 4, loop: true },    // waiting (looks curious)
  sleep_pet:  { row: 0, frameCount: 6, fps: 2, loop: true },    // idle slow
  wave:       { row: 3, frameCount: 4, fps: 5, loop: true },    // waving
};

export class SpriteRenderer {
  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private spritesheet: HTMLImageElement | null = null;
  private currentState: string = "idle";
  private currentFrame: number = 0;
  private lastFrameTime: number = 0;
  private animationId: number | null = null;
  private scale: number;

  constructor() {
    this.scale = 1.2;
  }

  async init(canvas: HTMLCanvasElement, spritesheetPath: string): Promise<void> {
    this.canvas = canvas;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Failed to get 2D rendering context");
    }
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;

    const cw = CELL_W * this.scale;
    const ch = CELL_H * this.scale;
    canvas.width = cw;
    canvas.height = ch;
    canvas.style.width = `${cw}px`;
    canvas.style.height = `${ch}px`;

    this.spritesheet = await this.loadImage(spritesheetPath);

    this.startLoop();
  }

  playState(state: string): void {
    state = state.toLowerCase();
    if (!STATE_MAP[state]) {
      if (import.meta.env.DEV) {
        console.warn(`Unknown sprite state: "${state}", defaulting to idle`);
      }
      state = "idle";
    }
    if (state === this.currentState) return;
    this.currentState = state;
    this.currentFrame = 0;
    this.lastFrameTime = 0;
  }

  getCurrentState(): string {
    return this.currentState;
  }

  getAvailableStates(): string[] {
    return Object.keys(STATE_MAP);
  }

  getBounds(): { x: number; y: number; width: number; height: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
    };
  }

  destroy(): void {
    if (this.animationId !== null) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
    this.spritesheet = null;
  }

  private loadImage(path: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () =>
        reject(new Error(`Failed to load spritesheet: ${path}`));
      img.src = path;
    });
  }

  private startLoop(): void {
    const loop = (timestamp: number): void => {
      this.animationId = requestAnimationFrame(loop);
      this.renderFrame(timestamp);
    };
    this.animationId = requestAnimationFrame(loop);
  }

  private renderFrame(timestamp: number): void {
    let state = STATE_MAP[this.currentState];
    if (!state || !this.spritesheet) return;

    const frameDuration = 1000 / state.fps;
    if (this.lastFrameTime === 0) {
      this.lastFrameTime = timestamp;
    }

    const elapsed = timestamp - this.lastFrameTime;

    if (elapsed >= frameDuration) {
      this.currentFrame++;
      this.lastFrameTime = timestamp;

      if (this.currentFrame >= state.frameCount) {
        if (state.loop) {
          this.currentFrame = 0;
        } else {
          this.currentFrame = state.frameCount - 1;

          const next = state.onComplete;
          if (next) {
            this.currentState = next;
            this.currentFrame = 0;
            this.lastFrameTime = 0;
            state = STATE_MAP[next];
            if (!state) {
              state = STATE_MAP["idle"];
              this.currentState = "idle";
            }
          }
        }
      }
    }

    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    const sx = this.currentFrame * CELL_W;
    const sy = state.row * CELL_H;
    this.ctx.drawImage(
      this.spritesheet,
      sx,
      sy,
      CELL_W,
      CELL_H,
      0,
      0,
      this.canvas.width,
      this.canvas.height,
    );
  }
}

export const spriteRenderer = new SpriteRenderer();
