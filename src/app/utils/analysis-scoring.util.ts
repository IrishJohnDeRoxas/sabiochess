import { Chess } from 'chess.js';
import {
  GameAnalysisSummary,
  MoveAnalysis,
  MoveClassification,
} from '../models/analysis.model';

/**
 * Chess.com CAPS2 Win Probability Model:
 * WinChance = 100 / (1 + exp(-0.00368208 * cp))
 */
export function evalToWinChance(scoreCp: number | null, mate: number | null): number {
  if (mate !== null && mate !== undefined) {
    return mate > 0 ? 100 : 0;
  }
  if (scoreCp === null || scoreCp === undefined) {
    return 50;
  }
  return 100 / (1 + Math.exp(-0.00368208 * scoreCp));
}

/**
 * Chess.com CAPS2 Move Accuracy Formula:
 * Maps win percentage loss (deltaWin) into an accuracy score (0 - 100).
 *
 * Calibration:
 * - Best / Book / Great / Brilliant: 100%
 * - Excellent (deltaWin <= 2%): 90% - 98%
 * - Good (deltaWin <= 5%): 65% - 85%
 * - Inaccuracy (deltaWin 5% - 10%): 40% - 60%
 * - Mistake (deltaWin 10% - 20%): 15% - 35%
 * - Miss / Blunder (deltaWin > 20%): 0% - 15%
 */
export function calculateCaps2Accuracy(
  deltaWin: number,
  isBestMove: boolean,
  classification?: MoveClassification
): number {
  if (
    isBestMove ||
    deltaWin <= 0.3 ||
    classification === 'book' ||
    classification === 'best' ||
    classification === 'brilliant' ||
    classification === 'great'
  ) {
    return 100;
  }
  const acc = 100 * Math.exp(-0.055 * Math.pow(Math.max(0, deltaWin), 1.35));
  return Math.max(0, Math.min(100, Math.round(acc * 10) / 10));
}

export function classifyMove(
  deltaWin: number,
  _evalGain: number | null,
  isEngineBest: boolean,
  playerWinBefore: number,
  isSacrifice: boolean = false,
  playerWinAfter: number = 50,
  evalBeforeScore: number | null = null,
  mateBefore: number | null = null
): MoveClassification {
  if (isEngineBest || deltaWin <= 0.2) {
    // Brilliant move: strictly engine best move, piece sacrifice that maintains winning or advantageous position
    // Must not be in an already overwhelming blowout (>90% win chance, eval > 500 cp, or mate already in hand)
    const isBlowout =
      playerWinBefore > 90 ||
      (evalBeforeScore !== null && Math.abs(evalBeforeScore) > 500) ||
      (mateBefore !== null && Math.abs(mateBefore) <= 5);

    const holdsAdvantage =
      (playerWinAfter >= 50 && deltaWin <= 0.5) ||
      (playerWinBefore < 50 && playerWinAfter >= playerWinBefore + 10);

    if (isEngineBest && isSacrifice && !isBlowout && holdsAdvantage) {
      return 'brilliant';
    }
    return 'best';
  }

  if (deltaWin <= 2.0) return 'excellent';
  if (deltaWin <= 5.0) return 'good';
  if (deltaWin <= 10.0) return 'inaccuracy';

  // Miss: when player had a clear winning/punishing advantage (>50% win chance) and lost >15% win chance
  if (playerWinBefore >= 50 && deltaWin > 15.0 && deltaWin <= 25.0) {
    return 'miss';
  }

  if (deltaWin <= 20.0) return 'mistake';
  return 'blunder';
}

