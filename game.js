/*
App design (mouse-only cue control)
This snooker game uses a mouse-based cue because it matches how players think about a real cue: point, pull back, release. Keeping it mouse-only also reduces input complexity and avoids key conflicts with mode buttons, which improves usability and makes the control scheme easy to learn quickly.

How it works:
1) Aim: when the table is at rest, clicking and dragging starts an “aim line” from the cue ball toward the mouse. The direction of the shot is the opposite of the drag direction (you pull the cue back from the ball).
2) Power: while dragging, the pull distance is clamped to a maximum range. That distance is mapped to a 0–1 power value. A longer pull equals a stronger strike, so the user gets a natural “slingshot” feel while still being controlled and predictable.
3) Shoot: on mouse release, a single impulse is applied to the cue ball along the computed direction using the current power. The shot is locked until balls stop moving, preventing unrealistic mid-shot steering and keeping gameplay consistent.
4) Cue ball in hand: if the cue ball is potted, the game switches to “placing cue” mode. The player clicks inside the D to re-spot the cue ball. A follow-preview is shown while moving the mouse, and placement is clamped to the D zone so the rule is enforced by design rather than by warning messages.

Extensions (unique ideas)
• Pocket “sink” animation: instead of instantly deleting a potted ball, the ball smoothly shrinks and slides into the pocket centre. This gives clear visual confirmation of a pot and feels closer to real table behaviour.
• Trail system: moving balls leave short, fading motion trails. Trails are only recorded above a minimum speed so stationary jitter does not create scribbles.
• “Nice shot!!” celebration: potting a non-cue ball triggers a brief screen-wide fireworks burst plus a centered banner. It layers on top of the physics without affecting gameplay, creating a rewarding feedback loop.
• Scratch feedback: potting the cue ball triggers a small table shake  to communicate the foul instantly, without extra UI clutter.
*/

