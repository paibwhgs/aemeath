import { Live2DModel, MotionPriority } from "pixi-live2d-display";
import type { Cubism4ModelSettings } from "pixi-live2d-display";

export type AgentState =
  | "idle"
  | "listening"
  | "thinking"
  | "working"
  | "speaking"
  | "attention"
  | "sweeping"
  | "error"
  | "sleeping";

export type MotionBindings = Partial<Record<AgentState, string | null>>;

const AUTO_DETECT_TABLE: Record<AgentState, string[]> = {
  idle: ["Idle"],
  listening: ["WakeUp", "Look", "Listen"],
  thinking: ["Thinking"],
  working: ["Working", "ToolUse"],
  speaking: ["Talk", "Speak"],
  attention: ["Happy", "Tap", "Complete"],
  sweeping: ["Sweeping"],
  error: ["Error", "Sad"],
  sleeping: ["Sleep"],
};

export class MotionController {
  private model: Live2DModel | null;
  private bindings: MotionBindings;
  private lastState: AgentState | null;

  constructor(model: Live2DModel | null, bindings?: MotionBindings) {
    this.model = model;
    this.bindings = bindings ?? {};
    this.lastState = null;
  }

  setModel(model: Live2DModel | null): void {
    this.model = model;
    this.lastState = null;
  }

  setBindings(bindings: MotionBindings): void {
    this.bindings = bindings;
  }

  playState(state: AgentState, force: boolean = false): boolean {
    if (!this.model) return false;
    if (!force && state === this.lastState) return false;

    const group = this.resolveMotionGroup(state);
    if (!group) return false;

    void this.model.motion(group, undefined, MotionPriority.FORCE).catch(
      (err) => {
        console.warn(`Failed to play motion "${group}":`, err);
      },
    );

    this.lastState = state;
    return true;
  }

  getAvailableMotionGroups(): string[] {
    if (!this.model) return [];
    try {
      const settings = this.model.internalModel
        .settings as Cubism4ModelSettings;
      return Object.keys(settings.motions ?? {});
    } catch {
      return [];
    }
  }

  getAvailableExpressions(): string[] {
    if (!this.model) return [];
    try {
      const settings = this.model.internalModel
        .settings as Cubism4ModelSettings;
      const expressions = settings.expressions;
      if (!expressions) return [];
      return expressions.map((e: { Name: string; File: string }) => e.Name);
    } catch {
      return [];
    }
  }

  private resolveMotionGroup(state: AgentState): string | null {
    const manual = this.bindings[state];
    if (manual !== undefined) return manual;

    const auto = this.autoDetect(state);
    if (auto) return auto;

    return "Idle";
  }

  private autoDetect(state: AgentState): string | null {
    const candidates = AUTO_DETECT_TABLE[state];
    if (!candidates) return null;

    const available = this.getAvailableMotionGroups();
    if (available.length === 0) return null;

    for (const candidate of candidates) {
      const lowerCandidate = candidate.toLowerCase();
      for (const group of available) {
        if (group.toLowerCase() === lowerCandidate) {
          return group;
        }
      }
    }

    return null;
  }
}
