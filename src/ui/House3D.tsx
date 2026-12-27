import { tr } from '../i18n';
import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { dropPosition, type Conduit, type Project } from '../house/electrical';
import { offWall, onCeiling, wallLength, wallPoint, type Device, type HouseDoc, type Wall } from '../house/model';
import { applianceModel, itemModel } from './items3d';
import { KIND_COLORS, decimal, gauge, metres, planBounds, wireSummary } from './Plan';
import { baked, createStage, label, release, toGlb, type Stage } from './stage3d';
import { WIRE_COLORS } from './Wiring';
import { CheckField, SelectField } from './widgets';

const M = 0.01;

/** Splits a wall around its openings into solid boxes: from, to, low, high. */
export function wallBlocks(doc: HouseDoc, w: Wall): [number, number, number, number][] {
  const H = doc.settings.ceiling;
  const blocks: [number, number, number, number][] = [];
  let at = 0;

  for (const o of doc.openings.filter((q) => q.wall === w.id).sort((a, b) => a.at - b.at)) {
    const from = Math.max(o.at - o.width / 2, at);
    const to = Math.max(o.at + o.width / 2, from);

    if (from > at) {
      blocks.push([at, from, 0, H]);
    }

    if (o.sill > 0) {
      blocks.push([from, to, 0, o.sill]);
    }

    if (o.sill + o.height < H) {
      blocks.push([from, to, o.sill + o.height, H]);
    }

    at = to;
  }

  if (at < wallLength(w)) {
    blocks.push([at, wallLength(w), 0, H]);
  }

  return blocks;
}

interface Shown {
  solid: boolean;
  conduits: boolean;
  wires: boolean;
  lengths: boolean;
  dims: boolean;
  cuts: boolean;
  items: boolean;
  /** -1 shows all. */
  floor: number;
  /** Extra air between floors, cm. */
  apart: number;
}

const TOGGLES: [keyof Shown, string, string][] = [
  ['solid', tr('Opaque walls'), tr('When off, the walls become transparent and show what runs inside.')],
  ['conduits', tr('Conduits'), tr('Conduits in the colour of their use: lighting, outlets, wet area or dedicated.')],
  ['wires', tr('Wires'), tr('Each conductor apart: red phase, blue neutral, green ground, white switched, yellow traveler.')],
  ['lengths', tr('Lengths'), tr('Length of each run and the wires that go through it.')],
  ['dims', tr('Dimensions'), tr('Length of the walls, in metres.')],
  ['cuts', tr('Where to cut'), tr('Grooves and boxes on the wall.')],
  ['items', tr('Appliances and furniture'), tr('What you marked on the plan for testing.')],
];

interface Segment {
  a: THREE.Vector3;
  b: THREE.Vector3;
  radius: number;
  color: string;
  id: string;
}

/** All tubes of a kind in one draw call; `ids` tells which conduit each instance belongs to. */
function tubes(list: Segment[], material: THREE.Material): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 8), material, list.length);
  const up = new THREE.Vector3(0, 1, 0);
  const m = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const color = new THREE.Color();
  list.forEach((s, k) => {
    const dir = s.b.clone().sub(s.a);
    const len = dir.length();
    turn.setFromUnitVectors(up, dir.normalize());
    m.compose(s.a.clone().add(s.b).multiplyScalar(0.5), turn, new THREE.Vector3(s.radius, len, s.radius));
    mesh.setMatrixAt(k, m);
    mesh.setColorAt(k, color.set(s.color));
  });
  mesh.userData.ids = list.map((s) => s.id);
  mesh.frustumCulled = false;

  return mesh;
}

