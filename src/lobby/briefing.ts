// Mission briefing before the first daily launch of a patrol day (owner: WS-B).
// Pure logic (shouldShow, briefingModel) is tested in node; the overlay only maps
// the model to DOM. No gameplay change: nothing is passed to startRun, no grace
// window. Switch: ui.lobby.briefing (client, default off; needs ui.lobby.enabled).

import type { FunnelParams, LobbyParams } from "../flags";
import { glyphSvg } from "../mutatorGlyphs";

export interface BriefingContext {
  patrolDate: string;
  patrolNumber: number;
  mutators: { id?: string; name: string; subline: string; hudRule: string; tags: string[] }[];
  quick: boolean;
  mode: "daily" | "training" | "classic" | "ironrain" | "tutorial" | "firstFlight";
  archive: boolean;
  preview: boolean;
  effects: "full" | "lite";
  shake: boolean;
  params: LobbyParams | null;
  /** Optional `ui.funnel` params; when ON, `briefingMs` overrides the legacy 4000 ms auto-arm. */
  funnel?: FunnelParams | null;
  /** Native play and Capacitor pass false: the briefing is web only. */
  allowed: boolean;
  /** Plays the briefing stamp sound (the audio module's briefingStamp). */
  playStamp: () => void;
}

/** Design constants (timings, caps, storage key). */
export const BRIEFING_MS = 4000;
export const FUNNEL_BRIEFING_MS = 1400;
export const SKIP_AFTER_MS = 600;
export const BRIEFING_MAX_ROWS = 3;
export const BRIEFING_STORAGE_KEY = "orion.briefing.v1";
export const BRIEFING_SKIP_CUE = "TAP TO LAUNCH";
const TITLE_MAX = 140;
const SAME_RUN_LINE = "SAME RUN FOR EVERY PILOT TODAY";

export interface BriefingRow {
  title: string;
  detail: string;
}

export interface BriefingModel {
  header: string;
  patrolLine: string;
  /** Single-mutator day: the one name. Sunday: the names joined with " + ". */
  names: string[];
  /** Real mutator glyph SVGs from `glyphSvg(mutator.id)` (never a hardcoded bolt). */
  emblems: string[];
  rows: BriefingRow[];
  sameRunLine: string | null;
  skipCue: string;
  previewTag: boolean;
  briefingMs: number;
  skipAfterMs: number;
  animate: boolean;
  shake: boolean;
}

