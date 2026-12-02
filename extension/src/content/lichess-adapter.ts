import { PlatformAdapter } from './types';
import { closeSabioSidebar, openSabioSidebar } from './sidebar';
import { SABIO_BUTTON_ID, cleanUsername, createSabioButton, isValidSan } from './utils';

export const LichessAdapter: PlatformAdapter = {
  isInjecting: false,

  STATIC_ROUTES: new Set([
    '',
    'analysis',
    'training',
    'practice',
    'broadcast',
    'streamer',
    'tournament',
    'inbox',
    'account',
    'editor',
    'paste',
    'learn',
    'patron',
    'teams',
    'team',
    'forum',
    'blog',
    'video',
    'swiss',
    'simul',
    'streak',
    'storm',
    'racer',
    'coach',
    'games',
    'player',
    'page',
    'insights',
    'tv',
    'study',
    'class',
    'coordinate',
    'puzzle',
    'pref',
    'settings',
    'faq',
    'about',
    'contact',
    'terms',
    'privacy',
  ]),

  extractGameId() {
    const pathname = window.location.pathname;
    const segments = pathname.split('/').filter(Boolean);
    if (!segments.length) return null;

    // Handle /analysis/standard/6nyeBPlN or /analysis/6nyeBPlN
    if (segments[0] === 'analysis') {
      const candidate = segments[segments.length - 1];
      if (
        candidate &&
        candidate.length >= 8 &&
        candidate !== 'analysis' &&
        candidate !== 'standard'
      ) {
        return candidate.slice(0, 8);
      }
    }

    // Handle /{gameId} or /{gameId}/white or /{gameId}/black
    const firstSegment = segments[0];
    if (
      firstSegment &&
      firstSegment.length >= 8 &&
      !this.STATIC_ROUTES.has(firstSegment.toLowerCase())
    ) {
      return firstSegment.slice(0, 8);
    }

    // Match 8-char base58 id in URL
    const match = pathname.match(/\/([a-zA-Z0-9]{8})(?:[/?#]|$)/);
    if (match && !this.STATIC_ROUTES.has(match[1].toLowerCase())) {
      return match[1];
    }

    return null;
  },

  extractMovesArray() {
    const moveNodes = Array.from(
      document.querySelectorAll(
        'rmoves u8t, rmoves move, tview2 move, tview2 u8t, .analyse__moves move, .analyse__moves u8t, .round__app u8t, .round__app move, .rreplay u8t, u8t, [data-san], [data-ply]',
      ),
    );

    const moves = [];
    for (const node of moveNodes) {
      const directSan = node.getAttribute('data-san');
      if (directSan && isValidSan(directSan)) {
        moves.push(directSan);
        continue;
      }

      const clone = node.cloneNode(true) as Element;
      clone
        .querySelectorAll(
          'eval, time, index, c3t, .c3t, [class*="eval"], [class*="time"], [class*="glyph"]',
        )
        .forEach((el) => el.remove());
      let text = (clone.textContent || '').trim();
      text = text.replace(/^[0-9]+(\.|\s|\.\.\.)+/, '').trim();
      text = text.replace(/[^a-zA-Z0-9+=#xX\-]/g, '').trim();

      if (text) {
        text = text.replace(/^0-0-0([\+#]?)$/i, 'O-O-O$1').replace(/^0-0([\+#]?)$/i, 'O-O$1');
      }

      if (isValidSan(text)) {
        moves.push(text);
      }
    }
    return moves;
  },

  getMoveCount() {
    return this.extractMovesArray().length;
  },

  isGameAborted() {
    // 1. Semantic attributes: images, SVGs, or fair-play links
    if (
      document.querySelector(
        'img[src*="abort" i], img[alt*="abort" i], svg[aria-label*="abort" i], [data-glyph*="abort" i], [class*="abort" i], a[href*="fair-play" i], a[href*="sportsmanship" i]',
      )
    ) {
      return true;
    }

    // 2. Scan dialogs, headings, alerts, and status elements for aborted text
    const elements = document.querySelectorAll<HTMLElement>(
      'dialog, [role="dialog"], [role="alert"], [role="status"], [class*="status" i], [class*="result" i], [class*="follow-up" i], [class*="meta" i], [class*="alert" i], [class*="toast" i], [class*="message" i], h1, h2, h3, h4, .round__side, .rcontrols',
    );
    for (const el of elements) {
      if (el.offsetParent !== null || el.offsetHeight > 0) {
        const text = (el.textContent || '').trim();
        if (/\babort/i.test(text)) {
          return true;
        }
      }
    }

    return false;
  },

  detectGameOverState() {
    if (this.isGameAborted()) return false;

    const pathname = window.location.pathname;
    if (pathname === '/' || pathname === '') return false;

    const gameId = this.extractGameId();
    const isAnalysis = pathname.startsWith('/analysis');
    if (!gameId && !isAnalysis) return false;

    // Move count check: fewer than 2 moves (0 or 1 ply) without analysis page is not game over
    if (!isAnalysis && this.getMoveCount() < 2) return false;

    // 1. Active play indicators (resign/draw buttons by ARIA, data attributes, actions)
    const isPlaying = document.querySelector<HTMLElement>(
      '[data-act="resign"], [data-act="draw"], [aria-label*="resign" i], [aria-label*="draw" i], .rcontrols .resign, button.resign, .force-resign, .round__app.playing, main.round.playing',
    );
    if (isPlaying && isPlaying.offsetParent !== null) return false;

    // 2. Post-game action links inside game containers (functional URLs: rematch, new game, analysis)
    const postGameAction = document.querySelector<HTMLElement>(
      '.follow-up a, .round__side a[href*="/analysis"], .rcontrols a[href*="/analysis"], .round__app.finished, main.round.finished, .round__side a[href*="/rematch"], .rcontrols a[href*="/rematch"], .round__side a[href*="/new-opponent"], .rcontrols a[href*="/new-opponent"]',
    );
    if (postGameAction && postGameAction.offsetParent !== null) return true;

    // 3. Analysis pages (only if analysis tools are rendered)
    if (isAnalysis) {
      const analyseControls = document.querySelector<HTMLElement>(
        '.analyse__tools, .analyse__side, .analyse__controls',
      );
      if (analyseControls && analyseControls.offsetParent !== null) return true;
    }

    // 4. Game outcome text indicators
    const resultEl = document.querySelector(
      '.rcontrols .result, .round__side .result, .result-wrap, .status, p.status, .game__meta .status, .game__meta, [data-result]',
    );
    if (resultEl) {
      const text = (resultEl.textContent || '').trim();
      const resultPatterns =
        /\b(1-0|0-1|1\/2-1\/2|½-½|victorious|checkmate|resigned|timeout|time\s*out|draw|stalemate|time\s*forfeit|game\s*over)\b/i;
      if (resultPatterns.test(text)) return true;
    }

    return false;
  },

  findInjectionTarget() {
    if (!this.detectGameOverState()) return null;

    const isSabio = (el) => el.id === SABIO_BUTTON_ID || el.closest(`#${SABIO_BUTTON_ID}`);
    const isVisible = (el) => el && el.offsetParent !== null;

    // 1. Inside .follow-up container (Game Over action panel on right side)
    const followUp = document.querySelector(
      '.follow-up, .rcontrols .follow-up, .round__side .follow-up, .round__app .follow-up',
    );
    if (followUp && isVisible(followUp)) {
      const buttons = Array.from(followUp.querySelectorAll('a, button, .fbt')).filter(
        (el) => !isSabio(el),
      );
      const analysisBtn = buttons.find((el) => {
        const text = (el.textContent || '').trim().toLowerCase();
        const href = el.getAttribute('href') || '';
        return (
          text.includes('analysis') ||
          el.classList.contains('analysis') ||
          href.includes('analysis')
        );
      });

      if (analysisBtn) {
        return { element: analysisBtn, placement: 'afterend' };
      }

      if (buttons.length > 0) {
        return { element: buttons[buttons.length - 1], placement: 'afterend' };
      }

      return { element: followUp, placement: 'appendChild' };
    }

    // 2. Buttons in right side controls matching "Analysis board", "Rematch", or "New opponent"
    const candidateBtns = Array.from(
      document.querySelectorAll(
        '.round__side a, .round__side button, .rcontrols a, .rcontrols button, a.fbt, button.fbt, a.analysis',
      ),
    );
    const foundBtn = candidateBtns.find((el) => {
      if (isSabio(el) || !isVisible(el)) return false;
      const text = (el.textContent || '').trim().toLowerCase();
      return (
        text.includes('analysis board') ||
        text.includes('analysis') ||
        text.includes('rematch') ||
        text.includes('opponent')
      );
    });
    if (foundBtn) {
      return { element: foundBtn, placement: 'afterend' };
    }

    // 3. Analysis page tools panel (/analysis/...)
    const analyseControls = document.querySelector(
      '.analyse__tools .analyse__controls, .analyse__side .analyse__tools, .analyse__controls, .analyse__side',
    );
    if (analyseControls && isVisible(analyseControls)) {
      return { element: analyseControls, placement: 'appendChild' };
    }

    // 4. Side controls fallback (only when game is finished)
    const sideControls = document.querySelector(
      '.round__side .rcontrols, .round__side, .rcontrols, .round__underboard',
    );
    if (sideControls && isVisible(sideControls)) {
      return { element: sideControls, placement: 'appendChild' };
    }

    return null;
  },

  extractPlayerMeta() {
    const usernames = [];

    const getUsernameFromEl = (el) => {
      if (!el) return '';
      const link = el.querySelector('a.user-link, a[href^="/@/"]');
      if (link) {
        const href = link.getAttribute('href') || '';
        const m = href.match(/\/@\/([a-zA-Z0-9_-]+)/);
        if (m && m[1]) return cleanUsername(m[1]);
        return cleanUsername(link.textContent || '');
      }
      return cleanUsername(el.textContent || '');
    };

    const topEl = document.querySelector(
      '.ruser-top, .ruser.top, .player.top, [class*="player-top"]',
    );
    const bottomEl = document.querySelector(
      '.ruser-bottom, .ruser.bottom, .player.bottom, [class*="player-bottom"]',
    );

    let topName = getUsernameFromEl(topEl);
    let bottomName = getUsernameFromEl(bottomEl);

    // Logged-in user in navigation
    const loggedInEl = document.querySelector(
      '#user_tag, a#user_tag, [data-user], #dasher_app .user-link',
    );
    const loggedInUser = cleanUsername(
      loggedInEl?.getAttribute('data-user') ||
        document.body.getAttribute('data-user') ||
        loggedInEl?.textContent ||
        '',
    );

    // Orientation detection
    let isFlipped =
      document.querySelector(
        'cg-wrap.orientation-black, .orientation-black, cg-board.black, .is2d.black, [class*="black-orientation"]',
      ) !== null;

    if (!isFlipped) {
      const rankTexts = Array.from(
        document.querySelectorAll('.ranks text, .ranks coord, coord.rank'),
      );
      if (rankTexts.length > 0) {
        const firstRank = rankTexts[0].textContent?.trim();
        if (firstRank === '1') isFlipped = true;
      }
    }

    if (bottomName && !usernames.includes(bottomName)) usernames.push(bottomName);
    if (topName && !usernames.includes(topName)) usernames.push(topName);
    if (loggedInUser && !usernames.includes(loggedInUser)) usernames.push(loggedInUser);

    const targetUser = bottomName || loggedInUser || usernames[0] || '';
    const whiteName = isFlipped ? topName || 'White' : bottomName || usernames[0] || 'White';
    const blackName = isFlipped ? bottomName || 'Black' : topName || usernames[1] || 'Black';

    return {
      whiteName,
      blackName,
      isFlipped,
      usernames,
      targetUser,
    };
  },

  extractPgnFromDOM() {
    const moves = this.extractMovesArray();
    if (moves.length === 0) return '';

    const meta = this.extractPlayerMeta();
    const gameId = this.extractGameId();
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '.');

    const headers = [
      `[Event "Lichess Game"]`,
      `[Site "https://lichess.org/${gameId || ''}"]`,
      `[Date "${dateStr}"]`,
      `[White "${meta.whiteName}"]`,
      `[Black "${meta.blackName}"]`,
      `[Result "*"]`,
    ].join('\n');

    let moveText = '';
    for (let i = 0; i < moves.length; i++) {
      if (i % 2 === 0) {
        const moveNum = Math.floor(i / 2) + 1;
        moveText += `${moveNum}. ${moves[i]} `;
      } else {
        moveText += `${moves[i]} `;
      }
    }

    return `${headers}\n\n${moveText.trim()}`;
  },

  fetchOfficialPgn(gameId, usernames) {
    return new Promise((resolve) => {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage(
          {
            type: 'FETCH_LICHESS_PGN',
            platform: 'lichess',
            gameId: gameId,
            usernames: usernames,
          },
          (response) => {
            if (response && response.success && response.pgn) {
              resolve({ pgn: response.pgn, isNewAccount: false });
            } else {
              resolve({ pgn: '', isNewAccount: false });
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
    const gameId = this.extractGameId();
    const domPgn = this.extractPgnFromDOM();

    openSabioSidebar({
      initialPgn: domPgn,
      meta: meta,
      gameId: gameId,
      platform: 'lichess',
      fetchOfficialPgnFn: () => this.fetchOfficialPgn(gameId, meta.usernames),
    });
  },

  checkAndInject() {
    if (this.isInjecting) return;

    if (this.isGameAborted()) {
      const existing = document.getElementById(SABIO_BUTTON_ID);
      if (existing) existing.remove();
      return;
    }

    const targetInfo = this.findInjectionTarget();
    const existing = document.getElementById(SABIO_BUTTON_ID);

    if (!targetInfo) {
      if (this.detectGameOverState()) {
        if (existing && existing.classList.contains('sabiochess-review-btn--floating')) return;
        if (existing) existing.remove();

        try {
          this.isInjecting = true;
          const sabioBtn = createSabioButton(
            true,
            () => this.handleReviewClick(),
            'sabiochess-review-btn--lichess',
          );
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

    const { element: targetEl, placement } = targetInfo;

    if (existing) {
      if (existing.classList.contains('sabiochess-review-btn--floating')) {
        existing.remove();
      } else {
        const sameParent = existing.parentElement === targetEl.parentElement;
        if (sameParent) return;
      }
    }

    try {
      this.isInjecting = true;
      const existingAgain = document.getElementById(SABIO_BUTTON_ID);
      if (existingAgain) existingAgain.remove();

      const sabioBtn = createSabioButton(
        false,
        () => this.handleReviewClick(),
        'sabiochess-review-btn--lichess',
      );

      if (placement === 'afterend') {
        targetEl.insertAdjacentElement('afterend', sabioBtn);
      } else if (placement === 'prepend') {
        targetEl.prepend(sabioBtn);
      } else {
        targetEl.appendChild(sabioBtn);
      }
    } catch {
      targetEl.parentElement?.appendChild(
        createSabioButton(
          false,
          () => this.handleReviewClick(),
          'sabiochess-review-btn--lichess',
        ),
      );
    } finally {
      this.isInjecting = false;
    }
  },
};
