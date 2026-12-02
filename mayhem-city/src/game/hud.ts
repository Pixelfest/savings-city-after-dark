import { DETAIL_LEVELS, type DetailLevel } from '../core/detail';

export interface HudState {
  scenario: string;
  seed: number;
  view: string;
  projection: string;
  timeScale: number;
  paused: boolean;
  time: number;
  fps: number;
  detail: DetailLevel;
  pointerLocked: boolean;
  captureRefused: boolean;
  ammo: number;
  magazineSize: number;
  reloading: boolean;
}

const HELP = `
<b>Always</b> V first person / top view · P pause · . one step (paused) · T slow motion · [ ] slower / faster · G grid · H hide help
<b>Top view</b> WASD / arrows pan · drag pan · right-drag rotate &amp; tilt · wheel zoom · Q / E rotate · O orthographic · F find yourself
<b>First person</b> click to capture the mouse (Esc releases it) · WASD walk · Shift run · Space jump · left click shoot · right click reload`;

/** The overlay: status line, help, detail picker, crosshair and errors. English UI. */
export class Hud {
  private readonly status: HTMLDivElement;
  private readonly help: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly crosshair: HTMLDivElement;
  private readonly errors: HTMLDivElement;
  private readonly ammo: HTMLDivElement;
  private readonly detail: HTMLSelectElement;
  private last = '';

  constructor(root: HTMLElement, onDetail: (level: DetailLevel) => void) {
    root.innerHTML = `
      <div class="hud-bar"><div class="hud-status"></div>
        <a class="hud-link" href="./scenarios.html">Scenarios</a>
        <label class="hud-detail">Detail <select>${DETAIL_LEVELS.map((d) => `<option value="${d}">${d}</option>`).join('')}</select></label></div>
      <div class="hud-help">${HELP.trim().replace(/\n/g, '<br>')}</div>
      <div class="hud-hint"></div>
      <div class="hud-crosshair"></div>
      <div class="hud-ammo"></div>
      <div class="hud-errors"></div>`;
    this.status = root.querySelector('.hud-status')!;
    this.help = root.querySelector('.hud-help')!;
    this.hint = root.querySelector('.hud-hint')!;
    this.crosshair = root.querySelector('.hud-crosshair')!;
    this.errors = root.querySelector('.hud-errors')!;
    this.ammo = root.querySelector('.hud-ammo')!;
    this.detail = root.querySelector('select')!;
    this.detail.addEventListener('change', () => {
      onDetail(this.detail.value as DetailLevel);
      this.detail.blur();
    });
  }

  toggleHelp(): void {
    this.help.hidden = !this.help.hidden;
  }

  update(s: HudState): void {
    const speed = s.paused ? 'paused' : s.timeScale === 1 ? '1×' : `${s.timeScale}× ${s.timeScale < 1 ? 'slow motion' : 'fast'}`;
    const text = `Mayhem City · ${s.scenario} · seed ${s.seed} · ${s.view === 'fps' ? 'first person' : `top view (${s.projection})`} · ${speed} · t ${s.time.toFixed(1)} s · ${Math.round(s.fps)} fps`;
    const key = `${text}|${s.detail}|${s.view}|${s.pointerLocked}|${s.captureRefused}|${s.ammo}|${s.reloading}`;
    if (key === this.last) return;
    this.last = key;
    this.status.textContent = text;
    this.detail.value = s.detail;
    this.crosshair.hidden = s.view !== 'fps';
    this.ammo.hidden = s.view !== 'fps';
    this.ammo.textContent = s.reloading ? 'Reloading…' : `${s.ammo} / ${s.magazineSize}`;
    this.hint.hidden = !(s.view === 'fps' && !s.pointerLocked);
    this.hint.textContent = s.captureRefused
      ? 'Mouse capture is not available right now: drag to look around'
      : 'Click to capture the mouse';
  }

  showError(message: string): void {
    const line = document.createElement('div');
    line.textContent = message;
    this.errors.append(line);
  }
}
