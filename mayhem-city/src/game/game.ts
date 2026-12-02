import type { CitySource } from '../core/citySource';
import { nextTimeScale } from '../core/clock';
import { DETAIL, saveDetailLevel, type DetailLevel } from '../core/detail';
import { World } from '../core/world';
import { PeopleModule } from '../people/people';
import { PlayerModule, idleIntent } from '../player/player';
import { getScenario, type Scenario } from '../scenarios';
import { GroundModule } from '../world/ground';
import { CameraRig, type Projection, type ViewMode } from './cameraRig';
import { Hud } from './hud';
import { Input } from './input';
import { startLoop } from './loop';
import { Renderer } from './renderer';

export interface GameOptions {
  canvas: HTMLCanvasElement;
  hudRoot: HTMLElement;
  citySource: CitySource;
  scenario: string;
  /** Overrides the city's seed. */
  seed?: number;
  detail: DetailLevel;
  view?: ViewMode;
  projection?: Projection;
  /** Start paused (tests do this, then use mc.step). */
  paused?: boolean;
}

/** Ties the world to the page: rendering, cameras, input, HUD and the frame loop. */
export class Game {
  /** Set while a test drives the player (`mc.setInput`); the keyboard is ignored then. */
  inputOverride = false;
  readonly errors: string[] = [];
  private stopLoop: (() => void) | null = null;
  private fps = 60;

  private constructor(
    readonly scenario: Scenario,
    readonly world: World,
    readonly renderer: Renderer,
    readonly rig: CameraRig,
    readonly hud: Hud,
    readonly input: Input,
    readonly player: PlayerModule,
    readonly people: PeopleModule,
    readonly ground: GroundModule,
    private readonly canvas: HTMLCanvasElement,
    public detail: DetailLevel,
  ) {}

  static async create(o: GameOptions): Promise<Game> {
    const scenario = getScenario(o.scenario);
    const city = await o.citySource.load(scenario.city);
    const world = await World.create(city, o.seed ?? city.seed);
    const ground = await world.add(new GroundModule());
    const people = await world.add(new PeopleModule());
    const player = await world.add(new PlayerModule());

    const renderer = new Renderer(o.canvas, world.scene, DETAIL[o.detail]);
    const rig = new CameraRig();
    rig.setViewDistance(DETAIL[o.detail].viewDistance);
    let game: Game | null = null;
    const hud = new Hud(o.hudRoot, (level) => game?.setDetail(level));
    const input = new Input(o.canvas, (code) => game?.onKey(code));
    game = new Game(scenario, world, renderer, rig, hud, input, player, people, ground, o.canvas, o.detail);

    world.clock.paused = !!o.paused;
    rig.mode = o.view ?? scenario.view ?? 'top';
    rig.projection = o.projection ?? scenario.projection ?? 'perspective';
    rig.lookAt(player.position.x, player.position.z - 3);
    o.canvas.addEventListener('click', () => {
      if (rig.mode === 'fps' && !input.pointerLocked) void o.canvas.requestPointerLock?.();
    });
    window.addEventListener('resize', () => game?.resize());
    game.resize();
    await scenario.setup?.(game);
    game.render();
    return game;
  }

  start(): void {
    this.stopLoop ??= startLoop((dt) => this.frame(dt));
  }

  stop(): void {
    this.stopLoop?.();
    this.stopLoop = null;
  }

  /** One rendered frame: run the simulation steps that are due, move the camera, draw. */
  private frame(realDt: number): void {
    try {
      if (realDt > 0) this.fps += (1 / realDt - this.fps) * 0.05;
      this.readKeyboardIntent();
      const n = this.world.clock.advance(realDt);
      for (let i = 0; i < n; i++) this.world.step(this.world.clock.tick());
      this.rig.update(realDt, this.input.consume(), this.player);
      this.render();
    } catch (err) {
      this.reportError(err);
      this.stop();
    }
  }

  /** Run `n` simulation steps now, whatever the pause state (tests). */
  step(n = 1): void {
    for (let i = 0; i < n; i++) this.world.step(this.world.clock.tick());
    this.render();
  }

  render(): void {
    this.player.mesh.visible = this.rig.mode !== 'fps';
    if (this.rig.mode === 'fps') this.rig.followPlayer(this.player);
    this.renderer.render(this.rig.camera, this.rig.focus(this.player));
    const c = this.world.clock;
    this.hud.update({
      scenario: this.scenario.id,
      seed: this.world.seed,
      view: this.rig.mode,
      projection: this.rig.projection,
      timeScale: c.timeScale,
      paused: c.paused,
      time: c.time,
      fps: this.fps,
      detail: this.detail,
      pointerLocked: this.input.pointerLocked,
    });
  }

  private readKeyboardIntent(): void {
    if (this.inputOverride) return;
    const k = this.input.keys;
    if (this.rig.mode !== 'fps') {
      this.player.intent = idleIntent();
      return;
    }
    const key = (...codes: string[]) => codes.some((c) => k.has(c));
    this.player.intent = {
      forward: (key('KeyW', 'ArrowUp') ? 1 : 0) - (key('KeyS', 'ArrowDown') ? 1 : 0),
      right: (key('KeyD', 'ArrowRight') ? 1 : 0) - (key('KeyA', 'ArrowLeft') ? 1 : 0),
      run: key('ShiftLeft', 'ShiftRight'),
      jump: key('Space'),
    };
  }

  onKey(code: string): void {
    const c = this.world.clock;
    switch (code) {
      case 'KeyV':
        this.setView(this.rig.mode === 'fps' ? 'top' : 'fps');
        break;
      case 'KeyO':
        this.rig.projection = this.rig.projection === 'ortho' ? 'perspective' : 'ortho';
        break;
      case 'KeyP':
        c.paused = !c.paused;
        break;
      case 'Period':
        if (c.paused) this.step(1);
        break;
      case 'KeyT':
        c.setTimeScale(c.timeScale < 1 ? 1 : 0.2);
        break;
      case 'BracketLeft':
        c.setTimeScale(nextTimeScale(c.timeScale, -1));
        break;
      case 'BracketRight':
        c.setTimeScale(nextTimeScale(c.timeScale, 1));
        break;
      case 'KeyG':
        this.ground.grid.visible = !this.ground.grid.visible;
        break;
      case 'KeyH':
        this.hud.toggleHelp();
        break;
      case 'KeyF':
        if (this.rig.mode === 'top') this.rig.lookAt(this.player.position.x, this.player.position.z);
        break;
    }
  }

  setView(mode: ViewMode): void {
    if (mode === this.rig.mode) return;
    if (mode === 'top') {
      if (this.input.pointerLocked) document.exitPointerLock();
      this.rig.lookAt(this.player.position.x, this.player.position.z);
    } else {
      this.rig.fpsPitch = 0;
    }
    this.rig.mode = mode;
    this.render();
  }

  setDetail(level: DetailLevel): void {
    this.detail = level;
    saveDetailLevel(level);
    this.renderer.applyDetail(DETAIL[level]);
    this.rig.setViewDistance(DETAIL[level].viewDistance);
    this.resize();
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.resize(w, h);
    this.rig.resize(w, h);
    if (this.rig.mode === 'top') this.rig.placeTop();
  }

  reportError(err: unknown): void {
    const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
    this.errors.push(msg);
    console.error(err);
    this.hud.showError(msg.split('\n')[0]);
  }
}
