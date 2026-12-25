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
const io = new Server(server, { cors: { origin: "*" }, pingInterval: 10000, pingTimeout: 5000 });
const rooms = new Map();
const players = new Map();

const clean = (value, max = 18) => String(value || "Racer").replace(/[<>]/g, "").slice(0, max);
const roomCode = () => randomBytes(4).toString("hex").slice(0, 5).toUpperCase();

function snapshot(room) {
  return {
    code: room.code,
    state: room.state,
    track: room.track,
    players: [...room.players.values()].map(({ id, name, car, color, x, z, heading, speed, lap, finished, place }) =>
      ({ id, name, car, color, x, z, heading, speed, lap, finished, place }))
  };
}
function broadcast(room) {
  io.to(room.code).emit("room:update", snapshot(room));
}
function createRoom(code = roomCode()) {
  const room = { code, state: "waiting", track: "Neon City", players: new Map(), finishOrder: [], startTimer: null };
  rooms.set(code, room);
  return room;
}
function joinRoom(socket, room, details) {
  const player = {
    id: socket.id,
    name: clean(details.name),
    car: clean(details.car || "Apex R", 24),
    color: /^#[0-9a-f]{6}$/i.test(details.color || "") ? details.color : "#e63946",
    x: 0, z: 0, heading: 0, speed: 0, lap: 0, finished: false, place: null, lastProgress: null
  };
  room.players.set(socket.id, player);
  players.set(socket.id, room.code);
  socket.join(room.code);
  socket.emit("room:joined", snapshot(room));
  broadcast(room);
}

io.on("connection", socket => {
  socket.on("room:create", details => {
    const room = createRoom();
    joinRoom(socket, room, details || {});
    socket.emit("room:created", { code: room.code });
  });

  socket.on("room:join", details => {
    const code = clean(details?.code, 5).toUpperCase();
    const room = rooms.get(code);
    if (!room) return socket.emit("room:error", "Room code not found.");
    if (room.state !== "waiting" || room.players.size >= 8) {
      return socket.emit("room:error", "Room is full or the race has started.");
    }
    joinRoom(socket, room, details || {});
  });

  socket.on("room:quick", details => {
    let room = [...rooms.values()].find(item => item.state === "waiting" && item.players.size < 8);
    if (!room) room = createRoom();
    joinRoom(socket, room, details || {});
  });

  socket.on("player:input", input => {
    const code = players.get(socket.id);
    const room = code && rooms.get(code);
    const player = room?.players.get(socket.id);
    if (!player || room.state !== "racing" || player.finished) return;

    const throttle = Math.max(-1, Math.min(1, Number(input?.throttle) || 0));
    const steer = Math.max(-1, Math.min(1, Number(input?.steer) || 0));
    const nitro = Boolean(input?.nitro);
    player.speed = Math.max(0, Math.min(320, player.speed + throttle * 0.85 + (nitro ? 0.6 : 0) - (throttle <= 0 ? 1.2 : 0)));
    player.heading += steer * Math.min(player.speed / 120, 1) * 0.035;
    player.x += Math.sin(player.heading) * player.speed / 190;
    player.z -= Math.cos(player.heading) * player.speed / 190;

    // Simple prototype loop-progress check. Replace with checkpoint validation for competitive play.
    const progress = Math.atan2(player.x, -player.z);
    if (player.lastProgress !== null && player.lastProgress > 2.6 && progress < -2.6) player.lap += 1;
    player.lastProgress = progress;
    if (player.lap >= 3) {
      player.finished = true;
      player.place = room.finishOrder.length + 1;
      room.finishOrder.push(player.id);
      socket.emit("race:finished", { place: player.place });
    }
    broadcast(room);
  });

  socket.on("race:start", () => {
    const code = players.get(socket.id);
    const room = code && rooms.get(code);
    if (!room || room.state !== "waiting" || room.players.size < 1) return;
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
      room.state = "racing";
      for (const player of room.players.values()) {
        player.x = (Math.random() - 0.5) * 5;
        player.z = 0;
        player.heading = 0;
        player.speed = 0;
        player.lap = 0;
        player.finished = false;
        player.place = null;
        player.lastProgress = null;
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
      broadcast(room);
    }
  });
});

app.get("/health", (_req, res) => res.json({ ok: true, rooms: rooms.size, players: players.size }));
app.get("/api/leaderboard", (_req, res) => res.json([]));

const dist = path.join(__dirname, "..", "dist");
app.use(express.static(dist, { maxAge: "1h", index: false }));
app.get("*", (req, res, next) => {
  if (req.path === "/health" || req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(dist, "index.html"), error => error && next(error));
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => console.log(`Velocity District server listening on :${PORT}`));
