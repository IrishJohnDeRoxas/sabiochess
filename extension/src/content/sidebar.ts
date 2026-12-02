import { OpenSidebarOptions, PlayerMeta } from './types';
import {
  SABIO_BUTTON_ID,
  SIDEBAR_ID,
  getBaseUrl,
  resolveBaseUrl,
  saveExtensionSettings,
  syncSettingsToIframe,
  updateTargetUrl,
} from './utils';

const NOTICE_MODAL_ID = 'sabiochess-notice-modal';
let activeSidebarPgn = '';
let activeSidebarMeta: PlayerMeta | null = null;
let activePostMessageTimers: ReturnType<typeof setTimeout>[] = [];

const clearActiveTimers = (): void => {
  activePostMessageTimers.forEach((t) => clearTimeout(t));
  activePostMessageTimers = [];
};

const sendActivePostMessage = (): void => {
  const iframe = document.getElementById('sabiochess-iframe') as HTMLIFrameElement | null;
  if (iframe && iframe.contentWindow && activeSidebarPgn) {
    iframe.contentWindow.postMessage(
      {
        type: 'LOAD_PGN',
        pgn: activeSidebarPgn,
        flip: Boolean(activeSidebarMeta && activeSidebarMeta.isFlipped),
        user: activeSidebarMeta?.targetUser || '',
        targetUser: activeSidebarMeta?.targetUser || '',
        autoAnalyze: true,
      },
      '*',
    );
  }
};

const queueSendRetries = (): void => {
  clearActiveTimers();
  [0, 150, 400, 800, 1500, 2500, 4000].forEach((delay) => {
    activePostMessageTimers.push(setTimeout(sendActivePostMessage, delay));
  });
};

export function closeSabioSidebar(): void {
  const sidebar = document.getElementById(SIDEBAR_ID);
  if (sidebar && sidebar.classList.contains('open')) {
    sidebar.classList.remove('open');
  }
}

// Close sidebar when clicking outside of it
document.addEventListener(
  'pointerdown',
  (e) => {
    const sidebar = document.getElementById(SIDEBAR_ID);
    if (!sidebar || !sidebar.classList.contains('open')) return;

    const target = e.target as Element | null;
    if (target && sidebar.contains(target)) return;
    if (
      target &&
      typeof target.closest === 'function' &&
      (target.closest(`.${SABIO_BUTTON_ID}, #${SABIO_BUTTON_ID}, .sabiochess-review-btn`) ||
        target.closest(`#${NOTICE_MODAL_ID}, .sabiochess-modal-overlay, .sabiochess-modal-card`))
    ) {
      return;
    }

    closeSabioSidebar();
  },
  true,
);

