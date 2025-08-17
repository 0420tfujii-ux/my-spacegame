"use client";

import React, { useEffect, useRef, useState } from "react";

// Types available on window for UI buttons (no 'any')
declare global {
  interface Window {
    restartGame?: () => void;
    togglePause?: () => void;
  }
}

// ---------------------------------------------
// Next.js single-file 2D space game (app/page.tsx)
// How to run:
// 1) npx create-next-app@latest my-spacegame --ts --eslint
// 2) cd my-spacegame && npm run dev (first run just to verify project)
// 3) Replace the contents of app/page.tsx with THIS ENTIRE FILE.
// 4) (Optional) Remove default global CSS; not required.
// 5) Visit http://localhost:3000 and play.
// Controls: ←/→ rotate, ↑ thrust, SPACE shoot, Shift boost, R restart, P pause.
// Gameplay: Clear waves of asteroids while dodging AI enemy ships that hunt you.
// ---------------------------------------------

// Utility helpers
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const rand = (min: number, max: number) => Math.random() * (max - min) + min;
const randInt = (min: number, max: number) => Math.floor(rand(min, max));
const TAU = Math.PI * 2;

// Types
interface Vec2 { x: number; y: number }
interface Bullet { id: number; p: Vec2; v: Vec2; life: number; friendly: boolean }
interface Explosion { p: Vec2; parts: { p: Vec2; v: Vec2; life: number }[] }
interface Asteroid { id: number; p: Vec2; v: Vec2; r: number; rot: number; rotv: number }
interface Ship { p: Vec2; v: Vec2; a: number; alive: boolean; inv: number; boost: number }
interface Enemy { id: number; p: Vec2; v: Vec2; a: number; fireCd: number; alive: boolean }

// Game constants
const BASE_W = 960; // logical width; canvas scales for DPR / window
const BASE_H = 600;
const SHIP_ACC = 180; // px/s^2
const SHIP_ROT = 3.2; // rad/s
const SHIP_FRICTION = 0.995; // per frame
const BULLET_SPEED = 460;
const BULLET_LIFE = 1.2; // seconds
const FIRE_CD = 0.18; // seconds
const BOOST_ACC = 320; // added while holding Shift
const BOOST_DECAY = 0.96; // boost meter decay per sec while used
const BOOST_RECOVER = 0.55; // per sec while idle
const MAX_BOOST = 1.0;

const AST_START = 5; // asteroids in wave 1
const AST_SPEED = 36; // base asteroid speed
const AST_R_MIN = 22;
const AST_R_MAX = 70;

const ENEMY_SPAWN_EVERY = 2; // waves
const ENEMY_SPEED = 120;
const ENEMY_FIRE_CD = 0.9;

// Key input
type Keys = Record<string, boolean>;

// Polygons for artsy ships/asteroids ("be creative")
const drawShip = (ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, color = "#9be7ff", scale = 1) => {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.lineWidth = 2;
  ctx.strokeStyle = color;
  ctx.fillStyle = "rgba(155,231,255,0.12)";
  ctx.beginPath();
  // sleek delta-wing with cockpit bubble
  ctx.moveTo(18, 0);
  ctx.lineTo(-14, 10);
  ctx.lineTo(-8, 6);
  ctx.lineTo(-16, 0);
  ctx.lineTo(-8, -6);
  ctx.lineTo(-14, -10);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // cockpit
  ctx.beginPath();
  ctx.arc(-2, 0, 3.2, 0, TAU);
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.fill();
  ctx.restore();
};

