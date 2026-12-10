import { Note, NoteColor } from '../types/note';

export const DEFAULT_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbw4zhlHo7I5wJYTOP2nq8E3SKzGs9xCwOoGJJH76WgbiIg0veAjleWCnTLqkr-5VNsG/exec';

export function getAppsScriptUrl(): string {
  const envUrl = (import.meta.env.VITE_APPS_SCRIPT_URL as string | undefined)?.trim();
  return envUrl || DEFAULT_APPS_SCRIPT_URL;
}

export interface SheetRow {
  datetime?: string | number;
  notename?: string | number;
  category?: string;
  note?: string | number;
  action?: string;
}

const VALID_COLORS: NoteColor[] = [
  'blue',
  'emerald',
  'amber',
  'rose',
  'purple',
  'cyan',
  'slate',
];

function hashString(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

export function toSheetIsoDate(dateInput?: string | Date | null): string {
  const d = dateInput ? new Date(dateInput) : new Date();
  const valid = isNaN(d.getTime()) ? new Date() : d;
  return valid.toISOString().replace(/\.\d{3}Z$/, '.000Z');
}

export function getEpochSeconds(dateInput?: string | null): number {
  if (!dateInput) return 0;
  const ms = new Date(dateInput).getTime();
  return isNaN(ms) ? 0 : Math.floor(ms / 1000);
}

export function buildSheetNoteId(rawDate: string, title: string, rowIndex: number): string {
  const sec = getEpochSeconds(rawDate);
  if (sec > 0) {
    return `sheet_${sec}_${hashString(title)}`;
  }
  return `sheet_row_${rowIndex}_${hashString(`${rawDate}|${title}`)}`;
}

function pickColorForCategory(category: string): NoteColor {
  const lower = category.toLowerCase();
  if (lower === 'important') return 'rose';
  if (lower === 'official') return 'blue';
  if (lower === 'personal') return 'emerald';
  if (lower === 'captions') return 'purple';
  if (lower === 'bajar') return 'amber';
  if (lower === 'prompt') return 'cyan';
  if (lower === 'uncategorized') return 'slate';
  const idx = hashString(lower).charCodeAt(0) % VALID_COLORS.length;
  return VALID_COLORS[idx] || 'blue';
}

export async function fetchNotesFromSheet(): Promise<Note[]> {
  const baseUrl = getAppsScriptUrl();
  if (!baseUrl) return [];

  const separator = baseUrl.includes('?') ? '&' : '?';
  const url = `${baseUrl}${separator}_t=${Date.now()}`;

  const response = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`Sheet fetch failed (${response.status})`);
  }

  const data = await response.json();
  if (!Array.isArray(data)) {
    throw new Error('Unexpected response format from Google Sheet');
  }

  const parsedNotes: Note[] = [];
  const seenIds = new Map<string, number>();

  data.forEach((row: SheetRow, index: number) => {
    if (!row || typeof row !== 'object') return;
    const action = String(row.action ?? '').trim().toUpperCase();
    if (action === 'DELETE' || action === 'DELETED') return;

    const title = row.notename !== undefined && row.notename !== null ? String(row.notename).trim() : '';
    const content = row.note !== undefined && row.note !== null ? String(row.note) : '';
    if (!title && !content.trim()) return;

    const category = row.category !== undefined && row.category !== null && String(row.category).trim()
      ? String(row.category).trim()
      : 'General';

    const rawDateStr = row.datetime !== undefined && row.datetime !== null ? String(row.datetime).trim() : '';
    const parsedTime = rawDateStr ? new Date(rawDateStr).getTime() : NaN;
    const isoDate = !isNaN(parsedTime) ? new Date(parsedTime).toISOString() : new Date().toISOString();

    const baseId = buildSheetNoteId(rawDateStr || isoDate, title, index);
    const count = seenIds.get(baseId) || 0;
    seenIds.set(baseId, count + 1);
    const uniqueId = count === 0 ? baseId : `${baseId}_${count}`;

    parsedNotes.push({
      id: uniqueId,
      title,
      content,
      category,
      color: pickColorForCategory(category),
      isPinned: false,
      createdAt: isoDate,
      updatedAt: isoDate,
      rawDate: rawDateStr || isoDate,
    });
  });

  return parsedNotes;
}

export type SheetWriteAction = 'CREATE' | 'UPDATE' | 'DELETE';

export async function pushNoteActionToSheet(
  action: SheetWriteAction,
  note: Note,
  previousNote?: Note | null
): Promise<boolean> {
  const baseUrl = getAppsScriptUrl();
  if (!baseUrl) return false;

  const datetime = toSheetIsoDate(note.rawDate || note.createdAt || note.updatedAt);
  const payload = {
    action,
    datetime,
    notename: note.title || '',
    category: note.category || 'General',
    note: note.content || '',
    ...(action === 'UPDATE' && previousNote
      ? {
          oldDatetime: toSheetIsoDate(previousNote.rawDate || previousNote.createdAt),
          oldNotename: previousNote.title || '',
        }
      : {}),
  };

  const body = JSON.stringify(payload);

  try {
    const res = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body,
      redirect: 'follow',
    });
    if (res.ok || res.type === 'opaque') {
      return true;
    }
    throw new Error(`HTTP ${res.status}`);
  } catch {
    // Fallback to no-cors in case WebView/browser blocks reading Apps Script 302 redirect response
    try {
      await fetch(baseUrl, {
        method: 'POST',
        mode: 'no-cors',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        body,
      });
      return true;
    } catch (err) {
      console.warn('[SheetSync] Failed to push note action:', err);
      return false;
    }
  }
}
