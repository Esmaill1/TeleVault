import { describe, expect, it } from 'vitest';
import { classifyFile } from '../src/mime.js';

describe('classifyFile', () => {
  it('classifies images and detects browser previewability', () => {
    expect(classifyFile('vacation.JPG')).toEqual({
      category: 'IMAGE',
      extension: 'jpg',
      normalizedMime: 'image/jpeg',
      previewType: 'image',
    });

    expect(classifyFile('photo.heic')).toEqual({
      category: 'IMAGE',
      extension: 'heic',
      normalizedMime: 'image/heic',
      previewType: 'none',
    });
  });

  it('classifies videos, audio, and PDFs cleanly', () => {
    expect(classifyFile('clip.mp4', 'video/mp4')).toMatchObject({
      category: 'VIDEO',
      previewType: 'video',
    });

    expect(classifyFile('track.flac', 'application/octet-stream')).toMatchObject({
      category: 'AUDIO',
      normalizedMime: 'audio/flac',
      previewType: 'audio',
    });

    expect(classifyFile('report.pdf')).toMatchObject({
      category: 'DOCUMENT',
      normalizedMime: 'application/pdf',
      previewType: 'pdf',
    });
  });

  it('treats .ts files as TypeScript code rather than MPEG-TS video', () => {
    expect(classifyFile('server.ts', 'video/mp2t')).toEqual({
      category: 'CODE',
      extension: 'ts',
      normalizedMime: 'text/typescript',
      previewType: 'text',
    });
  });

  it('classifies archives and unknown binaries properly', () => {
    expect(classifyFile('backup.tar.gz')).toMatchObject({
      category: 'ARCHIVE',
      extension: 'gz',
      previewType: 'none',
    });

    expect(classifyFile('mystery.bin')).toEqual({
      category: 'OTHER',
      extension: 'bin',
      normalizedMime: 'application/octet-stream',
      previewType: 'none',
    });
  });
});
