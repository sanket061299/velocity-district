# Velocity District — multiplayer racing starter

A runnable browser-based 3D multiplayer racing prototype built with React, Three.js / React Three Fiber, Rapier, Socket.IO and Node.js.

## Requirements
- Node.js 20+ and npm
- Two or more browser tabs/devices to test multiplayer
- Network access for npm packages and Google Fonts

## Run locally
```bash
npm install
npm run dev
```
Open http://localhost:5173 in two browser tabs. The Vite client connects to the Socket.IO server at http://localhost:3001.

## Run separately
```bash
npm run server
npm run client
```
For a remote server, set `VITE_SERVER_URL` before building/running the client, e.g. `VITE_SERVER_URL=https://your-server.example npm run build`.

## Controls
- W / Up: accelerate
- S / Down: brake
- A / Left and D / Right: steer
- Shift: nitro input
- On mobile, use the on-screen arrows

## Included
- 3D scene, city road, lighting, follow camera and original procedural car meshes
- Car selection, player name, room creation, room-code joining and quick matchmaking
- Socket.IO room/player synchronization
- Server-side movement state, basic lap/finish handling and race countdown
- HUD, connection state, audio mute control and simple generated audio hooks
- Dockerfile and Docker Compose deployment configuration

## Prototype limitations
This is a playable starter, not a production AAA game. Cars and tracks are procedural placeholders, not licensed manufacturer models. Multiplayer does not yet include robust anti-cheat, authentication, persistence, ranked matchmaking, secure room ownership, advanced collision/race validation, full audio mixing or sophisticated checkpoint-based lap detection. Production deployment should add rate limits, interpolation and prediction/reconciliation, TLS, origin allowlists, authentication and monitoring.

## Run with Docker
```bash
docker build -t velocity-district .
docker run --name velocity-district --rm -p 3001:3001 velocity-district
```
Open http://localhost:3001. Health check: http://localhost:3001/health.

Or use Docker Compose:
```bash
docker compose up --build
```

For multiplayer testing, open the site in two browser tabs. To allow other devices to connect, expose TCP port 3001 on a reachable host. For public deployment, use HTTPS through a reverse proxy and configure allowed origins.

## Container architecture
- Multi-stage Node 22 Alpine build.
- Vite compiles the frontend into `dist/`.
- Express + Socket.IO serves the compiled frontend from the same origin.
- Container exposes port 3001 and includes a health check.
