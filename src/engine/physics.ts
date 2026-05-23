// Physics engine — Shimeji-based desktop pet physics
// Adapted from repos/doraemon/src/renderer/core/engine/shimeji.ts

export const PHYSICS = {
  GRAVITY: 2,
  RESISTANCE_X: 0.05,
  RESISTANCE_Y: 0.1,
  BOUNCE: 0.3,
  MAX_VELOCITY: 15,
  DRAG_DAMPING: 0.95,
  WALK_SPEED: 2,
  RUN_SPEED: 4,
  DASH_SPEED: 8,
  CLIMB_SPEED: 2,
  CEILING_SPEED: 2,
  JUMP_VELOCITY: -20,
  GROUND_MARGIN: 50,
  AUTO_CLIMB_CHANCE: 0.5,
  CLIMB_DURATION_MIN: 2000,
  CLIMB_DURATION_MAX: 5000,
} as const;

export interface Vec2 {
  x: number;
  y: number;
}

export interface PhysicsState {
  position: Vec2;
  velocity: Vec2;
  isOnGround: boolean;
  isOnWall: "left" | "right" | null;
  isOnCeiling: boolean;
  facingRight: boolean;
  isDragging: boolean;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export class PhysicsEngine {
  state: PhysicsState;
  screenWidth: number;
  screenHeight: number;

  constructor(screenWidth: number, screenHeight: number) {
    this.screenWidth = Math.max(0, screenWidth);
    this.screenHeight = Math.max(0, screenHeight);

    const groundY = this.screenHeight - PHYSICS.GROUND_MARGIN;

    this.state = {
      position: {
        x: Math.random() * this.screenWidth,
        y: groundY,
      },
      velocity: { x: 0, y: 0 },
      isOnGround: true,
      isOnWall: null,
      isOnCeiling: false,
      facingRight: Math.random() > 0.5,
      isDragging: false,
    };
  }

  updateScreenSize(width: number, height: number): void {
    this.screenWidth = Math.max(0, width);
    this.screenHeight = Math.max(0, height);
  }

  setDragging(dragging: boolean): void {
    if (dragging && !this.state.isDragging) {
      this.state.velocity.x = 0;
      this.state.velocity.y = 0;
      this.state.isOnGround = false;
      this.state.isOnWall = null;
      this.state.isOnCeiling = false;
    } else if (!dragging && this.state.isDragging) {
      this.state.isOnGround = false;
      this.state.isOnWall = null;
      this.state.isOnCeiling = false;
    }
    this.state.isDragging = dragging;
  }

  tick(): void {
    if (this.state.isDragging) {
      this.state.velocity.x *= PHYSICS.DRAG_DAMPING;
      this.state.velocity.y *= PHYSICS.DRAG_DAMPING;
    }

    this.state.velocity.y += PHYSICS.GRAVITY;

    this.state.velocity.x *= 1 - PHYSICS.RESISTANCE_X;
    this.state.velocity.y *= 1 - PHYSICS.RESISTANCE_Y;

    this.state.velocity.x = clamp(
      this.state.velocity.x,
      -PHYSICS.MAX_VELOCITY,
      PHYSICS.MAX_VELOCITY,
    );
    this.state.velocity.y = clamp(
      this.state.velocity.y,
      -PHYSICS.MAX_VELOCITY,
      PHYSICS.MAX_VELOCITY,
    );

    this.state.position.x += this.state.velocity.x;
    this.state.position.y += this.state.velocity.y;

    this.checkBoundaries();
  }

  jump(): void {
    if (this.state.isOnGround) {
      this.state.velocity.y = PHYSICS.JUMP_VELOCITY;
      this.state.isOnGround = false;
    }
  }

  autoClimb(): boolean {
    if (!this.state.isOnWall) return false;

    if (Math.random() < PHYSICS.AUTO_CLIMB_CHANCE) {
      this.state.velocity.x = 0;
      this.state.velocity.y = -PHYSICS.CLIMB_SPEED;
      return true;
    }

    return false;
  }

  setWalking(direction: number): void {
    if (direction > 0) {
      this.state.velocity.x = PHYSICS.WALK_SPEED;
      this.state.facingRight = true;
    } else if (direction < 0) {
      this.state.velocity.x = -PHYSICS.WALK_SPEED;
      this.state.facingRight = false;
    } else {
      this.state.velocity.x = 0;
    }
  }

  stopWalking(): void {
    this.state.velocity.x = 0;
  }

  getPosition(): Vec2 {
    return { ...this.state.position };
  }

  getVelocity(): Vec2 {
    return { ...this.state.velocity };
  }

  private checkBoundaries(): void {
    const groundY = Math.max(0, this.screenHeight - PHYSICS.GROUND_MARGIN);

    if (this.state.position.y >= groundY) {
      if (this.state.velocity.y >= 0) {
        this.state.position.y = groundY;
        this.state.velocity.y = 0;
        this.state.isOnGround = true;
        this.state.isOnCeiling = false;
      } else {
        this.state.position.y = groundY;
      }
    } else {
      this.state.isOnGround = false;
    }

    if (this.state.position.x <= 0) {
      this.state.position.x = 0;
      this.state.velocity.x = 0;
      this.state.isOnWall = "left";
      this.state.facingRight = true;
    } else if (this.state.position.x >= this.screenWidth) {
      this.state.position.x = this.screenWidth;
      this.state.velocity.x = 0;
      this.state.isOnWall = "right";
      this.state.facingRight = false;
    } else {
      this.state.isOnWall = null;
    }

    if (this.state.position.y <= 0) {
      this.state.position.y = 0;
      this.state.velocity.y = Math.abs(this.state.velocity.y) * PHYSICS.BOUNCE;
      this.state.isOnCeiling = true;
      this.state.isOnGround = false;
    } else {
      this.state.isOnCeiling = false;
    }
  }
}