const drawEnemy = (ctx: CanvasRenderingContext2D, x: number, y: number, angle: number) => {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#ffb3b3";
  ctx.fillStyle = "rgba(255,120,120,0.12)";
  ctx.beginPath();
  // twin-fuselage interceptor shape
  ctx.moveTo(16, 0);
  ctx.lineTo(-12, 8);
  ctx.lineTo(-6, 3);
  ctx.lineTo(-6, -3);
  ctx.lineTo(-12, -8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
};

const drawAsteroid = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number) => {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#d0d0d0";
  ctx.fillStyle = "rgba(220,220,220,0.07)";
  const spikes = 10;
  ctx.beginPath();
  for (let i = 0; i < spikes; i++) {
    const ang = (i / spikes) * TAU;
    const rad = r * (0.7 + Math.random() * 0.35);
    const px = Math.cos(ang) * rad;
    const py = Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
};

// Distance helpers
const dist2 = (a: Vec2, b: Vec2) => {
  const dx = a.x - b.x, dy = a.y - b.y; return dx * dx + dy * dy;
};

// Wrap around screen
const wrap = (p: Vec2, w: number, h: number) => {
  if (p.x < -20) p.x += w + 40; else if (p.x > w + 20) p.x -= w + 40;
  if (p.y < -20) p.y += h + 40; else if (p.y > h + 20) p.y -= h + 40;
};

export default function Page() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [, setScore] = useState(0);
  const [, setWave] = useState(1);
  const [, setLives] = useState(3);
  const [paused, setPaused] = useState(false);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;

    // DPI scaling
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const vw = Math.min(window.innerWidth, 1100);
      const vh = Math.min(window.innerHeight - 20, 720);
      canvas.style.width = vw + "px";
      canvas.style.height = vh + "px";
      canvas.width = Math.floor(vw * dpr);
      canvas.height = Math.floor(vh * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    // Game state
    const keys: Keys = {};
    const ship: Ship = { p: { x: BASE_W / 2, y: BASE_H / 2 }, v: { x: 0, y: 0 }, a: -Math.PI / 2, alive: true, inv: 2.5, boost: MAX_BOOST };
    let bullets: Bullet[] = [];
    let asts: Asteroid[] = [];
    let enemies: Enemy[] = [];
    let explosions: Explosion[] = [];

    let last = performance.now();
    let fireCd = 0;
    let accTime = 0;
    let localScore = 0;
    let localWave = 1;
    let localLives = 3;
    let gameOver = false;

    const resetWave = (n: number) => {
      asts = [];
      const count = AST_START + (n - 1) * 2;
      for (let i = 0; i < count; i++) {
        const r = rand(AST_R_MIN, AST_R_MAX);
        const p = { x: rand(0, canvas.width / (window.devicePixelRatio||1)), y: rand(0, canvas.height / (window.devicePixelRatio||1)) };
        // keep initial spawn away from player
        if (dist2(p, ship.p) < 200 * 200) { i--; continue; }
        asts.push({ id: i, p, v: { x: rand(-AST_SPEED, AST_SPEED), y: rand(-AST_SPEED, AST_SPEED) }, r, rot: rand(0, TAU), rotv: rand(-0.8, 0.8) });
      }
      // spawn enemy every ENEMY_SPAWN_EVERY waves (scaled with wave)
      if (n % ENEMY_SPAWN_EVERY === 0) {
        const enemiesToAdd = 1 + Math.floor(n / (ENEMY_SPAWN_EVERY * 2));
        for (let i = 0; i < enemiesToAdd; i++) {
          const side = randInt(0, 4);
          const p: Vec2 = side === 0 ? { x: 20, y: rand(0, BASE_H) } : side === 1 ? { x: BASE_W - 20, y: rand(0, BASE_H) } : side === 2 ? { x: rand(0, BASE_W), y: 20 } : { x: rand(0, BASE_W), y: BASE_H - 20 };
          enemies.push({ id: Date.now() + i, p, v: { x: 0, y: 0 }, a: rand(0, TAU), fireCd: rand(0.3, 1.2), alive: true });
        }
      }
    };

    const restart = () => {
      localScore = 0; localWave = 1; localLives = 3; gameOver = false;
      ship.p = { x: BASE_W / 2, y: BASE_H / 2 }; ship.v = { x: 0, y: 0 }; ship.a = -Math.PI / 2; ship.alive = true; ship.inv = 2.5; ship.boost = MAX_BOOST;
      bullets = []; enemies = []; explosions = [];
      resetWave(localWave);
      setScore(0); setWave(1); setLives(3); setRunning(true); setPaused(false);
    };

    // spawn first wave on first run
    resetWave(localWave);
    setRunning(true);

    // Input
    const down = (e: KeyboardEvent) => { keys[e.key.toLowerCase()] = true; if (e.key === " " || e.key === "Spacebar") e.preventDefault(); };
    const up = (e: KeyboardEvent) => { keys[e.key.toLowerCase()] = false; };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);

    // Touch controls (mobile)
    const touchCleanups: Array<() => void> = [];
    const bindTouch = (
      id: string,
      key: string,
      hold: boolean = true,
      onTap?: () => void
    ) => {
      const el = document.getElementById(id);
      if (!el) return;
      const down = (e: PointerEvent) => {
        e.preventDefault();
        if (hold) (keys as Keys)[key] = true;
        (el as HTMLElement).classList.add("bg-white/20");
      };
      const upEv = (_e: PointerEvent) => {
        if (hold) (keys as Keys)[key] = false;
        (el as HTMLElement).classList.remove("bg-white/20");
        if (onTap) onTap();
      };
      el.addEventListener("pointerdown", down);
      el.addEventListener("pointerup", upEv);
      el.addEventListener("pointercancel", upEv);
      el.addEventListener("pointerleave", upEv);
      touchCleanups.push(() => {
        el.removeEventListener("pointerdown", down);
        el.removeEventListener("pointerup", upEv);
        el.removeEventListener("pointercancel", upEv);
        el.removeEventListener("pointerleave", upEv);
      });
    };

    bindTouch("btn-left", "arrowleft");
    bindTouch("btn-right", "arrowright");
    bindTouch("btn-up", "arrowup");
    bindTouch("btn-boost", "shift");
    bindTouch("btn-fire", " ", true); // space key
    bindTouch("btn-pause", "", false, () => setPaused(p => !p));
    bindTouch("btn-restart", "", false, () => restart());

    // Loop
    const step = (now: number) => {
      const dt = Math.min(0.033, (now - last) / 1000);
      last = now;
      if (!paused && !gameOver) update(dt);
      render();
      req = requestAnimationFrame(step);
    };

    const aimAngleAt = (from: Vec2, to: Vec2) => Math.atan2(to.y - from.y, to.x - from.x);

    const fire = (friendly: boolean, origin: Vec2, angle: number) => {
      const vv = { x: Math.cos(angle) * BULLET_SPEED + (friendly ? ship.v.x * 0.2 : 0), y: Math.sin(angle) * BULLET_SPEED + (friendly ? ship.v.y * 0.2 : 0) };
      bullets.push({ id: Date.now() + Math.random(), p: { x: origin.x + Math.cos(angle) * 16, y: origin.y + Math.sin(angle) * 16 }, v: vv, life: BULLET_LIFE, friendly });
    };

    const explode = (p: Vec2, size = 10) => {
      const parts = Array.from({ length: 12 }, () => ({ p: { x: p.x, y: p.y }, v: { x: rand(-120, 120), y: rand(-120, 120) }, life: rand(0.3, 0.8) }));
      explosions.push({ p, parts });
    };

    const killShip = () => {
      if (!ship.alive) return;
      explode(ship.p, 18);
      ship.alive = false; gameOver = true; localLives -= 1; setLives(prev => clamp(prev - 1, 0, 9));
      setTimeout(() => { if (localLives > 0) { ship.p = { x: BASE_W / 2, y: BASE_H / 2 }; ship.v = { x: 0, y: 0 }; ship.a = -Math.PI / 2; ship.alive = true; ship.inv = 2.5; gameOver = false; } }, 900);
    };

    const update = (dt: number) => {
      accTime += dt;
      // Controls
      const left = keys["arrowleft"] || keys["a"]; const right = keys["arrowright"] || keys["d"]; const upKey = keys["arrowup"] || keys["w"]; const shift = keys["shift"];
      if (keys["r"]) restart();
      if ((keys["p"])) { setPaused(p => !p); keys["p"] = false; }

      if (ship.alive) {
        if (left) ship.a -= SHIP_ROT * dt;
        if (right) ship.a += SHIP_ROT * dt;
        let acc = SHIP_ACC * (upKey ? 1 : 0);
        if (shift && ship.boost > 0) { acc += BOOST_ACC; ship.boost = clamp(ship.boost - BOOST_DECAY * dt, 0, MAX_BOOST); }
        else ship.boost = clamp(ship.boost + BOOST_RECOVER * dt, 0, MAX_BOOST);
        ship.v.x += Math.cos(ship.a) * acc * dt;
        ship.v.y += Math.sin(ship.a) * acc * dt;
        ship.v.x *= SHIP_FRICTION; ship.v.y *= SHIP_FRICTION;
        ship.p.x += ship.v.x * dt; ship.p.y += ship.v.y * dt;
        wrap(ship.p, BASE_W, BASE_H);

        // Shooting
        fireCd -= dt;
        if ((keys[" "] || keys["space"]) && fireCd <= 0) { fire(true, ship.p, ship.a); fireCd = FIRE_CD; }
        if (ship.inv > 0) ship.inv -= dt;
      }

      // Bullets
      bullets.forEach(b => { b.p.x += b.v.x * dt; b.p.y += b.v.y * dt; b.life -= dt; wrap(b.p, BASE_W, BASE_H); });
      bullets = bullets.filter(b => b.life > 0);

      // Asteroids
      asts.forEach(a => { a.p.x += a.v.x * dt; a.p.y += a.v.y * dt; a.rot += a.rotv * dt; wrap(a.p, BASE_W, BASE_H); });

      // Enemies AI
      enemies.forEach(e => {
        if (!e.alive) return;
        const desired = aimAngleAt(e.p, ship.p);
        // turn towards player
        const diff = ((desired - e.a + Math.PI) % (TAU)) - Math.PI;
        e.a += clamp(diff, -2.4 * dt, 2.4 * dt);
        // thrust towards player
        e.v.x += Math.cos(e.a) * (ENEMY_SPEED * 0.8) * dt;
        e.v.y += Math.sin(e.a) * (ENEMY_SPEED * 0.8) * dt;
        e.v.x *= 0.985; e.v.y *= 0.985;
        e.p.x += e.v.x * dt; e.p.y += e.v.y * dt; wrap(e.p, BASE_W, BASE_H);
        // fire
        e.fireCd -= dt;
        if (e.fireCd <= 0 && ship.alive) { fire(false, e.p, e.a + rand(-0.12, 0.12)); e.fireCd = ENEMY_FIRE_CD + rand(-0.25, 0.35); }
      });

      // Collisions
      const S2 = 14 * 14; // ship approximate radius squared
      for (const a of asts) {
        if (ship.alive && ship.inv <= 0 && dist2(a.p, ship.p) < (a.r + 10) * (a.r + 10)) { killShip(); break; }
      }

      // bullets with asteroids / enemies / ship
      bullets.forEach(b => {
        if (b.friendly) {
          // hit asteroid
          for (const a of asts) {
            if (dist2(b.p, a.p) < (a.r + 2) * (a.r + 2)) {
              b.life = 0; localScore += Math.round(10 + (AST_R_MAX - a.r)); setScore(localScore);
              explode(b.p, 8);
              // split asteroid if big
              if (a.r > 34) {
                for (let i = 0; i < 2; i++) {
                  asts.push({ id: Date.now() + Math.random(), p: { x: a.p.x, y: a.p.y }, v: { x: rand(-AST_SPEED*1.1, AST_SPEED*1.1), y: rand(-AST_SPEED*1.1, AST_SPEED*1.1) }, r: a.r * 0.6, rot: rand(0, TAU), rotv: rand(-1, 1) });
                }
              }
              a.r = 0; // mark for removal
              break;
            }
          }
        } else {
          // enemy bullet hitting player
          if (ship.alive && ship.inv <= 0 && dist2(b.p, ship.p) < S2) {
            b.life = 0; killShip();
          }
        }
      });

      // bullets vs enemies (player shooting)
      bullets.forEach(b => {
        if (!b.friendly) return;
        for (const e of enemies) {
          if (!e.alive) continue;
          if (dist2(b.p, e.p) < 16 * 16) {
            e.alive = false; b.life = 0; localScore += 100; setScore(localScore); explode(e.p, 14);
          }
        }
      });

      // clean up
      asts = asts.filter(a => a.r > 0.1);
      enemies = enemies.filter(e => e.alive || Math.random() > 0.0001);

      // explosions
      explosions.forEach(ex => ex.parts.forEach(pt => { pt.p.x += pt.v.x * dt; pt.p.y += pt.v.y * dt; pt.life -= dt; }));
      explosions = explosions.filter(ex => ex.parts.some(pt => pt.life > 0));

      // next wave
      if (asts.length === 0 && enemies.every(e => !e.alive)) {
        localWave += 1; setWave(localWave);
        resetWave(localWave);
      }
    };

    const render = () => {
      const w = canvas.width / (window.devicePixelRatio || 1);
      const h = canvas.height / (window.devicePixelRatio || 1);
      // starfield background
      ctx.fillStyle = "#06080e"; ctx.fillRect(0, 0, w, h);
      // subtle stars
      ctx.save();
      ctx.globalAlpha = 0.5;
      for (let i = 0; i < 60; i++) {
        const x = (i * 157 % w) + (accTime * 7 % 1);
        const y = (i * 263 % h);
        ctx.fillStyle = i % 7 === 0 ? "#9be7ff" : "#ffffff";
        ctx.fillRect((x + i*13) % w, (y + i*17) % h, 1, 1);
      }
      ctx.restore();

      // draw asteroids
      for (const a of asts) drawAsteroid(ctx, a.p.x, a.p.y, a.r, a.rot);

      // draw enemies
      enemies.forEach(e => { if (e.alive) drawEnemy(ctx, e.p.x, e.p.y, e.a); });

      // draw ship (blink while invincible)
      if (ship.alive && (ship.inv <= 0 || Math.floor(accTime * 10) % 2 === 0)) drawShip(ctx, ship.p.x, ship.p.y, ship.a);

      // bullets
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
      bullets.forEach(b => { ctx.beginPath(); ctx.moveTo(b.p.x, b.p.y); ctx.lineTo(b.p.x - b.v.x * 0.02, b.p.y - b.v.y * 0.02); ctx.stroke(); });

      // explosions
      explosions.forEach(ex => {
        ex.parts.forEach(pt => { if (pt.life > 0) { ctx.fillStyle = `rgba(255,${200 + Math.floor(rand(-25,25))},120,${clamp(pt.life,0,0.9)})`; ctx.fillRect(pt.p.x, pt.p.y, 2, 2); } });
      });

      // HUD
      ctx.fillStyle = "#cfe7ff"; ctx.font = "14px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(`Score ${localScore.toString().padStart(6,"0")}`, 12, 20);
      ctx.fillText(`Wave ${localWave}`, 12, 40);
      ctx.fillText(`Lives ${localLives}`, 12, 60);
      // boost meter
      ctx.fillText("Boost", 12, h - 24);
      ctx.strokeStyle = "#8fbbe7"; ctx.strokeRect(62, h - 36, 160, 16);
      ctx.fillStyle = "#9be7ff"; ctx.fillRect(62, h - 36, 160 * ship.boost, 16);

      if (paused) {
        ctx.fillStyle = "rgba(0,0,0,0.45)"; ctx.fillRect(0,0,w,h);
        ctx.fillStyle = "#fff"; ctx.font = "bold 32px system-ui, -apple-system"; ctx.fillText("PAUSED", w/2 - 64, h/2 - 12);
      }

      if ((gameOver && !ship.alive) || localLives <= 0) {
        ctx.fillStyle = "rgba(0,0,0,0.6)"; ctx.fillRect(0,0,w,h);
        ctx.fillStyle = "#fff";
        ctx.font = "bold 30px system-ui, -apple-system";
        ctx.fillText("Game Over", w/2 - 90, h/2 - 30);
        ctx.font = "16px ui-monospace";
        ctx.fillText("Press R to restart", w/2 - 90, h/2 + 2);
      } else if (!running) {
        ctx.fillStyle = "rgba(0,0,0,0.55)"; ctx.fillRect(0,0,w,h);
        ctx.fillStyle = "#fff"; ctx.font = "bold 24px system-ui, -apple-system";
        ctx.fillText("2D Space Game", w/2 - 100, h/2 - 40);
        ctx.font = "14px ui-monospace";
        ctx.fillText("←/→ rotate, ↑ thrust, SPACE shoot, Shift boost", w/2 - 190, h/2 - 12);
        ctx.fillText("P pause, R restart", w/2 - 80, h/2 + 8);
      }
    };

    let req = requestAnimationFrame(step);

    const onClick = () => { if (!running) setRunning(true); };
    canvas.addEventListener("click", onClick);

    // public controls for UI buttons
    window.restartGame = restart;
    window.togglePause = () => setPaused((p) => !p);

    return () => {
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      cancelAnimationFrame(req);
      canvas.removeEventListener("click", onClick);
    };
  }, [paused, running]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-start bg-[#02040a] text-white">
      <div className="w-full max-w-[1100px] px-3 pt-4 pb-2 flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">🚀 Space Game</h1>
        <div className="flex gap-2 text-sm">
          <button className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20" onClick={() => window.restartGame?.()}>Restart (R)</button>
          <button className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20" onClick={() => window.togglePause?.()}>Pause (P)</button>
        </div>
      </div>
      <canvas ref={canvasRef} className="rounded-2xl shadow-[0_8px_40px_rgba(0,0,0,0.5)] border border-white/10" />

      {/* Mobile touch controls (shown on small screens) */}
      <div className="md:hidden fixed bottom-3 left-0 right-0 px-3 flex items-end justify-between gap-3 pointer-events-none select-none">
        <div className="flex gap-2 pointer-events-auto">
          <button id="btn-left" className="w-16 h-16 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 touch-none">←</button>
          <button id="btn-right" className="w-16 h-16 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 touch-none">→</button>
          <button id="btn-up" className="w-16 h-16 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 touch-none">↑</button>
        </div>
        <div className="flex gap-2 pointer-events-auto">
          <button id="btn-fire" className="w-20 h-20 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 touch-none text-lg font-semibold">FIRE</button>
          <button id="btn-boost" className="w-16 h-16 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 touch-none text-xs">BOOST</button>
          <button id="btn-pause" className="w-14 h-14 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 touch-none text-[11px]">PAUSE</button>
          <button id="btn-restart" className="w-14 h-14 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 touch-none text-[10px]">RESTART</button>
        </div>
      </div>
      <p className="mt-3 text-xs text-white/50">Controls: ←/→ rotate, ↑ thrust, Space shoot, Shift boost. Clear waves, avoid collisions, survive!</p>
    </div>
  );
}
