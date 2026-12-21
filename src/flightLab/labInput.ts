import { DIRECT_CRUISE } from "../config";
import { Input, type InputState, type TouchStickView } from "../input";

const STICK_RANGE_PX = 60;
const STICK_DEADZONE_PX = 8;

/**
 * Flight Lab controls: the shipping `Input` (WASD/arrows, touch drag stick,
 * focus-safe key handling) plus a mouse / trackpad / pen drag stick, which
 * the shipping game does not have. Pointer drags start only on the canvas,
 * so taps on the lab's buttons never become flight input.
 */
export class LabInput {
  readonly base: Input;
  private pointerId: number | null = null;
  private origin = { x: 0, y: 0 };
  private pos = { x: 0, y: 0 };
  mouseUsed = false;
  /** Flight input is accepted only while a flight is live. */
  enabled = false;

  constructor(canvas: HTMLCanvasElement) {
    this.base = new Input(canvas);
    this.base.inertia = false; // the shipping default: direct control
    this.base.cruiseSpeed = DIRECT_CRUISE.med;
    canvas.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch" || !this.enabled) return; // touch: the shipping stick
      if (e.button !== 0) return;
      e.preventDefault();
      this.mouseUsed = true;
      this.pointerId = e.pointerId;
      this.origin = { x: e.clientX, y: e.clientY };
      this.pos = { x: e.clientX, y: e.clientY };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // capture is a nicety
      }
    });
    canvas.addEventListener("pointermove", (e) => {
      if (e.pointerId !== this.pointerId) return;
      this.pos = { x: e.clientX, y: e.clientY };
      const dx = this.pos.x - this.origin.x;
      const dy = this.pos.y - this.origin.y;
      const d = Math.hypot(dx, dy);
      if (d > STICK_RANGE_PX) {
        const k = STICK_RANGE_PX / d;
        this.origin = { x: this.pos.x - dx * k, y: this.pos.y - dy * k };
      }
    });
    const end = (e: PointerEvent): void => {
      if (e.pointerId === this.pointerId) this.pointerId = null;
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    canvas.addEventListener("lostpointercapture", end);
    window.addEventListener("blur", () => (this.pointerId = null));
  }

  /** Drop any held stick (pause, menus, retry). */
  release(): void {
    this.pointerId = null;
  }

  get touchUsed(): boolean {
    return this.base.touchUsed;
  }

  sample(): InputState {
    const s = this.base.sample();
    if (!this.enabled) return { ...s, moveVector: { x: 0, y: 0 }, turn: 0, thrust: 0, heading: null };
    if (this.pointerId === null) return s;
    const dx = this.pos.x - this.origin.x;
    const dy = this.pos.y - this.origin.y;
    const d = Math.hypot(dx, dy);
    if (d <= STICK_DEADZONE_PX) return { ...s, moveVector: { x: 0, y: 0 } };
    const mag = Math.min(1, (d - STICK_DEADZONE_PX) / (STICK_RANGE_PX - STICK_DEADZONE_PX));
    return { ...s, moveVector: { x: (dx / d) * mag, y: (-dy / d) * mag } };
  }

  /** Stick overlay: touch stick from the shipping Input, or the mouse stick. */
  stickView(): TouchStickView | null {
    if (!this.enabled) return null;
    if (this.pointerId !== null) {
      return { active: true, originX: this.origin.x, originY: this.origin.y, stickX: this.pos.x, stickY: this.pos.y };
    }
    const t = this.base.getTouchView();
    return t.active ? t : null;
  }
}
