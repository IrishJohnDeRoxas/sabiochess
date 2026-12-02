import { PlatformAdapter } from './types';
import { closeSabioSidebar, openSabioSidebar } from './sidebar';
import { SABIO_BUTTON_ID, cleanUsername, createSabioButton, isValidSan } from './utils';

export const ChessComAdapter: PlatformAdapter = {
  isInjecting: false,
  nonModalTimer: null,

  extractMovesArray() {
    const moveNodes = Array.from(
      document.querySelectorAll(
        'wc-simple-move-list .node, .move-list .node, .move-list-component .node, [data-whole-move-number] .node, .move-node',
      ),
    );

    if (moveNodes.length > 0) {
      const moves = moveNodes.map((n) => this.parseMoveSan(n)).filter((m) => m && isValidSan(m));
      if (moves.length > 0) return moves;
    }

    const moveRows = Array.from(
      document.querySelectorAll(
        'wc-move-list-row, .move-list-row, .move-row, tr.move-row, .vertical-move-list .row',
      ),
    );

    if (moveRows.length > 0) {
      const moves = [];
      for (const row of moveRows) {
        const whiteMoveEl = row.querySelector(
          '.white.node, .white-move, .move:first-of-type, [data-color="w"], div:nth-child(2)',
        );
        const blackMoveEl = row.querySelector(
          '.black.node, .black-move, .move:last-of-type, [data-color="b"], div:nth-child(3)',
        );

        const wSan = this.parseMoveSan(whiteMoveEl);
        if (wSan && isValidSan(wSan)) moves.push(wSan);

        const bSan = this.parseMoveSan(blackMoveEl);
        if (bSan && isValidSan(bSan)) moves.push(bSan);
      }
      if (moves.length > 0) return moves;
    }
    return [];
  },

  getMoveCount() {
    return this.extractMovesArray().length;
  },

  isGameAborted() {
    // 1. Semantic attributes: images, SVGs, or fair-play/sportsmanship links
    if (
      document.querySelector(
        'img[src*="abort" i], img[alt*="abort" i], svg[aria-label*="abort" i], [data-glyph*="abort" i], [class*="abort" i], a[href*="fair-play" i], a[href*="sportsmanship" i]',
      )
    ) {
      return true;
    }

    // 2. Scan all modals/dialogs (by HTML5 tag, ARIA roles, or partial class) for aborted text
    const modals = document.querySelectorAll<HTMLElement>(
      'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"], [class*="modal" i], [class*="dialog" i], [class*="game-over" i]',
    );
    for (const m of modals) {
      if (m.offsetParent !== null || m.offsetHeight > 0) {
        const text = (m.textContent || '').trim();
        if (/\babort/i.test(text)) {
          return true;
        }
      }
    }

    // 3. Scan all alerts, toasts, notifications, banners, messages
    const alertEls = document.querySelectorAll(
      '[id*="alert" i], [class*="alert" i], [class*="toast" i], [class*="flash" i], [class*="notice" i], [class*="banner" i], [class*="notification" i], [class*="message" i], [role="alert"]',
    );
    for (const el of alertEls) {
      const text = (el.textContent || '').trim();
      if (/\babort/i.test(text)) {
        return true;
      }
    }

    // 4. Scan all headings (h1-h6, [role="heading"]) on the page
    const headings = document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]');
    for (const h of headings) {
      const text = (h.textContent || '').trim();
      if (/\babort/i.test(text)) {
        return true;
      }
    }

    // 5. Any status/result containers on page
    const statusEls = document.querySelectorAll(
      '[class*="result" i], [class*="status" i], [class*="header" i], [class*="overview" i], [role="status"], [aria-live]',
    );
    for (const el of statusEls) {
      const text = (el.textContent || '').trim();
      if (/\babort/i.test(text)) {
        return true;
      }
    }

    // 6. If move count is < 2 and there is no official game review button AND draw/game-over text is displayed (e.g. 1. d4 1/2-1/2 on abort)
    const moves = this.getMoveCount();
    if (moves < 2) {
      const hasOfficialReview = Boolean(
        document.querySelector(
          '[data-cy="game-review-button"], [data-cy="game-over-review-button"], [aria-label*="Game Review" i], a[href*="/game-review/"]',
        ),
      );
      if (!hasOfficialReview) {
        const hasResult = document.querySelector(
          '.game-result, [data-cy="game-over-header"], .header-title-component, .game-over-header, wc-simple-move-list, .move-list',
        );
        if (hasResult && /1\/2-1\/2|½-½|\*/.test(hasResult.textContent || '')) {
          return true;
        }
      }
    }

    return false;
  },

  findGameReviewElement() {
    if (this.isGameAborted()) return null;

    const isSabio = (el) => el.id === SABIO_BUTTON_ID || el.closest(`#${SABIO_BUTTON_ID}`);
    const isVisible = (el) => el && el.offsetParent !== null;
    const isTallyCard = (el) =>
      el.closest(
        '.quick-analysis-tally-component, .quick-analysis-animated-tally-component, [class*="tally"]',
      );

    const inModal = (el) =>
      el.closest(
        'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"], [class*="modal" i], [class*="dialog" i], [class*="game-over" i]',
      );
    const inSidebar = (el) =>
      el.closest(
        '.sidebar-view, .game-review-buttons-component, .game-review-emphasis-component, #board-layout-sidebar, .board-layout-sidebar, [class*="sidebar" i]',
      );

    const isReviewCandidate = (el) => {
      if (!el || isSabio(el) || !isVisible(el) || isTallyCard(el)) return false;
      const text = (el.textContent || '').trim().toLowerCase();
      const aria = (el.getAttribute('aria-label') || '').toLowerCase();
      const href = (el.getAttribute('href') || '').toLowerCase();
      const dataCy = (el.getAttribute('data-cy') || '').toLowerCase();

      // Explicit review/analysis indicators
      if (
        text.includes('review') ||
        text.includes('analysis') ||
        text.includes('analyze') ||
        aria.includes('review') ||
        aria.includes('analysis') ||
        href.includes('game-review') ||
        href.includes('analysis') ||
        dataCy.includes('review')
      ) {
        return true;
      }

      // Inside game-over modal: reject generic actions (new game, rematch, close)
      const modal = inModal(el);
      if (modal) {
        const isGenericAction =
          /\b(new\s*\d*\s*min|rematch|new\s*game|play|close|cancel)\b/i.test(text) ||
          /\b(close|cancel|rematch)\b/i.test(aria);
        if (!isGenericAction) {
          return true;
        }
      }

      return false;
    };

    const allCandidates = [];

    // 1. Primary explicit button selectors (Modal & Sidebar)
    const primarySelectors = [
      '[data-cy="game-review-button"]',
      '[data-cy="game-over-review-button"]',
      '[data-cy*="review" i]',
      'a[href*="/game-review/"]',
      'a[href*="/analysis"]',
      '[aria-label*="Game Review" i]',
      '[aria-label*="Review" i]',
      '.game-review-buttons-component a',
      '.game-review-buttons-component button',
      '.game-over-modal-shell-buttons a',
      '.game-over-modal-shell-buttons button',
      '[class*="game-review" i] a',
      '[class*="game-review" i] button',
      '[class*="game-over" i] a',
      '[class*="game-over" i] button',
    ];
    for (const sel of primarySelectors) {
      document.querySelectorAll(sel).forEach((el) => {
        if (isReviewCandidate(el) && !allCandidates.includes(el)) {
          allCandidates.push(el);
        }
      });
    }

    // 2. Fallback text/attribute selectors
    const fallbackSelectors = [
      'a[href*="/game-review/"]',
      'a[href*="/analysis"]',
      'button',
      'a',
    ];
    for (const sel of fallbackSelectors) {
      document.querySelectorAll(sel).forEach((el) => {
        if (isReviewCandidate(el) && !allCandidates.includes(el)) {
          const btn = el.closest('button, a, [role="button"], .ui_v5-button-component') || el;
          if (isReviewCandidate(btn) && !allCandidates.includes(btn)) {
            allCandidates.push(btn);
          }
        }
      });
    }

    if (allCandidates.length === 0) return null;

    // Priority 1: Modal candidate
    const modalHit = allCandidates.find((el) => inModal(el));
    if (modalHit) return modalHit;

    // Modal container buttons fallback
    const modalContainer = document.querySelector(
      'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"], [class*="game-over-modal-shell-buttons"], [class*="game-over-modal-content"], [class*="game-over-modal"], [class*="game-over"]',
    );
    if (modalContainer && isVisible(modalContainer)) {
      const modalBtns = Array.from(modalContainer.querySelectorAll('a, button, [role="button"], .ui_v5-button-component'));
      const modalBtn = modalBtns.find(isReviewCandidate);
      if (modalBtn) {
        return modalBtn;
      }
    }

    // Priority 2: Sidebar candidate
    const sidebarHit = allCandidates.find((el) => inSidebar(el) && !inModal(el));
    if (sidebarHit) return sidebarHit;

    // Priority 3: Any non-modal candidate
    const nonModalHit = allCandidates.find((el) => !inModal(el));
    if (nonModalHit) return nonModalHit;

    return allCandidates[0] || null;
  },

  detectGameOverState() {
    if (this.isGameAborted()) return false;

    // 1. If actively playing (resign button visible), NOT game over
    const isPlaying = document.querySelector<HTMLElement>(
      '[data-cy="resign-button"], button[aria-label="Resign"], .resign-button-component, .live-game-buttons-component:not(.live-game-buttons-game-over)',
    );
    if (isPlaying && isPlaying.offsetParent !== null) return false;

    // 2. Official Game Review button exists (only rendered when game is over)
    if (this.findGameReviewElement()) return true;

    // 3. Move count check: games with fewer than 2 half-moves cannot be a finished reviewable game
    if (this.getMoveCount() < 2) return false;

    // 4. Game over modal, game over dialog or header
    if (
      document.querySelector(
        '[class*="game-over-modal"], [class*="game-over-dialog"], .game-over-buttons-component, [data-cy="game-over-header"]',
      )
    ) {
      return true;
    }

    const isGamePage = /\/game\/(live\/|daily\/)?\d+/.test(window.location.pathname);
    if (!isGamePage) return false;

    // 5. Game outcome / result indicators
    const resultEl = document.querySelector(
      '.game-result, [data-cy="game-over-header"], .header-title-component, .game-over-header',
    );
    if (resultEl) {
      const text = (resultEl.textContent || '').trim();
      const resultPatterns =
        /\b(1-0|0-1|1\/2-1\/2|½-½|won|lost|checkmate|resigned|timeout|time\s*out|draw|stalemate|game\s*over)\b/i;
      if (resultPatterns.test(text)) return true;
    }

    return false;
  },

  detectFigurine(node) {
    if (!node) return '';

    const dataFig =
      node.getAttribute('data-figurine') ||
      node.getAttribute('data-piece') ||
      node.querySelector('[data-figurine]')?.getAttribute('data-figurine') ||
      node.querySelector('[data-piece]')?.getAttribute('data-piece');
    if (dataFig) return dataFig.toUpperCase();

    const figEl =
      node.querySelector(
        '[class*="chess-"], [class*="icon-font-chess"], [class*="figurine"], [class*="knight"], [class*="bishop"], [class*="rook"], [class*="queen"], [class*="king"], [class*="piece"], span[data-piece]',
      ) || node;
    const rawClass =
      typeof figEl.className === 'string' ? figEl.className : figEl.getAttribute?.('class') || '';
    const classStr = ' ' + rawClass.toLowerCase().replace(/[-_]/g, ' ') + ' ';

    if (
      classStr.includes(' knight ') ||
      classStr.includes(' chess n ') ||
      classStr.includes(' wn ') ||
      classStr.includes(' bn ') ||
      classStr.includes(' n ')
    )
      return 'N';
    if (
      classStr.includes(' bishop ') ||
      classStr.includes(' chess b ') ||
      classStr.includes(' wb ') ||
      classStr.includes(' bb ') ||
      classStr.includes(' b ')
    )
      return 'B';
    if (
      classStr.includes(' rook ') ||
      classStr.includes(' chess r ') ||
      classStr.includes(' wr ') ||
      classStr.includes(' br ') ||
      classStr.includes(' r ')
    )
      return 'R';
    if (
      classStr.includes(' queen ') ||
      classStr.includes(' chess q ') ||
      classStr.includes(' wq ') ||
      classStr.includes(' bq ') ||
      classStr.includes(' q ')
    )
      return 'Q';
    if (
      classStr.includes(' king ') ||
      classStr.includes(' chess k ') ||
      classStr.includes(' wk ') ||
      classStr.includes(' bk ') ||
      classStr.includes(' k ')
    )
      return 'K';

    return '';
  },

  parseMoveSan(node) {
    if (!node) return '';

    const directSan = node.getAttribute('data-san') || node.getAttribute('data-move');
    if (directSan && isValidSan(directSan)) {
      return directSan;
    }

    const fig = this.detectFigurine(node);
    const clone = node.cloneNode(true);
    clone
      .querySelectorAll(
        '.clock-component, .time, .badge, .eval, [data-cy="eval"], .move-time-component, .move-time, [class*="time"], [class*="clock"], [class*="eval"], .icon-font-chess, [class*="icon"]',
      )
      .forEach((el) => el.remove());

    let raw = (clone.textContent || '').trim();
    raw = raw
      .replace(/[\u2654\u265A]/g, 'K')
      .replace(/[\u2655\u265B]/g, 'Q')
      .replace(/[\u2656\u265C]/g, 'R')
      .replace(/[\u2657\u265D]/g, 'B')
      .replace(/[\u2658\u265E]/g, 'N')
      .replace(/[\u2659\u265F]/g, '');

    raw = raw.replace(/^[0-9]+(\.|\s|\.\.\.)+/, '').trim();
    raw = raw
      .replace(/^0-0-0([\+#]?)$/i, 'O-O-O$1')
      .replace(/^0-0([\+#]?)$/i, 'O-O$1')
      .replace(/^o-o-o([\+#]?)$/i, 'O-O-O$1')
      .replace(/^o-o([\+#]?)$/i, 'O-O$1');
    raw = raw.replace(/\([^\)]*\)/g, '').replace(/(\+|-)[0-9]+(\.[0-9]+)?/g, '');
    raw = raw.replace(/[?!]/g, '');
    raw = raw.replace(/[^a-zA-Z0-9+=#xX\-]/g, '').trim();

    if (!raw) return '';

    if (
      fig &&
      !raw.startsWith('O-O') &&
      !raw.toUpperCase().startsWith(fig) &&
      !/^[KQRNB]/.test(raw)
    ) {
      raw = fig + raw;
    }

    return isValidSan(raw) ? raw : '';
  },

  extractPlayerMeta() {
    const usernames = [];

    const getUsernameFromEl = (el) => {
      if (!el) return '';
      const link = el.querySelector('a[href*="/member/"]');
      if (link) {
        const m = (link.getAttribute('href') || '').match(/\/member\/([a-zA-Z0-9_-]+)/);
        if (m && m[1]) return cleanUsername(m[1]);
      }
      const namedEl = el.querySelector(
        '.user-username-component, .user-tagline-username, [data-username], .username',
      );
      if (namedEl) {
        const u = namedEl.getAttribute('data-username') || namedEl.textContent;
        if (u) return cleanUsername(u);
      }
      return cleanUsername(el.innerText?.split(/[\s(]/)[0] || '');
    };

    const topEl = document.querySelector(
      '.board-layout-player-top, .board-layout-top, .player-component.top, .player-component.player-top, [class*="player-top"]',
    );
    const bottomEl = document.querySelector(
      '.board-layout-player-bottom, .board-layout-bottom, .player-component.bottom, .player-component.player-bottom, [class*="player-bottom"]',
    );

    let topName = getUsernameFromEl(topEl);
    let bottomName = getUsernameFromEl(bottomEl);

    if (!topName || !bottomName) {
      const playerComponents = Array.from(
        document.querySelectorAll(
          '.player-component, .user-tagline-component, [class*="player-row"]',
        ),
      );
      if (playerComponents.length >= 2) {
        if (!topName) topName = getUsernameFromEl(playerComponents[0]);
        if (!bottomName)
          bottomName = getUsernameFromEl(playerComponents[playerComponents.length - 1]);
      }
    }

    document.querySelectorAll('a[href*="/member/"]').forEach((a) => {
      const href = a.getAttribute('href') || '';
      const match = href.match(/\/member\/([a-zA-Z0-9_-]+)/);
      if (match && match[1]) {
        const u = cleanUsername(match[1]);
        if (u && !usernames.includes(u)) {
          usernames.push(u);
        }
      }
    });

    if (bottomName && !usernames.includes(bottomName)) usernames.unshift(bottomName);
    if (topName && !usernames.includes(topName)) usernames.push(topName);

    const loggedInEl = document.querySelector(
      'meta[name="user-username"], meta[name="username"], [data-username], .user-nav-username, .nav-menu-user-username, #user-nav [data-username]',
    );
    const loggedInUser = cleanUsername(
      loggedInEl?.getAttribute('content') ||
        loggedInEl?.getAttribute('data-username') ||
        loggedInEl?.textContent ||
        '',
    );
    if (loggedInUser && !usernames.includes(loggedInUser)) {
      usernames.push(loggedInUser);
    }

    let isFlipped =
      document.querySelector(
        '.board.flipped, .board-layout-main.flipped, .board.black, [class*="board-flipped"], wc-chess-board.flipped, chess-board.flipped, [flipped="true"]',
      ) !== null;

    if (!isFlipped) {
      const coordTexts = Array.from(
        document.querySelectorAll(
          '.coordinates text, text.coordinate-light, text.coordinate-dark, [class*="coordinate"]',
        ),
      );
      const text8 = coordTexts.find((el) => el.textContent?.trim() === '8');
      const text1 = coordTexts.find((el) => el.textContent?.trim() === '1');
      if (text8 && text1) {
        const rect8 = text8.getBoundingClientRect();
        const rect1 = text1.getBoundingClientRect();
        if (rect8.top > rect1.top) {
          isFlipped = true;
        }
      }
    }

    const targetUser = bottomName || loggedInUser || usernames[0] || '';
    const whiteName = isFlipped ? topName : bottomName || usernames[0] || 'White';
    const blackName = isFlipped ? bottomName : topName || usernames[1] || 'Black';

    return {
      whiteName,
      blackName,
      isFlipped,
      usernames,
      targetUser,
    };
  },

  formatPgnString(movesList) {
    if (!movesList || movesList.length === 0) return '';
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '.');
    const meta = this.extractPlayerMeta();
    const headers = [
      `[Event "Chess.com Game"]`,
      `[Site "Chess.com"]`,
      `[Date "${dateStr}"]`,
      `[White "${meta.whiteName}"]`,
      `[Black "${meta.blackName}"]`,
      `[Result "*"]`,
    ].join('\n');

    let moveText = '';
    for (let i = 0; i < movesList.length; i++) {
      if (i % 2 === 0) {
        const moveNum = Math.floor(i / 2) + 1;
        moveText += `${moveNum}. ${movesList[i]} `;
      } else {
        moveText += `${movesList[i]} `;
      }
    }

    return `${headers}\n\n${moveText.trim()}`;
  },

  extractPgnFromDOM() {
    const moves = this.extractMovesArray();
    return moves.length > 0 ? this.formatPgnString(moves) : '';
  },

  extractGameIdFromUrl() {
    const match =
      window.location.pathname.match(
        /(?:game\/(?:live|daily)|game|analysis\/game\/(?:live|daily))\/(\d+)/,
      ) ||
      window.location.href.match(/[?&#]g=(\d+)/) ||
      window.location.pathname.match(/\/(\d+)(?:\?|$)/);
    return match ? match[1] : null;
  },

  fetchOfficialPgn(usernames, gameId) {
    return new Promise((resolve) => {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage(
          {
            type: 'FETCH_CHESSCOM_PGN',
            usernames: usernames,
            gameId: gameId,
          },
          (response) => {
            if (response && response.success && response.pgn) {
              resolve({ pgn: response.pgn, isNewAccount: false });
            } else {
              resolve({
                pgn: '',
                isNewAccount: Boolean(response?.isNewAccount),
                newUsername: response?.newUsername || '',
              });
            }
          },
        );
      } else {
        resolve({ pgn: '', isNewAccount: false });
      }
    });
  },

  handleReviewClick() {
    const meta = this.extractPlayerMeta();
    const gameId = this.extractGameIdFromUrl();
    const domPgn = this.extractPgnFromDOM();

    openSabioSidebar({
      initialPgn: domPgn,
      meta: meta,
      gameId: gameId,
      platform: 'chesscom',
      fetchOfficialPgnFn: () => this.fetchOfficialPgn(meta.usernames, gameId),
    });
  },

  doInject(reviewEl) {
    if (this.isInjecting) return;
    const existing = document.getElementById(SABIO_BUTTON_ID);

    if (!reviewEl) {
      if (this.detectGameOverState()) {
        if (existing && existing.classList.contains('sabiochess-review-btn--floating')) return;
        if (existing) existing.remove();

        try {
          this.isInjecting = true;
          const sabioBtn = createSabioButton(true, () => this.handleReviewClick());
          document.body.appendChild(sabioBtn);
        } finally {
          this.isInjecting = false;
        }
      } else {
        if (existing) existing.remove();
        closeSabioSidebar();
      }
      return;
    }

    const inModal = (el) =>
      el &&
      el.closest(
        '[class*="game-over-modal"], [class*="game-over-dialog"], [class*="game-over-shell"], [class*="game-over"]',
      );

    let targetEl;
    if (inModal(reviewEl)) {
      targetEl =
        reviewEl.closest('button, a, [role="button"], .ui_v5-button-component') || reviewEl;
    } else {
      const reviewContainer = document.querySelector('.game-review-buttons-component');
      if (reviewContainer) {
        targetEl = reviewContainer;
      } else {
        targetEl =
          reviewEl.closest('button, a, [role="button"], .ui_v5-button-component') || reviewEl;
      }
    }

    if (existing) {
      if (existing.classList.contains('sabiochess-review-btn--floating')) {
        existing.remove();
      } else {
        const sameParent = existing.parentElement === targetEl.parentElement;
        const isDirectPrecedingSibling = targetEl.previousElementSibling === existing;

        if (sameParent && isDirectPrecedingSibling) {
          return;
        }
      }
    }

    try {
      this.isInjecting = true;
      const existingAgain = document.getElementById(SABIO_BUTTON_ID);
      if (existingAgain) existingAgain.remove();

      const sabioBtn = createSabioButton(false, () => this.handleReviewClick());

      try {
        targetEl.insertAdjacentElement('beforebegin', sabioBtn);
      } catch {
        targetEl.parentElement?.insertBefore(sabioBtn, targetEl);
      }
    } finally {
      this.isInjecting = false;
    }
  },

  checkAndInject() {
    if (this.isInjecting) return;

    if (this.isGameAborted()) {
      if (this.nonModalTimer) {
        clearTimeout(this.nonModalTimer);
        this.nonModalTimer = null;
      }
      const existing = document.getElementById(SABIO_BUTTON_ID);
      if (existing) existing.remove();
      return;
    }

    const isGamePage = /\/game\//.test(window.location.pathname);
    if (!isGamePage) {
      const hasReviewElement = document.querySelector(
        '[data-cy="game-review-button"], [data-cy="game-over-review-button"], [aria-label="Game Review"]',
      );
      if (!hasReviewElement) {
        if (this.nonModalTimer) {
          clearTimeout(this.nonModalTimer);
          this.nonModalTimer = null;
        }
        const existing = document.getElementById(SABIO_BUTTON_ID);
        if (existing) existing.remove();
        closeSabioSidebar();
        return;
      }
    }

    const reviewEl = this.findGameReviewElement();
    const existing = document.getElementById(SABIO_BUTTON_ID);

    const inModal = (el) =>
      el &&
      el.closest(
        '[class*="game-over-modal"], [class*="game-over-dialog"], [class*="game-over-shell"], [class*="game-over"]',
      );
    const isTargetInModal = reviewEl ? Boolean(inModal(reviewEl)) : false;

    // 1. Target is in MODAL: Highest Priority -> Inject IMMEDIATELY!
    if (isTargetInModal) {
      if (this.nonModalTimer) {
        clearTimeout(this.nonModalTimer);
        this.nonModalTimer = null;
      }
      this.doInject(reviewEl);
      return;
    }

    // If button was previously in modal, remove it when modal closes
    if (existing && inModal(existing)) {
      existing.remove();
    }

    // 2. If button is already injected in non-modal target container, stay there
    if (reviewEl) {
      const targetEl =
        reviewEl.closest('button, a, [role="button"], .ui_v5-button-component') || reviewEl;
      if (existing && existing.parentElement === targetEl.parentElement) {
        if (this.nonModalTimer) {
          clearTimeout(this.nonModalTimer);
          this.nonModalTimer = null;
        }
        this.doInject(reviewEl);
        return;
      }
    }

    // 3. Non-modal target (Sidebar or Board fallback): delay injection so game-over modal has time to appear without flickering in sidebar first
    if (!this.nonModalTimer) {
      this.nonModalTimer = setTimeout(() => {
        this.nonModalTimer = null;
        this.doInject(this.findGameReviewElement());
      }, 800);
    }
  },
};
