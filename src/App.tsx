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
type Room = { code: string; hostId: string; state: string; track: string; players: Racer[]; traffic: TrafficCar[] };
type Keys = Record<string, boolean>;
const serverUrl = import.meta.env.VITE_SERVER_URL || (import.meta.env.DEV ? "http://localhost:3001" : window.location.origin);

function Road({ distance }: { distance: number }) {
  const surfaces = useMemo(() => {
    const size = 512;
    const hash = (x: number, y: number, seed: number) => {
      const value = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
      return value - Math.floor(value);
    };
    const makeTexture = (canvas: HTMLCanvasElement, isColor: boolean) => {
      const texture = new THREE.CanvasTexture(canvas);
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 8;
      if (isColor) texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    };

    const asphaltCanvas = document.createElement("canvas");
    const bumpCanvas = document.createElement("canvas");
    const groundCanvas = document.createElement("canvas");
    [asphaltCanvas, bumpCanvas, groundCanvas].forEach(canvas => {
      canvas.width = size;
      canvas.height = size;
    });
    const asphaltContext = asphaltCanvas.getContext("2d");
    const bumpContext = bumpCanvas.getContext("2d");
    const groundContext = groundCanvas.getContext("2d");
    if (!asphaltContext || !bumpContext || !groundContext) {
      throw new Error("Could not build the highway surface textures");
    }

    const asphalt = asphaltContext.createImageData(size, size);
    const bump = bumpContext.createImageData(size, size);
    const ground = groundContext.createImageData(size, size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const index = (y * size + x) * 4;
        const grain = hash(x, y, 4);
        const broad = Math.sin(x * 0.018 + Math.sin(y * 0.013) * 2.2) * 0.55
          + Math.cos(y * 0.025 + Math.sin(x * 0.009)) * 0.45;
        const asphaltValue = Math.max(42, Math.min(142, 84 + broad * 10 + (grain - 0.5) * 38));
        asphalt.data[index] = asphaltValue * 1.03;
        asphalt.data[index + 1] = asphaltValue * 1.02;
        asphalt.data[index + 2] = asphaltValue * 0.99;
        asphalt.data[index + 3] = 255;

        const relief = Math.max(28, Math.min(220, 118 + broad * 22 + (grain - 0.5) * 104));
        bump.data[index] = relief;
        bump.data[index + 1] = relief;
        bump.data[index + 2] = relief;
        bump.data[index + 3] = 255;

        const soilNoise = hash(x, y, 19);
        const vegetation = Math.sin(x * 0.021 + y * 0.014) * 8 + Math.cos(y * 0.017) * 7;
        ground.data[index] = Math.max(28, Math.min(110, 54 + vegetation * 0.8 + (soilNoise - 0.5) * 29));
        ground.data[index + 1] = Math.max(38, Math.min(132, 76 + vegetation + (soilNoise - 0.5) * 39));
        ground.data[index + 2] = Math.max(22, Math.min(88, 39 + vegetation * 0.45 + (soilNoise - 0.5) * 19));
        ground.data[index + 3] = 255;
      }
    }
    asphaltContext.putImageData(asphalt, 0, 0);
    bumpContext.putImageData(bump, 0, 0);
    groundContext.putImageData(ground, 0, 0);

    const asphaltMap = makeTexture(asphaltCanvas, true);
    const asphaltBump = makeTexture(bumpCanvas, false);
    const groundMap = makeTexture(groundCanvas, true);
    asphaltMap.repeat.set(4, 80);
    asphaltBump.repeat.copy(asphaltMap.repeat);
    groundMap.repeat.set(34, 42);
    return { asphaltMap, asphaltBump, groundMap };
  }, []);

  const phase = (value: number, length: number) => ((value % length) + length) % length;
  const dashOffset = phase(distance * 0.35, 10);
  const sceneryOffset = phase(distance * 0.35, 10);
  surfaces.asphaltMap.offset.y = phase(distance, 260) / 260;
  surfaces.asphaltBump.offset.y = surfaces.asphaltMap.offset.y;
  surfaces.groundMap.offset.y = phase(distance * 0.35, 320) / 320;

  const treeColors = ["#315c3d", "#3b6745", "#496e4a", "#2d5138", "#58764b"];
  return <group>
    {/* Textured roadside terrain extends beyond the camera's fog horizon. */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.17, -48]} receiveShadow>
      <planeGeometry args={[280, 340]} />
      <meshStandardMaterial map={surfaces.groundMap} color="#c2c5ac" roughness={1} />
    </mesh>

    {/* Asphalt slab and a tiled, rough road surface. */}
    <mesh position={[0, -0.075, -48]} receiveShadow>
      <boxGeometry args={[13.25, 0.2, 260]} />
      <meshStandardMaterial color="#292d30" roughness={0.98} />
    </mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.027, -48]} receiveShadow>
      <planeGeometry args={[13, 260]} />
      <meshStandardMaterial map={surfaces.asphaltMap} bumpMap={surfaces.asphaltBump} bumpScale={0.035} roughness={0.96} metalness={0.02} />
    </mesh>

    {/* Concrete shoulders and clean highway edge markings. */}
    {[-7.12, 7.12].map(x => <group key={x}>
      <mesh position={[x, -0.018, -48]} receiveShadow>
        <boxGeometry args={[1.0, 0.14, 260]} />
        <meshStandardMaterial color="#858987" roughness={0.94} />
      </mesh>
      <mesh position={[x < 0 ? -6.48 : 6.48, 0.049, -48]}>
        <boxGeometry args={[0.13, 0.025, 260]} />
        <meshStandardMaterial color="#e7e5d8" roughness={0.7} />
      </mesh>
    </group>)}

    {/* Three clearly marked lanes with slightly worn reflective paint. */}
    {[-2.16, 2.16].map(x => <group key={x}>
      {Array.from({ length: 26 }, (_, i) =>
        <mesh key={i} position={[x, 0.052, 7 - i * 10 + dashOffset]}>
          <boxGeometry args={[0.12, 0.025, 4.6]} />
          <meshStandardMaterial color="#e6e7df" roughness={0.72} />
        </mesh>)}
    </group>)}

    {/* Guard rails, support posts and roadside reflectors. */}
    {[-1, 1].map(side => <group key={side}>
      <mesh position={[side * 7.72, 0.72, -48]} castShadow>
        <boxGeometry args={[0.16, 0.18, 260]} />
        <meshStandardMaterial color="#a6adb0" metalness={0.72} roughness={0.36} />
      </mesh>
      <mesh position={[side * 7.72, 0.48, -48]}>
        <boxGeometry args={[0.12, 0.09, 260]} />
        <meshStandardMaterial color="#707b80" metalness={0.64} roughness={0.45} />
      </mesh>
      {Array.from({ length: 33 }, (_, i) => <group key={i} position={[side * 7.72, 0, 8 - i * 8 + phase(distance * 0.35, 8)]}>
        <mesh position={[0, 0.34, 0]} castShadow>
          <boxGeometry args={[0.2, 0.68, 0.18]} />
          <meshStandardMaterial color="#697276" metalness={0.42} roughness={0.62} />
        </mesh>
        <mesh position={[-side * 0.105, 0.82, 0]}>
          <boxGeometry args={[0.025, 0.18, 0.34]} />
          <meshBasicMaterial color={i % 2 ? "#f1e5c6" : "#d36b43"} />
        </mesh>
      </group>)}
    </group>)}

    {/* Low roadside shrubs and rocks make the landscape less repetitive. */}
    {Array.from({ length: 34 }, (_, i) => [-1, 1].map(side => <group
      key={`bush-${i}-${side}`}
      position={[side * (9.8 + (i % 4) * 1.35), 0, 7 - i * 7 + sceneryOffset]}
      scale={0.72 + (i % 5) * 0.13}
    >
      <mesh position={[0, 0.42, 0]} castShadow>
        <icosahedronGeometry args={[0.82, 1]} />
        <meshStandardMaterial color={treeColors[(i + 2) % treeColors.length]} roughness={1} />
      </mesh>
      <mesh position={[0.46, 0.28, -0.22]} scale={0.7}>
        <icosahedronGeometry args={[0.72, 1]} />
        <meshStandardMaterial color={treeColors[i % treeColors.length]} roughness={1} />
      </mesh>
    </group>))}

    {Array.from({ length: 24 }, (_, i) => [-1, 1].map(side => <mesh
      key={`rock-${i}-${side}`}
      position={[side * (9.2 + (i % 5) * 1.15), 0.12, 5 - i * 10 + sceneryOffset]}
      rotation={[0.2 * (i % 3), i * 0.7, 0.1]}
      scale={[0.5 + (i % 3) * 0.16, 0.22 + (i % 2) * 0.12, 0.35 + (i % 4) * 0.1]}
    >
      <icosahedronGeometry args={[1, 1]} />
      <meshStandardMaterial color={i % 2 ? "#77776e" : "#8b8171"} roughness={1} />
    </mesh>))}

    {/* Varied evergreen trees with layered crowns and natural colour variation. */}
    {Array.from({ length: 25 }, (_, i) => [-1, 1].map(side => {
      const size = 0.78 + ((i * 17 + (side + 1) * 9) % 8) * 0.1;
      const color = treeColors[(i + (side > 0 ? 1 : 3)) % treeColors.length];
      return <group
        key={`tree-${i}-${side}`}
        position={[side * (14 + (i % 4) * 4.4), 0, 9 - i * 10 + sceneryOffset]}
        scale={[size, size * (1 + (i % 3) * 0.08), size]}
      >
        <mesh position={[0, 1.15, 0]} castShadow>
          <cylinderGeometry args={[0.13, 0.23, 2.3, 7]} />
          <meshStandardMaterial color="#614632" roughness={1} />
        </mesh>
        <mesh position={[0, 2.0, 0]} castShadow>
          <coneGeometry args={[1.55, 3.2, 9]} />
          <meshStandardMaterial color={color} roughness={1} />
        </mesh>
        <mesh position={[0, 2.95, 0]} castShadow>
          <coneGeometry args={[1.18, 2.8, 9]} />
          <meshStandardMaterial color={treeColors[(i + 1) % treeColors.length]} roughness={1} />
        </mesh>
        <mesh position={[0, 3.72, 0]} castShadow>
          <coneGeometry args={[0.78, 2.2, 9]} />
          <meshStandardMaterial color={color} roughness={1} />
        </mesh>
      </group>;
    }))}

    {/* Distant rolling hills add depth beyond the roadside tree line. */}
    {Array.from({ length: 7 }, (_, i) => [-1, 1].map(side => <mesh
      key={`hill-${i}-${side}`}
      position={[side * (34 + (i % 3) * 9), 5 + (i % 2) * 2, -128 + i * 27]}
      rotation={[0, side * 0.18, side * 0.08]}
      castShadow
    >
      <coneGeometry args={[18 + (i % 3) * 4, 25 + (i % 2) * 8, 9]} />
      <meshStandardMaterial color={["#718574", "#637c6a", "#82917a"][i % 3]} roughness={1} />
    </mesh>))}
  </group>;
}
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

  useFrame((_, dt) => {
    if (!group.current) return;
    if (preview) {
      group.current.rotation.y += dt * 0.42;
      return;
    }
    group.current.position.lerp(new THREE.Vector3(...position), 1 - Math.exp(-dt * 16));
    const targetRotation = Math.PI + heading;
    group.current.rotation.y = THREE.MathUtils.lerp(group.current.rotation.y, targetRotation, 1 - Math.exp(-dt * 12));
  });

  return <group ref={group} position={position} rotation={[0, Math.PI + heading, 0]} scale={scale}>
    <primitive object={instance} />
  </group>;
}
function RaceWorld({ racers, traffic, me, distance, mySpeed, myModel }: {
  racers: Racer[];
  traffic: TrafficCar[];
  me: { x: number; z: number; heading: number };
  distance: number;
  mySpeed: number;
  myModel: string;
}) {
  const camera = useRef<THREE.PerspectiveCamera>(null);
  useFrame((_, dt) => {
    if (!camera.current) return;
    const target = new THREE.Vector3(me.x * 0.34, 3.9, 8.8);
    camera.current.position.lerp(target, 1 - Math.exp(-dt * 5.5));
    camera.current.lookAt(me.x * 0.1, 0.62, -27);
  });
  return <>
    <PerspectiveCamera ref={camera} makeDefault position={[0, 5.1, 10.5]} fov={66} />
    <color attach="background" args={["#b8d1dc"]} />
    <Sky distance={450000} sunPosition={[90, 32, 55]} turbidity={7.5} rayleigh={2.4} mieCoefficient={0.005} mieDirectionalG={0.82} />
    <fog attach="fog" args={["#b8cbd0", 72, 275]} />
    <hemisphereLight args={["#e5f1f7", "#43513e", 1.35]} />
    <ambientLight intensity={0.42} />
    <directionalLight position={[-18, 28, 12]} intensity={2.6} castShadow shadow-mapSize-width={2048} shadow-mapSize-height={2048} />
    <Road distance={distance} />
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
    s.connect();
    return () => { s.disconnect(); };
  }, []);

  const enter = (mode: "create" | "join" | "quick") => {
    const s = socket.current;
    if (!s?.connected) { window.alert("The game server is not connected yet."); return; }
    const details = { name, car: cars[carIndex].name, color: cars[carIndex].color };
    if (mode === "create") s.emit("room:create", details);
    if (mode === "join") s.emit("room:join", { ...details, code: code.trim().toUpperCase() });
    if (mode === "quick") s.emit("room:quick", details);
  };
  const start = () => {
    if (room?.hostId !== socket.current?.id) return;
    setCrashInfo(null);
    socket.current?.emit("race:start");
  };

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
  const visibleRacers = racers
    .filter(p => p.id !== socket.current?.id && Math.abs(p.distance - currentDistance) < 150)
    .sort((a, b) => Math.abs(a.distance - currentDistance) - Math.abs(b.distance - currentDistance))
    .slice(0, 24)
    .map(p => ({ ...p, z: -(p.distance - currentDistance) * 0.35 }));
  const visibleTraffic = (room?.traffic || [])
    .map(t => ({ ...t, z: -(t.distance - currentDistance) * 0.35 }))
    .filter(t => t.z > -150 && t.z < 28);
  const isHost = room?.hostId === socket.current?.id;
  const canStart = Boolean(isHost && (room?.state === "waiting" || room?.state === "finished") && racers.length > 0);
  return <main className="app">
    {screen === "race" ? <>
      <div className="game"><Canvas shadows dpr={[1, 1.5]}><RaceWorld racers={visibleRacers} traffic={visibleTraffic} me={me} distance={currentDistance} mySpeed={speed} myModel={cars[carIndex].model} /></Canvas></div>
      <header className="hud-top">
        <div className="brand small">VELOCITY <b>DISTRICT</b></div>
        <div className="pill">● {status}</div><div className="pill">ROOM {room?.code}</div><div className="pill">{racers.length} RACERS</div>
        <button onClick={() => setScreen("lobby")}>EXIT RACE</button>
      </header>
      <section className="race-hud">
        <div className="position"><small>POSITION</small><strong>{position}<sup>TH</sup></strong></div>
        <div className="speed"><strong>{speed}</strong><span>KM/H</span><div className="meter"><i style={{ width: `${Math.min(speed / 3.2, 100)}%` }} /></div></div>
        <div className="race-info"><span>LAP</span><b>{(room?.players.find(p=>p.id===socket.current?.id)?.lap)||1} / 3</b><span>DISTANCE</span><b>{Math.floor(room?.players.find(p=>p.id===socket.current?.id)?.distance || 0)} M</b><span>TRAFFIC</span><b className="nitro">{room?.traffic?.length || 0} HAZARDS</b><span>RACERS</span><b>{racers.length} IN ROOM</b></div>
      </section>
      {countdown !== "" && <div className="countdown">{countdown}</div>}
      {crashInfo && <div className="crash-overlay"><div className="crash-card"><span className="eyebrow">RACE INCIDENT</span><h2>TRAFFIC CRASH</h2><p>{crashInfo}. Your run has ended.</p><button className="primary wide" onClick={() => setScreen("lobby")}>BACK TO LOBBY</button></div></div>}
      <div className="controls-hint">W / ↑ ACCELERATE · S / ↓ BRAKE · A / ← LEFT · D / → RIGHT · SHIFT NITRO · SPACE HANDBRAKE</div>
      <div className="touch">
        <button onPointerDown={() => keys.current.arrowup = true} onPointerUp={() => keys.current.arrowup = false} onPointerLeave={() => keys.current.arrowup = false}>▲</button>
        <button onPointerDown={() => keys.current.arrowleft = true} onPointerUp={() => keys.current.arrowleft = false} onPointerLeave={() => keys.current.arrowleft = false}>◀</button>
        <button onPointerDown={() => keys.current.arrowdown = true} onPointerUp={() => keys.current.arrowdown = false} onPointerLeave={() => keys.current.arrowdown = false}>▼</button>
        <button onPointerDown={() => keys.current.arrowright = true} onPointerUp={() => keys.current.arrowright = false} onPointerLeave={() => keys.current.arrowright = false}>▶</button>
      </div>
    </> : screen === "lobby" ? <div className="lobby">
      <header><div className="brand">VELOCITY <b>DISTRICT</b></div><div className="pill">● {status}</div></header>
      <div className="lobby-card">
        <div className="eyebrow">MULTIPLAYER SESSION</div><h1>Race lobby<span>.</span></h1>
        <div className="room-code">ROOM CODE <b>{room?.code}</b></div>
        <p>Share this code with friends. <b>{racers.length} racer{racers.length === 1 ? "" : "s"} connected</b> · No fixed room cap. New racers can join until the host starts the race.</p>
        <div className="racers">{racers.map(p => <div className="racer" key={p.id}>
          <span className="avatar" style={{ background: p.color }}>{p.name.slice(0, 1).toUpperCase()}</span>
          <span><b>{p.name}</b><small>{p.car}{p.id === socket.current?.id ? " · YOU" : ""}</small></span>
          <em>{p.id === room?.hostId ? "HOST" : "READY"}</em>
        </div>)}</div>
        <button className="primary wide" onClick={start} disabled={!canStart}>
          {isHost ? (canStart ? "START RACE" : "RACE IN PROGRESS") : "WAITING FOR HOST"} <span>→</span>
        </button>
        {!isHost && <p className="host-note">Only the room host can start the race.</p>}
        <button className="ghost wide" onClick={() => setScreen("menu")}>BACK TO GARAGE</button>
      </div>
    </div> : <div className="menu">
      <header><div className="brand">VELOCITY <b>DISTRICT</b></div><div className="pill">● ONLINE STREET RACING</div></header>
      <div className="hero">
        <div className="eyebrow">HIGHWAY TRAFFIC RUN · ONLINE SEASON 01</div>
        <h1>DODGE THE<br /><i>TRAFFIC.</i></h1><p>Race the highway, weave through traffic and survive the pack.</p>
        <div className="car-show">
          <div className="car-preview-canvas">
            <Canvas camera={{ position: [4.2, 2.8, 5.2], fov: 34 }} dpr={[1, 1.5]}>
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
        <div className="audio-row"><span>GAME AUDIO</span><button onClick={() => setMuted(!muted)}>{muted ? "UNMUTE" : "MUTE"}</button></div>
        <div className="connection">{status === "Connected" ? "● SERVER CONNECTED" : "○ CONNECTING TO SERVER"}</div>
      </aside>
      <footer><span>© 2026 VELOCITY DISTRICT</span><span>WASD TO DRIVE · DODGE TRAFFIC · SHIFT FOR NITRO</span></footer>
    </div>}
  </main>;
}
