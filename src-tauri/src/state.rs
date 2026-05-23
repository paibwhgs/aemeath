//! Aemeath state machine
//!
//! Maps incoming plugin events to agent states, manages multi-session
//! merging, handles deduplication/anti-flutter, and provides the
//! "focus state" that drives the Live2D character's animations.
//!
//! ## Architecture
//!
//! The state machine is synchronous and event-driven:
//! 1. External events arrive via `apply_event(AgentEvent)`.
//! 2. Each event updates the corresponding session snapshot in `sessions`.
//! 3. `get_focus_state()` selects the highest-priority active session.
//! 4. `cleanup_stale()` evicts idle sessions past TTL.
//!
//! ## Event -> Phase Mapping
//!
//! | Event              | State      | Notes                              |
//! |--------------------|------------|-------------------------------------|
//! | SessionStart       | Idle       | Reset session state                 |
//! | UserPromptSubmit   | Thinking   | Busy-gated: suppressed if Working   |
//! | PreToolUse         | Working    | Tool execution started              |
//! | PostToolUse        | Working    | Tool done, stays working for anim   |
//! | PostToolUseFailure | Error      | Tool failed                         |
//! | Stop (root)        | Attention  | Happy "done!" animation             |
//! | Stop (subtask)     | Sleeping   | Subtask quiet exit                  |
//! | SessionEnd         | Sleeping   | Session removed from map            |
//! | StopFailure        | Error      | Session stop failed                 |
//! | PreCompact         | Sweeping   | Context compaction in progress      |
//!
//! ## Priority (higher wins in multi-session focus)
//!
//! Attention(8) > Error(7) > Working(6) > Sweeping(5) >
//! Thinking(4) > Speaking(3) > Listening(2) > Idle(1) > Sleeping(0)

use std::collections::HashMap;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

// ---- Event Types -----------------------------------------------------------

/// Incoming event types from the OpenCode plugin.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EventType {
    /// New session created -> reset to Idle.
    #[serde(alias = "SessionStart")]
    SessionStart,
    /// User submitted a prompt -> agent begins thinking.
    #[serde(alias = "UserPromptSubmit")]
    UserPromptSubmit,
    /// Tool is about to be executed.
    #[serde(alias = "PreToolUse")]
    PreToolUse,
    /// Tool execution completed successfully.
    #[serde(alias = "PostToolUse")]
    PostToolUse,
    /// Tool execution failed.
    #[serde(alias = "PostToolUseFailure")]
    PostToolUseFailure,
    /// Session stopped normally.
    #[serde(alias = "Stop")]
    Stop,
    /// Session ended (removed from tracking).
    #[serde(alias = "SessionEnd")]
    SessionEnd,
    /// Session stop failed.
    #[serde(alias = "StopFailure")]
    StopFailure,
    /// Context compaction in progress.
    #[serde(alias = "PreCompact")]
    PreCompact,
}

// ---- Agent State -----------------------------------------------------------

/// The pet's visual/interaction state (drives Live2D animations).
///
/// Discriminant values double as priority: higher = more important.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum AgentState {
    /// Shutdown/offline, lowest priority.
    Sleeping = 0,
    /// Default, no activity.
    Idle = 1,
    /// Waiting for user input.
    Listening = 2,
    /// Assistant streaming text response.
    Speaking = 3,
    /// LLM deliberating -- the primary "working" visual state.
    Thinking = 4,
    /// Context compaction, session cleanup.
    Sweeping = 5,
    /// Tool executing (read_file, write_file, bash, etc.).
    Working = 6,
    /// Session or tool error.
    Error = 7,
    /// Root session completed -- "done!" animation.
    Attention = 8,
}

impl AgentState {
    /// Numeric priority. Higher values win in multi-session focus selection.
    #[inline]
    pub fn priority(self) -> u8 {
        self as u8
    }
}

impl std::fmt::Display for AgentState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}", self)
    }
}

impl Default for AgentState {
    fn default() -> Self {
        Self::Idle
    }
}

