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
type Racer = { id: string; name: string; car: string; color: string; x: number; z: number; heading: number; speed: number; lap: number; distance: number; finished: boolean; place: number | null };
type Room = { code: string; state: string; track: string; players: Racer[] };
type Keys = Record<string, boolean>;
const serverUrl = import.meta.env.VITE_SERVER_URL || window.location.origin;

function Road() {
  return <group>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.08, -5]} receiveShadow>
      <planeGeometry args={[150, 150]} /><meshStandardMaterial color="#171d27" />
    </mesh>
    <mesh position={[0, 0.01, -5]}><boxGeometry args={[12, 0.04, 150]} /><meshStandardMaterial color="#252d3a" /></mesh>
    {Array.from({ length: 28 }, (_, i) => <mesh key={i} position={[0, 0.05, -i * 5]}>
      <boxGeometry args={[0.18, 0.04, 2.1]} /><meshBasicMaterial color="#e6e8ed" />
    </mesh>)}
    {[-8, 8].map(x => <group key={x}>{Array.from({ length: 13 }, (_, i) =>
      <group key={i} position={[x, 0, -i * 11]}>
        <mesh position={[0, 2.3, 0]}><cylinderGeometry args={[0.09, 0.12, 4.6, 8]} /><meshStandardMaterial color="#394555" /></mesh>
        <mesh position={[0, 4.7, 0]}><boxGeometry args={[0.35, 0.12, 0.35]} /><meshBasicMaterial color="#f9d66b" /></mesh>
        <pointLight position={[0, 4.5, 0]} intensity={1.2} distance={9} color="#f9d66b" />
      </group>)}</group>)}
    {Array.from({ length: 12 }, (_, i) => <group key={i} position={[i % 2 ? 11 : -11, 0, -i * 12 - 5]}>
      <mesh position={[0, 2.2, 0]}><boxGeometry args={[5, 4.4, 5]} /><meshStandardMaterial color={i % 2 ? "#273447" : "#202b3a"} /></mesh>
      <mesh position={[0, 4.45, 0]}><boxGeometry args={[5.1, 0.12, 5.1]} /><meshStandardMaterial color="#16b8d4" emissive="#08778b" emissiveIntensity={1.2} /></mesh>
    </group>)}
  </group>;
}

function Car({ position, color, heading = 0 }: { position: [number, number, number]; color: string; heading?: number }) {
  return <group position={position} rotation={[0, heading, 0]}>
    <mesh position={[0, 0.58, 0]} castShadow><boxGeometry args={[1.35, 0.48, 2.65]} /><meshStandardMaterial color={color} metalness={0.75} roughness={0.23} /></mesh>
    <mesh position={[0, 0.93, -0.18]} castShadow><boxGeometry args={[1.05, 0.48, 1.28]} /><meshStandardMaterial color="#111a27" metalness={0.5} roughness={0.18} /></mesh>
    <mesh position={[0, 0.91, 0.5]}><boxGeometry args={[0.98, 0.28, 0.05]} /><meshStandardMaterial color="#9dd7ed" metalness={0.8} roughness={0.1} /></mesh>
    {[-0.73, 0.73].flatMap(x => [-0.82, 0.82].map(z => <mesh key={`${x}-${z}`} position={[x, 0.34, z]} rotation={[0, 0, Math.PI / 2]}>
      <cylinderGeometry args={[0.31, 0.31, 0.18, 16]} /><meshStandardMaterial color="#080a0e" roughness={0.9} />
    </mesh>))}
    {[-0.42, 0.42].map(x => <mesh key={x} position={[x, 0.62, 1.34]}><boxGeometry args={[0.24, 0.13, 0.04]} /><meshBasicMaterial color="#ff334f" /></mesh>)}
  </group>;
}

