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

  // Fill the room to its advertised maximum of eight racers.
  for (let index = 1; index <= 7; index += 1) {
    await joinPeer(index, roomCode);
  }
  await waitFor(() => room?.players?.length === 8, 5000, "eight racers joining");
  assert.equal(room.players.length, 8, "A room must contain no more than eight racers");
  console.log("PASS room capacity: eight racers admitted.");

  // A ninth racer must be rejected by the server, not just hidden by the UI.
  const overflow = io(url, { timeout: 7000, reconnection: false });
  await connect(overflow);
  const overflowMessage = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The ninth racer was not rejected")), 3000);
    overflow.once("room:error", message => { clearTimeout(timer); resolve(message); });
  });
  overflow.emit("room:join", { code: roomCode, name: "Overflow", car: "Apex R" });
  const fullMessage = await overflowMessage;
  assert.match(fullMessage, /full|maximum 8/i);
  overflow.disconnect();
  console.log("PASS room limit: ninth racer rejected.");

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
}

main().catch(error => {
  console.error("MULTIPLAYER CONTROL TEST FAILED:", error.message);
  process.exitCode = 1;
}).finally(() => {
  for (const peer of peers) peer.disconnect();
  socket.disconnect();
});