// ---- Agent Event -----------------------------------------------------------

/// Incoming event from an AI agent plugin (deserialized from JSON).
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct AgentEvent {
    /// Session identifier from the AI agent.
    pub session_id: String,
    /// Agent identifier (e.g., "opencode", "claude-code").
    pub agent_id: String,
    /// The event type.
    pub event: EventType,
    /// Optional free-form state string (informational, not used for mapping).
    #[serde(default)]
    pub state: Option<String>,
    /// Tool name if the event relates to a tool operation.
    #[serde(default)]
    pub tool_name: Option<String>,
    /// Human-readable summary of what happened.
    #[serde(default)]
    pub summary: Option<String>,
    /// Unix timestamp in seconds (optional). Accepts both u64 and ISO 8601 strings.
    #[serde(default, deserialize_with = "deserialize_optional_timestamp")]
    pub timestamp: Option<u64>,
}

/// Custom deserializer for `Option<u64>` that accepts:
/// - `null` → `None`
/// - a JSON number → `Some(n)`
/// - a JSON string → parses as u64 (numeric string), else `None`
fn deserialize_optional_timestamp<'de, D>(d: D) -> Result<Option<u64>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let v: serde_json::Value = serde::Deserialize::deserialize(d)?;
    match v {
        serde_json::Value::Null => Ok(None),
        serde_json::Value::Number(n) => Ok(n.as_u64()),
        serde_json::Value::String(s) => {
            // Try parsing as a numeric string first
            if let Ok(ms) = s.parse::<u64>() {
                return Ok(Some(ms));
            }
            // ISO 8601 or other non-numeric strings: discard (not critical for state machine)
            Ok(None)
        }
        _ => Ok(None),
    }
}

// ---- Session Snapshot ------------------------------------------------------

/// Tracks the current state of a single AI agent session.
#[derive(Debug, Clone)]
pub struct SessionSnapshot {
    /// The AI session identifier.
    pub session_id: String,
    /// The agent identifier that owns this session.
    pub agent_id: String,
    /// Current phase of this session.
    pub phase: AgentState,
    /// Active tool name (if any).
    pub tool_name: Option<String>,
    /// Latest summary text.
    pub summary: Option<String>,
    /// Last time this session received an event.
    pub updated_at: Instant,
    /// Whether this is the root (first-started) session.
    pub is_root: bool,
}

// ---- Focus State -----------------------------------------------------------

/// The single "winning" state that drives the Live2D character display.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct FocusState {
    /// The dominant agent state.
    pub state: AgentState,
    /// Session ID of the winning session.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    /// Active tool name from the winning session.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_name: Option<String>,
    /// Summary text from the winning session.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
}

impl Default for FocusState {
    fn default() -> Self {
        Self {
            state: AgentState::Idle,
            session_id: None,
            tool_name: None,
            summary: None,
        }
    }
}

// ---- Emissions -------------------------------------------------------------

/// Output produced by `apply_event()` and `cleanup_stale()`.
#[derive(Debug, Clone)]
pub enum Emission {
    /// The focus state changed (debounced).
    StateChange(FocusState),
    /// The sessions list changed.
    SessionsChanged(Vec<SessionSnapshot>),
}

// ---- State Machine ---------------------------------------------------------

/// The core state machine for aemeath.
///
/// Holds all active session snapshots and derives the focus state.
pub struct AemeathState {
    /// Active session snapshots, keyed by "agent_id:session_id".
    sessions: HashMap<String, SessionSnapshot>,
    /// Last emitted focus state (for dedup).
    last_focus: Option<FocusState>,
    /// Instant when `last_focus` was emitted (for debounce).
    last_focus_at: Option<Instant>,
    /// The first session that started -- treated as "root".
    root_session_id: Option<String>,
    /// The project directory (cwd) from the most recent event.
    project_dir: Option<String>,
}

impl AemeathState {
    /// Create a new empty state machine.
    pub fn new() -> Self {
        Self {
            sessions: HashMap::new(),
            last_focus: None,
            last_focus_at: None,
            root_session_id: None,
            project_dir: None,
        }
    }

