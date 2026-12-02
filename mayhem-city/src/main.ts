import './style.css';
import { createTestApi } from './api/testApi';
import { isPersonStyle } from './core/city';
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
 *   &personStyle=dress  a model for everyone it fits: classic | jointed | soft | cartoon (men,
 *                       you included) | casual | dress | sporty (women) | hoodie | tunic | jacket
 *                       (neutral) | boy-… | girl-… | kid-… (children; see core/city.ts)
 *   &projection=ortho start the top view orthographic
 *   &paused=1         start paused; drive it with window.mc (tests)
 *   &lod=60           draw people simple beyond this many metres (0: everyone; otherwise the
 *                     detail level decides)
 */
const params = new URLSearchParams(location.search);
const seedParam = params.get('seed');
const detailParam = params.get('detail');
const view = params.get('view');
const projection = params.get('projection');
const personStyle = params.get('personStyle');
const lod = params.get('lod');

Game.create({
  canvas: document.querySelector<HTMLCanvasElement>('#view')!,
  hudRoot: document.querySelector<HTMLElement>('#hud')!,
  citySource: new JsonCitySource(),
  scenario: params.get('scenario') ?? DEFAULT_SCENARIO,
  seed: seedParam !== null && Number.isFinite(Number(seedParam)) ? Number(seedParam) : undefined,
  detail: isDetailLevel(detailParam) ? detailParam : loadDetailLevel(),
  view: view === 'fps' || view === 'top' ? view : undefined,
  projection: projection === 'ortho' || projection === 'perspective' ? projection : undefined,
  personStyle: isPersonStyle(personStyle) ? personStyle : undefined,
  paused: params.get('paused') === '1',
  peopleDetailDistance: lod !== null && Number.isFinite(Number(lod)) ? Number(lod) : undefined,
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
