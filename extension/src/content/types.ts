export interface PlayerMeta {
  isFlipped: boolean;
  targetUser: string;
  usernames: string[];
}

export interface OfficialPgnResult {
  pgn: string | null;
  isNewAccount?: boolean;
  newUsername?: string;
}

export interface OpenSidebarOptions {
  initialPgn: string;
  meta: PlayerMeta | null;
  gameId: string | null;
  platform: 'chesscom' | 'lichess';
  fetchOfficialPgnFn?: () => Promise<string | OfficialPgnResult | null>;
}

export interface PlatformAdapter {
  isInjecting: boolean;
  checkAndInject: () => void;
  extractPlayerMeta?: () => PlayerMeta;
  fetchOfficialPgn?: (usernames: string[], gameId: string | null) => Promise<OfficialPgnResult | null>;
  [key: string]: any;
}

export type ExtensionSettings = Record<string, unknown>;

declare global {
  const chrome:
    | {
        runtime?: {
          sendMessage?: (message: unknown, callback?: (response: any) => void) => void;
        };
        storage?: {
          local?: {
            get: (keys: string[], callback: (result: Record<string, any>) => void) => void;
            set: (items: Record<string, unknown>) => void;
          };
        };
      }
    | undefined;

  interface Window {
    __setSabioUrl?: (url?: string) => void;
    __testFetchGame?: (url?: string) => Promise<OfficialPgnResult | null>;
  }
}
