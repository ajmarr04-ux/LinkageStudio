import { isFourBarCrankGrashofFast, type Branch, type MechanismType } from '@linkage-studio/core';
import type { AtlasSeed } from './atlas.js';
import { branchCountForMechanismType, dimForMechanismType } from './constraints.js';
import {
  copyFitness,
  createEmptyFitness,
  isBetterDeb,
  MechanismEvaluator,
  type FitnessResult,
} from './fitness.js';
import { SeededRNG } from './prng.js';
import type { SearchBounds } from './types.js';

export interface DEIndividual {
  x: Float64Array;
  branches: Branch[];
  F: number;
  CR: number;
  fitness: FitnessResult;
}

export interface JDEConfig {
  mechanismType: MechanismType;
  popSize: number;
  seed: number;
  bounds: SearchBounds;
  fullRotation: boolean;
}

/**
 * Self-adaptive Differential Evolution (jDE, current-to-best/1/bin) with Deb's feasibility rules.
 * Generalized for 4-bar (9D, 1 branch) and 6-bars (15D, 2 branches).
 * Supports seeding from Stage 1 atlas matches, Grashof + Loop-2-aware random initialization,
 * locked dimensions (fixed pivots), and island migration.
 */
export class JDEIsland {
  readonly mechanismType: MechanismType;
  readonly dim: number;
  readonly branchCount: number;
  readonly pop: DEIndividual[];
  readonly rng: SeededRNG;
  readonly bounds: SearchBounds;
  readonly fullRotation: boolean;
  generation = 0;
  bestIndex = 0;

  private readonly trialVec: Float64Array;
  private readonly trialFit = createEmptyFitness();

  constructor(
    config: JDEConfig,
    evaluator: MechanismEvaluator,
    atlasSeeds: readonly AtlasSeed[] = [],
  ) {
    this.mechanismType = config.mechanismType;
    this.dim = dimForMechanismType(config.mechanismType);
    this.branchCount = branchCountForMechanismType(config.mechanismType);
    this.rng = new SeededRNG(config.seed);
    this.bounds = config.bounds;
    this.fullRotation = config.fullRotation;
    this.trialVec = new Float64Array(this.dim);
    this.pop = new Array(config.popSize);

    const seedCount = Math.min(atlasSeeds.length, Math.floor(config.popSize * 0.75));

    for (let i = 0; i < config.popSize; i++) {
      const x = new Float64Array(this.dim);
      let branches: Branch[] =
        this.branchCount === 1
          ? [this.rng.next() < 0.5 ? 1 : -1]
          : [this.rng.next() < 0.5 ? 1 : -1, this.rng.next() < 0.5 ? 1 : -1];
      const fitness = createEmptyFitness();

      if (i < seedCount) {
        const s = atlasSeeds[i]!;
        for (let d = 0; d < this.dim; d++) {
          x[d] = this.clamp(d, s.vector[d]!);
        }
        branches = [...s.branches];
        evaluator.evaluate(x, branches, fitness);
      } else {
        this.sampleRandomIndividual(x);
        evaluator.evaluate(x, branches, fitness);
      }

      this.pop[i] = {
        x,
        branches,
        F: 0.5,
        CR: 0.9,
        fitness,
      };
    }

    this.recomputeBestIndex();
  }

  private clamp(dim: number, val: number): number {
    const lo = this.bounds.min[dim]!;
    const hi = this.bounds.max[dim]!;
    if (val < lo) return lo;
    if (val > hi) return hi;
    return val;
  }

  /**
   * Sample a random individual inside bounds; when fullRotation is enabled,
   * bias Loop 1 into the Grashof region and (for 6-bars) bias Loop 2 lengths so Loop 2 assembles.
   */
  private sampleRandomIndividual(out: Float64Array): void {
    const min = this.bounds.min;
    const max = this.bounds.max;
    const is6 = this.mechanismType !== 'fourbar';
    const aIdx = is6 ? 6 : 4;
    const bIdx = is6 ? 7 : 5;
    const cIdx = is6 ? 8 : 6;
    const maxAttempts = this.fullRotation ? 24 : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      for (let d = 0; d < this.dim; d++) {
        out[d] = this.rng.range(min[d]!, max[d]!);
      }
      if (!this.fullRotation) return;
      const dist = Math.hypot(out[2]! - out[0]!, out[3]! - out[1]!);
      if (isFourBarCrankGrashofFast(dist, out[aIdx]!, out[bIdx]!, out[cIdx]!)) {
        if (is6) {
          // Bias Loop 2 bar lengths (indices 11, 12) to comfortably span |O6 - O4|
          const d46 = Math.hypot(out[4]! - out[2]!, out[5]! - out[3]!);
          const drvMag = Math.hypot(out[9]!, out[10]!);
          const approxSpan = Math.max(min[11]!, d46 * 0.75 + drvMag * 0.4);
          out[11] = this.clamp(11, approxSpan * this.rng.range(0.6, 1.3));
          out[12] = this.clamp(12, approxSpan * this.rng.range(0.6, 1.3));
        }
        return;
      }
    }