export function showNewAccountModal({
  username,
  onOpenAnyway,
}: {
  username: string;
  onOpenAnyway?: () => void;
}): void {
  const existing = document.getElementById(NOTICE_MODAL_ID);
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = NOTICE_MODAL_ID;
  overlay.className = 'sabiochess-modal-overlay';
  overlay.innerHTML = `
    <div class="sabiochess-modal-card">
      <div class="sabiochess-modal-header">
        <div class="sabiochess-modal-badge">⚠️ NOTICE</div>
        <button type="button" class="sabiochess-modal-close" id="sabiochess-modal-close-btn" aria-label="Close">&times;</button>
      </div>
      <div class="sabiochess-modal-body">
        <h3 class="sabiochess-modal-title">New Account Detected</h3>
        <p class="sabiochess-modal-text">
          Chess.com takes <strong>5-10 minutes</strong> to index live games for newly registered accounts (<em>${username || 'new player'}</em>).
        </p>
        <p class="sabiochess-modal-subtext">
          Your latest game is not yet available in Chess.com's public API archives. You can open SabioChess anyway and paste your PGN manually, or check back in a few minutes.
        </p>
      </div>
      <div class="sabiochess-modal-actions">
        <button type="button" class="sabiochess-modal-btn sabiochess-modal-btn--primary" id="sabiochess-modal-proceed-btn">
          Open SabioChess Anyway
        </button>
        <button type="button" class="sabiochess-modal-btn sabiochess-modal-btn--secondary" id="sabiochess-modal-cancel-btn">
          Dismiss
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const closeModal = (andCloseSidebar = false) => {
    overlay.classList.add('sabiochess-modal--closing');
    setTimeout(() => overlay.remove(), 160);
    if (andCloseSidebar) {
      closeSabioSidebar();
    }
  };

  overlay.querySelector('#sabiochess-modal-close-btn')?.addEventListener('click', () => closeModal(true));
  overlay.querySelector('#sabiochess-modal-cancel-btn')?.addEventListener('click', () => closeModal(true));
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal(true);
  });

  overlay.querySelector('#sabiochess-modal-proceed-btn')?.addEventListener('click', () => {
    closeModal(false);
    const sidebar = document.getElementById(SIDEBAR_ID);
    if (sidebar) sidebar.classList.add('open');
    if (typeof onOpenAnyway === 'function') onOpenAnyway();
  });
}

export async function openSabioSidebar({
  initialPgn,
  meta,
  gameId,
  platform,
  fetchOfficialPgnFn,
}: OpenSidebarOptions): Promise<void> {
  updateTargetUrl();
  await resolveBaseUrl();

  let sidebar = document.getElementById(SIDEBAR_ID);
  activeSidebarPgn = initialPgn || '';
  activeSidebarMeta = meta || null;

  const buildUrl = (targetPgn: string) => {
    const params = new URLSearchParams();
    if (targetPgn) params.set('pgn', targetPgn);
    if (meta && meta.isFlipped) params.set('flip', 'true');
    if (meta && meta.targetUser) params.set('user', meta.targetUser);
    if (gameId) params.set('gameId', gameId);
    if (platform) params.set('platform', platform);
    params.set('autoAnalyze', 'true');
    params.set('source', `${platform}_extension`);
    return `${getBaseUrl()}/?${params.toString()}`;
  };

  const targetUrl = buildUrl(activeSidebarPgn);

  if (!sidebar) {
    sidebar = document.createElement('div');
    sidebar.id = SIDEBAR_ID;
    sidebar.innerHTML = `
      <div class="sabiochess-sidebar-header">
        <div class="sabiochess-sidebar-actions">
          <button class="sabiochess-header-btn" id="sabiochess-expand-btn" title="Expand sidebar width">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="15 3 21 3 21 9"></polyline>
              <polyline points="9 21 3 21 3 15"></polyline>
              <line x1="21" y1="3" x2="14" y2="10"></line>
              <line x1="3" y1="21" x2="10" y2="14"></line>
            </svg>
          </button>
          <button class="sabiochess-header-btn" id="sabiochess-open-tab" title="Open in new tab">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
              <polyline points="15 3 21 3 21 9"></polyline>
              <line x1="10" y1="14" x2="21" y2="3"></line>
            </svg>
          </button>
          <button class="sabiochess-header-btn" id="sabiochess-close-btn" title="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
      </div>
      <iframe class="sabiochess-iframe" id="sabiochess-iframe" src="${targetUrl}" allow="clipboard-read; clipboard-write"></iframe>
    `;

    document.body.appendChild(sidebar);

    sidebar.querySelector('#sabiochess-close-btn')?.addEventListener('click', () => {
      sidebar?.classList.remove('open');
    });

    sidebar.querySelector('#sabiochess-expand-btn')?.addEventListener('click', () => {
      const isExpanded = sidebar?.classList.toggle('expanded');
      const expandBtn = sidebar?.querySelector('#sabiochess-expand-btn') as HTMLButtonElement | null;
      if (expandBtn) {
        expandBtn.title = isExpanded ? 'Collapse sidebar' : 'Expand sidebar width';
        expandBtn.innerHTML = isExpanded
          ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"></polyline><polyline points="20 10 14 10 14 4"></polyline><line x1="14" y1="10" x2="21" y2="3"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>`
          : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line></svg>`;
      }
    });

    sidebar.querySelector('#sabiochess-open-tab')?.addEventListener('click', () => {
      window.open(buildUrl(activeSidebarPgn), '_blank');
    });

    const iframe = sidebar.querySelector('#sabiochess-iframe') as HTMLIFrameElement | null;
    if (iframe) {
      iframe.addEventListener('load', () => {
        syncSettingsToIframe(iframe);
        queueSendRetries();
      });
    }
  } else {
    const iframe = sidebar.querySelector('#sabiochess-iframe') as HTMLIFrameElement | null;
    if (iframe) {
      if (!iframe.src || iframe.src !== targetUrl) {
        iframe.src = targetUrl;
      } else {
        syncSettingsToIframe(iframe);
        queueSendRetries();
      }
    }
  }

  queueSendRetries();

  requestAnimationFrame(() => {
    sidebar?.classList.add('open');
  });

  if (typeof fetchOfficialPgnFn === 'function') {
    fetchOfficialPgnFn().then((result) => {
      const officialPgn = typeof result === 'string' ? result : result?.pgn;
      if (officialPgn && officialPgn.trim().length > 0) {
        activeSidebarPgn = officialPgn;
        queueSendRetries();
      } else if (!activeSidebarPgn && result && typeof result !== 'string' && result.isNewAccount) {
        showNewAccountModal({
          username: result.newUsername || meta?.targetUser || '',
          onOpenAnyway: () => {
            sidebar?.classList.add('open');
          },
        });
      }
    });
  }
}

// Listen for acknowledgments, ready state, and settings changes from SabioChess App
window.addEventListener('message', (event) => {
  if (!event.data || typeof event.data !== 'object') return;

  if (event.data.type === 'SABIO_PGN_LOADED') {
    clearActiveTimers();
  } else if (event.data.type === 'SABIO_READY') {
    const iframe = document.getElementById('sabiochess-iframe') as HTMLIFrameElement | null;
    if (iframe) {
      syncSettingsToIframe(iframe);
    }
    sendActivePostMessage();
  } else if (event.data.type === 'SABIO_SETTINGS_CHANGED' && event.data.settings) {
    saveExtensionSettings(event.data.settings);
  }
});
