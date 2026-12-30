import { AppSettings } from '../types';

export interface DriveNoteFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  updatedAt: string;
}

export interface DriveNoteFileContent {
  id: string;
  name: string;
  content: string;
}

function buildUrl(baseUrl: string, params: Record<string, string>, token?: string): string {
  const clean = baseUrl.trim();
  const qp = new URLSearchParams(token?.trim() ? { ...params, token: token.trim() } : params);
  const sep = clean.includes('?') ? '&' : '?';
  return `${clean}${sep}${qp.toString()}`;
}

export async function listDriveNoteFiles(
  settings: AppSettings
): Promise<{ folderName: string; files: DriveNoteFileMeta[] }> {
  if (!settings.driveScriptUrl?.trim()) {
    throw new Error('Chưa dán URL Google Apps Script trong tab Cài đặt.');
  }
  const url = buildUrl(settings.driveScriptUrl, { action: 'list' }, settings.driveScriptToken);
  const res = await fetch(url, { method: 'GET' });
  if (!res.ok) throw new Error(`Không kết nối được Drive (HTTP ${res.status}).`);
  const data = await res.json();
  if (!data?.ok) {
    throw new Error(data?.error || 'Google Apps Script trả về lỗi.');
  }
  return {
    folderName: data.folderName || 'Google Drive',
    files: Array.isArray(data.files) ? data.files : [],
  };
}

export async function fetchDriveNoteFiles(
  settings: AppSettings,
  fileIds: string[]
): Promise<DriveNoteFileContent[]> {
  if (!fileIds.length) return [];
  if (!settings.driveScriptUrl?.trim()) {
    throw new Error('Chưa dán URL Google Apps Script trong tab Cài đặt.');
  }
  const url = buildUrl(
    settings.driveScriptUrl,
    { action: 'readMany', ids: fileIds.join(',') },
    settings.driveScriptToken
  );
  const res = await fetch(url, { method: 'GET' });
  if (!res.ok) throw new Error(`Tải file từ Drive thất bại (HTTP ${res.status}).`);
  const data = await res.json();
  if (!data?.ok) {
    throw new Error(data?.error || 'Không đọc được nội dung file từ Drive.');
  }
  return Array.isArray(data.files) ? data.files : [];
}
