import { Injectable, computed, inject, signal, NgZone, OnDestroy } from '@angular/core';
import { Chess } from 'chess.js';
import {
  EvalGraphPoint,
  GameAnalysisSummary,
  MoveAnalysis,
  MoveClassification,
  LiveEngineLine,
} from '../models/analysis.model';
import { OpeningBookService } from './opening-book.service';
import { getCoachCommentary } from '../utils/coach-commentary.util';
import { SettingsService } from './settings.service';
import { LiveEngineService } from './live-engine.service';
import {
  calculateCaps2Accuracy,
  classifyMove,
  computeAnalysisSummary,
  evalToWinChance,
  isSacrificeMove,
} from '../utils/analysis-scoring.util';
import {
  evaluatePosition,
  findBestMoveHeuristic,
  generateHeuristicLiveLines,
} from '../utils/heuristic-engine.util';

export interface MoveRecordInput {
  from: string;
  to: string;
  piece?: string;
  captured?: string;
  san: string;
  fen: string;
  turn: 'w' | 'b';
  promotion?: string;
}

interface PositionEval {
  score: number | null; // absolute centipawns (from white's perspective)
  mate: number | null; // absolute mate in X (positive if white is mating, negative if black is mating)
  bestMove: string | null;
  pv?: string[];
}

@Injectable({
  providedIn: 'root',
})
export class GameAnalysisService implements OnDestroy {
  private readonly openingBook = inject(OpeningBookService);
  private readonly settings = inject(SettingsService);
  private readonly zone = inject(NgZone);
  private readonly liveEngine = inject(LiveEngineService);

  private worker: Worker | null = null;
  private isWorkerReady = false;
  private workerUciOk = false;
  private workerAvailable = false;
  private workerInitAttempted = false;

  readonly isAnalyzing = signal<boolean>(false);
  readonly progress = signal<number>(0); // 0 - 100
  readonly movesAnalysis = signal<MoveAnalysis[]>([]);
  readonly detectedOpening = signal<{ eco: string; name: string } | null>(null);
  readonly playerRatings = signal<{ white?: number; black?: number }>({});

  // Live Continuous Evaluation (Multi-PV = 3) — delegated to LiveEngineService
  readonly liveEngineLines = this.liveEngine.liveEngineLines;
  readonly liveDepth = this.liveEngine.liveDepth;
  readonly hoveredLineRank = this.liveEngine.hoveredLineRank;
  readonly isLiveCalculating = this.liveEngine.isLiveCalculating;

  private currentHistory: MoveRecordInput[] = [];
  private currentEvals: PositionEval[] = [];
  private currentAnalyzeIndex = 0;
  private initialFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  private resolveAnalysisPromise: ((value: void) => void) | null = null;

  private currentDepth = 0;
  private currentScore: number | null = null;
  private currentMate: number | null = null;
  private currentBestMovePv: string | null = null;
  private currentPvMoves: string[] = [];

  setPlayerRatings(ratings?: { white?: number | string; black?: number | string }): void {
    if (!ratings) {
      this.playerRatings.set({});
      return;
    }
    const parse = (r?: number | string): number | undefined => {
      if (typeof r === 'number') return isNaN(r) ? undefined : r;
      if (typeof r === 'string') {
        const num = parseInt(r, 10);
        return isNaN(num) ? undefined : num;
      }
      return undefined;
    };
    this.playerRatings.set({
      white: parse(ratings.white),
      black: parse(ratings.black),
    });
  }

  readonly summary = computed<GameAnalysisSummary | null>(() => {
    const moves = this.movesAnalysis();
    if (moves.length === 0 || this.isAnalyzing()) return null;
    return computeAnalysisSummary(moves, this.playerRatings(), this.detectedOpening());
  });

  readonly evalGraphPoints = computed<EvalGraphPoint[]>(() => {
    const analyses = this.movesAnalysis();
    return analyses.map((m, idx) => {
      const score = m.scoreAfter ?? (m.evalCp ?? 0);
      const clampedScore = Math.max(-10, Math.min(10, score / 100));
      return {
        ply: idx + 1,
        san: m.san || m.moveSan || '',
        turn: m.plyIndex % 2 === 0 ? 'w' : 'b',
        evalScore: clampedScore,
        rawScore: score,
        classification: m.classification,
        isCurrent: false,
      };
    });
  });

