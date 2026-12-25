const { io } = require("socket.io-client");
const assert = require("node:assert/strict");

const url = process.env.GAME_URL || "http://127.0.0.1:3001";
const socket = io(url, { timeout: 7000, reconnection: false });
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

function me() {
  return room?.players?.find(player => player.id === socket.id);
}
function controls(input) {
  socket.emit("player:input", input);
}

async function main() {
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });
  socket.on("room:update", update => { room = update; });

  socket.emit("room:create", { name: "ControlTest", car: "Apex R", color: "#ed3348" });
  await waitFor(() => me(), 5000, "player joining room");

  socket.emit("race:start");
  await waitFor(() => room?.state === "racing", 7000, "race countdown");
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
    socket.disconnect();
  }
}

main().catch(error => {
  console.error("CONTROL TEST FAILED:", error.message);
  socket.disconnect();
  process.exitCode = 1;
});
