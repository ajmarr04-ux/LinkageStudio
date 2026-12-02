import { parseSession, type SessionDocument } from '@linkage-studio/core';

const AUTOSAVE_KEY = 'linkage-studio:autosave:v1';
const SAVES_KEY = 'linkage-studio:saves:v1';
export const MAX_NAMED_SAVES = 20;

export interface NamedSave {
  id: string;
  name: string;
  updatedAt: number;
  doc: SessionDocument;
}

export interface StorageResult<T = void> {
  ok: boolean;
  value?: T;
  error?: string;
}

export function loadAutosave(): StorageResult<SessionDocument | null> {
  try {
    const raw = window.localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return { ok: true, value: null };
    const parsed: unknown = JSON.parse(raw);
    return { ok: true, value: parseSession(parsed) };
  } catch (err) {
    return {
      ok: false,
      value: null,
      error: err instanceof Error ? err.message : 'Unable to read autosave',
    };
  }
}

export function saveAutosave(doc: SessionDocument): StorageResult {
  try {
    window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(doc));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to write autosave to localStorage',
    };
  }
}

export function listNamedSaves(): StorageResult<NamedSave[]> {
  try {
    const raw = window.localStorage.getItem(SAVES_KEY);
    if (!raw) return { ok: true, value: [] };
    const arr: unknown = JSON.parse(raw);
    if (!Array.isArray(arr)) return { ok: true, value: [] };
    const saves: NamedSave[] = [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec['id'] !== 'string' || typeof rec['name'] !== 'string') continue;
      try {
        const doc = parseSession(rec['doc']);
        saves.push({
          id: rec['id'],
          name: rec['name'],
          updatedAt: typeof rec['updatedAt'] === 'number' ? rec['updatedAt'] : Date.now(),
          doc,
        });
      } catch {
        // Skip corrupted individual entry without failing the list
      }
    }
    saves.sort((a, b) => b.updatedAt - a.updatedAt);
    return { ok: true, value: saves.slice(0, MAX_NAMED_SAVES) };
  } catch (err) {
    return {
      ok: false,
      value: [],
      error: err instanceof Error ? err.message : 'Unable to read saved sessions',
    };
  }
}

export function putNamedSave(name: string, doc: SessionDocument): StorageResult<NamedSave[]> {
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: 'Save name cannot be empty' };
  const existing = listNamedSaves();
  const list = existing.value ? [...existing.value] : [];
  const now = Date.now();
  const idx = list.findIndex((s) => s.name.toLowerCase() === trimmed.toLowerCase());
  if (idx !== -1) {
    list[idx] = { ...list[idx]!, name: trimmed, updatedAt: now, doc };
  } else {
    const id = `save-${now}-${Math.random().toString(36).slice(2, 7)}`;
    list.unshift({ id, name: trimmed, updatedAt: now, doc });
  }
  const capped = list.slice(0, MAX_NAMED_SAVES);
  try {
    window.localStorage.setItem(SAVES_KEY, JSON.stringify(capped));
    return { ok: true, value: capped };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to store saved session',
    };
  }
}

export function deleteNamedSave(id: string): StorageResult<NamedSave[]> {
  const existing = listNamedSaves();
  const filtered = (existing.value ?? []).filter((s) => s.id !== id);
  try {
    window.localStorage.setItem(SAVES_KEY, JSON.stringify(filtered));
    return { ok: true, value: filtered };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to delete saved session',
    };
  }
}
