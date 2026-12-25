import React, { useEffect, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { PerspectiveCamera, Stars } from "@react-three/drei";
import { io, Socket } from "socket.io-client";
import * as THREE from "three";

const cars = [
  { name: "Apex R", type: "Street", color: "#ed3348", top: 278 },
  { name: "Vortex GT", type: "Track", color: "#16b8d4", top: 302 },
  { name: "Nebula X", type: "Hyper", color: "#a78bfa", top: 330 },
  { name: "Nightfall S", type: "Sport", color: "#f5a623", top: 290 }
];
type Racer = { id: string; name: string; car: string; color: string; x: number; z: number; heading: number; speed: number; lap: number; distance: number; finished: boolean; crashed?: boolean; place: number | null };
type TrafficCar = { id: string; x: number; distance: number; color: string; z?: number };
type Room = { code: string; state: string; track: string; players: Racer[]; traffic: TrafficCar[] };
type Keys = Record<string, boolean>;
const serverUrl = import.meta.env.VITE_SERVER_URL || (import.meta.env.DEV ? "http://localhost:3001" : window.location.origin);

function Road({ distance }: { distance: number }) {
  const dashOffset = (distance * 0.35) % 10;
  const treeOffset = (distance * 0.35) % 8;
  const lampOffset = (distance * 0.35) % 20;
  return <group>
    {/* A long road slab with continuously scrolling markings and scenery. */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.12, -48]} receiveShadow>
      <planeGeometry args={[180, 240]} /><meshStandardMaterial color="#315b38" />
    </mesh>
    <mesh position={[0, -0.03, -48]} receiveShadow>
      <boxGeometry args={[13, 0.12, 240]} /><meshStandardMaterial color="#242a32" roughness={0.96} />
    </mesh>
    <mesh position={[-6.55, 0.05, -48]}><boxGeometry args={[0.22, 0.12, 240]} /><meshStandardMaterial color="#e9e6d8" /></mesh>
    <mesh position={[6.55, 0.05, -48]}><boxGeometry args={[0.22, 0.12, 240]} /><meshStandardMaterial color="#e9e6d8" /></mesh>
    {[-2.18, 2.18].map(x => <group key={x}>{Array.from({ length: 22 }, (_, i) =>
      <mesh key={i} position={[x, 0.055, 6 - i * 10 + dashOffset]}>
        <boxGeometry args={[0.12, 0.025, 4.4]} /><meshBasicMaterial color="#f3f3ed" />
      </mesh>)}</group>)}
    {/* Guard rails and posts scroll towards the player as distance increases. */}
    {[-7, 7].map(x => <group key={x}>
      <mesh position={[x, 0.72, -48]}><boxGeometry args={[0.16, 0.16, 240]} /><meshStandardMaterial color="#9aa7b2" metalness={0.65} roughness={0.38} /></mesh>
      {Array.from({ length: 28 }, (_, i) => <mesh key={i} position={[x, 0.36, 8 - i * 8 + (distance % 8)]}>
        <boxGeometry args={[0.22, 0.72, 0.2]} /><meshStandardMaterial color="#576471" />
      </mesh>)}
    </group>)}
    {/* Trees */}
    {Array.from({ length: 26 }, (_, i) => [-1, 1].map(side => <group key={`${i}-${side}`} position={[side * (10 + (i % 3) * 1.6), 0, 8 - i * 8 + treeOffset]}>
      <mesh position={[0, 0.75, 0]}><cylinderGeometry args={[0.18, 0.25, 1.5, 7]} /><meshStandardMaterial color="#765039" /></mesh>
      <mesh position={[0, 2.15, 0]}><coneGeometry args={[1.15, 2.8, 7]} /><meshStandardMaterial color={i % 2 ? "#347548" : "#28643d"} roughness={0.9} /></mesh>
    </group>))}
    {/* Repeating overhead street lamps */}
    {[-8.9, 8.9].map(x => <group key={x}>{Array.from({ length: 12 }, (_, i) =>
      <group key={i} position={[x, 0, 8 - i * 20 + lampOffset]}>
        <mesh position={[0, 2.7, 0]}><cylinderGeometry args={[0.07, 0.09, 5.4, 8]} /><meshStandardMaterial color="#596675" /></mesh>
        <mesh position={[x < 0 ? 0.9 : -0.9, 5.25, 0]}><boxGeometry args={[1.8, 0.12, 0.12]} /><meshStandardMaterial color="#596675" /></mesh>
        <mesh position={[x < 0 ? 1.55 : -1.55, 5.05, 0]}><boxGeometry args={[0.5, 0.12, 0.35]} /><meshBasicMaterial color="#ffe4a3" /></mesh>
        <pointLight position={[x < 0 ? 1.55 : -1.55, 4.9, 0]} intensity={0.45} distance={6} color="#ffe4a3" />
      </group>)}</group>)}
  </group>;
}
function Car({ position, color, heading = 0, speed = 0 }: { position: [number, number, number]; color: string; heading?: number; speed?: number }) {
  const body = useRef<THREE.Group>(null);
  const wheels = useRef<(THREE.Mesh | null)[]>([]);
  useFrame((_, dt) => {
    if (body.current) {
      body.current.position.lerp(new THREE.Vector3(...position), 1 - Math.exp(-dt * 14));
      body.current.rotation.y = THREE.MathUtils.lerp(body.current.rotation.y, heading, 1 - Math.exp(-dt * 12));
    }
    for (const wheel of wheels.current) {
      if (wheel) wheel.rotation.x -= (speed / 3.6) * dt * 0.22;
    }
  });
  return <group ref={body} position={position} rotation={[0, heading, 0]}>
    <mesh position={[0, 0.58, 0]} castShadow><boxGeometry args={[1.35, 0.48, 2.65]} /><meshStandardMaterial color={color} metalness={0.75} roughness={0.23} /></mesh>
    <mesh position={[0, 0.93, -0.18]} castShadow><boxGeometry args={[1.05, 0.48, 1.28]} /><meshStandardMaterial color="#111a27" metalness={0.5} roughness={0.18} /></mesh>
    <mesh position={[0, 0.91, 0.5]}><boxGeometry args={[0.98, 0.28, 0.05]} /><meshStandardMaterial color="#9dd7ed" metalness={0.8} roughness={0.1} /></mesh>
    {[-0.73, 0.73].flatMap((x, xi) => [-0.82, 0.82].map((z, zi) => {
      const index = xi * 2 + zi;
      return <mesh key={index} ref={node => { wheels.current[index] = node; }} position={[x, 0.34, z]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.31, 0.31, 0.18, 16]} /><meshStandardMaterial color="#080a0e" roughness={0.9} />
      </mesh>;
    }))}
    {[-0.42, 0.42].map(x => <mesh key={x} position={[x, 0.62, 1.34]}><boxGeometry args={[0.24, 0.13, 0.04]} /><meshBasicMaterial color="#ff334f" /></mesh>)}
  </group>;
}
function RaceWorld({ racers, traffic, me, distance, mySpeed }: {
  racers: Racer[];
  traffic: TrafficCar[];
  me: { x: number; z: number; heading: number };
  distance: number;
  mySpeed: number;
}) {
  const camera = useRef<THREE.PerspectiveCamera>(null);
  useFrame((_, dt) => {
    if (!camera.current) return;
    // Keep the chase camera slightly behind the vehicle so steering is visible.
    const target = new THREE.Vector3(me.x * 0.2, 5.4, 11);
    camera.current.position.lerp(target, 1 - Math.exp(-dt * 5));
    camera.current.lookAt(me.x * 0.08, 0.65, -18);
  });
  return <>
    <PerspectiveCamera ref={camera} makeDefault position={[0, 5.4, 11]} fov={66} />
    <color attach="background" args={["#8ec9e8"]} />
    <fog attach="fog" args={["#8ec9e8", 80, 210]} />
    <hemisphereLight args={["#e9f7ff", "#486b43", 1.2]} />
    <ambientLight intensity={0.55} />
    <directionalLight position={[-12, 22, 8]} intensity={2.1} castShadow />
    <Road distance={distance} />
    {traffic.map(t => <Car key={t.id} position={[t.x, 0.04, t.z ?? 0]} color={t.color} speed={55} />)}
    {racers.map(r => <Car key={r.id} position={[r.x, 0.05, r.z]} heading={r.heading} color={r.color} speed={r.speed} />)}
    <Car position={[me.x, 0.05, 0]} heading={me.heading} color="#ed3348" speed={mySpeed} />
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
  const start = () => { setCrashInfo(null); socket.current?.emit("race:start"); };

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
    if (room.state === "racing" || room.state === "countdown" || room.state === "finished") setScreen("race");
    const meNow = room.players.find(p => p.id === socket.current?.id);
    if (meNow && !meNow.crashed) setCrashInfo(null);
  }, [room]);

  const racers = room?.players || [];
  const localRacer = racers.find(p => p.id === socket.current?.id);
  const currentDistance = localRacer?.distance || 0;
  const visibleRacers = racers
    .filter(p => p.id !== socket.current?.id && Math.abs(p.distance - currentDistance) < 150)
    .map(p => ({ ...p, z: -(p.distance - currentDistance) * 0.35 }));
  const visibleTraffic = (room?.traffic || [])
    .map(t => ({ ...t, z: -(t.distance - currentDistance) * 0.35 }))
    .filter(t => t.z > -150 && t.z < 28);
  return <main className="app">
    {screen === "race" ? <>
      <div className="game"><Canvas shadows dpr={[1, 1.5]}><RaceWorld racers={visibleRacers} traffic={visibleTraffic} me={me} distance={currentDistance} mySpeed={speed} /></Canvas></div>
      <header className="hud-top">
        <div className="brand small">VELOCITY <b>DISTRICT</b></div>
        <div className="pill">● {status}</div><div className="pill">ROOM {room?.code}</div>
        <button onClick={() => setScreen("lobby")}>EXIT RACE</button>
      </header>
      <section className="race-hud">
        <div className="position"><small>POSITION</small><strong>{position}<sup>TH</sup></strong></div>
        <div className="speed"><strong>{speed}</strong><span>KM/H</span><div className="meter"><i style={{ width: `${Math.min(speed / 3.2, 100)}%` }} /></div></div>
        <div className="race-info"><span>LAP</span><b>{(room?.players.find(p=>p.id===socket.current?.id)?.lap)||1} / 3</b><span>DISTANCE</span><b>{Math.floor(room?.players.find(p=>p.id===socket.current?.id)?.distance || 0)} M</b><span>TRAFFIC</span><b className="nitro">{room?.traffic?.length || 0} HAZARDS</b></div>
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
        <p>Share this code with friends. Up to 8 racers can join this room.</p>
        <div className="racers">{racers.map((p, i) => <div className="racer" key={p.id}>
          <span className="avatar" style={{ background: p.color }}>{p.name.slice(0, 1).toUpperCase()}</span>
          <span><b>{p.name}</b><small>{p.car}{p.id === socket.current?.id ? " · YOU" : ""}</small></span>
          <em>{i === 0 ? "HOST" : "READY"}</em>
        </div>)}</div>
        <button className="primary wide" onClick={start}>START RACE <span>→</span></button>
        <button className="ghost wide" onClick={() => setScreen("menu")}>BACK TO GARAGE</button>
      </div>
    </div> : <div className="menu">
      <header><div className="brand">VELOCITY <b>DISTRICT</b></div><div className="pill">● ONLINE STREET RACING</div></header>
      <div className="hero">
        <div className="eyebrow">HIGHWAY TRAFFIC RUN · ONLINE SEASON 01</div>
        <h1>DODGE THE<br /><i>TRAFFIC.</i></h1><p>Race the highway, weave through traffic and survive the pack.</p>
        <div className="car-show">
          <div className="car-art" style={{ "--car": cars[carIndex].color } as React.CSSProperties}>
            <div className="car-roof" /><div className="car-body" /><div className="wheel w1" /><div className="wheel w2" />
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
