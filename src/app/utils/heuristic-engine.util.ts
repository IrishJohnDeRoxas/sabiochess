import { Chess } from 'chess.js';
import { LiveEngineLine } from '../models/analysis.model';
import { formatEnginePvLine, RawEnginePvInfo } from './engine-line-formatter.util';

export function countPieces(chess: Chess): { white: number; black: number } {
  const board = chess.board();
  const values: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  let white = 0;
  let black = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p) {
        if (p.color === 'w') white += values[p.type] || 0;
        else black += values[p.type] || 0;
      }
    }
  }
  return { white, black };
}

export function evaluatePosition(chess: Chess): number {
  if (chess.history().length === 0 && chess.fen().startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR')) {
    return 0;
  }

  if (chess.isGameOver()) {
    if (chess.isCheckmate()) {
      return chess.turn() === 'w' ? -2000 : 2000;
    }
    return 0; // Draw
  }

  const pieceValues: Record<string, number> = {
    p: 100,
    n: 320,
    b: 330,
    r: 500,
    q: 900,
    k: 0,
  };

  let score = 0;
  const board = chess.board();

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p) {
        const val = pieceValues[p.type] || 0;
        const centerDist = Math.abs(3.5 - r) + Math.abs(3.5 - c);
        const posBonus = (7 - centerDist) * 5;

        if (p.color === 'w') {
          score += val + posBonus;
        } else {
          score -= val + posBonus;
        }
      }
    }
  }

  const movesCount = chess.moves().length;
  score += chess.turn() === 'w' ? movesCount * 4 : -movesCount * 4;

  return score;
}

export function findBestMoveHeuristic(
  legalMoves: { from: string; to: string; san: string }[]
): { san: string } | null {
  if (!legalMoves || legalMoves.length === 0) return null;
  const preferred = legalMoves.find((m) => m.san.includes('#') || m.san.includes('x') || m.san.includes('+'));
  return preferred || legalMoves[0];
}

export function generateHeuristicLiveLines(fen: string): LiveEngineLine[] {
  try {
    const chess = new Chess(fen);
    const isWhiteTurn = chess.turn() === 'w';
    const rootMoves = chess.moves({ verbose: true });
    if (rootMoves.length === 0) return [];

    // Score moves by captures, checks, center dominance
    const scoredMoves = rootMoves.map((m) => {
      let weight = 0;
      if (m.san.includes('#')) weight += 1000;
      if (m.captured) {
        const vals: Record<string, number> = { p: 100, n: 300, b: 320, r: 500, q: 900, k: 0 };
        weight += (vals[m.captured] || 100) * 2;
      }
      if (m.san.includes('+')) weight += 50;
      if (['e4', 'e5', 'd4', 'd5', 'c4', 'Nf3', 'Nc3', 'Nf6', 'Nc6'].includes(m.san)) weight += 30;
      return { move: m, weight };
    });

    scoredMoves.sort((a, b) => b.weight - a.weight);
    const top3 = scoredMoves.slice(0, 3);

    const lines: LiveEngineLine[] = [];
    for (let i = 0; i < top3.length; i++) {
      const item = top3[i];
      const lineChess = new Chess(fen);
      const pvList: string[] = [];

      // Move 1
      const uci1 = `${item.move.from}${item.move.to}${item.move.promotion || ''}`;
      pvList.push(uci1);
      lineChess.move(item.move);

      // Roll out 3-4 continuation moves
      for (let step = 0; step < 4; step++) {
        if (lineChess.isGameOver()) break;
        const nextMoves = lineChess.moves({ verbose: true });
        if (nextMoves.length === 0) break;

        nextMoves.sort((a, b) => {
          let scoreA = 0;
          let scoreB = 0;
          if (a.san.includes('#')) scoreA += 1000;
          if (b.san.includes('#')) scoreB += 1000;
          if (a.captured) scoreA += 200;
          if (b.captured) scoreB += 200;
          if (a.san.includes('+')) scoreA += 80;
          if (b.san.includes('+')) scoreB += 80;
          return scoreB - scoreA;
        });

        const chosen = nextMoves[0];
        pvList.push(`${chosen.from}${chosen.to}${chosen.promotion || ''}`);
        lineChess.move(chosen);
      }

      const raw: RawEnginePvInfo = {
        multipv: i + 1,
        depth: 1,
        scoreCp: isWhiteTurn ? Math.max(-20, 20 - i * 15) : Math.min(20, -(20 - i * 15)),
        mate: null,
        pv: pvList,
      };

      const formatted = formatEnginePvLine(fen, raw);
      if (formatted) {
        lines.push(formatted);
      }
    }
    return lines;
  } catch {
    return [];
  }
}
