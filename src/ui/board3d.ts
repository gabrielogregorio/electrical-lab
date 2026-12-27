import * as THREE from 'three';
import { GND, SUPPLY_ID, VCC, turned, type Item, type Layout } from '../board/layout';
import { MM, type JointState } from '../board/model';
import { jointKey, neighbour } from '../board/solder';
import type { CircuitDoc, Part } from '../circuit/document';
import type { BoardClient } from './boardClient';
import { faceArt, PAD, silkText } from './boardArt';
import { voltageColor, type CircuitView } from './circuitView';
import { buildPackage, buildRemote, buildTerminal, type Remote } from './packages3d';
import { alive, Builder, type Model } from './parts3d';
import type { SimClient } from './simClient';
import { baked, createStage, label, release, toGlb, type Stage } from './stage3d';
import type { DocStore } from './store';

/** Height of the board over the table, on its standoffs. */
const LIFT = 8 * MM;

const SUBSTRATE = { fr4: '#cfc79c', phenolic: '#a87d4a', perfboard: '#b5905c' };

/** Solder around a lead, from the board up, by state. */
function jointShape(state: JointState, amount: number, scale: number): THREE.BufferGeometry | null {
  if (state === 'open') {
    return null;
  }

  const wire = 0.3 * MM;
  const tall = (state === 'excess' ? 1.9 : state === 'little' ? 0.45 : state === 'cold' ? 1.05 : 1.2) * MM * scale * (0.6 + 0.4 * amount);
  const wide = state === 'little' ? PAD * 0.72 : PAD * (state === 'excess' ? 1.12 : 1) * Math.min(0.88 + 0.12 * amount, 1.08);
  // Good solder climbs in a hollow curve; too much makes a ball.
  const power = state === 'excess' ? 0.42 : state === 'cold' ? 0.7 : 2.3 - 1.1 * (amount - 1);
  const points = Array.from({ length: 13 }, (_, k) => {
    const t = k / 12;

    return new THREE.Vector2(state === 'excess' ? Math.max(wide * Math.sqrt(Math.max(1 - (t * 1.02 - 0.12) ** 2, 0)), 0.001) : wire + (wide - wire) * (1 - t) ** Math.max(power, 0.5), t * tall);
  });
  points.push(new THREE.Vector2(0.001, tall));
  const g = new THREE.LatheGeometry(points, state === 'cold' ? 14 : 24);

  if (state === 'cold') {
    const at = g.attributes.position;

    for (let k = 0; k < at.count; k += 1) {
      const [x, y, z] = [at.getX(k), at.getY(k), at.getZ(k)];
      const bump = 1 + 0.16 * Math.sin(Math.atan2(z, x) * 5 + y * 30) + 0.09 * Math.sin(Math.atan2(z, x) * 3 - y * 47);
      at.setXYZ(k, x * bump, y * (1 + 0.12 * Math.sin(x * 40 + z * 31)), z * bump);
    }

    g.computeVertexNormals();
  }

  return g;
}

interface Shown {
  model: Model;
  text: string;
}

export interface BoardOptions {
  names: boolean;
  flow: boolean;
  bare: boolean;
}

export class BoardScene {
  readonly stage: Stage;
  /** The board and what is soldered to it; turns over as one piece. */
  private readonly root = new THREE.Group();
  private readonly flip = new THREE.Group();
  private readonly table = new THREE.Group();
  private readonly plate = new THREE.Group();
  private readonly solder = new THREE.Group();
  private readonly models = new Map<string, Shown>();
  private readonly remotes = new Map<string, Shown & { remote: Remote }>();
  private flow: THREE.InstancedMesh | null = null;
  private flowNets: number[] = [];
  private readonly halo: THREE.Mesh;
  private readonly spot: THREE.Mesh;
  private raf = 0;
  private drawn = '';
  private soldered = '';
  private wired = '';
  private known: Layout | null = null;
  private range = 5;
  private tallest = 4;
  private angle = 0;
  private framed = false;
  upside = false;
  options: BoardOptions = { names: false, flow: false, bare: false };
  onJoint: (part: string, pin: number) => void = () => undefined;

