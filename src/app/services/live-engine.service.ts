import { Injectable, NgZone, OnDestroy, inject, signal } from '@angular/core';
import { LiveEngineLine } from '../models/analysis.model';
import { formatEnginePvLine, RawEnginePvInfo } from '../utils/engine-line-formatter.util';
import { generateHeuristicLiveLines } from '../utils/heuristic-engine.util';
import { SettingsService } from './settings.service';

@Injectable({
  providedIn: 'root',
})
export class LiveEngineService implements OnDestroy {
  private readonly settings = inject(SettingsService);
  private readonly zone = inject(NgZone);

  private liveWorker: Worker | null = null;
  private isLiveWorkerReady = false;
  private liveWorkerAvailable = false;
  private liveWorkerTimer: ReturnType<typeof setTimeout> | null = null;
  private isDestroyed = false;
  private currentLiveFen = '';
  private pendingLiveFen: string | null = null;
  private isLiveSearching = false;
  private activePvMap = new Map<number, RawEnginePvInfo>();

  readonly liveEngineLines = signal<LiveEngineLine[]>([]);
  readonly liveDepth = signal<number>(0);
  readonly hoveredLineRank = signal<number | null>(null);
  readonly isLiveCalculating = signal<boolean>(false);

  constructor() {
    this.scheduleLiveWorkerInit();
  }

  private scheduleLiveWorkerInit(): void {
    if (typeof window === 'undefined' || typeof Worker === 'undefined') {
      this.liveWorkerAvailable = false;
      return;
    }

    const start = () => {
      this.liveWorkerTimer = null;
      if (!this.isDestroyed) {
        this.initLiveWorker();
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (!this.isDestroyed) {
          this.liveWorkerTimer = setTimeout(start, 0);
        }
      });
    } else {
      this.liveWorkerTimer = setTimeout(start, 0);
    }
  }

  private initLiveWorker(): void {
    if (typeof Worker === 'undefined') {
      this.liveWorkerAvailable = false;
      return;
    }
    try {
      this.liveWorker = new Worker('engine/v18/lite/stockfish.js#stockfish.wasm');
      this.liveWorker.onmessage = (event) => {
        this.zone.run(() => this.handleLiveWorkerMessage(event.data));
      };
      this.liveWorker.onerror = () => {
        this.zone.run(() => {
          this.liveWorkerAvailable = false;
          this.isLiveCalculating.set(false);
        });
      };
      this.liveWorker.postMessage('uci');
      this.liveWorkerAvailable = true;
    } catch {
      this.liveWorkerAvailable = false;
    }
  }

  private handleLiveWorkerMessage(message: string): void {
    if (message === 'uciok') {
      this.liveWorker?.postMessage('setoption name MultiPV value 3');
      this.liveWorker?.postMessage('isready');
    } else if (message === 'readyok') {
      this.isLiveWorkerReady = true;
      if (this.pendingLiveFen) {
        const fen = this.pendingLiveFen;
        this.pendingLiveFen = null;
        this.sendLiveSearch(fen);
      } else if (this.currentLiveFen) {
        this.sendLiveSearch(this.currentLiveFen);
      }
    } else if (message.startsWith('info ')) {
      this.parseLiveWorkerInfo(message);
    } else if (message.startsWith('bestmove ')) {
      this.isLiveSearching = false;
      this.isLiveCalculating.set(false);
      if (this.pendingLiveFen) {
        const fen = this.pendingLiveFen;
        this.pendingLiveFen = null;
        this.sendLiveSearch(fen);
      }
    }
  }

  private parseLiveWorkerInfo(message: string): void {
    const parts = message.split(' ');
    const pvIndex = parts.indexOf('pv');
    if (pvIndex === -1) return;

    let multipv = 1;
    const mpvIndex = parts.indexOf('multipv');
    if (mpvIndex !== -1) {
      multipv = parseInt(parts[mpvIndex + 1], 10) || 1;
    }

    let depth = 0;
    const depthIndex = parts.indexOf('depth');
    if (depthIndex !== -1) {
      depth = parseInt(parts[depthIndex + 1], 10) || 0;
    }

    let scoreCp: number | null = null;
    let mate: number | null = null;
    const scoreIndex = parts.indexOf('score');
    if (scoreIndex !== -1) {
      if (parts[scoreIndex + 1] === 'cp') {
        scoreCp = parseInt(parts[scoreIndex + 2], 10);
      } else if (parts[scoreIndex + 1] === 'mate') {
        mate = parseInt(parts[scoreIndex + 2], 10);
      }
    }

    const pv = parts.slice(pvIndex + 1);
    if (pv.length === 0) return;

    const rawInfo: RawEnginePvInfo = {
      multipv,
      depth,
      scoreCp,
      mate,
      pv,
    };

    this.activePvMap.set(multipv, rawInfo);

    if (depth > this.liveDepth()) {
      this.liveDepth.set(depth);
    }

    const sortedRaw = Array.from(this.activePvMap.values()).sort((a, b) => a.multipv - b.multipv);
    const formattedLines: LiveEngineLine[] = [];
    for (const item of sortedRaw) {
      const formatted = formatEnginePvLine(this.currentLiveFen, item);
      if (formatted) {
        formattedLines.push(formatted);
      }
    }

    if (formattedLines.length > 0) {
      this.liveEngineLines.set(formattedLines);
    }
  }

  private sendLiveSearch(fen: string): void {
    if (!this.liveWorker || !this.isLiveWorkerReady) return;
    this.isLiveSearching = true;
    this.isLiveCalculating.set(true);
    const depth = this.settings?.analysisDepth ? this.settings.analysisDepth() : 14;
    this.liveWorker.postMessage(`position fen ${fen}`);
    this.liveWorker.postMessage(`go depth ${depth}`);
  }

  evaluateLivePosition(fen: string): void {
    if (!fen) return;
    if (fen === this.currentLiveFen && this.liveEngineLines().length > 0) return;

    this.currentLiveFen = fen;
    this.activePvMap.clear();
    this.liveDepth.set(1);

    // Instant candidate lines with 4-5 ply rollout for 0ms lag
    const instantLines = generateHeuristicLiveLines(fen);
    if (instantLines.length > 0) {
      this.liveEngineLines.set(instantLines);
    }

    if (this.liveWorkerAvailable && this.liveWorker) {
      if (!this.isLiveWorkerReady) {
        this.pendingLiveFen = fen;
        return;
      }

      if (this.isLiveSearching) {
        this.pendingLiveFen = fen;
        this.liveWorker.postMessage('stop');
      } else {
        this.sendLiveSearch(fen);
      }
    }
  }

  setHoveredLineRank(rank: number | null): void {
    this.hoveredLineRank.set(rank);
  }

  generateHeuristicLiveLines(fen: string): LiveEngineLine[] {
    return generateHeuristicLiveLines(fen);
  }

  ngOnDestroy(): void {
    this.isDestroyed = true;
    if (this.liveWorkerTimer) {
      clearTimeout(this.liveWorkerTimer);
      this.liveWorkerTimer = null;
    }
    if (this.liveWorker) {
      this.liveWorker.postMessage('quit');
      this.liveWorker.terminate();
      this.liveWorker = null;
    }
  }
}
