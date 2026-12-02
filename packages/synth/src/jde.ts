import { isFourBarCrankGrashofFast, type Branch } from '@linkage-studio/core';
import type { AtlasSeed } from './atlas.js';
import { FOURBAR_DIM } from './constraints.js';
import {
  copyFitness,
  createEmptyFitness,
  FourBarEvaluator,
  isBetterDeb,
  type FitnessResult,
} from './fitness.js';
import { SeededRNG } from './prng.js';
import type { SearchBounds } from './types.js';

export interface DEIndividual {
  x: Float64Array;
  branch: Branch;
  F: number;
  CR: number;
  fitness: FitnessResult;
}

export interface JDEConfig {
  popSize: number;
  seed: number;
  bounds: SearchBounds;
  fullRotation: boolean;
}

/**
 * Self-adaptive Differential Evolution (jDE, current-to-best/1/bin) with Deb's feasibility rules.
 * Supports seeding from Stage 1 atlas matches, Grashof-biased random initialization,
 * and island migration (exportBest / importMigrants).
 */
export class JDEIsland {
  readonly pop: DEIndividual[];
  readonly rng: SeededRNG;
  readonly bounds: SearchBounds;
  readonly fullRotation: boolean;
  generation = 0;
  bestIndex = 0;

  private readonly trialVec = new Float64Array(FOURBAR_DIM);
  private readonly trialFit = createEmptyFitness();

  constructor(
    config: JDEConfig,
    evaluator: FourBarEvaluator,
    atlasSeeds: readonly AtlasSeed[] = [],
  ) {
    this.rng = new SeededRNG(config.seed);
    this.bounds = config.bounds;
    this.fullRotation = config.fullRotation;
    this.pop = new Array(config.popSize);

    const seedCount = Math.min(atlasSeeds.length, Math.floor(config.popSize * 0.75));

    for (let i = 0; i < config.popSize; i++) {
      const x = new Float64Array(FOURBAR_DIM);
      let branch: Branch = this.rng.next() < 0.5 ? 1 : -1;
      const fitness = createEmptyFitness();

      if (i < seedCount) {
        const s = atlasSeeds[i]!;
        for (let d = 0; d < FOURBAR_DIM; d++) {
          x[d] = this.clamp(d, s.vector[d]!);
        }
        branch = s.branch;
        evaluator.evaluate(x, branch, fitness);
      } else {
        this.sampleRandomIndividual(x);
        evaluator.evaluate(x, branch, fitness);
      }

      this.pop[i] = {
        x,
        branch,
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
   * retry up to 20 times to start inside the Grashof full-rotation region.
   */
  private sampleRandomIndividual(out: Float64Array): void {
    const min = this.bounds.min;
    const max = this.bounds.max;
    const maxAttempts = this.fullRotation ? 24 : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      for (let d = 0; d < FOURBAR_DIM; d++) {
        out[d] = this.rng.range(min[d]!, max[d]!);
      }
      if (!this.fullRotation) return;
      const dist = Math.hypot(out[2]! - out[0]!, out[3]! - out[1]!);
      if (isFourBarCrankGrashofFast(dist, out[4]!, out[5]!, out[6]!)) {
        return;
      }
    }

    // Fallback: explicitly shrink crank a so it satisfies Grashof
    const dist = Math.max(min[4]!, Math.hypot(out[2]! - out[0]!, out[3]! - out[1]!));
    const b = out[5]!;
    const c = out[6]!;
    const maxA = Math.min(dist, b, c) * 0.7;
    const sumBC = b + c;
    const diffBC = Math.abs(b - c);
    const feasibleA = Math.min(maxA, (sumBC - dist) * 0.45, (dist - diffBC) * 0.45);
    if (feasibleA > min[4]!) {
      out[4] = this.rng.range(min[4]!, feasibleA);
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
  stepGeneration(evaluator: FourBarEvaluator): void {
    const n = this.pop.length;
    const best = this.pop[this.bestIndex]!;
    const min = this.bounds.min;
    const max = this.bounds.max;
    const tau1 = 0.1;
    const tau2 = 0.1;

    for (let i = 0; i < n; i++) {
      const ind = this.pop[i]!;

      // Self-adapt F and CR (Brest et al. jDE)
      const F = this.rng.next() < tau1 ? 0.1 + 0.9 * this.rng.next() : ind.F;
      const CR = this.rng.next() < tau2 ? this.rng.next() : ind.CR;

      // Pick distinct r1, r2 != i
      let r1 = this.rng.int(n);
      while (r1 === i) r1 = this.rng.int(n);
      let r2 = this.rng.int(n);
      while (r2 === i || r2 === r1) r2 = this.rng.int(n);

      const xI = ind.x;
      const xBest = best.x;
      const x1 = this.pop[r1]!.x;
      const x2 = this.pop[r2]!.x;

      const jRand = this.rng.int(FOURBAR_DIM);
      const trial = this.trialVec;

      for (let d = 0; d < FOURBAR_DIM; d++) {
        if (d === jRand || this.rng.next() < CR) {
          // current-to-best/1
          let val = xI[d]! + F * (xBest[d]! - xI[d]!) + F * (x1[d]! - x2[d]!);
          // Bounce-back boundary handling
          const lo = min[d]!;
          const hi = max[d]!;
          if (val < lo) val = lo + (lo - val) * 0.5;
          if (val > hi) val = hi - (val - hi) * 0.5;
          if (val < lo) val = lo;
          if (val > hi) val = hi;
          trial[d] = val;
        } else {
          trial[d] = xI[d]!;
        }
      }

      // Occasionally flip branch with small probability
      const trialBranch: Branch = this.rng.next() < 0.03 ? (ind.branch === 1 ? -1 : 1) : ind.branch;

      evaluator.evaluate(trial, trialBranch, this.trialFit);

      if (isBetterDeb(this.trialFit, ind.fitness)) {
        xI.set(trial);
        ind.branch = trialBranch;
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
  exportBest(k = 3): Array<{ x: Float64Array; branch: Branch }> {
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
      branch: this.pop[idx]!.branch,
    }));
  }

  /**
   * Replace the worst individuals with incoming migrants from peer islands.
   */
  importMigrants(
    migrants: ReadonlyArray<{ x: Float64Array; branch: Branch }>,
    evaluator: FourBarEvaluator,
  ): void {
    if (migrants.length === 0) return;
    const indices = Array.from({ length: this.pop.length }, (_, idx) => idx);
    // Worst first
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
      for (let d = 0; d < FOURBAR_DIM; d++) {
        dst.x[d] = this.clamp(d, m.x[d]!);
      }
      dst.branch = m.branch;
      evaluator.evaluate(dst.x, dst.branch, dst.fitness);
    }
    this.recomputeBestIndex();
  }
}
