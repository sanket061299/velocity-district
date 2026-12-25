const express = require("express");
const http = require("http");
const cors = require("cors");
const path = require("path");
const { randomBytes } = require("crypto");
const { Server } = require("socket.io");

const app = express();
app.use(cors({ origin: true }));
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" },
  pingInterval: 10000,
  pingTimeout: 5000
});

const rooms = new Map();
const players = new Map();
const TICK_MS = 50;
const RACE_LAP_METERS = 1000;
const TOTAL_LAPS = 3;
const RACE_DISTANCE_METERS = RACE_LAP_METERS * TOTAL_LAPS;

const clean = (value, max = 18) =>
  String(value || "Racer").replace(/[<>]/g, "").slice(0, max);
const roomCode = () => randomBytes(4).toString("hex").slice(0, 5).toUpperCase();
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function snapshot(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    mode: room.mode,
    state: room.state,
    track: room.track,
    traffic: room.traffic,
    players: [...room.players.values()].map(({
      id, name, car, color, x, z, heading, speed, lap, distance, finished, place, crashed
    }) => ({ id, name, car, color, x, z, heading, speed, lap, distance, finished, place, crashed }))
  };
}

function broadcast(room) {
  io.to(room.code).emit("room:update", snapshot(room));
}

function createRoom(mode = "laps") {
  const room = {
    code: roomCode(),
    hostId: null,
    mode,
    state: "waiting",
    track: "Highway Traffic Run",
    players: new Map(),
    finishOrder: [],
    traffic: [],
    startTimer: null
  };
  rooms.set(room.code, room);
  return room;
}

function leavePlayer(socket) {
  const code = players.get(socket.id);
  const room = code && rooms.get(code);
  if (!room) return;

  players.delete(socket.id);
  room.players.delete(socket.id);
  socket.leave(code);

  if (room.players.size === 0) {
    if (room.startTimer) clearInterval(room.startTimer);
    rooms.delete(code);
    return;
  }

  if (room.hostId === socket.id) {
    room.hostId = room.players.keys().next().value || null;
  }
  broadcast(room);
}

function joinRoom(socket, room, details = {}) {
  if (!room.hostId) room.hostId = socket.id;

  const player = {
    id: socket.id,
    name: clean(details.name),
    car: clean(details.car || "Apex R", 24),
    color: /^#[0-9a-f]{6}$/i.test(details.color || "") ? details.color : "#e63946",
    x: 0,
    z: 0,
    heading: 0,
    speed: 0,
    lap: 1,
    distance: 0,
    finished: false,
    crashed: false,
    place: null,
    invulnerableUntil: 0,
    input: { throttle: 0, steer: 0, nitro: false, handbrake: false }
  };

  room.players.set(socket.id, player);
  players.set(socket.id, room.code);
  socket.join(room.code);
  socket.emit("room:joined", snapshot(room));
  broadcast(room);
  return true;
}

