"use strict";

const LEVELS = {
	beginner:     { w: 9,  h: 9,  mines: 10, label: "Beginner" },
	intermediate: { w: 16, h: 16, mines: 40, label: "Intermediate" },
	expert:       { w: 30, h: 16, mines: 99, label: "Expert" },
};

// Custom size: mine density follows board area. The three classic levels
// are the anchor points (12.3%, 15.6%, 20.6%); in between it is a straight
// line, and past Expert size it stays at Expert's density.
const ANCHORS = [[81, 10 / 81], [256, 40 / 256], [480, 99 / 480]];
function minesFor(w, h) {
	const a = w * h;
	let d;
	if (a <= ANCHORS[0][0]) d = ANCHORS[0][1];
	else if (a >= ANCHORS[2][0]) d = ANCHORS[2][1];
	else {
		const k = a <= ANCHORS[1][0] ? 0 : 1;
		const [a0, d0] = ANCHORS[k], [a1, d1] = ANCHORS[k + 1];
		d = d0 + (d1 - d0) * (a - a0) / (a1 - a0);
	}
	return Math.max(1, Math.min(a - 9, Math.round(a * d)));
}
function customLevel() {
	const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(+v) || lo));
	const w = clamp(document.getElementById("cw").value, 5, 50);
	const h = clamp(document.getElementById("ch").value, 5, 50);
	const mines = minesFor(w, h);
	document.getElementById("cm").textContent = `${mines} mines (${(100 * mines / (w * h)).toFixed(1)}%)`;
	return { w, h, mines, label: "Custom" };
}

const boardEl =document.getElementById("board");
const minesEl = document.getElementById("mines-left");
const timeEl = document.getElementById("time");
const faceEl = document.getElementById("face");
const stuckEl = document.getElementById("stuck");
const levelBtns = document.querySelectorAll("[data-level]");
const noGuessEl = document.getElementById("noguess");
const solveEl = document.getElementById("solve");
const infoEl = document.getElementById("info");

let G = null;
let cellEls = [];
let tick = null;
let waveSeq = 0; // order in which cells opened during the current action (for the ripple)

function newGame(levelKey) {
	const key = levelKey || (G && G.level) || "beginner";
	const lv = key === "custom" ? customLevel() : LEVELS[key];
	document.getElementById("custom").hidden = key !== "custom";
	const n = lv.w * lv.h;
	G = {
		level: levelKey || (G && G.level) || "beginner",
		w: lv.w, h: lv.h, mines: lv.mines, n,
		mine: new Uint8Array(n), num: new Int8Array(n),
		open: new Uint8Array(n), flag: new Uint8Array(n),
		wave: new Uint16Array(n),
		started: false, over: false, won: false, opened: 0,
		start: 0, elapsed: 0, boom: -1,
	};
	clearInterval(tick);
	stopSolve();
	infoEl.textContent = noGuessEl.checked ? "No-guess mode: the board is chosen after your first click." : "";
	levelBtns.forEach(b => b.classList.toggle("active", b.dataset.level === G.level));
	buildBoard();
	render();
}

function buildBoard() {
	boardEl.innerHTML = "";
	boardEl.style.gridTemplateColumns = `repeat(${G.w}, var(--cell))`;
	cellEls = [];
	for (let i = 0; i < G.n; i++) {
		const d = document.createElement("div");
		d.className = "cell";
		d.dataset.i = i;
		d.style.setProperty("--xy", (i % G.w) + ((i / G.w) | 0));
		boardEl.appendChild(d);
		cellEls.push(d);
	}
}

// First click is always safe, and so are its eight neighbours, so the
// opening click always opens an area.
function randomBoard(first) {
	G.mine.fill(0);
	const keep = new Set([first, ...Solver.neighbors(G.w, G.h, first)]);
	const pool = [];
	for (let i = 0; i < G.n; i++) if (!keep.has(i)) pool.push(i);
	for (let k = 0; k < G.mines; k++) {
		const r = k + Math.floor(Math.random() * (pool.length - k));
		[pool[k], pool[r]] = [pool[r], pool[k]];
		G.mine[pool[k]] = 1;
	}
	for (let i = 0; i < G.n; i++) {
		G.num[i] = Solver.neighbors(G.w, G.h, i).reduce((s, j) => s + G.mine[j], 0);
	}
}