  constructor(el: HTMLElement, private readonly store: DocStore<CircuitDoc>, private readonly sim: SimClient, private readonly board: BoardClient, private readonly view: () => CircuitView | null) {
    this.stage = createStage(el, { background: '#c3cac6', center: [0, 0], span: 60, sky: 0.7, reflections: 0.5 });
    const { scene, sun, camera, controls } = this.stage;
    sun.intensity = 1.7;
    sun.shadow.radius = 4;
    camera.near = 0.5;
    camera.far = 900;
    controls.minDistance = 3;
    controls.maxDistance = 400;
    const top = new THREE.Mesh(new THREE.BoxGeometry(900, 1, 900), new THREE.MeshStandardMaterial({ color: '#9fb0ac', roughness: 0.92 }));
    top.position.y = -0.5;
    top.receiveShadow = true;
    scene.add(top, this.flip, this.table);
    this.flip.add(this.root);
    this.root.add(this.plate, this.solder);
    this.halo = new THREE.Mesh(new THREE.TorusGeometry(1, 0.05, 8, 56).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff8a3c' }));
    this.halo.visible = false;
    this.spot = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff8a3c', transparent: true, opacity: 0.28, depthWrite: false }));
    this.spot.visible = false;
    this.root.add(this.halo, this.spot);
    this.stage.canvas.addEventListener('pointerdown', this.down, true);
    this.stage.canvas.addEventListener('pointermove', this.move);
    this.stage.canvas.addEventListener('pointerup', this.up);
    this.loop();
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.stage.canvas.removeEventListener('pointerdown', this.down, true);
    this.stage.canvas.removeEventListener('pointermove', this.move);
    this.stage.canvas.removeEventListener('pointerup', this.up);
    release(this.stage.scene);
    this.stage.dispose();
  }

  /** Frames the whole board, or one part. */
  fit(id = ''): void {
    const l = this.board.layout;

    if (!l) {
      this.framed = false;

      return;
    }

    const item = l.items.find((i) => i.id === id);
    const [a, b, c, d] = l.edge;
    const [cx, cz] = [(a + c) / 2, (b + d) / 2];
    const aspect = Math.max(this.stage.camera.aspect, 0.5);
    const size = item ? 11 : Math.max(((c - a) * 1.25) / aspect, (d - b) * 1.6, 14) * 1.02;
    const [x, z] = item ? [item.x, this.upside ? 2 * cz - item.y : item.y] : [cx, cz];
    this.stage.controls.target.set(x, LIFT, z);
    this.stage.camera.position.set(x + size * 0.12, LIFT + size * 0.85, z + size * 0.72);
    this.stage.controls.update();
  }

  private net(n: number): number {
    return n === VCC ? this.store.doc.logicVoltage : n === GND ? 0 : (this.sim.frame?.voltages[n] ?? 0);
  }

  private syncPlate(l: Layout): void {
    const { board, name, parts } = this.store.doc;
    const values = parts.map((p) => silkText(p, p.id).join(' ')).join('|');
    const text = JSON.stringify([board.kind, board.color, board.finish, board.trace, board.thickness, board.corner, board.silk, board.pour, name, values]);

    if (this.known === l && this.drawn === text) {
      return;
    }

    this.drawn = text;
    this.plate.children.slice().forEach((o) => {
      this.plate.remove(o);
      release(o);
    });
    const [x0, y0, x1, y1] = l.edge;
    const r = Math.max(board.corner * MM, 0.01);
    const s = new THREE.Shape();
    s.absarc(x1 - r, -(y0 + r), r, 0, Math.PI / 2);
    s.absarc(x0 + r, -(y0 + r), r, Math.PI / 2, Math.PI);
    s.absarc(x0 + r, -(y1 - r), r, Math.PI, Math.PI * 1.5);
    s.absarc(x1 - r, -(y1 - r), r, Math.PI * 1.5, Math.PI * 2);
    s.closePath();
    l.holes.forEach((h) => {
      const p = new THREE.Path();
      p.absarc(h.x, -h.y, 1.6 * MM, 0, Math.PI * 2);
      s.holes.push(p);
    });
    const t = board.thickness * MM;
    const core = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: t - 0.02, bevelEnabled: false, curveSegments: 12 }).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: SUBSTRATE[board.kind], roughness: 0.75 }));
    core.position.y = -t + 0.01;
    core.castShadow = true;
    this.plate.add(core);
    const byId = new Map(parts.map((p) => [p.id, p]));

    for (const side of [0, 1] as const) {
      const g = new THREE.ShapeGeometry(s, 12);
      const at = g.attributes.position;
      const uv = g.attributes.uv;

      for (let k = 0; k < at.count; k += 1) {
        uv.setXY(k, (at.getX(k) - x0) / (x1 - x0), 1 - (-at.getY(k) - y0) / (y1 - y0));
      }

      g.rotateX(-Math.PI / 2);
      const art = faceArt(l, board, side, byId, name);
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: art.color, roughnessMap: art.surface, metalnessMap: art.surface, bumpMap: art.bump, bumpScale: 1.2, roughness: 1, metalness: 1, side: side === 0 ? THREE.FrontSide : THREE.BackSide }));
      m.position.y = side === 0 ? 0 : -t;
      m.receiveShadow = true;
      this.plate.add(m);
    }

    // Brass standoffs with a screw on top.
    const brass = new THREE.MeshStandardMaterial({ color: '#cfa650', metalness: 0.85, roughness: 0.3 });
    const steel = new THREE.MeshStandardMaterial({ color: '#cfd2d0', metalness: 0.85, roughness: 0.3 });
    l.holes.forEach((h) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(2.7 * MM, 2.7 * MM, LIFT - t, 6), brass);
      post.position.set(h.x, -t - (LIFT - t) / 2, h.y);
      const head = new THREE.Mesh(new THREE.CylinderGeometry(2.5 * MM, 2.8 * MM, 1.7 * MM, 24), steel);
      head.position.set(h.x, 0.85 * MM, h.y);
      const slot = new THREE.Mesh(new THREE.BoxGeometry(3.6 * MM, 0.1 * MM, 0.6 * MM), new THREE.MeshStandardMaterial({ color: '#6d7472', roughness: 0.6 }));
      slot.position.set(h.x, 1.72 * MM, h.y);
      slot.rotation.y = h.x * 0.7;
      [post, head, slot].forEach((m) => {
        m.castShadow = true;
        this.plate.add(m);
      });
    });

    // Links that did not fit in copper: insulated wire over the parts.
    l.jumpers.forEach((j, k) => {
      const long = Math.hypot(j.x2 - j.x1, j.y2 - j.y1);
      const up = 1.2 + Math.min(long * 0.12, 2.5) + (k % 3) * 0.3;
      const curve = new THREE.CatmullRomCurve3([[j.x1, 0, j.y1], [j.x1, up * 0.7, j.y1], [(j.x1 + j.x2) / 2, up, (j.y1 + j.y2) / 2 + 0.4], [j.x2, up * 0.7, j.y2], [j.x2, 0, j.y2]].map((p) => new THREE.Vector3(...(p as [number, number, number]))), false, 'catmullrom', 0.4);
      const wire = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.5 * MM, 8), new THREE.MeshStandardMaterial({ color: ['#e0b13a', '#3f8fc4', '#c2512f', '#5da35a'][k % 4], roughness: 0.45 }));
      wire.castShadow = true;
      this.plate.add(wire);
    });
    const span = Math.max(x1 - x0, y1 - y0);
    const { sun } = this.stage;
    const [cx, cz] = [(x0 + x1) / 2, (y0 + y1) / 2];
    sun.position.set(cx - span * 0.55, span * 1.5 + 10, cz - span * 0.25);
    sun.target.position.set(cx, 0, cz);
    const reach = span * 0.8 + 22;
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: span * 4 + 60 });
    sun.shadow.camera.updateProjectionMatrix();
    this.flip.position.set(cx, 0, cz);
    this.root.position.set(-cx, 0, -cz);
  }

  private syncParts(l: Layout): void {
    const { board, parts } = this.store.doc;
    const byId = new Map(parts.map((p) => [p.id, p]));
    const alive = new Set<string>();
    this.tallest = 3;

    for (const i of l.items) {
      const part = byId.get(i.id);

      if (!part && i.id !== SUPPLY_ID) {
        continue;
      }

      alive.add(i.id);
      const text = JSON.stringify([i.x, i.y, i.rot, i.foot, board.thickness, i.foot.remote ? 0 : part?.props, this.options.names]);
      let shown = this.models.get(i.id);

      if (shown?.text !== text) {
        if (shown) {
          this.root.remove(shown.model.group);
          release(shown.model.group);
        }

        const model = part && !i.foot.remote ? buildPackage(part, i.foot, board.thickness) : terminalModel(board.thickness);
        model.group.position.set(i.x, 0, i.y);
        model.group.rotation.y = (-i.rot * Math.PI) / 2;
        model.group.userData.id = i.id;

        if (this.options.names) {
          const tag = label([silkText(part, i.id).join(' ')], 0.8);
          tag.position.set((i.foot.body[0] + i.foot.body[2]) / 2, model.height + 0.7, 0);
          model.group.add(tag);
        }

        this.root.add(model.group);
        shown = { model, text };
        this.models.set(i.id, shown);
      }

      shown.model.group.visible = !this.options.bare;
      this.tallest = Math.max(this.tallest, shown.model.height);
    }

    for (const [id, m] of this.models) {
      if (!alive.has(id)) {
        this.root.remove(m.model.group);
        release(m.model.group);
        this.models.delete(id);
      }
    }
  }

  /** Sources, motors and meters on the table, with their cables. */
  private syncRemotes(l: Layout): void {
    const { parts, logicVoltage } = this.store.doc;
    const wanted = l.items.filter((i) => i.foot.remote);
    const text = JSON.stringify([l.edge, wanted.map((i) => [i.id, i.x, i.y, i.rot, parts.find((p) => p.id === i.id)?.props]), logicVoltage]);

    if (text === this.wired) {
      return;
    }

    this.wired = text;
    this.table.children.slice().forEach((o) => {
      this.table.remove(o);
      release(o);
    });
    this.remotes.clear();
    const mid = (l.edge[0] + l.edge[2]) / 2;

    for (const left of [true, false]) {
      const list = wanted.filter((i) => i.x < mid === left).sort((a, b) => a.y - b.y);
      const built = list.map((i) => ({ i, remote: buildRemote(parts.find((p) => p.id === i.id) ?? null, logicVoltage) }));
      const total = built.reduce((n, q) => n + q.remote.depth + 2, -2);
      let z = list.length > 0 ? list.reduce((n, i) => n + i.y, 0) / list.length - total / 2 : 0;

      for (const { i, remote } of built) {
        const x = left ? l.edge[0] - 9 : l.edge[2] + 9;
        const at = z + remote.depth / 2;
        z += remote.depth + 2;
        const { group } = remote;
        group.position.set(x, 0, at);

        // Mirrored on the right, so that the connections always face the board.
        if (!left) {
          group.rotation.y = Math.PI;
        }

        group.userData.id = i.id;
        this.table.add(group);
        this.remotes.set(i.id, { model: remote, remote, text: '' });
        const ends = i.foot.pads.map((p): THREE.Vector3 => {
          const [ax, ay] = turned(-1.6, p.y, i.rot);

          return new THREE.Vector3(i.x + ax, LIFT + 2.8 * MM, i.y + ay);
        });
        const posts = remote.posts.map((p) => new THREE.Vector3(...p).applyAxisAngle(new THREE.Vector3(0, 1, 0), left ? 0 : Math.PI).add(group.position));
        const colors = i.type === 'vac' || i.type === 'lamp' ? ['#8a6a45', '#4a78a8'] : ['#c93c2c', '#3f4648'];
        ends.forEach((end, k) => {
          const post = posts[k];
          const out = left ? -1 : 1;
          const curve = new THREE.CatmullRomCurve3([end, end.clone().add(new THREE.Vector3(out * 1.6, 0.1, 0)), end.clone().lerp(post, 0.5).setY(0.5 + k * 0.3), post.clone().add(new THREE.Vector3(-out * 1.4, 0, 0)), post], false, 'catmullrom', 0.5);
          const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.75 * MM, 10), new THREE.MeshStandardMaterial({ color: colors[k], roughness: 0.42 }));
          cable.castShadow = true;
          this.table.add(cable);
        });

        if (this.options.names) {
          const tag = label([silkText(parts.find((p) => p.id === i.id), i.id).join(' ')], 1.2);
          tag.position.set(-6, remote.height + 2, 0);
          group.add(tag);
        }
      }
    }
  }

  private syncSolder(l: Layout): void {
    const { board, parts } = this.store.doc;
    const text = JSON.stringify([board.joints, board.amount, board.alloy, board.kind, board.thickness, l.items.map((i) => [i.id, i.x, i.y, i.rot]), l.jumpers.length]);

    if (text === this.soldered) {
      return;
    }

    this.soldered = text;
    this.solder.children.slice().forEach((o) => {
      this.solder.remove(o);
      release(o);
    });
    const t = board.thickness * MM;
    const groups = new Map<JointState, { x: number; y: number; id: string; pin: number }[]>();
    const shiny = { color: board.alloy === 'snpb' ? '#d9dcdb' : '#c3c6c2', metalness: 0.92, roughness: board.alloy === 'snpb' ? 0.16 : 0.36 };

    for (const i of l.items) {
      for (const p of i.pads) {
        const state = (p.pin >= 0 && board.joints[jointKey(i.id, p.pin)]) || 'ok';
        const list = groups.get(state) ?? [];
        list.push({ x: p.x, y: p.y, id: i.id, pin: p.pin });
        groups.set(state, list);

        if (state === 'bridge') {
          const part = parts.find((q) => q.id === i.id);
          const other = part ? i.pads.find((q) => q.pin === neighbour(part, p.pin)) : undefined;

          if (other) {
            const blob = new THREE.Mesh(new THREE.CapsuleGeometry(PAD * 0.8, 1, 8, 16).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial(shiny));
            blob.scale.y = 0.62;
            blob.rotation.y = -Math.atan2(other.y - p.y, other.x - p.x);
            blob.position.set((p.x + other.x) / 2, -t - 0.08, (p.y + other.y) / 2);
            blob.castShadow = true;
            this.solder.add(blob);
          }
        }
      }
    }

    const m = new THREE.Matrix4();

    for (const [state, list] of groups) {
      const material = new THREE.MeshStandardMaterial(state === 'cold' ? { color: '#a3a6a2', metalness: 0.45, roughness: 0.78 } : shiny);

      // Plated holes let the solder climb to the other side; a single-sided board has it only underneath.
      for (const side of board.kind === 'fr4' ? [1, 0] : [1]) {
        const g = jointShape(state, board.amount, side === 1 ? 1 : 0.4);
        // A missing joint keeps an invisible target, or there would be nothing to click to fix it.
        const mesh = new THREE.InstancedMesh(g ?? new THREE.CylinderGeometry(PAD, PAD, 0.3, 12), g ? material : new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }), list.length);
        list.forEach((p, k) => {
          m.makeRotationY((p.x * 1.7 + p.y * 2.3) % 6.28);

          if (side === 1) {
            m.premultiply(new THREE.Matrix4().makeRotationX(Math.PI));
          }

          m.setPosition(p.x, side === 1 ? -t : 0, p.y);
          mesh.setMatrixAt(k, m);
        });
        mesh.castShadow = !!g;
        mesh.receiveShadow = true;
        mesh.userData.joints = list;
        this.solder.add(mesh);
      }
    }
  }

  private syncFlow(l: Layout): void {
    const pieces = l.traces.flatMap((t) => t.points.slice(1).map((p, k) => ({ net: t.net, layer: t.layer, a: t.points[k], b: p })));

    if (this.flow) {
      this.root.remove(this.flow);
      release(this.flow);
    }

    this.flow = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.02, this.store.doc.board.trace * MM * 1.15), new THREE.MeshBasicMaterial(), Math.max(pieces.length, 1));
    this.flow.count = pieces.length;
    this.flow.frustumCulled = false;
    this.flow.raycast = () => undefined;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const t = this.store.doc.board.thickness * MM;
    pieces.forEach((p, k) => {
      const [dx, dy] = [p.b[0] - p.a[0], p.b[1] - p.a[1]];
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(dy, dx));
      m.compose(new THREE.Vector3((p.a[0] + p.b[0]) / 2, p.layer === 0 ? 0.012 : -t - 0.012, (p.a[1] + p.b[1]) / 2), q, new THREE.Vector3(Math.hypot(dx, dy) + 0.1, 1, 1));
      this.flow!.setMatrixAt(k, m);
      this.flow!.setColorAt(k, new THREE.Color('#ffffff'));
    });
    this.flowNets = pieces.map((p) => p.net);
    this.root.add(this.flow);
  }

  private press: { x: number; y: number; id: string; joint: { id: string; pin: number } | null; button: string; from: THREE.Vector3 | null; moved: boolean; to: [number, number] | null } | null = null;

  private hit(e: PointerEvent): { id: string; joint: { id: string; pin: number } | null } {
    const found = this.stage.pick(e, [this.root, this.table]).find((f) => f.object !== this.halo && f.object !== this.spot);

    if (!found) {
      return { id: '', joint: null };
    }

    const joints = found.object.userData.joints as { id: string; pin: number }[] | undefined;

    if (joints) {
      const j = joints[found.instanceId!];

      return { id: j.id, joint: j.pin >= 0 ? j : null };
    }

    for (let o: THREE.Object3D | null = found.object; o; o = o.parent) {
      if (o.userData.id) {
        return { id: String(o.userData.id), joint: null };
      }
    }

    return { id: '', joint: null };
  }

  /** Point of the component side under the mouse, in board coordinates. */
  private ground(e: PointerEvent): THREE.Vector3 | null {
    const c = this.stage.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - c.left) / c.width) * 2 - 1, 1 - ((e.clientY - c.top) / c.height) * 2), this.stage.camera);

    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -LIFT), new THREE.Vector3());
  }

  private down = (e: PointerEvent): void => {
    if (e.button !== 0) {
      return;
    }

    const { id, joint } = this.hit(e);
    const type = this.store.doc.parts.find((p) => p.id === id)?.type;
    const onBoard = this.models.has(id) && !this.upside && !joint && id !== SUPPLY_ID && this.board.layout?.items.some((i) => i.id === id);
    this.press = { x: e.clientX, y: e.clientY, id, joint, button: type === 'button' ? id : '', from: onBoard ? this.ground(e) : null, moved: false, to: null };

    if (onBoard) {
      this.stage.controls.enabled = false;
    }

    if (type === 'button') {
      this.stage.controls.enabled = false;
      this.view()?.setProp(id, 'closed', true, true);
    }
  };

  private move = (e: PointerEvent): void => {
    const { press } = this;
    const item = press?.from ? this.board.layout?.items.find((i) => i.id === press.id) : undefined;
    const at = item ? this.ground(e) : null;

    if (!press || !item || !at || (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5)) {
      return;
    }

    press.moved = true;
    press.to = [Math.round(item.x + at.x - press.from!.x), Math.round(item.y + at.z - press.from!.z)];
    const group = this.models.get(press.id)?.model.group;
    group?.position.set(press.to[0], 0.6, press.to[1]);
    this.showSpot(item, press.to);
  };

  private showSpot(item: Item, [x, y]: [number, number]): void {
    const [a, b, c, d] = item.foot.body;
    const [p, q] = [turned(a, b, item.rot), turned(c, d, item.rot)];
    this.spot.visible = true;
    this.spot.position.set(x + (p[0] + q[0]) / 2, 0.03, y + (p[1] + q[1]) / 2);
    this.spot.scale.set(Math.abs(q[0] - p[0]) + 0.3, 1, Math.abs(q[1] - p[1]) + 0.3);
  }

  private up = (e: PointerEvent): void => {
    const { press } = this;
    this.press = null;
    this.stage.controls.enabled = true;
    this.spot.visible = false;

    if (!press) {
      return;
    }

    if (press.button) {
      this.view()?.setProp(press.button, 'closed', false, true);
    }

    if (press.moved && press.to) {
      this.place(press.id, press.to);
    } else if (press.button) {
      this.store.select([press.button]);
    } else if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) {
      if (press.joint) {
        this.store.select([press.joint.id]);
        this.onJoint(press.joint.id, press.joint.pin);
      } else if (press.id && press.id !== SUPPLY_ID) {
        this.view()?.click(press.id);
      } else {
        this.store.select([]);
      }
    }
  };

  place(id: string, to: [number, number], turn = 0): void {
    const item = this.board.layout?.items.find((i) => i.id === id);
    const { doc } = this.store;

    if (item && id !== SUPPLY_ID) {
      this.models.get(id)?.model.group.position.set(to[0], 0, to[1]);
      this.store.commit({ ...doc, board: { ...doc.board, place: { ...doc.board.place, [id]: { x: to[0], y: to[1], rot: (item.rot + turn) & 3 } } } });
    }
  }

  turn(): void {
    const id = [...this.store.selection][0];
    const item = this.board.layout?.items.find((i) => i.id === id);

    if (item) {
      this.place(id, [item.x, item.y], 1);
    }
  }

  private wasNamed = false;

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    const l = this.board.layout;
    const now = performance.now() / 1000;
    this.flip.visible = !!l;
    this.table.visible = !!l && this.angle < 0.02;

    if (l) {
      if (!this.press?.moved) {
        if (this.wasNamed !== this.options.names) {
          this.wasNamed = this.options.names;
          this.wired = '';
        }

        this.syncPlate(l);
        this.syncParts(l);
        this.syncRemotes(l);
        this.syncSolder(l);
      }

      if (this.known !== l) {
        this.known = l;
        this.syncFlow(l);
      }

      if (!this.framed) {
        this.framed = true;
        this.fit();
      }

      const goal = this.upside ? Math.PI : 0;
      this.angle += (goal - this.angle) * 0.16;

      if (Math.abs(goal - this.angle) < 0.004) {
        this.angle = goal;
      }

      this.flip.rotation.x = this.angle;
      // Clear of the table while it turns and with the parts hanging down.
      this.flip.position.y = LIFT + Math.sin(this.angle) * ((l.edge[3] - l.edge[1]) / 2) + (1 - Math.cos(this.angle)) * 0.5 * Math.max(this.tallest + 0.6 - LIFT, 0);
      const view = this.view();
      const byId = new Map(this.store.doc.parts.map((p): [string, Part] => [p.id, p]));
      this.models.forEach((m, id) => {
        const p = byId.get(id);
        m.model.update(p ? view?.live(p) ?? null : null, now);
      });
      this.remotes.forEach((m, id) => {
        const p = byId.get(id);
        m.model.update(p ? view?.live(p) ?? null : null, now);
      });
      this.flow!.visible = this.options.flow;

      if (this.options.flow && this.sim.frame) {
        const f = this.sim.frame;
        this.range += (f.voltages.reduce((n, v) => Math.max(n, Math.abs(v)), 0.1) - this.range) * 0.1;
        const c = new THREE.Color();
        this.flowNets.forEach((n, k) => this.flow!.setColorAt(k, c.set(voltageColor(this.net(n), this.range))));
        this.flow!.instanceColor!.needsUpdate = true;
      }

      const picked = l.items.find((i) => this.store.selection.has(i.id));
      this.halo.visible = !!picked && !this.press?.moved;

      if (picked) {
        const [a, b, c, d] = picked.foot.body;
        const [x, y] = turned((a + c) / 2, (b + d) / 2, picked.rot);
        this.halo.position.set(picked.x + x, this.upside ? -this.store.doc.board.thickness * MM - 0.06 : 0.06, picked.y + y);
        this.halo.scale.setScalar(Math.max(Math.hypot(c - a, d - b) / 2, 0.9) + 0.35);
      }
    }

    this.stage.render();
  };

  async glb(): Promise<Blob> {
    for (let k = 0; k < 100 && !this.board.layout; k += 1) {
      await new Promise((done) => window.setTimeout(done, 100));
    }

    const hidden = [this.halo, this.spot, this.flow!].map((o): [THREE.Object3D, boolean] => [o, o.visible]);
    hidden.forEach(([o]) => {
      o.visible = false;
    });

    try {
      return await baked(this.flip, () => toGlb(this.flip));
    } finally {
      hidden.forEach(([o, on]) => {
        o.visible = on;
      });
    }
  }
}

function terminalModel(thickness: number): Model {
  const b = new Builder();
  buildTerminal(b, -(thickness + 1.3) * MM, b.mat('#d2d5d3', { metalness: 0.85, roughness: 0.28 }));

  return alive(b, () => undefined, 10 * MM, 0);
}
