import './style.css';
import { createTestApi } from './api/testApi';
import { JsonCitySource } from './core/citySource';
import { isDetailLevel, loadDetailLevel } from './core/detail';
import { Game } from './game/game';
import { DEFAULT_SCENARIO } from './scenarios';

/**
 * URL options:
 *   ?scenario=empty   which test scenario (see src/scenarios)
 *   &seed=7           override the city's random seed
 *   &detail=low       low | medium | high | ultra (otherwise the last choice, or medium)
 *   &view=fps         start in first person (or top)
 *   &projection=ortho start the top view orthographic
 *   &paused=1         start paused; drive it with window.mc (tests)
 */
const params = new URLSearchParams(location.search);
const seedParam = params.get('seed');
const detailParam = params.get('detail');
const view = params.get('view');
const projection = params.get('projection');

Game.create({
  canvas: document.querySelector<HTMLCanvasElement>('#view')!,
  hudRoot: document.querySelector<HTMLElement>('#hud')!,
  citySource: new JsonCitySource(),
  scenario: params.get('scenario') ?? DEFAULT_SCENARIO,
  seed: seedParam !== null && Number.isFinite(Number(seedParam)) ? Number(seedParam) : undefined,
  detail: isDetailLevel(detailParam) ? detailParam : loadDetailLevel(),
  view: view === 'fps' || view === 'top' ? view : undefined,
  projection: projection === 'ortho' || projection === 'perspective' ? projection : undefined,
  paused: params.get('paused') === '1',
})
  .then((game) => {
    window.mc = createTestApi(game);
    game.start();
  })
  .catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    window.mcFatal = msg;
    console.error(err);
    const box = document.createElement('pre');
    box.className = 'fatal';
    box.textContent = `Mayhem City could not start:\n${msg}`;
    document.body.append(box);
  });
