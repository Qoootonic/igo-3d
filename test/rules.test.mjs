// ルールエンジンとCPUの簡単なテスト:  node test/rules.test.mjs
import assert from 'node:assert/strict';
import { GoGame, BLACK, WHITE, pointLabel, handicapPoints } from '../src/rules/go.js';
import { GomokuGame } from '../src/rules/gomoku.js';
import { chooseGoMove, heuristicMove } from '../src/ai/goai.js';
import { chooseGomokuMove } from '../src/ai/gomokuai.js';

const P = (s, x, y) => y * s + x;
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

await t('囲碁: 石を取る', () => {
  const g = new GoGame({ size: 9 });
  // 黒で白1子を囲む
  g.play(P(9, 1, 0)); g.play(P(9, 1, 1)); g.play(P(9, 0, 1)); g.play(P(9, 8, 8));
  g.play(P(9, 2, 1)); g.play(P(9, 8, 7));
  const r = g.play(P(9, 1, 2));
  assert.deepEqual(r.captured, [P(9, 1, 1)]);
  assert.equal(g.captures[BLACK], 1);
});

await t('囲碁: コウ', () => {
  const g = new GoGame({ size: 9 });
  const s = 9;
  // 黒: (1,0)(0,1)(1,2) 白: (2,0)(3,1)(2,2) 白(2,1)… 黒(2,1)で取り, 白すぐ取り返し不可
  const seq = [[1,0],[2,0],[0,1],[3,1],[1,2],[2,2],[8,8],[1,1],[2,1]];
  for (const [x,y] of seq) assert.ok(g.play(P(s,x,y)).ok, `${x},${y}`);
  assert.equal(g.board[P(s,1,1)], 0);
  assert.equal(g.check(P(s,1,1)).ok, false);
  g.play(P(s,8,0)); g.play(P(s,7,0));
  assert.equal(g.check(P(s,1,1)).ok, true);
});

await t('囲碁: 自殺手禁止', () => {
  const g = new GoGame({ size: 9 });
  g.play(P(9,1,0)); g.play(P(9,8,8)); g.play(P(9,0,1)); 
  assert.equal(g.check(P(9,0,0)).ok, false);
});

await t('囲碁: 地の計算（日本ルール）', () => {
  const g = new GoGame({ size: 9, komi: 6.5 });
  // 黒が x=0..3、白が x=5..8 の列を占める
  for (let y = 0; y < 9; y++) { g.play(P(9,3,y)); g.play(P(9,5,y)); }
  const sc = g.score();
  assert.equal(sc.territory[BLACK], 27);
  assert.equal(sc.territory[WHITE], 27);
  assert.equal(sc.diff, -6.5);
});

await t('囲碁: 置き石と座標', () => {
  assert.equal(handicapPoints(19, 9).length, 9);
  assert.equal(pointLabel(19, P(19, 0, 18)), '19,一');
  const g = new GoGame({ size: 19, handicap: 4 });
  assert.equal(g.toPlay, WHITE);
});

await t('五目並べ: 5つで勝ち', () => {
  const g = new GomokuGame({ size: 15 });
  for (let i = 0; i < 4; i++) { g.play(P(15, i, 0)); g.play(P(15, i, 5)); }
  const r = g.play(P(15, 4, 0));
  assert.ok(r.win); assert.equal(g.result.winner, BLACK); assert.equal(g.winLine.length, 5);
});

await t('五目並べ: 連珠の禁じ手（三三・四四・長連）', () => {
  const s = 15;
  const mk = (blacks) => { const g = new GomokuGame({ size: s, rule: 'renju' }); for (const [x,y] of blacks) g.board[P(s,x,y)] = 1; return g; };
  // 三三
  let g = mk([[6,7],[7,7],[8,8],[8,9]]);
  assert.equal(g.forbiddenReason(P(s,8,7)), '三三');
  // 四四
  g = mk([[4,7],[5,7],[6,7],[8,4],[8,5],[8,6]]);
  assert.equal(g.forbiddenReason(P(s,8,7)), '四四');
  // 長連
  g = mk([[2,7],[3,7],[4,7],[6,7],[7,7]]);
  assert.equal(g.forbiddenReason(P(s,5,7)), '長連（6つ以上）');
  // 自由ルールでは禁じ手なし
  g = new GomokuGame({ size: s }); g.board[P(s,6,7)]=1; g.board[P(s,7,7)]=1; g.board[P(s,8,8)]=1; g.board[P(s,8,9)]=1;
  assert.equal(g.check(P(s,8,7)).ok, true);
});

globalThis.performance ??= { now: () => Date.now() };
await t('CPU: 囲碁の各レベル（入門〜鬼級）が合法手を返す', async () => {
  for (let lv = 0; lv < 6; lv++) {
    const g = new GoGame({ size: 9 });
    g.play(P(9,4,4));
    const t0 = Date.now();
    const r = await chooseGoMove(g, lv, null, { timeScale: 0.1 });
    assert.ok(r.move >= 0 && g.isLegal(r.move), `level ${lv}`);
    console.log(`   level ${lv}: move ${pointLabel(9, r.move)} (${Date.now()-t0}ms)`);
  }
});

