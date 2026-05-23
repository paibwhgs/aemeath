import type { Cubism4InternalModel } from "pixi-live2d-display";
import { Live2DModel, MotionPriority } from "pixi-live2d-display";
import * as PIXI from "pixi.js";
import { createLive2DModel } from "./model";
import { MotionController } from "./motion";
import type { AgentState, MotionBindings } from "./motion";

class Live2DRuntime {
  private app: PIXI.Application | null = null;
  private model: Live2DModel | null = null;
  private mouseHandler: ((e: MouseEvent) => void) | null = null;
  private motionController: MotionController;

  constructor() {
    this.motionController = new MotionController(null);
  }

  async init(canvas: HTMLCanvasElement): Promise<void> {
    if (this.app) return;

    this.app = new PIXI.Application({
      view: canvas,
      backgroundAlpha: 0,
      resolution: window.devicePixelRatio,
      autoDensity: true,
      resizeTo: window,
    });
  }

  async loadModel(jsonPath: string): Promise<void> {
    if (!this.app) {
      throw new Error("Runtime not initialized. Call init() first.");
    }

    if (this.model) {
      this.model.destroy();
      this.model = null;
      this.motionController.setModel(null);
    }
    this.app.stage.removeChildren();
    this.removeMouseTracking();

    this.model = await createLive2DModel(this.app, jsonPath);

    this.model.x = window.innerWidth / 2;
    this.model.y = window.innerHeight * 0.7;

    this.app.stage.addChild(this.model);
    this.motionController.setModel(this.model);
    this.enableMouseTracking();
  }

  async playMotion(group: string, index?: number): Promise<void> {
    if (!this.model) return;

    await this.model.motion(group, index, MotionPriority.FORCE);
  }

  setExpression(name: string): void {
    if (!this.model) return;

    try {
      this.model.expression(name);
    } catch (err) {
      console.warn(`Failed to set expression "${name}":`, err);
    }
  }

  playState(state: string, force: boolean = false): void {
    void this.motionController.playState(state as AgentState, force);
  }

  getModel(): Live2DModel | null {
    return this.model;
  }

  getApp(): PIXI.Application | null {
    return this.app;
  }

  setScale(scale: number): void {
    if (this.model) {
      this.model.scale.set(scale);
    }
  }

  setPosition(x: number, y: number): void {
    if (this.model) {
      this.model.x = x;
      this.model.y = y;
    }
  }

  setMotionBindings(bindings: MotionBindings): void {
    this.motionController.setBindings(bindings);
  }

  getAvailableMotions(): string[] {
    return this.motionController.getAvailableMotionGroups();
  }

  getAvailableExpressions(): string[] {
    return this.motionController.getAvailableExpressions();
  }

  destroy(): void {
    this.removeMouseTracking();

    if (this.model) {
      this.model.destroy();
      this.model = null;
      this.motionController.setModel(null);
    }

    if (this.app) {
      this.app.destroy(true);
      this.app = null;
    }
  }

  private enableMouseTracking(): void {
    if (!this.model || !this.app) return;

    const model = this.model;
    const canvas = this.app.view as HTMLCanvasElement;

    this.mouseHandler = (e: MouseEvent) => {
      const x = (e.clientX / window.innerWidth) * 2 - 1;
      const y = (e.clientY / window.innerHeight) * 2 - 1;

      const internalModel = model.internalModel as Cubism4InternalModel;
      const core = internalModel.coreModel;

      core.setParameterValueById("ParamAngleX", x * 30);
      core.setParameterValueById("ParamAngleY", y * 30);
      core.setParameterValueById("ParamEyeBallX", x);
      core.setParameterValueById("ParamEyeBallY", y);
    };

    canvas.addEventListener("mousemove", this.mouseHandler);
  }

  private removeMouseTracking(): void {
    if (!this.mouseHandler || !this.app) return;

    const canvas = this.app.view as HTMLCanvasElement;
    canvas.removeEventListener("mousemove", this.mouseHandler);
    this.mouseHandler = null;
  }
}

export const runtime = new Live2DRuntime();
