"use strict";

(() => {
  const HUMAN = "X";
  const AI = "O";
  const isNative =
    Boolean(window.Capacitor?.isNativePlatform?.()) ||
    Boolean(window.ThreeInARowApp?.isNative?.()) ||
    new URLSearchParams(window.location.search).get("native") === "1";
  const WIN_LINES = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
  ];

  const state = {
    board: Array(9).fill(null),
    currentPlayer: HUMAN,
    mode: "ai",
    difficulty: "sharp",
    scores: { X: 0, O: 0, draws: 0 },
    round: 1,
    active: true,
    aiThinking: false,
    winner: null,
    winningLine: null,
    muted: false,
  };

  const dom = {
    board: document.getElementById("board"),
    status: document.getElementById("status"),
    statusRow: document.getElementById("statusRow"),
    turnBadge: document.getElementById("turnBadge"),
    turnLabel: document.getElementById("turnLabel"),
    roundLabel: document.getElementById("roundLabel"),
    newRound: document.getElementById("newRound"),
    difficultyWrap: document.getElementById("difficultyWrap"),
    scoreX: document.getElementById("scoreX"),
    scoreO: document.getElementById("scoreO"),
    scoreDraw: document.getElementById("scoreDraw"),
    scoreCardX: document.getElementById("scoreCardX"),
    scoreCardO: document.getElementById("scoreCardO"),
    scoreCardDraw: document.getElementById("scoreCardDraw"),
    scoreLabelX: document.getElementById("scoreLabelX"),
    scoreLabelO: document.getElementById("scoreLabelO"),
    modeButtons: Array.from(document.querySelectorAll(".mode-btn")),
    difficultyButtons: Array.from(document.querySelectorAll(".chip")),
    resetScores: document.getElementById("resetScores"),
    fullscreenBtn: document.getElementById("fullscreenBtn"),
    soundBtn: document.getElementById("soundBtn"),
  };

  let cells = [];
  let aiTimer = null;
  let fullscreenExitTimer = null;

  /* ---------- Sound ---------- */

  const sound = (() => {
    let context = null;

    function getContext() {
      if (state.muted) return null;
      try {
        if (!context) {
          const AudioContextClass = window.AudioContext || window.webkitAudioContext;
          if (!AudioContextClass) return null;
          context = new AudioContextClass();
        }
        if (context.state === "suspended") context.resume();
        return context;
      } catch {
        return null;
      }
    }

    function tone(frequency, delay, duration, type = "sine", volume = 0.05) {
      const audio = getContext();
      if (!audio) return;

      const start = audio.currentTime + delay;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();

      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.05);
    }

    return {
      place(mark) {
        tone(mark === HUMAN ? 523.25 : 392, 0, 0.14, "triangle", 0.045);
      },
      win() {
        [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
          tone(frequency, index * 0.085, 0.34, "sine", 0.055);
        });
      },
      draw() {
        tone(329.63, 0, 0.2, "sine", 0.04);
        tone(261.63, 0.16, 0.28, "sine", 0.035);
      },
      pop() {
        tone(880, 0, 0.07, "sine", 0.035);
      },
    };
  })();

  /* ---------- Haptics ---------- */

  function haptic(pattern) {
    if (state.muted) return;
    if (typeof navigator.vibrate !== "function") return;
    try {
      navigator.vibrate(pattern);
    } catch {
      // Vibration is best-effort; never block a move on it.
    }
  }

  /* ---------- Fullscreen ---------- */

  function getFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function updateFullscreenButton() {
    const isFullscreen = Boolean(getFullscreenElement());
    const label = isFullscreen ? "Exit fullscreen" : "Enter fullscreen";
    dom.fullscreenBtn.setAttribute("aria-pressed", String(isFullscreen));
    dom.fullscreenBtn.setAttribute("aria-label", label);
    dom.fullscreenBtn.title = label;
  }

  async function enterFullscreen(element) {
    const request = element.requestFullscreen || element.webkitRequestFullscreen;
    if (!request) throw new Error("Fullscreen is not supported");
    return request.call(element, { navigationUI: "hide" });
  }

  async function leaveFullscreen() {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (!exit) return;
    return exit.call(document);
  }

  async function toggleFullscreen() {
    clearTimeout(fullscreenExitTimer);
    fullscreenExitTimer = null;

    try {
      if (getFullscreenElement()) {
        await leaveFullscreen();
      } else {
        await enterFullscreen(document.documentElement);
      }
    } catch {
      // Fullscreen may be blocked by the browser; keep the game playable.
    }

    updateFullscreenButton();
  }

  function scheduleFullscreenExit() {
    clearTimeout(fullscreenExitTimer);

    if (!getFullscreenElement()) {
      fullscreenExitTimer = null;
      return;
    }

    fullscreenExitTimer = setTimeout(() => {
      fullscreenExitTimer = null;
      if (!getFullscreenElement()) return;
      Promise.resolve(leaveFullscreen())
        .catch(() => {})
        .finally(updateFullscreenButton);
    }, 2000);
  }

  function handleFullscreenChange() {
    updateFullscreenButton();
    if (!getFullscreenElement()) {
      clearTimeout(fullscreenExitTimer);
      fullscreenExitTimer = null;
    }
  }

  document.addEventListener("fullscreenchange", handleFullscreenChange);
  document.addEventListener("webkitfullscreenchange", handleFullscreenChange);

  if (!document.documentElement.requestFullscreen && !document.documentElement.webkitRequestFullscreen) {
    dom.fullscreenBtn.hidden = true;
  }

  /* ---------- Confetti ---------- */

  const canvas = document.getElementById("confetti");
  const canvasContext = canvas.getContext("2d");
  let particles = [];
  let confettiFrame = null;

  function sizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    canvasContext.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function burstConfetti() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    sizeCanvas();
    const rect = dom.board.getBoundingClientRect();
    const originX = rect.left + rect.width / 2;
    const originY = rect.top + rect.height / 2;
    const colors = ["#3ce8ff", "#ff7ab6", "#8b5cf6", "#fbbf24", "#34d399", "#ffffff"];

    if (confettiFrame !== null) cancelAnimationFrame(confettiFrame);
    particles = [];

    for (let index = 0; index < 100; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 3.5 + Math.random() * 11;
      particles.push({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 3,
        width: 4 + Math.random() * 6,
        height: 6 + Math.random() * 8,
        color: colors[index % colors.length],
        rotation: Math.random() * Math.PI,
        spin: (Math.random() - 0.5) * 0.34,
        life: 1,
        decay: 0.008 + Math.random() * 0.01,
      });
    }

    confettiFrame = requestAnimationFrame(tickConfetti);
  }

  function tickConfetti() {
    canvasContext.clearRect(0, 0, window.innerWidth, window.innerHeight);

    for (const particle of particles) {
      particle.vy += 0.16;
      particle.vx *= 0.992;
      particle.vy *= 0.992;
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.rotation += particle.spin;
      particle.life -= particle.decay;

      canvasContext.save();
      canvasContext.globalAlpha = Math.max(particle.life, 0);
      canvasContext.translate(particle.x, particle.y);
      canvasContext.rotate(particle.rotation);
      canvasContext.fillStyle = particle.color;
      canvasContext.fillRect(-particle.width / 2, -particle.height / 2, particle.width, particle.height);
      canvasContext.restore();
    }

    particles = particles.filter((particle) => particle.life > 0 && particle.y < window.innerHeight + 60);

    if (particles.length > 0) {
      confettiFrame = requestAnimationFrame(tickConfetti);
    } else {
      confettiFrame = null;
      canvasContext.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }

  window.addEventListener("resize", () => {
    if (particles.length > 0) sizeCanvas();
  });

  /* ---------- Rendering ---------- */

  function markSvg(mark) {
    if (mark === HUMAN) {
      return `<svg class="mark" viewBox="0 0 100 100" aria-hidden="true">
        <line class="stroke line-1" pathLength="1" x1="27" y1="27" x2="73" y2="73" />
        <line class="stroke line-2" pathLength="1" x1="73" y1="27" x2="27" y2="73" />
      </svg>`;
    }

    return `<svg class="mark" viewBox="0 0 100 100" aria-hidden="true">
      <circle class="stroke" pathLength="1" cx="50" cy="50" r="26" />
    </svg>`;
  }

  function createBoard() {
    cells = [];
    dom.board.innerHTML = "";

    for (let index = 0; index < 9; index += 1) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "cell";
      cell.dataset.index = String(index);
      cell.addEventListener("click", () => handleCellClick(index));
      dom.board.appendChild(cell);
      cells.push(cell);
    }
  }

  function render() {
    const locked =
      !state.active ||
      state.aiThinking ||
      (state.mode === "ai" && state.currentPlayer === AI);

    cells.forEach((cell, index) => {
      const value = state.board[index] || "";

      if (cell.dataset.value !== value) {
        cell.innerHTML = value ? markSvg(value) : "";
        cell.dataset.value = value;
      }

      cell.classList.toggle("filled", Boolean(value));
      cell.classList.toggle("x", value === HUMAN);
      cell.classList.toggle("o", value === AI);
      cell.classList.toggle("win", Boolean(state.winningLine && state.winningLine.includes(index)));
      cell.disabled = Boolean(value) || locked;

      const row = Math.floor(index / 3) + 1;
      const column = (index % 3) + 1;
      cell.setAttribute("aria-label", `Row ${row}, column ${column}: ${value || "empty"}`);
    });

    const canHover = state.active && !state.aiThinking;
    dom.board.classList.toggle("turn-x", canHover && state.currentPlayer === HUMAN);
    dom.board.classList.toggle(
      "turn-o",
      canHover && state.mode === "pvp" && state.currentPlayer === AI
    );

    updateScoreHighlight();
  }

  function setBadge(mark) {
    const badgeClass = mark === "draw" ? "draw" : mark.toLowerCase();
    dom.turnBadge.className = `turn-badge ${badgeClass}`;
    dom.turnBadge.textContent = mark === "draw" ? "\u2013" : mark;
  }

  function updateStatus() {
    const thinking = state.active && state.aiThinking;
    dom.statusRow.classList.toggle("thinking", thinking);

    if (!state.active) {
      dom.turnLabel.textContent = "Round over";

      if (state.winner) {
        const isHumanWin = state.winner === HUMAN;
        if (state.mode === "ai") {
          dom.status.textContent = isHumanWin ? "You win!" : "Computer wins!";
        } else {
          dom.status.textContent = `Player ${state.winner} wins!`;
        }
        setBadge(state.winner);
      } else {
        dom.status.textContent = "It's a draw";
        setBadge("draw");
      }
      return;
    }

    dom.turnLabel.textContent = "Current turn";

    if (state.mode === "ai") {
      if (thinking || state.currentPlayer === AI) {
        setBadge(AI);
        dom.status.textContent = "Computer is thinking";
      } else {
        setBadge(HUMAN);
        dom.status.textContent = "Your turn";
      }
      return;
    }

    setBadge(state.currentPlayer);
    dom.status.textContent = `Player ${state.currentPlayer}'s turn`;
  }

  function updateScoreHighlight() {
    const activeMark = state.active ? state.currentPlayer : null;
    dom.scoreCardX.classList.toggle("active", activeMark === HUMAN);
    dom.scoreCardO.classList.toggle("active", activeMark === AI);
  }

  function paintScores() {
    dom.scoreX.textContent = String(state.scores.X);
    dom.scoreO.textContent = String(state.scores.O);
    dom.scoreDraw.textContent = String(state.scores.draws);
  }

  function bumpScoreCard(mark) {
    const card =
      mark === HUMAN ? dom.scoreCardX : mark === AI ? dom.scoreCardO : dom.scoreCardDraw;

    card.classList.remove("bump");
    void card.offsetWidth;
    card.classList.add("bump");
  }

  function updateScoreLabels() {
    const versusComputer = state.mode === "ai";
    dom.scoreLabelX.textContent = versusComputer ? "You" : "Player X";
    dom.scoreLabelO.textContent = versusComputer ? "Computer" : "Player O";
  }

  function updateModeUi() {
    dom.modeButtons.forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.mode === state.mode));
    });

    dom.difficultyButtons.forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.diff === state.difficulty));
    });

    dom.difficultyWrap.hidden = state.mode !== "ai";
    updateScoreLabels();
  }

  function updateRoundLabel() {
    dom.roundLabel.textContent = `Round ${state.round}`;
  }

  /* ---------- Game flow ---------- */

  function getWinner(board) {
    for (const line of WIN_LINES) {
      const [a, b, c] = line;
      if (board[a] && board[a] === board[b] && board[a] === board[c]) {
        return { winner: board[a], line };
      }
    }
    return null;
  }

  function getResult(board) {
    const win = getWinner(board);
    if (win) return win;
    if (board.every(Boolean)) return { winner: null, line: null };
    return null;
  }

  function startRound(options = {}) {
    const { increment = false, focus = false } = options;

    if (increment) state.round += 1;
    clearTimeout(aiTimer);
    clearTimeout(fullscreenExitTimer);
    fullscreenExitTimer = null;

    state.board = Array(9).fill(null);
    state.currentPlayer = HUMAN;
    state.active = true;
    state.aiThinking = false;
    state.winner = null;
    state.winningLine = null;

    dom.newRound.classList.remove("attention");
    updateRoundLabel();
    render();
    updateStatus();

    if (focus) {
      cells[0].focus({ preventScroll: true });
    }
  }

  function handleCellClick(index) {
    if (!state.active || state.aiThinking) return;
    if (state.board[index]) return;
    if (state.mode === "ai" && state.currentPlayer !== HUMAN) return;

    playMove(index);
  }

  function playMove(index) {
    if (!state.active || state.board[index]) return;

    const mark = state.currentPlayer;
    state.board[index] = mark;
    sound.place(mark);
    haptic(9);

    const result = getResult(state.board);
    if (result) {
      endRound(result);
      return;
    }

    state.currentPlayer = mark === HUMAN ? AI : HUMAN;

    if (state.mode === "ai" && state.currentPlayer === AI) {
      state.aiThinking = true;
      render();
      updateStatus();
      aiTimer = setTimeout(runAiTurn, 520 + Math.random() * 280);
    } else {
      render();
      updateStatus();
    }
  }

  function endRound(result) {
    clearTimeout(aiTimer);
    state.active = false;
    state.aiThinking = false;
    state.winner = result.winner;
    state.winningLine = result.line;

    if (state.winner) {
      state.scores[state.winner] += 1;
      bumpScoreCard(state.winner);
    } else {
      state.scores.draws += 1;
      bumpScoreCard("draw");
    }

    paintScores();
    render();
    updateStatus();
    dom.newRound.classList.add("attention");

    if (state.winner) {
      sound.win();
      haptic([0, 24, 34, 24]);
      burstConfetti();
    } else {
      sound.draw();
      haptic(16);
    }

    scheduleFullscreenExit();
  }

  function runAiTurn() {
    if (!state.active || state.mode !== "ai" || state.currentPlayer !== AI) return;

    const move = chooseAiMove();
    state.aiThinking = false;

    if (move === null) {
      const result = getResult(state.board);
      if (result) endRound(result);
      return;
    }

    playMove(move);
  }

  /* ---------- Computer player ---------- */

  function chooseAiMove() {
    const empty = state.board
      .map((value, index) => (value ? null : index))
      .filter((index) => index !== null);

    if (empty.length === 0) return null;

    if (state.difficulty === "chill") {
      return empty[Math.floor(Math.random() * empty.length)];
    }

    if (state.difficulty === "sharp" && Math.random() < 0.3) {
      return empty[Math.floor(Math.random() * empty.length)];
    }

    let bestScore = -Infinity;
    let bestMoves = [];

    for (const index of empty) {
      state.board[index] = AI;
      const score = minimax(state.board, false, 1);
      state.board[index] = null;

      if (score > bestScore) {
        bestScore = score;
        bestMoves = [index];
      } else if (score === bestScore) {
        bestMoves.push(index);
      }
    }

    return bestMoves[Math.floor(Math.random() * bestMoves.length)];
  }

  function minimax(board, isMaximizing, depth) {
    const result = getWinner(board);

    if (result) {
      return result.winner === AI ? 10 - depth : depth - 10;
    }
    if (board.every(Boolean)) return 0;

    let best = isMaximizing ? -Infinity : Infinity;

    for (let index = 0; index < 9; index += 1) {
      if (board[index]) continue;

      board[index] = isMaximizing ? AI : HUMAN;
      const score = minimax(board, !isMaximizing, depth + 1);
      board[index] = null;

      best = isMaximizing ? Math.max(best, score) : Math.min(best, score);
    }

    return best;
  }

  /* ---------- Controls ---------- */

  dom.newRound.addEventListener("click", () => {
    sound.pop();
    haptic(7);
    startRound({ increment: true, focus: true });
  });

  dom.resetScores.addEventListener("click", () => {
    sound.pop();
    haptic(11);
    state.scores = { X: 0, O: 0, draws: 0 };
    state.round = 1;
    paintScores();
    startRound();
  });

  dom.modeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const mode = button.dataset.mode;
      if (mode === state.mode) return;

      sound.pop();
      haptic(8);
      state.mode = mode;
      state.scores = { X: 0, O: 0, draws: 0 };
      state.round = 1;
      paintScores();
      updateModeUi();
      startRound();
    });
  });

  dom.difficultyButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const difficulty = button.dataset.diff;
      if (difficulty === state.difficulty) return;

      state.difficulty = difficulty;
      sound.pop();
      haptic(6);
      updateModeUi();
    });
  });

  dom.fullscreenBtn.addEventListener("click", toggleFullscreen);

  dom.soundBtn.addEventListener("click", () => {
    state.muted = !state.muted;
    dom.soundBtn.setAttribute("aria-pressed", String(!state.muted));
    const label = state.muted ? "Unmute sound" : "Mute sound";
    dom.soundBtn.setAttribute("aria-label", label);
    dom.soundBtn.title = label;
    if (!state.muted) {
      sound.pop();
      haptic(8);
    }
  });

  dom.board.addEventListener("keydown", (event) => {
    const directions = {
      ArrowRight: [0, 1],
      ArrowLeft: [0, -1],
      ArrowDown: [1, 0],
      ArrowUp: [-1, 0],
    };
    const direction = directions[event.key];
    if (!direction) return;

    const current = cells.indexOf(document.activeElement);
    if (current === -1) return;

    event.preventDefault();
    let row = Math.floor(current / 3);
    let column = current % 3;

    for (let step = 0; step < 3; step += 1) {
      row = (row + direction[0] + 3) % 3;
      column = (column + direction[1] + 3) % 3;
      const target = cells[row * 3 + column];

      if (!target.disabled) {
        target.focus();
        return;
      }
    }
  });

  /* ---------- Init ---------- */

  // The app already runs fullscreen inside its native shell.
  if (isNative) {
    dom.fullscreenBtn.hidden = true;
  }

  createBoard();
  updateModeUi();
  updateFullscreenButton();
  paintScores();
  startRound();

  if ("serviceWorker" in navigator && !isNative && /^https?:$/.test(window.location.protocol)) {
    window.addEventListener(
      "load",
      () => {
        navigator.serviceWorker.register("sw.js").catch(() => {});
      },
      { once: true }
    );
  }
})();
