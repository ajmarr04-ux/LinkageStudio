import {
  FOURBAR_PRESETS,
  analyzeFourBar,
  degToRad,
  getPresetById,
  normalizeAngleRad,
  solveFourBarPose,
  sweepFourBar,
  type Branch,
  type FourBarDiagnostics,
  type FourBarParams,
  type FourBarPose,
  type SweepMode,
  type SweepResult,
  type Unit,
} from '@linkage-studio/core';

export type JointId = 'O2' | 'O4' | 'A' | 'B' | 'P';
export type LockKey = 'O2' | 'O4' | 'a' | 'b' | 'c' | 'P';

export interface ParamLocks {
  O2: boolean;
  O4: boolean;
  a: boolean;
  b: boolean;
  c: boolean;
  P: boolean;
}

const MAX_HISTORY = 150;
const MIN_LINK_MM = 2;

function cloneParams(p: FourBarParams): FourBarParams {
  return {
    O2: [p.O2[0], p.O2[1]],
    O4: [p.O4[0], p.O4[1]],
    a: p.a,
    b: p.b,
    c: p.c,
    P: [p.P[0], p.P[1]],
    branch: p.branch,
    theta0: p.theta0,
  };
}

function paramsEqual(a: FourBarParams, b: FourBarParams): boolean {
  return (
    a.O2[0] === b.O2[0] &&
    a.O2[1] === b.O2[1] &&
    a.O4[0] === b.O4[0] &&
    a.O4[1] === b.O4[1] &&
    a.a === b.a &&
    a.b === b.b &&
    a.c === b.c &&
    a.P[0] === b.P[0] &&
    a.P[1] === b.P[1] &&
    a.branch === b.branch &&
    a.theta0 === b.theta0
  );
}

class StudioStore {
  params = $state<FourBarParams>(cloneParams(FOURBAR_PRESETS[0]!.params));
  presetId = $state<string | null>(FOURBAR_PRESETS[0]!.id);
  unit = $state<Unit>('mm');
  theme = $state<'light' | 'dark'>('light');
  activeTab = $state<'parameters' | 'diagnostics'>('parameters');

  // Animation & crank state
  theta = $state<number>(degToRad(40));
  playing = $state<boolean>(false);
  rpm = $state<number>(30);

  // Locks (FR-3)
  locks = $state<ParamLocks>({
    O2: false,
    O4: false,
    a: false,
    b: false,
    c: false,
    P: false,
  });

  // Display & snapping options (FR-4, FR-7, FR-9, FR-12, FR-15, FR-17)
  gridSnap = $state<boolean>(false);
  gridPitchMm = $state<number>(5);
  integerLengthSnap = $state<boolean>(false);
  sampleCount = $state<number>(720);
  tickIntervalDeg = $state<number>(15);
  showJointPaths = $state<boolean>(false);
  ghostCount = $state<number>(0);
  showFootprint = $state<boolean>(true);
  sweepMode = $state<SweepMode>('crank');
  transmissionWarningDeg = $state<number>(40);

  // Accessibility / selection
  selectedJoint = $state<JointId | null>(null);
  fitViewCounter = $state<number>(0);

  // Undo / Redo (FR-5)
  private undoStack = $state<FourBarParams[]>([]);
  private redoStack = $state<FourBarParams[]>([]);
  private txStartSnapshot: FourBarParams | null = null;

  // Derived kinematics (recomputed automatically on param / option change)
  sweep: SweepResult = $derived(
    sweepFourBar(this.params, {
      numSamples: this.sampleCount,
      mode: this.sweepMode,
    }),
  );

  pose: FourBarPose = $derived(solveFourBarPose(this.params, this.theta));

  diagnostics: FourBarDiagnostics = $derived(
    analyzeFourBar(this.params, this.sweep, {
      transmissionWarningDeg: this.transmissionWarningDeg,
    }),
  );

  groundLength: number = $derived(
    Math.hypot(this.params.O4[0] - this.params.O2[0], this.params.O4[1] - this.params.O2[1]),
  );