function RaceWorld({ racers, me }: { racers: Racer[]; me: { x: number; z: number; heading: number } }) {
  const camera = useRef<THREE.PerspectiveCamera>(null);
  useFrame((_, dt) => {
    if (!camera.current) return;
    const target = new THREE.Vector3(me.x, 5, me.z + 9);
    camera.current.position.lerp(target, 1 - Math.pow(0.001, dt));
    camera.current.lookAt(me.x, 0, me.z - 3);
  });
  return <>
    <PerspectiveCamera ref={camera} makeDefault position={[0, 5, 9]} fov={68} />
    <color attach="background" args={["#080d18"]} />
    <fog attach="fog" args={["#080d18", 35, 100]} />
    <ambientLight intensity={0.65} />
    <directionalLight position={[8, 14, 5]} intensity={1.6} castShadow />
    <Stars radius={90} depth={35} count={800} factor={3} fade />
    <Road />
    {racers.map(r => <Car key={r.id} position={[r.x, 0.05, r.z]} heading={r.heading} color={r.color} />)}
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
  const start = () => socket.current?.emit("race:start");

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
    let frame = 0;
    const tick = () => {
      const k = keys.current;
      const throttle = (k.w || k.arrowup ? 1 : 0) - (k.s || k.arrowdown ? 1 : 0);
      const steer = (k.a || k.arrowleft ? 1 : 0) - (k.d || k.arrowright ? 1 : 0);
      socket.current?.emit("player:input", { throttle, steer, nitro: !!k.shift });
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [screen]);

  useEffect(() => {
    if (!room) return;
    const mine = room.players.find(p => p.id === socket.current?.id);
    if (mine) {
      setMe({ x: mine.x, z: mine.z, heading: mine.heading });
      setSpeed(Math.round(mine.speed));
      const sorted = [...room.players].sort((a, b) => b.z - a.z);
      setPosition(sorted.findIndex(p => p.id === mine.id) + 1);
    }
    if (room.state === "racing" || room.state === "countdown") setScreen("race");
  }, [room]);

  const racers = room?.players || [];
  return <main className="app">
    {screen === "race" ? <>
      <div className="game"><Canvas shadows dpr={[1, 1.5]}><RaceWorld racers={racers} me={me} /></Canvas></div>
      <header className="hud-top">
        <div className="brand small">VELOCITY <b>DISTRICT</b></div>
        <div className="pill">● {status}</div><div className="pill">ROOM {room?.code}</div>
        <button onClick={() => setScreen("lobby")}>EXIT RACE</button>
      </header>
      <section className="race-hud">
        <div className="position"><small>POSITION</small><strong>{position}<sup>TH</sup></strong></div>
        <div className="speed"><strong>{speed}</strong><span>KM/H</span><div className="meter"><i style={{ width: `${Math.min(speed / 3.2, 100)}%` }} /></div></div>
        <div className="race-info"><span>LAP</span><b>{(room?.players.find(p=>p.id===socket.current?.id)?.lap)||1} / 3</b><span>NITRO</span><b className="nitro">READY ▰▰▰</b></div>
      </section>
      {countdown !== "" && <div className="countdown">{countdown}</div>}
      <div className="controls-hint">WASD / ARROWS · SHIFT NITRO · SPACE HANDBRAKE</div>
      <div className="touch">
        <button onTouchStart={() => keys.current.arrowup = true} onTouchEnd={() => keys.current.arrowup = false}>▲</button>
        <button onTouchStart={() => keys.current.arrowleft = true} onTouchEnd={() => keys.current.arrowleft = false}>◀</button>
        <button onTouchStart={() => keys.current.arrowdown = true} onTouchEnd={() => keys.current.arrowdown = false}>▼</button>
        <button onTouchStart={() => keys.current.arrowright = true} onTouchEnd={() => keys.current.arrowright = false}>▶</button>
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
        <div className="eyebrow">THE CITY IS YOURS · SEASON 01</div>
        <h1>OWN THE<br /><i>STREETS.</i></h1><p>Build your legend. Push the limits. Leave them behind.</p>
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
      <footer><span>© 2026 VELOCITY DISTRICT</span><span>WASD TO DRIVE · SHIFT FOR NITRO</span></footer>
    </div>}
  </main>;
}