// CPU の各段階は時間で打ち切るモンテカルロ探索で、結果が実行環境で揺れることがあるため、
// 確実に「取る手」を選ぶかは、探索の土台になる1手読みの評価で確認する
await t('CPU: 囲碁 アタリの石を取る（1手読みの評価）', async () => {
  const g = new GoGame({ size: 9 });
  // 白1子(4,4)を黒が3方向から囲む → 黒が(4,5)で取るべき
  for (const [b,w] of [[[4,3],[4,4]],[[3,4],[0,8]],[[5,4],[8,0]]]) { g.play(P(9,...b)); g.play(P(9,...w)); }
  for (let i = 0; i < 5; i++) {
    assert.equal(heuristicMove(g), P(9,4,5));
  }
});

await t('CPU: 五目並べ 四を止める / 五を作る', async () => {
  for (let lv = 0; lv < 6; lv++) {
    const g = new GomokuGame({ size: 15 });
    for (const [b, w] of [[[7,7],[0,0]],[[7,8],[0,2]],[[7,9],[0,4]],[[7,10],[14,14]]]) { g.play(P(15,...b)); g.play(P(15,...w)); }
    // 黒の四 (7,7..10) → 白番ではないので黒番: 黒は五を作る
    const r = await chooseGomokuMove(g, lv, { timeScale: 0.3 });
    assert.ok([P(15,7,6), P(15,7,11)].includes(r.move), `lv${lv}`);
  }
  // 片側が白で止まった黒の四 → 白は残りの1点を止める（各レベル）
  for (let lv = 0; lv < 6; lv++) {
    const g = new GomokuGame({ size: 15 });
    for (const [b, w] of [[[7,7],[7,6]],[[7,8],[0,2]],[[7,9],[0,4]],[[7,10]]]) { g.play(P(15,...b)); if (w) g.play(P(15,...w)); }
    const r = await chooseGomokuMove(g, lv, { timeScale: 0.3 });
    assert.equal(r.move, P(15,7,11), `block lv${lv}`);
  }
});

await t('CPU: 五目並べ 四四で勝ち切る手（VCF）を見つける（中級〜鬼級）・防ぐ（上級〜鬼級）', async () => {
  // 黒: 横 (7..9,7)（左端は白で止め）＋ 縦 (10,4..6)（上端は白で止め）→ 黒(10,7)で四四
  const setup = (toPlay) => {
    const g = new GomokuGame({ size: 15 });
    for (const [x, y] of [[7,7],[8,7],[9,7],[10,4],[10,5],[10,6]]) g.board[P(15,x,y)] = 1;
    for (const [x, y] of [[6,7],[10,3],[0,0],[0,14],[14,0],[14,14]]) g.board[P(15,x,y)] = 2;
    g.toPlay = toPlay;
    return g;
  };
  for (const lv of [2, 3, 4, 5]) {
    const r = await chooseGomokuMove(setup(1), lv, { timeScale: 0.3 });
    assert.equal(r.move, P(15,10,7), `attack lv${lv}`);
  }
  for (const lv of [3, 4, 5]) {
    const g = setup(2);
    const r = await chooseGomokuMove(g, lv, { timeScale: 0.3 });
    // 白が打ったあと、黒に四四（即勝ち）の手が残っていないこと
    g.board[r.move] = 2;
    g.toPlay = 1;
    const again = await chooseGomokuMove(g, 3, { timeScale: 0.3 });
    g.board[again.move] = 1;
    let fives = 0;
    for (let p = 0; p < 225; p++) if (!g.board[p]) { g.board[p] = 1; if (g.winLineAt(p, 1)) fives++; g.board[p] = 0; }
    assert.ok(fives < 2, `defend lv${lv}: move ${r.move}`);
  }
});

await t('CPU: 大差で負けている局面では投了する（囲碁・五目並べ）', async () => {
  // 囲碁 9路：黒は 1・3・5 列の壁（上端でつながる）で 0・2・4 列を確実に地にしている。
  // 白（CPU）は右端の列の壁だけで地がない → 大差で負け
  const g = new GoGame({ size: 9, komi: 6.5 });
  for (let y = 0; y < 9; y++) for (const x of [1, 3, 5]) g.board[P(9,x,y)] = 1;
  for (const x of [0, 2, 4]) g.board[P(9,x,0)] = 1;
  for (let y = 0; y < 9; y++) g.board[P(9,8,y)] = 2;
  for (let i = 0; i < 20; i++) g.moves.push({ color: 1 + (i % 2), point: i, captured: [] });
  g.toPlay = WHITE;
  let resigned = false;
  for (let k = 0; k < 3 && !resigned; k++) {
    const r = await chooseGoMove(g, 1, null, { timeScale: 0.3 });
    if (r.resign) resigned = true;
    g.moves.push({ color: 2, point: -1, captured: [] }, { color: 1, point: -1, captured: [] });
  }
  assert.ok(resigned, '囲碁で投了しない');
  // 五目並べ：黒の活四（両端が空いた四）→ 白は止めきれないので投了
  const m = new GomokuGame({ size: 15 });
  for (const x of [5,6,7,8]) m.board[P(15,x,7)] = 1;
  m.board[P(15,0,0)] = 2; m.board[P(15,1,0)] = 2; m.board[P(15,2,0)] = 2;
  m.toPlay = 2;
  const r2 = await chooseGomokuMove(m, 1, { timeScale: 0.3 });
  assert.ok(r2.resign, '五目並べで投了しない');
});

console.log(`\n${n} tests passed`);
