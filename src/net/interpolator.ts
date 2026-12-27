import { TICK_MS } from '../engine/math';
import type { WorldSnapshot } from '../engine/types';

interface BufferedSnapshot {
  tick: number;
  receivedAt: number;
  world: WorldSnapshot;
}

/**
 * Adaptive Snapshot Interpolation Buffer for P2P Guests.
 * Decouples 60/120Hz rendering from asynchronous WebRTC packet arrivals so planes,
 * pilots, zeppelin, clouds, and bullets move monotonically with zero forward/backward jitter.
 */
export class SnapshotInterpolator {
  private buffer: BufferedSnapshot[] = [];
  private renderTick = 0;
  private initialized = false;
  private lastReceivedTick = -1;
  private lastArrivalMs = 0;
  private jitterMs = 15; // EWMA of inter-packet arrival jitter

  public reset(): void {
    this.buffer = [];
    this.renderTick = 0;
    this.initialized = false;
    this.lastReceivedTick = -1;
    this.lastArrivalMs = 0;
    this.jitterMs = 15;
  }

  public push(world: WorldSnapshot, nowMs = performance.now()): boolean {
    // Handle match reset / rematch where tick resets back to 0..5
    if (this.initialized && world.tick < this.lastReceivedTick - 10) {
      this.reset();
    }
    // Drop duplicate or out-of-order stale snapshots
    if (world.tick <= this.lastReceivedTick) {
      return false;
    }

    if (this.lastArrivalMs > 0) {
      const expectedGap = (world.tick - this.lastReceivedTick) * TICK_MS;
      const actualGap = nowMs - this.lastArrivalMs;
      const err = Math.abs(actualGap - expectedGap);
      this.jitterMs = this.jitterMs * 0.85 + Math.min(120, err) * 0.15;
    }
    this.lastArrivalMs = nowMs;
    this.lastReceivedTick = world.tick;

    this.buffer.push({ tick: world.tick, receivedAt: nowMs, world });
    if (this.buffer.length > 24) {
      this.buffer.splice(0, this.buffer.length - 24);
    }

    if (!this.initialized) {
      // Start slightly behind latest tick so we immediately have smooth interpolation headroom
      this.renderTick = Math.max(0, world.tick - 1.2);
      this.initialized = true;
    }
    return true;
  }

  /**
   * Advance the smooth monotonic Guest render clock and return a bracketed
   * { world, alpha } pair ready for GameRenderer.renderWorld(world, alpha).
   */
  public sample(dtMs: number): { world: WorldSnapshot; alpha: number } | null {
    if (!this.initialized || this.buffer.length === 0) return null;

    const latest = this.buffer[this.buffer.length - 1];
    const oldest = this.buffer[0];

    // Adaptive jitter buffer: ~1.35 ticks (67ms) on clean networks, up to 2.6 ticks on jittery Wi-Fi/4G
    const desiredDelayTicks = Math.max(1.3, Math.min(2.6, 1.15 + this.jitterMs / TICK_MS));
    const targetTick = latest.tick - desiredDelayTicks;
    const drift = targetTick - this.renderTick;

    // Smoothly bend playback rate to absorb clock drift & network jitter without snapping!
    let playbackRate = 1.0;
    if (Math.abs(drift) > 8) {
      // Large lag spike or tab-resume: snap cleanly once
      this.renderTick = Math.max(oldest.tick, targetTick);
    } else if (drift > 0.15) {
      // Falling slightly behind target: gently speed up (max +14%)
      playbackRate = 1.0 + Math.min(0.14, drift * 0.08);
    } else if (drift < -0.15) {
      // Getting too close to buffer edge: gently slow down (min -12%)
      playbackRate = 1.0 + Math.max(-0.12, drift * 0.08);
    }

    this.renderTick += (dtMs / TICK_MS) * playbackRate;

    // Clamp renderTick safely inside available snapshots (never extrapolate wildly or go backwards)
    if (this.renderTick > latest.tick) {
      this.renderTick = latest.tick;
    }
    if (this.renderTick < oldest.tick) {
      this.renderTick = oldest.tick;
    }

    // Prune old snapshots no longer needed (keep 1 snapshot <= renderTick)
    while (this.buffer.length > 2 && this.buffer[1].tick <= this.renderTick) {
      this.buffer.shift();
    }

    // Find bracketing snapshots: snapA.tick <= renderTick <= snapB.tick
    let snapA = this.buffer[0];
    let snapB = this.buffer[this.buffer.length - 1];
    for (let i = 0; i < this.buffer.length - 1; i++) {
      if (this.buffer[i].tick <= this.renderTick && this.buffer[i + 1].tick >= this.renderTick) {
        snapA = this.buffer[i];
        snapB = this.buffer[i + 1];
        break;
      }
    }

    const span = snapB.tick - snapA.tick;
    const alpha = span > 0 ? Math.max(0, Math.min(1, (this.renderTick - snapA.tick) / span)) : 1;

    // Populate prev* fields on snapB's view from snapA so GameRenderer's lerp(prev, curr, alpha)
    // produces exact monotonic 60/120Hz motion between snapA and snapB!
    const wA = snapA.world;
    const wB = snapB.world;

    for (let idx = 0; idx < 2; idx++) {
      const pA = wA.planes[idx];
      const pB = wB.planes[idx];
      // Don't interpolate across a respawn teleport (state 3 -> 0)
      if (pA.state === 3 && pB.state === 0) {
        pB.prevX = pB.x;
        pB.prevY = pB.y;
        pB.prevPilotX = pB.pilotFpX >> 6;
        pB.prevPilotY = pB.pilotFpY >> 6;
      } else {
        pB.prevX = pA.x;
        pB.prevY = pA.y;
        pB.prevPilotX = pA.pilotFpX >> 6;
        pB.prevPilotY = pA.pilotFpY >> 6;
      }
    }

    // Smoothly interpolate zeppelin & clouds between snapA and snapB
    const zepDiff = wB.zeppelinFpX - wA.zeppelinFpX;
    const interpZepFpX = Math.abs(zepDiff) < 4000 ? wA.zeppelinFpX + zepDiff * alpha : wB.zeppelinFpX;

    const interpClouds = wB.clouds.map((cB, i) => {
      const cA = wA.clouds[i];
      if (!cA || Math.abs(cB.x - cA.x) > 40) return cB;
      return { x: cA.x + (cB.x - cA.x) * alpha, y: cA.y + (cB.y - cA.y) * alpha, moveLeft: cB.moveLeft };
    });

    const blendedWorld: WorldSnapshot = {
      ...wB,
      zeppelinFpX: interpZepFpX - 16 * alpha, // offset renderer's internal +16*interp/64 step
      clouds: interpClouds,
    };

    return { world: blendedWorld, alpha };
  }
}