export function isSacrificeMove(
  fenBefore: string,
  fenAfter: string,
  _from?: string,
  to?: string,
  piece?: string,
  captured?: string
): boolean {
  if (!piece) return false;
  const movedPieceType = piece.toLowerCase();
  // King and pawn moves are never piece sacrifices
  if (movedPieceType === 'k' || movedPieceType === 'p') return false;

  const pieceValues: Record<string, number> = {
    p: 1,
    n: 3,
    b: 3,
    r: 5,
    q: 9,
    k: 0,
  };

  let boardBefore: Chess;
  let boardAfter: Chess;
  try {
    boardBefore = new Chess(fenBefore);
    boardAfter = new Chess(fenAfter);
  } catch {
    return false;
  }

  const targetPieceBefore = to ? boardBefore.get(to as any) : null;
  const actualCaptured = captured || (targetPieceBefore ? targetPieceBefore.type : undefined);
  const movedPieceValue = pieceValues[movedPieceType] || 0;
  const capturedValue = actualCaptured ? (pieceValues[actualCaptured.toLowerCase()] || 0) : 0;

  const oppMoves = boardAfter.moves({ verbose: true });

  // Helper: calculate net material gain for opponent if they play oppMove
  const calculateOpponentGain = (
    boardState: Chess,
    oppMove: { from: string; to: string; piece: string; captured?: string; promotion?: string },
    initialMoveCapturedVal: number
  ): number => {
    const victimType = oppMove.captured?.toLowerCase();
    if (!victimType) return 0;
    const victimVal = pieceValues[victimType] || 0;
    const attackerVal = pieceValues[oppMove.piece.toLowerCase()] || 0;

    const simBoard = new Chess(boardState.fen());
    try {
      simBoard.move({ from: oppMove.from, to: oppMove.to, promotion: oppMove.promotion });
    } catch {
      return 0;
    }

    // Check player's immediate recaptures on target square
    const recaptures = simBoard.moves({ verbose: true }).filter((m) => m.to === oppMove.to && m.captured);
    if (recaptures.length === 0) {
      // Player cannot recapture: opponent wins victimVal, player only had initialMoveCapturedVal
      return victimVal - initialMoveCapturedVal;
    }

    // Player can recapture, winning attackerVal
    return victimVal - attackerVal - initialMoveCapturedVal;
  };

  // 1. Direct piece sacrifice: moved piece (N, B, R, Q) is placed on square 'to'
  // where opponent can capture it for a net material gain of >= 2
  if (to && movedPieceValue >= 3 && movedPieceValue - capturedValue >= 2) {
    for (const oppMove of oppMoves) {
      if (oppMove.to === to && oppMove.captured) {
        const gain = calculateOpponentGain(boardAfter, oppMove, capturedValue);
        if (gain >= 2) {
          return true;
        }
      }
    }
  }

  // 2. Discovered / uncovered piece sacrifice:
  // Moving this piece left ANOTHER major/minor piece (Knight, Bishop, Rook, Queen) hanging to an opponent capture
  // that was NOT profitably capturable before this move
  const playerColor = boardBefore.turn();
  const oppColor = playerColor === 'w' ? 'b' : 'w';

  for (const oppMove of oppMoves) {
    if (oppMove.captured && oppMove.to !== to) {
      const victimVal = pieceValues[oppMove.captured.toLowerCase()] || 0;
      if (victimVal >= 3) {
        const gainAfter = calculateOpponentGain(boardAfter, oppMove, capturedValue);
        if (gainAfter >= 2) {
          // Check if this square was already under attack before player's move
          const wasAlreadyAttacked = boardBefore.isAttacked(oppMove.to as any, oppColor);
          if (!wasAlreadyAttacked) {
            return true;
          }
        }
      }
    }
  }

  return false;
}

