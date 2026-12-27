import { tr } from '../i18n';
import * as THREE from 'three';
import { ITEMS } from '../house/items';
import { daylight, floorFinish, sunAt, sunVector, wallFinish, type Sun } from '../house/look';
import { offWall, onCeiling, wallLength, wallPoint, type HouseDoc, type Item, type Wall } from '../house/model';
import type { Room } from '../house/rooms';
import { footprint, itemRect, largestRects, lean, makeGrid, outline, roofHeight, slopes, square, tiles, useOf, wallFaces, type Grid, type Rect, type Vertex } from '../house/shell';
import { roofSurface, surface } from './finishes';
import { wallBlocks } from './House3D';
import { applianceModel, itemModel } from './items3d';
import { planBounds } from './Plan';
import { baked, createStage, label, release, toGlb, type Stage } from './stage3d';

const M = 0.01;

export type ArchTool = { kind: 'select' } | { kind: 'item'; item: string; turn: number } | { kind: 'paint'; surface: 'wall' | 'floor'; reach: 'face' | 'room'; finish: { kind: string; color: string } };

export interface ArchView {
  /** Top floor shown, without what covers it; -1 is the whole house. */
  open: number;
  furniture: boolean;
  doorsOpen: boolean;
  compass: boolean;
  lights: boolean;
}

export type Spot = { kind: 'wall'; key: string; wall: string; side: number; room: string } | { kind: 'floor'; room: string } | { kind: 'item'; id: string } | { kind: 'ground' } | { kind: 'other' };

/** Loose triangles with UVs in metres. */
class Skin {
  private readonly at: number[] = [];
  private readonly uv: number[] = [];

  /** Corners in order around the face, seen from outside. */
  quad(p: [number, number, number][], uv: [number, number][]): void {
    [0, 1, 2, 0, 2, 3].forEach((k) => {
      this.at.push(...p[k]);
      this.uv.push(...uv[k]);
    });
  }

  get empty(): boolean {
    return this.at.length === 0;
  }

  mesh(m: THREE.Material): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.at, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;

    return mesh;
  }
}

const boxBetween = (r: Rect, low: number, high: number, m: THREE.Material): THREE.Mesh => {
  const g = new THREE.BoxGeometry((r[2] - r[0]) * M, (high - low) * M, (r[3] - r[1]) * M);
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(((r[0] + r[2]) / 2) * M, ((low + high) / 2) * M, ((r[1] + r[3]) / 2) * M);
  const [at, n, uv] = [g.attributes.position, g.attributes.normal, g.attributes.uv];

  for (let k = 0; k < at.count; k += 1) {
    const [x, y, z] = [at.getX(k) + mesh.position.x, at.getY(k) + mesh.position.y, at.getZ(k) + mesh.position.z];
    uv.setXY(k, Math.abs(n.getX(k)) > 0.5 ? z : x, Math.abs(n.getY(k)) > 0.5 ? z : y);
  }

  mesh.castShadow = true;
  mesh.receiveShadow = true;

  return mesh;
};

