import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { PerspectiveCamera, Sky, useGLTF } from "@react-three/drei";
import { io, Socket } from "socket.io-client";
import * as THREE from "three";

const cars = [
  { name: "Apex R", type: "Hypercar", model: "/models/race_future.glb", color: "#ed3348", top: 330 },
  { name: "Vortex GT", type: "Track Car", model: "/models/race.glb", color: "#16b8d4", top: 302 },
  { name: "Nebula X", type: "Sport Hatch", model: "/models/hatchback_sports.glb", color: "#a78bfa", top: 280 },
  { name: "Nightfall S", type: "Sports Sedan", model: "/models/sedan_sports.glb", color: "#f5a623", top: 290 }
];
type Racer = { id: string; name: string; car: string; color: string; x: number; z: number; heading: number; speed: number; lap: number; distance: number; finished: boolean; crashed?: boolean; place: number | null };
type TrafficCar = { id: string; x: number; distance: number; speed: number; model: string; color: string; z?: number };
type Room = { code: string; hostId: string; mode: "quick" | "laps"; state: string; track: string; players: Racer[]; traffic: TrafficCar[] };
type Keys = Record<string, boolean>;
const serverUrl = import.meta.env.VITE_SERVER_URL || (import.meta.env.DEV ? "http://localhost:3001" : window.location.origin);

type GameAudio = {
  context: AudioContext;
  master: GainNode;
  engineGain: GainNode;
  engineTone: OscillatorNode;
  engineHarmonic: OscillatorNode;
  sequencer: number;
};

function createGameAudio(muted: boolean): GameAudio {
  const context = new window.AudioContext();
  const master = context.createGain();
  master.gain.value = muted ? 0 : 0.72;
  master.connect(context.destination);

  const musicGain = context.createGain();
  musicGain.gain.value = 0.24;
  musicGain.connect(master);

  const engineFilter = context.createBiquadFilter();
  engineFilter.type = "lowpass";
  engineFilter.frequency.value = 520;
  engineFilter.connect(master);
  const engineGain = context.createGain();
  engineGain.gain.value = 0;
  engineGain.connect(engineFilter);

  const engineTone = context.createOscillator();
  engineTone.type = "sawtooth";
  engineTone.frequency.value = 68;
  engineTone.connect(engineGain);
  engineTone.start();

  const engineHarmonic = context.createOscillator();
  engineHarmonic.type = "triangle";
  engineHarmonic.frequency.value = 136;
  const harmonicGain = context.createGain();
  harmonicGain.gain.value = 0.28;
  engineHarmonic.connect(harmonicGain);
  harmonicGain.connect(engineGain);
  engineHarmonic.start();

  // Original synthwave-style racing loop generated locally with Web Audio.
  const melody = [523.25, 659.25, 783.99, 659.25, 587.33, 698.46, 880, 698.46,
    523.25, 659.25, 783.99, 987.77, 880, 783.99, 698.46, 587.33];
  const bass = [65.41, 65.41, 98, 98, 73.42, 73.42, 110, 110];
  let step = 0;
  const playTone = (frequency: number, duration: number, volume: number, wave: OscillatorType) => {
    const now = context.currentTime;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, now);
    envelope.gain.setValueAtTime(0.0001, now);
    envelope.gain.exponentialRampToValueAtTime(volume, now + 0.018);
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(envelope);
    envelope.connect(musicGain);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.03);
  };
  const sequencer = window.setInterval(() => {
    if (context.state !== "running") return;
    const beat = step % 16;
    if (beat % 2 === 0) playTone(melody[beat], 0.19, 0.035, "triangle");
    if (beat % 4 === 0) playTone(bass[Math.floor(beat / 2) % bass.length], 0.38, 0.055, "sawtooth");
    if (beat % 4 === 0) playTone(105, 0.12, 0.045, "sine");
    step += 1;
  }, 220);

  return { context, master, engineGain, engineTone, engineHarmonic, sequencer };
}