function readSeen(): string | null {
  try {
    return localStorage.getItem(BRIEFING_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeSeen(date: string): void {
  try {
    localStorage.setItem(BRIEFING_STORAGE_KEY, date);
  } catch {
    // private mode: the briefing may show again, harmless
  }
}

/**
 * First daily launch of the patrol day only. `seen` is injectable for node tests;
 * the default reads localStorage.
 */
export function shouldShow(ctx: BriefingContext, seen: string | null = readSeen()): boolean {
  return (
    ctx.allowed &&
    ctx.params?.briefing === true &&
    ctx.mode === "daily" &&
    !ctx.archive &&
    !ctx.quick &&
    seen !== ctx.patrolDate
  );
}

/** Whether LAUNCH writes the patrol-date key: previews never do. */
export function shouldRecordSeen(ctx: BriefingContext, go: boolean): boolean {
  return go && !ctx.preview;
}

/** Sentences of a mutator subline, trimmed. */
export function sublineSentences(subline: string): string[] {
  return subline
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function clip(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

/** The short rule line of a mutator (<= 44 chars). Falls back to the first subline sentence only if a mutator has none. */
function ruleLine(m: BriefingContext["mutators"][number]): string {
  const rule = m.hudRule.trim();
  return rule || clip((sublineSentences(m.subline)[0] ?? "").replace(/\.$/, ""), TITLE_MAX);
}

/**
 * One row per mutator, from its short `hudRule`. One mutator: the rule is the
 * row. Several (Sunday): the name with its rule under it. No other mutator
 * field is short enough for a supporting row, so there are none.
 */
export function briefingRows(mutators: BriefingContext["mutators"]): BriefingRow[] {
  if (mutators.length === 0) return [];
  if (mutators.length === 1) return [{ title: ruleLine(mutators[0]), detail: "" }];
  return mutators.slice(0, BRIEFING_MAX_ROWS).map((m) => ({ title: m.name, detail: ruleLine(m) }));
}

function mutatorSlug(m: BriefingContext["mutators"][number]): string {
  if (m.id && m.id.trim()) return m.id.trim();
  return m.name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function briefingModel(ctx: BriefingContext): BriefingModel {
  const animate = ctx.effects === "full";
  const rawMs = ctx.funnel ? (typeof ctx.funnel.briefingMs === "number" ? ctx.funnel.briefingMs : FUNNEL_BRIEFING_MS) : BRIEFING_MS;
  const briefingMs = Math.max(600, Math.min(4000, Math.round(rawMs)));
  const skipAfterMs = Math.min(SKIP_AFTER_MS, Math.round(briefingMs * 0.45));
  const emblems =
    ctx.mutators.length > 0
      ? ctx.mutators.slice(0, 2).map((m) => glyphSvg(mutatorSlug(m)))
      : [glyphSvg("orion")];
  return {
    header: "INCOMING TRANSMISSION",
    patrolLine: `PATROL #${ctx.patrolNumber} · ${ctx.patrolDate}`,
    names: ctx.mutators.map((m) => m.name),
    emblems,
    rows: briefingRows(ctx.mutators),
    sameRunLine: ctx.mutators.length > 0 ? SAME_RUN_LINE : null,
    skipCue: BRIEFING_SKIP_CUE,
    previewTag: ctx.preview,
    briefingMs,
    skipAfterMs,
    animate,
    shake: animate && ctx.shake,
  };
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** The flight this briefing led to took off: its patrol date is written, never for previews. */
export function recordSeen(ctx: BriefingContext): void {
  if (shouldRecordSeen(ctx, true)) writeSeen(ctx.patrolDate);
}

let goBack: (() => void) | null = null;

/** Close the open briefing, if any, exactly as its BACK button does. */
export function cancelBriefing(): void {
  goBack?.();
}

/**
 * Show the briefing. Resolves true on LAUNCH (tap or Space), false on Escape, the BACK button or
 * cancelBriefing(). Writes nothing: see recordSeen().
 */
export async function maybeShowBriefing(ctx: BriefingContext): Promise<boolean> {
  // briefing.css is a static import in main.ts (node tests load this file without CSS).
  const model = briefingModel(ctx);
  const host = document.getElementById("ui") ?? document.body;
  return new Promise<boolean>((resolve) => {
    const root = el("div", "screen briefing" + (model.animate ? " briefing-anim" : " briefing-static"));
    root.style.setProperty("--bf-dur", `${model.briefingMs}ms`);
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "Mission briefing");

    // touch equivalent of Escape: back to the lobby, nothing spent, seen key untouched
    const back = el("button", "briefing-back", "\u2039 BACK");
    back.type = "button";
    back.setAttribute("aria-label", "Back to the lobby");
    root.append(back);

    const head = el("div", "briefing-head");
    head.append(el("div", "briefing-kicker", model.header), el("div", "briefing-patrol", model.patrolLine));
    if (model.previewTag) head.append(el("div", "briefing-preview", "PREVIEW"));
    root.append(head);

    const emblem = el("div", "briefing-emblem" + (model.emblems.length > 1 ? " briefing-emblem-double" : ""));
    emblem.innerHTML = model.emblems.join("");
    root.append(emblem);

    const cond = el("div", "briefing-cond");
    cond.append(el("div", "briefing-cond-label", model.names.length > 1 ? "TODAY'S CONDITIONS" : "TODAY'S CONDITION"));
    const nameEl = el("div", "briefing-name" + (model.shake ? " briefing-shake" : ""), model.names.join(" + "));
    cond.append(nameEl);
    root.append(cond);

    const rows = el("div", "briefing-rows");
    model.rows.forEach((r, i) => {
      const row = el("div", "briefing-row");
      row.style.setProperty("--bf-i", String(i));
      row.append(el("div", "briefing-row-title", r.title));
      if (r.detail) row.append(el("div", "briefing-row-detail", r.detail));
      rows.append(row);
    });
    root.append(rows);

    const foot = el("div", "briefing-foot");
    if (model.sameRunLine) foot.append(el("div", "briefing-same", model.sameRunLine));
    const launch = el("button", "briefing-launch", "LAUNCH");
    launch.type = "button";
    foot.append(launch);
    root.append(foot);
    root.append(el("div", "briefing-skip-cue", model.skipCue));

    let done = false;
    let ready = false; // LAUNCH state: everything resolved
    const timers: number[] = [];
    const finish = (go: boolean): void => {
      if (done) return;
      done = true;
      for (const t of timers) window.clearTimeout(t);
      window.removeEventListener("keydown", onKey, true);
      root.remove();
      goBack = null;
      resolve(go);
    };
    goBack = () => finish(false);
    const toLaunch = (): void => {
      if (ready) return;
      ready = true;
      root.classList.add("briefing-ready");
      if (document.activeElement !== back) launch.focus({ preventScroll: true });
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.code === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        finish(false);
      } else if (e.code === "Space" || e.code === "Enter") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        if (e.target === back) finish(false); // the focused button is the one pressed
        else if (ready) finish(true);
        else if (performance.now() - shownAt >= model.skipAfterMs) toLaunch();
      }
    };
    const shownAt = performance.now();
    back.addEventListener("pointerdown", (e) => e.stopPropagation());
    back.addEventListener("click", (e) => {
      e.stopPropagation();
      finish(false);
    });
    launch.addEventListener("click", (e) => {
      e.stopPropagation();
      if (ready) finish(true);
    });
    root.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (!ready && performance.now() - shownAt >= model.skipAfterMs) finish(true);
    });
    window.addEventListener("keydown", onKey, true);

    host.append(root);
    if (model.animate) {
      // name stamps in at ~35% of the sequence
      timers.push(window.setTimeout(() => ctx.playStamp(), Math.round(model.briefingMs * 0.35)));
      timers.push(window.setTimeout(toLaunch, model.briefingMs));
    } else {
      // lite / reduced motion: static card, ready at once
      toLaunch();
    }
  });
}