io.on("connection", socket => {
  socket.on("room:create", details => {
    const room = createRoom("laps");
    joinRoom(socket, room, details);
    socket.emit("room:created", { code: room.code });
  });

  socket.on("room:join", details => {
    const code = clean(details?.code, 5).toUpperCase();
    const room = rooms.get(code);
    if (!room) return socket.emit("room:error", "Room code not found.");
    if (room.state !== "waiting") {
      return socket.emit("room:error", "The race has already started. You can join when the host opens the lobby.");
    }
    joinRoom(socket, room, details);
  });

  socket.on("room:quick", details => {
    let room = [...rooms.values()].find(item => item.mode === "quick" && item.state === "waiting");
    if (!room) room = createRoom("quick");
    joinRoom(socket, room, details);
  });

  socket.on("room:leave", () => {
    leavePlayer(socket);
    socket.emit("room:left");
  });

  socket.on("race:rejoin", () => {
    const code = players.get(socket.id);
    const room = code && rooms.get(code);
    const player = room?.players.get(socket.id);
    if (!room || !player) return;
    if (room.mode !== "quick" || !["racing", "finished"].includes(room.state)) {
      return socket.emit("room:error", "Rejoining is only available for an active Quick Match.");
    }
    if (!player.crashed && !player.finished) {
      return socket.emit("room:error", "Your racer is already active in this race.");
    }

    let furthestDistance = player.distance;
    for (const racer of room.players.values()) {
      if (racer.distance > furthestDistance) furthestDistance = racer.distance;
    }
    const spawnDistance = furthestDistance + 28;
    const lanes = [-3.35, 0, 3.35];
    const safestLane = lanes
      .map(lane => ({
        lane,
        nearbyTraffic: room.traffic.filter(car =>
          Math.abs(car.x - lane) < 1.8 &&
          Math.abs(car.distance - spawnDistance) < 32
        ).length
      }))
      .sort((a, b) => a.nearbyTraffic - b.nearbyTraffic)[0].lane;

    player.x = safestLane;
    player.z = 0;
    player.heading = 0;
    player.speed = 0;
    player.distance = spawnDistance;
    player.lap = 0;
    player.finished = false;
    player.crashed = false;
    player.place = null;
    player.invulnerableUntil = Date.now() + 5000;
    player.input = { throttle: 0, steer: 0, nitro: false, handbrake: false };

    room.finishOrder = room.finishOrder.filter(id => id !== player.id);
    room.state = "racing";
    socket.emit("race:rejoined", { distance: Math.floor(spawnDistance), protectionMs: 5000 });
    broadcast(room);
  });

  socket.on("player:input", input => {
    const code = players.get(socket.id);
    const room = code && rooms.get(code);
    const player = room?.players.get(socket.id);
    if (!player || room.state !== "racing" || player.finished) return;

    player.input = {
      throttle: clamp(Number(input?.throttle) || 0, -1, 1),
      // Positive steering means right; negative steering means left.
      steer: clamp(Number(input?.steer) || 0, -1, 1),
      nitro: Boolean(input?.nitro),
      handbrake: Boolean(input?.handbrake)
    };
  });

  socket.on("race:start", () => {
    const code = players.get(socket.id);
    const room = code && rooms.get(code);
    if (!room) return;
    if (room.mode !== "quick" && socket.id !== room.hostId) {
      return socket.emit("room:error", "Only the room host can start this private race.");
    }
    if (!["waiting", "finished"].includes(room.state) || room.players.size < 1) return;

    room.state = "countdown";
    broadcast(room);
    let count = 3;
    io.to(room.code).emit("race:countdown", count);

    room.startTimer = setInterval(() => {
      count -= 1;
      if (count > 0) {
        io.to(room.code).emit("race:countdown", count);
        return;
      }

      clearInterval(room.startTimer);
      room.startTimer = null;
      room.state = "racing";
      room.finishOrder = [];

      const trafficColors = ["#457b9d", "#f4a261", "#9b5de5", "#e9ecef", "#2a9d8f"];
      // Traffic is distributed over the whole 3 km race and shared by room members.
      const trafficModels = ["sedan.glb", "sedan_sports.glb", "hatchback_sports.glb", "suv_luxury.glb", "race.glb"];
      room.traffic = Array.from({ length: 31 }, (_, index) => ({
        id: `traffic-${index}`,
        x: [-3.35, 0, 3.35][(index * 7) % 3],
        distance: 85 + index * 92,
        speed: 58 + ((index * 17) % 58),
        model: trafficModels[index % trafficModels.length],
        color: trafficColors[index % trafficColors.length]
      }));

      const startingLanes = [-3.3, 0, 3.3];
      let gridIndex = 0;
      for (const player of room.players.values()) {
        const gridRow = Math.floor(gridIndex / startingLanes.length);
        const laneIndex = gridIndex % startingLanes.length;
        // Add another staggered row every three racers so large rooms do not stack cars.
        player.x = startingLanes[(laneIndex + (gridRow % 2)) % startingLanes.length];
        player.z = 0;
        player.heading = 0;
        player.speed = 0;
        player.lap = room.mode === "quick" ? 0 : 1;
        player.distance = -gridRow * 7.5;
        gridIndex += 1;
        player.finished = false;
        player.crashed = false;
        player.place = null;
        player.invulnerableUntil = 0;
        player.input = { throttle: 0, steer: 0, nitro: false, handbrake: false };
      }

      io.to(room.code).emit("race:countdown", "GO!");
      broadcast(room);
    }, 1000);
  });

  socket.on("disconnect", () => {
    leavePlayer(socket);
  });
});

