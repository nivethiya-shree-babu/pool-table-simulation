(() => {
  "use strict";

  if (!window.SnookerGame) {
    console.error("SnookerGame core missing. Load game.js before mode1.js");
    return;
  }
  if (!window.Matter) {
    console.error("Matter.js missing.");
    return;
  }

  const { Body } = Matter;

  function setupMode1(api) {
    const { felt, table, baulkX, dRadius, state } = api;

    // Mode 1 rules (normal snooker-ish behaviour)
    state.rules.fouls = true;
    state.rules.respotColors = true;
    state.rules.cueRequiresD = true;
    state.rules.cueAutoRespawn = false;

    api.resetBallGroups();

    const leftX = felt.x;
    const rightX = felt.x + felt.w;
    const topY = felt.y;
    const botY = felt.y + felt.h;
    const midY = (topY + botY) / 2;

    state.cueBall = null;
    state.placingCue = true;
    state.cueFollow = false;

    api.spawnColor("yellow", baulkX, midY + dRadius, "#ffd54a");
    api.spawnColor("brown",  baulkX, midY,          "#8b5a2b");
    api.spawnColor("green",  baulkX, midY - dRadius, "#3ddc6f");

    const r = table.ballR;
    const gap = r * 2 + 1;
    const stepX = gap * 0.87;

    const apexX = rightX - felt.w * 0.30;

    const pinkX = apexX - gap * 1.1;
    api.spawnColor("pink", pinkX, midY, "#ff6b6b");

    const blueX = (baulkX + pinkX) / 2;
    api.spawnColor("blue", blueX, midY, "#41b3ff");

    const blackX = rightX - felt.w * 0.08;
    api.spawnColor("black", blackX, midY, "#111111");

    let row = 1;
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < row; j++) {
        const x = apexX + i * stepX;
        const y = midY + (j - (row - 1) / 2) * gap;
        const rb = api.createBall(x, y, "#d81f2a", "red");
        state.redBodies.push(rb);
      }
      row++;
    }

    for (const b of state.balls) {
      if (b.label === "cueBall") continue;
      Body.setPosition(b.body, {
        x: b.body.position.x + (Math.random() - 0.5) * 0.6,
        y: b.body.position.y + (Math.random() - 0.5) * 0.6,
      });
    }

    state.shot.active = false;
    state.shot.expectedFirst = "red";
    state.shot.firstContact = null;
    state.shot.foul = false;

    api.setStatus("Click inside the D to place the cue ball");
    api.showToast("Click inside the D to place the cue ball.", { timeout: 0 });
  }

  window.SnookerGame.start(setupMode1);
})();
