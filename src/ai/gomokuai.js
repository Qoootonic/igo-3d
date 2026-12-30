// 五目並べCPU：入門〜鬼級の6段階
//  入門: 攻め・守りの評価で選ぶ
//  初級〜鬼級: 数手先まで読む（反復深化のアルファベータ探索）
//  中級以上: さらに「四を連続して打って勝ち切る手順（VCF）」を読む。上級以上は相手の VCF も先に防ぐ
import { DIRS } from '../rules/gomoku.js';

export const GOMOKU_LEVELS = [
  { name: '入門', depth: 0, noise: 0.06 },
  { name: '初級', depth: 3, width: 8, time: 1200, noise: 0 },
  { name: '中級', depth: 5, width: 10, time: 2500, noise: 0, vcf: 8 },
  { name: '上級', depth: 5, width: 12, time: 3500, noise: 0, vcf: 12, defendVcf: true },
  { name: '達人', depth: 7, width: 12, time: 6000, noise: 0, vcf: 16, defendVcf: true },
  { name: '鬼級', depth: 9, width: 14, time: 10000, noise: 0, vcf: 22, defendVcf: true },
];

// 5マスの窓に含まれる自分の石の数ごとの点数
const WIN_W = [0, 2, 24, 300, 6000, 1e7];

function windowsScoreAt(board, size, p, c) {
  // p に c を置いたと仮定した、p を含む全ての5マス窓の点数
  const x0 = p % size, y0 = (p / size) | 0;
  let total = 0;
  let open3 = 0, four = 0;
  for (const [dx, dy] of DIRS) {
    let dirBest = 0;
    for (let s = -4; s <= 0; s++) {
      let k = 0, blocked = false;
      for (let i = s; i < s + 5; i++) {
        const x = x0 + dx * i, y = y0 + dy * i;
        if (x < 0 || y < 0 || x >= size || y >= size) {
          blocked = true;
          break;
        }
        const v = i === 0 ? c : board[y * size + x];
        if (v === c) k++;
        else if (v !== 0) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        total += WIN_W[k];
        if (k > dirBest) dirBest = k;
      }
    }
    if (dirBest === 4) four++;
    if (dirBest === 3) open3++;
  }
  // 複数方向の脅威（四三・三三など）にボーナス
  if (four >= 2) total += 40000;
  else if (four && open3) total += 20000;
  else if (open3 >= 2) total += 3000;
  return total;
}

function makesFive(game, p, c) {
  const b = game.board;
  b[p] = c;
  let ok = false;
  for (const [dx, dy] of DIRS) {
    const n = game.lineLen(p, c, dx, dy);
    if (game.rule === 'renju' && c === 1 ? n === 5 : n >= 5) ok = true;
  }
  b[p] = 0;
  return ok;
}

function nearCandidates(game, r = 2) {
  const s = game.size, b = game.board;
  const set = new Uint8Array(s * s);
  let any = false;
  for (let p = 0; p < b.length; p++) {
    if (!b[p]) continue;
    any = true;
    const x0 = p % s, y0 = (p / s) | 0;
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const x = x0 + dx, y = y0 + dy;
        if (x >= 0 && y >= 0 && x < s && y < s && !b[y * s + x]) set[y * s + x] = 1;
      }
  }
  if (!any) return [((s / 2) | 0) * s + ((s / 2) | 0)];
  const r2 = [];
  for (let p = 0; p < set.length; p++) if (set[p]) r2.push(p);
  return r2;
}

function scoreMoves(game, c, noise = 0) {
  const b = game.board, s = game.size;
  const cands = nearCandidates(game);
  const res = [];
  for (const p of cands) {
    const atk = windowsScoreAt(b, s, p, c);
    const def = windowsScoreAt(b, s, p, 3 - c);
    let v = atk * 1.0 + def * 0.85;
    if (noise) v *= 1 + (Math.random() - 0.5) * 2 * noise;
    res.push({ p, v });
  }
  res.sort((a, b2) => b2.v - a.v);
  return res;
}

// 盤全体の評価（c から見て）
function evaluate(game, c) {
  const s = game.size, b = game.board;
  let my = 0, op = 0;
  for (const [dx, dy] of DIRS) {
    for (let y = 0; y < s; y++)
      for (let x = 0; x < s; x++) {
        const ex = x + dx * 4, ey = y + dy * 4;
        if (ex < 0 || ey < 0 || ex >= s || ey >= s) continue;
        let k1 = 0, k2 = 0;
        for (let i = 0; i < 5; i++) {
          const v = b[(y + dy * i) * s + (x + dx * i)];
          if (v === 1) k1++;
          else if (v === 2) k2++;
        }
        if (k1 && !k2) {
          if (c === 1) my += WIN_W[k1];
          else op += WIN_W[k1];
        } else if (k2 && !k1) {
          if (c === 2) my += WIN_W[k2];
          else op += WIN_W[k2];
        }
      }
  }
  return my - op * 1.15;
}

