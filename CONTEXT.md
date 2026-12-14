# Savings City – context for working on these scripts

How the app works inside (no source code: everything comes from its minified bundles) and how the
scripts hook into it. One file per topic in `docs/context/`; read the ones your change touches.
Add new findings to the matching file, briefly, and keep it current.

| File | Read it when you… |
|---|---|
| [`app.md`](docs/context/app.md) | start on any script: the app, bundle versions, scale (1 tile ≈ 20 m), getting at three.js without changing app code, how the city is built, gotchas |
| [`scripts.md`](docs/context/scripts.md) | use another script or add a shared need: who exposes what (`scCore`, `scWalk`, `scResidents` …), window events (`sc:blast` …), the damage bus, smoke and dust, bits (flying pieces) |
| [`buildings.md`](docs/context/buildings.md) | touch anything that breaks buildings: chunks, craters, collapse, rubble, the gravity well, performance of chunks |
| [`people.md`](docs/context/people.md) | touch residents or blood: the app's pedestrians and the handover, wounds, stains |
| [`weapons.md`](docs/context/weapons.md) | work on a walk-mode weapon: weapon slots, AK-47, car parts, skinner, yuletide, black hole, cryo, balloon, C4 |
| [`disasters.md`](docs/context/disasters.md) | work on meteors, aliens or the snap |
| [`landmarks.md`](docs/context/landmarks.md) | work on public buildings, chains, petrol pumps, or the services script (visitors, ambulances, fire engines) |
| [`textures.md`](docs/context/textures.md) | work on the pixel-art windows: designs, grid remap, glass and bars, the building map |
| [`time-and-light.md`](docs/context/time-and-light.md) | touch the clock, seasons, daylight, night lights, lights out, AO, explosion lights |
| [`testing.md`](docs/context/testing.md) | test anything: the local runner, the test cities, the in-app browser, test hooks, the clip check |