    // -- Session Key -------------------------------------------------------

    /// Build a compound session key from agent and session IDs.
    fn session_key(agent_id: &str, session_id: &str) -> String {
        format!("{}:{}", agent_id, session_id)
    }

    // -- Event -> Phase Mapping --------------------------------------------

    /// Map an incoming event type to the new agent state.
    ///
    /// Returns `None` if the event should be suppressed (anti-flutter gate).
    fn map_event_to_phase(
        event_type: EventType,
        current_phase: AgentState,
        is_root: bool,
    ) -> Option<AgentState> {
        match event_type {
            EventType::SessionStart => Some(AgentState::Idle),
            EventType::UserPromptSubmit => {
                // BUSY GATE: suppress Thinking when already Working or Sweeping.
                // This prevents flashing "thinking" between rapid tool calls.
                if matches!(current_phase, AgentState::Working | AgentState::Sweeping) {
                    None
                } else {
                    Some(AgentState::Thinking)
                }
            }
            EventType::PreToolUse => Some(AgentState::Working),
            EventType::PostToolUse => {
                // Tool completed -- stays Working so the "tool use" animation
                // has time to display before transitioning.
                Some(AgentState::Working)
            }
            EventType::PostToolUseFailure => Some(AgentState::Error),
            EventType::Stop => {
                if is_root {
                    Some(AgentState::Attention)
                } else {
                    Some(AgentState::Sleeping)
                }
            }
            EventType::SessionEnd => Some(AgentState::Sleeping),
            EventType::StopFailure => Some(AgentState::Error),
            EventType::PreCompact => Some(AgentState::Sweeping),
        }
    }

    // -- Public API --------------------------------------------------------

    /// Process an incoming JSON event from the HTTP server.
    ///
    /// Deserializes the JSON value into an `AgentEvent` and delegates to
    /// [`process_event`]. Returns emissions if any state change occurred.
    /// Also extracts `cwd` from the raw JSON (plugin-level metadata) and
    /// stores it as the project directory.
    pub fn apply_event(&mut self, event: &Value) -> Vec<Emission> {
        // Extract project directory from plugin-level metadata (not part of AgentEvent).
        if let Some(cwd) = event.get("cwd").and_then(|v| v.as_str()) {
            if !cwd.is_empty() {
                self.project_dir = Some(cwd.to_string());
            }
        }

        match serde_json::from_value::<AgentEvent>(event.clone()) {
            Ok(agent_event) => self.process_event(agent_event),
            Err(e) => {
                eprintln!("aemeath state: failed to parse event: {e}");
                Vec::new()
            }
        }
    }

