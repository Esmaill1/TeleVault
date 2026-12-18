import { describe, expect, it } from 'vitest';
import {
  signGoogleOAuthState,
  signWorkerCallbackJwt,
  verifyGoogleOAuthState,
  verifyWorkerCallbackJwt,
} from '../src/security/vault.js';
import { parseColabWorkerLink } from '../src/services/colab-worker-utils.js';
import {
  getGoogleWorkspaceExport,
  isAllowedReturnOrigin,
  isGoogleWorkspaceFile,
  normalizeExportFileName,
} from '../src/services/google-drive-utils.js';

describe('Google Drive transfer helpers', () => {
  const jwtSecret = 'test-jwt-secret-with-more-than-32-chars';

  it('maps Google Workspace native formats to exportable office/media types', () => {
    expect(getGoogleWorkspaceExport('application/vnd.google-apps.document')).toMatchObject({
      extension: 'docx',
    });
    expect(getGoogleWorkspaceExport('application/vnd.google-apps.spreadsheet')).toMatchObject({
      extension: 'xlsx',
    });
    expect(getGoogleWorkspaceExport('application/vnd.google-apps.presentation')).toMatchObject({
      extension: 'pptx',
    });
    expect(getGoogleWorkspaceExport('application/pdf')).toBeNull();

    expect(isGoogleWorkspaceFile('application/vnd.google-apps.folder')).toBe(false);
    expect(isGoogleWorkspaceFile('application/vnd.google-apps.document')).toBe(true);
  });

  it('appends export extension only when missing', () => {
    expect(normalizeExportFileName('Quarterly Report', 'docx')).toBe('Quarterly Report.docx');
    expect(normalizeExportFileName('Quarterly Report.DOCX', 'docx')).toBe('Quarterly Report.DOCX');
  });

  it('validates allowed return origins to block open redirects', () => {
    const cors = 'https://televault.vercel.app,http://localhost:3000';
    expect(isAllowedReturnOrigin('https://televault.vercel.app/import', cors)).toBe(true);
    expect(isAllowedReturnOrigin('http://localhost:3000/import', cors)).toBe(true);
    expect(isAllowedReturnOrigin('https://evil.example.com/steal', cors)).toBe(false);
    expect(isAllowedReturnOrigin('javascript:alert(1)', cors)).toBe(false);
  });

  it('signs and verifies Google OAuth state JWTs securely', async () => {
    const state = await signGoogleOAuthState(
      { userId: 'user_123', returnTo: 'https://televault.vercel.app/import' },
      jwtSecret,
    );

    const decoded = await verifyGoogleOAuthState(state, jwtSecret);
    expect(decoded).toEqual({
      userId: 'user_123',
      returnTo: 'https://televault.vercel.app/import',
    });

    await expect(
      verifyGoogleOAuthState(state, 'wrong-secret-wrong-secret-wrong-secret'),
    ).rejects.toThrow();
  });

  it('parses Colab worker tunnel links with hash or query secrets and enforces SSRF rules', () => {
    const hashParsed = parseColabWorkerLink(
      'https://fast-tunnel-123.trycloudflare.com/#secret=abcdef0123456789abcdef',
    );
    expect(hashParsed).toEqual({
      url: 'https://fast-tunnel-123.trycloudflare.com',
      secret: 'abcdef0123456789abcdef',
    });

    const queryParsed = parseColabWorkerLink(
      'https://demo.trycloudflare.com?secret=xyz_1234567890123456',
    );
    expect(queryParsed).toEqual({
      url: 'https://demo.trycloudflare.com',
      secret: 'xyz_1234567890123456',
    });

    // Rejects private/local URLs in production mode
    expect(() =>
      parseColabWorkerLink('http://127.0.0.1:8787#secret=abcdef0123456789abcdef', false),
    ).toThrow();
    expect(() =>
      parseColabWorkerLink('https://169.254.169.254/#secret=abcdef0123456789abcdef', false),
    ).toThrow();

    // Allows localhost only when allowLocalHttp=true (dev)
    expect(
      parseColabWorkerLink('http://localhost:8787/#secret=abcdef0123456789abcdef', true),
    ).toEqual({
      url: 'http://localhost:8787',
      secret: 'abcdef0123456789abcdef',
    });

    // Rejects short secrets
    expect(() =>
      parseColabWorkerLink('https://demo.trycloudflare.com#secret=short'),
    ).toThrow();
  });

  it('signs and verifies Colab worker callback JWTs', async () => {
    const jwt = await signWorkerCallbackJwt({ jobId: 'job_1', userId: 'usr_9' }, jwtSecret);
    expect(await verifyWorkerCallbackJwt(jwt, jwtSecret)).toEqual({
      jobId: 'job_1',
      userId: 'usr_9',
    });
    await expect(
      verifyWorkerCallbackJwt(jwt, 'different-secret-different-secret-1234'),
    ).rejects.toThrow();
  });
});
