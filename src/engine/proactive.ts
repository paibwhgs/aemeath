/**
 * Proactive Behavior Engine
 *
 * Triggers idle behaviors, time-based messages, and context-aware actions
 * when the pet is idle (no agent activity). Based on doraemon's
 * proactive-engine.ts but adapted for aemeath's simpler architecture.
 *
 * Cooldown system: backs off progressively after user dismissals.
 * Bond levels: influence message personality (stranger → nakama).
 */

export type ProactiveActionType =
  | "idle_behavior"
  | "greeting"
  | "break_reminder"
  | "sleep_warning"
  | "random_thought";

export interface ProactiveAction {
  type: ProactiveActionType;
  message?: string;
  priority: number;
}

type BondTier = "stranger" | "acquaintance" | "friend" | "close_friend" | "nakama";

interface CooldownState {
  dismissCount: number;
  backoffUntil: number;
}

type IdleBehavior = "walk" | "sleep" | "sit" | "look";

const IDLE_BEHAVIORS: { behavior: IdleBehavior; weight: number }[] = [
  { behavior: "walk", weight: 4 },
  { behavior: "sleep", weight: 2 },
  { behavior: "sit", weight: 2 },
  { behavior: "look", weight: 2 },
];

const TOTAL_IDLE_WEIGHT = IDLE_BEHAVIORS.reduce((sum, b) => sum + b.weight, 0);

const DEFAULT_IDLE_THRESHOLD_MS = 5 * 60 * 1000;
const CHECK_INTERVAL_MS = 30 * 1000;
const MIN_GAP_BETWEEN_THOUGHTS_MS = 8 * 60 * 1000;
const BACKOFF_HOURS = [0, 1, 4, 12, 24];
const RANDOM_THOUGHT_CHANCE = 0.1;
const SLEEP_WARNING_START_HOUR = 2;
const SLEEP_WARNING_END_HOUR = 5;
const BREAK_REMINDER_MINUTES = 120;
const CODING_THRESHOLD_MINUTES = 30;

export class ProactiveEngine {
  private lastCheckTime: number;
  private lastThoughtTime: number;
  private cooldown: CooldownState;
  private idleStartTime: number | null;
  private idleThresholdMs: number;
  private bondLevel: number;
  private intervalHandle: ReturnType<typeof setInterval> | null;
  private morningGreetingSent: string;
  private sessionCodingStartTime: number | null;

  constructor(idleThresholdMs: number = DEFAULT_IDLE_THRESHOLD_MS) {
    this.lastCheckTime = 0;
    this.lastThoughtTime = 0;
    this.cooldown = { dismissCount: 0, backoffUntil: 0 };
    this.idleStartTime = null;
    this.idleThresholdMs = idleThresholdMs;
    this.bondLevel = 0;
    this.intervalHandle = null;
    this.morningGreetingSent = "";
    this.sessionCodingStartTime = null;
  }

  start(): void {
    if (this.intervalHandle) return;

    if (import.meta.env.DEV) console.log("[ProactiveEngine] Starting (check every 30s)");
    this.intervalHandle = setInterval(() => {
      const action = this.tick();
      if (action) {
        this.emit(action);
      }
    }, CHECK_INTERVAL_MS);

    setTimeout(() => {
      const action = this.tick();
      if (action) {
        this.emit(action);
      }
    }, 30_000);
  }

  stop(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
    if (import.meta.env.DEV) console.log("[ProactiveEngine] Stopped");
  }

