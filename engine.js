/**
 * GRANDMASTER SUDOKU ENGINE
 * 1. Unique-solution puzzle generator
 * 2. Human-style logical solver: applies the easiest technique that makes progress,
 *    so a puzzle's difficulty is the hardest technique it actually requires
 * 3. Step-by-step hint finder built on the same solver
 *
 * Loaded by index.html via <script src>, and also runs as a Web Worker so puzzles
 * are generated in the background without freezing the board.
 */
(function (global) {
    'use strict';

    const rowOf = (i) => Math.floor(i / 9);
    const colOf = (i) => i % 9;
    const boxOf = (i) => Math.floor(rowOf(i) / 3) * 3 + Math.floor(colOf(i) / 3);
    const cellName = (i) => `R${rowOf(i) + 1}C${colOf(i) + 1}`;
    const bit = (d) => 1 << d;
    const ALL_DIGITS = 0x3FE; // bits 1..9

    function popcount(m) {
        let c = 0;
        while (m) { m &= m - 1; c++; }
        return c;
    }

    function digitsOf(m) {
        const out = [];
        for (let d = 1; d <= 9; d++) if (m & bit(d)) out.push(d);
        return out;
    }

    // [3, 7] -> "3 and 7", [1, 4, 6] -> "1, 4 and 6"
    function joinList(items) {
        return items.length < 2 ? String(items[0]) : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
    }

    function shuffle(arr) {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
    }

    function combinations(arr, k) {
        const out = [];
        const pick = (start, combo) => {
            if (combo.length === k) { out.push(combo.slice()); return; }
            for (let i = start; i <= arr.length - (k - combo.length); i++) {
                combo.push(arr[i]);
                pick(i + 1, combo);
                combo.pop();
            }
        };
        pick(0, []);
        return out;
    }

    // ==========================================
    // GEOMETRY: houses (rows, columns, boxes) and peers
    // ==========================================
    const ROWS = [], COLS = [], BOXES = [];
    for (let r = 0; r < 9; r++) ROWS.push({ type: 'row', index: r, label: `Row ${r + 1}`, cells: Array.from({ length: 9 }, (_, c) => r * 9 + c) });
    for (let c = 0; c < 9; c++) COLS.push({ type: 'col', index: c, label: `Column ${c + 1}`, cells: Array.from({ length: 9 }, (_, r) => r * 9 + c) });
    for (let b = 0; b < 9; b++) {
        const br = Math.floor(b / 3) * 3, bc = (b % 3) * 3;
        BOXES.push({ type: 'box', index: b, label: `Box ${b + 1}`, cells: Array.from({ length: 9 }, (_, k) => (br + Math.floor(k / 3)) * 9 + bc + (k % 3)) });
    }
    const HOUSES = [...ROWS, ...COLS, ...BOXES];
    const HOUSES_BOX_FIRST = [...BOXES, ...ROWS, ...COLS];

    const PEERS = [];
    const SEES = new Uint8Array(81 * 81);
    for (let i = 0; i < 81; i++) {
        const set = new Set();
        for (const h of [ROWS[rowOf(i)], COLS[colOf(i)], BOXES[boxOf(i)]]) {
            for (const p of h.cells) if (p !== i) set.add(p);
        }
        PEERS.push(Array.from(set));
        for (const p of set) SEES[i * 81 + p] = 1;
    }
    const sees = (a, b) => SEES[a * 81 + b] === 1;

    // ==========================================
    // CANDIDATE STATE
    // ==========================================
    function initCandidates(board) {
        const cands = new Array(81).fill(0);
        for (let i = 0; i < 81; i++) {
            if (board[i] !== 0) continue;
            let m = ALL_DIGITS;
            for (const p of PEERS[i]) if (board[p]) m &= ~bit(board[p]);
            cands[i] = m;
        }
        return cands;
    }

    const has = (s, cell, d) => s.board[cell] === 0 && (s.cands[cell] & bit(d)) !== 0;

    function makeStep(technique, level, fields) {
        return { technique, level, place: null, elims: [], cells: [], ...fields };
    }

    function applyStep(s, step) {
        if (step.place) {
            const { cell, digit } = step.place;
            s.board[cell] = digit;
            s.cands[cell] = 0;
            for (const p of PEERS[cell]) s.cands[p] &= ~bit(digit);
        }
        for (const { cell, digit } of step.elims) s.cands[cell] &= ~bit(digit);
    }

    // ==========================================
    // TECHNIQUES (each returns the first step it finds, or null)
    // Levels: 1 singles, 2 locked candidates, 3 pairs, 4 triples & X-Wing,
    //         5 quads, Swordfish, XY-Wing & XYZ-Wing, 6 Jellyfish & coloring
    // ==========================================
    function nakedSingle(s) {
        for (let i = 0; i < 81; i++) {
            if (s.board[i] === 0 && popcount(s.cands[i]) === 1) {
                const d = digitsOf(s.cands[i])[0];
                return makeStep('Naked Single', 1, {
                    place: { cell: i, digit: d }, cells: [i],
                    message: `Naked Single: ${cellName(i)} has only one candidate left, ${d}.`
                });
            }
        }
        return null;
    }

    function hiddenSingle(s) {
        for (const h of HOUSES_BOX_FIRST) {
            for (let d = 1; d <= 9; d++) {
                const spots = h.cells.filter(c => has(s, c, d));
                if (spots.length === 1 && !h.cells.some(c => s.board[c] === d)) {
                    return makeStep('Hidden Single', 1, {
                        place: { cell: spots[0], digit: d }, cells: [spots[0]],
                        message: `Hidden Single: in ${h.label}, ${d} fits only in ${cellName(spots[0])}.`
                    });
                }
            }
        }
        return null;
    }

    function lockedCandidates(s) {
        // Pointing: inside a box, a digit is confined to one row or column
        for (const box of BOXES) {
            for (let d = 1; d <= 9; d++) {
                const spots = box.cells.filter(c => has(s, c, d));
                if (spots.length < 2) continue;
                for (const [lines, lineOf] of [[ROWS, rowOf], [COLS, colOf]]) {
                    const k = lineOf(spots[0]);
                    if (!spots.every(c => lineOf(c) === k)) continue;
                    const line = lines[k];
                    const elims = line.cells
                        .filter(c => boxOf(c) !== box.index && has(s, c, d))
                        .map(c => ({ cell: c, digit: d }));
                    if (elims.length) {
                        return makeStep('Pointing', 2, {
                            elims, cells: spots,
                            message: `Pointing: in ${box.label}, ${d} must be in ${line.label}, so remove ${d} from the rest of ${line.label}.`
                        });
                    }
                }
            }
        }
        // Box/Line Reduction: inside a row or column, a digit is confined to one box
        for (const line of [...ROWS, ...COLS]) {
            const lineOf = line.type === 'row' ? rowOf : colOf;
            for (let d = 1; d <= 9; d++) {
                const spots = line.cells.filter(c => has(s, c, d));
                if (spots.length < 2) continue;
                const b = boxOf(spots[0]);
                if (!spots.every(c => boxOf(c) === b)) continue;
                const elims = BOXES[b].cells
                    .filter(c => lineOf(c) !== line.index && has(s, c, d))
                    .map(c => ({ cell: c, digit: d }));
                if (elims.length) {
                    return makeStep('Box/Line Reduction', 2, {
                        elims, cells: spots,
                        message: `Box/Line Reduction: in ${line.label}, ${d} must be in Box ${b + 1}, so remove ${d} from the rest of Box ${b + 1}.`
                    });
                }
            }
        }
        return null;
    }

    const SUBSET_NAME = { 2: 'Pair', 3: 'Triple', 4: 'Quad' };
    const SUBSET_LEVEL = { 2: 3, 3: 4, 4: 5 };

    function nakedSubset(n) {
        const technique = `Naked ${SUBSET_NAME[n]}`;
        return function (s) {
            for (const h of HOUSES) {
                const empties = h.cells.filter(c => s.board[c] === 0);
                if (empties.length <= n) continue;
                const pool = empties.filter(c => popcount(s.cands[c]) >= 2 && popcount(s.cands[c]) <= n);
                if (pool.length < n) continue;
                for (const combo of combinations(pool, n)) {
                    let union = 0;
                    for (const c of combo) union |= s.cands[c];
                    if (popcount(union) !== n) continue;
                    const elims = [];
                    for (const c of empties) {
                        if (combo.includes(c)) continue;
                        for (const d of digitsOf(s.cands[c] & union)) elims.push({ cell: c, digit: d });
                    }
                    if (elims.length) {
                        return makeStep(technique, SUBSET_LEVEL[n], {
                            elims, cells: combo,
                            message: `${technique}: ${joinList(combo.map(cellName))} can only hold ${joinList(digitsOf(union))}, so remove those digits from the rest of ${h.label}.`
                        });
                    }
                }
            }
            return null;
        };
    }

    function hiddenSubset(n) {
        const technique = `Hidden ${SUBSET_NAME[n]}`;
        return function (s) {
            for (const h of HOUSES) {
                const empties = h.cells.filter(c => s.board[c] === 0);
                if (empties.length <= n) continue;
                const where = {};
                const digits = [];
                for (let d = 1; d <= 9; d++) {
                    const spots = empties.filter(c => s.cands[c] & bit(d));
                    if (spots.length >= 2 && spots.length <= n) { where[d] = spots; digits.push(d); }
                }
                if (digits.length < n) continue;
                for (const combo of combinations(digits, n)) {
                    const cells = new Set();
                    for (const d of combo) for (const c of where[d]) cells.add(c);
                    if (cells.size !== n) continue;
                    let keep = 0;
                    for (const d of combo) keep |= bit(d);
                    const elims = [];
                    for (const c of cells) {
                        for (const d of digitsOf(s.cands[c] & ~keep)) elims.push({ cell: c, digit: d });
                    }
                    if (elims.length) {
                        const cellList = [...cells].sort((a, b) => a - b);
                        return makeStep(technique, SUBSET_LEVEL[n], {
                            elims, cells: cellList,
                            message: `${technique}: in ${h.label}, ${joinList(combo)} can only go in ${joinList(cellList.map(cellName))}, so remove every other candidate from those cells.`
                        });
                    }
                }
            }
            return null;
        };
    }

    const FISH = { 2: ['X-Wing', 4], 3: ['Swordfish', 5], 4: ['Jellyfish', 6] };

    function fish(n) {
        const [technique, level] = FISH[n];
        return function (s) {
            for (let d = 1; d <= 9; d++) {
                for (const [bases, covers, baseOf, coverOf, baseWord, coverWord] of [
                    [ROWS, COLS, rowOf, colOf, 'Rows', 'columns'],
                    [COLS, ROWS, colOf, rowOf, 'Columns', 'rows']
                ]) {
                    const lines = [];
                    for (const line of bases) {
                        const spots = line.cells.filter(c => has(s, c, d));
                        if (spots.length >= 2 && spots.length <= n) lines.push({ line, spots });
                    }
                    if (lines.length < n) continue;
                    for (const combo of combinations(lines, n)) {
                        const coverIdx = new Set();
                        for (const b of combo) for (const c of b.spots) coverIdx.add(coverOf(c));
                        if (coverIdx.size !== n) continue;
                        const baseIdx = new Set(combo.map(b => b.line.index));
                        const elims = [];
                        for (const k of coverIdx) {
                            for (const c of covers[k].cells) {
                                if (!baseIdx.has(baseOf(c)) && has(s, c, d)) elims.push({ cell: c, digit: d });
                            }
                        }
                        if (elims.length) {
                            const baseNums = [...baseIdx].sort((a, b) => a - b).map(k => k + 1);
                            const coverNums = [...coverIdx].sort((a, b) => a - b).map(k => k + 1);
                            return makeStep(technique, level, {
                                elims, cells: combo.flatMap(b => b.spots),
                                message: `${technique} on ${d}: in ${baseWord} ${joinList(baseNums)}, ${d} is limited to ${coverWord} ${joinList(coverNums)}, so remove ${d} from the rest of those ${coverWord}.`
                            });
                        }
                    }
                }
            }
            return null;
        };
    }

    function bivalueCells(s) {
        const out = [];
        for (let i = 0; i < 81; i++) if (s.board[i] === 0 && popcount(s.cands[i]) === 2) out.push(i);
        return out;
    }

    function xyWing(s) {
        const bivalue = bivalueCells(s);
        for (const p of bivalue) {
            const pm = s.cands[p];
            const wings = bivalue.filter(c => c !== p && sees(p, c) && popcount(s.cands[c] & pm) === 1);
            for (let a = 0; a < wings.length; a++) {
                for (let b = a + 1; b < wings.length; b++) {
                    const A = wings[a], B = wings[b];
                    const am = s.cands[A], bm = s.cands[B];
                    if ((am & ~pm) !== (bm & ~pm)) continue; // wings must share the same third digit z
                    if ((am & pm) === (bm & pm)) continue;   // and use different pivot digits
                    const z = digitsOf(am & ~pm)[0];
                    const elims = [];
                    for (let c = 0; c < 81; c++) {
                        if (c !== A && c !== B && has(s, c, z) && sees(c, A) && sees(c, B)) elims.push({ cell: c, digit: z });
                    }
                    if (elims.length) {
                        return makeStep('XY-Wing', 5, {
                            elims, cells: [p, A, B],
                            message: `XY-Wing: pivot ${cellName(p)} (${digitsOf(pm).join('/')}) with wings ${cellName(A)} (${digitsOf(am).join('/')}) and ${cellName(B)} (${digitsOf(bm).join('/')}). One wing must be ${z}, so remove ${z} from cells that see both wings.`
                        });
                    }
                }
            }
        }
        return null;
    }

    function xyzWing(s) {
        const bivalue = bivalueCells(s);
        for (let p = 0; p < 81; p++) {
            if (s.board[p] !== 0 || popcount(s.cands[p]) !== 3) continue;
            const pm = s.cands[p];
            const wings = bivalue.filter(c => sees(p, c) && (s.cands[c] & ~pm) === 0);
            for (let a = 0; a < wings.length; a++) {
                for (let b = a + 1; b < wings.length; b++) {
                    const A = wings[a], B = wings[b];
                    const am = s.cands[A], bm = s.cands[B];
                    if (am === bm || (am | bm) !== pm) continue;
                    const z = digitsOf(am & bm)[0];
                    const elims = [];
                    for (let c = 0; c < 81; c++) {
                        if (c !== p && c !== A && c !== B && has(s, c, z) && sees(c, p) && sees(c, A) && sees(c, B)) elims.push({ cell: c, digit: z });
                    }
                    if (elims.length) {
                        return makeStep('XYZ-Wing', 5, {
                            elims, cells: [p, A, B],
                            message: `XYZ-Wing: pivot ${cellName(p)} (${digitsOf(pm).join('/')}) with wings ${cellName(A)} and ${cellName(B)}. One of the three must be ${z}, so remove ${z} from cells that see all three.`
                        });
                    }
                }
            }
        }
        return null;
    }

    // Single-digit chains: cells linked by "exactly two places in a house" get alternating colors
    function simpleColoring(s) {
        for (let d = 1; d <= 9; d++) {
            const adj = new Map();
            const link = (a, b) => {
                if (!adj.has(a)) adj.set(a, []);
                if (!adj.has(b)) adj.set(b, []);
                adj.get(a).push(b);
                adj.get(b).push(a);
            };
            for (const h of HOUSES) {
                const spots = h.cells.filter(c => has(s, c, d));
                if (spots.length === 2) link(spots[0], spots[1]);
            }

            const color = new Map();
            for (const start of adj.keys()) {
                if (color.has(start)) continue;
                const comp = [start];
                color.set(start, 0);
                for (let k = 0; k < comp.length; k++) {
                    for (const nb of adj.get(comp[k])) {
                        if (!color.has(nb)) { color.set(nb, 1 - color.get(comp[k])); comp.push(nb); }
                    }
                }
                if (comp.length < 3) continue;
                const groups = [comp.filter(c => color.get(c) === 0), comp.filter(c => color.get(c) === 1)];

                // Color wrap: two same-colored cells see each other, so that whole color is false
                for (const grp of groups) {
                    const clash = grp.some((a, i) => grp.slice(i + 1).some(b => sees(a, b)));
                    if (clash) {
                        return makeStep('Simple Coloring', 6, {
                            elims: grp.map(c => ({ cell: c, digit: d })), cells: comp,
                            message: `Simple Coloring on ${d}: following the strong links, two cells of the same color see each other, so ${d} is false in every cell of that color.`
                        });
                    }
                }

                // Color trap: a cell that sees both colors cannot be d
                const inComp = new Set(comp);
                const elims = [];
                for (let c = 0; c < 81; c++) {
                    if (inComp.has(c) || !has(s, c, d)) continue;
                    if (groups[0].some(x => sees(c, x)) && groups[1].some(x => sees(c, x))) elims.push({ cell: c, digit: d });
                }
                if (elims.length) {
                    return makeStep('Simple Coloring', 6, {
                        elims, cells: comp,
                        message: `Simple Coloring on ${d}: along this chain of strong links one color must be ${d}. Cells that see both colors cannot be ${d}.`
                    });
                }
            }
        }
        return null;
    }

    // Ordered easiest-first; the solver always uses the first technique that makes progress
    const TECHNIQUES = [
        nakedSingle, hiddenSingle,
        lockedCandidates,
        nakedSubset(2), hiddenSubset(2),
        nakedSubset(3), hiddenSubset(3), fish(2),
        nakedSubset(4), hiddenSubset(4), fish(3), xyWing, xyzWing,
        fish(4), simpleColoring
    ];

    const BEYOND_LEVEL = 7; // needs forcing chains / trial and error

    function findStep(s) {
        for (const technique of TECHNIQUES) {
            const step = technique(s);
            if (step) return step;
        }
        return null;
    }

    function solveLogically(board) {
        const s = { board: board.slice(), cands: initCandidates(board) };
        let level = 0, hardest = null, steps = 0;
        while (steps < 1000) {
            const step = findStep(s);
            if (!step) break;
            applyStep(s, step);
            steps++;
            if (step.level > level) { level = step.level; hardest = step.technique; }
        }
        const solved = s.board.every(v => v !== 0);
        return {
            solved,
            level: solved ? level : BEYOND_LEVEL,
            hardest: solved ? hardest : 'Forcing chains',
            steps
        };
    }

    // ==========================================
    // GENERATOR
    // ==========================================
    function generateFullBoard() {
        const board = new Array(81).fill(0);
        const rows = new Array(9).fill(0), cols = new Array(9).fill(0), boxes = new Array(9).fill(0);
        const solve = (idx) => {
            if (idx === 81) return true;
            const r = rowOf(idx), c = colOf(idx), b = boxOf(idx);
            const used = rows[r] | cols[c] | boxes[b];
            for (const d of shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9])) {
                const m = bit(d);
                if (used & m) continue;
                board[idx] = d; rows[r] |= m; cols[c] |= m; boxes[b] |= m;
                if (solve(idx + 1)) return true;
                board[idx] = 0; rows[r] &= ~m; cols[c] &= ~m; boxes[b] &= ~m;
            }
            return false;
        };
        solve(0);
        return board;
    }

    // Bitmask backtracking with MRV; counts solutions up to `limit`
    function countSolutions(puzzle, limit = 2) {
        const board = puzzle.slice();
        const rows = new Array(9).fill(0), cols = new Array(9).fill(0), boxes = new Array(9).fill(0);
        for (let i = 0; i < 81; i++) {
            const v = board[i];
            if (!v) continue;
            const m = bit(v), r = rowOf(i), c = colOf(i), b = boxOf(i);
            if ((rows[r] | cols[c] | boxes[b]) & m) return 0;
            rows[r] |= m; cols[c] |= m; boxes[b] |= m;
        }
        let solutions = 0;
        const search = () => {
            if (solutions >= limit) return;
            let best = -1, bestMask = 0, min = 10;
            for (let i = 0; i < 81; i++) {
                if (board[i]) continue;
                const avail = ~(rows[rowOf(i)] | cols[colOf(i)] | boxes[boxOf(i)]) & ALL_DIGITS;
                const n = popcount(avail);
                if (n === 0) return;
                if (n < min) { min = n; best = i; bestMask = avail; if (n === 1) break; }
            }
            if (best === -1) { solutions++; return; }
            const r = rowOf(best), c = colOf(best), b = boxOf(best);
            for (let d = 1; d <= 9; d++) {
                const m = bit(d);
                if (!(bestMask & m)) continue;
                board[best] = d; rows[r] |= m; cols[c] |= m; boxes[b] |= m;
                search();
                board[best] = 0; rows[r] &= ~m; cols[c] &= ~m; boxes[b] &= ~m;
                if (solutions >= limit) return;
            }
        };
        search();
        return solutions;
    }

    // Remove clues in random order while the solution stays unique
    function digMinimal(solution) {
        const puzzle = solution.slice();
        for (const idx of shuffle(Array.from({ length: 81 }, (_, i) => i))) {
            const bak = puzzle[idx];
            puzzle[idx] = 0;
            if (countSolutions(puzzle, 2) !== 1) puzzle[idx] = bak;
        }
        return puzzle;
    }

    // Each tier is defined by the hardest technique the puzzle REQUIRES
    const TIERS = {
        hard: { min: 2, max: 3 },       // pointing, box/line, pairs
        expert: { min: 4, max: 4 },     // triples, X-Wing
        master: { min: 5, max: 5 },     // quads, Swordfish, XY-Wing, XYZ-Wing
        diabolical: { min: 6, max: 6 }  // Jellyfish or coloring chains (every step still has a real hint)
    };

    // Above this many clues a board looks too easy for advanced players, even if the logic is hard
    const PREFERRED_MAX_CLUES = 30;

    function generatePuzzle(difficulty = 'master', { timeBudgetMs = 12000 } = {}) {
        const tier = TIERS[difficulty] || TIERS.master;
        // Lower is better: being in the right tier dominates, then fewer clues beyond the preferred maximum
        const score = (r) => {
            const off = r.level < tier.min ? tier.min - r.level : r.level > tier.max ? r.level - tier.max : 0;
            return off * 100 + Math.max(0, r.clues - PREFERRED_MAX_CLUES);
        };
        const started = Date.now();
        let best = null;

        do {
            const solution = generateFullBoard();
            const puzzle = digMinimal(solution);
            let rating = solveLogically(puzzle);

            // Too hard: hand back clues one at a time, skipping any clue that would overshoot into "too easy"
            if (rating.level > tier.max) {
                for (const idx of shuffle(Array.from({ length: 81 }, (_, i) => i).filter(i => puzzle[i] === 0))) {
                    puzzle[idx] = solution[idx];
                    const next = solveLogically(puzzle);
                    if (next.level < tier.min) { puzzle[idx] = 0; continue; }
                    rating = next;
                    if (rating.level <= tier.max) break;
                }
            }

            const result = {
                difficulty, puzzle, solution,
                level: rating.level, technique: rating.hardest,
                clues: puzzle.filter(v => v).length
            };
            if (score(result) === 0) return result;
            if (!best || score(result) < score(best)) best = result;
        } while (Date.now() - started < timeBudgetMs);

        return best;
    }

    // ==========================================
    // HINTS
    // ==========================================
    function getLogicalHint(board, solution, cornerNotes = [], centerNotes = []) {
        // 1. Wrong digits on the board come first
        for (let i = 0; i < 81; i++) {
            if (board[i] !== 0 && board[i] !== solution[i]) {
                return {
                    type: 'error', key: `error:${i}`, cell: i, cells: [i], elims: [],
                    message: `${cellName(i)} contains an incorrect digit (${board[i]}).`
                };
            }
        }

        // 2. Start from the player's own notes where they have them
        const cands = initCandidates(board);
        for (let i = 0; i < 81; i++) {
            if (board[i] !== 0) continue;
            const noted = [...(cornerNotes[i] || []), ...(centerNotes[i] || [])];
            if (!noted.length) continue;
            let m = 0;
            for (const d of noted) m |= bit(d);
            if (!(m & bit(solution[i]))) {
                return {
                    type: 'error', key: `notes:${i}`, cell: i, cells: [i], elims: [],
                    message: `Your notes in ${cellName(i)} rule out its correct digit. Double-check that cell's notes.`
                };
            }
            cands[i] &= m;
        }

        // 3. The next logical step, easiest technique first
        const step = findStep({ board: board.slice(), cands: cands.slice() });
        if (step) {
            // Notes each affected cell should hold once the eliminations are applied
            const notesAfter = {};
            for (const { cell } of step.elims) notesAfter[cell] = cands[cell];
            for (const { cell, digit } of step.elims) notesAfter[cell] &= ~bit(digit);
            for (const cell of Object.keys(notesAfter)) notesAfter[cell] = digitsOf(notesAfter[cell]);

            const key = step.place
                ? `place:${step.place.cell}:${step.place.digit}`
                : `elim:${step.elims.map(e => `${e.cell}.${e.digit}`).join(',')}`;
            return {
                type: step.place ? 'place' : 'eliminate',
                key,
                technique: step.technique,
                cell: step.place ? step.place.cell : step.elims[0].cell,
                digit: step.place ? step.place.digit : null,
                cells: step.cells,
                elims: step.elims,
                notesAfter,
                message: step.message
            };
        }

        // 4. Beyond the hint engine: honestly reveal the most constrained cell
        let bestIdx = -1, min = 10;
        for (let i = 0; i < 81; i++) {
            if (board[i] === 0 && popcount(cands[i]) < min) { min = popcount(cands[i]); bestIdx = i; }
        }
        if (bestIdx === -1) return null;
        return {
            type: 'place', key: `reveal:${bestIdx}`, technique: 'Reveal',
            cell: bestIdx, digit: solution[bestIdx], cells: [bestIdx], elims: [], notesAfter: {},
            message: `No standard technique applies here (this needs forcing chains). ${cellName(bestIdx)} is ${solution[bestIdx]}.`
        };
    }

    // Valid candidates for every empty cell, as Sets (used by Auto-Notes)
    function computeCandidates(board) {
        return initCandidates(board).map(m => new Set(digitsOf(m)));
    }

    const SudokuEngine = {
        TIERS,
        getPeers: (idx) => PEERS[idx].slice(),
        computeCandidates,
        countSolutions,
        generatePuzzle,
        solveLogically,
        getLogicalHint,
        // Exposed for tests
        _internal: { initCandidates, findStep, applyStep, TECHNIQUES }
    };

    global.SudokuEngine = SudokuEngine;
    if (typeof module !== 'undefined' && module.exports) module.exports = SudokuEngine;

    // Web Worker mode: generate puzzles on request without blocking the page
    if (typeof window === 'undefined' && typeof importScripts === 'function') {
        global.onmessage = (e) => {
            const { id, difficulty } = e.data;
            global.postMessage({ id, result: generatePuzzle(difficulty) });
        };
    }
})(typeof self !== 'undefined' ? self : this);
