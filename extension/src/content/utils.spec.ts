import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanUsername,
  createSabioButton,
  getExtensionSettings,
  isValidSan,
  resolveBaseUrl,
  SABIO_BUTTON_ID,
  saveExtensionSettings,
  updateTargetUrl,
} from './utils';

describe('extension utils', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  describe('isValidSan', () => {
    it('accepts standard pawn, piece, castling, capture, promotion, and check/mate moves', () => {
      for (const san of ['e4', 'Nf3', 'Bxc6', 'O-O', 'O-O-O+', 'e8=Q#', 'Rae1', 'Nbd2']) {
        expect(isValidSan(san)).toBe(true);
      }
    });

    it('rejects empty strings, move numbers, and non-SAN text', () => {
      for (const bad of ['', '1.', '12...', 'e9', 'Resign', '0-0']) {
        expect(isValidSan(bad)).toBe(false);
      }
    });
  });

  describe('cleanUsername', () => {
    it('strips rating parentheses and non-username characters', () => {
      expect(cleanUsername('Hikaru (2950)')).toBe('Hikaru');
      expect(cleanUsername('  user_name-123! ')).toBe('user_name-123');
      expect(cleanUsername('')).toBe('');
    });
  });

  describe('URL resolution', () => {
    it('uses stored sabiochess_target_url without trailing slash', async () => {
      localStorage.setItem('sabiochess_target_url', 'https://staging.sabiochess.com///');
      expect(updateTargetUrl()).toBe('https://staging.sabiochess.com');
      await expect(resolveBaseUrl()).resolves.toBe('https://staging.sabiochess.com');
    });

    it('defaults to production URL when no override or chrome runtime is present', async () => {
      expect(updateTargetUrl()).toBe('https://sabiochess.com');
      await expect(resolveBaseUrl()).resolves.toBe('https://sabiochess.com');
    });
  });

  describe('createSabioButton', () => {
    it('creates a button with floating class and invokes click handler', () => {
      const onClick = vi.fn();
      const btn = createSabioButton(true, onClick, 'extra');
      expect(btn.id).toBe(SABIO_BUTTON_ID);
      expect(btn.className).toContain('sabiochess-review-btn--floating');
      expect(btn.className).toContain('extra');

      btn.click();
      expect(onClick).toHaveBeenCalledTimes(1);
    });
  });

  describe('extension settings storage', () => {
    it('persists and reads settings via localStorage fallback', () => {
      saveExtensionSettings({ theme: 'dark', depth: 18 });
      const cb = vi.fn();
      getExtensionSettings(cb);
      expect(cb).toHaveBeenCalledWith({ theme: 'dark', depth: 18 });
    });
  });
});
