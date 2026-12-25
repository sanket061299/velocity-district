const { io } = require("socket.io-client");
const assert = require("node:assert/strict");

const url = process.env.GAME_URL || "http://127.0.0.1:3001";
const socket = io(url, { timeout: 7000, reconnection: false });
const peers = [];
let room = null;

function waitFor(predicate, timeoutMs = 7000, label = "condition") {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      try {
        const value = predicate();
        if (value) {
          clearInterval(timer);
          resolve(value);
        } else if (Date.now() - started > timeoutMs) {
          clearInterval(timer);
          reject(new Error(`Timed out waiting for ${label}`));
        }
      } catch (error) {
        clearInterval(timer);
        reject(error);
      }
    }, 40);
  });
}

function connect(client) {
  return new Promise((resolve, reject) => {
    client.once("connect", resolve);
    client.once("connect_error", reject);
  });
}

async function joinPeer(index, roomCode) {
  const peer = io(url, { timeout: 7000, reconnection: false });
  peers.push(peer);
  await connect(peer);
  let peerRoom = null;
  peer.on("room:update", update => { peerRoom = update; });
  const joinedRoom = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out joining test room")), 5000);
    peer.once("room:joined", value => { clearTimeout(timer); resolve(value); });
    peer.once("room:error", message => { clearTimeout(timer); reject(new Error(message)); });
    peer.emit("room:join", {
      code: roomCode,
      name: `Guest${index}`,
      car: "Vortex GT",
      color: "#16b8d4"
    });
  });
  peerRoom = joinedRoom;
  return { socket: peer, getRoom: () => peerRoom };
}

function me() {
  return room?.players?.find(player => player.id === socket.id);
}
function controls(input) {
  socket.emit("player:input", input);
}