// Server-authoritative movement simulation at 20 Hz.
// Room position snapshots are sent at 10 Hz to reduce traffic in large rooms.
let simulationTick = 0;
setInterval(() => {
  simulationTick += 1;
  for (const room of rooms.values()) {
    if (room.state !== "racing") continue;

    // Advance AI traffic exactly once per room tick, regardless of player count.
    const dt = TICK_MS / 1000;
    for (const trafficCar of room.traffic) {
      trafficCar.distance += (trafficCar.speed / 3.6) * dt;
    }

    // Quick Match is an endless traffic-survival run: recycle cars ahead of the pack
    // instead of ending the run at the private-room three-lap distance.
    if (room.mode === "quick") {
      let furthestDistance = 0;
      for (const player of room.players.values()) {
        if (player.distance > furthestDistance) furthestDistance = player.distance;
      }
      let recycleIndex = 0;
      for (const trafficCar of room.traffic) {
        if (trafficCar.distance < furthestDistance - 45) {
          trafficCar.distance = furthestDistance + 180 + recycleIndex * 58;
          trafficCar.x = [-3.35, 0, 3.35][(simulationTick + recycleIndex) % 3];
          recycleIndex += 1;
        }
      }
    }

    for (const player of room.players.values()) {
      if (player.finished) continue;

      const { throttle, steer, nitro, handbrake } = player.input;
      const dt = TICK_MS / 1000;
      const acceleration = throttle > 0 ? 115 : throttle < 0 ? -240 : -34;
      const boost = nitro && throttle > 0 ? 95 : 0;
      const handbrakeDrag = handbrake ? 150 : 0;

      // Speed is km/h; convert to m/s only when accumulating distance.
      player.speed = clamp(player.speed + (acceleration + boost - handbrakeDrag) * dt, 0, 320);

      // A/D and left/right arrows map naturally to left/right screen movement.
      const steeringRate = 0.55 + player.speed / 320;
      const desiredHeading = -steer * 0.22;
      player.heading += (desiredHeading - player.heading) * Math.min(1, dt * 9);
      // Lateral translation moves the complete vehicle across the road.
      const lateralSpeed = 4.0 + player.speed / 80;
      player.x = clamp(player.x + steer * lateralSpeed * steeringRate * dt, -5.2, 5.2);
      player.distance += (player.speed / 3.6) * dt;

      const collision = Date.now() >= player.invulnerableUntil
        ? room.traffic.find(obstacle =>
          Math.abs(player.x - obstacle.x) < 1.7 &&
          Math.abs(player.distance - obstacle.distance) < 5.0
        )
        : null;

      if (collision) {
        player.finished = true;
        player.crashed = true;
        player.speed = 0;
        player.place = room.finishOrder.length + 1;
        room.finishOrder.push(player.id);
        io.to(player.id).emit("race:crashed", {
          obstacleId: collision.id,
          distance: Math.floor(player.distance)
        });
        continue;
      }

      if (room.mode === "quick") {
        // No lap counter or finish line in quick mode; a run ends only on a crash.
        player.lap = 0;
      } else {
        player.lap = Math.max(1, Math.min(TOTAL_LAPS, Math.floor(player.distance / RACE_LAP_METERS) + 1));
        if (player.distance >= RACE_DISTANCE_METERS) {
          player.finished = true;
          player.place = room.finishOrder.length + 1;
          room.finishOrder.push(player.id);
          io.to(player.id).emit("race:finished", { place: player.place });
        }
      }
    }

    if (room.players.size > 0 && [...room.players.values()].every(player => player.finished)) {
      room.state = "finished";
      // Send the terminal state reliably; the regular position snapshots are volatile
      // and may otherwise be skipped when the room stops simulating on this same tick.
      broadcast(room);
      continue;
    }
    // Keep small rooms responsive while reducing snapshot bandwidth as rooms grow.
    const snapshotEveryTicks = room.players.size > 64 ? 6
      : room.players.size > 32 ? 4
      : room.players.size > 16 ? 3
      : 2;
    if (simulationTick % snapshotEveryTicks === 0) {
      io.to(room.code).volatile.emit("room:update", snapshot(room));
    }
  }
}, TICK_MS);

app.get("/health", (_req, res) =>
  res.json({ ok: true, rooms: rooms.size, players: players.size })
);
app.get("/api/leaderboard", (_req, res) => res.json([]));

const dist = path.join(__dirname, "..", "dist");
app.use(express.static(dist, { maxAge: "1h", index: false }));
app.get("*", (req, res, next) => {
  if (req.path === "/health" || req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(dist, "index.html"), error => {
    if (error) next(error);
  });
});

const PORT = Number(process.env.PORT) || 3001;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Velocity District server listening on :${PORT}`);
});