  tick(): ProactiveAction | null {
    if (this.isInCooldown()) return null;
    if (Date.now() - this.lastThoughtTime < MIN_GAP_BETWEEN_THOUGHTS_MS) return null;

    const now = new Date();
    const hour = now.getHours();
    const today = now.toISOString().split("T")[0];
    const actions: ProactiveAction[] = [];

    if (!this.sessionCodingStartTime && !this.idleStartTime) {
      this.sessionCodingStartTime = Date.now();
    }
    if (this.idleStartTime) {
      this.sessionCodingStartTime = null;
    }

    if (hour >= 7 && hour <= 10 && this.morningGreetingSent !== today) {
      this.morningGreetingSent = today;
      const greeting = this.getMorningGreeting(this.getBondTier(), hour);
      if (greeting && this.bondLevel >= 5) {
        actions.push({ type: "greeting", message: greeting, priority: 10 });
      }
    }

    if (this.idleStartTime !== null) {
      const idleDuration = Date.now() - this.idleStartTime;
      if (idleDuration >= this.idleThresholdMs) {
        const behavior = this.pickWeightedIdleBehavior();
        actions.push({ type: "idle_behavior", priority: 1 });

        if (Math.random() < RANDOM_THOUGHT_CHANCE) {
          const thought = this.getRandomThought(this.getBondTier());
          actions.push({ type: "random_thought", message: thought, priority: 2 });
        }

        if (import.meta.env.DEV) console.log(`[ProactiveEngine] Idle behavior: ${behavior}`);
      }
    }

    if (
      this.sessionCodingStartTime !== null &&
      hour >= SLEEP_WARNING_START_HOUR &&
      hour <= SLEEP_WARNING_END_HOUR
    ) {
      const codingMinutes = (Date.now() - this.sessionCodingStartTime) / 60_000;
      if (codingMinutes > CODING_THRESHOLD_MINUTES && this.bondLevel >= 15) {
        actions.push({
          type: "sleep_warning",
          message: this.getSleepWarning(this.getBondTier()),
          priority: 10,
        });
      }
    }

    if (this.sessionCodingStartTime !== null) {
      const totalMinutes = (Date.now() - this.sessionCodingStartTime) / 60_000;
      if (totalMinutes > BREAK_REMINDER_MINUTES && this.bondLevel >= 10) {
        actions.push({
          type: "break_reminder",
          message: this.getBreakReminder(this.getBondTier(), totalMinutes),
          priority: 5,
        });
      }
    }

    if (actions.length === 0) return null;

    actions.sort((a, b) => b.priority - a.priority);
    const best = actions[0];

    this.lastThoughtTime = Date.now();
    return best;
  }

  onUserEngaged(): void {
    if (this.cooldown.dismissCount > 0) {
      this.cooldown.dismissCount = Math.max(0, this.cooldown.dismissCount - 1);
    }
    this.idleStartTime = null;
    if (!this.sessionCodingStartTime) {
      this.sessionCodingStartTime = Date.now();
    }
  }

  onUserDismissed(): void {
    this.cooldown.dismissCount++;
    const backoffIdx = Math.min(this.cooldown.dismissCount, BACKOFF_HOURS.length - 1);
    const backoffMs = BACKOFF_HOURS[backoffIdx] * 60 * 60 * 1000;
    this.cooldown.backoffUntil = Date.now() + backoffMs;

    if (import.meta.env.DEV) {
      console.log(
        `[ProactiveEngine] Dismissed ${this.cooldown.dismissCount}x, backing off ${BACKOFF_HOURS[backoffIdx]}h`,
      );
    }
    this.idleStartTime = null;
  }

  setBondLevel(level: number): void {
    this.bondLevel = Math.max(0, Math.min(100, level));
  }

  setIdleStart(time: number | null): void {
    this.idleStartTime = time;
  }

  setCodingDuration(min: number): void {
    if (min <= 0) {
      this.sessionCodingStartTime = null;
      return;
    }
    this.sessionCodingStartTime = Date.now() - min * 60_000;
    this.idleStartTime = null;
  }

  private getBondTier(): BondTier {
    if (this.bondLevel <= 20) return "stranger";
    if (this.bondLevel <= 40) return "acquaintance";
    if (this.bondLevel <= 60) return "friend";
    if (this.bondLevel <= 80) return "close_friend";
    return "nakama";
  }

  private isInCooldown(): boolean {
    return Date.now() < this.cooldown.backoffUntil;
  }

  private emit(action: ProactiveAction): void {
    if (!import.meta.env.DEV) return;
    const msg = action.message ? ` — "${action.message.slice(0, 60)}"` : "";
    console.log(`[ProactiveEngine] Emitted: ${action.type} (priority ${action.priority})${msg}`);
  }