(() => {
  "use strict";

  if (!window.Matter) {
    console.error("Matter.js not found. Load matter.min.js before game.js");
    return;
  }

  const { Engine, World, Bodies, Body, Events, Composite } = Matter;

  const canvas = document.getElementById("game");
  if (!canvas) {
    console.error("Canvas #game not found.");
    return;
  }
  const ctx = canvas.getContext("2d");

  const statusEl = document.getElementById("status");
  const resetBtn = document.getElementById("resetBtn");
  const toastEl = document.getElementById("toast");

  // Keyboard help UI (optional)
  const kbHelpEl = document.getElementById("kbHelp");
  const kbHelpCloseEl = document.getElementById("kbHelpClose");
  const kbHelpStatusEl = document.getElementById("kbHelpStatus");

  const W = canvas.width;
  const H = canvas.height;

  const OUTER_MARGIN = 120;

  const maxLen = W - OUTER_MARGIN * 2;
  const maxWid = H - OUTER_MARGIN * 2;

  const tableLen = Math.min(maxLen, maxWid * 2);
  const tableWid = tableLen / 2;

  const felt = {
    w: tableLen,
    h: tableWid,
    x: (W - tableLen) / 2,
    y: (H - tableWid) / 2,
  };

  const ballD = tableWid / 36;
  const ballR = ballD / 2;

  const pocketR = (1.5 * ballD) / 2;

  const table = {
    margin: OUTER_MARGIN,
    rail: ballD * 1.4,
    cushion: ballD * 1.0,
    pocketR: pocketR,
    ballR: ballR,
  };

  const baulkX = felt.x + felt.w * 0.25;
  const dRadius = tableWid * 0.16;

  const engine = Engine.create();
  engine.world.gravity.x = 0;
  engine.world.gravity.y = 0;
  engine.world.gravity.scale = 0;

  const world = engine.world;

  // physics: unchanged
  const BALL_RESTITUTION = 0.92;
  const BALL_FRICTION = 0.01;
  const BALL_FRICTION_AIR = 0.018;
  const CUSHION_RESTITUTION = 0.96;

  const state = {
    balls: [],
    pockets: [],
    cushions: [],
    cueBall: null,

    redBodies: [],
    colorBalls: {},
    colorSpots: {},
    pendingRespots: new Set(),

    mouse: { x: 0, y: 0 },
    dragging: false,
    dragStart: null,
    strikeAnchor: null,
    pendingForce: null,

    placingCue: true,
    cueFollow: false,

    cueStrike: {
      active: false,
      start: 0,
      duration: 140,
      pull: 0,
      ux: 0,
      uy: 0,
    },

    shot: {
      active: false,
      expectedFirst: "red",
      firstContact: null,
      foul: false,
    },

    rules: {
      fouls: true,
      respotColors: true,
      cueRequiresD: true,
      cueAutoRespawn: false,
    },

    // Keyboard cue control
    kb: {
      enabled: false,
      angle: 0,
      radius: 260,
      left: false,
      right: false,
      fine: false,
      charging: false,
      pull: 0,
      maxPull: 240,
      powerDir: 1,
    },

    // Small camera shake 
    shake: {
      until: 0,
      mag: 0,
      x: 0,
      y: 0,
    },

    // Cue impact flash 
    cueImpact: {
      until: 0,
      x: 0,
      y: 0,
      ux: 0,
      uy: 0,
      parts: [],
    },
  };



  function startShake(mag, ms) {
    state.shake.mag = Math.max(0, mag || 0);
    state.shake.until = performance.now() + (ms || 0);
  }

  function updateShake() {
    const now = performance.now();
    if (now < state.shake.until && state.shake.mag > 0) {
      const remaining = state.shake.until - now;
      const frac = Math.max(0, Math.min(1, remaining / 260)); // 0..1
      const m = state.shake.mag * frac;
      state.shake.x = (Math.random() * 2 - 1) * m;
      state.shake.y = (Math.random() * 2 - 1) * m;
    } else {
      state.shake.x = 0;
      state.shake.y = 0;
    }
  }


  // Cue impact flash (extension)

  function triggerCueImpact(x, y, ux, uy) {
    const now = performance.now();
    state.cueImpact.until = now + 180; // short, snappy
    state.cueImpact.x = x;
    state.cueImpact.y = y;

    // Keep a stable direction so it doesn't flicker
    const n = Math.hypot(ux || 0, uy || 0) || 1;
    state.cueImpact.ux = (ux || 0) / n;
    state.cueImpact.uy = (uy || 0) / n;

    // Small spray in the strike direction
    state.cueImpact.parts.length = 0;
    const count = 14;
    for (let i = 0; i < count; i++) {
      const jitter = (Math.random() * 2 - 1) * 0.55;
      const ax = state.cueImpact.ux + (-state.cueImpact.uy) * jitter;
      const ay = state.cueImpact.uy + (state.cueImpact.ux) * jitter;
      const sp = 2.2 + Math.random() * 2.8;
      state.cueImpact.parts.push({
        x,
        y,
        vx: ax * sp,
        vy: ay * sp,
        life: 1,
      });
    }
  }

  function updateCueImpact() {
    const now = performance.now();
    if (now > state.cueImpact.until) return;

    for (const p of state.cueImpact.parts) {
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.92;
      p.vy *= 0.92;
      p.life *= 0.84;
    }
  }

  function drawCueImpact() {
    const now = performance.now();
    const end = state.cueImpact.until;
    if (now >= end) return;

    const t = 1 - (end - now) / 180; // 0..1
    const cx = state.cueImpact.x;
    const cy = state.cueImpact.y;
    const rBase = table.ballR;

    ctx.save();

    // Ring pulse
    ctx.globalAlpha = 0.55 * (1 - t);
    ctx.strokeStyle = "rgba(255,255,255,.9)";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(cx, cy, rBase * (1.1 + 2.2 * t), 0, Math.PI * 2);
    ctx.stroke();

    // Quick "tick" in the strike direction
    const ux = state.cueImpact.ux;
    const uy = state.cueImpact.uy;
    ctx.globalAlpha = 0.75 * (1 - t);
    ctx.strokeStyle = "rgba(230,230,230,.95)";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx - ux * (rBase * 0.4), cy - uy * (rBase * 0.4));
    ctx.lineTo(cx + ux * (rBase * 1.6), cy + uy * (rBase * 1.6));
    ctx.stroke();

    // Mini sparkles
    for (const p of state.cueImpact.parts) {
      if (p.life < 0.05) continue;
      ctx.globalAlpha = 0.45 * p.life;
      ctx.fillStyle = "rgba(255,255,255,.95)";
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.6 + 1.2 * p.life, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  // Ball trails (extension): short motion trails for all balls

  const TRAIL = {
    max: 14,
    minSpeed: 0.25, // ignore near-stationary jitter
  };

  function updateTrails() {
    for (const b of state.balls) {
      if (!b || b.sinking || !b.body) continue;
      if (!b.trail) b.trail = [];

      const v = b.body.velocity || { x: 0, y: 0 };
      const sp = Math.hypot(v.x, v.y);
      if (sp < TRAIL.minSpeed) {
        // Fade naturally by slowly draining old points
        if (b.trail.length) b.trail.shift();
        continue;
      }

      b.trail.push({ x: b.body.position.x, y: b.body.position.y });
      if (b.trail.length > TRAIL.max) b.trail.splice(0, b.trail.length - TRAIL.max);
    }
  }

  function drawTrails() {
    ctx.save();
    // Draw behind balls, so keep it subtle.
    for (const b of state.balls) {
      if (!b || !b.trail || b.trail.length < 2) continue;

      // If the ball has no body (sinking stage), keep the old trail as-is.
      const pts = b.trail;
      const n = pts.length;
      const r0 = (b.r || table.ballR) * 0.9;

      for (let i = 0; i < n; i++) {
        const t = i / (n - 1 || 1); 
        const a = 0.22 * t; // newest slightly stronger
        const rr = r0 * (0.55 + 0.45 * t);
        ctx.globalAlpha = a;
        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.arc(pts[i].x, pts[i].y, rr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }


  // Celebration particles (extension): small confetti burst on pot
  const celebration = {
    parts: [],
    maxParts: 750,
    bannerUntil: 0,
    bannerText: "Nice shot!!",
  };

  function rand(a, b) { return a + Math.random() * (b - a); }

  function spawnCelebration(x, y, palette) {
    // Keep it lightweight
    const n = 28;
    const cols = palette && palette.length ? palette : ["#ffffff", "#ffd54a", "#3ddc6f", "#41b3ff", "#ff6b6b", "#d81f2a"];

    for (let i = 0; i < n; i++) {
      const ang = rand(-Math.PI, Math.PI);
      const spd = rand(2.2, 5.2);
      celebration.parts.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - rand(2.0, 4.0),
        g: rand(0.09, 0.14),
        life: rand(26, 42), // frames
        r: rand(2.0, 4.8),
        c: cols[(Math.random() * cols.length) | 0],
      });
    }

    // Trim oldest
    if (celebration.parts.length > celebration.maxParts) {
      celebration.parts.splice(0, celebration.parts.length - celebration.maxParts);
    }
  }

  // Bigger, longer fireworks burst (screen-wide)
  function spawnFirework(x, y, palette) {
    const n = 70;
    const cols = palette && palette.length ? palette : ["#ffffff", "#ffd54a", "#3ddc6f", "#41b3ff", "#ff6b6b", "#d81f2a"];

    for (let i = 0; i < n; i++) {
      const ang = rand(-Math.PI, Math.PI);
      const spd = rand(4.0, 9.2);
      celebration.parts.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - rand(3.0, 6.0),
        g: rand(0.08, 0.12),
        life: rand(60, 95),
        r: rand(2.8, 6.5),
        c: cols[(Math.random() * cols.length) | 0],
      });
    }

    // Trim oldest
    if (celebration.parts.length > celebration.maxParts) {
      celebration.parts.splice(0, celebration.parts.length - celebration.maxParts);
    }
  }

  function triggerNiceShot(palette) {
    const now = performance.now();
    celebration.bannerUntil = now + 1700; // ~1.7s

    // Fireworks across the screen (top half)
    const bursts = 6;
    for (let i = 0; i < bursts; i++) {
      const fx = rand(40, W - 40);
      const fy = rand(40, H * 0.45);
      spawnFirework(fx, fy, palette);
    }
  }

  function updateCelebration() {
    for (let i = celebration.parts.length - 1; i >= 0; i--) {
      const p = celebration.parts[i];
      p.life -= 1;
      p.vy += p.g;
      p.x += p.vx;
      p.y += p.vy;

      // Slight air drag
      p.vx *= 0.985;
      p.vy *= 0.985;

      if (p.life <= 0) celebration.parts.splice(i, 1);
    }
  }

  function drawCelebration() {
    if (celebration.parts.length) {
      ctx.save();
      for (const p of celebration.parts) {
        const a = Math.max(0, Math.min(1, p.life / 30));
        ctx.globalAlpha = a;
        ctx.fillStyle = p.c;

        // Tiny "confetti pill"
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.r * 1.2, p.r * 0.8, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Center banner text
    if (performance.now() < celebration.bannerUntil) {
      const t = clamp((celebration.bannerUntil - performance.now()) / 1700, 0, 1);
      const a = 1 - Math.pow(t, 3);
      ctx.save();
      ctx.globalAlpha = clamp(1 - t * 0.15, 0, 1);
      ctx.font = "900 54px system-ui, -apple-system, Segoe UI, Roboto, Arial";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(0,0,0,0.6)";
      ctx.shadowBlur = 18;
      ctx.fillStyle = "#ffffff";
      ctx.fillText(celebration.bannerText, W / 2, H / 2 - 40 * (1 - a));
      ctx.restore();
    }
  }

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function dist(ax, ay, bx, by) { return Math.hypot(ax - bx, ay - by); }
  function setStatus(msg) { if (statusEl) statusEl.textContent = msg; }

  function showToast(msg, opts = {}) {
    if (!toastEl) return;
    const timeout = (opts.timeout === undefined) ? 1200 : opts.timeout;

    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(showToast._t);

    if (!timeout) return;
    showToast._t = setTimeout(() => toastEl.classList.remove("show"), timeout);
  }

  function hideToast() {
    if (!toastEl) return;
    clearTimeout(showToast._t);
    toastEl.classList.remove("show");
  }

  function kbHelpSetVisible(on) {
    if (!kbHelpEl) return;
    kbHelpEl.classList.toggle("hidden", !on);
  }

  function kbHelpUpdateStatus() {
    if (!kbHelpStatusEl) return;
    kbHelpStatusEl.innerHTML = `Keyboard aim: <b>${state.kb.enabled ? "ON" : "OFF"}</b>`;
  }

  function kbHelpToggle() {
    if (!kbHelpEl) return;
    const nowHidden = !kbHelpEl.classList.contains("hidden") ? false : true;
    // If hidden -> show, else hide
    kbHelpSetVisible(nowHidden);
  }

  function setKbEnabled(on) {
    state.kb.enabled = !!on;
    state.kb.charging = false;
    state.kb.pull = 0;
    kbHelpUpdateStatus();
    showToast(state.kb.enabled ? "Keyboard aim ON (arrows + space)" : "Keyboard aim OFF (mouse)");
  }

  function resetBallGroups() {
    state.redBodies = [];
    state.colorBalls = {};
    state.colorSpots = {};
    state.pendingRespots = new Set();
  }

  function dCenterY() { return felt.y + felt.h / 2; }

  function inDZone(x, y) {
    if (x < felt.x || x > felt.x + felt.w || y < felt.y || y > felt.y + felt.h) return false;
    if (x > baulkX) return false;
    const dx = x - baulkX;
    const dy = y - dCenterY();
    return (dx * dx + dy * dy) <= (dRadius * dRadius);
  }

  function clampToD(x, y) {
    x = clamp(x, felt.x + table.ballR, felt.x + felt.w - table.ballR);
    y = clamp(y, felt.y + table.ballR, felt.y + felt.h - table.ballR);

    if (x > baulkX - table.ballR) x = baulkX - table.ballR;

    const cx = baulkX;
    const cy = dCenterY();
    let dx = x - cx;
    let dy = y - cy;

    const maxR = dRadius - table.ballR;
    const d = Math.hypot(dx, dy) || 1;

    if (d > maxR) {
      dx = (dx / d) * maxR;
      dy = (dy / d) * maxR;
      x = cx + dx;
      y = cy + dy;
    }
    return { x, y };
  }

  function tableAtRest() {
    for (const b of state.balls) {
      if (!b.body) continue; // ignore pocket-sink animations
      const v = b.body.velocity;
      if (Math.hypot(v.x, v.y) > 0.12) return false;
    }
    return true;
  }

  function redsRemaining() {
    return state.balls.some(b => b.body && b.body.label === "red");
  }

  function buildTable() {
    Composite.clear(world, false);
    state.balls = [];
    state.pockets = [];
    state.cushions = [];
    state.cueBall = null;

    resetBallGroups();

    state.dragging = false;
    state.dragStart = null;
    state.strikeAnchor = null;
    state.pendingForce = null;
    state.cueStrike.active = false;

    state.placingCue = true;
    state.cueFollow = false;

    const leftX = felt.x;
    const rightX = felt.x + felt.w;
    const topY = felt.y;
    const botY = felt.y + felt.h;

    const pr = table.pocketR;
    const pocketPositions = [
      { x: leftX, y: topY },
      { x: (leftX + rightX) / 2, y: topY },
      { x: rightX, y: topY },
      { x: leftX, y: botY },
      { x: (leftX + rightX) / 2, y: botY },
      { x: rightX, y: botY },
    ];

    for (const p of pocketPositions) {
      const pocket = Bodies.circle(p.x, p.y, pr, {
        isStatic: true,
        isSensor: true,
        label: "pocket",
      });
      state.pockets.push(pocket);
    }
    World.add(world, state.pockets);

    const cushionT = table.cushion;
    const cut = table.pocketR + table.ballR * 1.2 + table.cushion;

    function addCushion(x, y, w, h) {
      const c = Bodies.rectangle(x, y, w, h, { isStatic: true, label: "cushion" });
      c.restitution = CUSHION_RESTITUTION;
      c.friction = 0.0;
      c.frictionStatic = 0.0;
      state.cushions.push(c);
      World.add(world, c);
    }

    function addH(x1, x2, y) {
      const w = x2 - x1;
      if (w <= 0) return;
      addCushion((x1 + x2) / 2, y, w, cushionT);
    }
    function addV(y1, y2, x) {
      const h = y2 - y1;
      if (h <= 0) return;
      addCushion(x, (y1 + y2) / 2, cushionT, h);
    }

    const midX = (leftX + rightX) / 2;
    const midY = (topY + botY) / 2;

    const topCushY = topY + cushionT / 2;
    const botCushY = botY - cushionT / 2;
    const leftCushX = leftX + cushionT / 2;
    const rightCushX = rightX - cushionT / 2;

    addH(leftX + cut, midX - cut, topCushY);
    addH(midX + cut, rightX - cut, topCushY);

    addH(leftX + cut, midX - cut, botCushY);
    addH(midX + cut, rightX - cut, botCushY);

    addV(topY + cut, midY - cut, leftCushX);
    addV(midY + cut, botY - cut, leftCushX);

    addV(topY + cut, midY - cut, rightCushX);
    addV(midY + cut, botY - cut, rightCushX);

    // Extra outer safety boundary (failsafe) to stop balls escaping through tiny cushion gaps.
    // This sits just OUTSIDE the table outline and should not affect normal play.
    const wallT = Math.max(cushionT * 3, table.ballR * 3);
    const wallPad = wallT * 0.8;

    // Horizontal outer walls
    addCushion(midX, topY - wallPad, felt.w + wallT * 2, wallT);
    addCushion(midX, botY + wallPad, felt.w + wallT * 2, wallT);

    // Vertical outer walls
    addCushion(leftX - wallPad, midY, wallT, felt.h + wallT * 2);
    addCushion(rightX + wallPad, midY, wallT, felt.h + wallT * 2);

  }

  function createBall(x, y, color, label = "ball") {
    const r = table.ballR;
    const isCue = (label === "cueBall");

    const b = Bodies.circle(x, y, r, {
      restitution: isCue ? 0.55 : BALL_RESTITUTION,
      friction: BALL_FRICTION,
      frictionAir: isCue ? 0.045 : BALL_FRICTION_AIR,
      label,
    });

    b.renderInfo = { color };
    state.balls.push({ body: b, color, label, r, trail: [] });
    World.add(world, b);
    return b;
  }

  // While the player is positioning the cue ball inside the D, we don't want it to
  // physically push other balls around (yellow/brown/green etc.). We temporarily
  // make the cue ball a "ghost" (no collision response) until it is locked.
  function setCuePlacementGhost(on) {
    const b = state.cueBall;
    if (!b) return;

    // Save the original collision settings once.
    if (!b._savedCollision) {
      b._savedCollision = {
        mask: b.collisionFilter.mask,
        category: b.collisionFilter.category,
        group: b.collisionFilter.group,
        isSensor: b.isSensor,
      };
    }

    if (on) {
      b.isSensor = true;
      b.collisionFilter.mask = 0; // collide with nothing while placing
    } else {
      b.isSensor = !!b._savedCollision.isSensor;
      b.collisionFilter.mask = b._savedCollision.mask;
    }
  }

  function spawnColor(key, x, y, hex) {
    state.colorSpots[key] = { x, y, hex };
    const body = createBall(x, y, hex, "color");
    body.snookerColor = key;
    state.colorBalls[key] = body;
    return body;
  }

  function queueRespot(key) {
    if (!key) return;
    state.pendingRespots.add(key);
  }

  function tryRespot(key) {
    if (!key) return true;
    if (state.colorBalls[key]) return true;

    const s = state.colorSpots[key];
    if (!s) return true;

    const minDist = table.ballR * 2 + 2;
    for (const b of state.balls) {
      if (!b.body) continue;
      const d = dist(b.body.position.x, b.body.position.y, s.x, s.y);
      if (d < minDist) return false;
    }

    spawnColor(key, s.x, s.y, s.hex);
    return true;
  }

  // Pocket sink animation (shrink into the pocket before disappearing)
  function startPocketSink(ballBody, pocketX, pocketY) {
    if (!ballBody) return;

    const entry = state.balls.find(b => b.body === ballBody);
    if (!entry) return;
    if (entry.sinking) return;

    // Snapshot draw position now (we'll remove the physics body immediately)
    entry.sinking = true;
    entry.sinkStart = performance.now();
    entry.sinkDur = 420;
    entry.sinkFromX = ballBody.position.x;
    entry.sinkFromY = ballBody.position.y;
    entry.sinkToX = (pocketX != null) ? pocketX : ballBody.position.x;
    entry.sinkToY = (pocketY != null) ? pocketY : ballBody.position.y;
    entry.sinkR0 = entry.r;

    // Remove from physics so it doesn't keep colliding while it "falls".
    World.remove(world, ballBody);
    entry.body = null;
  }

  function updatePocketSinks() {
    const now = performance.now();
    for (let i = state.balls.length - 1; i >= 0; i--) {
      const b = state.balls[i];
      if (!b.sinking) continue;
      const t = (now - b.sinkStart) / (b.sinkDur || 1);
      if (t >= 1) {
        state.balls.splice(i, 1);
      }
    }
  }

  function removeBall(ballBody, pocketX, pocketY) {
    // If it's already sinking, ignore repeats.
    const existing = state.balls.find(b => b.body === ballBody);
    if (existing && existing.sinking) return;

    if (ballBody.label === "cueBall" && state.rules.cueAutoRespawn) {
      // Tiny  shake on scratch
      startShake(7, 260);
      startPocketSink(ballBody, pocketX, pocketY);
      state.cueBall = null;

      const midX = felt.x + felt.w / 2;
      const midY = felt.y + felt.h / 2;

      state.placingCue = false;
      state.cueFollow = false;

      state.cueBall = createBall(midX, midY, "#ffffff", "cueBall");
      setStatus("Cue respawned");
      showToast("Cue respawned. Keep going!", { timeout: 900 });
      return;
    }

    if (ballBody.label === "cueBall") {
      // Tiny shake on scratch
      startShake(7, 260);
      showToast("Cue ball pocketed! Place again in the D.", { timeout: 1200 });

      startPocketSink(ballBody, pocketX, pocketY);
      state.cueBall = null;

      state.placingCue = true;
      state.cueFollow = false;

      state.dragging = false;
      state.dragStart = null;
      state.pendingForce = null;
      state.cueStrike.active = false;

      setStatus("Click inside the D to place the cue ball.");
      showToast("Click inside the D to place the cue ball.", { timeout: 0 });
      return;
    }

    if (ballBody.label === "red") {
      // Celebration burst for a successful pot
      const pal = ["#d81f2a", "#ffffff", "#ff6b6b"];
      spawnCelebration(ballBody.position.x, ballBody.position.y, pal);
      triggerNiceShot(pal);

      startPocketSink(ballBody, pocketX, pocketY);
      state.redBodies = state.redBodies.filter(rb => rb !== ballBody);
      return;
    }

    if (ballBody.label === "color") {
      // Celebration burst for a successful pot
      const pal = ["#ffd54a", "#3ddc6f", "#8b5a2b", "#41b3ff", "#ff6b6b", "#111111", "#ffffff"];
      spawnCelebration(ballBody.position.x, ballBody.position.y, pal);
      triggerNiceShot(pal);

      const key = ballBody.snookerColor;

      startPocketSink(ballBody, pocketX, pocketY);

      if (key) state.colorBalls[key] = null;
      if (state.rules.respotColors) queueRespot(key);
      return;
    }

    startPocketSink(ballBody, pocketX, pocketY);
  }

  let collisionInstalled = false;
  function installCollisionHandler() {
    if (collisionInstalled) return;
    collisionInstalled = true;

    Events.on(engine, "collisionStart", (evt) => {
      for (const pair of evt.pairs) {
        const a = pair.bodyA;
        const b = pair.bodyB;

        if (a.label === "pocket" && b.label !== "pocket" && b.label !== "cushion") removeBall(b, a.position.x, a.position.y);
        if (b.label === "pocket" && a.label !== "pocket" && a.label !== "cushion") removeBall(a, b.position.x, b.position.y);

        if (!state.shot.active || state.shot.firstContact) continue;
        if (!state.cueBall) continue;

        const cue = state.cueBall;

        const cueHit =
          (a === cue && (b.label === "red" || b.label === "color")) ||
          (b === cue && (a.label === "red" || a.label === "color"));

        if (!cueHit) continue;

        const other = (a === cue) ? b : a;
        state.shot.firstContact = other.label;

        state.shot.expectedFirst = redsRemaining() ? "red" : "color";

        if (state.rules.fouls && state.shot.expectedFirst === "red" && other.label !== "red") {
          state.shot.foul = true;
          showToast("FOUL: Hit colour first! (-2)", { timeout: 1200 });
        }
      }
    });
  }

  function canvasPos(evt) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (evt.clientX - rect.left) * scaleX,
      y: (evt.clientY - rect.top) * scaleY
    };
  }

  let inputInstalled = false;
  function installInput() {
    if (inputInstalled) return;
    inputInstalled = true;

    canvas.addEventListener("mousemove", (e) => {
      state.mouse = canvasPos(e);

      if (state.placingCue && state.cueFollow && state.cueBall) {
        const p = clampToD(state.mouse.x, state.mouse.y);
        Body.setVelocity(state.cueBall, { x: 0, y: 0 });
        Body.setAngularVelocity(state.cueBall, 0);
        Body.setPosition(state.cueBall, p);
      }
    });

    canvas.addEventListener("mousedown", (e) => {
      const p = canvasPos(e);

      if (state.placingCue) {
        if (!inDZone(p.x, p.y)) {
          setStatus("Click inside the D to place the cue ball.");
          showToast("Click inside the D to place the cue ball.", { timeout: 0 });
          return;
        }

        if (!state.cueBall) {
          const spot = clampToD(p.x, p.y);
          state.cueBall = createBall(spot.x, spot.y, "#ffffff", "cueBall");
          state.cueFollow = true;
          setCuePlacementGhost(true);

          setStatus("Move mouse to position. Click again to lock.");
          showToast("Move mouse to position. Click again to lock.", { timeout: 0 });
          return;
        }

        setCuePlacementGhost(false);

        state.cueFollow = false;
        state.placingCue = false;

        setStatus("Cue ball locked. Aim & shoot.");
        showToast("Drag from the cue ball to aim. Release to shoot.", { timeout: 0 });
        return;
      }

      if (!state.cueBall) return;
      if (!tableAtRest()) { setStatus("Wait for balls to stop…"); return; }
      if (state.cueStrike.active || state.pendingForce) return;

      const d = dist(p.x, p.y, state.cueBall.position.x, state.cueBall.position.y);
      if (d <= table.ballR * 2.2) {
        state.dragging = true;
        state.dragStart = { x: p.x, y: p.y };
        setStatus("Aiming…");
      }
    });

    window.addEventListener("mouseup", (e) => {
      if (state.placingCue) return;
      if (!state.dragging || !state.cueBall || !state.dragStart) return;

      state.dragging = false;
      if (!tableAtRest()) { setStatus("Wait for balls to stop…"); return; }

      const p = canvasPos(e);
      const dx = state.cueBall.position.x - p.x;
      const dy = state.cueBall.position.y - p.y;

      const pull = clamp(Math.hypot(dx, dy), 0, 240);
      const power = pull / 240;

      state.cueStrike.active = true;
      state.cueStrike.start = performance.now();
      state.cueStrike.pull = pull;

      state.cueStrike.ux = dx / (pull || 1);
      state.cueStrike.uy = dy / (pull || 1);

      state.strikeAnchor = { x: state.cueBall.position.x, y: state.cueBall.position.y };

      const forceScale = 0.028;
      const fx = (dx / (pull || 1)) * power * forceScale;
      const fy = (dy / (pull || 1)) * power * forceScale;

      state.shot.active = false;
      state.shot.firstContact = null;
      state.shot.foul = false;
      state.shot.expectedFirst = redsRemaining() ? "red" : "color";

      state.pendingForce = { x: fx, y: fy };
      setStatus("Strike…");

      state.dragStart = null;
    });

    // Help close button
    if (kbHelpCloseEl) {
      kbHelpCloseEl.onclick = () => kbHelpSetVisible(false);
    }

    // Keyboard controls:
    // H toggles help panel
    // K toggles keyboard aim (mouse still works)
    // Left/Right or A/D rotate aim
    // Shift = fine aim
    // Space hold to build power, release to shoot
    window.addEventListener("keydown", (e) => {
      const k = e.key;

      if (k === "h" || k === "H") {
        e.preventDefault();
        if (kbHelpEl) kbHelpEl.classList.toggle("hidden");
        return;
      }

      if (k === "k" || k === "K") {
        e.preventDefault();
        setKbEnabled(!state.kb.enabled);
        return;
      }

      if (k === "Shift") {
        state.kb.fine = true;
      }

      if (k === "ArrowLeft" || k === "a" || k === "A") {
        state.kb.left = true;
        if (state.kb.enabled) e.preventDefault();
      }

      if (k === "ArrowRight" || k === "d" || k === "D") {
        state.kb.right = true;
        if (state.kb.enabled) e.preventDefault();
      }

      if ((k === " " || k === "Spacebar") && state.kb.enabled) {
        // Space = charge
        if (!state.cueBall) return;
        if (state.placingCue) return;
        if (!tableAtRest()) return;
        if (state.cueStrike.active || state.pendingForce) return;

        e.preventDefault();
        if (!state.kb.charging) state.kb.powerDir = 1;
        state.kb.charging = true;
      }
    });

    window.addEventListener("keyup", (e) => {
      const k = e.key;

      if (k === "Shift") state.kb.fine = false;
      if (k === "ArrowLeft" || k === "a" || k === "A") state.kb.left = false;
      if (k === "ArrowRight" || k === "d" || k === "D") state.kb.right = false;

      if ((k === " " || k === "Spacebar") && state.kb.enabled) {
        if (!state.kb.charging) return;
        state.kb.charging = false;

        // Release shot using current keyboard aim + pull
        if (!state.cueBall) return;
        if (state.placingCue) return;
        if (!tableAtRest()) return;
        if (state.cueStrike.active || state.pendingForce) return;

        const pull = clamp(state.kb.pull, 0, state.kb.maxPull);
        if (pull < 8) { state.kb.pull = 0; return; }

        const cx = state.cueBall.position.x;
        const cy = state.cueBall.position.y;

        const ux = Math.cos(state.kb.angle);
        const uy = Math.sin(state.kb.angle);

        const dx = ux * pull;
        const dy = uy * pull;

        const power = pull / state.kb.maxPull;
        const forceScale = 0.028;
        const fx = (dx / (pull || 1)) * power * forceScale;
        const fy = (dy / (pull || 1)) * power * forceScale;

        state.cueStrike.active = true;
        state.cueStrike.start = performance.now();
        state.cueStrike.pull = pull;
        state.cueStrike.ux = ux;
        state.cueStrike.uy = uy;
        state.strikeAnchor = { x: cx, y: cy };

        state.shot.active = false;
        state.shot.firstContact = null;
        state.shot.foul = false;
        state.shot.expectedFirst = redsRemaining() ? "red" : "color";

        state.pendingForce = { x: fx, y: fy };
        state.kb.pull = 0;
        setStatus("Strike…");
        hideToast();
      }
    });

    // Default: show a tiny hint once
    kbHelpUpdateStatus();
    showToast("Press H for controls (K toggles keyboard aim)");
  }

  function updateKeyboardAim() {
    if (!state.kb.enabled) return;
    if (!state.cueBall || state.placingCue) return;

    // Rotate aim
    let step = state.kb.fine ? 0.018 : 0.045;
    if (state.kb.left) state.kb.angle -= step;
    if (state.kb.right) state.kb.angle += step;

    // Build power while charging (ping-pong up/down until released)
    if (state.kb.charging && tableAtRest() && !state.cueStrike.active && !state.pendingForce) {
      const inc = state.kb.fine ? 2.2 : 3.6;

      state.kb.pull += inc * (state.kb.powerDir || 1);

      if (state.kb.pull >= state.kb.maxPull) {
        state.kb.pull = state.kb.maxPull;
        state.kb.powerDir = -1;
      } else if (state.kb.pull <= 0) {
        state.kb.pull = 0;
        state.kb.powerDir = 1;
      }
    }

    // Drive the existing cue visuals by spoofing the "mouse" point
    const ux = Math.cos(state.kb.angle);
    const uy = Math.sin(state.kb.angle);
    const r = state.kb.radius + (state.kb.charging ? state.kb.pull * 0.35 : 0);

    state.mouse.x = state.cueBall.position.x - ux * r;
    state.mouse.y = state.cueBall.position.y - uy * r;
  }

  function drawTable() {
    ctx.clearRect(0, 0, W, H);

    ctx.fillStyle = "#0b5f3f";
    ctx.fillRect(felt.x, felt.y, felt.w, felt.h);

    ctx.fillStyle = "#5a2c14";
    ctx.fillRect(felt.x - table.rail, felt.y - table.rail, felt.w + table.rail * 2, table.rail);
    ctx.fillRect(felt.x - table.rail, felt.y + felt.h, felt.w + table.rail * 2, table.rail);
    ctx.fillRect(felt.x - table.rail, felt.y - table.rail, table.rail, felt.h + table.rail * 2);
    ctx.fillRect(felt.x + felt.w, felt.y - table.rail, table.rail, felt.h + table.rail * 2);

    const t = table.cushion;
    const bevel = t * 1.6;

    ctx.fillStyle = "rgba(16, 110, 64, 0.45)";

    function fillPoly(pts) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath();
      ctx.fill();
    }

    const ix = felt.x, iy = felt.y, iw = felt.w, ih = felt.h;

    fillPoly([
      { x: ix, y: iy },
      { x: ix + iw, y: iy },
      { x: ix + iw - bevel, y: iy + t },
      { x: ix + bevel, y: iy + t },
    ]);

    fillPoly([
      { x: ix, y: iy + ih },
      { x: ix + iw, y: iy + ih },
      { x: ix + iw - bevel, y: iy + ih - t },
      { x: ix + bevel, y: iy + ih - t },
    ]);

    fillPoly([
      { x: ix, y: iy },
      { x: ix, y: iy + ih },
      { x: ix + t, y: iy + ih - bevel },
      { x: ix + t, y: iy + bevel },
    ]);

    fillPoly([
      { x: ix + iw, y: iy },
      { x: ix + iw, y: iy + ih },
      { x: ix + iw - t, y: iy + ih - bevel },
      { x: ix + iw - t, y: iy + bevel },
    ]);

    ctx.fillStyle = "#081016";
    for (const p of state.pockets) {
      ctx.beginPath();
      ctx.arc(p.position.x, p.position.y, table.pocketR, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,.18)";
    ctx.lineWidth = 2;

    ctx.beginPath();
    ctx.moveTo(baulkX, felt.y);
    ctx.lineTo(baulkX, felt.y + felt.h);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(baulkX, dCenterY(), dRadius, Math.PI / 2, (3 * Math.PI) / 2);
    ctx.stroke();

    ctx.restore();
  }

  function drawBalls() {
    for (const b of state.balls) {
      // Normal balls have a physics body. Balls that are "sinking" have body=null.
      let x, y, r, alpha;

      if (b.sinking) {
        const t = clamp((performance.now() - b.sinkStart) / (b.sinkDur || 1), 0, 1);
        // Smoothstep-ish easing
        const e = t * t * (3 - 2 * t);
        x = b.sinkFromX + (b.sinkToX - b.sinkFromX) * e;
        y = b.sinkFromY + (b.sinkToY - b.sinkFromY) * e;
        r = b.sinkR0 * (1 - e);
        alpha = 1 - e;
        if (r <= 0.2) continue;
      } else {
        const body = b.body;
        x = body.position.x;
        y = body.position.y;
        r = b.r;
        alpha = 1;
      }

      ctx.save();
      ctx.globalAlpha = alpha;

      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = b.color;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.25, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,.28)";
      ctx.fill();

      ctx.strokeStyle = "rgba(0,0,0,.35)";
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.restore();
    }
  }

  function drawCueStick() {
    if (!state.cueBall) return;
    if (state.placingCue) return;
    if (!tableAtRest() && !state.cueStrike.active) return;

    const m = state.mouse;
    const show =
      state.dragging ||
      state.cueStrike.active ||
      dist(m.x, m.y, state.cueBall.position.x, state.cueBall.position.y) < 450;

    if (!show) return;

    const cx = (state.cueStrike.active && state.strikeAnchor) ? state.strikeAnchor.x : state.cueBall.position.x;
    const cy = (state.cueStrike.active && state.strikeAnchor) ? state.strikeAnchor.y : state.cueBall.position.y;

    const dx = cx - m.x;
    const dy = cy - m.y;
    const len = Math.hypot(dx, dy) || 1;

    const ux = dx / len;
    const uy = dy / len;

    const pull = clamp(Math.hypot(dx, dy), 0, 240);
    let pullBack = state.dragging ? (pull * 0.6) : 0;

    // Keyboard charge should also pull the cue back (uses spoofed mouse distance)
    if (!state.dragging && state.kb && state.kb.enabled && state.kb.charging) {
      pullBack = pull * 0.6;
    }

    let forwardJab = 0;
    if (state.cueStrike.active) {
      const t = (performance.now() - state.cueStrike.start) / state.cueStrike.duration;
      if (t >= 1) {
        state.cueStrike.active = false;
        pullBack = 0;
        forwardJab = 0;
      } else {
        pullBack = (1 - t) * (state.cueStrike.pull * 0.6);
        forwardJab = Math.sin(t * Math.PI) * 40;
      }
    }

    const dux = state.cueStrike.active ? state.cueStrike.ux : ux;
    const duy = state.cueStrike.active ? state.cueStrike.uy : uy;

    const back = 220;
    const thick = 6;

    const gapBase = table.ballR + 2;
    const gapMin = table.ballR + 4;
    const effectiveGap = Math.max(gapMin, gapBase + pullBack - forwardJab);

    const x1 = cx - dux * effectiveGap;
    const y1 = cy - duy * effectiveGap;

    const x2 = cx - dux * (back + effectiveGap);
    const y2 = cy - duy * (back + effectiveGap);

    ctx.save();
    ctx.lineCap = "round";

    ctx.strokeStyle = "rgba(203, 161, 107, .95)";
    ctx.lineWidth = thick;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    ctx.strokeStyle = "rgba(230, 230, 230, .95)";
    ctx.lineWidth = thick * 0.6;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - dux * 12, y1 - duy * 12);
    ctx.stroke();

    ctx.restore();
  }

  function drawAimLine() {
    if (!state.dragging || !state.cueBall) return;

    const cx = state.cueBall.position.x;
    const cy = state.cueBall.position.y;

    const dx = cx - state.mouse.x;
    const dy = cy - state.mouse.y;
    const pull = clamp(Math.hypot(dx, dy), 0, 240);

    ctx.strokeStyle = "rgba(215,247,255,.9)";
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + (dx / (pull || 1)) * pull, cy + (dy / (pull || 1)) * pull);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  let raf = 0;
  function loop() {
    const dt = 1000 / 60;
    Engine.update(engine, dt / 2);
    Engine.update(engine, dt / 2);

    // Celebration update
    updateCelebration();

    // Pocket sink update (removes balls visually after they shrink)
    updatePocketSinks();

    // Keyboard cue update (aim + charge)
    updateKeyboardAim();

    // Ball trails update (record positions while moving)
    updateTrails();

    // Cue impact update
    updateCueImpact();

    // Camera shake update
    updateShake();

    if (state.pendingForce && !state.cueStrike.active && state.cueBall) {
      state.shot.active = true;
      state.shot.firstContact = null;
      state.shot.foul = false;
      state.shot.expectedFirst = redsRemaining() ? "red" : "color";

      // Cue impact flash at the moment of strike
      triggerCueImpact(
        state.cueBall.position.x,
        state.cueBall.position.y,
        state.pendingForce.x,
        state.pendingForce.y
      );

      Body.applyForce(state.cueBall, state.cueBall.position, state.pendingForce);
      state.pendingForce = null;

      setStatus("Shot!");
      state.strikeAnchor = null;
      hideToast();
    }

    if (state.rules.respotColors && state.pendingRespots.size && tableAtRest() && !state.placingCue) {
      for (const key of Array.from(state.pendingRespots)) {
        const ok = tryRespot(key);
        if (ok) state.pendingRespots.delete(key);
      }
    }

    if (state.shot.active && tableAtRest()) {
      state.shot.active = false;
      state.shot.firstContact = null;
      state.shot.foul = false;
      setStatus("Aim & shoot");
    }

    ctx.save();
    ctx.translate(state.shake.x || 0, state.shake.y || 0);

    drawTable();
    drawTrails();
    drawCueStick();
    drawAimLine();
    drawBalls();

    // Cue impact draw (on top of balls)
    drawCueImpact();

    // Celebration draw (on top)
    drawCelebration();

    ctx.restore();

    raf = requestAnimationFrame(loop);
  }

  let currentSetup = null;
  function start(setupFn) {
    currentSetup = setupFn;

    installCollisionHandler();
    installInput();

    buildTable();
    currentSetup(api);

    if (resetBtn) {
      resetBtn.onclick = () => {
        buildTable();
        currentSetup(api);
      };
    }

    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(loop);
  }

  const api = {
    engine,
    world,
    felt,
    table,
    baulkX,
    dRadius,
    state,

    setStatus,
    showToast,
    hideToast,

    buildTable,
    createBall,
    spawnColor,
    resetBallGroups,
  };

  window.SnookerGame = { start, api };

  // Important: modes will call SnookerGame.start(...)
})();

