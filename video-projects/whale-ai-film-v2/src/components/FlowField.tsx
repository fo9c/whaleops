// Three.js background: a silver/cobalt point-wave with a few flowing threads.
// Driven only by the Remotion frame → deterministic in every render.
import React, {useMemo} from 'react';
import {ThreeCanvas} from '@remotion/three';
import {useThree} from '@react-three/fiber';
import {useCurrentFrame} from 'remotion';
import * as THREE from 'three';
import {H, W} from '../theme';

const COLS = 150;
const ROWS = 56;

const Wave: React.FC<{t: number}> = ({t}) => {
  const geom = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(COLS * ROWS * 3);
    const col = new Float32Array(COLS * ROWS * 3);
    const a = new THREE.Color('#9FB0C8');
    const b = new THREE.Color('#4D6BFE');
    for (let r = 0; r < ROWS; r++)
      for (let cI = 0; cI < COLS; cI++) {
        const i = r * COLS + cI;
        const k = Math.pow(cI / (COLS - 1), 1.4) * (0.35 + 0.65 * (r / ROWS));
        const m = a.clone().lerp(b, k);
        col[i * 3] = m.r;
        col[i * 3 + 1] = m.g;
        col[i * 3 + 2] = m.b;
      }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  }, []);
  const pos = geom.attributes.position.array as Float32Array;
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      const i = r * COLS + c;
      const x = (c / (COLS - 1) - 0.5) * 22;
      const z = (r / (ROWS - 1) - 0.5) * 9;
      const y = 0.42 * Math.sin(x * 0.42 + t * 0.55) * Math.cos(z * 0.55 + t * 0.35) + 0.22 * Math.sin((x + z) * 0.7 - t * 0.8);
      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z;
    }
  geom.attributes.position.needsUpdate = true;
  return (
    <points geometry={geom}>
      <pointsMaterial size={0.045} vertexColors transparent opacity={0.85} sizeAttenuation depthWrite={false} />
    </points>
  );
};

const Threads: React.FC<{t: number}> = ({t}) => {
  const lines = useMemo(
    () =>
      Array.from({length: 7}, (_, k) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(160 * 3), 3));
        const mat = new THREE.LineBasicMaterial({color: k % 3 === 0 ? '#4D6BFE' : '#AFBBCD', transparent: true, opacity: k % 3 === 0 ? 0.55 : 0.45});
        return new THREE.Line(g, mat);
      }),
    [],
  );
  lines.forEach((line, k) => {
    const arr = line.geometry.attributes.position.array as Float32Array;
    for (let i = 0; i < 160; i++) {
      const x = (i / 159 - 0.5) * 24;
      arr[i * 3] = x;
      arr[i * 3 + 1] = 1.1 + k * 0.16 + 0.35 * Math.sin(x * 0.35 + t * (0.4 + k * 0.05) + k);
      arr[i * 3 + 2] = -2 + 0.5 * Math.cos(x * 0.25 + k);
    }
    line.geometry.attributes.position.needsUpdate = true;
  });
  return (
    <>
      {lines.map((l, k) => (
        <primitive key={k} object={l} />
      ))}
    </>
  );
};

const Rig: React.FC<{dolly: number; t: number}> = ({dolly, t}) => {
  const camera = useThree((s) => s.camera);
  camera.position.set(Math.sin(t * 0.15) * 0.6, 2.6 - dolly * 0.4, 9 - dolly);
  camera.lookAt(0, 0, 0);
  return null;
};

export const FlowField: React.FC<{offset?: number; dolly?: number}> = ({offset = 0, dolly = 0}) => {
  const frame = useCurrentFrame();
  const t = (frame + offset) / 30;
  return (
    <ThreeCanvas width={W} height={H} gl={{antialias: true, alpha: true}} camera={{fov: 40, position: [0, 2.6, 9], near: 0.1, far: 100}}>
      <Rig dolly={dolly} t={t} />
      <Wave t={t} />
      <Threads t={t} />
    </ThreeCanvas>
  );
};