function build(doc: HouseDoc, project: Project, shown: Shown, picked: string): THREE.Group {
  const root = new THREE.Group();
  const H = doc.settings.ceiling;
  // A floor shown alone stands on the ground.
  const level = (floor: number): number => (floor - Math.max(shown.floor, 0)) * (H + doc.settings.slab + shown.apart);
  const visible = (floor: number): boolean => shown.floor < 0 || shown.floor === floor;
  const wallOf = new Map(doc.walls.map((w) => [w.id, w]));
  const deviceOf = new Map(doc.devices.map((d) => [d.id, d]));
  const kindOf = new Map(project.circuits.flatMap((c) => c.devices.map((d) => [d, c.kind] as const)));
  const plaster = new THREE.MeshStandardMaterial({ color: '#e9e6dd', roughness: 0.95, transparent: !shown.solid, opacity: shown.solid ? 1 : 0.42, depthWrite: shown.solid });
  const heavy = new THREE.MeshStandardMaterial({ color: '#a9b0aa', roughness: 0.95, transparent: !shown.solid, opacity: shown.solid ? 1 : 0.5, depthWrite: shown.solid });
  const glass = new THREE.MeshStandardMaterial({ color: '#a8c8d2', transparent: true, opacity: 0.35, roughness: 0.2 });
  const wood = new THREE.MeshStandardMaterial({ color: '#a37a55', roughness: 0.8 });
  const brick = new THREE.MeshStandardMaterial({ color: '#c4532f', roughness: 1 });
  const chosen = new THREE.MeshStandardMaterial({ color: '#ff9e5c', roughness: 0.5 });

  for (let floor = 0; floor < doc.floors.length; floor += 1) {
    if (!visible(floor)) {
      continue;
    }

    const group = new THREE.Group();
    group.position.y = level(floor) * M;
    root.add(group);
    const box = (w: Wall, from: number, to: number, low: number, high: number, off: number, thick: number, material: THREE.Material): THREE.Mesh => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry((to - from) * M, (high - low) * M, thick * M), material);
      const [x, y] = wallPoint(w, (from + to) / 2, off);
      mesh.position.set(x * M, ((low + high) / 2) * M, y * M);
      mesh.rotation.y = -Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
      group.add(mesh);

      return mesh;
    };
    const walls = doc.walls.filter((w) => w.floor === floor);
    const corners = new Set<string>();

    for (const w of walls) {
      for (const [from, to, low, high] of wallBlocks(doc, w)) {
        const mesh = box(w, from, to, low, high, 0, w.thick, w.structural ? heavy : plaster);
        mesh.castShadow = shown.solid;
        mesh.receiveShadow = true;
      }

      // Fills the notch where two walls meet at their axes.
      for (const [x, y] of [[w.x1, w.y1], [w.x2, w.y2]]) {
        if (!corners.has(`${x},${y}`)) {
          corners.add(`${x},${y}`);
          const post = new THREE.Mesh(new THREE.BoxGeometry(w.thick * M * 0.999, H * M, w.thick * M * 0.999), w.structural ? heavy : plaster);
          post.position.set(x * M, (H * M) / 2, y * M);
          post.rotation.y = -Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
          post.castShadow = shown.solid;
          group.add(post);
        }
      }

      if (shown.dims && wallLength(w) >= 100) {
        const tag = label([`${metres(wallLength(w))} m`], 0.2);
        const [x, y] = wallPoint(w, wallLength(w) / 2);
        tag.position.set(x * M, (H + 14) * M, y * M);
        group.add(tag);
      }
    }

    for (const o of doc.openings) {
      const w = wallOf.get(o.wall)!;

      if (w.floor !== floor) {
        continue;
      }

      if (o.kind === 'window') {
        box(w, o.at - o.width / 2, o.at + o.width / 2, o.sill, o.sill + o.height, 0, 2, glass);
      } else if (o.kind === 'door') {
        // Leaf standing open, hinged at the start of the opening.
        const leaf = new THREE.Mesh(new THREE.BoxGeometry(3.5 * M, o.height * M, o.width * M), wood);
        const [x, y] = wallPoint(w, o.at - o.width / 2 + 2, w.thick / 2 + o.width / 2);
        leaf.position.set(x * M, (o.height / 2) * M, y * M);
        leaf.rotation.y = -Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
        leaf.castShadow = true;
        group.add(leaf);
      }
    }

    // Upper slabs let the floor below show through while the walls do.
    const thin = floor > 0 && !shown.solid;
    const slab = new THREE.MeshStandardMaterial({ color: '#cfc8ba', roughness: 0.9, side: THREE.DoubleSide, transparent: thin, opacity: thin ? 0.5 : 1, depthWrite: !thin });

    for (const r of project.rooms.filter((q) => q.floor === floor)) {
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(r.polygon.map(([x, y]) => new THREE.Vector2(x * M, y * M)))), slab);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = 0.004;
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    // Slab under the walls, visible at doors and gaps.
    for (const w of walls) {
      box(w, -w.thick / 2, wallLength(w) + w.thick / 2, -2, 0.2, 0, w.thick, slab).receiveShadow = true;
    }

    for (const d of doc.devices.filter((q) => q.floor === floor)) {
      const kind = d.kind === 'switch' ? 'lighting' : kindOf.get(d.id);
      const color = d.kind !== 'board' && kind ? KIND_COLORS[kind] : '#6e7a74';
      let mesh: THREE.Object3D;

      if (d.kind === 'outlet' && offWall(d)) {
        const y = onCeiling(d) ? H - 1.5 : 1.2;
        mesh = new THREE.Mesh(new THREE.BoxGeometry(12 * M, 2.4 * M, 12 * M), d.id === picked ? chosen : new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
        mesh.position.set(d.x * M, y * M, d.y * M);
        group.add(mesh);
      } else if (onCeiling(d)) {
        mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.05, 20), d.id === picked ? chosen : new THREE.MeshStandardMaterial({ color: '#fff4d8', emissive: '#ffe6ae', emissiveIntensity: 0.7 }));
        mesh.position.set(d.x * M, (H - 3) * M, d.y * M);
        group.add(mesh);
      } else {
        const w = wallOf.get(d.wall)!;

        if (d.kind === 'appliance') {
          mesh = applianceModel(d, d.id === picked ? '#ff9e5c' : color);
          const [x, y] = wallPoint(w, d.at, d.side * (w.thick / 2));
          const [nx, ny] = wallPoint(w, d.at, d.side * (w.thick / 2 + 10));
          mesh.position.set(x * M, d.height * M, y * M);
          mesh.rotation.y = Math.atan2(nx - x, ny - y);
          group.add(mesh);
        } else {
          const [a, b, t] = d.kind === 'board' ? [38, 45, 4] : [8, 12, 2.5];
          mesh = box(w, d.at - a / 2, d.at + a / 2, d.height - b / 2, d.height + b / 2, d.side * (w.thick / 2 + t / 2), t, d.id === picked ? chosen : new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
        }
      }

      mesh.userData.id = d.id;
    }

    if (shown.items) {
      for (const i of doc.items.filter((q) => q.floor === floor)) {
        const model = itemModel(i, H);
        model.position.set(i.x * M, 0.005, i.y * M);
        model.rotation.y = (-i.turn * Math.PI) / 180;
        model.userData.id = i.id;
        group.add(model);
      }
    }

    if (shown.cuts) {
      for (const c of project.cuts) {
        const w = wallOf.get(c.wall)!;

        if (w.floor === floor) {
          box(w, c.from, c.to, c.low, c.high, c.side * (w.thick / 2 - c.depth / 2 + 0.6), c.depth, brick);
        }
      }
    }
  }

  const at = (d: Device, along: number, h: number): THREE.Vector3 => {
    if (offWall(d)) {
      return new THREE.Vector3(d.x * M, (level(d.floor) + h) * M, d.y * M);
    }

    const w = wallOf.get(d.wall)!;
    const [x, y] = wallPoint(w, along, d.side * (w.thick / 2 - 2));

    return new THREE.Vector3(x * M, (level(d.floor) + h) * M, y * M);
  };
  /** From the point to the slab above it. */
  const rise = (d: Device): THREE.Vector3[] => {
    if (onCeiling(d)) {
      return [new THREE.Vector3(d.x * M, (level(d.floor) + H + 6) * M, d.y * M)];
    }

    const drop = dropPosition(doc, d);

    return [at(d, d.at, d.height), ...(drop.detour > 0 ? [at(d, drop.at, d.height)] : []), at(d, drop.at, H + 6)];
  };
  const route = (c: Conduit): THREE.Vector3[] => {
    const a = deviceOf.get(c.a)!;
    const b = deviceOf.get(c.b)!;

    if (c.via === 'wall') {
      return [at(a, a.at, a.height), at(b, b.at, b.height)];
    }

    if (c.via === 'floor') {
      // Lifted over the slab while the walls are see-through, or it would never show.
      const depth = shown.solid ? -4 : 1.6;

      return [at(a, a.at, a.height), at(a, a.at, depth), at(b, b.at, depth), at(b, b.at, b.height)];
    }

    if (c.via === 'riser') {
      const [low, high] = a.floor < b.floor ? [a, b] : [b, a];
      const from = rise(low);
      const under = at(high, high.at, 0);
      under.y = from[from.length - 1].y;

      return [...from, under, at(high, high.at, high.height)];
    }

    return [...rise(a), ...rise(b).reverse()];
  };
  const pipes: Segment[] = [];
  const threads: Segment[] = [];

  for (const c of project.conduits) {
    if (!visible(deviceOf.get(c.a)!.floor) && !visible(deviceOf.get(c.b)!.floor)) {
      continue;
    }

    const kinds = new Set(c.circuits.map((id) => project.circuits.find((s) => s.id === id)!.kind));
    const points = route(c);
    const radius = (c.dn / 2) * 0.0013;
    const wires = c.wires.flatMap((w) => new Array<string>(w.count).fill(WIRE_COLORS[w.role]));

    for (let k = 0; k + 1 < points.length; k += 1) {
      const [a, b] = [points[k], points[k + 1]];

      if (a.distanceTo(b) < 1e-4) {
        continue;
      }

      pipes.push({ a, b, radius: c.id === picked ? radius * 1.5 : radius, color: c.id === picked ? '#ff9e5c' : kinds.size === 1 ? KIND_COLORS[[...kinds][0]] : '#e3b341', id: c.id });

      if (shown.wires) {
        const dir = b.clone().sub(a).normalize();
        const upright = Math.abs(dir.y) > 0.9;
        // Side by side along the face of the wall, or flat on the slab, so that no wire hides behind another.
        const near = [c.a, c.b].map((id) => deviceOf.get(id)!).filter((d) => !offWall(d)).sort((p, q) => at(p, p.at, 0).setY(0).distanceTo(a.clone().setY(0)) - at(q, q.at, 0).setY(0).distanceTo(a.clone().setY(0)))[0];
        const wall = near && wallOf.get(near.wall);
        const side = upright ? new THREE.Vector3(wall ? wall.x2 - wall.x1 : 1, 0, wall ? wall.y2 - wall.y1 : 0).normalize() : c.via === 'wall' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 1, 0).cross(dir).normalize();
        const other = dir.clone().cross(side);
        const row = Math.min(wires.length, 6);
        wires.forEach((color, n) => {
          const off = side.clone().multiplyScalar(((n % row) - (row - 1) / 2) * 0.019).addScaledVector(other, Math.floor(n / row) * 0.019);
          threads.push({ a: a.clone().add(off), b: b.clone().add(off), radius: 0.006, color, id: c.id });
        });
      }
    }

    if (shown.lengths || c.id === picked) {
      let far = 0;
      points.forEach((p, k) => {
        far = k > 0 && p.distanceTo(points[k - 1]) > points[far + 1].distanceTo(points[far]) ? k - 1 : far;
      });
      const sizes = [...new Set(c.wires.map((w) => w.section))].sort((a, b) => a - b).map(gauge).join(' + ');
      const tag = label(c.id === picked ? [`${decimal(c.length)} m, DN ${c.dn}`, wireSummary(c)] : [`${decimal(c.length)} m, ${sizes} mm²`], 0.13);
      tag.position.copy(points[far]).add(points[far + 1]).multiplyScalar(0.5);
      tag.position.y += 0.12;
      root.add(tag);
    }
  }

  if (shown.conduits && pipes.length > 0) {
    // With the wires on, the tube turns into a clear sleeve.
    root.add(tubes(pipes, new THREE.MeshStandardMaterial({ roughness: 0.6, transparent: shown.wires, opacity: shown.wires ? 0.16 : 1, depthWrite: !shown.wires })));
  }

  if (threads.length > 0) {
    root.add(tubes(threads, new THREE.MeshStandardMaterial({ roughness: 0.5 })));
  }

  return root;
}

