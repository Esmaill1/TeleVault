import { describe, expect, it } from 'vitest';
import { signGoogleOAuthState, verifyGoogleOAuthState } from '../src/security/vault.js';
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
});
