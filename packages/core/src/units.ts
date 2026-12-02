import type { Unit } from './types.js';

export const MM_PER_INCH = 25.4;
export const TWO_PI = Math.PI * 2;
export const N_PER_LBF = 4.4482216152605;
export const NM_PER_IN_LBF = 0.1129848290276167;
export const KG_PER_LBM = 0.45359237;
export const G_STANDARD = 9.80665;

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function rpmToRadPerSec(rpm: number): number {
  return (rpm * TWO_PI) / 60;
}

export function radPerSecToRpm(omega: number): number {
  return (omega * 60) / TWO_PI;
}

/** Normalize angle in radians to [0, 2*pi) */
export function normalizeAngleRad(rad: number): number {
  const m = rad % TWO_PI;
  return m < 0 ? m + TWO_PI : m;
}

export function mmToDisplay(mm: number, unit: Unit): number {
  return unit === 'in' ? mm / MM_PER_INCH : mm;
}

export function displayToMm(value: number, unit: Unit): number {
  return unit === 'in' ? value * MM_PER_INCH : value;
}

export function forceToDisplay(newtons: number, unit: Unit): number {
  return unit === 'in' ? newtons / N_PER_LBF : newtons;
}

export function displayToForce(value: number, unit: Unit): number {
  return unit === 'in' ? value * N_PER_LBF : value;
}

export function torqueToDisplay(nm: number, unit: Unit): number {
  return unit === 'in' ? nm / NM_PER_IN_LBF : nm;
}

export function displayToTorque(value: number, unit: Unit): number {
  return unit === 'in' ? value * NM_PER_IN_LBF : value;
}

export function stiffnessToDisplay(nPerMm: number, unit: Unit): number {
  // N/mm -> lbf/in = (1/N_PER_LBF) * MM_PER_INCH
  return unit === 'in' ? (nPerMm * MM_PER_INCH) / N_PER_LBF : nPerMm;
}

export function displayToStiffness(value: number, unit: Unit): number {
  return unit === 'in' ? (value * N_PER_LBF) / MM_PER_INCH : value;
}

export function massToDisplay(kg: number, unit: Unit): number {
  return unit === 'in' ? kg / KG_PER_LBM : kg;
}

export function displayToMass(value: number, unit: Unit): number {
  return unit === 'in' ? value * KG_PER_LBM : value;
}

export function forceUnitLabel(unit: Unit): string {
  return unit === 'in' ? 'lbf' : 'N';
}

export function torqueUnitLabel(unit: Unit): string {
  return unit === 'in' ? 'in·lbf' : 'N·m';
}

export function speedUnitLabel(unit: Unit): string {
  return unit === 'in' ? 'in/s' : 'mm/s';
}

export function accelUnitLabel(unit: Unit): string {
  return unit === 'in' ? 'in/s²' : 'mm/s²';
}

export function stiffnessUnitLabel(unit: Unit): string {
  return unit === 'in' ? 'lbf/in' : 'N/mm';
}

export function massUnitLabel(unit: Unit): string {
  return unit === 'in' ? 'lbm' : 'kg';
}

/**
 * Safe recursive-descent arithmetic expression parser with optional trailing unit suffix.
 * Supports +, -, *, /, parentheses, unary +/-, and suffixes: mm, in, ", cm, m.
 * Returns value in millimetres, or null if the expression is invalid.
 */
export function parseLengthExpression(input: string, defaultUnit: Unit = 'mm'): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let expr = trimmed;
  let unitFactor = defaultUnit === 'in' ? MM_PER_INCH : 1;

  const suffixMatch = expr.match(/(mm|cm|in|m|")$/i);
  if (suffixMatch && suffixMatch[1]) {
    const suffix = suffixMatch[1].toLowerCase();
    expr = expr.slice(0, -suffix.length).trim();
    if (suffix === 'mm') unitFactor = 1;
    else if (suffix === 'cm') unitFactor = 10;
    else if (suffix === 'm') unitFactor = 1000;
    else if (suffix === 'in' || suffix === '"') unitFactor = MM_PER_INCH;
  }

  const val = evaluateArithmetic(expr);
  if (val === null || !Number.isFinite(val)) return null;
  return val * unitFactor;
}

export function evaluateArithmetic(input: string): number | null {
  const s = input.replace(/\s+/g, '');
  if (!s) return null;
  let pos = 0;

  function parseExpression(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (pos < s.length && (s[pos] === '+' || s[pos] === '-')) {
      const op = s[pos++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number | null {
    let left = parseFactor();
    if (left === null) return null;
    while (pos < s.length && (s[pos] === '*' || s[pos] === '/')) {
      const op = s[pos++];
      const right = parseFactor();
      if (right === null) return null;
      if (op === '/') {
        if (right === 0) return null;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parseFactor(): number | null {
    if (pos < s.length && (s[pos] === '+' || s[pos] === '-')) {
      const op = s[pos++];
      const val = parseFactor();
      if (val === null) return null;
      return op === '-' ? -val : val;
    }

    if (pos < s.length && s[pos] === '(') {
      pos++;
      const val = parseExpression();
      if (val === null || s[pos] !== ')') return null;
      pos++;
      return val;
    }

    const start = pos;
    let hasDot = false;
    let hasDigit = false;
    while (pos < s.length) {
      const ch = s[pos];
      if (ch !== undefined && ch >= '0' && ch <= '9') {
        hasDigit = true;
        pos++;
      } else if (ch === '.' && !hasDot) {
        hasDot = true;
        pos++;
      } else {
        break;
      }
    }

    if (!hasDigit) return null;

    // Optional scientific notation exponent (e.g. 1e-3)
    if (pos < s.length && (s[pos] === 'e' || s[pos] === 'E')) {
      const expPos = pos;
      pos++;
      if (pos < s.length && (s[pos] === '+' || s[pos] === '-')) pos++;
      const expDigitStart = pos;
      while (pos < s.length && s[pos]! >= '0' && s[pos]! <= '9') pos++;
      if (pos === expDigitStart) {
        pos = expPos;
      }
    }

    const num = Number(s.slice(start, pos));
    return Number.isFinite(num) ? num : null;
  }

  const result = parseExpression();
  if (result === null || pos !== s.length) return null;
  return result;
}