async function main() {
  await connect(socket);
  socket.on("room:update", update => { room = update; });
  socket.emit("room:create", { name: "ControlTest", car: "Apex R", color: "#ed3348" });
  await waitFor(() => room?.players?.some(player => player.id === socket.id), 5000, "host creating a room");

  const hostId = socket.id;
  const roomCode = room.code;
  assert.equal(room.hostId, hostId, "The room creator must be the host");

  // Join twelve racers to prove the former eight-player room cap is gone.
  for (let index = 1; index <= 11; index += 1) {
    await joinPeer(index, roomCode);
  }
  await waitFor(() => room?.players?.length === 12, 7000, "twelve racers joining");
  assert.equal(room.players.length, 12, "A room must accept more than the previous eight-player cap");
  console.log("PASS open room: twelve racers joined one room with no fixed player cap.");

  // Guests cannot start the countdown; only the creator/host can.
  const guestError = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("A guest was not blocked from starting the race")), 3000);
    peers[0].once("room:error", message => { clearTimeout(timer); resolve(message); });
  });
  peers[0].emit("race:start");
  const guestMessage = await guestError;
  assert.match(guestMessage, /only the room host/i);
  assert.equal(room.state, "waiting", "A guest start request must leave the room waiting");
  console.log("PASS host authorization: guest start request rejected.");

  socket.emit("race:start");
  await waitFor(() => room?.state === "racing", 7000, "host race countdown");
  await waitFor(() => me()?.distance === 0, 2000, "race reset");
  const gridSpots = new Set(room.players.map(player => `${player.x}:${player.distance}`));
  assert.equal(gridSpots.size, room.players.length, "Each racer must receive a separate staggered starting-grid position");
  console.log("PASS starting grid: twelve racers assigned distinct grid positions.");
  assert(room.traffic.length >= 20, "Expected a traffic field with at least 20 cars");
  assert(typeof room.traffic[0].speed === "number" && room.traffic[0].speed > 0, "Traffic cars need independent speeds");
  const trafficStartDistance = room.traffic[0].distance;

  let currentInput = { throttle: 1, steer: 0, nitro: false, handbrake: false };
  const inputTimer = setInterval(() => controls(currentInput), 50);
  controls(currentInput);

  try {
    const accelerated = await waitFor(() => {
      const player = me();
      return player && player.speed >= 35 && player.distance >= 1 ? player : null;
    }, 4500, "acceleration and forward movement");
    assert(accelerated.speed >= 35, `Expected acceleration, got ${accelerated.speed} km/h`);
    assert(accelerated.distance > 0, "Expected race distance to increase");
    console.log(`PASS acceleration: ${accelerated.speed} km/h, ${accelerated.distance.toFixed(1)} m`);

    const movingTraffic = await waitFor(() => {
      const traffic = room?.traffic?.find(car => car.id === room.traffic[0].id);
      return traffic && traffic.distance > trafficStartDistance + 0.25 ? traffic : null;
    }, 2500, "independent traffic movement");
    console.log(`PASS moving traffic: ${trafficStartDistance.toFixed(2)} -> ${movingTraffic.distance.toFixed(2)} m`);

    const xBeforeRight = me().x;
    currentInput = { throttle: 1, steer: 1, nitro: false, handbrake: false };
    const rightTurn = await waitFor(() => me()?.x > xBeforeRight + 0.18 ? me() : null, 1800, "right steering");
    console.log(`PASS right steering: x ${xBeforeRight.toFixed(2)} -> ${rightTurn.x.toFixed(2)}`);

    const xBeforeLeft = me().x;
    currentInput = { throttle: 1, steer: -1, nitro: false, handbrake: false };
    const leftTurn = await waitFor(() => me()?.x < xBeforeLeft - 0.18 ? me() : null, 1800, "left steering");
    console.log(`PASS left steering: x ${xBeforeLeft.toFixed(2)} -> ${leftTurn.x.toFixed(2)}`);

    const speedBeforeBrake = me().speed;
    currentInput = { throttle: -1, steer: 0, nitro: false, handbrake: false };
    const braking = await waitFor(() => me() && me().speed < speedBeforeBrake - 25 ? me() : null, 1800, "braking");
    console.log(`PASS braking: ${speedBeforeBrake} -> ${braking.speed} km/h`);

    currentInput = { throttle: 1, steer: 0, nitro: true, handbrake: false };
    console.log("PASS control integration: acceleration, right, left and brake inputs update authoritative state.");
  } finally {
    clearInterval(inputTimer);
    controls({ throttle: 0, steer: 0, nitro: false, handbrake: false });
  }

  // A racer can leave a private multiplayer race while it is actively running.
  const privateExitPeer = peers[10];
  const privateExitId = privateExitPeer.id;
  const privateExit = new Promise(resolve => privateExitPeer.once("room:left", resolve));
  privateExitPeer.emit("room:leave");
  await privateExit;
  await waitFor(() => room?.state === "racing" && !room.players.some(player => player.id === privateExitId),
    3000, "private multiplayer racer leaving mid-race");
  assert.equal(room.players.length, 11, "Leaving mid-race must remove the racer from the active room");
  console.log("PASS multiplayer exit: a racer can leave a private race at any time.");

  // Quick Match is a separate endless survival room with no lap counter or 3-lap finish.
  const quickSocket = io(url, { timeout: 7000, reconnection: false });
  peers.push(quickSocket);
  await connect(quickSocket);
  let quickRoom = null;
  quickSocket.on("room:update", update => { quickRoom = update; });
  quickSocket.emit("room:quick", { name: "QuickTest", car: "Apex R", color: "#ed3348" });
  await waitFor(() => quickRoom?.players?.some(player => player.id === quickSocket.id), 5000, "quick match room creation");
  assert.equal(quickRoom.mode, "quick", "Quick Match must create or join a quick-mode room");

  // Join a second racer and let that non-host start the Quick Match.
  const quickGuest = io(url, { timeout: 7000, reconnection: false });
  peers.push(quickGuest);
  await connect(quickGuest);
  quickGuest.on("room:update", update => { quickRoom = update; });
  const quickGuestJoined = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out joining Quick Match as a guest")), 5000);
    quickGuest.once("room:joined", joined => { clearTimeout(timer); resolve(joined); });
    quickGuest.once("room:error", message => { clearTimeout(timer); reject(new Error(message)); });
  });
  quickGuest.emit("room:quick", { name: "QuickGuest", car: "Vortex GT", color: "#16b8d4" });
  await quickGuestJoined;
  await waitFor(() => quickRoom?.players?.length === 2, 3000, "second Quick Match racer joining");
  quickGuest.emit("race:start");
  await waitFor(() => quickRoom?.state === "racing", 7000, "guest-started quick race countdown");
  assert(quickRoom.players.some(player => player.id === quickGuest.id), "The Quick Match guest must be a participant");
  console.log("PASS quick start permissions: a non-host racer can start Quick Match.");

  // A Quick Match racer can exit cleanly while the race is in progress.
  const quickGuestLeft = new Promise(resolve => quickGuest.once("room:left", resolve));
  quickGuest.emit("room:leave");
  await quickGuestLeft;
  await waitFor(() => quickRoom?.players?.length === 1, 3000, "Quick Match guest leaving mid-race");
  console.log("PASS quick race exit: any racer can leave an active Quick Match.");

  // Continue solo for the crash/rejoin and endless-distance checks.
  const quickPlayer = () => quickRoom?.players?.find(player => player.id === quickSocket.id);
  await waitFor(() => quickPlayer()?.lap === 0, 2000, "lap-free quick race state");
  console.log("PASS quick match: mode is endless and lap counter is disabled.");

  // Drive in the starting lane until the traffic collision ends this run.
  let quickInput = { throttle: 1, steer: 0, nitro: false, handbrake: false };
  let quickInputTimer = setInterval(() => quickSocket.emit("player:input", quickInput), 50);
  try {
    await waitFor(() => quickPlayer()?.crashed && quickRoom?.state === "finished", 15000, "Quick Match crash");
  } finally {
    clearInterval(quickInputTimer);
    quickSocket.emit("player:input", { throttle: 0, steer: 0, nitro: false, handbrake: false });
  }
  console.log("PASS quick crash: the traffic collision ends the solo run.");

  // The crashed racer can rejoin even when every player has crashed and the room is finished.
  const quickCrashDistance = quickPlayer().distance;
  quickSocket.emit("race:rejoin");
  await waitFor(() => quickRoom?.state === "racing" && quickPlayer() && !quickPlayer().crashed && !quickPlayer().finished,
    3000, "rejoining a finished Quick Match room");
  assert.equal(quickPlayer().lap, 0);
  assert(quickPlayer().distance >= quickCrashDistance, "Rejoin should place the car back near the active run");
  console.log("PASS quick rejoin: crashed racer returned to the same room without restarting the race.");

  // Protected respawn lets the driver move clear of traffic before normal collisions resume.
  quickInput = { throttle: 1, steer: 1, nitro: true, handbrake: false };
  quickInputTimer = setInterval(() => quickSocket.emit("player:input", quickInput), 50);
  try {
    await waitFor(() => {
      const player = quickPlayer();
      if (player && player.x >= 5.05) {
        quickInput = { throttle: 1, steer: 0, nitro: true, handbrake: false };
        return player;
      }
      return null;
    }, 5000, "moving away from traffic lanes after respawn");
    const endlessRun = await waitFor(() => {
      const player = quickPlayer();
      return player && player.distance > 3050 && !player.finished && quickRoom?.state === "racing" ? player : null;
    }, 60000, "quick race continuing beyond the old three-lap distance");
    assert.equal(endlessRun.lap, 0);
    console.log(`PASS endless quick race: still active at ${Math.floor(endlessRun.distance)} m with no lap finish.`);
  } finally {
    clearInterval(quickInputTimer);
    quickSocket.emit("player:input", { throttle: 0, steer: 0, nitro: false, handbrake: false });
  }
}

main().catch(error => {
  console.error("MULTIPLAYER CONTROL TEST FAILED:", error.message);
  process.exitCode = 1;
}).finally(() => {
  for (const peer of peers) peer.disconnect();
  socket.disconnect();
});