/** Closed solid under a set of roof slopes. */
function roofMesh(faces: Vertex[][], base: number, m: THREE.Material): THREE.Mesh {
  const thick = 9;
  const at: number[] = [];
  const uv: number[] = [];
  const tri = (a: Vertex, b: Vertex, c: Vertex, map: (v: Vertex) => [number, number]): void => {
    [a, b, c].forEach((v) => {
      at.push(v[0] * M, (base + v[2]) * M, v[1] * M);
      uv.push(...map(v));
    });
  };
  const edges = new Map<string, [Vertex, Vertex]>();
  const name = (v: Vertex): string => v.map((q) => Math.round(q)).join(',');

  for (const f of faces) {
    const lift = f.map(([x, y, h]): Vertex => [x, y, h + thick]);
    // Uphill direction on the plan: tiles run along it.
    const a = f[1].map((v, k) => v - f[0][k]);
    const b = f[2].map((v, k) => v - f[0][k]);
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const flat = Math.hypot(n[0], n[1]) || 1;
    const sign = n[2] > 0 ? -1 : 1;
    const up = [(n[0] / flat) * sign, (n[1] / flat) * sign];
    const stretch = Math.hypot(...n) / Math.abs(n[2] || 1);
    const map = (v: Vertex): [number, number] => [(v[0] * up[1] - v[1] * up[0]) * M, (v[0] * up[0] + v[1] * up[1]) * stretch * M];

    for (let k = 1; k + 1 < f.length; k += 1) {
      tri(lift[0], lift[k + 1], lift[k], map);
      tri(f[0], f[k], f[k + 1], map);
    }

    f.forEach((p, k) => {
      const q = f[(k + 1) % f.length];
      const back = `${name(q)}|${name(p)}`;

      if (!edges.delete(back)) {
        edges.set(`${name(p)}|${name(q)}`, [p, q]);
      }
    });
  }

  for (const [p, q] of edges.values()) {
    const [pp, qq]: Vertex[] = [[p[0], p[1], p[2] + thick], [q[0], q[1], q[2] + thick]];
    const plain = (): [number, number] => [0.3, 0.3];
    tri(p, pp, qq, plain);
    tri(p, qq, q, plain);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  m.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(g, m);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  return mesh;
}

export class ArchScene {
  readonly stage: Stage;
  private readonly sky: THREE.HemisphereLight;
  private readonly center: [number, number];
  private readonly span: number;
  private readonly shell = new THREE.Group();
  private readonly furniture = new THREE.Group();
  private readonly compass = new THREE.Group();
  private readonly frame: THREE.LineSegments;
  private readonly ground: THREE.Mesh;
  private doc: HouseDoc;
  private rooms: Room[] = [];
  private view: ArchView = { open: -1, furniture: true, doorsOpen: false, compass: true, lights: true };
  private readonly made: { shell: unknown[]; furniture: unknown[]; compass: string } = { shell: [], furniture: [], compass: '' };
  private readonly lit = new Set<THREE.MeshStandardMaterial>();
  private night = false;
  private tool: ArchTool = { kind: 'select' };
  private press: { x: number; y: number; id: string; from: THREE.Vector3 | null; moved: boolean; to: Item | null } | null = null;
  onSpot: (s: Spot) => void = () => undefined;
  onPlace: (type: string, x: number, y: number, turn: number, floor: number) => void = () => undefined;
  onMove: (i: Item) => void = () => undefined;
  onMiss: () => void = () => undefined;

  constructor(el: HTMLElement, doc: HouseDoc) {
    this.doc = doc;
    const [a, b, c, d] = planBounds(doc).map((v) => v * M);
    this.center = [(a + c) / 2, (b + d) / 2];
    this.span = Math.max(c - a, d - b, this.tall * 1.2, 5);
    const { center, span } = this;
    this.stage = createStage(el, { background: '#c6dbe4', center, span, sky: 1.5, reflections: 0.3 });
    const { scene, sun, camera, controls } = this.stage;
    this.sky = scene.children.find((o): o is THREE.HemisphereLight => o instanceof THREE.HemisphereLight)!;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.normalBias = 0.04;
    sun.shadow.bias = -0.0004;
    sun.shadow.radius = 2.5;
    camera.far = span * 30;
    camera.updateProjectionMatrix();
    controls.maxDistance = span * 6;
    const lawn = new THREE.CircleGeometry(span * 9, 72).rotateX(-Math.PI / 2);
    const [at, uv] = [lawn.attributes.position, lawn.attributes.uv];

    for (let k = 0; k < at.count; k += 1) {
      uv.setXY(k, at.getX(k), at.getZ(k));
    }

    this.ground = new THREE.Mesh(lawn, surface(doc.look.ground));
    this.ground.position.set(center[0], -0.04, center[1]);
    this.ground.receiveShadow = true;
    this.ground.userData.spot = { kind: 'ground' } satisfies Spot;
    this.ground.userData.floor = 0;
    this.frame = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)), new THREE.LineBasicMaterial({ color: '#ff8a3c' }));
    this.frame.visible = false;
    scene.add(this.ground, this.shell, this.furniture, this.compass, this.frame);
    this.fit();
    this.stage.canvas.addEventListener('pointerdown', this.down, true);
    this.stage.canvas.addEventListener('pointermove', this.move);
    this.stage.canvas.addEventListener('pointerup', this.up);
  }

  dispose(): void {
    this.stage.canvas.removeEventListener('pointerdown', this.down, true);
    this.stage.canvas.removeEventListener('pointermove', this.move);
    this.stage.canvas.removeEventListener('pointerup', this.up);
    release(this.stage.scene);
    this.stage.dispose();
  }

  private get storey(): number {
    return this.doc.settings.ceiling + this.doc.settings.slab;
  }

  private get tall(): number {
    return this.doc.floors.length * this.storey * M;
  }

  fit(from: 'corner' | 'front' | 'back' | 'left' | 'right' | 'above' | 'open' = 'corner'): void {
    const [cx, cz] = this.center;
    const { span, tall } = this;
    const far = span * 1.75 + tall * 0.6;
    // Opens on the side that gets the midday sun.
    const lit = sunVector(this.doc.look.sun, 12)[1] < 0 ? -1 : 1;
    const [x, y, z] = { corner: [0.62, 0.6, 0.85 * lit], front: [0, 0.22, 1.05], back: [0, 0.22, -1.05], left: [-1.05, 0.22, 0], right: [1.05, 0.22, 0], above: [0, 1.1, 0.01], open: [0.3, 1, 0.5 * lit] }[from];
    this.stage.controls.target.set(cx, tall * 0.35, cz);
    this.stage.camera.position.set(cx + x * far, tall * 0.35 + y * far, cz + z * far);
    this.stage.controls.update();
    this.stage.render();
  }

  update(doc: HouseDoc, rooms: Room[], view: ArchView, tool: ArchTool, picked: string, sun: Sun): void {
    this.doc = doc;
    this.rooms = rooms;
    this.view = view;
    this.tool = tool;
    const { look } = doc;
    const shell = [doc.walls, doc.openings, doc.devices, doc.settings, doc.floors, rooms, look.walls, look.floors, look.facade, look.frames, look.doors, look.roof, look.ground, view.open, view.doorsOpen, doc.items.filter((i) => i.type === 'stairs').map((i) => itemRect(i).join()).join()];
    const furniture = [doc.items, rooms, doc.settings, view.open, view.furniture];
    const same = (a: unknown[], b: unknown[]): boolean => a.length === b.length && a.every((v, k) => v === b[k]);

    if (!same(shell, this.made.shell)) {
      this.made.shell = shell;
      this.clear(this.shell);
      (this.ground.material as THREE.MeshStandardMaterial).map?.dispose();
      (this.ground.material as THREE.Material).dispose();
      this.ground.material = surface(look.ground);
      this.buildShell();
    }

    if (!same(furniture, this.made.furniture)) {
      this.made.furniture = furniture;
      this.clear(this.furniture);

      if (view.furniture) {
        this.buildFurniture();
      }
    }

    this.stage.canvas.style.cursor = tool.kind === 'select' ? '' : 'crosshair';
    const item = doc.items.find((i) => i.id === picked);
    this.outlineItem(item && view.furniture && this.visible(item.floor) ? item : null);
    this.setSun(sun);
  }

  private clear(g: THREE.Group): void {
    g.children.slice().forEach((o) => {
      o.traverse((q) => q instanceof THREE.Mesh && [q.material].flat().forEach((m) => this.lit.delete(m)));
      g.remove(o);
      release(o);
    });
  }

  private visible(floor: number): boolean {
    return this.view.open < 0 || floor <= this.view.open;
  }

  /** Marks a material as lit by the lamps of its room at night. */
  private lamp(m: THREE.Material, room: Room | null | undefined): void {
    if (room && m instanceof THREE.MeshStandardMaterial && m.emissive.getHex() === 0 && this.doc.devices.some((d) => (d.kind === 'light' || d.kind === 'sconce') && d.floor === room.floor && this.roomAt(d.kind === 'light' ? d.x : this.spotOf(d.wall, d.at, d.side)[0], d.kind === 'light' ? d.y : this.spotOf(d.wall, d.at, d.side)[1], d.floor) === room)) {
      m.emissive.copy(m.color).multiply(new THREE.Color('#ffe2b0'));
      m.emissiveMap = m.map;
      m.emissiveIntensity = 0;
      this.lit.add(m);
    }
  }

  private spotOf(wall: string, at: number, side: number): [number, number] {
    const w = this.doc.walls.find((q) => q.id === wall)!;

    return wallPoint(w, at, side * (w.thick / 2 + 8));
  }

  private roomAt(x: number, y: number, floor: number): Room | undefined {
    return this.rooms.find((r) => r.floor === floor && r.polygon.reduce((hit, [ax, ay], k, p) => {
      const [bx, by] = p[(k + p.length - 1) % p.length];

      return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !hit : hit;
    }, false));
  }

  private buildShell(): void {
    const { doc, rooms, view } = this;
    const { look } = doc;
    const H = doc.settings.ceiling;
    const top = view.open < 0 ? doc.floors.length - 1 : view.open;
    const straight = square(doc);
    // Pushed back in depth, or the hidden sides of its blocks show through the paint as thin lines.
    const core = new THREE.MeshStandardMaterial({ color: '#d9d6cd', roughness: 0.95, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 });
    const frame = new THREE.MeshStandardMaterial({ color: look.frames, roughness: 0.5 });
    const door = surface({ kind: 'paint', color: look.doors });
    door.roughness = 0.6;
    const steel = new THREE.MeshStandardMaterial({ color: '#b8bdbc', metalness: 0.8, roughness: 0.3 });
    const glass = new THREE.MeshStandardMaterial({ color: '#a9c7cf', transparent: true, opacity: 0.32, roughness: 0.06, metalness: 0.2, depthWrite: false });
    const covers = doc.floors.map((_, k) => footprint(doc, rooms, k));
    const stairs = (floor: number): Rect[] => doc.items.filter((i) => i.type === 'stairs' && i.floor === floor).map(itemRect);
    const within = (list: Rect[], x: number, y: number): boolean => list.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]);
    const lineOf = (list: Rect[]): { xs: number[]; ys: number[] } => ({ xs: list.flatMap((r) => [r[0], r[2]]), ys: list.flatMap((r) => [r[1], r[3]]) });

    for (let floor = 0; floor <= top; floor += 1) {
      const base = floor * this.storey;
      const group = new THREE.Group();
      group.position.y = base * M;
      group.userData.floor = floor;
      this.shell.add(group);
      const walls = doc.walls.filter((w) => w.floor === floor);
      const put = (w: Wall, from: number, to: number, low: number, high: number, off: number, thick: number, m: THREE.Material): THREE.Mesh => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry((to - from) * M, (high - low) * M, thick * M), m);
        const [x, y] = wallPoint(w, (from + to) / 2, off);
        mesh.position.set(x * M, ((low + high) / 2) * M, y * M);
        mesh.rotation.y = -Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);

        return mesh;
      };
      const blocks = new Map(walls.map((w) => [w.id, wallBlocks(doc, w)]));

      for (const w of walls) {
        blocks.get(w.id)!.forEach(([from, to, low, high]) => put(w, from - 0.3, to + 0.3, low, high, 0, w.thick, core));
        [[w.x1, w.y1], [w.x2, w.y2]].forEach(([x, y]) => {
          const post = new THREE.Mesh(new THREE.BoxGeometry(w.thick * M * 0.998, H * M, w.thick * M * 0.998), core);
          post.position.set(x * M, (H * M) / 2, y * M);
          post.rotation.y = -Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
          post.castShadow = true;
          group.add(post);
        });
        put(w, -w.thick / 2, wallLength(w) + w.thick / 2, -4, 0.2, 0, w.thick, core);
      }

      for (const f of wallFaces({ walls }, rooms.filter((r) => r.floor === floor))) {
        const skin = new Skin();
        const { wall: w, side } = f;
        const len = wallLength(w);
        const u = [(w.x2 - w.x1) / len, (w.y2 - w.y1) / len];
        // Outdoors the paint wraps the corner; not where the wall simply goes on.
        const goesOn = (x: number, y: number): boolean => walls.some((q) => q !== w && ((Math.hypot(q.x1 - x, q.y1 - y) < 1) || (Math.hypot(q.x2 - x, q.y2 - y) < 1)) && Math.abs((q.x2 - q.x1) * u[1] - (q.y2 - q.y1) * u[0]) < 1);
        const from = !f.room && f.from <= 0 && !goesOn(w.x1, w.y1) ? -w.thick / 2 - 0.4 : f.from;
        const to = !f.room && f.to >= len && !goesOn(w.x2, w.y2) ? len + w.thick / 2 + 0.4 : f.to;
        const reach = blocks.get(w.id)!.map(([a, b, low, high]) => [a <= 0 ? Math.min(a, from) : a, b >= len ? Math.max(b, to) : b, low, high]);

        // Cut at every height used on this wall, so neighbouring pieces share corners and no crack shows between them.
        const levels = [...new Set(reach.flatMap(([, , low, high]) => [low, high]))].sort((x, y) => x - y);

        for (const [a, b, low, high] of reach.flatMap(([p, q, r, t]) => levels.filter((v) => v >= r && v < t).map((v, k, all) => [p, q, v, all[k + 1] ?? t]))) {
          const [p, q] = [Math.max(a, from), Math.min(b, to)];

          if (q - p > 0.1) {
            const at = (x: number, h: number): [number, number, number] => {
              const [px, py] = wallPoint(w, x, side * (w.thick / 2 + 0.4));

              return [px * M, h * M, py * M];
            };
            const [l, r] = side > 0 ? [p, q] : [q, p];
            skin.quad([at(l, low), at(r, low), at(r, high), at(l, high)], [[l * M, low * M], [r * M, low * M], [r * M, high * M], [l * M, high * M]]);
          }
        }

        if (!skin.empty) {
          const m = surface(wallFinish(look, f.key, useOf(f)));
          this.lamp(m, f.room);
          const mesh = skin.mesh(m);
          mesh.userData.spot = { kind: 'wall', key: f.key, wall: w.id, side, room: f.room?.id ?? '' } satisfies Spot;
          group.add(mesh);
        }
      }

      // Free ends and tops of the walls keep the façade colour.
      core.color.set(look.facade.kind === 'paint' ? look.facade.color : '#d9d6cd');

      for (const r of rooms.filter((q) => q.floor === floor)) {
        const shape = new THREE.Shape(r.polygon.map(([x, y]) => new THREE.Vector2(x * M, y * M)));

        for (const s of floor > 0 ? stairs(floor - 1) : []) {
          const corners: [number, number][] = [[s[0], s[1]], [s[2], s[1]], [s[2], s[3]], [s[0], s[3]]];

          // A hole that touches the outline would break the triangulation.
          if (corners.every(([x, y]) => this.roomAt(x, y, floor) === r)) {
            shape.holes.push(new THREE.Path(corners.map(([x, y]) => new THREE.Vector2(x * M, y * M))));
          }
        }

        const m = surface(floorFinish(look, r.id, r.use));
        m.side = THREE.DoubleSide;
        this.lamp(m, r);
        const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), m);
        mesh.rotation.x = Math.PI / 2;
        mesh.position.y = 0.006;
        mesh.receiveShadow = true;
        mesh.userData.spot = { kind: 'floor', room: r.id } satisfies Spot;
        group.add(mesh);
      }

      for (const o of doc.openings) {
        const w = walls.find((q) => q.id === o.wall);

        if (!w || o.kind === 'gap') {
          continue;
        }

        const [a, b, low, high] = [o.at - o.width / 2, o.at + o.width / 2, o.sill, o.sill + o.height];
        const deep = Math.min(w.thick * 0.6, 9);
        [[a, a + 5, low, high], [b - 5, b, low, high], [a + 5, b - 5, high - 5, high], ...(o.kind === 'window' ? [[a + 5, b - 5, low, low + 5]] : [])].forEach(([p, q, r, s]) => put(w, p, q, r, s, 0, deep, frame));

        if (o.kind === 'window') {
          const panes = Math.max(Math.round(o.width / 75), 1);

          for (let k = 1; k < panes; k += 1) {
            const x = a + (k * o.width) / panes;
            put(w, x - 2.5, x + 2.5, low + 5, high - 5, 0, deep * 0.7, frame);
          }

          const pane = put(w, a + 5, b - 5, low + 5, high - 5, 0, 1, glass);
          // Clear glass: the sun comes in.
          pane.castShadow = false;
          put(w, a - 4, b + 4, low - 3, low, 0, w.thick + 5, frame);
        } else if (o.width >= 200) {
          const n = Math.max(Math.round((o.height - 5) / 40), 2);

          for (let k = 0; k < n; k += 1) {
            const s = (o.height - 5) / n;

            // Rolled up, only the last panel shows.
            if (!view.doorsOpen || k === n - 1) {
              put(w, a + 5, b - 5, k * s + 0.8, (k + 1) * s, 0, 4, frame);
            }
          }
        } else {
          const wide = o.width - 10;
          const leaf = new THREE.Group();
          const plate = new THREE.Mesh(new THREE.BoxGeometry(wide * M, (o.height - 6) * M, 3.5 * M).translate((wide / 2) * M, ((o.height - 6) / 2 + 1) * M, 0), door);
          plate.castShadow = true;
          plate.receiveShadow = true;
          leaf.add(plate);
          [-1, 1].forEach((n) => {
            const knob = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.018, 0.022), steel);
            knob.position.set((wide - 11) * M, 1.02, n * 0.042);
            leaf.add(knob);
          });
          const [x, y] = wallPoint(w, a + 5, view.doorsOpen ? w.thick / 2 : 0);
          leaf.position.set(x * M, 0, y * M);
          leaf.rotation.y = -Math.atan2(w.y2 - w.y1, w.x2 - w.x1) - (view.doorsOpen ? Math.PI * 0.46 : 0);
          group.add(leaf);
        }
      }

      for (const d of doc.devices.filter((q) => q.floor === floor)) {
        if (d.kind === 'outlet' && offWall(d)) {
          const plate = new THREE.Mesh(new THREE.BoxGeometry(12 * M, 1.4 * M, 12 * M), new THREE.MeshStandardMaterial({ color: '#d8d9d4', roughness: 0.45 }));
          plate.position.set(d.x * M, (onCeiling(d) ? H - 0.9 : 0.9) * M, d.y * M);
          group.add(plate);
        } else if (onCeiling(d)) {
          const lampHead = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.06, 24), new THREE.MeshStandardMaterial({ color: '#fff8e6' }));
          lampHead.position.set(d.x * M, (H - 3) * M, d.y * M);
          this.lamp(lampHead.material, this.roomAt(d.x, d.y, floor));
          group.add(lampHead);
        } else if (d.kind === 'appliance') {
          const w = walls.find((q) => q.id === d.wall)!;
          const model = applianceModel(d, '#c9ccc8');
          const [x, y] = wallPoint(w, d.at, d.side * (w.thick / 2));
          const [nx, ny] = wallPoint(w, d.at, d.side * (w.thick / 2 + 10));
          model.position.set(x * M, d.height * M, y * M);
          model.rotation.y = Math.atan2(nx - x, ny - y);
          group.add(model);
        } else {
          const w = walls.find((q) => q.id === d.wall)!;
          const [a, b, t] = d.kind === 'board' ? [38, 45, 3] : d.kind === 'sconce' ? [14, 22, 9] : [8, 12, 1.2];
          const m = new THREE.MeshStandardMaterial({ color: d.kind === 'sconce' ? '#fff1cf' : '#f1f0ea', roughness: 0.5 });

          if (d.kind === 'sconce') {
            const [x, y] = this.spotOf(d.wall, d.at, d.side);
            this.lamp(m, this.roomAt(x, y, floor));
          }

          put(w, d.at - a / 2, d.at + a / 2, d.height - b / 2, d.height + b / 2, d.side * (w.thick / 2 + t / 2 + 0.4), t, m);
        }
      }

      // What covers this floor: nothing when it is the one left open.
      if (floor === top && view.open >= 0) {
        continue;
      }

      const holes = floor < top ? stairs(floor) : [];
      const above = floor + 1 < covers.length && floor < top ? covers[floor + 1] : null;
      const slab = surface(look.facade.kind === 'paint' ? look.facade : { kind: 'paint', color: '#d9d6cd' });

      if (!straight) {
        this.obliqueSlab(group, rooms.filter((r) => r.floor === floor && r.use !== 'outdoor'), walls, slab);
        continue;
      }

      const covered = makeGrid([covers[floor], ...(above ? [above] : []), lineOf(holes)], (x, y) => (covers[floor].has(x, y) || (above?.has(x, y) ?? false)) && !within(holes, x, y));
      const roofed = makeGrid([covers[floor], ...(above ? [above] : [])], (x, y) => covers[floor].has(x, y) && !(above?.has(x, y) ?? false));

      if (floor < top || look.roof.kind !== 'none') {
        tiles(covered).forEach((r) => group.add(boxBetween(r, H, H + doc.settings.slab, slab)));
      }

      if (floor < top) {
        this.parapet(group, roofed, H + doc.settings.slab, 25, slab, above);
      } else {
        this.buildRoof(group, roofed, H + doc.settings.slab, slab);
      }
    }
  }

  /** Low wall around a flat roof, only on the sides that are really open. */
  private parapet(group: THREE.Group, g: Grid, base: number, high: number, m: THREE.Material, above: { has: (x: number, y: number) => boolean } | null): void {
    const T = 12;

    for (const e of outline(g)) {
      const [mx, my] = [(e.a[0] + e.b[0]) / 2 - e.inward[0] * 3, (e.a[1] + e.b[1]) / 2 - e.inward[1] * 3];

      if (above?.has(mx, my) || Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) < 20) {
        continue;
      }

      const xs = [e.a[0], e.b[0], e.a[0] + e.inward[0] * T];
      const ys = [e.a[1], e.b[1], e.a[1] + e.inward[1] * T];
      group.add(boxBetween([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], base, base + high, m));
    }

    // Inner corners, where the two runs only touch.
    for (let i = 1; i < g.xs.length - 1; i += 1) {
      for (let j = 1; j < g.ys.length - 1; j += 1) {
        const near = [[-1, -1], [0, -1], [-1, 0], [0, 0]].filter(([a, b]) => !g.on(i + a, j + b));

        if (near.length === 1 && !above) {
          const [sx, sy] = [near[0][0] === 0 ? -T : 0, near[0][1] === 0 ? -T : 0];
          group.add(boxBetween([g.xs[i] + sx, g.ys[j] + sy, g.xs[i] + sx + T, g.ys[j] + sy + T], base, base + high, m));
        }
      }
    }
  }

  private buildRoof(group: THREE.Group, g: Grid, base: number, plain: THREE.Material): void {
    const { roof, facade } = this.doc.look;

    if (roof.kind === 'none') {
      return;
    }

    if (roof.kind === 'parapet') {
      this.parapet(group, g, base, 60, plain, null);

      return;
    }

    const rects = largestRects(g);

    if (roof.kind === 'slab') {
      rects.forEach((r, k) => group.add(boxBetween([r[0] - roof.eave, r[1] - roof.eave, r[2] + roof.eave, r[3] + roof.eave], base - 0.2 - k * 0.02, base + 8 + k * 0.02, plain)));

      return;
    }

    rects.forEach((r) => group.add(roofMesh(slopes(r, rects, roof), base, roofSurface(roof))));

    if (roof.kind === 'hip') {
      return;
    }

    // Gables: the wall goes up to meet the slope.
    const skin = new Skin();

    for (const e of outline(g)) {
      const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
      const n = Math.max(Math.ceil(len / 10), 2);
      const u = [(e.b[0] - e.a[0]) / len, (e.b[1] - e.a[1]) / len];
      const at = (k: number): { x: number; y: number; h: number; t: number } => {
        const t = (k * len) / n;
        const [x, y] = [e.a[0] + u[0] * t, e.a[1] + u[1] * t];

        return { x, y, t, h: roofHeight(rects, roof, x + e.inward[0] * 0.5, y + e.inward[1] * 0.5) };
      };

      for (let k = 0; k < n; k += 1) {
        const [p, q] = [at(k), at(k + 1)];

        if (p.h > 0.5 || q.h > 0.5) {
          skin.quad([[p.x * M, base * M, p.y * M], [q.x * M, base * M, q.y * M], [q.x * M, (base + q.h) * M, q.y * M], [p.x * M, (base + p.h) * M, p.y * M]], [[p.t * M, base * M], [q.t * M, base * M], [q.t * M, (base + q.h) * M], [p.t * M, (base + p.h) * M]]);
        }
      }
    }

    if (!skin.empty) {
      const m = surface(facade);
      m.side = THREE.DoubleSide;
      const mesh = skin.mesh(m);
      mesh.castShadow = true;
      group.add(mesh);
    }
  }

  /** Plain slab for houses with slanted walls. */
  private obliqueSlab(group: THREE.Group, rooms: Room[], walls: Wall[], m: THREE.Material): void {
    const H = this.doc.settings.ceiling;
    const S = this.doc.settings.slab;
    const used = new Set(rooms.flatMap((r) => r.sides));

    for (const r of rooms) {
      const shape = new THREE.Shape(r.polygon.map(([x, y]) => new THREE.Vector2(x * M, y * M)));
      const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: S * M, bevelEnabled: false }), m);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = (H + S) * M;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    for (const w of walls.filter((q) => used.has(q.id))) {
      const len = wallLength(w) + w.thick;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(len * M, S * M, w.thick * M), m);
      mesh.position.set(((w.x1 + w.x2) / 2) * M, (H + S / 2) * M, ((w.y1 + w.y2) / 2) * M);
      mesh.rotation.y = -Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
      mesh.castShadow = true;
      group.add(mesh);
    }
  }

  private buildFurniture(): void {
    for (const i of this.doc.items.filter((q) => this.visible(q.floor))) {
      const model = itemModel(i, this.doc.settings.ceiling);
      const room = this.roomAt(i.x, i.y, i.floor);
      model.position.set(i.x * M, (i.floor * this.storey + (room ? 0.7 : -4)) * M, i.y * M);
      model.rotation.y = (-i.turn * Math.PI) / 180;
      model.userData.spot = { kind: 'item', id: i.id } satisfies Spot;
      model.userData.id = i.id;
      model.traverse((o) => o instanceof THREE.Mesh && this.lamp(o.material as THREE.Material, room));

      // Unseen target, so that a click between slats or legs still finds the piece.
      if (i.type !== 'tree') {
        const k = ITEMS[i.type];
        const low = k.ceiling ? this.doc.settings.ceiling - k.h : k.onWall ? k.lift! : 0;
        const target = new THREE.Mesh(new THREE.BoxGeometry(k.w * M, (k.h - (k.onWall ? low : 0)) * M, k.d * M));
        target.position.y = low * M + (target.geometry as THREE.BoxGeometry).parameters.height / 2;
        target.visible = false;
        model.add(target);
      }

      this.furniture.add(model);
    }
  }

  private outlineItem(i: Pick<Item, 'type' | 'x' | 'y' | 'turn' | 'floor'> | null): void {
    this.frame.visible = i !== null;

    if (i) {
      const k = ITEMS[i.type];
      const { ceiling } = this.doc.settings;
      const low = k.ceiling ? ceiling - k.h : k.onWall ? k.lift! : 0;
      this.frame.position.set(i.x * M, (i.floor * this.storey + low) * M + 0.01, i.y * M);
      this.frame.rotation.y = (-i.turn * Math.PI) / 180;
      this.frame.scale.set((k.w + 4) * M, (k.h - (k.onWall ? k.lift! : 0) + 3) * M, (k.d + 4) * M);
    }
  }

  setSun(s: Sun): void {
    const { scene, sun } = this.stage;
    const [cx, cz] = this.center;
    const [x, y, up] = sunVector(s);
    const { altitude } = sunAt(s);
    const reach = this.span * 1.15 + this.tall;
    // The moon takes over at night, soft and from high up.
    const night = altitude < -1;
    const dir = night ? new THREE.Vector3(-0.35, 0.85, 0.4) : new THREE.Vector3(x, Math.max(up, 0.02), y);
    dir.normalize();
    sun.target.position.set(cx, 0, cz);
    sun.position.set(cx, 0, cz).addScaledVector(dir, reach * 2.2);
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.1, far: reach * 4.6 });
    sun.shadow.camera.updateProjectionMatrix();
    const day = THREE.MathUtils.smoothstep(altitude, -6, 14);
    const warm = 1 - THREE.MathUtils.smoothstep(altitude, 2, 28);
    sun.color.set(night ? '#b9cbe6' : '#fff4e2').lerp(new THREE.Color('#ffb066'), night ? 0 : warm * 0.75);
    sun.intensity = night ? 0.35 : 0.5 + 2.3 * THREE.MathUtils.smoothstep(altitude, -1, 18);
    // Never darker than this: shadows stay grey and readable.
    this.sky.intensity = 1.35 + 0.35 * day;
    this.sky.color.set('#8fa6c8').lerp(new THREE.Color('#f3f8ff'), day);
    this.sky.groundColor.set('#6f7684').lerp(new THREE.Color('#c3bba8'), day);
    scene.environmentIntensity = 0.12 + 0.2 * day;
    const back = scene.background as THREE.Color;
    back.set('#3f4f68').lerp(new THREE.Color('#c6dbe4'), day);
    back.lerp(new THREE.Color('#edbd94'), night ? 0 : warm * 0.5);
    this.night = altitude < 4;
    this.lit.forEach((m) => {
      m.emissiveIntensity = this.night && this.view.lights ? 0.62 : 0;
    });
    this.drawCompass(s);
    this.stage.render();
  }

  private drawCompass(s: Sun): void {
    this.compass.visible = this.view.compass;
    const text = `${s.north}|${s.latitude}|${s.month}|${s.day}`;
    const [cx, cz] = this.center;
    const radius = this.span * 0.95;

    if (text !== this.made.compass) {
      this.made.compass = text;
      this.clear(this.compass);
      const ring = new THREE.Mesh(new THREE.RingGeometry(radius - 0.05, radius + 0.05, 96).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#f4f1ea', transparent: true, opacity: 0.8 }));
      this.compass.add(ring);
      ['N', tr('E'), 'S', tr('W')].forEach((t, k) => {
        const a = ((k * 90 + s.north) * Math.PI) / 180;
        const tag = label([t], this.span * 0.055, k === 0 ? '#ffb27a' : '#e4ece8');
        tag.position.set(Math.sin(a) * radius * 1.06, 0.3, -Math.cos(a) * radius * 1.06);
        this.compass.add(tag);
      });
      const [rise, set] = daylight(s);

      if (set > rise) {
        const points = Array.from({ length: 65 }, (_, k) => {
          const [x, y, z] = sunVector(s, rise + ((set - rise) * k) / 64);

          return new THREE.Vector3(x, Math.max(z, 0), y).multiplyScalar(radius);
        });
        this.compass.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 96, this.span * 0.0035, 6), new THREE.MeshBasicMaterial({ color: '#f0a63c' })));
      }

      const ball = new THREE.Mesh(new THREE.SphereGeometry(this.span * 0.022, 24, 16), new THREE.MeshBasicMaterial({ color: '#ffd25e' }));
      ball.name = 'sun';
      this.compass.add(ball);
      this.compass.position.set(cx, 0, cz);
    }

    const ball = this.compass.getObjectByName('sun')!;
    const [x, y, z] = sunVector(s);
    ball.visible = z > -0.01;
    ball.position.set(x * radius, z * radius, y * radius);
  }

  private hit(e: PointerEvent): { spot: Spot; point: THREE.Vector3; floor: number } | null {
    for (const h of this.stage.pick(e, [this.furniture, this.shell, this.ground])) {
      let floor = 0;
      let spot: Spot = { kind: 'other' };

      for (let o: THREE.Object3D | null = h.object; o; o = o.parent) {
        spot = (o.userData.spot as Spot | undefined) ?? spot;
        floor = (o.userData.floor as number | undefined) ?? floor;
      }

      if (spot.kind === 'item' && this.tool.kind !== 'select') {
        continue;
      }

      return { spot, point: h.point, floor };
    }

    return null;
  }

  private onPlane(e: PointerEvent, floor: number): THREE.Vector3 | null {
    const r = this.stage.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.stage.camera);

    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -floor * this.storey * M), new THREE.Vector3());
  }

  private settle(type: string, x: number, y: number, turn: number, floor: number): Pick<Item, 'type' | 'x' | 'y' | 'turn' | 'floor'> {
    const snap = (v: number): number => Math.round(v / 5) * 5;

    return { ...lean({ type, x: snap(x), y: snap(y), turn }, this.doc.walls.filter((w) => w.floor === floor)), floor };
  }

  private target(e: PointerEvent): ReturnType<ArchScene['settle']> | null {
    if (this.tool.kind !== 'item') {
      return null;
    }

    const h = this.hit(e);

    if (h?.spot.kind === 'wall') {
      // On a wall, it goes to the floor in front of it, leaning on it.
      const { wall, side } = h.spot;
      const w = this.doc.walls.find((q) => q.id === wall)!;
      const len = wallLength(w);
      const n = [(-(w.y2 - w.y1) / len) * side, ((w.x2 - w.x1) / len) * side];
      const box = itemRect({ type: this.tool.item, x: 0, y: 0, turn: this.tool.turn });
      const reach = Math.abs(n[0]) * box[2] + Math.abs(n[1]) * box[3];

      return this.settle(this.tool.item, h.point.x / M + n[0] * reach, h.point.z / M + n[1] * reach, this.tool.turn, w.floor);
    }

    return h && (h.spot.kind === 'floor' || h.spot.kind === 'ground') ? this.settle(this.tool.item, h.point.x / M, h.point.z / M, this.tool.turn, h.floor) : null;
  }

  private down = (e: PointerEvent): void => {
    if (e.button !== 0) {
      return;
    }

    const h = this.tool.kind === 'select' ? this.hit(e) : null;
    const item = h?.spot.kind === 'item' ? this.doc.items.find((i) => i.id === (h.spot as { id: string }).id) : undefined;
    this.press = { x: e.clientX, y: e.clientY, id: item?.id ?? '', from: item ? this.onPlane(e, item.floor) : null, moved: false, to: null };

    if (item) {
      this.stage.controls.enabled = false;
    }
  };

  private move = (e: PointerEvent): void => {
    if (this.tool.kind === 'item' && !this.press) {
      this.outlineItem(this.target(e));
      this.stage.render();

      return;
    }

    const { press } = this;
    const item = press?.from ? this.doc.items.find((i) => i.id === press.id) : undefined;

    if (!press || !item || (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5)) {
      return;
    }

    const p = this.onPlane(e, item.floor);

    if (p) {
      press.moved = true;
      press.to = { ...item, ...this.settle(item.type, item.x + (p.x - press.from!.x) / M, item.y + (p.z - press.from!.z) / M, item.turn, item.floor) };
      const model = this.furniture.children.find((o) => o.userData.id === item.id);
      model?.position.setX(press.to.x * M).setZ(press.to.y * M);

      if (model) {
        model.rotation.y = (-press.to.turn * Math.PI) / 180;
      }

      this.outlineItem(press.to);
      this.stage.render();
    }
  };

  private up = (e: PointerEvent): void => {
    const { press } = this;
    this.press = null;
    this.stage.controls.enabled = true;

    if (!press) {
      return;
    }

    if (press.moved && press.to) {
      this.onMove(press.to);
    } else if (e.button === 0 && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) {
      if (this.tool.kind === 'item') {
        const t = this.target(e);

        if (t) {
          this.onPlace(t.type, t.x, t.y, t.turn, t.floor);
        } else {
          this.onMiss();
        }
      } else {
        this.onSpot(this.hit(e)?.spot ?? { kind: 'other' });
      }
    }
  };

  async glb(): Promise<Blob> {
    const root = new THREE.Group();
    const { scene } = this.stage;
    root.add(this.shell, this.furniture);
    scene.add(root);

    try {
      return await baked(root, () => toGlb(root));
    } finally {
      scene.add(this.shell, this.furniture);
      scene.remove(root);
    }
  }
}

