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

const METRES_PER_CM = 0.01;

/** Splits a wall around its openings into solid boxes: from, to, low, high. */
export function wallBlocks(doc: HouseDoc, wall: Wall): [number, number, number, number][] {
  const ceiling = doc.settings.ceiling;
  const blocks: [number, number, number, number][] = [];
  let at = 0;

  for (const otherOpening of doc.openings.filter((opening) => opening.wall === wall.id).sort((left, right) => left.at - right.at)) {
    const from = Math.max(otherOpening.at - otherOpening.width / 2, at);
    const to = Math.max(otherOpening.at + otherOpening.width / 2, from);

    if (from > at) {
      blocks.push([at, from, 0, ceiling]);
    }

    if (otherOpening.sill > 0) {
      blocks.push([from, to, 0, otherOpening.sill]);
    }

    if (otherOpening.sill + otherOpening.height < ceiling) {
      blocks.push([from, to, otherOpening.sill + otherOpening.height, ceiling]);
    }

    at = to;
  }

  if (at < wallLength(wall)) {
    blocks.push([at, wallLength(wall), 0, ceiling]);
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
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const color = new THREE.Color();
  list.forEach((segment, index) => {
    const dir = segment.b.clone().sub(segment.a);
    const len = dir.length();
    turn.setFromUnitVectors(up, dir.normalize());
    matrix.compose(segment.a.clone().add(segment.b).multiplyScalar(0.5), turn, new THREE.Vector3(segment.radius, len, segment.radius));
    mesh.setMatrixAt(index, matrix);
    mesh.setColorAt(index, color.set(segment.color));
  });
  mesh.userData.ids = list.map((segment) => segment.id);
  mesh.frustumCulled = false;

  return mesh;
}

function build(doc: HouseDoc, project: Project, shown: Shown, picked: string): THREE.Group {
  const root = new THREE.Group();
  const ceiling = doc.settings.ceiling;
  // A floor shown alone stands on the ground.
  const level = (floor: number): number => (floor - Math.max(shown.floor, 0)) * (ceiling + doc.settings.slab + shown.apart);
  const visible = (floor: number): boolean => shown.floor < 0 || shown.floor === floor;
  const wallOf = new Map(doc.walls.map((wall) => [wall.id, wall]));
  const deviceOf = new Map(doc.devices.map((device) => [device.id, device]));
  const kindOf = new Map(project.circuits.flatMap((circuit) => circuit.devices.map((device) => [device, circuit.kind] as const)));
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
    group.position.y = level(floor) * METRES_PER_CM;
    root.add(group);
    const box = (wall: Wall, from: number, to: number, low: number, high: number, off: number, thick: number, material: THREE.Material): THREE.Mesh => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry((to - from) * METRES_PER_CM, (high - low) * METRES_PER_CM, thick * METRES_PER_CM), material);
      const [x, y] = wallPoint(wall, (from + to) / 2, off);
      mesh.position.set(x * METRES_PER_CM, ((low + high) / 2) * METRES_PER_CM, y * METRES_PER_CM);
      mesh.rotation.y = -Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1);
      group.add(mesh);

      return mesh;
    };
    const walls = doc.walls.filter((wall) => wall.floor === floor);
    const corners = new Set<string>();

    for (const wall of walls) {
      for (const [from, to, low, high] of wallBlocks(doc, wall)) {
        const mesh = box(wall, from, to, low, high, 0, wall.thick, wall.structural ? heavy : plaster);
        mesh.castShadow = shown.solid;
        mesh.receiveShadow = true;
      }

      // Fills the notch where two walls meet at their axes.
      for (const [x, y] of [[wall.x1, wall.y1], [wall.x2, wall.y2]]) {
        if (!corners.has(`${x},${y}`)) {
          corners.add(`${x},${y}`);
          const post = new THREE.Mesh(new THREE.BoxGeometry(wall.thick * METRES_PER_CM * 0.999, ceiling * METRES_PER_CM, wall.thick * METRES_PER_CM * 0.999), wall.structural ? heavy : plaster);
          post.position.set(x * METRES_PER_CM, (ceiling * METRES_PER_CM) / 2, y * METRES_PER_CM);
          post.rotation.y = -Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1);
          post.castShadow = shown.solid;
          group.add(post);
        }
      }

      if (shown.dims && wallLength(wall) >= 100) {
        const tag = label([`${metres(wallLength(wall))} m`], 0.2);
        const [x, y] = wallPoint(wall, wallLength(wall) / 2);
        tag.position.set(x * METRES_PER_CM, (ceiling + 14) * METRES_PER_CM, y * METRES_PER_CM);
        group.add(tag);
      }
    }

    for (const opening of doc.openings) {
      const wall = wallOf.get(opening.wall)!;

      if (wall.floor !== floor) {
        continue;
      }

      if (opening.kind === 'window') {
        box(wall, opening.at - opening.width / 2, opening.at + opening.width / 2, opening.sill, opening.sill + opening.height, 0, 2, glass);
      } else if (opening.kind === 'door') {
        const leaf = new THREE.Mesh(new THREE.BoxGeometry(3.5 * METRES_PER_CM, opening.height * METRES_PER_CM, opening.width * METRES_PER_CM), wood);
        const [x, y] = wallPoint(wall, opening.at - opening.width / 2 + 2, wall.thick / 2 + opening.width / 2);
        leaf.position.set(x * METRES_PER_CM, (opening.height / 2) * METRES_PER_CM, y * METRES_PER_CM);
        leaf.rotation.y = -Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1);
        leaf.castShadow = true;
        group.add(leaf);
      }
    }

    // Upper slabs let the floor below show through while the walls do.
    const thin = floor > 0 && !shown.solid;
    const slab = new THREE.MeshStandardMaterial({ color: '#cfc8ba', roughness: 0.9, side: THREE.DoubleSide, transparent: thin, opacity: thin ? 0.5 : 1, depthWrite: !thin });

    for (const otherRoom of project.rooms.filter((room) => room.floor === floor)) {
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(otherRoom.polygon.map(([x, y]) => new THREE.Vector2(x * METRES_PER_CM, y * METRES_PER_CM)))), slab);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = 0.004;
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    for (const wall of walls) {
      box(wall, -wall.thick / 2, wallLength(wall) + wall.thick / 2, -2, 0.2, 0, wall.thick, slab).receiveShadow = true;
    }

    for (const otherDevice of doc.devices.filter((device) => device.floor === floor)) {
      const kind = otherDevice.kind === 'switch' ? 'lighting' : kindOf.get(otherDevice.id);
      const color = otherDevice.kind !== 'board' && kind ? KIND_COLORS[kind] : '#6e7a74';
      let mesh: THREE.Object3D;

      if (otherDevice.kind === 'outlet' && offWall(otherDevice)) {
        const y = onCeiling(otherDevice) ? ceiling - 1.5 : 1.2;
        mesh = new THREE.Mesh(new THREE.BoxGeometry(12 * METRES_PER_CM, 2.4 * METRES_PER_CM, 12 * METRES_PER_CM), otherDevice.id === picked ? chosen : new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
        mesh.position.set(otherDevice.x * METRES_PER_CM, y * METRES_PER_CM, otherDevice.y * METRES_PER_CM);
        group.add(mesh);
      } else if (onCeiling(otherDevice)) {
        mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.05, 20), otherDevice.id === picked ? chosen : new THREE.MeshStandardMaterial({ color: '#fff4d8', emissive: '#ffe6ae', emissiveIntensity: 0.7 }));
        mesh.position.set(otherDevice.x * METRES_PER_CM, (ceiling - 3) * METRES_PER_CM, otherDevice.y * METRES_PER_CM);
        group.add(mesh);
      } else {
        const wall = wallOf.get(otherDevice.wall)!;

        if (otherDevice.kind === 'appliance') {
          mesh = applianceModel(otherDevice, otherDevice.id === picked ? '#ff9e5c' : color);
          const [x, y] = wallPoint(wall, otherDevice.at, otherDevice.side * (wall.thick / 2));
          const [nx, ny] = wallPoint(wall, otherDevice.at, otherDevice.side * (wall.thick / 2 + 10));
          mesh.position.set(x * METRES_PER_CM, otherDevice.height * METRES_PER_CM, y * METRES_PER_CM);
          mesh.rotation.y = Math.atan2(nx - x, ny - y);
          group.add(mesh);
        } else {
          const [width, height, thickness] = otherDevice.kind === 'board' ? [38, 45, 4] : [8, 12, 2.5];
          mesh = box(wall, otherDevice.at - width / 2, otherDevice.at + width / 2, otherDevice.height - height / 2, otherDevice.height + height / 2, otherDevice.side * (wall.thick / 2 + thickness / 2), thickness, otherDevice.id === picked ? chosen : new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
        }
      }

      mesh.userData.id = otherDevice.id;
    }

    if (shown.items) {
      for (const otherItem of doc.items.filter((item) => item.floor === floor)) {
        const model = itemModel(otherItem, ceiling);
        model.position.set(otherItem.x * METRES_PER_CM, 0.005, otherItem.y * METRES_PER_CM);
        model.rotation.y = (-otherItem.turn * Math.PI) / 180;
        model.userData.id = otherItem.id;
        group.add(model);
      }
    }

    if (shown.cuts) {
      for (const cut of project.cuts) {
        const wall = wallOf.get(cut.wall)!;

        if (wall.floor === floor) {
          box(wall, cut.from, cut.to, cut.low, cut.high, cut.side * (wall.thick / 2 - cut.depth / 2 + 0.6), cut.depth, brick);
        }
      }
    }
  }

  const at = (device: Device, along: number, height: number): THREE.Vector3 => {
    if (offWall(device)) {
      return new THREE.Vector3(device.x * METRES_PER_CM, (level(device.floor) + height) * METRES_PER_CM, device.y * METRES_PER_CM);
    }

    const wall = wallOf.get(device.wall)!;
    const [x, y] = wallPoint(wall, along, device.side * (wall.thick / 2 - 2));

    return new THREE.Vector3(x * METRES_PER_CM, (level(device.floor) + height) * METRES_PER_CM, y * METRES_PER_CM);
  };
  const rise = (device: Device): THREE.Vector3[] => {
    if (onCeiling(device)) {
      return [new THREE.Vector3(device.x * METRES_PER_CM, (level(device.floor) + ceiling + 6) * METRES_PER_CM, device.y * METRES_PER_CM)];
    }

    const drop = dropPosition(doc, device);

    return [at(device, device.at, device.height), ...(drop.detour > 0 ? [at(device, drop.at, device.height)] : []), at(device, drop.at, ceiling + 6)];
  };
  const route = (conduit: Conduit): THREE.Vector3[] => {
    const device = deviceOf.get(conduit.a)!;
    const otherDevice = deviceOf.get(conduit.b)!;

    if (conduit.via === 'wall') {
      return [at(device, device.at, device.height), at(otherDevice, otherDevice.at, otherDevice.height)];
    }

    if (conduit.via === 'floor') {
      // Lifted over the slab while the walls are see-through, or it would never show.
      const depth = shown.solid ? -4 : 1.6;

      return [at(device, device.at, device.height), at(device, device.at, depth), at(otherDevice, otherDevice.at, depth), at(otherDevice, otherDevice.at, otherDevice.height)];
    }

    if (conduit.via === 'riser') {
      const [low, high] = device.floor < otherDevice.floor ? [device, otherDevice] : [otherDevice, device];
      const from = rise(low);
      const under = at(high, high.at, 0);
      under.y = from[from.length - 1].y;

      return [...from, under, at(high, high.at, high.height)];
    }

    return [...rise(device), ...rise(otherDevice).reverse()];
  };
  const pipes: Segment[] = [];
  const threads: Segment[] = [];

  for (const conduit of project.conduits) {
    if (!visible(deviceOf.get(conduit.a)!.floor) && !visible(deviceOf.get(conduit.b)!.floor)) {
      continue;
    }

    const kinds = new Set(conduit.circuits.map((id) => project.circuits.find((circuit) => circuit.id === id)!.kind));
    const points = route(conduit);
    const radius = (conduit.dn / 2) * 0.0013;
    const wires = conduit.wires.flatMap((run) => new Array<string>(run.count).fill(WIRE_COLORS[run.role]));

    for (let inner = 0; inner + 1 < points.length; inner += 1) {
      const [vector, otherVector] = [points[inner], points[inner + 1]];

      if (vector.distanceTo(otherVector) < 1e-4) {
        continue;
      }

      pipes.push({ a: vector, b: otherVector, radius: conduit.id === picked ? radius * 1.5 : radius, color: conduit.id === picked ? '#ff9e5c' : kinds.size === 1 ? KIND_COLORS[[...kinds][0]] : '#e3b341', id: conduit.id });

      if (shown.wires) {
        const dir = otherVector.clone().sub(vector).normalize();
        const upright = Math.abs(dir.y) > 0.9;
        // Side by side along the face of the wall, or flat on the slab, so that no wire hides behind another.
        const near = [conduit.a, conduit.b].map((id) => deviceOf.get(id)!).filter((device) => !offWall(device)).sort((left, right) => at(left, left.at, 0).setY(0).distanceTo(vector.clone().setY(0)) - at(right, right.at, 0).setY(0).distanceTo(vector.clone().setY(0)))[0];
        const wall = near && wallOf.get(near.wall);
        const side = upright ? new THREE.Vector3(wall ? wall.x2 - wall.x1 : 1, 0, wall ? wall.y2 - wall.y1 : 0).normalize() : conduit.via === 'wall' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 1, 0).cross(dir).normalize();
        const other = dir.clone().cross(side);
        const row = Math.min(wires.length, 6);
        wires.forEach((color, index) => {
          const off = side.clone().multiplyScalar(((index % row) - (row - 1) / 2) * 0.019).addScaledVector(other, Math.floor(index / row) * 0.019);
          threads.push({ a: vector.clone().add(off), b: otherVector.clone().add(off), radius: 0.006, color, id: conduit.id });
        });
      }
    }

    if (shown.lengths || conduit.id === picked) {
      let far = 0;
      points.forEach((vector, index) => {
        far = index > 0 && vector.distanceTo(points[index - 1]) > points[far + 1].distanceTo(points[far]) ? index - 1 : far;
      });
      const sizes = [...new Set(conduit.wires.map((run) => run.section))].sort((left, right) => left - right).map(gauge).join(' + ');
      const tag = label(conduit.id === picked ? [`${decimal(conduit.length)} m, DN ${conduit.dn}`, wireSummary(conduit)] : [`${decimal(conduit.length)} m, ${sizes} mm²`], 0.13);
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
    const [left, top, right, bottom] = planBounds(doc).map((value) => value * METRES_PER_CM);
    const [cx, cz] = [(left + right) / 2, (top + bottom) / 2];
    const tall = (doc.floors.length * (doc.settings.ceiling + doc.settings.slab)) * METRES_PER_CM;
    const span = Math.max(right - left, bottom - top, tall * 1.2, 4);
    let otherStage: Stage;

    try {
      otherStage = createStage(holder.current!, { background: '#d1d1d1', center: [cx, cz], span });
    } catch {
      setError(tr('This browser has no WebGL. The plan and the cuts still work.'));

      return undefined;
    }

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(span * 6, span * 6), new THREE.MeshStandardMaterial({ color: '#b6c1b1', roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(cx, -0.03, cz);
    ground.receiveShadow = true;
    otherStage.scene.add(ground);
    otherStage.controls.target.set(cx, tall * 0.35, cz);
    otherStage.camera.position.set(cx + span * 0.45, tall * 0.35 + span * 1.05, cz + span * 1.3);
    otherStage.controls.update();
    stage.current = otherStage;

    return () => {
      release(otherStage.scene);
      otherStage.dispose();
      stage.current = null;
    };
    // The camera is framed once, when the view opens.
  }, []);

  useEffect(() => {
    const otherStage = stage.current;

    if (!otherStage) {
      return undefined;
    }

    const group = build(doc, project, shown, picked);
    house.current = group;
    otherStage.scene.add(group);
    otherStage.render();

    return () => {
      otherStage.scene.remove(group);
      release(group);
    };
  }, [doc, project, shown, picked]);

  useEffect(() => {
    const otherStage = stage.current;

    if (!otherStage) {
      return undefined;
    }

    let from = [0, 0];
    const down = (event: PointerEvent): void => {
      from = [event.clientX, event.clientY];
    };
    const up = (event: PointerEvent): void => {
      if (event.button !== 0 || Math.hypot(event.clientX - from[0], event.clientY - from[1]) > 5 || !house.current) {
        return;
      }

      // Walls are in front of almost everything: the first thing with a name wins.
      for (const hit of otherStage.pick(event, [house.current])) {
        const ids = hit.object.userData.ids as string[] | undefined;

        if (ids) {
          select(ids[hit.instanceId ?? 0]);

          return;
        }

        for (let object: THREE.Object3D | null = hit.object; object; object = object.parent) {
          if (object.userData.id) {
            select(String(object.userData.id));

            return;
          }
        }

        if (shown.solid) {
          break;
        }
      }

      select('');
    };
    otherStage.canvas.addEventListener('pointerdown', down);
    otherStage.canvas.addEventListener('pointerup', up);

    return () => {
      otherStage.canvas.removeEventListener('pointerdown', down);
      otherStage.canvas.removeEventListener('pointerup', up);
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
            <SelectField label={tr('Storey')} value={String(shown.floor)} options={[['-1', tr('All')], ...doc.floors.map((floor, index): [string, string] => [String(index), floor])]} onChange={(value) => setShown({ ...shown, floor: Number(value) })} />
            <label data-tip={tr('Moves the floors apart to see inside.')}>{tr('Separate ')}<input type="range" min={0} max={400} step={10} value={shown.apart} onChange={(event) => setShown({ ...shown, apart: Number(event.target.value) })} /></label>
          </>
        )}
        <span className="hint">{tr('Drag turns, right button pans, wheel zooms. Click a conduit or a point to see its data.')}</span>
      </div>
      {error ? <p className="empty">{error}</p> : <div ref={holder} className="stage" />}
    </div>
  );
}