  private currentRunId = 0;
  private isSearching = false;
  private analysisTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

  private initWorker(): void {
    if (this.workerInitAttempted) return;
    this.workerInitAttempted = true;
    if (typeof Worker === 'undefined') {
      this.workerAvailable = false;
      return;
    }
    try {
      this.worker = new Worker('engine/v18/lite/stockfish.js#stockfish.wasm');
      this.worker.onmessage = (event) => {
        this.zone.run(() => this.handleWorkerMessage(event.data));
      };
      this.worker.onerror = () => {
        this.zone.run(() => {
          this.workerAvailable = false;
          this.isSearching = false;
          if (this.isAnalyzing() && this.currentHistory.length > 0) {
            this.clearWatchdogTimer();
            void this.runHeuristicAnalysis(this.currentHistory, this.detectedOpening()).then(() => {
              this.resolveAnalysisPromise?.();
              this.resolveAnalysisPromise = null;
            });
          }
        });
      };
      this.worker.postMessage('uci');
      this.workerAvailable = true;
    } catch {
      this.workerAvailable = false;
    }
  }

  private handleWorkerMessage(message: string): void {
    if (message === 'uciok') {
      this.workerUciOk = true;
      this.worker?.postMessage('isready');
    } else if (message === 'readyok') {
      this.isWorkerReady = true;
      if (this.isAnalyzing() && this.currentHistory.length > 0 && !this.isSearching && this.currentAnalyzeIndex === 0) {
        this.evaluateNextWorkerPosition();
      }
    } else if (message.startsWith('info ')) {
      this.parseWorkerInfo(message);
    } else if (message.startsWith('bestmove ')) {
      this.parseWorkerBestMove(message);
    }
  }

  private parseWorkerInfo(message: string): void {
    if (!this.isAnalyzing() || !this.isSearching) return;
    if (this.currentAnalyzeIndex >= this.currentEvals.length) return;

    const parts = message.split(' ');
    const depthIndex = parts.indexOf('depth');
    if (depthIndex !== -1) {
      this.currentDepth = parseInt(parts[depthIndex + 1], 10);
    }

    const scoreIndex = parts.indexOf('score');
    if (scoreIndex !== -1) {
      const fen = this.getFenForIndex(this.currentAnalyzeIndex);
      const isWhiteTurn = fen.split(' ')[1] === 'w';
      const mult = isWhiteTurn ? 1 : -1;

      if (parts[scoreIndex + 1] === 'cp') {
        this.currentScore = parseInt(parts[scoreIndex + 2], 10) * mult;
        this.currentMate = null;
      } else if (parts[scoreIndex + 1] === 'mate') {
        this.currentMate = parseInt(parts[scoreIndex + 2], 10) * mult;
        this.currentScore = null;
      }
    }

    const pvIndex = parts.indexOf('pv');
    if (pvIndex !== -1) {
      this.currentBestMovePv = parts[pvIndex + 1];
      this.currentPvMoves = parts.slice(pvIndex + 1);
    }
  }

  private clearWatchdogTimer(): void {
    if (this.analysisTimeoutTimer) {
      clearTimeout(this.analysisTimeoutTimer);
      this.analysisTimeoutTimer = null;
    }
  }

  private handleWorkerTimeout(runId: number, index: number): void {
    if (this.currentRunId !== runId || !this.isAnalyzing() || this.currentAnalyzeIndex !== index) return;

    this.isSearching = false;
    const fen = this.getFenForIndex(index);
    let score: number | null = null;
    let mate: number | null = null;

    try {
      const chess = new Chess(fen);
      score = evaluatePosition(chess);
    } catch {}

    this.currentEvals[index] = {
      score,
      mate,
      bestMove: null,
      pv: [],
    };

    this.currentAnalyzeIndex++;
    this.progress.set(Math.round((this.currentAnalyzeIndex / (this.currentHistory.length + 1)) * 100));

    if (this.currentAnalyzeIndex <= this.currentHistory.length) {
      this.evaluateNextWorkerPosition();
    } else {
      this.finishWorkerAnalysis();
    }
  }

