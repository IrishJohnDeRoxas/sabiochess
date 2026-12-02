import { ExtensionSettings } from './types';

export const SABIO_BUTTON_ID = 'sabiochess-review-injected-btn';
export const SIDEBAR_ID = 'sabiochess-sidebar-container';

const PROD_URL = 'https://sabiochess.com';
const FALLBACK_URL = 'https://sabiochess.irishjohnderoxas.workers.dev';
const HEALTH_CACHE_TTL = 5 * 60 * 1000;
const EXTENSION_SETTINGS_KEY = 'sabiochess_extension_settings_v2';

export const isLichess = window.location.hostname.includes('lichess.org');
export const isChessCom = window.location.hostname.includes('chess.com');

let sabioBaseUrl = PROD_URL;
let healthCacheResult: string | null = null;
let healthCacheTime = 0;

export function getBaseUrl(): string {
  return sabioBaseUrl;
}

export function resolveBaseUrl(): Promise<string> {
  try {
    const stored = localStorage.getItem('sabiochess_target_url');
    if (stored && stored.trim().length > 0) {
      sabioBaseUrl = stored.trim().replace(/\/+$/, '');
      return Promise.resolve(sabioBaseUrl);
    }
  } catch {}

  if (healthCacheResult !== null && Date.now() - healthCacheTime < HEALTH_CACHE_TTL) {
    sabioBaseUrl = healthCacheResult;
    return Promise.resolve(sabioBaseUrl);
  }

  return new Promise((resolve) => {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: 'HEALTH_CHECK', url: PROD_URL }, (response) => {
        const available = Boolean(response && response.available);
        healthCacheResult = available ? PROD_URL : FALLBACK_URL;
        healthCacheTime = Date.now();
        sabioBaseUrl = healthCacheResult;
        if (!available) {
          console.log('[SabioChess] Prod unavailable, using fallback:', FALLBACK_URL);
        }
        resolve(sabioBaseUrl);
      });
    } else {
      sabioBaseUrl = PROD_URL;
      resolve(sabioBaseUrl);
    }
  });
}

export function updateTargetUrl(): string {
  let target = PROD_URL;
  try {
    const stored = localStorage.getItem('sabiochess_target_url');
    if (stored && stored.trim().length > 0) {
      target = stored.trim().replace(/\/+$/, '');
    }
  } catch {}

  sabioBaseUrl = target;
  return sabioBaseUrl;
}

updateTargetUrl();
resolveBaseUrl();

window.addEventListener('storage', (e) => {
  if (e.key === 'sabiochess_target_url') {
    const newUrl = updateTargetUrl();
    console.log('[SabioChess] Target URL updated:', newUrl);
  }
});

window.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SABIO_SET_TARGET_URL') {
    sabioBaseUrl = event.data.url ? String(event.data.url).trim().replace(/\/+$/, '') : PROD_URL;
    console.log('[SabioChess] Target URL updated via message:', sabioBaseUrl);
  }
});

window.__setSabioUrl = (url?: string) => {
  if (url) {
    localStorage.setItem('sabiochess_target_url', url);
    sabioBaseUrl = url.trim().replace(/\/+$/, '');
    console.log('[SabioChess] Target URL set to:', sabioBaseUrl);
  } else {
    localStorage.removeItem('sabiochess_target_url');
    sabioBaseUrl = PROD_URL;
    console.log('[SabioChess] Target URL reset to default:', PROD_URL);
  }
};

export function isValidSan(san: string): boolean {
  if (!san) return false;
  return /^((O-O(-O)?)|([KQRNB]?[a-h]?[1-8]?x?[a-h][1-8](=[QRNB])?))[\+#]?$/.test(san);
}

export function cleanUsername(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .trim();
}

export function createSabioButton(
  isFloating: boolean,
  onClickHandler: () => void,
  extraClass = '',
): HTMLButtonElement {
  const sabioBtn = document.createElement('button');
  sabioBtn.id = SABIO_BUTTON_ID;
  const baseClass = isFloating
    ? 'sabiochess-review-btn sabiochess-review-btn--floating'
    : 'sabiochess-review-btn';
  sabioBtn.className = extraClass ? `${baseClass} ${extraClass}` : baseClass;
  sabioBtn.type = 'button';
  sabioBtn.title = 'Open instant Stockfish analysis on SabioChess';
  sabioBtn.innerHTML = `
    <div class="sabiochess-logo-badge">
      <svg viewBox="0 0 45 45" width="16" height="16" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M22.5 7.5 C20 7.5 18 9.5 18 12 C18 13.1 18.4 14.1 19 14.9 C16.8 16.2 15.5 18.5 15.5 21.2 C15.5 23.4 16.5 25.3 18.1 26.6 C14.8 27.8 10 32.5 10 40.5 L35 40.5 C35 32.5 30.2 27.8 26.9 26.6 C28.5 25.3 29.5 23.4 29.5 21.2 C29.5 18.5 28.2 16.2 26 14.9 C26.6 14.1 27 13.1 27 12 C27 9.5 25 7.5 22.5 7.5 Z" fill="#FFFFFF" stroke="#222222" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>
        <line x1="12" y1="39" x2="33" y2="39" stroke="#222222" stroke-width="2" stroke-linecap="round"/>
      </svg>
    </div>
    <span class="sabiochess-btn-text">SABIO<span class="sabiochess-text-orange">CHESS</span> REVIEW</span>
  `;

  sabioBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClickHandler();
  });

  return sabioBtn;
}

export function saveExtensionSettings(settings: ExtensionSettings): void {
  if (!settings || typeof settings !== 'object') return;
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    try {
      chrome.storage.local.set({ [EXTENSION_SETTINGS_KEY]: settings });
    } catch {}
  }
  try {
    localStorage.setItem(EXTENSION_SETTINGS_KEY, JSON.stringify(settings));
  } catch {}
}

export function getExtensionSettings(callback: (settings: ExtensionSettings | null) => void): void {
  const fallbackLocal = () => {
    try {
      const raw = localStorage.getItem(EXTENSION_SETTINGS_KEY);
      if (raw) {
        callback(JSON.parse(raw));
        return;
      }
    } catch {}
    callback(null);
  };

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    try {
      chrome.storage.local.get([EXTENSION_SETTINGS_KEY], (res) => {
        if (res && res[EXTENSION_SETTINGS_KEY]) {
          callback(res[EXTENSION_SETTINGS_KEY]);
          return;
        }
        fallbackLocal();
      });
      return;
    } catch {}
  }
  fallbackLocal();
}

export function syncSettingsToIframe(iframe: HTMLIFrameElement | null): void {
  if (!iframe || !iframe.contentWindow) return;
  getExtensionSettings((settings) => {
    if (settings && iframe && iframe.contentWindow) {
      iframe.contentWindow.postMessage({ type: 'SABIO_APPLY_SETTINGS', settings }, '*');
    }
  });
}
