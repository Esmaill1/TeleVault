export const GOOGLE_FOLDER_MIME = 'application/vnd.google-apps.folder';
export const GOOGLE_SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

export interface WorkspaceExportSpec {
  exportMime: string;
  extension: string;
  label: string;
}

const WORKSPACE_EXPORT_MAP: Record<string, WorkspaceExportSpec> = {
  'application/vnd.google-apps.document': {
    exportMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extension: 'docx',
    label: 'Export as .docx',
  },
  'application/vnd.google-apps.spreadsheet': {
    exportMime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extension: 'xlsx',
    label: 'Export as .xlsx',
  },
  'application/vnd.google-apps.presentation': {
    exportMime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    extension: 'pptx',
    label: 'Export as .pptx',
  },
  'application/vnd.google-apps.drawing': {
    exportMime: 'image/png',
    extension: 'png',
    label: 'Export as .png',
  },
  'application/vnd.google-apps.script': {
    exportMime: 'application/vnd.google-apps.script+json',
    extension: 'json',
    label: 'Export as .json',
  },
};

export function getGoogleWorkspaceExport(mimeType: string): WorkspaceExportSpec | null {
  return WORKSPACE_EXPORT_MAP[mimeType] ?? null;
}

export function isGoogleWorkspaceFile(mimeType: string): boolean {
  return mimeType.startsWith('application/vnd.google-apps.') && mimeType !== GOOGLE_FOLDER_MIME;
}

export function normalizeExportFileName(name: string, extension: string): string {
  const cleanExt = extension.replace(/^\./, '').toLowerCase();
  if (name.toLowerCase().endsWith(`.${cleanExt}`)) {
    return name;
  }
  return `${name}.${cleanExt}`;
}

export function isAllowedReturnOrigin(returnTo: string, corsOriginEnv: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(returnTo);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  const allowedOrigins = new Set(
    corsOriginEnv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        try {
          return new URL(s).origin;
        } catch {
          return '';
        }
      })
      .filter(Boolean),
  );
  allowedOrigins.add('http://localhost:3000');
  allowedOrigins.add('http://127.0.0.1:3000');
  return allowedOrigins.has(parsed.origin);
}