    // Fallback: explicitly shrink crank a so Loop 1 satisfies Grashof
    const dist = Math.max(min[aIdx]!, Math.hypot(out[2]! - out[0]!, out[3]! - out[1]!));
    const b = out[bIdx]!;
    const c = out[cIdx]!;
    const maxA = Math.min(dist, b, c) * 0.7;
    const sumBC = b + c;
    const diffBC = Math.abs(b - c);
    const feasibleA = Math.min(maxA, (sumBC - dist) * 0.45, (dist - diffBC) * 0.45);
    if (feasibleA > min[aIdx]!) {
      out[aIdx] = this.rng.range(min[aIdx]!, feasibleA);
    }
    if (is6) {
      const d46 = Math.hypot(out[4]! - out[2]!, out[5]! - out[3]!);
      const drvMag = Math.hypot(out[9]!, out[10]!);
      const approxSpan = Math.max(min[11]!, d46 * 0.8 + drvMag * 0.45);
      out[11] = this.clamp(11, approxSpan * this.rng.range(0.7, 1.3));
      out[12] = this.clamp(12, approxSpan * this.rng.range(0.7, 1.3));
    }
  }

  private recomputeBestIndex(): void {
    let best = 0;
    for (let i = 1; i < this.pop.length; i++) {
      if (isBetterDeb(this.pop[i]!.fitness, this.pop[best]!.fitness)) {
        best = i;
      }
    }
    this.bestIndex = best;
  }

  /**
   * Advance the jDE island by one generation (current-to-best/1/bin with self-adaptive F and CR).
   */
  stepGeneration(evaluator: MechanismEvaluator): void {
    const n = this.pop.length;
    const best = this.pop[this.bestIndex]!;
    const min = this.bounds.min;
    const max = this.bounds.max;
    const dim = this.dim;
    const tau1 = 0.1;
    const tau2 = 0.1;

    for (let i = 0; i < n; i++) {
      const ind = this.pop[i]!;

      // Self-adapt F and CR (Brest et al. jDE)
      const F = this.rng.next() < tau1 ? 0.1 + 0.9 * this.rng.next() : ind.F;
      const CR = this.rng.next() < tau2 ? this.rng.next() : ind.CR;

      let r1 = this.rng.int(n);
      while (r1 === i) r1 = this.rng.int(n);
      let r2 = this.rng.int(n);
      while (r2 === i || r2 === r1) r2 = this.rng.int(n);

      const xI = ind.x;
      const xBest = best.x;
      const x1 = this.pop[r1]!.x;
      const x2 = this.pop[r2]!.x;

      const jRand = this.rng.int(dim);
      const trial = this.trialVec;

      for (let d = 0; d < dim; d++) {
        const lo = min[d]!;
        const hi = max[d]!;
        if (lo === hi) {
          trial[d] = lo;
          continue;
        }
        if (d === jRand || this.rng.next() < CR) {
          let val = xI[d]! + F * (xBest[d]! - xI[d]!) + F * (x1[d]! - x2[d]!);
          if (val < lo) val = lo + (lo - val) * 0.5;
          if (val > hi) val = hi - (val - hi) * 0.5;
          if (val < lo) val = lo;
          if (val > hi) val = hi;
          trial[d] = val;
        } else {
          trial[d] = xI[d]!;
        }
      }

      // Occasionally flip one branch with small probability
      const trialBranches: Branch[] = [...ind.branches];
      if (this.rng.next() < 0.03) {
        const bIdx = this.branchCount === 1 ? 0 : this.rng.int(this.branchCount);
        trialBranches[bIdx] = trialBranches[bIdx] === 1 ? -1 : 1;
      }

      evaluator.evaluate(trial, trialBranches, this.trialFit);

      if (isBetterDeb(this.trialFit, ind.fitness)) {
        xI.set(trial);
        ind.branches = trialBranches;
        ind.F = F;
        ind.CR = CR;
        copyFitness(this.trialFit, ind.fitness);

        if (isBetterDeb(ind.fitness, this.pop[this.bestIndex]!.fitness)) {
          this.bestIndex = i;
        }
      }
    }

    this.generation++;
  }

  /**
   * Export top k individuals for island migration.
   */
  exportBest(k = 3): Array<{ x: Float64Array; branches: Branch[] }> {
    const indices = Array.from({ length: this.pop.length }, (_, idx) => idx);
    indices.sort((a, b) =>
      isBetterDeb(this.pop[a]!.fitness, this.pop[b]!.fitness)
        ? -1
        : isBetterDeb(this.pop[b]!.fitness, this.pop[a]!.fitness)
          ? 1
          : 0,
    );
    return indices.slice(0, k).map((idx) => ({
      x: new Float64Array(this.pop[idx]!.x),
      branches: [...this.pop[idx]!.branches],
    }));
  }

  /**
   * Replace the worst individuals with incoming migrants from peer islands.
   */
  importMigrants(
    migrants: ReadonlyArray<{ x: Float64Array; branches: Branch[] }>,
    evaluator: MechanismEvaluator,
  ): void {
    if (migrants.length === 0) return;
    const indices = Array.from({ length: this.pop.length }, (_, idx) => idx);
    indices.sort((a, b) =>
      isBetterDeb(this.pop[a]!.fitness, this.pop[b]!.fitness)
        ? 1
        : isBetterDeb(this.pop[b]!.fitness, this.pop[a]!.fitness)
          ? -1
          : 0,
    );

    const count = Math.min(migrants.length, Math.floor(this.pop.length * 0.2));
    for (let i = 0; i < count; i++) {
      const dst = this.pop[indices[i]!]!;
      const m = migrants[i]!;
      for (let d = 0; d < this.dim; d++) {
        dst.x[d] = this.clamp(d, m.x[d]!);
      }
      dst.branches = [...m.branches];
      evaluator.evaluate(dst.x, dst.branches, dst.fitness);
    }
    this.recomputeBestIndex();
  }
}
