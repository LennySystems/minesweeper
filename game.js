"use strict";

const LEVELS = {
	beginner:     { w: 9,  h: 9,  mines: 10, label: "Beginner" },
	intermediate: { w: 16, h: 16, mines: 40, label: "Intermediate" },
	expert:       { w: 30, h: 16, mines: 99, label: "Expert" },
};

const boardEl = document.getElementById("board");
const minesEl = document.getElementById("mines-left");
const timeEl = document.getElementById("time");
const faceEl = document.getElementById("face");
const stuckEl = document.getElementById("stuck");
const levelBtns = document.querySelectorAll("[data-level]");

let G = null;
let cellEls = [];
let tick = null;

function newGame(levelKey) {
	const lv = LEVELS[levelKey || (G && G.level) || "beginner"];
	const n = lv.w * lv.h;
	G = {
		level: levelKey || (G && G.level) || "beginner",
		w: lv.w, h: lv.h, mines: lv.mines, n,
		mine: new Uint8Array(n), num: new Int8Array(n),
		open: new Uint8Array(n), flag: new Uint8Array(n),
		started: false, over: false, won: false, opened: 0,
		start: 0, elapsed: 0, boom: -1,
	};
	clearInterval(tick);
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
		boardEl.appendChild(d);
		cellEls.push(d);
	}
}

// First click is always safe, and so are its eight neighbours, so the
// opening click always opens an area.
function placeMines(first) {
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
		d.className = cls;
		d.textContent = txt;
	}
	const flags = G.flag.reduce((s, f) => s + f, 0);
	const left = G.mines - flags;
	minesEl.textContent = (left < 0 ? "-" : "") + String(Math.abs(left)).padStart(left < 0 ? 2 : 3, "0");
	if (!G.started) timeEl.textContent = "000";
	faceEl.textContent = G.won ? "😎" : G.over ? "😵" : "🙂";
	stuckEl.hidden = !isStuck();
}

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