function legalFor(game, p, c) {
  if (game.board[p]) return false;
  if (c === 1 && game.rule === 'renju' && game.forbiddenReason(p)) return false;
  return true;
}

// アルファベータ探索。ジェネレーターにして、ときどき処理を中断できるようにしている（画面が固まらないように）
let nodeCount = 0;
function* negamax(game, depth, alpha, beta, c, width, deadline) {
  if ((++nodeCount & 63) === 0) yield;
  if (performance.now() > deadline) return evaluate(game, c);
  const moves = scoreMoves(game, c).slice(0, width);
  // 即勝ち
  for (const m of moves) if (legalFor(game, m.p, c) && makesFive(game, m.p, c)) return 1e9 - (10 - depth);
  if (depth === 0) return evaluate(game, c);
  let best = -Infinity;
  for (const m of moves) {
    if (!legalFor(game, m.p, c)) continue;
    game.board[m.p] = c;
    const v = -(yield* negamax(game, depth - 1, -beta, -alpha, 3 - c, width, deadline));
    game.board[m.p] = 0;
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best === -Infinity ? 0 : best;
}

// ジェネレーターを、約25ミリ秒ごとに画面へ処理を返しながら最後まで動かす
async function runSliced(gen) {
  let t = performance.now();
  while (true) {
    const r = gen.next();
    if (r.done) return r.value;
    if (performance.now() - t > 25) {
      await new Promise((res) => setTimeout(res, 0));
      t = performance.now();
    }
  }
}

// ---------------- VCF（四の連続で勝ち切る手順） ----------------
// p に c を置いたとき、次に五になる点の一覧（p を通る線だけ調べる）
function fivePointsThrough(game, p, c) {
  const s = game.size, b = game.board;
  const x0 = p % s, y0 = (p / s) | 0;
  const pts = [];
  for (const [dx, dy] of DIRS) {
    for (let i = -4; i <= 4; i++) {
      if (!i) continue;
      const x = x0 + dx * i, y = y0 + dy * i;
      if (x < 0 || y < 0 || x >= s || y >= s) continue;
      const q = y * s + x;
      if (b[q]) continue;
      b[q] = c;
      const n = game.lineLen(q, c, dx, dy);
      b[q] = 0;
      if (game.rule === 'renju' && c === 1 ? n === 5 : n >= 5) {
        if (!pts.includes(q)) pts.push(q);
      }
    }
  }
  return pts;
}

// 盤上の c の五になる点（＝相手が必ず止めるべき点）
function allFivePoints(game, c) {
  const r = [];
  for (const p of nearCandidates(game, 1)) if (makesFive(game, p, c)) r.push(p);
  return r;
}

// c が今すぐ打てる「四」の手（打つと五の点ができる）
function fourMoves(game, c) {
  const res = [];
  for (const p of nearCandidates(game, 2)) {
    if (!legalFor(game, p, c)) continue;
    game.board[p] = c;
    const f = fivePointsThrough(game, p, c);
    game.board[p] = 0;
    if (f.length) res.push({ p, fives: f });
  }
  return res;
}

// c が VCF で勝てるなら最初の一手を返す（なければ -1）
function vcf(game, c, depth, deadline, mustPlay = null) {
  if (depth <= 0 || performance.now() > deadline) return -1;
  const opp = 3 - c;
  let moves = fourMoves(game, c);
  if (mustPlay) moves = moves.filter((m) => mustPlay.includes(m.p));
  // 五の点が2つ以上できる手（四四・活四）を先に
  moves.sort((a, b) => b.fives.length - a.fives.length);
  for (const m of moves) if (vcfMoveWins(game, c, m, depth, deadline)) return m.p;
  return -1;
}

// 四の手 m を打ったら VCF で勝てるか
function vcfMoveWins(game, c, m, depth, deadline) {
  const opp = 3 - c;
  game.board[m.p] = c;
  let win = false;
  if (m.fives.length >= 2) win = true;
  else {
    const q = m.fives[0];
    // 相手は q で止めるしかない。連珠で q が黒の禁じ手なら止められない
    if (opp === 1 && game.rule === 'renju' && game.forbiddenReason(q)) win = true;
    else if (!makesFive(game, q, opp)) {
      game.board[q] = opp;
      // 止めた手で相手に四ができたら、こちらはそこを止めながら四を打つ必要がある
      const oppFives = fivePointsThrough(game, q, opp);
      if (vcf(game, c, depth - 1, deadline, oppFives.length ? oppFives : null) >= 0) win = true;
      game.board[q] = 0;
    }
  }
  game.board[m.p] = 0;
  return win;
}

const breathe = () => new Promise((r) => setTimeout(r, 0));

// 画面が固まらないよう、最初の一手ごとに区切って VCF を読む
async function vcfAsync(game, c, depth, deadline) {
  const moves = fourMoves(game, c).sort((a, b) => b.fives.length - a.fives.length);
  for (const m of moves) {
    if (performance.now() > deadline) break;
    if (vcfMoveWins(game, c, m, depth, deadline)) return m.p;
    await breathe();
  }
  return -1;
}

export async function chooseGomokuMove(game, level, { forHint = false, timeScale = 1 } = {}) {
  const L = GOMOKU_LEVELS[level] || GOMOKU_LEVELS[0];
  const c = game.toPlay;
  const opp = 3 - c;
  const g = game.clone();
  await new Promise((r) => setTimeout(r, forHint ? 50 : 300 + Math.random() * 300));
  const cands = scoreMoves(g, c).filter((m) => legalFor(g, m.p, c));
  if (!cands.length) return { move: -1 };
  // 1. 自分が五にできるなら打つ
  for (const m of cands) if (makesFive(g, m.p, c)) return { move: m.p };
  // 2. 相手の五を止める
  const oppFives = allFivePoints(g, opp);
  // 相手の五の点が2つ以上（活四・四四など）なら止めきれないので投了
  if (oppFives.length >= 2 && !forHint) return { resign: true };
  const blocks = oppFives.filter((p) => legalFor(g, p, c));
  if (oppFives.length && !blocks.length && !forHint) return { resign: true }; // 止める点が禁じ手
  if (blocks.length) return { move: blocks[0] };
  if (L.depth === 0) {
    const sc = scoreMoves(g, c, L.noise).filter((m) => legalFor(g, m.p, c));
    return { move: sc[0].p };
  }
  const T = (L.time || 1200) * timeScale;
  // 3. 自分の VCF（四の連続で勝ち切る）
  if (L.vcf) {
    const w = await vcfAsync(g, c, L.vcf, performance.now() + T * 0.25);
    if (w >= 0) return { move: w };
  }
  let list = cands.slice(0, L.width);
  // 4. 相手の VCF を防ぐ：打ったあと相手に VCF が残らない手だけに絞る
  if (L.defendVcf && (await vcfAsync(g, opp, L.vcf, performance.now() + T * 0.15)) >= 0) {
    const dl = performance.now() + T * 0.3;
    const pool = cands.slice(0, Math.max(L.width * 2, 20));
    const safe = [];
    for (const m of pool) {
      g.board[m.p] = c;
      const threat = vcf(g, opp, L.vcf, dl);
      g.board[m.p] = 0;
      if (threat < 0) safe.push(m);
      if (performance.now() > dl) break;
      await breathe();
    }
    if (safe.length) list = safe.slice(0, L.width);
    else if (!forHint && performance.now() <= dl) return { resign: true }; // どう受けても四の連続で負ける
  }
  // 5. 探索（反復深化）
  const deadline = performance.now() + T * 0.6;
  let bestMove = list[0].p;
  for (let d = 1; d <= L.depth; d += 2) {
    let best = -Infinity, bm = bestMove;
    // 前回の最善手を先頭に
    list.sort((a, b) => (a.p === bestMove ? -1 : b.p === bestMove ? 1 : 0));
    let complete = true;
    for (const m of list) {
      g.board[m.p] = c;
      const v = -(await runSliced(negamax(g, d - 1, -Infinity, -best, opp, L.width, deadline)));
      g.board[m.p] = 0;
      if (v > best) {
        best = v;
        bm = m.p;
      }
      if (performance.now() > deadline) {
        complete = false;
        break;
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    if (complete || d === 1) bestMove = bm;
    if (!complete) break;
  }
  return { move: bestMove };
}

export async function gomokuHint(game) {
  return chooseGomokuMove(game, 3, { forHint: true });
}
