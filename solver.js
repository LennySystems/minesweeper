// Minesweeper deduction engine.
// It sees only what the player sees: opened cells, their numbers, and the
// total mine count. Flags are ignored (they are the player's guesses).
// analyze() returns the hidden cells that are provably safe and provably
// mines. complete=false means a search ran out of budget, so "no safe cell"
// is then not a proof.
"use strict";

const Solver = (() => {
	const NODE_BUDGET = 400000;

	function neighbors(w, h, i) {
		const x = i % w, y = (i / w) | 0, out = [];
		for (let dy = -1; dy <= 1; dy++) {
			for (let dx = -1; dx <= 1; dx++) {
				if (!dx && !dy) continue;
				const nx = x + dx, ny = y + dy;
				if (nx >= 0 && ny >= 0 && nx < w && ny < h) out.push(ny * w + nx);
			}
		}
		return out;
	}

	// view: { w, h, mines, open: 0/1 per cell, num: number per opened cell }
	function analyze(view) {
		const { w, h, mines, open, num } = view;
		const n = w * h;
		const state = new Int8Array(n); // hidden cells: 0 unknown, 1 mine, 2 safe

		const base = [];
		for (let i = 0; i < n; i++) {
			if (!open[i]) continue;
			const hidden = neighbors(w, h, i).filter(j => !open[j]);
			if (hidden.length) base.push({ cells: hidden, count: num[i] });
		}

		// Pass 1: single-constraint and subset rules, until nothing changes.
		let reduced = [];
		let changed = true;
		while (changed) {
			changed = false;
			reduced = [];
			for (const c of base) {
				let need = c.count;
				const u = [];
				for (const j of c.cells) {
					if (state[j] === 1) need--;
					else if (state[j] === 0) u.push(j);
				}
				if (!u.length) continue;
				if (need === 0) { for (const j of u) state[j] = 2; changed = true; continue; }
				if (need === u.length) { for (const j of u) state[j] = 1; changed = true; continue; }
				reduced.push({ cells: u, need, set: new Set(u) });
			}
			if (changed) continue;
			// Stop at the first change: the counts above are then stale.
			outer: for (const a of reduced) {
				for (const b of reduced) {
					if (a === b || a.cells.length >= b.cells.length) continue;
					if (!a.cells.every(j => b.set.has(j))) continue;
					const diff = b.cells.filter(j => !a.set.has(j) && state[j] === 0);
					if (!diff.length) continue;
					const d = b.need - a.need;
					if (d === 0) { for (const j of diff) state[j] = 2; changed = true; break outer; }
					if (d === diff.length) { for (const j of diff) state[j] = 1; changed = true; break outer; }
				}
			}
		}

		let complete = true;
		if (!state.some((s, i) => s === 2 && !open[i])) {
			complete = enumerate(view, state, reduced);
		}

		const safe = [], mine = [];
		for (let i = 0; i < n; i++) {
			if (open[i]) continue;
			if (state[i] === 2) safe.push(i);
			else if (state[i] === 1) mine.push(i);
		}
		return { safe, mines: mine, complete };
	}

	// Pass 2: exact search over each group of linked border cells, combined
	// with the total mine count. Marks results into state. Returns false if a
	// search ran out of budget.
	function enumerate(view, state, reduced) {
		const { w, h, mines, open } = view;
		const n = w * h;
		let known = 0;
		for (let i = 0; i < n; i++) if (!open[i] && state[i] === 1) known++;
		const minesLeft = mines - known;

		// Group constraints that share cells (union-find over cells).
		const parent = new Map();
		const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
		for (const c of reduced) for (const j of c.cells) if (!parent.has(j)) parent.set(j, j);
		for (const c of reduced) for (let k = 1; k < c.cells.length; k++) {
			const a = find(c.cells[0]), b = find(c.cells[k]);
			if (a !== b) parent.set(a, b);
		}
		const groups = new Map();
		for (const j of parent.keys()) {
			const r = find(j);
			if (!groups.has(r)) groups.set(r, { cells: [], cons: [] });
			groups.get(r).cells.push(j);
		}
		for (const c of reduced) groups.get(find(c.cells[0])).cons.push(c);

		const interior = [];
		for (let i = 0; i < n; i++) if (!open[i] && state[i] === 0 && !parent.has(i)) interior.push(i);

		let nodes = 0;
		const comps = [];
		for (const g of groups.values()) {
			const cells = g.cells, L = cells.length;
			const idx = new Map(cells.map((c, k) => [c, k]));
			const cons = g.cons.map(c => ({ need: c.need, am: 0, un: c.cells.length }));
			const cellCons = cells.map(() => []);
			g.cons.forEach((c, ci) => { for (const j of c.cells) cellCons[idx.get(j)].push(ci); });
			const assign = new Int8Array(L);
			const byK = new Map(); // k -> { sols, hits: Float64Array }
			let aborted = false;

			const dfs = (p, k) => {
				if (aborted) return;
				if (++nodes > NODE_BUDGET) { aborted = true; return; }
				if (p === L) {
					let rec = byK.get(k);
					if (!rec) { rec = { sols: 0, hits: new Float64Array(L) }; byK.set(k, rec); }
					rec.sols++;
					for (let q = 0; q < L; q++) if (assign[q]) rec.hits[q]++;
					return;
				}
				for (let v = 0; v <= 1; v++) {
					if (k + v > minesLeft) break;
					let ok = true;
					for (const ci of cellCons[p]) {
						const c = cons[ci];
						c.un--; c.am += v;
						if (c.am > c.need || c.am + c.un < c.need) ok = false;
					}
					assign[p] = v;
					if (ok) dfs(p + 1, k + v);
					for (const ci of cellCons[p]) { cons[ci].un++; cons[ci].am -= v; }
					assign[p] = 0;
				}
			};
			dfs(0, 0);
			if (aborted) return false;
			comps.push({ cells, byK });
		}

		// Which totals can the other groups reach? Then keep only each
		// group's mine counts that fit the total with the unseen interior.
		const lo = minesLeft - interior.length, hi = minesLeft;
		const sums = list => {
			let s = new Set([0]);
			for (const c of list) {
				const t = new Set();
				for (const a of s) for (const k of c.byK.keys()) if (a + k <= hi) t.add(a + k);
				s = t;
			}
			return s;
		};

		comps.forEach((c, ci) => {
			const others = sums(comps.filter((_, k) => k !== ci));
			const okK = [...c.byK.keys()].filter(k => [...others].some(s => k + s >= lo && k + s <= hi));
			if (!okK.length) return;
			c.cells.forEach((cell, q) => {
				let anyMine = false, allMine = true;
				for (const k of okK) {
					const r = c.byK.get(k);
					if (r.hits[q] > 0) anyMine = true;
					if (r.hits[q] < r.sols) allMine = false;
				}
				if (!anyMine) state[cell] = 2;
				else if (allMine) state[cell] = 1;
			});
		});

		if (interior.length) {
			const totals = [...sums(comps)].filter(m => m >= lo && m <= hi);
			if (totals.length && totals.every(m => m === hi)) for (const i of interior) state[i] = 2;
			else if (totals.length && totals.every(m => m === lo)) for (const i of interior) state[i] = 1;
		}
		return true;
	}

	return { analyze, neighbors };
})();