const Road = React.memo(function Road({ distanceRef }: { distanceRef: React.MutableRefObject<number> }) {
  const surfaces = useMemo(() => {
    const size = 256;
    const makeTexture = (canvas: HTMLCanvasElement, color: boolean) => {
      const texture = new THREE.CanvasTexture(canvas);
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 4;
      if (color) texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    };
    const asphaltCanvas = document.createElement("canvas");
    const bumpCanvas = document.createElement("canvas");
    const groundCanvas = document.createElement("canvas");
    [asphaltCanvas, bumpCanvas, groundCanvas].forEach(canvas => {
      canvas.width = size;
      canvas.height = size;
    });
    const a = asphaltCanvas.getContext("2d");
    const b = bumpCanvas.getContext("2d");
    const g = groundCanvas.getContext("2d");
    if (!a || !b || !g) throw new Error("Could not create highway textures");
    const asphalt = a.createImageData(size, size);
    const bump = b.createImageData(size, size);
    const ground = g.createImageData(size, size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const n = (y * size + x) * 4;
        const noise = (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
        const grain = Math.abs(noise);
        const road = 78 + grain * 28 + Math.sin(x * 0.08 + y * 0.03) * 5;
        asphalt.data[n] = road;
        asphalt.data[n + 1] = road;
        asphalt.data[n + 2] = road * 0.98;
        asphalt.data[n + 3] = 255;
        const relief = 75 + grain * 130;
        bump.data[n] = relief; bump.data[n + 1] = relief; bump.data[n + 2] = relief; bump.data[n + 3] = 255;
        ground.data[n] = 48 + grain * 30;
        ground.data[n + 1] = 66 + grain * 38;
        ground.data[n + 2] = 34 + grain * 20;
        ground.data[n + 3] = 255;
      }
    }
    a.putImageData(asphalt, 0, 0);
    b.putImageData(bump, 0, 0);
    g.putImageData(ground, 0, 0);
    const asphaltMap = makeTexture(asphaltCanvas, true);
    const asphaltBump = makeTexture(bumpCanvas, false);
    const groundMap = makeTexture(groundCanvas, true);
    asphaltMap.repeat.set(4, 80);
    asphaltBump.repeat.copy(asphaltMap.repeat);
    groundMap.repeat.set(34, 42);
    return { asphaltMap, asphaltBump, groundMap };
  }, []);

  const dashesRef = useRef<THREE.InstancedMesh>(null);
  const trunksRef = useRef<THREE.InstancedMesh>(null);
  const crownsRef = useRef<THREE.InstancedMesh>(null);
  const shrubsRef = useRef<THREE.InstancedMesh>(null);
  const rocksRef = useRef<THREE.InstancedMesh>(null);
  const postsRef = useRef<THREE.InstancedMesh>(null);
  const helper = useMemo(() => new THREE.Object3D(), []);
  const tint = useMemo(() => new THREE.Color(), []);
  const colours = ["#315c3d", "#3b6745", "#496e4a", "#2d5138", "#58764b"];

  const trees = useMemo(() => Array.from({ length: 18 }, (_, i) => [-1, 1].map(side => ({
    x: side * (14 + (i % 4) * 4.4), z: 8 - i * 11,
    size: 0.82 + (i % 5) * 0.09, color: colours[(i + (side > 0 ? 1 : 3)) % colours.length]
  }))).flat(), []);
  const crowns = useMemo(() => trees.flatMap(tree => [
    { ...tree, y: 2.0, scale: 1 }, { ...tree, y: 2.9, scale: 0.7 }
  ]), [trees]);
  const shrubs = useMemo(() => Array.from({ length: 22 }, (_, i) => [-1, 1].map(side => ({
    x: side * (10 + (i % 4) * 1.35), z: 5 - i * 8,
    size: 0.7 + (i % 5) * 0.12, color: colours[(i + 2) % colours.length]
  }))).flat(), []);
  const rocks = useMemo(() => Array.from({ length: 18 }, (_, i) => [-1, 1].map(side => ({
    x: side * (9.5 + (i % 5) * 1.2), z: 2 - i * 11,
    sx: 0.5 + (i % 3) * 0.16, sy: 0.22 + (i % 2) * 0.12,
    sz: 0.35 + (i % 4) * 0.1, rotation: i * 0.7,
    color: i % 2 ? "#77776e" : "#8b8171"
  }))).flat(), []);
  const dashes = useMemo(() => Array.from({ length: 22 }, (_, i) => [-2.16, 2.16].map(x => ({ x, z: 7 - i * 10 }))).flat(), []);
  const posts = useMemo(() => Array.from({ length: 24 }, (_, i) => [-1, 1].map(side => ({
    x: side * 7.72, z: 8 - i * 11
  }))).flat(), []);
  const phase = (v: number, n: number) => ((v % n) + n) % n;

  const updateInstances = <T,>(
    mesh: THREE.InstancedMesh | null,
    items: T[],
    configure: (item: T, object: THREE.Object3D) => void,
    colorOf?: (item: T) => string
  ) => {
    if (!mesh) return;
    items.forEach((item, i) => {
      configure(item, helper);
      helper.updateMatrix();
      mesh.setMatrixAt(i, helper.matrix);
      if (colorOf) mesh.setColorAt(i, tint.set(colorOf(item)));
    });
    mesh.count = items.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };

  useFrame(() => {
    const distance = distanceRef.current;
    const offset = phase(distance * 0.35, 11);
    surfaces.asphaltMap.offset.y = phase(distance, 260) / 260;
    surfaces.asphaltBump.offset.y = surfaces.asphaltMap.offset.y;
    surfaces.groundMap.offset.y = phase(distance * 0.35, 320) / 320;

    updateInstances(dashesRef.current, dashes, (item, object) => {
      object.position.set(item.x, 0.052, item.z + offset);
      object.rotation.set(0, 0, 0); object.scale.set(1, 1, 1);
    });
    updateInstances(trunksRef.current, trees, (item, object) => {
      object.position.set(item.x, 1.15, item.z + offset);
      object.rotation.set(0, 0, 0); object.scale.set(item.size, item.size, item.size);
    });
    updateInstances(crownsRef.current, crowns, (item, object) => {
      object.position.set(item.x, item.y, item.z + offset);
      object.rotation.set(0, 0, 0);
      object.scale.set(item.size * item.scale, item.size * item.scale, item.size * item.scale);
    }, item => item.color);
    updateInstances(shrubsRef.current, shrubs, (item, object) => {
      object.position.set(item.x, 0.4, item.z + offset);
      object.rotation.set(0, 0.1, 0);
      object.scale.set(item.size, item.size, item.size);
    }, item => item.color);
    updateInstances(rocksRef.current, rocks, (item, object) => {
      object.position.set(item.x, 0.12, item.z + offset);
      object.rotation.set(0.2, item.rotation, 0.1);
      object.scale.set(item.sx, item.sy, item.sz);
    }, item => item.color);
    updateInstances(postsRef.current, posts, (item, object) => {
      object.position.set(item.x, 0.34, item.z + phase(distance * 0.35, 11));
      object.rotation.set(0, 0, 0); object.scale.set(1, 1, 1);
    });
  });

  return <group>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.17, -48]}>
      <planeGeometry args={[280, 340]} />
      <meshStandardMaterial map={surfaces.groundMap} color="#c2c5ac" roughness={1} />
    </mesh>
    <mesh position={[0, -0.075, -48]}>
      <boxGeometry args={[13.25, 0.2, 260]} />
      <meshStandardMaterial color="#292d30" roughness={0.98} />
    </mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.027, -48]}>
      <planeGeometry args={[13, 260]} />
      <meshStandardMaterial map={surfaces.asphaltMap} bumpMap={surfaces.asphaltBump} bumpScale={0.02} roughness={0.96} metalness={0.02} />
    </mesh>
    {[-7.12, 7.12].map(x => <group key={x}>
      <mesh position={[x, -0.018, -48]}>
        <boxGeometry args={[1, 0.14, 260]} />
        <meshStandardMaterial color="#858987" roughness={0.94} />
      </mesh>
      <mesh position={[x < 0 ? -6.48 : 6.48, 0.049, -48]}>
        <boxGeometry args={[0.13, 0.025, 260]} />
        <meshStandardMaterial color="#e7e5d8" roughness={0.7} />
      </mesh>
    </group>)}
    <instancedMesh ref={dashesRef} args={[undefined, undefined, dashes.length]} frustumCulled={false}>
      <boxGeometry args={[0.12, 0.025, 4.6]} />
      <meshStandardMaterial color="#e6e7df" roughness={0.72} />
    </instancedMesh>
    {[-7.72, 7.72].map(x => <mesh key={x} position={[x, 0.72, -48]}>
      <boxGeometry args={[0.16, 0.18, 260]} />
      <meshStandardMaterial color="#a6adb0" metalness={0.72} roughness={0.36} />
    </mesh>)}
    <instancedMesh ref={postsRef} args={[undefined, undefined, posts.length]} frustumCulled={false}>
      <boxGeometry args={[0.2, 0.68, 0.18]} />
      <meshStandardMaterial color="#697276" metalness={0.42} roughness={0.62} />
    </instancedMesh>
    <instancedMesh ref={trunksRef} args={[undefined, undefined, trees.length]} frustumCulled={false}>
      <cylinderGeometry args={[0.13, 0.23, 2.3, 7]} />
      <meshStandardMaterial color="#614632" roughness={1} />
    </instancedMesh>
    <instancedMesh ref={crownsRef} args={[undefined, undefined, crowns.length]} frustumCulled={false}>
      <coneGeometry args={[1.45, 3.1, 8]} />
      <meshStandardMaterial roughness={1} />
    </instancedMesh>
    <instancedMesh ref={shrubsRef} args={[undefined, undefined, shrubs.length]} frustumCulled={false}>
      <icosahedronGeometry args={[0.82, 1]} />
      <meshStandardMaterial roughness={1} />
    </instancedMesh>
    <instancedMesh ref={rocksRef} args={[undefined, undefined, rocks.length]} frustumCulled={false}>
      <icosahedronGeometry args={[1, 1]} />
      <meshStandardMaterial roughness={1} />
    </instancedMesh>
    {Array.from({ length: 6 }, (_, i) => [-1, 1].map(side => <mesh
      key={`hill-${i}-${side}`}
      position={[side * (34 + (i % 3) * 9), 5 + (i % 2) * 2, -128 + i * 31]}
      rotation={[0, side * 0.18, side * 0.08]}
    >
      <coneGeometry args={[18 + (i % 3) * 4, 25 + (i % 2) * 8, 8]} />
      <meshStandardMaterial color={["#718574", "#637c6a", "#82917a"][i % 3]} roughness={1} />
    </mesh>))}
  </group>;
});
function CarModel({
  modelUrl,
  position,
  heading = 0,
  speed = 0,
  preview = false,
  scale = 1
}: {
  modelUrl: string;
  position: [number, number, number];
  heading?: number;
  speed?: number;
  preview?: boolean;
  scale?: number;
}) {
  const { scene } = useGLTF(modelUrl);
  const instance = useMemo(() => scene.clone(true), [scene]);
  const group = useRef<THREE.Group>(null);
  const targetPosition = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, dt) => {
    if (!group.current) return;
    if (preview) {
      group.current.rotation.y += dt * 0.42;
      return;
    }
    targetPosition.set(position[0], position[1], position[2]);
    group.current.position.lerp(targetPosition, 1 - Math.exp(-dt * 16));
    const targetRotation = Math.PI + heading;
    group.current.rotation.y = THREE.MathUtils.lerp(group.current.rotation.y, targetRotation, 1 - Math.exp(-dt * 12));
  });

  return <group ref={group} position={position} rotation={[0, Math.PI + heading, 0]} scale={scale}>
    <primitive object={instance} />
  </group>;
}
function RaceWorld({ racers, traffic, me, mySpeed, myModel, distanceRef }: {
  racers: Racer[];
  traffic: TrafficCar[];
  me: { x: number; z: number; heading: number };
  mySpeed: number;
  myModel: string;
  distanceRef: React.MutableRefObject<number>;
}) {
  const camera = useRef<THREE.PerspectiveCamera>(null);
  const cameraTarget = useMemo(() => new THREE.Vector3(), []);
  const lookTarget = useMemo(() => new THREE.Vector3(), []);
  useFrame((_, dt) => {
    if (!camera.current) return;
    cameraTarget.set(me.x * 0.34, 3.9, 8.8);
    lookTarget.set(me.x * 0.1, 0.62, -27);
    camera.current.position.lerp(cameraTarget, 1 - Math.exp(-dt * 5.5));
    camera.current.lookAt(lookTarget);
  });
  return <>
    <PerspectiveCamera ref={camera} makeDefault position={[0, 5.1, 10.5]} fov={66} />
    <color attach="background" args={["#b8d1dc"]} />
    <Sky distance={450000} sunPosition={[90, 32, 55]} turbidity={7.5} rayleigh={2.4} mieCoefficient={0.005} mieDirectionalG={0.82} />
    <fog attach="fog" args={["#b8cbd0", 72, 275]} />
    <hemisphereLight args={["#e5f1f7", "#43513e", 1.35]} />
    <ambientLight intensity={0.42} />
    <directionalLight position={[-18, 28, 12]} intensity={2.25} />
    <Road distanceRef={distanceRef} />
    <Suspense fallback={null}>
      {traffic.map(t => <CarModel key={t.id} modelUrl={`/models/${t.model || "sedan.glb"}`} position={[t.x, 0.02, t.z ?? 0]} speed={t.speed} scale={1.05} />)}
      {racers.map(r => <CarModel key={r.id} modelUrl={cars.find(item => item.name === r.car)?.model || "/models/sedan.glb"} position={[r.x, 0.02, r.z]} heading={r.heading} speed={r.speed} scale={1.05} />)}
      <CarModel modelUrl={myModel} position={[me.x, 0.02, 0]} heading={me.heading} speed={mySpeed} scale={1.08} />
    </Suspense>
  </>;
}
export default function App() {
  const [name, setName] = useState("Racer");
  const [carIndex, setCarIndex] = useState(0);
  const [screen, setScreen] = useState<"menu" | "lobby" | "race">("menu");
  const [room, setRoom] = useState<Room | null>(null);
  const [code, setCode] = useState("");
  const [status, setStatus] = useState("Connecting");
  const [countdown, setCountdown] = useState<number | string>("");
  const [position, setPosition] = useState(1);
  const [speed, setSpeed] = useState(0);
  const [crashInfo, setCrashInfo] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [me, setMe] = useState({ x: 0, z: 0, heading: 0 });
  const socket = useRef<Socket | null>(null);
  const keys = useRef<Keys>({});
  const audioRef = useRef<GameAudio | null>(null);

  const ensureAudio = (forceUnmute = false) => {
    if (!audioRef.current) audioRef.current = createGameAudio(muted && !forceUnmute);
    const engine = audioRef.current;
    if (engine.context.state === "suspended") void engine.context.resume();
    if (forceUnmute) engine.master.gain.setTargetAtTime(0.72, engine.context.currentTime, 0.08);
    return engine;
  };

  const toggleAudio = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    const engine = audioRef.current || (!nextMuted ? ensureAudio(true) : null);
    if (engine) {
      engine.master.gain.setTargetAtTime(nextMuted ? 0 : 0.72, engine.context.currentTime, 0.08);
    }
  };

  useEffect(() => {
    const s = io(serverUrl, { autoConnect: false });
    socket.current = s;
    s.on("connect", () => setStatus("Connected"));
    s.on("disconnect", () => setStatus("Disconnected"));
    s.on("connect_error", () => setStatus("Server unavailable"));
    s.on("room:joined", (r: Room) => { setRoom(r); setScreen("lobby"); });
    s.on("room:update", (r: Room) => setRoom(r));
    s.on("room:error", (message: string) => window.alert(message));
    s.on("race:countdown", (value: number | string) => {
      setCountdown(value);
      if (value === "GO!") window.setTimeout(() => setCountdown(""), 900);
    });
    s.on("race:finished", (result: { place: number }) => window.alert(`Race finished! Position: ${result.place}`));
    s.on("race:crashed", (result: { distance: number }) => { setCrashInfo(`Traffic collision at ${result.distance} m`); });
    s.on("race:rejoined", () => {
      setCrashInfo(null);
      setScreen("race");
      setCountdown("GO!");
      window.setTimeout(() => setCountdown(""), 700);
    });
    s.connect();
    return () => { s.disconnect(); };
  }, []);

  useEffect(() => () => {
    const audio = audioRef.current;
    if (!audio) return;
    window.clearInterval(audio.sequencer);
    audio.engineTone.stop();
    audio.engineHarmonic.stop();
    void audio.context.close();
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const now = audio.context.currentTime;
    audio.engineTone.frequency.setTargetAtTime(68 + speed * 1.8, now, 0.12);
    audio.engineHarmonic.frequency.setTargetAtTime(136 + speed * 3.5, now, 0.12);
    const engineVolume = !muted && screen === "race" ? 0.035 + Math.min(speed, 240) * 0.00028 : 0;
    audio.engineGain.gain.setTargetAtTime(engineVolume, now, 0.16);
  }, [speed, screen, muted]);

  const rejoinQuickRace = () => {
    if (room?.mode !== "quick") return;
    // The server validates that this socket has crashed; do not wait for the next room snapshot.
    socket.current?.emit("race:rejoin");
  };

  const leaveSession = () => {
    keys.current = {};
    socket.current?.emit("room:leave");
    setCrashInfo(null);
    setCountdown("");
    setRoom(null);
    setSpeed(0);
    setScreen("menu");
  };

  const enter = (mode: "create" | "join" | "quick") => {
    const s = socket.current;
    if (!s?.connected) { window.alert("The game server is not connected yet."); return; }
    if (!muted) ensureAudio();
    const details = { name, car: cars[carIndex].name, color: cars[carIndex].color };
    if (mode === "create") s.emit("room:create", details);
    if (mode === "join") s.emit("room:join", { ...details, code: code.trim().toUpperCase() });
    if (mode === "quick") s.emit("room:quick", details);
  };
  const start = () => {
    if (room?.mode !== "quick" && room?.hostId !== socket.current?.id) return;
    setCrashInfo(null);
    socket.current?.emit("race:start");
  };
  const touchKey = (key: string) => ({
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      keys.current[key] = true;
    },
    onPointerUp: () => { keys.current[key] = false; },
    onPointerCancel: () => { keys.current[key] = false; },
    onLostPointerCapture: () => { keys.current[key] = false; }
  });

  useEffect(() => {
    if (screen !== "race") return;
    const down = (e: KeyboardEvent) => {
      keys.current[e.key.toLowerCase()] = true;
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) e.preventDefault();
    };
    const up = (e: KeyboardEvent) => { keys.current[e.key.toLowerCase()] = false; };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, [screen]);

  useEffect(() => {
    if (screen !== "race") return;
    const tick = () => {
      const k = keys.current;
      const throttle = (k.w || k.arrowup ? 1 : 0) - (k.s || k.arrowdown ? 1 : 0);
      const steer = (k.d || k.arrowright ? 1 : 0) - (k.a || k.arrowleft ? 1 : 0);
      socket.current?.emit("player:input", { throttle, steer, nitro: !!k.shift, handbrake: !!k[" "] });
      
    };
    const inputTimer = window.setInterval(tick, 50);
    tick();
    return () => window.clearInterval(inputTimer);
  }, [screen]);

  useEffect(() => {
    if (!room) return;
    const mine = room.players.find(p => p.id === socket.current?.id);
    if (mine) {
      setMe({ x: mine.x, z: mine.z, heading: mine.heading });
      setSpeed(Math.round(mine.speed));
      const sorted = [...room.players].sort((a, b) => b.distance - a.distance);
      setPosition(sorted.findIndex(p => p.id === mine.id) + 1);
    }
    const meNow = room.players.find(p => p.id === socket.current?.id);
    if (room.state === "waiting") setScreen("lobby");
    // A player who has crashed or finished can stay in the lobby while others race.
    // Countdown is included so everyone sees the next race's countdown after the host restarts.
    if (room.state === "countdown" || (room.state === "racing" && meNow && !meNow.finished && !meNow.crashed)) {
      setScreen("race");
    }
    if (meNow && !meNow.crashed) setCrashInfo(null);
  }, [room]);

  const racers = room?.players || [];
  const localRacer = racers.find(p => p.id === socket.current?.id);
  const currentDistance = localRacer?.distance || 0;
  const distanceRef = useRef(0);
  distanceRef.current = currentDistance;
  const visibleRacers = racers
    .filter(p => p.id !== socket.current?.id && Math.abs(p.distance - currentDistance) < 150)
    .sort((a, b) => Math.abs(a.distance - currentDistance) - Math.abs(b.distance - currentDistance))
    .slice(0, 12)
    .map(p => ({ ...p, z: -(p.distance - currentDistance) * 0.35 }));
  const visibleTraffic = (room?.traffic || [])
    .map(t => ({ ...t, z: -(t.distance - currentDistance) * 0.35 }))
    .filter(t => t.z > -150 && t.z < 28);
  const isHost = room?.hostId === socket.current?.id;
  const canStart = Boolean((room?.mode === "quick" || isHost) && (room?.state === "waiting" || room?.state === "finished") && racers.length > 0);
  return <main className="app">
    {screen === "race" ? <>
      <div className="game"><Canvas dpr={[1, 1.15]} gl={{ antialias: false, powerPreference: "high-performance" }}><RaceWorld racers={visibleRacers} traffic={visibleTraffic} me={me} distanceRef={distanceRef} mySpeed={speed} myModel={cars[carIndex].model} /></Canvas></div>
      <header className="hud-top">
        <div className="brand small">VELOCITY <b>DISTRICT</b></div>
        <div className="pill">● {status}</div><div className="pill">ROOM {room?.code}</div><div className="pill">{racers.length} RACERS</div>
        <button onClick={toggleAudio}>{muted ? "UNMUTE AUDIO" : "MUTE AUDIO"}</button>
        <button onClick={leaveSession}>EXIT RACE</button>
      </header>
      <section className="race-hud">
        <div className="position"><small>POSITION</small><strong>{position}<sup>TH</sup></strong></div>
        <div className="speed"><strong>{speed}</strong><span>KM/H</span><div className="meter"><i style={{ width: `${Math.min(speed / 3.2, 100)}%` }} /></div></div>
        <div className="race-info">
          {room?.mode === "quick" ? <><span>MODE</span><b className="nitro">ENDLESS RUN</b></> : <><span>LAP</span><b>{(localRacer?.lap || 1)} / 3</b></>}
          <span>DISTANCE</span><b>{Math.max(0, Math.floor(localRacer?.distance || 0))} M</b>
          <span>TRAFFIC</span><b className="nitro">{room?.traffic?.length || 0} HAZARDS</b>
          <span>RACERS</span><b>{racers.length} IN ROOM</b>
        </div>
      </section>
      {countdown !== "" && <div className="countdown">{countdown}</div>}
      {crashInfo && <div className="crash-overlay"><div className="crash-card"><span className="eyebrow">RACE INCIDENT</span><h2>TRAFFIC CRASH</h2><p>{crashInfo}. Your run has ended.</p>{room?.mode === "quick" && <button className="primary wide" onClick={rejoinQuickRace}>REJOIN QUICK RACE</button>}<button className="ghost wide" onClick={() => setScreen("lobby")}>BACK TO LOBBY</button></div></div>}
      <div className="controls-hint">W / ↑ ACCELERATE · S / ↓ BRAKE · A / ← LEFT · D / → RIGHT · SPACE HANDBRAKE</div>
      <div className="mobile-controls" aria-label="Touch driving controls">
        <div className="touch-steering">
          <span className="touch-caption">STEERING</span>
          <div className="steering-buttons">
            <button type="button" className="touch-control steer-control" aria-label="Steer left" {...touchKey("arrowleft")}>
              <span>◀</span><small>LEFT</small>
            </button>
            <button type="button" className="touch-control steer-control" aria-label="Steer right" {...touchKey("arrowright")}>
              <span>▶</span><small>RIGHT</small>
            </button>
          </div>
        </div>
        <div className="touch-pedals">
          <button type="button" className="touch-control brake-control" aria-label="Brake" {...touchKey("arrowdown")}>
            <span>▼</span><small>BRAKE</small>
          </button>
          <button type="button" className="touch-control gas-control" aria-label="Accelerate" {...touchKey("arrowup")}>
            <span>▲</span><small>GAS</small>
          </button>
        </div>
      </div>
    </> : screen === "lobby" ? <div className="lobby">
      <header><div className="brand">VELOCITY <b>DISTRICT</b></div><div className="pill">● {status}</div></header>
      <div className="lobby-card">
        <div className="eyebrow">{room?.mode === "quick" ? "QUICK MATCH · ENDLESS SURVIVAL" : "MULTIPLAYER SESSION"}</div><h1>{room?.mode === "quick" ? "Quick race" : "Race lobby"}<span>.</span></h1>
        <div className="room-code">ROOM CODE <b>{room?.code}</b></div>
        <p>Share this code with friends. <b>{racers.length} racer{racers.length === 1 ? "" : "s"} connected</b> · No fixed room cap. {room?.mode === "quick" ? "Any racer can start. Survive the traffic for as long as possible." : "New racers can join until the host starts the race."}</p>
        <div className="racers">{racers.map(p => <div className="racer" key={p.id}>
          <span className="avatar" style={{ background: p.color }}>{p.name.slice(0, 1).toUpperCase()}</span>
          <span><b>{p.name}</b><small>{p.car}{p.id === socket.current?.id ? " · YOU" : ""}</small></span>
          <em>{room?.mode === "quick" ? "READY" : p.id === room?.hostId ? "HOST" : "READY"}</em>
        </div>)}</div>
        {room?.mode === "quick" && localRacer?.crashed && ["racing", "finished"].includes(room.state) ? (
          <button className="primary wide" onClick={rejoinQuickRace}>REJOIN QUICK RACE <span>→</span></button>
        ) : <>
          <button className="primary wide" onClick={start} disabled={!canStart}>
            {room?.mode === "quick"
              ? (canStart ? "START QUICK RACE" : "QUICK RACE IN PROGRESS")
              : (isHost ? (canStart ? "START RACE" : "RACE IN PROGRESS") : "WAITING FOR HOST")} <span>→</span>
          </button>
          {room?.mode !== "quick" && !isHost && <p className="host-note">Only the room host can start the race.</p>}
        </>}
        <button className="ghost wide" onClick={leaveSession}>BACK TO GARAGE</button>
      </div>
    </div> : <div className="menu">
      <header><div className="brand">VELOCITY <b>DISTRICT</b></div><div className="pill">● ONLINE STREET RACING</div></header>
      <div className="hero">
        <div className="eyebrow">HIGHWAY TRAFFIC RUN · ONLINE SEASON 01</div>
        <h1>DODGE THE<br /><i>TRAFFIC.</i></h1><p>Race the highway, weave through traffic and survive the pack.</p>
        <div className="car-show">
          <div className="car-preview-canvas">
            <Canvas camera={{ position: [4.2, 2.8, 5.2], fov: 34 }} dpr={[1, 1.15]} gl={{ antialias: false, powerPreference: "high-performance" }}>
              <ambientLight intensity={1.0} />
              <directionalLight position={[4, 7, 5]} intensity={2.2} />
              <Suspense fallback={null}>
                <CarModel modelUrl={cars[carIndex].model} position={[0, 0, 0]} preview scale={1.45} />
              </Suspense>
            </Canvas>
          </div>
          <div className="car-label"><b>{cars[carIndex].name}</b><small>{cars[carIndex].type} CLASS · TOP SPEED {cars[carIndex].top} KM/H</small></div>
          <div className="car-picker">
            <button onClick={() => setCarIndex((carIndex + cars.length - 1) % cars.length)}>‹</button>
            <span>{carIndex + 1} / {cars.length}</span>
            <button onClick={() => setCarIndex((carIndex + 1) % cars.length)}>›</button>
          </div>
        </div>
      </div>
      <aside className="play-panel">
        <div className="eyebrow">DRIVER PROFILE</div><label>RACER NAME</label>
        <input value={name} onChange={e => setName(e.target.value)} maxLength={18} />
        <button className="primary wide" onClick={() => enter("quick")}>QUICK MATCH <span>→</span></button>
        <div className="split">
          <button className="secondary" onClick={() => enter("create")}>CREATE ROOM</button>
          <button className="secondary" onClick={() => enter("join")}>JOIN ROOM</button>
        </div>
        <input className="code-input" placeholder="ENTER ROOM CODE" value={code} onChange={e => setCode(e.target.value.toUpperCase())} />
        <button className="ghost wide" onClick={() => enter("join")}>JOIN WITH CODE</button>
        <div className="audio-row"><span>MUSIC + ENGINE AUDIO</span><button onClick={toggleAudio}>{muted ? "UNMUTE" : "MUTE"}</button></div>
        <div className="connection">{status === "Connected" ? "● SERVER CONNECTED" : "○ CONNECTING TO SERVER"}</div>
      </aside>
      <footer><span>© 2026 VELOCITY DISTRICT</span><span>WASD TO DRIVE · DODGE TRAFFIC · SHIFT FOR NITRO</span></footer>
    </div>}
  </main>;
}