    /// Process a pre-parsed agent event (internal use, exposed for testing).
    pub(crate) fn process_event(&mut self, event: AgentEvent) -> Vec<Emission> {
        let now = Instant::now();
        let key = Self::session_key(&event.agent_id, &event.session_id);

        // ---- Root Session Tracking ---------------------------------------
        // The first session to fire SessionStart becomes the root session.
        // Subsequent sessions are subtasks.
        if event.event == EventType::SessionStart && self.root_session_id.is_none() {
            self.root_session_id = Some(key.clone());
        }

        let is_root = self
            .root_session_id
            .as_deref()
            .map_or(false, |root_key| root_key == key);

        // ---- SessionEnd: Remove Session ----------------------------------
        // SessionEnd immediately evicts the session from tracking.
        if event.event == EventType::SessionEnd {
            self.sessions.remove(&key);
            // If the root session was removed, clear root tracking.
            if self.root_session_id.as_deref() == Some(&key) {
                self.root_session_id = None;
            }
        } else {
            // ---- Look Up Current Phase -----------------------------------
            let current_phase = self
                .sessions
                .get(&key)
                .map(|s| s.phase)
                .unwrap_or(AgentState::Idle);

            // ---- Map Event to Phase --------------------------------------
            let new_phase =
                Self::map_event_to_phase(event.event, current_phase, is_root);

            if let Some(new_phase) = new_phase {
                // ---- Same-State Dedup ------------------------------------
                // If the new phase matches the current session's phase AND
                // this is the same session, skip emission.
                if let Some(session) = self.sessions.get(&key) {
                    if session.phase == new_phase && event.event != EventType::SessionStart {
                        // Same state, same session -- no phase change.
                        // SessionStart is allowed to re-emit Idle (full reset).
                        return self.collect_emissions(now);
                    }
                }

                // ---- Update or Insert Session Snapshot -------------------
                let snapshot = SessionSnapshot {
                    session_id: event.session_id.clone(),
                    agent_id: event.agent_id.clone(),
                    phase: new_phase,
                    tool_name: event.tool_name.clone(),
                    summary: event.summary.clone(),
                    updated_at: now,
                    is_root,
                };
                self.sessions.insert(key.clone(), snapshot);
            } else {
                // Event suppressed by busy gate -- still update metadata.
                if let Some(session) = self.sessions.get_mut(&key) {
                    session.updated_at = now;
                    if event.tool_name.is_some() {
                        session.tool_name = event.tool_name.clone();
                    }
                    if event.summary.is_some() {
                        session.summary = event.summary.clone();
                    }
                }
            }
        }

        // ---- Empty Sessions -> Drop to Idle ------------------------------
        if self.sessions.is_empty() {
            self.root_session_id = None;
        }

        // ---- Collect Emissions -------------------------------------------
        self.collect_emissions(now)
    }

    /// Returns the current focus state: the highest-priority active session.
    ///
    /// Called by the server's GET /status endpoint and by the internal
    /// emission logic. No debounce -- always returns instant truth.
    pub fn get_focus_state(&self) -> FocusState {
        if let Some(top) = self
            .sessions
            .values()
            .max_by_key(|session| (session.phase.priority(), session.updated_at))
        {
            FocusState {
                state: top.phase,
                session_id: Some(top.session_id.clone()),
                tool_name: top.tool_name.clone(),
                summary: top.summary.clone(),
            }
        } else {
            FocusState::default()
        }
    }

    /// Returns the project directory from the most recent event, if known.
    pub fn get_project_dir(&self) -> Option<String> {
        self.project_dir.clone()
    }

    /// Evict sessions that haven't received an event within `ttl`.
    ///
    /// Returns emissions if the focus state changed as a result.
    /// Designed to be called periodically (e.g., every 1 second).
    pub fn cleanup_stale(&mut self, ttl: Duration) -> Vec<Emission> {
        let now = Instant::now();
        self.sessions
            .retain(|_, session| now.duration_since(session.updated_at) < ttl);

        // If the root session was cleaned up, clear the tracker.
        if let Some(root_key) = &self.root_session_id {
            if !self.sessions.contains_key(root_key) {
                self.root_session_id = None;
            }
        }

        self.collect_emissions(now)
    }

    // -- Debounce Helpers --------------------------------------------------

    /// Minimum display duration per state before a different state takes over.
    ///
    /// Attention: 0s (immediate), Error: 2s, Working: 1s, Thinking: 1.5s,
    /// others: 0s.
    /// Exception: if previous was Idle, always replace immediately.
    fn min_state_duration(state: AgentState) -> Duration {
        match state {
            AgentState::Attention => Duration::ZERO,
            AgentState::Error => Duration::from_secs(2),
            AgentState::Working => Duration::from_secs(1),
            AgentState::Thinking => Duration::from_millis(1500),
            _ => Duration::ZERO,
        }
    }