// Play the board privately from the first click, using only logic.
// True if it clears without ever needing a guess.
function clearsByLogic(first) {
	const open = new Uint8Array(G.n);
	let opened = 0;
	const flood = i => {
		const stack = [i];
		while (stack.length) {
			const c = stack.pop();
			if (open[c]) continue;
			open[c] = 1;
			opened++;
			if (G.num[c] === 0) for (const j of Solver.neighbors(G.w, G.h, c)) if (!open[j]) stack.push(j);
		}
	};
	flood(first);
	while (opened < G.n - G.mines) {
		const r = Solver.analyze({ w: G.w, h: G.h, mines: G.mines, open, num: G.num });
		if (!r.complete || !r.safe.length) return false;
		r.safe.forEach(flood);
	}
	return true;
}

// No-guess mode: keep rolling boards until one clears by logic alone.
function placeMines(first) {
	const t0 = performance.now();
	let tries = 0;
	for (;;) {
		randomBoard(first);
		tries++;
		if (!noGuessEl.checked) { infoEl.textContent = ""; return; }
		if (clearsByLogic(first)) break;
		if (performance.now() - t0 > 4000) {
			infoEl.textContent = `No no-guess board found in ${tries} tries; this one may need a guess.`;
			return;
		}
	}
	const ms = Math.round(performance.now() - t0);
	infoEl.textContent = `No-guess board: found on try ${tries} (${ms} ms). Every cell can be worked out.`;
}

function startClock() {
	G.started = true;
	G.start = performance.now();
	tick = setInterval(() => {
		G.elapsed = Math.floor((performance.now() - G.start) / 1000);
		timeEl.textContent = String(Math.min(G.elapsed, 999)).padStart(3, "0");
	}, 250);
}

function reveal(i) {
	if (G.over || G.open[i] || G.flag[i]) return;
	if (!G.started) { placeMines(i); startClock(); }
	if (G.mine[i]) { lose(i); return; }
	const stack = [i];
	while (stack.length) {
		const c = stack.pop();
		if (G.open[c] || G.flag[c]) continue;
		G.open[c] = 1;
		G.opened++;
		G.wave[c] = waveSeq++;
		if (G.num[c] === 0) {
			for (const j of Solver.neighbors(G.w, G.h, c)) if (!G.open[j]) stack.push(j);
		}
	}
	if (G.opened === G.n - G.mines) win();
}

// Click a number whose flags are all placed: open the rest around it.
function chord(i) {
	if (G.over || !G.open[i] || G.num[i] === 0) return;
	const nb = Solver.neighbors(G.w, G.h, i);
	const flags = nb.reduce((s, j) => s + G.flag[j], 0);
	if (flags !== G.num[i]) return;
	for (const j of nb) if (!G.open[j] && !G.flag[j]) reveal(j);
}

function toggleFlag(i) {
	if (G.over || G.open[i]) return;
	G.flag[i] ^= 1;
}

function lose(i) {
	G.over = true;
	G.boom = i;
	clearInterval(tick);
}

function win() {
	G.over = true;
	G.won = true;
	clearInterval(tick);
	for (let i = 0; i < G.n; i++) if (G.mine[i]) G.flag[i] = 1;
}

function isStuck() {
	if (!G.started || G.over) return false;
	const r = Solver.analyze({ w: G.w, h: G.h, mines: G.mines, open: G.open, num: G.num });
	return r.complete && r.safe.length === 0;
}

