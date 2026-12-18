export type FileCategory =
  | 'IMAGE'
  | 'VIDEO'
  | 'AUDIO'
  | 'DOCUMENT'
  | 'ARCHIVE'
  | 'CODE'
  | 'OTHER';

export type PreviewType = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'none';

export interface FileClassification {
  category: FileCategory;
  extension: string | null;
  normalizedMime: string;
  previewType: PreviewType;
}

const EXTENSION_MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  heic: 'image/heic',
  heif: 'image/heif',

  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  flv: 'video/x-flv',
  ts: 'video/mp2t',

  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
  m4a: 'audio/mp4',
  opus: 'audio/opus',

  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  rtf: 'application/rtf',
  epub: 'application/epub+zip',

  zip: 'application/zip',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  tgz: 'application/gzip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  bz2: 'application/x-bzip2',
  xz: 'application/x-xz',

  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  jsonc: 'application/json',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  toml: 'application/toml',
  xml: 'application/xml',
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  scss: 'text/x-scss',
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  jsx: 'text/javascript',
  tsx: 'text/typescript',
  py: 'text/x-python',
  rs: 'text/x-rust',
  go: 'text/x-go',
  java: 'text/x-java',
  c: 'text/x-c',
  cpp: 'text/x-c++',
  h: 'text/x-c',
  hpp: 'text/x-c++',
  cs: 'text/x-csharp',
  sh: 'application/x-sh',
  bash: 'application/x-sh',
  ps1: 'text/plain',
  sql: 'application/sql',
  env: 'text/plain',
  log: 'text/plain',
  ini: 'text/plain',
  conf: 'text/plain',
};

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'avif',
  'svg',
  'bmp',
  'ico',
  'heic',
  'heif',
]);

const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'webm', 'mkv', 'mov', 'avi', 'flv', 'wmv']);

const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'oga', 'flac', 'aac', 'm4a', 'opus', 'wma']);

const ARCHIVE_EXTENSIONS = new Set(['zip', 'tar', 'gz', 'tgz', 'rar', '7z', 'bz2', 'xz', 'iso']);

const DOCUMENT_EXTENSIONS = new Set([
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'odt',
  'ods',
  'odp',
  'rtf',
  'epub',
  'pages',
  'numbers',
  'key',
]);

const CODE_EXTENSIONS = new Set([
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'tsx',
  'py',
  'rs',
  'go',
  'java',
  'c',
  'cpp',
  'h',
  'hpp',
  'cs',
  'rb',
  'php',
  'swift',
  'kt',
  'kts',
  'scala',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'sql',
  'json',
  'jsonc',
  'yaml',
  'yml',
  'toml',
  'xml',
  'html',
  'htm',
  'css',
  'scss',
  'less',
  'md',
  'markdown',
  'csv',
  'txt',
  'log',
  'env',
  'ini',
  'conf',
  'dockerfile',
]);

const BROWSER_PREVIEWABLE_IMAGES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
  'image/bmp',
  'image/x-icon',
]);

const BROWSER_PREVIEWABLE_VIDEOS = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'video/x-matroska',
]);

const BROWSER_PREVIEWABLE_AUDIO = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/flac',
  'audio/aac',
  'audio/mp4',
  'audio/opus',
  'audio/webm',
]);

const TEXT_PREVIEWABLE_MIMES = new Set([
  'application/json',
  'application/yaml',
  'application/toml',
  'application/xml',
  'application/sql',
  'application/x-sh',
  'application/javascript',
  'application/typescript',
]);

export function extractExtension(fileName: string): string | null {
  const trimmed = fileName.trim();
  const base = trimmed.split(/[/\\]/).pop() ?? trimmed;
  if (!base) return null;
  if (base.toLowerCase() === 'dockerfile') return 'dockerfile';
  const lastDot = base.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === base.length - 1) {
    return null;
  }
  return base.slice(lastDot + 1).toLowerCase();
}

export function classifyFile(fileName: string, mimeType?: string | null): FileClassification {
  const extension = extractExtension(fileName);
  const rawMime = (mimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const inferredMime = extension ? EXTENSION_MIME_MAP[extension] : undefined;

  let normalizedMime = rawMime;
  if (!normalizedMime || normalizedMime === 'application/octet-stream') {
    normalizedMime = inferredMime ?? 'application/octet-stream';
  }
  // TypeScript .ts files are sometimes detected as video/mp2t by generic sniffers
  if (extension === 'ts' && (!rawMime || rawMime === 'application/octet-stream' || rawMime === 'video/mp2t')) {
    normalizedMime = 'text/typescript';
  }

  let category: FileCategory = 'OTHER';
  if (normalizedMime.startsWith('image/') || (extension && IMAGE_EXTENSIONS.has(extension))) {
    category = 'IMAGE';
  } else if (
    (normalizedMime.startsWith('video/') && extension !== 'ts') ||
    (extension && VIDEO_EXTENSIONS.has(extension))
  ) {
    category = 'VIDEO';
  } else if (normalizedMime.startsWith('audio/') || (extension && AUDIO_EXTENSIONS.has(extension))) {
    category = 'AUDIO';
  } else if (extension && ARCHIVE_EXTENSIONS.has(extension)) {
    category = 'ARCHIVE';
  } else if (
    normalizedMime === 'application/pdf' ||
    normalizedMime.includes('officedocument') ||
    normalizedMime.includes('msword') ||
    normalizedMime.includes('ms-excel') ||
    normalizedMime.includes('ms-powerpoint') ||
    (extension && DOCUMENT_EXTENSIONS.has(extension))
  ) {
    category = 'DOCUMENT';
  } else if (
    (extension && CODE_EXTENSIONS.has(extension)) ||
    normalizedMime.startsWith('text/') ||
    TEXT_PREVIEWABLE_MIMES.has(normalizedMime)
  ) {
    category = 'CODE';
  }

  let previewType: PreviewType = 'none';
  if (BROWSER_PREVIEWABLE_IMAGES.has(normalizedMime)) {
    previewType = 'image';
  } else if (BROWSER_PREVIEWABLE_VIDEOS.has(normalizedMime)) {
    previewType = 'video';
  } else if (BROWSER_PREVIEWABLE_AUDIO.has(normalizedMime)) {
    previewType = 'audio';
  } else if (normalizedMime === 'application/pdf' || extension === 'pdf') {
    previewType = 'pdf';
  } else if (
    category === 'CODE' ||
    normalizedMime.startsWith('text/') ||
    TEXT_PREVIEWABLE_MIMES.has(normalizedMime)
  ) {
    previewType = 'text';
  }

  return {
    category,
    extension,
    normalizedMime,
    previewType,
  };
}