  private parseWorkerBestMove(message: string): void {
    this.clearWatchdogTimer();
    if (!this.isAnalyzing() || !this.isSearching) return;
    if (this.currentAnalyzeIndex >= this.currentEvals.length) return;

    this.isSearching = false;
    const parts = message.split(' ');
    const bm = parts[1] || this.currentBestMovePv;

    this.currentEvals[this.currentAnalyzeIndex] = {
      score: this.currentScore,
      mate: this.currentMate,
      bestMove: bm,
      pv: this.currentPvMoves.length > 0 ? [...this.currentPvMoves] : bm ? [bm] : [],
    };

    this.currentAnalyzeIndex++;
    this.progress.set(Math.round((this.currentAnalyzeIndex / (this.currentHistory.length + 1)) * 100));

    if (this.currentAnalyzeIndex <= this.currentHistory.length) {
      this.evaluateNextWorkerPosition();
    } else {
      this.finishWorkerAnalysis();
    }
  }

  private getFenForIndex(index: number): string {
    if (index === 0) return this.initialFen;
    return this.currentHistory[index - 1].fen;
  }

  private evaluateNextWorkerPosition(): void {
    this.clearWatchdogTimer();
    if (!this.worker || !this.isAnalyzing()) return;
    if (this.currentAnalyzeIndex > this.currentHistory.length) return;

    const fen = this.getFenForIndex(this.currentAnalyzeIndex);
    this.currentDepth = 0;
    this.currentScore = null;
    this.currentMate = null;
    this.currentBestMovePv = null;
    this.currentPvMoves = [];

    this.isSearching = true;
    const depth = this.settings?.analysisDepth ? this.settings.analysisDepth() : 14;

    const runId = this.currentRunId;
    const analyzeIdx = this.currentAnalyzeIndex;
    this.analysisTimeoutTimer = setTimeout(() => {
      this.zone.run(() => {
        if (this.currentRunId !== runId || !this.isAnalyzing() || this.currentAnalyzeIndex !== analyzeIdx) return;
        this.handleWorkerTimeout(runId, analyzeIdx);
      });
    }, 6000);

    this.worker.postMessage(`position fen ${fen}`);
    this.worker.postMessage(`go depth ${depth}`);
  }

  evalToWinChance(scoreCp: number | null, mate: number | null): number {
    return evalToWinChance(scoreCp, mate);
  }

  calculateCaps2Accuracy(deltaWin: number, isBestMove: boolean, classification?: MoveClassification): number {
    return calculateCaps2Accuracy(deltaWin, isBestMove, classification);
  }

  /**
   * Run full game review and analysis
   */
  async runAnalysis(
    history: MoveRecordInput[],
    initialFen?: string,
    playerRatings?: { white?: number | string; black?: number | string }
  ): Promise<void> {
    if (!history || history.length === 0) return;

    // If analysis is already running on the exact same move sequence, do not restart
    if (this.isAnalyzing() && this.currentHistory.length === history.length) {
      const isSame = this.currentHistory.every(
        (m, idx) => m.san === history[idx]?.san && m.fen === history[idx]?.fen
      );
      if (isSame) {
        if (playerRatings) {
          this.setPlayerRatings(playerRatings);
        }
        return;
      }
    }

    this.clearWatchdogTimer();
    this.currentRunId++;

    if (playerRatings) {
      this.setPlayerRatings(playerRatings);
    }

    this.isAnalyzing.set(true);
    this.progress.set(5);

    // Detect opening
    const sanList = history.map((h) => h.san);
    const opening = this.openingBook.getOpeningForMoves(sanList);
    this.detectedOpening.set(opening);

    this.currentHistory = history;
    this.initialFen = initialFen || 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    this.currentEvals = new Array(history.length + 1);
    this.currentAnalyzeIndex = 0;

    if (!this.worker && !this.workerInitAttempted) {
      this.initWorker();
    }

    if (this.workerAvailable && this.worker) {
      if (this.isSearching) {
        this.worker.postMessage('stop');
        this.isSearching = false;
      }
      this.isWorkerReady = false;
      if (this.workerUciOk) {
        this.worker.postMessage('ucinewgame');
        this.worker.postMessage('isready');
      }
      return new Promise((resolve) => {
        this.resolveAnalysisPromise = resolve;
      });
    }

    // Fallback heuristic evaluation when worker is not ready or not available
    await this.runHeuristicAnalysis(history, opening);
  }

