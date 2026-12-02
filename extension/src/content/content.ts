import { ChessComAdapter } from './chesscom-adapter';
import { LichessAdapter } from './lichess-adapter';
import { PlatformAdapter } from './types';
import { SABIO_BUTTON_ID, SIDEBAR_ID, isChessCom, isLichess } from './utils';

window.__testFetchGame = async (url = window.location.href) => {
  console.group('[SabioChess Extension Test] Fetching Game');
  console.log('Testing URL:', url);
  try {
    const match =
      url.match(/(?:game\/(?:live|daily)|game)\/(\d+)/i) ||
      url.match(/[?&#]g=(\d+)/i) ||
      url.match(/\/(\d+)(?:\?|$)/);
    const gameId = match ? match[1] : null;

    let username: string | null = null;
    try {
      const u = new URL(url.startsWith('http') ? url : `https://${url}`);
      username = u.searchParams.get('username') || u.searchParams.get('user');
    } catch {}

    const meta = ChessComAdapter.extractPlayerMeta?.();
    const usernames = [username, ...(meta?.usernames || [])].filter((u): u is string => Boolean(u));

    console.log('Parsed gameId:', gameId, 'usernames:', usernames);

    const result = (await ChessComAdapter.fetchOfficialPgn?.(usernames, gameId)) ?? null;
    console.log('Extension Service Worker Result:', result);
    if (result?.pgn) {
      console.log(`PGN found! (${result.pgn.length} chars)`);
      console.log('Full PGN:\n' + result.pgn);
    } else {
      console.warn('No PGN returned by extension service worker.');
    }
    console.groupEnd();
    return result;
  } catch (err) {
    console.error('[SabioChess Extension Test] Error:', err);
    console.groupEnd();
    throw err;
  }
};

const activeAdapter: PlatformAdapter | null = isLichess
  ? LichessAdapter
  : isChessCom
    ? ChessComAdapter
    : null;

if (activeAdapter) {
  let injectDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleCheck = () => {
    if (injectDebounceTimer) return;
    injectDebounceTimer = setTimeout(() => {
      injectDebounceTimer = null;
      activeAdapter.checkAndInject();
    }, 50);
  };

  const init = () => {
    const observer = new MutationObserver((mutations) => {
      const isOurMutation = mutations.every((m) => {
        const target = m.target as Element | null;
        return (
          target &&
          (target.id === SABIO_BUTTON_ID ||
            target.id === SIDEBAR_ID ||
            (typeof target.closest === 'function' &&
              target.closest(`#${SIDEBAR_ID}, #${SABIO_BUTTON_ID}`)))
        );
      });
      if (isOurMutation) return;

      scheduleCheck();
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    activeAdapter.checkAndInject();
    setInterval(() => activeAdapter.checkAndInject(), 1000);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
}
