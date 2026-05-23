import { PhysicsEngine } from "./physics";

export type PetBehavior =
  | "stand"
  | "sit"
  | "walk"
  | "run"
  | "jump"
  | "sleep"
  | "look"
  | "climb_wall"
  | "grab_wall"
  | "climb_ceiling"
  | "grab_ceiling"
  | "fall"
  | "wave"
  | "cheer"
  | "dash";

export type Emotion =
  | "neutral"
  | "happy"
  | "excited"
  | "sleepy"
  | "sad"
  | "curious"
  | "frustrated"
  | "surprised";

export interface BehaviorDef {
  behavior: PetBehavior;
  weight: number;
  duration: [number, number];
}

const EMOTION_POOLS: Record<Emotion, BehaviorDef[]> = {
  neutral: [
    { behavior: "stand", weight: 300, duration: [3000, 8000] },
    { behavior: "sit", weight: 150, duration: [4000, 10000] },
    { behavior: "walk", weight: 100, duration: [3000, 7000] },
    { behavior: "sleep", weight: 30, duration: [10000, 30000] },
  ],
  happy: [
    { behavior: "wave", weight: 150, duration: [2000, 4000] },
    { behavior: "cheer", weight: 120, duration: [2000, 4000] },
    { behavior: "run", weight: 100, duration: [2000, 5000] },
    { behavior: "walk", weight: 80, duration: [3000, 6000] },
    { behavior: "jump", weight: 80, duration: [1000, 2000] },
  ],
  excited: [
    { behavior: "dash", weight: 200, duration: [1000, 3000] },
    { behavior: "run", weight: 150, duration: [2000, 4000] },
    { behavior: "jump", weight: 100, duration: [1000, 2000] },
    { behavior: "cheer", weight: 80, duration: [2000, 3000] },
    { behavior: "wave", weight: 60, duration: [2000, 4000] },
  ],
  sleepy: [
    { behavior: "sleep", weight: 300, duration: [10000, 30000] },
    { behavior: "sit", weight: 100, duration: [8000, 15000] },
    { behavior: "stand", weight: 50, duration: [5000, 10000] },
  ],
  sad: [
    { behavior: "sit", weight: 200, duration: [5000, 10000] },
    { behavior: "sleep", weight: 150, duration: [10000, 20000] },
    { behavior: "stand", weight: 100, duration: [4000, 8000] },
  ],
  curious: [
    { behavior: "look", weight: 200, duration: [3000, 6000] },
    { behavior: "walk", weight: 150, duration: [4000, 8000] },
    { behavior: "stand", weight: 100, duration: [3000, 5000] },
  ],
  frustrated: [
    { behavior: "dash", weight: 150, duration: [1000, 3000] },
    { behavior: "walk", weight: 100, duration: [2000, 5000] },
    { behavior: "stand", weight: 100, duration: [3000, 5000] },
  ],
  surprised: [
    { behavior: "jump", weight: 200, duration: [1000, 2000] },
    { behavior: "stand", weight: 100, duration: [2000, 4000] },
    { behavior: "look", weight: 80, duration: [2000, 4000] },
    { behavior: "walk", weight: 60, duration: [2000, 5000] },
  ],
};

const WALL_POOL: BehaviorDef[] = [
  { behavior: "grab_wall", weight: 100, duration: [3000, 8000] },
  { behavior: "climb_wall", weight: 100, duration: [2000, 5000] },
  { behavior: "fall", weight: 50, duration: [1000, 2000] },
];

const CEILING_POOL: BehaviorDef[] = [
  { behavior: "grab_ceiling", weight: 100, duration: [3000, 8000] },
  { behavior: "climb_ceiling", weight: 100, duration: [2000, 5000] },
  { behavior: "fall", weight: 50, duration: [1000, 2000] },
];

export class BehaviorEngine {
  private physics: PhysicsEngine;
  private behaviorTimer: number;
  private currentBehavior: PetBehavior;
  private currentEmotion: Emotion;

  constructor(physics: PhysicsEngine) {
    this.physics = physics;
    this.currentEmotion = "neutral";
    this.currentBehavior = "stand";
    this.behaviorTimer = 3000;
  }

  tick(deltaMs: number): void {
    this.behaviorTimer -= deltaMs;
    if (this.behaviorTimer <= 0) {
      this.chooseBehavior();
    }
  }

  chooseBehavior(): PetBehavior {
    let pool: BehaviorDef[];

    if (this.physics.state.isOnCeiling) {
      pool = CEILING_POOL;
    } else if (this.physics.state.isOnWall) {
      pool = WALL_POOL;
    } else if (this.physics.state.isOnGround) {
      pool = EMOTION_POOLS[this.currentEmotion];
    } else {
      return this.currentBehavior;
    }

    const totalWeight = pool.reduce((sum, def) => sum + def.weight, 0);
    let roll = Math.random() * totalWeight;

    for (const def of pool) {
      roll -= def.weight;
      if (roll <= 0) {
        this.currentBehavior = def.behavior;
        const [min, max] = def.duration;
        this.behaviorTimer = min + Math.random() * (max - min);
        return def.behavior;
      }
    }

    this.currentBehavior = "stand";
    this.behaviorTimer = 1000;
    return "stand";
  }

  setEmotion(emotion: Emotion): void {
    if (emotion !== this.currentEmotion) {
      this.currentEmotion = emotion;
      this.behaviorTimer = 0;
    }
  }

  getCurrentBehavior(): PetBehavior {
    return this.currentBehavior;
  }
}
