/** Mouse and keyboard, gathered between frames. */
export interface FrameInput {
  keys: ReadonlySet<string>;
  /** Pixels dragged with the left button (top view: pan). */
  pan: { x: number; y: number };
  /** Pixels dragged with the right button (top view: rotate and tilt). */
  rotate: { x: number; y: number };
  /** Mouse movement while the pointer is locked (first person: look). */
  look: { x: number; y: number };
  /** Wheel delta (top view: zoom). */
  wheel: number;
}

/**
 * A mouse button going down (`press`), or released without having been dragged (`click`). Both
 * are reported; who listens picks one.
 */
export type ButtonEvent = (button: number, kind: 'press' | 'click') => void;

/** Pixels a button may move and still count as a click. */
const CLICK_SLOP = 6;

export class Input {
  readonly keys = new Set<string>();
  private pan = { x: 0, y: 0 };
  private rotate = { x: 0, y: 0 };
  private look = { x: 0, y: 0 };
  private wheel = 0;
  private button = -1;
  private readonly off: (() => void)[] = [];
  /** Per held button: how far the mouse has moved since it went down. */
  private readonly held = new Map<number, number>();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    /** Called once per key press (not on repeat) for toggles such as V, P, T. */
    private readonly onKey: (code: string) => void,
    onButton: ButtonEvent = () => {},
  ) {
    const on = <K extends keyof WindowEventMap>(target: Window | HTMLElement, type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      target.addEventListener(type, fn as EventListener, opts);
      this.off.push(() => target.removeEventListener(type, fn as EventListener));
    };
    on(window, 'keydown', (e) => {
      if (isTyping(e.target)) return;
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      this.keys.add(e.code);
      if (!e.repeat) this.onKey(e.code);
    });
    on(window, 'keyup', (e) => this.keys.delete(e.code));
    on(window, 'blur', () => {
      this.keys.clear();
      this.held.clear();
    });
    // Mouse events, not pointer events: a second button pressed while one is held gets no
    // pointerdown.
    on(canvas, 'mousedown', (e) => {
      this.held.set(e.button, 0);
      onButton(e.button, 'press');
    });
    on(window, 'mouseup', (e) => {
      const moved = this.held.get(e.button);
      this.held.delete(e.button);
      if (moved !== undefined && moved <= CLICK_SLOP) onButton(e.button, 'click');
    });
    on(window, 'mousemove', (e) => {
      for (const [button, moved] of this.held) this.held.set(button, moved + Math.abs(e.movementX) + Math.abs(e.movementY));
    });
    on(canvas, 'pointerdown', (e) => {
      this.button = e.button;
      // Keeps a drag going outside the canvas. Not allowed (it throws) while the mouse is captured.
      if (!this.pointerLocked) canvas.setPointerCapture(e.pointerId);
    });
    on(canvas, 'pointerup', (e) => {
      this.button = -1;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    });
    on(canvas, 'pointermove', (e) => {
      if (this.pointerLocked) {
        this.look.x += e.movementX;
        this.look.y += e.movementY;
      } else if (this.button === 0) {
        this.pan.x += e.movementX;
        this.pan.y += e.movementY;
      } else if (this.button === 2) {
        this.rotate.x += e.movementX;
        this.rotate.y += e.movementY;
      }
    });
    on(canvas, 'wheel', (e) => {
      e.preventDefault();
      this.wheel += e.deltaY;
    }, { passive: false });
    on(canvas, 'contextmenu', (e) => e.preventDefault());
  }

  get pointerLocked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  /** Everything gathered since the last call; resets the accumulators. */
  consume(): FrameInput {
    const out: FrameInput = { keys: this.keys, pan: this.pan, rotate: this.rotate, look: this.look, wheel: this.wheel };
    this.pan = { x: 0, y: 0 };
    this.rotate = { x: 0, y: 0 };
    this.look = { x: 0, y: 0 };
    this.wheel = 0;
    return out;
  }

  dispose(): void {
    for (const f of this.off) f();
  }
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA');
}
