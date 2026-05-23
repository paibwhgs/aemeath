/**
 * Character Manager — character profiles, multi-character switching, and
 * project-to-character bindings.
 *
 * Characters are stored in localStorage as a JSON array under the key
 * `aemeath_characters`. Project bindings are stored under
 * `aemeath_project_bindings` as a JSON object mapping project paths to
 * character IDs. The currently-active character ID is stored under
 * `aemeath_current_character`.
 *
 * ## CharacterConfig
 *
 * Each character has an `id`, `name`, `personality` (one of four archetypes
 * that influence dialog tone — "neutral", "tsundere", "genki", "kuudere"),
 * `modelPath` (the Live2D model directory), `greeting` (first-run message),
 * `description` (longer flavour text), and `dialogStyle` (affects message
 * formality/presentation).
 *
 * ## Project Binding
 *
 * When a project is opened the manager can auto-switch to that project's
 * bound character.  Callers should invoke `getCharacterForProject(path)`
 * and, if a match is found, `switchCharacter(charId)`.
 *
 * ## Thread-safety
 *
 * All public methods that mutate localStorage are synchronous (DOM
 * storage is single-threaded in browsers).  `addCharacter` and
 * `removeCharacter` validate inputs and reject malformed configs.
 */

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

/** Character personality archetype that influences dialog tone. */
export type Personality = "neutral" | "tsundere" | "genki" | "kuudere";

/** Dialog presentation style. */
export type DialogStyle = "formal" | "casual" | "playful" | "helpful";

/** Full character configuration stored in localStorage. */
export interface CharacterConfig {
  id: string;
  name: string;
  personality: Personality;
  /** Path to the Live2D model directory (e.g. "models/haru/"). */
  modelPath: string;
  /** Message displayed on first activation or greeting. */
  greeting: string;
  /** Longer description / flavour text. */
  description: string;
  /** How dialog is styled when the character speaks. */
  dialogStyle: DialogStyle;
}

/** Lightweight card for UI lists — excludes heavy/private fields. */
export interface CharacterCard {
  name: string;
  personality: Personality;
  greeting: string;
  dialogStyle: DialogStyle;
}

/** Shape of the project-bindings object in localStorage. */
type ProjectBindings = Record<string, string>;

/* ------------------------------------------------------------------ */
/*  Storage keys                                                       */
/* ------------------------------------------------------------------ */

const STORAGE_KEY_CHARACTERS = "aemeath_characters";
const STORAGE_KEY_BINDINGS = "aemeath_project_bindings";
const STORAGE_KEY_CURRENT = "aemeath_current_character";

/* ------------------------------------------------------------------ */
/*  Validation helpers                                                 */
/* ------------------------------------------------------------------ */

const VALID_PERSONALITIES: readonly Personality[] = [
  "neutral",
  "tsundere",
  "genki",
  "kuudere",
];

const VALID_DIALOG_STYLES: readonly DialogStyle[] = [
  "formal",
  "casual",
  "playful",
  "helpful",
];

function isPersonality(value: string): value is Personality {
  return (VALID_PERSONALITIES as readonly string[]).includes(value);
}

function isDialogStyle(value: string): value is DialogStyle {
  return (VALID_DIALOG_STYLES as readonly string[]).includes(value);
}

/** Generate a kebab-case id from a name. */
function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64) || "unknown";
}

/* ------------------------------------------------------------------ */
/*  Default character                                                  */
/* ------------------------------------------------------------------ */

const DEFAULT_CHARACTER: CharacterConfig = {
  id: "default",
  name: "Aemeath",
  personality: "neutral",
  modelPath: "",
  greeting: "Hi there! I'm Aemeath, your desktop companion~",
  description:
    "A friendly desktop pet that keeps you company while you code.",
  dialogStyle: "casual",
};

/* ------------------------------------------------------------------ */
/*  CharacterManager                                                   */
/* ------------------------------------------------------------------ */

export class CharacterManager {
  /* ---------------------------------------------------------------- */
  /*  Private helpers                                                   */
  /* ---------------------------------------------------------------- */

