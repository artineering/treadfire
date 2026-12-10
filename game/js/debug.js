// window.__game: a small handle for the play-test tools. It reads the game's
// state and, on a test server (the TREADFIRE_TEST token), drives the clock
// and the arena. Nothing here changes how the game plays for anyone else.
export function installDebug(g) {
  const { S, net, input, predict, interp, tanks, shells, marker, hud, ui, world, camera, manualStep, worldFor } = g;
  let nextId = 1;
  const waiting = new Map();
  net.on('testAck', m => {
    const w = waiting.get(m.id);
    if (w) { waiting.delete(m.id); w(m); }
  });

  const round = v => Math.round(v * 100) / 100;

  window.__game = {
    get state() {
      const c = predict.cur;
      return {
        screen: ui.current, playing: S.playing, paused: S.paused, manual: S.manual, test: S.test,
        meId: S.meId, map: S.map, mode: S.mode, phase: hud.match?.phase || null,
        alive: !!S.me?.alive, respawnIn: S.me?.respawnIn ?? null,
        me: { x: round(c.x), y: round(c.y), z: round(c.z), rot: round(c.rot), tYaw: round(c.tYaw), pitch: round(c.pitch), hp: c.hp, reload: round(c.reload), arc: c.arc, aimD: round(c.aimD), mod: c.mod, onGround: c.onGround },
        aim: { yaw: round(input.aimYaw), d: round(input.aimD), high: input.high, locked: input.locked },
        hit: marker.hit ? { p: marker.hit.p.map(round), kind: marker.hit.kind, red: marker.hit.red } : null,
        tanks: [...tanks.drawn.values()].map(t => ({ id: t.id, x: round(t.x), z: round(t.z), alive: t.alive })),
        roster: hud.roster.map(r => ({ id: r[0], name: r[1], team: r[3], bot: !!r[4], score: r[5], kills: r[6], deaths: r[7] })),
        shells: shells.all().length, corrections: predict.corrections,
        rtt: Math.round(net.rtt * 1000), fps: Math.round(S.fps), interpDelay: Math.round(interp.delay * 1000),
        camera: camera.position.toArray().map(round),
        bc: S.bc,
        draws: g.renderer ? g.renderer.info.render.calls : null,
        tris: g.renderer ? g.renderer.info.render.triangles : null,
        sound: g.sound ? g.sound.state() : null,
      };
    },
    // Manual clock: n client steps and n server ticks.
    step(n = 1) { manualStep(n); },
    // Set the aim yaw (radians) and distance (m) directly.
    aim(yaw, d) {
      if (yaw !== undefined && yaw !== null) input.aimYaw = yaw;
      if (d !== undefined && d !== null) input.aimD = d;
    },
    // Hold keys / the trigger, as the input bits would read them.
    keys(codes = []) { input.keys.clear(); for (const c of codes) input.keys.add(c); },
    fire(on = true) { input.fire = on; input.locked = on || input.locked; },
    // Pretend the pointer is locked (headless browsers refuse pointer lock).
    pretendLock() { input.locked = true; input.lockedAt = 0; },
    // A test command on the server; resolves with its ack.
    server(cmd, ...args) {
      const id = nextId++;
      return new Promise(resolve => {
        waiting.set(id, resolve);
        net.send({ t: 'test', id, cmd, args });
        setTimeout(() => { if (waiting.delete(id)) resolve(null); }, 3000);
      });
    },
    // The collision pieces near a point (for checking hit boxes).
    colliders(x = 0, z = 0, r = 20) {
      const w = worldFor(S.map);
      return w.pieces.filter(p => Math.hypot((p.x ?? 0) - x, (p.z ?? 0) - z) < r).map(p => ({ k: p.k, x: p.x, z: p.z, y0: p.y0, y1: p.y1 }));
    },
    // Quiet mode: hide the HUD and labels for clean screenshots.
    quiet(on = true) {
      document.body.classList.toggle('quiet', on);
      hud.show(!on && S.playing);
    },
    world,
    input,
    sound: g.sound,
    touch: g.touch,
    chat: g.chat,
    radar: g.radar,
    effects: g.effects,
  };
}