export interface House3DHandle {
  png: () => Promise<Blob>;
  glb: () => Promise<Blob>;
}

export function House3D({ doc, project, picked, select, ref }: { doc: HouseDoc; project: Project; picked: string; select: (id: string) => void; ref: React.Ref<House3DHandle> }): React.ReactNode {
  const holder = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const house = useRef<THREE.Group | null>(null);
  const [shown, setShown] = useState<Shown>({ solid: false, conduits: true, wires: false, lengths: false, dims: false, cuts: false, items: true, floor: -1, apart: 0 });
  const [error, setError] = useState('');

  useEffect(() => {
    const [a, b, c, d] = planBounds(doc).map((v) => v * M);
    const [cx, cz] = [(a + c) / 2, (b + d) / 2];
    const tall = (doc.floors.length * (doc.settings.ceiling + doc.settings.slab)) * M;
    const span = Math.max(c - a, d - b, tall * 1.2, 4);
    let s: Stage;

    try {
      s = createStage(holder.current!, { background: '#c9d3cf', center: [cx, cz], span });
    } catch {
      setError(tr('This browser has no WebGL. The plan and the cuts still work.'));

      return undefined;
    }

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(span * 6, span * 6), new THREE.MeshStandardMaterial({ color: '#b6c1b1', roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(cx, -0.03, cz);
    ground.receiveShadow = true;
    s.scene.add(ground);
    s.controls.target.set(cx, tall * 0.35, cz);
    s.camera.position.set(cx + span * 0.45, tall * 0.35 + span * 1.05, cz + span * 1.3);
    s.controls.update();
    stage.current = s;

    return () => {
      release(s.scene);
      s.dispose();
      stage.current = null;
    };
    // The camera is framed once, when the view opens.
  }, []);

  useEffect(() => {
    const s = stage.current;

    if (!s) {
      return undefined;
    }

    const group = build(doc, project, shown, picked);
    house.current = group;
    s.scene.add(group);
    s.render();

    return () => {
      s.scene.remove(group);
      release(group);
    };
  }, [doc, project, shown, picked]);

  useEffect(() => {
    const s = stage.current;

    if (!s) {
      return undefined;
    }

    let from = [0, 0];
    const down = (e: PointerEvent): void => {
      from = [e.clientX, e.clientY];
    };
    const up = (e: PointerEvent): void => {
      if (e.button !== 0 || Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 5 || !house.current) {
        return;
      }

      // Walls are in front of almost everything: the first thing with a name wins.
      for (const hit of s.pick(e, [house.current])) {
        const ids = hit.object.userData.ids as string[] | undefined;

        if (ids) {
          select(ids[hit.instanceId ?? 0]);

          return;
        }

        for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
          if (o.userData.id) {
            select(String(o.userData.id));

            return;
          }
        }

        if (shown.solid) {
          break;
        }
      }

      select('');
    };
    s.canvas.addEventListener('pointerdown', down);
    s.canvas.addEventListener('pointerup', up);

    return () => {
      s.canvas.removeEventListener('pointerdown', down);
      s.canvas.removeEventListener('pointerup', up);
    };
  }, [select, shown.solid]);

  useImperativeHandle(ref, () => ({
    png: () => stage.current!.png(),
    glb: () => baked(house.current!, () => toGlb(house.current!)),
  }));

  return (
    <div className="three">
      <div className="run">
        {TOGGLES.map(([key, text, tip]) => <CheckField key={key} label={text} tip={tip} value={shown[key] === true} onChange={(on) => setShown({ ...shown, [key]: on })} />)}
        {doc.floors.length > 1 && (
          <>
            <SelectField label={tr('Storey')} value={String(shown.floor)} options={[['-1', tr('All')], ...doc.floors.map((f, k): [string, string] => [String(k), f])]} onChange={(v) => setShown({ ...shown, floor: Number(v) })} />
            <label data-tip={tr('Moves the floors apart to see inside.')}>{tr('Separate ')}<input type="range" min={0} max={400} step={10} value={shown.apart} onChange={(e) => setShown({ ...shown, apart: Number(e.target.value) })} /></label>
          </>
        )}
        <span className="hint">{tr('Drag turns, right button pans, wheel zooms. Click a conduit or a point to see its data.')}</span>
      </div>
      {error ? <p className="empty">{error}</p> : <div ref={holder} className="stage" />}
    </div>
  );
}