  /** Safely read a JSON value from localStorage. Returns `fallback` on
   *  any error (private browsing, quota, corrupt data). */
  private readJSON<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return fallback;
      const parsed: unknown = JSON.parse(raw);
      return parsed as T;
    } catch {
      console.warn(`[CharacterManager] Failed to read "${key}", using fallback`);
      return fallback;
    }
  }

  /** Safely write a JSON value to localStorage. Silently swallows
   *  quota / security errors. */
  private writeJSON(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.warn(`[CharacterManager] Failed to write "${key}":`, e);
    }
  }

  /** Load the full character array, seeding the default if empty. */
  private loadCharacters(): CharacterConfig[] {
    let chars = this.readJSON<CharacterConfig[]>(STORAGE_KEY_CHARACTERS, []);

    // Repopulate the default character on first-run or if storage was
    // cleared.  We check by id to avoid duplication.
    if (!Array.isArray(chars) || chars.length === 0) {
      chars = [DEFAULT_CHARACTER];
      this.writeJSON(STORAGE_KEY_CHARACTERS, chars);
      return chars;
    }

    // Migration: ensure every entry has the dialogStyle field (added
    // after initial launch).  Default to "casual" for legacy records.
    let migrated = false;
    chars = chars.map((c) => {
      if (c.dialogStyle === undefined) {
        migrated = true;
        return { ...c, dialogStyle: "casual" as DialogStyle };
      }
      return c;
    });

    if (migrated) {
      this.writeJSON(STORAGE_KEY_CHARACTERS, chars);
    }

    return chars;
  }

  /** Persist the full character array to storage. */
  private saveCharacters(chars: CharacterConfig[]): void {
    this.writeJSON(STORAGE_KEY_CHARACTERS, chars);
  }

  /** Load project bindings. */
  private loadBindings(): ProjectBindings {
    return this.readJSON<ProjectBindings>(STORAGE_KEY_BINDINGS, {});
  }

  /** Persist project bindings. */
  private saveBindings(bindings: ProjectBindings): void {
    this.writeJSON(STORAGE_KEY_BINDINGS, bindings);
  }

  /** Validate a CharacterConfig, returning a list of error strings
   *  (empty = valid). */
  private validateConfig(config: Partial<CharacterConfig> & { id: string }): string[] {
    const errors: string[] = [];

    if (!config.id || typeof config.id !== "string" || config.id.trim().length === 0) {
      errors.push('"id" must be a non-empty string');
    }
    if (!config.name || typeof config.name !== "string" || config.name.trim().length === 0) {
      errors.push('"name" must be a non-empty string');
    }
    if (config.personality !== undefined && !isPersonality(config.personality)) {
      errors.push(
        `"personality" must be one of: ${VALID_PERSONALITIES.join(", ")}`,
      );
    }
    if (config.dialogStyle !== undefined && !isDialogStyle(config.dialogStyle)) {
      errors.push(
        `"dialogStyle" must be one of: ${VALID_DIALOG_STYLES.join(", ")}`,
      );
    }

    return errors;
  }

  /* ---------------------------------------------------------------- */
  /*  Public API                                                        */
  /* ---------------------------------------------------------------- */

  /**
   * Load a character by id.  Returns the config, or `null` if no
   * character with that id exists.
   */
  loadCharacter(id: string): CharacterConfig | null {
    const chars = this.loadCharacters();
    return chars.find((c) => c.id === id) ?? null;
  }

  /**
   * Get the currently-active character.  Falls back to the default
   * character if none has been selected or if the stored id is stale.
   */
  getCurrentCharacter(): CharacterConfig {
    const raw = this.readJSON<string | null>(STORAGE_KEY_CURRENT, null);
    if (raw) {
      const match = this.loadCharacter(raw);
      if (match) return match;
    }

    // Fall back to default — also repair the stored id.
    this.writeJSON(STORAGE_KEY_CURRENT, DEFAULT_CHARACTER.id);
    return DEFAULT_CHARACTER;
  }

  /**
   * Switch to a different character by id.  Returns `true` if the
   * switch succeeded (character found), `false` otherwise.
   *
   * This also writes the Live2D model path to `aemeath_model_path` so
   * the runtime picks up the new model on next load.
   */
  switchCharacter(id: string): boolean {
    const char = this.loadCharacter(id);
    if (!char) {
      console.warn(`[CharacterManager] Character "${id}" not found`);
      return false;
    }

    this.writeJSON(STORAGE_KEY_CURRENT, char.id);

    // Also store the model path so the runtime layer can discover it.
    if (char.modelPath) {
      this.writeJSON("aemeath_model_path", char.modelPath);
    }

    console.log(`[CharacterManager] Switched to "${char.name}" (${char.id})`);
    return true;
  }

  /**
   * Return a lightweight list of all characters for UI rendering.
   */
  listCharacters(): CharacterCard[] {
    const chars = this.loadCharacters();
    return chars.map((c) => ({
      name: c.name,
      personality: c.personality,
      greeting: c.greeting,
      dialogStyle: c.dialogStyle,
    }));
  }

  /**
   * Add (or update) a character.
   *
   * If `config.id` is omitted, one is auto-generated from the name.
   * Returns the saved CharacterConfig on success, or an error message
   * string on validation failure.
   */
  addCharacter(config: Partial<CharacterConfig> & { name: string }): CharacterConfig | string {
    const id = config.id?.trim() || slugify(config.name);

    const full: CharacterConfig = {
      id,
      name: config.name.trim(),
      personality: isPersonality(config.personality ?? "") ? config.personality! : DEFAULT_CHARACTER.personality,
      modelPath: config.modelPath ?? "",
      greeting: config.greeting ?? `Hello! I'm ${config.name.trim()}~`,
      description: config.description ?? "",
      dialogStyle: isDialogStyle(config.dialogStyle ?? "") ? config.dialogStyle! : DEFAULT_CHARACTER.dialogStyle,
    };

    const errors = this.validateConfig(full);
    if (errors.length > 0) {
      console.warn(`[CharacterManager] Validation failed for "${full.name}":`, errors);
      return errors.join("; ");
    }

    const chars = this.loadCharacters();
    const idx = chars.findIndex((c) => c.id === full.id);

    if (idx >= 0) {
      chars[idx] = full;
      console.log(`[CharacterManager] Updated character "${full.name}" (${full.id})`);
    } else {
      chars.push(full);
      console.log(`[CharacterManager] Added character "${full.name}" (${full.id})`);
    }

    this.saveCharacters(chars);

    // If no current character is set, make this one active.
    if (this.readJSON<string | null>(STORAGE_KEY_CURRENT, null) === null) {
      this.writeJSON(STORAGE_KEY_CURRENT, full.id);
    }

    return full;
  }

  /**
   * Remove a character by id.  Returns `true` if the character was
   * found and removed, `false` otherwise.
   *
   * If the removed character was the currently-active one, the current
   * ID is reset to the first remaining character (or the default).
   */
  removeCharacter(id: string): boolean {
    const chars = this.loadCharacters();
    const idx = chars.findIndex((c) => c.id === id);

    if (idx < 0) {
      console.warn(`[CharacterManager] Cannot remove — character "${id}" not found`);
      return false;
    }

    const removed = chars[idx];
    chars.splice(idx, 1);

    // Ensure we don't lose the default; always re-seed if empty.
    if (chars.length === 0) {
      chars.push(DEFAULT_CHARACTER);
    }

    this.saveCharacters(chars);

    // Reset current if we just deleted the active character.
    const current = this.readJSON<string | null>(STORAGE_KEY_CURRENT, null);
    if (current === id) {
      const next = chars[0];
      this.writeJSON(STORAGE_KEY_CURRENT, next.id);
      console.log(
        `[CharacterManager] Current character reset to "${next.name}" (${next.id})`,
      );
    }

    console.log(`[CharacterManager] Removed character "${removed.name}" (${removed.id})`);
    return true;
  }

  /**
   * Bind a character to a project path so that opening the project in
   * the future auto-selects that character.
   *
   * Set `charId` to `null` / empty string to unbind.
   */
  bindToProject(projectPath: string, charId: string): void {
    const bindings = this.loadBindings();

    if (!charId || charId.trim().length === 0) {
      delete bindings[projectPath];
      console.log(`[CharacterManager] Unbound project "${projectPath}"`);
    } else {
      bindings[projectPath] = charId.trim();
      console.log(`[CharacterManager] Bound "${projectPath}" → "${charId}"`);
    }

    this.saveBindings(bindings);
  }

  /**
   * Get the character id bound to a project path, or `null` if no
   * binding exists.
   */
  getCharacterForProject(projectPath: string): string | null {
    const bindings = this.loadBindings();
    return bindings[projectPath] ?? null;
  }

  /**
   * Return all project bindings as a `[projectPath, charId][]` array.
   * Useful for debug UIs or migration.
   */
  listBindings(): [string, string][] {
    const bindings = this.loadBindings();
    return Object.entries(bindings);
  }
}

/* ------------------------------------------------------------------ */
/*  Singleton                                                          */
/* ------------------------------------------------------------------ */

/**
 * The singleton CharacterManager instance.  Import this and use
 * directly — e.g. `characterManager.switchCharacter("haru")`.
 *
 * All state is persisted in localStorage; there is no in-memory
 * state that survives a page reload outside of storage.
 */
export const characterManager = new CharacterManager();
