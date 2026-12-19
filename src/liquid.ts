import {clamp} from "./types.ts";

// MAC grid. Each face belongs to the cell immediately left of / above it.
// The liquid has its own momentum, independent of the much lighter wind.
export class Liquid {
  readonly mass: Float32Array;
  readonly flowX: Float32Array;
  readonly flowY: Float32Array;
  private readonly wet: Int32Array;
  private readonly right: Float32Array;
  private readonly down: Float32Array;
  private readonly pressure: Float32Array;
  private readonly budget: Float32Array;
  private readonly downhill: Int16Array;
  private count = 0;
  private flip = false;

  constructor(size: number, private readonly cols: number) {
    this.mass = new Float32Array(size);
    this.flowX = new Float32Array(size);
    this.flowY = new Float32Array(size);
    this.wet = new Int32Array(size);
    this.right = new Float32Array(size);
    this.down = new Float32Array(size);
    this.pressure = new Float32Array(size);
    this.budget = new Float32Array(size);
    this.downhill = new Int16Array(size);
  }

  begin() {
    this.count = 0;
  }

  // Called in scan order for mobile liquid only. The previous tick's actual
  // face transfers give the incoming and outgoing momentum at this cell.
  predict(i: number, gx: number, gy: number, windX: number, windY: number, scale: number) {
    this.wet[this.count++] = i;
    const c = this.cols, x = this.right, y = this.down;
    const m = this.mass[i];
    const incoming = Math.max(0, x[i-1]) - Math.min(0, x[i]) + Math.max(0, y[i-c]) - Math.min(0, y[i]);
    const outgoing = Math.max(0, x[i]) - Math.min(0, x[i-1]) + Math.max(0, y[i]) - Math.min(0, y[i-c]);
    const inertia = .91 / Math.max(.02, m * 2 + outgoing - incoming);
    // Reuse the output buffers for cell velocities until the projection.
    const limit = Math.min(1, scale);
    this.flowX[i] = clamp((x[i-1] + x[i]) * inertia + (.19 * gx + .12 * windX) * scale, -limit, limit);
    this.flowY[i] = clamp((y[i-c] + y[i]) * inertia + (.19 * gy + .12 * windY) * scale, -limit, limit);
    this.downhill[i] = Math.abs(gx) > Math.abs(gy) ? Math.sign(gx) : Math.sign(gy) * c;
    if (m < .1) this.pressure[i] = 0;
    this.budget[i] = m;
  }

  private face(i: number, j: number, velocity: Float32Array, support: boolean): number {
    const m = this.mass;
    let v = this.budget[j] ? (velocity[i] + velocity[j]) * .5 : velocity[i];
    if (j < i) v = -v;
    // Free-surface head along a ledge spreads even a one-cell film. A
    // freely falling drop has no support and keeps its shape.
    if (support && m[i] > m[j]) v += .18 * (m[i] - m[j]);
    return Math.max(0, v) * m[i];
  }

  step(solid: Float32Array, threshold: number, heat: Float32Array) {
    const {cols: c, mass: m, wet, count, right: x, down: y, pressure: p, budget} = this;
    x.fill(0);
    y.fill(0);
    for (let k = 0; k < count; k++) {
      const i = wet[k];
      const step = this.downhill[i];
      const supported = solid[i+step] >= threshold || m[i+step] > .99;
      const supportY = supported && Math.abs(step) === c;
      const supportX = supported && Math.abs(step) === 1;
      if (solid[i+1] < threshold) x[i] += this.face(i, i+1, this.flowX, supportY);
      if (solid[i-1] < threshold) x[i-1] -= this.face(i, i-1, this.flowX, supportY);
      if (solid[i+c] < threshold) y[i] += this.face(i, i+c, this.flowY, supportX);
      if (solid[i-c] < threshold) y[i-c] -= this.face(i, i-c, this.flowY, supportX);
    }

    // Warm-start from the preceding pressure. Deep columns can take many
    // iterations to communicate their full head through a submerged passage.
    for (let k = 0; k < count; k++) {
      const i = wet[k];
      if (!p[i]) continue;
      if (solid[i-1] < threshold) x[i-1] -= p[i];
      if (solid[i+1] < threshold) x[i] += p[i];
      if (solid[i-c] < threshold) y[i-c] -= p[i];
      if (solid[i+c] < threshold) y[i] += p[i];
    }

    // Project the predicted flux onto the available volume. Pressure is
    // non-negative at a free surface. A wall has zero normal flow. Iterate
    // in both directions so the head of a column can drive a lateral jet.
    // Successive over-relaxation accelerates convergence in deep water.
    for (let pass = 0; pass < 8; pass++) {
      for (let k = 0; k < count; k++) {
        const i = wet[pass & 1 ? k : count-1-k];
        const excess = m[i] - 1 + x[i-1] - x[i] + y[i-c] - y[i];
        if (excess <= 0 && !p[i]) continue;
        const l = solid[i-1] < threshold, r = solid[i+1] < threshold;
        const u = solid[i-c] < threshold, d = solid[i+c] < threshold;
        const faces = Number(l) + Number(r) + Number(u) + Number(d);
        if (!faces) continue;
        const correction = Math.max(-p[i], 1.45 * excess / faces);
        p[i] += correction;
        if (l) x[i-1] -= correction;
        if (r) x[i] += correction;
        if (u) y[i-c] -= correction;
        if (d) y[i] += correction;
      }
    }

    // Traverse downstream first to vacate space for the next cell. The
    // original budget prevents a packet moving twice. Alternating the
    // sweeps cancels directional bias when several faces compete for room.
    this.flowX.fill(0);
    this.flowY.fill(0);
    this.flip = !this.flip;
    for (let pass = 0; pass < 4; pass++) {
      const dir = this.flip ? pass : 3-pass;
      const positive = dir % 2 === 0;
      const stride = dir < 2 ? c : 1;
      const flux = dir < 2 ? y : x;
      const flow = dir < 2 ? this.flowY : this.flowX;
      for (let k = 0; k < count; k++) {
        const i = wet[positive ? count-1-k : k];
        const j = positive ? i+stride : i-stride;
        const face = positive ? i : j;
        const requested = positive ? flux[face] : -flux[face];
        if (requested <= 0) continue;
        const amount = Math.min(requested, budget[i], m[i], 1 - m[j]);
        flux[face] = positive ? amount : -amount;
        // Carried heat mixes with the destination medium. Its heat
        // capacity is one ambient unit plus the water already present.
        heat[j] += (heat[i] - heat[j]) * amount / (1 + m[j] + amount);
        m[i] -= amount;
        m[j] += amount;
        budget[i] -= amount;
        flow[i] += flux[face];
      }
    }
    for (let k = 0; k < count; k++) budget[wet[k]] = 0;
  }
}
