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
const MAX_ROOM_PLAYERS = 8;

const clean = (value, max = 18) =>
  String(value || "Racer").replace(/[<>]/g, "").slice(0, max);
const roomCode = () => randomBytes(4).toString("hex").slice(0, 5).toUpperCase();
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function snapshot(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    maxPlayers: MAX_ROOM_PLAYERS,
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

function createRoom() {
  const room = {
    code: roomCode(),
    hostId: null,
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

function joinRoom(socket, room, details = {}) {
  if (room.players.size >= MAX_ROOM_PLAYERS) {
    socket.emit("room:error", `Room is full. Maximum ${MAX_ROOM_PLAYERS} racers are allowed.`);
    return false;
  }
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
    const room = createRoom();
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
    if (room.players.size >= MAX_ROOM_PLAYERS) {
      return socket.emit("room:error", `Room is full. Maximum ${MAX_ROOM_PLAYERS} racers are allowed.`);
    }
    joinRoom(socket, room, details);
  });

  socket.on("room:quick", details => {
    let room = [...rooms.values()].find(item => item.state === "waiting" && item.players.size < MAX_ROOM_PLAYERS);
    if (!room) room = createRoom();
    joinRoom(socket, room, details);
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
    if (socket.id !== room.hostId) {
      return socket.emit("room:error", "Only the room host can start the race.");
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

      const startingGrid = [0, -3.15, 3.15, -1.6, 1.6, -4.6, 4.6, 0];
      let gridIndex = 0;
      for (const player of room.players.values()) {
        player.x = startingGrid[gridIndex % startingGrid.length];
        gridIndex += 1;
        player.z = 0;
        player.heading = 0;
        player.speed = 0;
        player.lap = 1;
        player.distance = 0;
        player.finished = false;
        player.crashed = false;
        player.place = null;
        player.input = { throttle: 0, steer: 0, nitro: false, handbrake: false };
      }

      io.to(room.code).emit("race:countdown", "GO!");
      broadcast(room);
    }, 1000);
  });

  socket.on("disconnect", () => {
    const code = players.get(socket.id);
    if (!code) return;

    players.delete(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    room.players.delete(socket.id);

    if (room.players.size === 0) {
      if (room.startTimer) clearInterval(room.startTimer);
      rooms.delete(code);
    } else {
      if (room.hostId === socket.id) {
        room.hostId = room.players.keys().next().value || null;
      }
      broadcast(room);
    }
  });
});

// Server-authoritative movement simulation at 20 Hz.
// The same distance coordinate drives traffic display, collision and race progress.
setInterval(() => {
  for (const room of rooms.values()) {
    if (room.state !== "racing") continue;

    // Advance AI traffic exactly once per room tick, regardless of player count.
    const dt = TICK_MS / 1000;
    for (const trafficCar of room.traffic) {
      trafficCar.distance += (trafficCar.speed / 3.6) * dt;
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

      const collision = room.traffic.find(obstacle =>
        Math.abs(player.x - obstacle.x) < 1.7 &&
        Math.abs(player.distance - obstacle.distance) < 5.0
      );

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

      player.lap = Math.min(TOTAL_LAPS, Math.floor(player.distance / RACE_LAP_METERS) + 1);
      if (player.distance >= RACE_DISTANCE_METERS) {
        player.finished = true;
        player.place = room.finishOrder.length + 1;
        room.finishOrder.push(player.id);
        io.to(player.id).emit("race:finished", { place: player.place });
      }
    }

    if ([...room.players.values()].every(player => player.finished)) {
      room.state = "finished";
    }
    broadcast(room);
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