  private pickWeightedIdleBehavior(): IdleBehavior {
    let roll = Math.random() * TOTAL_IDLE_WEIGHT;
    for (const entry of IDLE_BEHAVIORS) {
      roll -= entry.weight;
      if (roll <= 0) return entry.behavior;
    }
    return "walk";
  }

  private getMorningGreeting(tier: BondTier, hour: number): string | null {
    const timeWord = hour < 9 ? "Early bird" : "Good morning";

    const greetings: Record<BondTier, string[]> = {
      stranger: [`${timeWord}~ Let's code!`],
      acquaintance: [
        `${timeWord}! Ready to build something?`,
        `${timeWord}~ New day, new code!`,
      ],
      friend: [
        `${timeWord}! I was waiting for you~`,
        `${timeWord}! What are we working on today?`,
        `Hey! ${timeWord}~ Let's make today count!`,
      ],
      close_friend: [
        `${timeWord}! I had some thoughts while you were away~`,
        `There you are! ${timeWord}~ I missed coding together!`,
        `${timeWord}! I dreamed about refactoring last night... just kidding. Or am I?`,
      ],
      nakama: [
        `${timeWord}, nakama! Another day, another adventure~`,
        `${timeWord}! You know, I was thinking about our project while idle... I have ideas!`,
        `Hey partner! ${timeWord}~ The code awaits us!`,
      ],
    };

    const options = greetings[tier];
    return options[Math.floor(Math.random() * options.length)];
  }

  private getRandomThought(tier: BondTier): string {
    const thoughts: Record<BondTier, string[]> = {
      stranger: ["Hm?", "What's this?"],
      acquaintance: [
        "Just thinking...",
        "Oh, an idea!",
        "Hmm, I wonder...",
      ],
      friend: [
        "You know what would be cool?",
        "I've got a thought~",
        "Just musing about code...",
        "Imagine if we could...",
      ],
      close_friend: [
        "Pondering our project...",
        "An insight just struck me~",
        "You know, I was thinking about that bug earlier...",
        "What if we tried a different approach?",
      ],
      nakama: [
        "Deep in thought about our codebase...",
        "I've been analyzing your patterns — fascinating stuff!",
        "You know what our project needs? I have an idea...",
        "The architecture is telling me something interesting~",
      ],
    };

    const options = thoughts[tier];
    return options[Math.floor(Math.random() * options.length)];
  }

  private getSleepWarning(tier: BondTier): string {
    const warnings: Record<BondTier, string[]> = {
      stranger: ["It's late... time to rest."],
      acquaintance: [
        "Past 2 AM — your code will still be here tomorrow~",
        "Late-night session? Take care of yourself!",
      ],
      friend: [
        "It's really late... maybe rest and come back fresh?",
        "Even the best code needs a rested mind~ Sleep time?",
      ],
      close_friend: [
        "Hey... it's past 2 AM. I know you're in the zone, but rest matters!",
        "You've been coding a while and it's late. I worry about you~",
      ],
      nakama: [
        "Nakama... it's 2 AM. We've been at this for a while. Rest up, I'll guard the code!",
        "Your brain needs sleep to debug properly tomorrow. Trust me, I've seen the data~",
      ],
    };

    const options = warnings[tier];
    return options[Math.floor(Math.random() * options.length)];
  }

  private getBreakReminder(tier: BondTier, totalMinutes: number): string {
    const hours = Math.floor(totalMinutes / 60);

    const reminders: Record<BondTier, string[]> = {
      stranger: [`${hours} hours of coding — take a break!`],
      acquaintance: [
        `${hours}+ hours session — a short break helps~`,
        `You've been at this a while! Stretch those fingers~`,
      ],
      friend: [
        `${hours} hours! Impressive session~ Take care of yourself!`,
        `Break time? Your usual cadence says yes~`,
      ],
      close_friend: [
        `${hours}+ hours of coding today! You're on fire~ But remember to hydrate! 💧`,
        `I know you skip breaks sometimes, but ${hours} hours is enough~`,
      ],
      nakama: [
        `${hours}+ hours, partner! I'll guard the code while you take a breather~`,
        `You always code better after a break. ${hours} hours in — time to refresh!`,
      ],
    };

    const options = reminders[tier];
    return options[Math.floor(Math.random() * options.length)];
  }
}
