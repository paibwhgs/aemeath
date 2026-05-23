/**
 * Emotion System — accumulation, triggering, and personality-driven behavior.
 *
 * Accumulates an emotion "meter" over time. When the meter reaches a threshold
 * (default 100), a random emotion triggers based on personality-weighted
 * probabilities. Triggered emotions persist for their duration, then revert
 * to neutral.
 *
 * Hovering speeds accumulation. AI response length provides a burst bonus.
 * Personality modes affect trigger probabilities and decay/revert speed.
 *
 * Plugs into BehaviorEngine.setEmotion() and Live2D expression selection
 * via an onChange callback.
 */

export type EmotionName =
  | "neutral"
  | "happy"
  | "excited"
  | "sleepy"
  | "sad"
  | "curious"
  | "frustrated"
  | "surprised";

export type PersonalityMode = "neutral" | "tsundere" | "genki" | "kuudere";

export interface EmotionDef {
  intensity: number;
  duration: number | null;
  color: string;
}

export type EmotionChangeFn = (emotion: EmotionName, def: EmotionDef) => void;

// ---- emotion definitions ----------------------------------------------------

const EMOTION_DEFS: Record<EmotionName, EmotionDef> = {
  neutral:    { intensity: 0.3, duration: null,   color: "#888888" },
  happy:      { intensity: 0.7, duration: 5000,   color: "#FFD700" },
  excited:    { intensity: 0.9, duration: 4000,   color: "#FF6B35" },
  sleepy:     { intensity: 0.3, duration: 8000,   color: "#7BA4D9" },
  sad:        { intensity: 0.5, duration: 6000,   color: "#6B8EC7" },
  curious:    { intensity: 0.6, duration: 4000,   color: "#66BB6A" },
  frustrated: { intensity: 0.7, duration: 4000,   color: "#EF5350" },
  surprised:  { intensity: 0.8, duration: 2500,   color: "#FF69B4" },
};

// ---- personality config -----------------------------------------------------

interface PersonalityConfig {
  weights: Record<EmotionName, number>;
  durationMultiplier: number;
  accumulationMultiplier: number;
}

const PERSONALITY_CONFIGS: Record<PersonalityMode, PersonalityConfig> = {
  neutral: {
    weights: {
      neutral: 100, happy: 80, excited: 60, sleepy: 40,
      sad: 20, curious: 60, frustrated: 20, surprised: 40,
    },
    durationMultiplier: 1.0,
    accumulationMultiplier: 1.0,
  },
  tsundere: {
    weights: {
      neutral: 130, happy: 25, excited: 15, sleepy: 30,
      sad: 40, curious: 40, frustrated: 90, surprised: 30,
    },
    durationMultiplier: 0.5,
    accumulationMultiplier: 0.8,
  },
  genki: {
    weights: {
      neutral: 30, happy: 120, excited: 110, sleepy: 5,
      sad: 5, curious: 80, frustrated: 15, surprised: 60,
    },
    durationMultiplier: 1.5,
    accumulationMultiplier: 1.3,
  },
  kuudere: {
    weights: {
      neutral: 160, happy: 20, excited: 8, sleepy: 80,
      sad: 35, curious: 40, frustrated: 25, surprised: 20,
    },
    durationMultiplier: 2.0,
    accumulationMultiplier: 0.6,
  },
};

// ---- accumulation constants -------------------------------------------------

const DEFAULT_THRESHOLD = 100;
const BASE_FILL_SECONDS = 60;
const BASE_RATE_PER_MS = DEFAULT_THRESHOLD / (BASE_FILL_SECONDS * 1000);
const HOVER_BONUS_MULTIPLIER = 1.5;
const TEXT_LEN_SATURATION = 500;
const AI_BONUS_BASE = 5;
const AI_BONUS_RANDOM_CAP = 25;
const INTERACTION_BONUS = 4;

// ---- EmotionSystem ----------------------------------------------------------

export class EmotionSystem {
  private meter: number;
  private threshold: number;
  private currentEmotion: EmotionName;
  private emotionTimer: number;
  private personality: PersonalityMode;
  private config: PersonalityConfig;
  private isHovering: boolean;
  private onChange: EmotionChangeFn | null;

  constructor(onChange?: EmotionChangeFn, threshold?: number) {
    this.meter = 0;
    this.threshold = threshold ?? DEFAULT_THRESHOLD;
    this.currentEmotion = "neutral";
    this.emotionTimer = 0;
    this.personality = "neutral";
    this.config = PERSONALITY_CONFIGS.neutral;
    this.isHovering = false;
    this.onChange = onChange ?? null;
  }

  // ---- public API -----------------------------------------------------------

  setEmotion(name: EmotionName): void {
    if (name === this.currentEmotion) return;

    this.currentEmotion = name;
    const def = EMOTION_DEFS[name];
    this.emotionTimer = def.duration ? Date.now() + def.duration : 0;
    this.onChange?.(name, def);
  }

  getCurrentEmotion(): EmotionName {
    return this.currentEmotion;
  }

  tick(_deltaMs: number): void {
    if (this.currentEmotion !== "neutral" && this.emotionTimer > 0) {
      if (Date.now() >= this.emotionTimer) {
        this.forceRevert();
      }
      return;
    }

    const dt = Math.min(_deltaMs, 30000);

    const rate =
      BASE_RATE_PER_MS *
      this.config.accumulationMultiplier *
      (this.isHovering ? HOVER_BONUS_MULTIPLIER : 1.0);

    this.meter += rate * dt;

    if (this.meter >= this.threshold) {
      this.triggerEmotion();
    }
  }

  onAIResponse(textLen: number): void {
    const lengthFactor = Math.min(1, textLen / TEXT_LEN_SATURATION);
    const bonus = AI_BONUS_BASE + Math.random() * AI_BONUS_RANDOM_CAP * lengthFactor;

    this.meter += bonus;
    if (this.meter >= this.threshold) {
      this.triggerEmotion();
    }
  }

  onHover(hovering: boolean): void {
    this.isHovering = hovering;
  }

  onInteraction(): void {
    this.meter += INTERACTION_BONUS;
    if (this.meter >= this.threshold) {
      this.triggerEmotion();
    }
  }

  forceRevert(): void {
    if (this.currentEmotion === "neutral") return;

    this.currentEmotion = "neutral";
    this.emotionTimer = 0;
    this.onChange?.("neutral", EMOTION_DEFS.neutral);
  }

  setPersonality(mode: PersonalityMode): void {
    this.personality = mode;
    this.config = PERSONALITY_CONFIGS[mode];
    this.meter = 0;
  }

  setEmotionThreshold(n: number): void {
    this.threshold = Math.max(1, n);
  }

  getEmotionMeter(): number {
    return this.meter;
  }

  // ---- internal -------------------------------------------------------------

  private triggerEmotion(): void {
    const weights = this.config.weights;
    const totalWeight = Object.values(weights).reduce((sum, w) => sum + w, 0);
    let roll = Math.random() * totalWeight;

    let picked: EmotionName = "neutral";
    for (const [name, weight] of Object.entries(weights) as [EmotionName, number][]) {
      roll -= weight;
      if (roll <= 0) {
        picked = name;
        break;
      }
    }

    this.currentEmotion = picked;
    const def = EMOTION_DEFS[picked];
    this.emotionTimer = def.duration ? Date.now() + def.duration : 0;
    this.meter = 0;

    this.onChange?.(picked, def);
  }
}