  canUndo: boolean = $derived(this.undoStack.length > 0);
  canRedo: boolean = $derived(this.redoStack.length > 0);

  private pushUndo(snapshot: FourBarParams): void {
    this.undoStack = [...this.undoStack.slice(-(MAX_HISTORY - 1)), snapshot];
    this.redoStack = [];
  }

  /** Begin a coalesced edit transaction (e.g. canvas drag or slider scrub). */
  beginTransaction(): void {
    if (!this.txStartSnapshot) {
      this.txStartSnapshot = cloneParams(this.params);
    }
  }

  /** Commit an active transaction to the undo stack if params actually changed. */
  commitTransaction(): void {
    if (this.txStartSnapshot) {
      if (!paramsEqual(this.txStartSnapshot, this.params)) {
        this.pushUndo(this.txStartSnapshot);
      }
      this.txStartSnapshot = null;
    }
  }

  /** Update params with automatic history recording (when outside a transaction). */
  updateParams(updater: (draft: FourBarParams) => void, recordHistory = true): void {
    const before = recordHistory && !this.txStartSnapshot ? cloneParams(this.params) : null;
    const next = cloneParams(this.params);
    updater(next);
    next.a = Math.max(MIN_LINK_MM, next.a);
    next.b = Math.max(MIN_LINK_MM, next.b);
    next.c = Math.max(MIN_LINK_MM, next.c);

    if (paramsEqual(this.params, next)) return;

    if (before) {
      this.pushUndo(before);
    }
    this.params = next;
    this.presetId = null;
  }

  loadPreset(id: string): void {
    const preset = getPresetById(id);
    if (!preset) return;
    this.commitTransaction();
    this.pushUndo(cloneParams(this.params));
    this.params = cloneParams(preset.params);
    this.presetId = preset.id;
    // Pick a sensible assembled crank angle for the loaded preset
    const testPose = solveFourBarPose(this.params, this.theta);
    if (!testPose.assembled) {
      // Find first assembled angle
      const sw = sweepFourBar(this.params, { numSamples: 360, mode: 'crank' });
      for (let i = 0; i < sw.sampleCount; i++) {
        if (sw.assembled[i] === 1) {
          this.theta = sw.thetas[i]!;
          break;
        }
      }
    }
    this.requestFitView();
  }

  undo(): void {
    this.commitTransaction();
    if (this.undoStack.length === 0) return;
    const prev = this.undoStack[this.undoStack.length - 1]!;
    this.redoStack = [...this.redoStack, cloneParams(this.params)];
    this.undoStack = this.undoStack.slice(0, -1);
    this.params = cloneParams(prev);
    this.presetId = null;
  }

  redo(): void {
    this.commitTransaction();
    if (this.redoStack.length === 0) return;
    const next = this.redoStack[this.redoStack.length - 1]!;
    this.undoStack = [...this.undoStack, cloneParams(this.params)];
    this.redoStack = this.redoStack.slice(0, -1);
    this.params = cloneParams(next);
    this.presetId = null;
  }

  toggleLock(key: LockKey): void {
    this.locks = { ...this.locks, [key]: !this.locks[key] };
  }

  toggleBranch(): void {
    this.updateParams((p) => {
      p.branch = (p.branch === 1 ? -1 : 1) as Branch;
    });
  }

  setThetaRad(rad: number): void {
    this.theta = normalizeAngleRad(rad);
  }

  stepCrankDeg(deltaDeg: number): void {
    this.playing = false;
    this.theta = normalizeAngleRad(this.theta + degToRad(deltaDeg));
  }

  togglePlay(): void {
    this.playing = !this.playing;
  }

  toggleTheme(): void {
    this.theme = this.theme === 'light' ? 'dark' : 'light';
  }

  requestFitView(): void {
    this.fitViewCounter += 1;
  }

  private snapCoord(v: number): number {
    if (!this.gridSnap) return v;
    const pitch = Math.max(0.5, this.gridPitchMm);
    return Math.round(v / pitch) * pitch;
  }

