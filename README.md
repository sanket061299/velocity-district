# Velocity District

A browser-based 3D multiplayer highway racing prototype built with React, Three.js / React Three Fiber, Rapier, Socket.IO and Node.js.

## Game experience
- Enhanced 3D highway environment with procedural asphalt aggregate texture, textured forest-floor terrain, atmospheric sky and fog, rolling hills, layered evergreen trees, shrubs, rocks, detailed shoulders, lane markings and metal guardrails.
- Original procedural sports cars and vehicle color selection.
- Shared traffic vehicles appear in all players' races; the server controls their positions.
- Server-authoritative player speed, movement, race distance, finish order and traffic collisions.
- Quick Match is an endless traffic-survival run with no lap counter or finish line; traffic is recycled ahead of the pack. Private room races retain the three-lap format.
- Multiplayer rooms have no fixed player cap; the lobby and race HUD show the live number of connected racers. Practical capacity depends on server, network and player-device performance.
- The starting grid automatically adds staggered rows as more racers join, instead of stacking every racer in the same positions.
- The room creator is the host; only the current host can start or restart a race. Host ownership transfers to the next connected racer if the host disconnects.
- Crashed or finished racers can return to the lobby while the remaining racers finish the active race.
- Countdown, live player positions, distance and speed HUD, and traffic-crash feedback.
- Responsive keyboard and touch steering controls.

## Requirements
- Node.js 20+ and npm
- Docker Engine with Docker Compose plugin (recommended)
- Two or more browser tabs/devices to test multiplayer

## Run with Docker
```bash
docker compose up -d --build
```
Open http://localhost:3001.

Check container and health:
```bash
docker compose ps
curl http://localhost:3001/health
docker compose logs -f
```
Stop:
```bash
docker compose down
```

## Run in development mode
```bash
npm install
npm run dev
```
Open http://localhost:5173. The Vite client connects to the Socket.IO server at http://localhost:3001 in development.

Run separately:
```bash
npm run server
npm run client
```
For a remote server, set `VITE_SERVER_URL` before building the client.

## Controls
- W / Up: accelerate
- S / Down: brake
- A / Left: steer left
- D / Right: steer right
- Space: handbrake
- Shift: nitro boost
- On mobile: hold the on-screen accelerator, brake and steering controls

## Docker image
```bash
docker build -t velocity-district .
docker run -d --name velocity-district -p 3001:3001 --restart unless-stopped velocity-district
```

The image uses a multi-stage Node 22 Alpine build: Vite builds the frontend, and Express + Socket.IO serves the production frontend and realtime endpoint from the same origin on port 3001.

## Prototype limitations
This is a game prototype, not a production AAA racing title. Car and environmental meshes are procedurally generated placeholders; there are no licensed car brands or imported high-detail models. Traffic currently uses a shared fixed lane pattern rather than complex AI. The current collision model is lane/distance based. Authentication, persistent profiles, ranked leaderboards, secure matchmaking, advanced physics, robust anti-cheat, richer audio mixing, track checkpoint systems and production deployment hardening remain future work.

## Tests
A GitHub Actions workflow builds the Docker image, starts a test container, and checks the health endpoint, frontend response and Socket.IO handshake on every push to `main`.
## Multiplayer authority and capacity
Rooms have no hard-coded player-count limit. The lobby and race HUD show the current number of connected racers. There is no promise of infinite capacity: practical throughput depends on the server, network and browsers. New players can join while the room is waiting; the host starts the race when ready. The room creator is the host. Race-start requests from non-host players are rejected by the server even if a client manually emits the event. If the host disconnects, host authority passes to the next connected racer. A crashed or finished player can return to the lobby without room updates forcing that player back into the race view.

## Movement and controls validation
The server simulates movement at a fixed 20 Hz tick and publishes best-effort multiplayer position snapshots at 10 Hz in small rooms, gradually reducing update frequency as room size increases to protect server and network performance. Client inputs are sampled every 50 ms. The race renderer uses instanced scenery meshes, a lower dynamic-pixel-ratio range, no real-time shadow maps, and only the twelve closest rival cars to reduce GPU and draw-call load. The player car is rendered in a chase-camera view while lane markings, roadside scenery and traffic are offset using the same race-distance coordinate. The `scripts/control-smoke-test.cjs` test connects to a real Socket.IO room and verifies twelve-player rooms, host-only starting, separate quick/lap modes, continuing Quick Match beyond the previous 3 km finish, acceleration, steering and braking in the running container.

After pulling updates, rebuild the container so Docker uses the latest code:
```bash
git pull origin main
docker compose up -d --build
```
## Real 3D vehicles and moving traffic
The game bundles six local GLB car models under `public/models/` from Kenney's CC0 Car Kit. The garage previews the selected vehicle in 3D; the same model is used for the player's car, other multiplayer racers and traffic vehicles. No external image host is required at runtime.

Traffic cars have individual server-controlled speeds and advance independently on each 20 Hz simulation tick. This allows the player to overtake slower cars and be overtaken by faster cars. Collision detection uses the same world-distance coordinate.

Steering translates the entire car body laterally across the road. A/D and left/right arrows move the whole vehicle; the car's heading briefly leans into the steering and returns toward straight when the keys are released. The chase camera follows the vehicle while retaining visible lateral screen movement.

Vehicle licensing details: see [ASSET-CREDITS.md](ASSET-CREDITS.md). The official [Kenney Car Kit](https://kenney.nl/assets/car-kit) page identifies the asset pack as CC0.

After pulling an update, rebuild the container so bundled model files are copied into the production Vite build:
```bash
git pull origin main
docker compose up -d --build
```

## Quick Match crash recovery and game audio
Quick Match racers can rejoin the same active room after a traffic crash. The server restores their racer near the current race distance and grants five seconds of collision protection to get moving again. Quick Match remains an endless, lap-free survival run; private rooms keep the three-lap format.

The game includes an original synthwave-style music loop and synthesized engine audio generated locally with the Web Audio API. Music and engine volume share the menu and in-race mute toggle. Audio begins after the player interacts with the game, in line with browser autoplay restrictions.