    /// Returns `true` if the focus state change should be emitted.
    ///
    /// Prevents rapid flickering (anti-flutter) by enforcing minimum display
    /// durations. Idle is an exception: it can always be replaced immediately.
    fn should_emit_focus(
        previous: Option<&FocusState>,
        previous_at: Option<Instant>,
        next: &FocusState,
        now: Instant,
    ) -> bool {
        let Some(previous) = previous else {
            // First emission always passes.
            return true;
        };

        // Same focus -> nothing changed -> skip.
        if previous == next {
            return false;
        }

        // Idle can always be replaced immediately.
        if previous.state == AgentState::Idle {
            return true;
        }

        // Enforce minimum display duration.
        if let Some(at) = previous_at {
            if now.duration_since(at) < Self::min_state_duration(previous.state) {
                return false;
            }
        }

        true
    }

    // -- Emission Collection -----------------------------------------------

    /// Build the emission list from the current state.
    fn collect_emissions(&mut self, now: Instant) -> Vec<Emission> {
        let mut emissions = Vec::new();

        let focus = self.get_focus_state();

        if Self::should_emit_focus(self.last_focus.as_ref(), self.last_focus_at, &focus, now) {
            self.last_focus = Some(focus.clone());
            self.last_focus_at = Some(now);
            emissions.push(Emission::StateChange(focus));
        }

        let sessions_vec: Vec<SessionSnapshot> = self.sessions.values().cloned().collect();
        emissions.push(Emission::SessionsChanged(sessions_vec));

        emissions
    }
}

impl Default for AemeathState {
    fn default() -> Self {
        Self::new()
    }
}

// ---- Constants -------------------------------------------------------------

/// Default session TTL: sessions without events for 60 seconds are evicted.
pub const SESSION_TTL: Duration = Duration::from_secs(60);

/// Alias for `FocusState` — matches the name used in the architecture spec.
pub type FocusSnapshot = FocusState;

// ---- Convenience API --------------------------------------------------------

impl AemeathState {
    /// Apply an event from raw JSON (the format delivered by the HTTP server).
    ///
    /// Deserializes `AgentEvent` from the JSON value, processes it via
    /// `apply_event(AgentEvent)`, and extracts the `StateChange` emission
    /// as `Option<FocusSnapshot>`.
    ///
    /// Returns `None` if the JSON is malformed or no state change was emitted.
    pub fn apply_from_json(&mut self, event: &Value) -> Option<FocusSnapshot> {
        let agent_event: AgentEvent = serde_json::from_value(event.clone()).ok()?;
            let emissions = self.process_event(agent_event);
        emissions.iter().find_map(|e| {
            if let Emission::StateChange(focus) = e {
                Some(focus.clone())
            } else {
                None
            }
        })
    }

    /// Evict sessions older than [`SESSION_TTL`] (60 seconds).
    ///
    /// Convenience wrapper around `cleanup_stale(Duration)`.
    /// Returns `Some(FocusSnapshot)` if the focus state changed.
    pub fn cleanup(&mut self) -> Option<FocusSnapshot> {
        let emissions = self.cleanup_stale(SESSION_TTL);
        emissions.iter().find_map(|e| {
            if let Emission::StateChange(focus) = e {
                Some(focus.clone())
            } else {
                None
            }
        })
    }
}

