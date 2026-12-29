(() => {
  "use strict";

  if (!window.SnookerGame) {
    console.error("SnookerGame core missing. Load game.js before mode3.js");
    return;
  }

  function setupMode3(api) {
    const { felt, table, baulkX, dRadius, state } = api;

    // Mode 3: "No rules like Mode 2", but colours respawn
    state.rules = state.rules || {};
    state.rules.respotColors = true;     // NON-RED balls respawn when potted 
    state.rules.fouls = false;           // keep it "no rules"
    state.rules.cueRequiresD = true;     // click inside D to place cue ball
    state.rules.cueAutoRespawn = true;

    // Clear previous rack
    api.resetBallGroups();

    const leftX  = felt.x;
    const rightX = felt.x + felt.w;
    const topY   = felt.y;
    const botY   = felt.y + felt.h;
    const midY   = (topY + botY) / 2;

    const r = table.ballR;
    const gap = (r * 2) + 4; // safe spacing so nothing overlaps

    // Cue ball: place manually in the D-zone
    state.cueBall = null;
    state.placingCue = true;
    state.cueFollow = false;

    // D-zone colours MUST stay the same
    api.spawnColor("yellow", baulkX, midY + dRadius, "#ffd54a");
    api.spawnColor("brown",  baulkX, midY,          "#8b5a2b");
    api.spawnColor("green",  baulkX, midY - dRadius, "#3ddc6f");

    // Blue ball (left side like the reference)
    api.spawnColor("blue", leftX + felt.w * 0.28, midY, "#41b3ff");

    
    const crossX = leftX + felt.w * 0.68;
    const crossY = midY;

    // Pink at the intersection 
    api.spawnColor("pink", crossX, crossY, "#ff6b6b");

    // Vertical reds: 5 above + 5 below 
    const verticalEachSide = 5;
    for (let i = 1; i <= verticalEachSide; i++) {
      // above
      let rb1 = api.createBall(crossX, crossY - i * gap, "#d81f2a", "red");
      state.redBodies.push(rb1);

      // below
      let rb2 = api.createBall(crossX, crossY + i * gap, "#d81f2a", "red");
      state.redBodies.push(rb2);
    }

    // Horizontal reds: 5 to the right of pink
    const horizontalReds = 5;
    for (let j = 1; j <= horizontalReds; j++) {
      let rb = api.createBall(crossX + j * gap, crossY, "#d81f2a", "red");
      state.redBodies.push(rb);
    }

    // Black ball after the 5 horizontal reds
    api.spawnColor("black", crossX + (horizontalReds + 1) * gap, crossY, "#111111");

    // Reset shot state (keep core happy)
    state.shot.active = false;
    state.shot.firstContact = null;
    state.shot.foul = false;

    api.setStatus("Mode 3: Cross Rack (Exact)");
    api.showToast("Mode 3: Click inside the D to place the cue ball.", { timeout: 2200 });
  }

  window.SnookerGame.start(setupMode3);
})();
