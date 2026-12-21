import { FIXED_DT } from "../config";
import { spawnDroneDirect } from "../enemies";
import { resizeWorld } from "../gameState";
import { autopilot } from "./autopilot";
import { spawnCharger } from "./charger";
import { LabRun } from "./labSim";

/**
 * Start-screen demo: the real engine and the real charger, flown by the
 * scripted pilot in a sandbox world. A swarm drifts in, the red charger
 * telegraphs, locks and dashes, and the pilot keeps the swarm between them
 * so the dash clears it. Silent, unscored, never stored. When the demo
 * pilot is hit the scene simply starts over.
 */
const SWARM_TARGET = 18;
const SPAWN_EVERY = 0.32;
const CHARGER_GAP = 1.6;
const DEMO_CRUISE = 6;
const DEMO_DATE = "demo";

export class Demo {
  run: LabRun;
  private spawnTimer = 0;
  private chargerTimer = 1.0;
  private angle = Math.PI * 0.15;

  constructor(private viewW: number, private viewH: number) {
    this.run = this.fresh();
  }

  private fresh(): LabRun {
    const run = new LabRun({
      viewW: this.viewW,
      viewH: this.viewH,
      date: DEMO_DATE,
      records: { date: DEMO_DATE, flights: [], taught: true },
      sandbox: true,
      teachHint: false,
    });
    const w = run.world;
    // a loose swarm off to one side, the ship on the other: the first dash
    // comes in behind the pilot and the swarm sits on its line
    w.ship.x = -w.viewW * 0.12;
    w.ship.y = -w.viewH * 0.08;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r = 0.6 + (i % 3) * 0.45;
      spawnDroneDirect(w, w.viewW * 0.2 + Math.cos(a) * r, w.viewH * 0.05 + Math.sin(a) * r, 0.9, 0.7);
    }
    this.spawnTimer = 0;
    this.chargerTimer = 1.0;
    return run;
  }

  resize(viewW: number, viewH: number): void {
    this.viewW = viewW;
    this.viewH = viewH;
    resizeWorld(this.run.world, viewW, viewH);
  }

  /** One fixed step. Lab and engine events are left for the caller to draw. */
  step(): void {
    const w = this.run.world;
    if (w.phase === "dead") {
      this.run = this.fresh();
      return;
    }
    if (w.phase === "playing") {
      this.spawnTimer -= FIXED_DT;
      const alive = w.drones.filter((d) => d.alive).length;
      if (this.spawnTimer <= 0 && alive < SWARM_TARGET) {
        this.spawnTimer = SPAWN_EVERY;
        this.spawnAtEdge();
      }
      if (this.run.chargers.length === 0) {
        this.chargerTimer -= FIXED_DT;
        if (this.chargerTimer <= 0) {
          this.chargerTimer = CHARGER_GAP;
          // walk the entry angle around the field so the demo varies
          this.angle += Math.PI * (0.55 + Math.random() * 0.5);
          spawnCharger(this.run.chargers, w, { angle: this.angle, dashes: 2, warn: 0.8 }, this.run.chargerStats);
        }
      }
    }
    // the demo pilot shaves drones between charger attacks: two shaves open FOCUS on the menu too
    this.run.step(w.phase === "playing" ? autopilot(this.run, DEMO_CRUISE, { skim: true }) : autopilot(this.run, 0));
  }

  private spawnAtEdge(): void {
    const w = this.run.world;
    const hw = w.viewW / 2 - 0.6;
    const hh = w.viewH / 2 - 0.6;
    for (let tries = 0; tries < 6; tries++) {
      const side = Math.floor(Math.random() * 4);
      const u = Math.random() * 2 - 1;
      const x = side < 2 ? (side === 0 ? -hw : hw) : u * hw;
      const y = side < 2 ? u * hh : side === 2 ? -hh : hh;
      if (Math.hypot(x - w.ship.x, y - w.ship.y) < 4) continue;
      spawnDroneDirect(w, x, y, 0.9, 0.75);
      w.events.push({ type: "droneSpawn", x, y });
      return;
    }
  }
}