  private finishWorkerAnalysis(): void {
    this.clearWatchdogTimer();
    this.isAnalyzing.set(false);
    this.progress.set(100);

    const analysis: MoveAnalysis[] = [];
    const sanList: string[] = [];
    let bookStillActive = true;
    const opening = this.detectedOpening();

    for (let i = 0; i < this.currentHistory.length; i++) {
      const item = this.currentHistory[i];
      const isWhiteTurn = item.turn === 'w' || i % 2 === 0;
      sanList.push(item.san);

      const previousFen = i === 0 ? this.initialFen : this.currentHistory[i - 1].fen;
      const evalBefore = this.currentEvals[i];
      const evalAfter = this.currentEvals[i + 1];

      let cpl: number | null = null;
      let classification: MoveClassification = 'unknown';

      // Win chances from White's perspective (0 - 100)
      const whiteWinBefore = this.evalToWinChance(evalBefore?.score ?? null, evalBefore?.mate ?? null);
      const whiteWinAfter = item.san.includes('#')
        ? isWhiteTurn
          ? 100
          : 0
        : this.evalToWinChance(evalAfter?.score ?? null, evalAfter?.mate ?? null);

      // Win chances from moving player's perspective
      const playerWinBefore = isWhiteTurn ? whiteWinBefore : 100 - whiteWinBefore;
      const playerWinAfter = isWhiteTurn ? whiteWinAfter : 100 - whiteWinAfter;

      const deltaWin = Math.max(0, playerWinBefore - playerWinAfter);

      let evalGain: number | null = null;
      if (evalBefore && evalAfter && evalBefore.score !== null && evalAfter.score !== null) {
        const diff = isWhiteTurn ? evalAfter.score - evalBefore.score : evalBefore.score - evalAfter.score;
        cpl = Math.max(0, -diff);
        evalGain = diff;
      } else if (evalBefore && evalAfter) {
        if (evalAfter.mate !== null) {
          const isPlayerMate = (isWhiteTurn && evalAfter.mate > 0) || (!isWhiteTurn && evalAfter.mate < 0);
          if (isPlayerMate) {
            if (evalBefore.mate === null) evalGain = 300;
            cpl = 0;
          }
        }
      }

      const isEngineBest = evalBefore?.bestMove
        ? item.san === evalBefore.bestMove || Boolean(item.from && item.to && `${item.from}${item.to}` === evalBefore.bestMove)
        : false;

      // Check Opening Book
      if (bookStillActive && this.openingBook.isBookMove(sanList)) {
        classification = 'book';
      } else {
        bookStillActive = false;
        const isSacrifice = isSacrificeMove(
          previousFen,
          item.fen,
          item.from,
          item.to,
          item.piece,
          item.captured
        );
        classification = classifyMove(
          deltaWin,
          evalGain,
          isEngineBest,
          playerWinBefore,
          isSacrifice,
          playerWinAfter,
          evalBefore?.score ?? null,
          evalBefore?.mate ?? null
        );
      }

      const accuracy = classification === 'book' ? 100 : this.calculateCaps2Accuracy(deltaWin, isEngineBest, classification);

      // Follow up moves
      const followUpMoves: string[] = [];
      const boardAfter = new Chess(item.fen);
      if (evalAfter?.pv && evalAfter.pv.length > 0) {
        for (const uci of evalAfter.pv.slice(0, 6)) {
          try {
            const from = uci.slice(0, 2);
            const to = uci.slice(2, 4);
            const promotion = uci.length > 4 ? uci[4] : undefined;
            const res = boardAfter.move({ from, to, promotion });
            if (res) followUpMoves.push(res.san);
            else break;
          } catch {
            break;
          }
        }
      }
      if (followUpMoves.length === 0 && i < this.currentHistory.length - 1) {
        for (let j = i + 1; j < Math.min(i + 6, this.currentHistory.length); j++) {
          followUpMoves.push(this.currentHistory[j].san);
        }
      }

      // Best move in SAN & best move PV
      const boardBefore = new Chess(previousFen);
      let bestMoveSan: string | null = null;
      const bestMovePv: string[] = [];
      if (evalBefore?.bestMove) {
        try {
          const from = evalBefore.bestMove.slice(0, 2);
          const to = evalBefore.bestMove.slice(2, 4);
          const promotion = evalBefore.bestMove.length > 4 ? evalBefore.bestMove[4] : undefined;
          const res = boardBefore.move({ from, to, promotion });
          if (res) {
            bestMoveSan = res.san;
            bestMovePv.push(res.san);
            if (evalBefore.pv && evalBefore.pv.length > 1) {
              for (const uci of evalBefore.pv.slice(1, 6)) {
                try {
                  const pFrom = uci.slice(0, 2);
                  const pTo = uci.slice(2, 4);
                  const pProm = uci.length > 4 ? uci[4] : undefined;
                  const pRes = boardBefore.move({ from: pFrom, to: pTo, promotion: pProm });
                  if (pRes) bestMovePv.push(pRes.san);
                  else break;
                } catch {
                  break;
                }
              }
            }
          }
        } catch {
          bestMoveSan = evalBefore.bestMove;
        }
      }

      const prevAnalysis = i > 0 ? analysis[i - 1] : undefined;
      const commentary = getCoachCommentary(
        classification,
        item.san,
        bestMoveSan,
        i,
        opening?.name,
        {
          prevMoveSan: prevAnalysis?.san || (i > 0 && this.currentHistory[i - 1] ? this.currentHistory[i - 1].san : null),
          prevClassification: prevAnalysis?.classification,
          scoreBefore: evalBefore?.score ?? null,
          scoreAfter: evalAfter?.score ?? null,
          cpl,
        }
      );

      analysis.push({
        plyIndex: i,
        san: item.san,
        moveSan: item.san,
        from: item.from,
        to: item.to,
        fenBefore: previousFen,
        fenAfter: item.fen,
        scoreBefore: evalBefore?.score ?? null,
        scoreAfter: evalAfter?.score ?? null,
        evalCp: evalAfter?.score ?? 0,
        cpl,
        accuracy,
        winChanceBefore: Math.round(playerWinBefore * 10) / 10,
        winChanceAfter: Math.round(playerWinAfter * 10) / 10,
        mateBefore: evalBefore?.mate ?? null,
        mateAfter: evalAfter?.mate ?? null,
        bestMove: evalBefore?.bestMove ?? null,
        bestMoveSan,
        bestMovePv,
        followUpMoves,
        classification,
        commentary,
      });
    }

    this.movesAnalysis.set(analysis);

    if (this.resolveAnalysisPromise) {
      this.resolveAnalysisPromise();
      this.resolveAnalysisPromise = null;
    }
  }

