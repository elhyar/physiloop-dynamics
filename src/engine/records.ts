import { ProductionRecord } from './types';

export const APP_VERSION = '1.0.0';
const STORAGE_KEY = 'physiloop_dynamics_production_records_v1';

export interface DesktopBridge {
  isDesktop: boolean;
  getProjectFolderPath: () => Promise<string>;
  openProjectFolder: () => Promise<{ ok: boolean; path: string }>;
  saveExportedArtifacts: (payload: {
    mp4Filename: string;
    mp4Bytes: Uint8Array;
    recordFilename: string;
    recordJson: string;
  }) => Promise<{ ok: boolean; savedVideoPath?: string; savedRecordPath?: string; folderPath?: string; error?: string }>;
}

declare global {
  interface Window {
    physiloopDesktop?: DesktopBridge;
  }
}

export function isElectronDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean(window.physiloopDesktop?.isDesktop);
}

export function loadProductionRecords(): ProductionRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveProductionRecordLocal(record: ProductionRecord): ProductionRecord[] {
  const existing = loadProductionRecords();
  const updated = [record, ...existing].slice(0, 100);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // Ignore storage quota errors
    }
  }
  return updated;
}

export async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    const bytes = new Uint8Array(digest);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic FNV-style hex only if subtle crypto is unavailable in non-secure test env
  const view = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  for (let i = 0; i < view.length; i++) {
    h1 ^= view[i];
    h1 = Math.imul(h1, 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0').repeat(8);
}