// ---- Tests -----------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    // -- Helpers -----------------------------------------------------------

    fn event(session_id: &str, agent_id: &str, evt: EventType) -> AgentEvent {
        AgentEvent {
            session_id: session_id.to_string(),
            agent_id: agent_id.to_string(),
            event: evt,
            state: None,
            tool_name: None,
            summary: None,
            timestamp: None,
        }
    }

    fn state_from(emissions: &[Emission]) -> Option<AgentState> {
        emissions.iter().find_map(|e| {
            if let Emission::StateChange(payload) = e {
                Some(payload.state)
            } else {
                None
            }
        })
    }

    fn has_state_change(emissions: &[Emission]) -> bool {
        emissions
            .iter()
            .any(|e| matches!(e, Emission::StateChange(_)))
    }

    // -- Basic Event -> Phase Mapping --------------------------------------

    #[test]
    fn session_start_maps_to_idle() {
        let mut state = AemeathState::new();
        let emissions = state.process_event(event("s1", "opencode", EventType::SessionStart));
        assert_eq!(state_from(&emissions), Some(AgentState::Idle));
    }

    #[test]
    fn user_prompt_submit_maps_to_thinking() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        let emissions =
            state.process_event(event("s1", "opencode", EventType::UserPromptSubmit));
        assert_eq!(state_from(&emissions), Some(AgentState::Thinking));
    }

    #[test]
    fn pre_tool_use_maps_to_working() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s1", "opencode", EventType::UserPromptSubmit));
        let emissions =
            state.process_event(event("s1", "opencode", EventType::PreToolUse));
        assert_eq!(state_from(&emissions), Some(AgentState::Working));
    }

    #[test]
    fn post_tool_use_keeps_working() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s1", "opencode", EventType::PreToolUse));
        let emissions =
            state.process_event(event("s1", "opencode", EventType::PostToolUse));
        assert_eq!(state_from(&emissions), Some(AgentState::Working));
    }

    #[test]
    fn post_tool_use_failure_maps_to_error() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s1", "opencode", EventType::PreToolUse));
        let emissions =
            state.process_event(event("s1", "opencode", EventType::PostToolUseFailure));
        assert_eq!(state_from(&emissions), Some(AgentState::Error));
    }

    #[test]
    fn root_stop_maps_to_attention() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        let emissions = state.process_event(event("s1", "opencode", EventType::Stop));
        assert_eq!(state_from(&emissions), Some(AgentState::Attention));
    }

    #[test]
    fn subtask_stop_maps_to_sleeping() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart)); // root
        state.process_event(event("s2", "opencode", EventType::SessionStart)); // subtask
        state.process_event(event("s2", "opencode", EventType::UserPromptSubmit));
        let emissions = state.process_event(event("s2", "opencode", EventType::Stop));
        assert_eq!(state_from(&emissions), Some(AgentState::Sleeping));
    }

    #[test]
    fn session_end_removes_session() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        let _emissions = state.process_event(event("s1", "opencode", EventType::SessionEnd));
        let focus = state.get_focus_state();
        assert_eq!(focus.state, AgentState::Idle);
        assert_eq!(focus.session_id, None);
    }

    #[test]
    fn stop_failure_maps_to_error() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        let emissions =
            state.process_event(event("s1", "opencode", EventType::StopFailure));
        assert_eq!(state_from(&emissions), Some(AgentState::Error));
    }

    #[test]
    fn pre_compact_maps_to_sweeping() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s1", "opencode", EventType::UserPromptSubmit));
        let emissions =
            state.process_event(event("s1", "opencode", EventType::PreCompact));
        assert_eq!(state_from(&emissions), Some(AgentState::Sweeping));
    }

    // -- Anti-Flutter: Busy Gate -------------------------------------------

    #[test]
    fn thinking_suppressed_during_working() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s1", "opencode", EventType::PreToolUse));
        // Session is now Working
        let emissions =
            state.process_event(event("s1", "opencode", EventType::UserPromptSubmit));
        assert_eq!(state_from(&emissions), None, "thinking should be suppressed");
        assert!(!has_state_change(&emissions));
    }

    #[test]
    fn thinking_suppressed_during_sweeping() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s1", "opencode", EventType::PreCompact));
        let emissions =
            state.process_event(event("s1", "opencode", EventType::UserPromptSubmit));
        assert_eq!(state_from(&emissions), None);
    }

    #[test]
    fn thinking_not_suppressed_when_idle() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        let emissions =
            state.process_event(event("s1", "opencode", EventType::UserPromptSubmit));
        assert_eq!(state_from(&emissions), Some(AgentState::Thinking));
    }

    // -- Same-State Dedup --------------------------------------------------

    #[test]
    fn same_state_and_session_skips_emission() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s1", "opencode", EventType::PreToolUse));
        // PostToolUse maps to Working -- same as current -> dedup
        let emissions =
            state.process_event(event("s1", "opencode", EventType::PostToolUse));
        assert!(!has_state_change(&emissions));
    }

    // -- Multi-Session Merge -----------------------------------------------

    #[test]
    fn higher_priority_session_wins_focus() {
        let mut state = AemeathState::new();
        // s1 -> Thinking (priority 4)
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s1", "opencode", EventType::UserPromptSubmit));
        // s2 -> Working (priority 6) -- should win
        state.process_event(event("s2", "opencode", EventType::SessionStart));
        state.process_event(event("s2", "opencode", EventType::PreToolUse));

        let focus = state.get_focus_state();
        assert_eq!(focus.state, AgentState::Working);
        assert_eq!(focus.session_id.as_deref(), Some("s2"));
    }

    #[test]
    fn same_priority_newer_session_wins() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s1", "opencode", EventType::PreToolUse));
        // s2 same priority, inserted later -> newer timestamp wins
        state.process_event(event("s2", "opencode", EventType::SessionStart));
        state.process_event(event("s2", "opencode", EventType::PreToolUse));

        let focus = state.get_focus_state();
        assert_eq!(focus.state, AgentState::Working);
        assert_eq!(focus.session_id.as_deref(), Some("s2"));
    }

    #[test]
    fn error_beats_working_for_focus() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s1", "opencode", EventType::PreToolUse));
        state.process_event(event("s2", "opencode", EventType::SessionStart));
        state.process_event(event("s2", "opencode", EventType::PostToolUseFailure));

        let focus = state.get_focus_state();
        assert_eq!(focus.state, AgentState::Error);
    }

    // -- Empty Session Map -------------------------------------------------

    #[test]
    fn empty_sessions_returns_idle() {
        let state = AemeathState::new();
        let focus = state.get_focus_state();
        assert_eq!(focus.state, AgentState::Idle);
        assert_eq!(focus.session_id, None);
        assert_eq!(focus.tool_name, None);
        assert_eq!(focus.summary, None);
    }

    #[test]
    fn after_all_sessions_end_focus_is_idle() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s1", "opencode", EventType::SessionEnd));

        let focus = state.get_focus_state();
        assert_eq!(focus.state, AgentState::Idle);
    }

    // -- Root Session Tracking ---------------------------------------------

    #[test]
    fn first_session_stop_is_attention() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s2", "opencode", EventType::SessionStart));
        let emissions = state.process_event(event("s1", "opencode", EventType::Stop));
        assert_eq!(state_from(&emissions), Some(AgentState::Attention));
    }

    #[test]
    fn subtask_stop_is_sleeping_not_attention() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s2", "opencode", EventType::SessionStart));
        state.process_event(event("s3", "opencode", EventType::SessionStart));
        let emissions = state.process_event(event("s3", "opencode", EventType::Stop));
        assert_eq!(state_from(&emissions), Some(AgentState::Sleeping));
    }

    // -- Debounce ----------------------------------------------------------

    #[test]
    fn error_state_has_min_2s_duration() {
        assert_eq!(
            AemeathState::min_state_duration(AgentState::Error),
            Duration::from_secs(2)
        );
    }

    #[test]
    fn working_state_has_min_1s_duration() {
        assert_eq!(
            AemeathState::min_state_duration(AgentState::Working),
            Duration::from_secs(1)
        );
    }

    #[test]
    fn thinking_state_has_min_1500ms_duration() {
        assert_eq!(
            AemeathState::min_state_duration(AgentState::Thinking),
            Duration::from_millis(1500)
        );
    }

    #[test]
    fn attention_and_idle_have_zero_min_duration() {
        assert_eq!(
            AemeathState::min_state_duration(AgentState::Attention),
            Duration::ZERO
        );
        assert_eq!(
            AemeathState::min_state_duration(AgentState::Idle),
            Duration::ZERO
        );
    }

    #[test]
    fn first_emission_always_emits() {
        assert!(AemeathState::should_emit_focus(
            None,
            None,
            &FocusState::default(),
            Instant::now(),
        ));
    }

    #[test]
    fn idle_always_replaced_immediately() {
        let idle = FocusState {
            state: AgentState::Idle,
            ..FocusState::default()
        };
        let thinking = FocusState {
            state: AgentState::Thinking,
            ..FocusState::default()
        };
        assert!(AemeathState::should_emit_focus(
            Some(&idle),
            Some(Instant::now()),
            &thinking,
            Instant::now(),
        ));
    }

    #[test]
    fn same_focus_does_not_emit() {
        let focus = FocusState {
            state: AgentState::Working,
            ..FocusState::default()
        };
        assert!(!AemeathState::should_emit_focus(
            Some(&focus),
            Some(Instant::now()),
            &focus,
            Instant::now(),
        ));
    }

    // -- Cleanup Stale -----------------------------------------------------

    #[test]
    fn cleanup_stale_evicts_expired_sessions() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        state.process_event(event("s2", "opencode", EventType::SessionStart));
        assert_eq!(state.sessions.len(), 2);

        let _emissions = state.cleanup_stale(Duration::from_millis(1));
        assert_eq!(state.sessions.len(), 0);
        assert_eq!(state.get_focus_state().state, AgentState::Idle);
    }

    #[test]
    fn recent_sessions_survive_cleanup() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        let _emissions = state.cleanup_stale(Duration::from_secs(60));
        assert_eq!(state.sessions.len(), 1);
    }

    #[test]
    fn cleanup_clears_root_when_root_evicted() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        assert!(state.root_session_id.is_some());

        state.cleanup_stale(Duration::from_millis(1));
        assert!(state.root_session_id.is_none());
    }

    // -- Priority Values ---------------------------------------------------

    #[test]
    fn priority_ordering_matches_spec() {
        assert_eq!(AgentState::Attention.priority(), 8);
        assert_eq!(AgentState::Error.priority(), 7);
        assert_eq!(AgentState::Working.priority(), 6);
        assert_eq!(AgentState::Sweeping.priority(), 5);
        assert_eq!(AgentState::Thinking.priority(), 4);
        assert_eq!(AgentState::Speaking.priority(), 3);
        assert_eq!(AgentState::Listening.priority(), 2);
        assert_eq!(AgentState::Idle.priority(), 1);
        assert_eq!(AgentState::Sleeping.priority(), 0);

        assert!(AgentState::Attention > AgentState::Error);
        assert!(AgentState::Error > AgentState::Working);
        assert!(AgentState::Working > AgentState::Sweeping);
        assert!(AgentState::Sweeping > AgentState::Thinking);
        assert!(AgentState::Thinking > AgentState::Speaking);
        assert!(AgentState::Speaking > AgentState::Listening);
        assert!(AgentState::Listening > AgentState::Idle);
        assert!(AgentState::Idle > AgentState::Sleeping);
    }

    // -- SessionStart Reset ------------------------------------------------

    #[test]
    fn session_start_resets_metadata() {
        let mut state = AemeathState::new();
        state.process_event(event("s1", "opencode", EventType::SessionStart));
        let mut evt = event("s1", "opencode", EventType::PreToolUse);
        evt.tool_name = Some("bash".to_string());
        evt.summary = Some("running command".to_string());
        state.process_event(evt);

        let mut reset_evt = event("s1", "opencode", EventType::SessionStart);
        reset_evt.tool_name = Some("new_tool".to_string());
        reset_evt.summary = Some("new summary".to_string());
        state.process_event(reset_evt);

        let focus = state.get_focus_state();
        assert_eq!(focus.state, AgentState::Idle);
        assert_eq!(focus.tool_name.as_deref(), Some("new_tool"));
        assert_eq!(focus.summary.as_deref(), Some("new summary"));
    }

    // -- Emission Structure ------------------------------------------------

    #[test]
    fn apply_event_always_returns_sessions_changed() {
        let mut state = AemeathState::new();
        let emissions = state.process_event(event("s1", "opencode", EventType::SessionStart));
        let has_sessions = emissions
            .iter()
            .any(|e| matches!(e, Emission::SessionsChanged(_)));
        assert!(has_sessions);
    }
}