  private async runHeuristicAnalysis(
    history: MoveRecordInput[],
    opening: { eco: string; name: string } | null
  ): Promise<void> {
    const results: MoveAnalysis[] = [];
    const tempChess = new Chess();
    const sanList = history.map((h) => h.san);
    let prevScore = 0;

    for (let i = 0; i < history.length; i++) {
      const item = history[i];
      const fenBefore = tempChess.fen();
      const isWhiteTurn = item.turn === 'w';

      const legalMovesBefore = tempChess.moves({ verbose: true });

      tempChess.move({ from: item.from, to: item.to, promotion: item.promotion || 'q' });
      const fenAfter = tempChess.fen();

      const evalCp = evaluatePosition(tempChess);
      const scoreAfterPlayer = isWhiteTurn ? evalCp : -evalCp;
      const scoreBeforePlayer = isWhiteTurn ? prevScore : -prevScore;

      const bestMoveCandidate = findBestMoveHeuristic(legalMovesBefore);
      const isBook = this.openingBook.isBookMove(sanList.slice(0, i + 1));

      const cpDelta = Math.max(0, scoreBeforePlayer - scoreAfterPlayer);

      const winProbBefore = this.evalToWinChance(scoreBeforePlayer, null);
      const winProbAfter = this.evalToWinChance(scoreAfterPlayer, null);
      const deltaWin = Math.max(0, winProbBefore - winProbAfter);

      let classification: MoveClassification = 'good';

      if (isBook && i < 16) {
        classification = 'book';
      } else if (deltaWin > 20 || cpDelta > 250) {
        classification = 'blunder';
      } else if (scoreBeforePlayer > 150 && deltaWin > 15) {
        classification = 'miss';
      } else if (deltaWin > 10 || cpDelta > 150) {
        classification = 'mistake';
      } else if (deltaWin > 5 || cpDelta > 60) {
        classification = 'inaccuracy';
      } else if (cpDelta < 15) {
        const isSacrifice = isSacrificeMove(
          fenBefore,
          fenAfter,
          item.from,
          item.to,
          item.piece,
          item.captured
        );

        if (
          isSacrifice &&
          cpDelta < 5 &&
          scoreAfterPlayer >= 50 &&
          scoreBeforePlayer < 500 &&
          winProbBefore <= 90
        ) {
          classification = 'brilliant';
        } else if (cpDelta < 5) {
          classification = 'best';
        } else {
          classification = 'excellent';
        }
      } else if (cpDelta < 40) {
        classification = 'good';
      } else {
        classification = 'inaccuracy';
      }

      const accuracy = classification === 'book' ? 100 : this.calculateCaps2Accuracy(deltaWin, classification === 'best', classification);

      const prevResult = i > 0 ? results[i - 1] : undefined;
      const commentary = getCoachCommentary(
        classification,
        item.san,
        bestMoveCandidate ? bestMoveCandidate.san : null,
        i,
        opening?.name,
        {
          prevMoveSan: prevResult?.san || (i > 0 && history[i - 1] ? history[i - 1].san : null),
          prevClassification: prevResult?.classification,
          scoreBefore: scoreBeforePlayer,
          scoreAfter: scoreAfterPlayer,
          cpl: cpDelta,
        }
      );

      // Extract follow up moves from next moves
      const followUpMoves: string[] = [];
      for (let j = i + 1; j < Math.min(i + 6, history.length); j++) {
        followUpMoves.push(history[j].san);
      }

      results.push({
        plyIndex: i,
        san: item.san,
        moveSan: item.san,
        from: item.from,
        to: item.to,
        fenBefore,
        fenAfter,
        scoreBefore: scoreBeforePlayer,
        scoreAfter: scoreAfterPlayer,
        evalCp,
        cpl: cpDelta,
        winChanceBefore: Math.round(winProbBefore * 1000) / 10,
        winChanceAfter: Math.round(winProbAfter * 1000) / 10,
        bestMove: bestMoveCandidate ? bestMoveCandidate.san : null,
        bestMoveSan: bestMoveCandidate ? bestMoveCandidate.san : null,
        followUpMoves,
        classification,
        accuracy,
        commentary,
      });

      prevScore = evalCp;
      this.progress.set(Math.round(((i + 1) / history.length) * 100));

      if (i % 6 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    }

    this.movesAnalysis.set(results);
    this.isAnalyzing.set(false);
    this.progress.set(100);
  }

  restoreAnalysis(
    moves: MoveAnalysis[],
    opening?: { eco: string; name: string } | null,
    playerRatings?: { white?: number; black?: number }
  ): void {
    this.clearWatchdogTimer();
    this.currentRunId++;
    if (this.worker && this.isSearching) {
      this.worker.postMessage('stop');
    }
    this.isSearching = false;
    this.movesAnalysis.set(moves);
    if (opening) {
      this.detectedOpening.set(opening);
    }
    if (playerRatings) {
      this.playerRatings.set(playerRatings);
    }
    this.isAnalyzing.set(false);
    this.progress.set(100);
  }

  clearAnalysis(): void {
    this.clearWatchdogTimer();
    this.currentRunId++;
    if (this.worker && this.isSearching) {
      this.worker.postMessage('stop');
    }
    this.isSearching = false;
    this.movesAnalysis.set([]);
    this.detectedOpening.set(null);
    this.isAnalyzing.set(false);
    this.progress.set(0);
    this.resolveAnalysisPromise = null;
  }

  evaluateLivePosition(fen: string): void {
    this.liveEngine.evaluateLivePosition(fen);
  }

  setHoveredLineRank(rank: number | null): void {
    this.liveEngine.setHoveredLineRank(rank);
  }

  generateHeuristicLiveLines(fen: string): LiveEngineLine[] {
    return generateHeuristicLiveLines(fen);
  }

  ngOnDestroy(): void {
    if (this.worker) {
      this.worker.postMessage('quit');
      this.worker.terminate();
      this.worker = null;
    }
  }
}