function render() {
	for (let i = 0; i < G.n; i++) {
		const d = cellEls[i];
		let cls = "cell", txt = "";
		if (G.open[i]) {
			cls += " open";
			if (G.num[i]) { txt = G.num[i]; cls += " n" + G.num[i]; }
		} else if (G.over && !G.won && G.mine[i]) {
			cls += G.flag[i] ? " flag" : " open mine";
			if (i === G.boom) cls += " boom";
			txt = G.flag[i] ? "🚩" : "💣";
		} else if (G.flag[i]) {
			cls += " flag";
			txt = "🚩";
			if (G.over && !G.won) { cls += " wrong"; txt = "❌"; }
		}
		if (G.open[i] || (G.over && G.mine[i])) {
			let delay = Math.min(G.wave[i], 120) * 6;
			if (G.over && !G.won && G.mine[i] && G.boom >= 0) {
				const dx = (i % G.w) - (G.boom % G.w), dy = ((i / G.w) | 0) - ((G.boom / G.w) | 0);
				delay = Math.round(Math.hypot(dx, dy) * 35);
			}
			d.style.animationDelay = delay + "ms";
		}
		d.className = cls;
		d.textContent = txt;
	}
	boardEl.classList.toggle("won", G.won);
	boardEl.classList.toggle("lost", G.over && !G.won);
	const flags = G.flag.reduce((s, f) => s + f, 0);
	const left = G.mines - flags;
	minesEl.textContent = (left < 0 ? "-" : "") + String(Math.abs(left)).padStart(left < 0 ? 2 : 3, "0");
	if (!G.started) timeEl.textContent = "000";
	faceEl.textContent = G.won ? "😎" : G.over ? "😵" : "🙂";
	stuckEl.hidden = !isStuck();
}

// The game plays itself: flag every proven mine, open every proven safe
// cell, one round at a time, until it wins or has to guess.
let solving = null;
function stopSolve() {
	clearInterval(solving);
	solving = null;
	solveEl.classList.remove("running");
	solveEl.textContent = "Solve it ▶";
}
function solveStep() {
	if (G.over) { stopSolve(); return; }
	if (!G.started) {
		reveal(Math.floor(G.h / 2) * G.w + Math.floor(G.w / 2));
		render();
		return;
	}
	const r = Solver.analyze({ w: G.w, h: G.h, mines: G.mines, open: G.open, num: G.num });
	for (const i of r.mines) G.flag[i] = 1;
	if (!r.safe.length) {
		stopSolve();
		render();
		if (!G.over) infoEl.textContent = "Solver stopped: logic has run out. A human would have to guess.";
		return;
	}
	waveSeq = 0;
	for (const i of r.safe) { G.flag[i] = 0; reveal(i); }
	render();
	if (G.won) infoEl.textContent = "Solved by logic alone.";
}
solveEl.addEventListener("click", () => {
	if (solving) { stopSolve(); return; }
	if (G.over) newGame();
	solveEl.classList.add("running");
	solveEl.textContent = "Stop ■";
	solving = setInterval(solveStep, 150);
});
noGuessEl.addEventListener("change", () => newGame());
const modernEl = document.getElementById("modern");
const applyTheme = () => { document.body.classList.toggle("modern", modernEl.checked); localStorage.setItem("ms-modern", modernEl.checked ? "1" : "0"); };
modernEl.checked = localStorage.getItem("ms-modern") === "1";
modernEl.addEventListener("change", applyTheme);
applyTheme();
for (const id of ["cw", "ch"]) document.getElementById(id).addEventListener("change", () => newGame("custom"));

// Input: left click opens (or chords on a number), right click flags,
// long press flags on touch screens.
boardEl.addEventListener("contextmenu", e => e.preventDefault());
boardEl.addEventListener("mousedown", e => {
	const t = e.target.closest(".cell");
	if (!t || G.over) return;
	if (e.button === 0) faceEl.textContent = "😮";
});
boardEl.addEventListener("mouseup", e => {
	const t = e.target.closest(".cell");
	if (!t) { render(); return; }
	const i = +t.dataset.i;
	waveSeq = 0;
	if (solving) stopSolve();
	if (e.button === 2) toggleFlag(i);
	else if (e.button === 0 || e.button === 1) {
		if (G.open[i]) chord(i); else reveal(i);
	}
	render();
});

let pressTimer = null, pressFlagged = false;
boardEl.addEventListener("touchstart", e => {
	const t = e.target.closest(".cell");
	if (!t) return;
	pressFlagged = false;
	pressTimer = setTimeout(() => { pressFlagged = true; toggleFlag(+t.dataset.i); render(); }, 350);
}, { passive: true });
boardEl.addEventListener("touchend", e => {
	clearTimeout(pressTimer);
	if (pressFlagged) e.preventDefault();
});

faceEl.addEventListener("click", () => newGame());
levelBtns.forEach(b => b.addEventListener("click", () => newGame(b.dataset.level)));
document.addEventListener("keydown", e => { if (e.key === "F2" || e.key === "n") newGame(); });

newGame("beginner");