export function computeAnalysisSummary(
  moves: MoveAnalysis[],
  ratings: { white?: number; black?: number },
  opening: { eco: string; name: string } | null
): GameAnalysisSummary {
  const initialCounts = (): Record<MoveClassification, number> => ({
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    book: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
    unknown: 0,
  });

  const whiteCounts = initialCounts();
  const blackCounts = initialCounts();

  const whiteMovesList: MoveAnalysis[] = [];
  const blackMovesList: MoveAnalysis[] = [];

  moves.forEach((m) => {
    const isWhite = m.plyIndex % 2 === 0;
    if (isWhite) {
      whiteCounts[m.classification] = (whiteCounts[m.classification] || 0) + 1;
      whiteMovesList.push(m);
    } else {
      blackCounts[m.classification] = (blackCounts[m.classification] || 0) + 1;
      blackMovesList.push(m);
    }
  });

  /**
   * Chess.com CAPS2 Aggregate Game Accuracy:
   * Uses power-mean (p = 0.26) with position-leverage and volatility weighting.
   */
  const calcAccuracy = (playerMoves: MoveAnalysis[]): number => {
    if (playerMoves.length === 0) return 100;

    const p = 0.26;
    let weightedPowerSum = 0;
    let totalWeight = 0;

    for (const m of playerMoves) {
      const acc = Math.max(0, Math.min(100, m.accuracy));
      const winChance = m.winChanceBefore ?? 50;
      const sharpness = Math.sin(Math.PI * Math.max(0, Math.min(1, winChance / 100)));
      const weight = 0.4 + 0.6 * sharpness;

      weightedPowerSum += Math.pow(acc, p) * weight;
      totalWeight += weight;
    }

    if (totalWeight <= 0) return 100;
    const meanPower = weightedPowerSum / totalWeight;
    const gameAcc = Math.pow(meanPower, 1 / p);
    return Math.max(0, Math.min(100, Math.round(gameAcc * 10) / 10));
  };

  const whiteAcc = calcAccuracy(whiteMovesList);
  const blackAcc = calcAccuracy(blackMovesList);

  const calcPerformanceRating = (
    accuracy: number,
    playerMoves: MoveAnalysis[],
    counts: Record<MoveClassification, number>,
    playerBaseRating?: number,
    opponentBaseRating?: number
  ): number => {
    if (playerMoves.length === 0) return playerBaseRating ?? 1500;

    const clampedAcc = Math.max(0.1, Math.min(99.9, accuracy));
    const rawRating = 1100 + 750 * Math.log(clampedAcc / (100.1 - clampedAcc));

    const blunders = counts['blunder'] || 0;
    const misses = counts['miss'] || 0;
    const mistakes = counts['mistake'] || 0;
    const penalty = Math.min(600, blunders * 80 + misses * 40 + mistakes * 20);
    const qualityRating = rawRating - penalty;

    const oppRating = opponentBaseRating ?? 1500;
    const oppAdjustment = (oppRating - 1500) * 0.15;
    const adjustedRating = qualityRating + oppAdjustment;

    const base = playerBaseRating ?? 1500;
    const confidence = Math.min(1.0, playerMoves.length / 15);
    const moveDampenedRating = confidence * adjustedRating + (1 - confidence) * base;

    let finalEstimate = moveDampenedRating;
    if (playerBaseRating !== undefined) {
      finalEstimate = 0.7 * moveDampenedRating + 0.3 * playerBaseRating;
    }

    const bounded = Math.max(100, Math.min(3500, finalEstimate));
    return Math.round(bounded / 50) * 50;
  };

  const getCoachVerdict = (acc: number, blunders: number): string => {
    if (acc >= 90) return 'EXCEPTIONAL';
    if (acc >= 80 && blunders === 0) return 'GREAT';
    if (acc >= 70 && blunders <= 1) return 'SOLID';
    if (acc >= 55 && blunders <= 2) return 'MEDIOCRE';
    return 'BAD';
  };

  const calcPhaseQuality = (phaseMoves: MoveAnalysis[], isWhiteTurn: boolean): string => {
    const filtered = phaseMoves.filter((m) => (m.plyIndex % 2 === 0) === isWhiteTurn);
    if (filtered.length === 0) return '-';

    const blunders = filtered.filter((m) => m.classification === 'blunder').length;
    const misses = filtered.filter((m) => m.classification === 'miss').length;
    const mistakes = filtered.filter((m) => m.classification === 'mistake').length;
    const inaccuracies = filtered.filter((m) => m.classification === 'inaccuracy').length;
    const brilliancies = filtered.filter((m) => m.classification === 'brilliant').length;
    const bestOrGreat = filtered.filter((m) => m.classification === 'best' || m.classification === 'great').length;

    if (blunders > 0 || misses > 0) return 'Mistake';
    if (mistakes > 0) return 'Mistake';
    if (inaccuracies > 0) return 'Inaccuracy';
    if (brilliancies > 0) return 'Brilliant Move';
    if (bestOrGreat >= filtered.length * 0.4) return 'Best Move';
    return 'Good Move';
  };

  const openingMoves = moves.filter((m) => m.plyIndex < 20);
  const middlegameMoves = moves.filter((m) => m.plyIndex >= 20 && m.plyIndex < 50);
  const endgameMoves = moves.filter((m) => m.plyIndex >= 50);

  return {
    whiteAccuracy: whiteAcc,
    blackAccuracy: blackAcc,
    whiteCounts,
    blackCounts,
    whitePerformanceRating: calcPerformanceRating(whiteAcc, whiteMovesList, whiteCounts, ratings.white, ratings.black),
    blackPerformanceRating: calcPerformanceRating(blackAcc, blackMovesList, blackCounts, ratings.black, ratings.white),
    whiteCoachVerdict: getCoachVerdict(whiteAcc, whiteCounts.blunder),
    blackCoachVerdict: getCoachVerdict(blackAcc, blackCounts.blunder),
    phases: {
      opening: {
        white: calcPhaseQuality(openingMoves, true),
        black: calcPhaseQuality(openingMoves, false),
      },
      middlegame: {
        white: calcPhaseQuality(middlegameMoves, true),
        black: calcPhaseQuality(middlegameMoves, false),
      },
      endgame: {
        white: calcPhaseQuality(endgameMoves, true),
        black: calcPhaseQuality(endgameMoves, false),
      },
    },
    openingEco: opening?.eco,
    openingName: opening?.name,
  };
}
