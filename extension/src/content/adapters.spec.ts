import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChessComAdapter } from './chesscom-adapter';
import { LichessAdapter } from './lichess-adapter';

describe('extension platform adapters', () => {
  const originalLocation = window.location;

  const setUrl = (pathAndQuery: string) => {
    const url = new URL(`https://example.com${pathAndQuery}`);
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: url,
    });
  };

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
    document.body.innerHTML = '';
  });

  describe('LichessAdapter', () => {
    it('extracts 8-char game IDs from standard, color-suffixed, and analysis URLs', () => {
      setUrl('/6nyeBPlN');
      expect(LichessAdapter['extractGameId']()).toBe('6nyeBPlN');

      setUrl('/6nyeBPlN1234/black');
      expect(LichessAdapter['extractGameId']()).toBe('6nyeBPlN');

      setUrl('/analysis/standard/6nyeBPlN');
      expect(LichessAdapter['extractGameId']()).toBe('6nyeBPlN');
    });

    it('returns null for static routes', () => {
      setUrl('/tournament');
      expect(LichessAdapter['extractGameId']()).toBeNull();
    });

    it('extracts SAN moves while stripping evals, times, and normalizing castling', () => {
      document.body.innerHTML = `
        <rmoves>
          <u8t>1. e4 <eval>+0.3</eval></u8t>
          <u8t>e5 <time>0:05</time></u8t>
          <u8t>0-0+</u8t>
          <u8t data-san="Nf6"></u8t>
        </rmoves>
      `;
      expect(LichessAdapter['extractMovesArray']()).toEqual(['e4', 'e5', 'O-O+', 'Nf6']);
    });
  });

  describe('ChessComAdapter', () => {
    it('extracts numeric game IDs from live, daily, analysis, and query URLs', () => {
      setUrl('/game/live/1234567890');
      expect(ChessComAdapter['extractGameIdFromUrl']()).toBe('1234567890');

      setUrl('/analysis/game/daily/987654321');
      expect(ChessComAdapter['extractGameIdFromUrl']()).toBe('987654321');

      setUrl('/play/online?g=555666777');
      expect(ChessComAdapter['extractGameIdFromUrl']()).toBe('555666777');
    });

    it('parses Unicode figurines, annotations, and castling from move nodes', () => {
      document.body.innerHTML = `
        <wc-simple-move-list>
          <div class="node">1. e4</div>
          <div class="node">\u265Ef6?! <span class="clock-component">1:23</span></div>
          <div class="node">0-0-0#</div>
          <div class="node" data-san="Qxh7+"></div>
        </wc-simple-move-list>
      `;
      expect(ChessComAdapter['extractMovesArray']()).toEqual(['e4', 'Nf6', 'O-O-O#', 'Qxh7+']);
    });

    it('falls back to move-list-row white/black cells when .node list is absent', () => {
      document.body.innerHTML = `
        <div class="move-list-row">
          <div class="white-move">d4</div>
          <div class="black-move">d5</div>
        </div>
      `;
      expect(ChessComAdapter['extractMovesArray']()).toEqual(['d4', 'd5']);
    });
  });
});
