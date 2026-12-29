(() => {
  "use strict";

  if (!window.SnookerGame) {
    console.error("SnookerGame core missing. Load game.js before mode2.js");
    return;
  }
  if (!window.Matter) {
    console.error("Matter.js missing.");
    return;
  }

  const { Body } = Matter;

  function setupMode2(api) {
    const { felt, table, state } = api;

    // Mode 2 rules: practice, no fouls, no respots, cue auto-respawn
    state.rules = state.rules || {};
    state.rules.fouls = false;
    state.rules.respotColors = false;
    state.rules.cueRequiresD = false;
    state.rules.cueAutoRespawn = true;

    api.resetBallGroups();

    const leftX = felt.x;
    const rightX = felt.x + felt.w;
    const topY = felt.y;
    const botY = felt.y + felt.h;

    const midX = (leftX + rightX) / 2;
    const midY = (topY + botY) / 2;

    // In mode 2, cue is placed immediately (no D placement flow)
    state.placingCue = false;
    state.cueFollow = false;

    const r = table.ballR;
    const pr = table.pocketR;

    const safeX1 = leftX + r * 3.2;
    const safeX2 = rightX - r * 3.2;
    const safeY1 = topY + r * 3.2;
    const safeY2 = botY - r * 3.2;

    function dist(ax, ay, bx, by) { return Math.hypot(ax - bx, ay - by); }
    function rand(min, max) { return min + Math.random() * (max - min); }

    function farFromPockets(x, y) {
      for (const p of state.pockets) {
        if (dist(x, y, p.position.x, p.position.y) < pr + r * 1.9) return false;
      }
      return true;
    }

    function farFromBalls(x, y, minGap = r * 2.35) {
      for (const b of state.balls) {
        if (dist(x, y, b.body.position.x, b.body.position.y) < minGap) return false;
      }
      return true;
    }

    function pickClearSpot(maxTries = 1200, region = null, minGap = r * 2.35) {
      const R = region || { minX: safeX1, maxX: safeX2, minY: safeY1, maxY: safeY2 };
      for (let i = 0; i < maxTries; i++) {
        const x = rand(R.minX, R.maxX);
        const y = rand(R.minY, R.maxY);
        if (farFromPockets(x, y) && farFromBalls(x, y, minGap)) return { x, y };
      }
      return { x: midX, y: midY };
    }

    // 1) Reds: random clusters
    const CLUSTERS = 3;      // like your screenshot vibe
    const REDS_PER = 5;      // 3*5 = 15 reds
    const clusterCenters = [];

    const clusterRegion = {
      minX: leftX + felt.w * 0.38,
      maxX: rightX - felt.w * 0.16,
      minY: topY + felt.h * 0.20,
      maxY: botY - felt.h * 0.20,
    };

    for (let c = 0; c < CLUSTERS; c++) {
      let chosen = null;
      for (let tries = 0; tries < 600; tries++) {
        const p = pickClearSpot(100, clusterRegion, r * 9.5);
        const okSpacing = clusterCenters.every(cc => dist(p.x, p.y, cc.x, cc.y) > r * 9.5);
        if (okSpacing) { chosen = p; break; }
      }
      if (!chosen) chosen = pickClearSpot(800, clusterRegion, r * 9.5);
      clusterCenters.push(chosen);
    }

    // each cluster: 1 center + 4 around it
    const ring = r * 2.15;
    const baseAngles = [0, 90, 180, 270].map(a => (a * Math.PI) / 180);

    for (const cc of clusterCenters) {
      const rb0 = api.createBall(cc.x, cc.y, "#d81f2a", "red");
      state.redBodies.push(rb0);

      const rot = rand(0, Math.PI * 2);
      for (let i = 0; i < REDS_PER - 1; i++) {
        const ang = baseAngles[i] + rot;
        const x = cc.x + Math.cos(ang) * ring + (Math.random() - 0.5) * 0.8;
        const y = cc.y + Math.sin(ang) * ring + (Math.random() - 0.5) * 0.8;

        if (farFromPockets(x, y) && farFromBalls(x, y)) {
          const rb = api.createBall(x, y, "#d81f2a", "red");
          state.redBodies.push(rb);
        } else {
          const alt = pickClearSpot(600, {
            minX: cc.x - ring * 2.4,
            maxX: cc.x + ring * 2.4,
            minY: cc.y - ring * 2.4,
            maxY: cc.y + ring * 2.4,
          });
          const rb = api.createBall(alt.x, alt.y, "#d81f2a", "red");
          state.redBodies.push(rb);
        }
      }
    }

    // 2) Cue ball: centroid of clusters
    const centroid = clusterCenters.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
    centroid.x /= CLUSTERS;
    centroid.y /= CLUSTERS;

    let cuePos = { x: centroid.x, y: centroid.y };
    if (!farFromPockets(cuePos.x, cuePos.y) || !farFromBalls(cuePos.x, cuePos.y, r * 2.6)) {
      cuePos = pickClearSpot(1400, {
        minX: leftX + felt.w * 0.30,
        maxX: rightX - felt.w * 0.22,
        minY: topY + felt.h * 0.18,
        maxY: botY - felt.h * 0.18,
      }, r * 2.6);
    }
    state.cueBall = api.createBall(cuePos.x, cuePos.y, "#ffffff", "cueBall");

    // 3) Colours: scattered randomly (no respots)
    const colors = [
      { key: "yellow", hex: "#ffd54a" },
      { key: "brown",  hex: "#8b5a2b" },
      { key: "green",  hex: "#3ddc6f" },
      { key: "blue",   hex: "#41b3ff" },
      { key: "pink",   hex: "#ff6b6b" },
      { key: "black",  hex: "#111111" },
    ];

    for (const c of colors) {
      const p = pickClearSpot(1800);
      api.spawnColor(c.key, p.x, p.y, c.hex);
    }

    // micro-jitter so nothing is perfectly locked
    for (const b of state.balls) {
      if (b.body.label === "cueBall") continue;
      Body.setPosition(b.body, {
        x: b.body.position.x + (Math.random() - 0.5) * 0.6,
        y: b.body.position.y + (Math.random() - 0.5) * 0.6,
      });
    }

    state.shot.active = false;
    state.shot.firstContact = null;
    state.shot.foul = false;

    api.setStatus("Mode 2: Practice (no rules)");
    api.showToast("Practice mode: pot anything. Colours do not respot.", { timeout: 1600 });
  }

  // Boot Mode 2 on this page
  window.SnookerGame.start(setupMode2);
})();