  private snapLen(v: number): number {
    if (!this.integerLengthSnap) return v;
    return Math.max(MIN_LINK_MM, Math.round(v));
  }

  /**
   * FR-1: Drag any joint or trace point on the canvas.
   * Respects FR-3 locks and FR-4 snapping.
   */
  dragJointTo(joint: JointId, worldX: number, worldY: number): void {
    const x = this.snapCoord(worldX);
    const y = this.snapCoord(worldY);
    const curPose = this.pose;

    if (joint === 'O2') {
      if (this.locks.O2) return;
      this.updateParams((p) => {
        p.O2 = [x, y];
      });
      return;
    }

    if (joint === 'O4') {
      if (this.locks.O4) return;
      this.updateParams((p) => {
        p.O4 = [x, y];
      });
      return;
    }

    if (joint === 'A') {
      const dx = x - this.params.O2[0];
      const dy = y - this.params.O2[1];
      const dist = Math.hypot(dx, dy);
      if (dist < MIN_LINK_MM) return;

      // Update crank angle to follow pointer
      const newTheta = normalizeAngleRad(Math.atan2(dy, dx));
      this.theta = newTheta;

      // If crank length 'a' is unlocked, recompute 'a' (and 'b' if B is valid and unlocked)
      if (!this.locks.a) {
        const newA = this.snapLen(dist);
        const newAx = this.params.O2[0] + newA * Math.cos(newTheta);
        const newAy = this.params.O2[1] + newA * Math.sin(newTheta);
        this.updateParams((p) => {
          p.a = newA;
          if (curPose.assembled && !this.locks.b) {
            p.b = this.snapLen(Math.hypot(curPose.B[0] - newAx, curPose.B[1] - newAy));
          }
        });
      }
      return;
    }

    if (joint === 'B') {
      if (!curPose.assembled) return;
      if (this.locks.b && this.locks.c) return;

      const ax = curPose.A[0];
      const ay = curPose.A[1];
      const o4x = this.params.O4[0];
      const o4y = this.params.O4[1];

      let targetX = x;
      let targetY = y;

      // If one of b or c is locked, project pointer onto that link's circle
      if (this.locks.b && !this.locks.c) {
        const ang = Math.atan2(y - ay, x - ax);
        targetX = ax + this.params.b * Math.cos(ang);
        targetY = ay + this.params.b * Math.sin(ang);
      } else if (this.locks.c && !this.locks.b) {
        const ang = Math.atan2(y - o4y, x - o4x);
        targetX = o4x + this.params.c * Math.cos(ang);
        targetY = o4y + this.params.c * Math.sin(ang);
      }

      const newB = this.locks.b ? this.params.b : this.snapLen(Math.hypot(targetX - ax, targetY - ay));
      const newC = this.locks.c
        ? this.params.c
        : this.snapLen(Math.hypot(targetX - o4x, targetY - o4y));

      // Keep the branch consistent with the side of A->O4 that target B is on
      const cross = (o4x - ax) * (targetY - ay) - (o4y - ay) * (targetX - ax);
      const branch: Branch = cross >= 0 ? 1 : -1;

      this.updateParams((p) => {
        p.b = newB;
        p.c = newC;
        p.branch = branch;
      });
      return;
    }

    if (joint === 'P') {
      if (this.locks.P || !curPose.assembled) return;
      const ax = curPose.A[0];
      const ay = curPose.A[1];
      const bx = curPose.B[0];
      const by = curPose.B[1];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 1e-6) return;
      const ex = (bx - ax) / len;
      const ey = (by - ay) / len;
      const rx = x - ax;
      const ry = y - ay;
      let u = rx * ex + ry * ey;
      let v = -rx * ey + ry * ex;
      if (this.integerLengthSnap) {
        u = Math.round(u);
        v = Math.round(v);
      }
      this.updateParams((p) => {
        p.P = [u, v];
      });
    }
  }
}

export const studio = new StudioStore();
