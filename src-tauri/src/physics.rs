//! Physics engine for pet movement and behavior
//!
//! Handles gravity, collision, wall-climbing,
//! and behavior selection (Task 3).

/// Physics constants (from doraemon/shimeji reference)
pub const GRAVITY: f64 = 2.0;
pub const BOUNCE: f64 = 0.3;
pub const MAX_VELOCITY: f64 = 15.0;
pub const DRAG_DAMPING: f64 = 0.95;

/// Physics state
#[derive(Debug, Default)]
pub struct PhysicsState {
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
}

/// Stub - will be implemented in Task 3
pub fn init_physics() -> PhysicsState {
    PhysicsState::default()
}
