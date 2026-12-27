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

function jointShape(state: JointState, amount: number, scale: number): THREE.BufferGeometry | null {
  if (state === 'open') {
    return null;
  }

  const wire = 0.3 * MM;
  const tall = (state === 'excess' ? 1.9 : state === 'little' ? 0.45 : state === 'cold' ? 1.05 : 1.2) * MM * scale * (0.6 + 0.4 * amount);
  const wide = state === 'little' ? PAD * 0.72 : PAD * (state === 'excess' ? 1.12 : 1) * Math.min(0.88 + 0.12 * amount, 1.08);
  // Good solder climbs in a hollow curve; too much makes a ball.
  const power = state === 'excess' ? 0.42 : state === 'cold' ? 0.7 : 2.3 - 1.1 * (amount - 1);
  const points = Array.from({ length: 13 }, (_, index) => {
    const angle = index / 12;

    return new THREE.Vector2(state === 'excess' ? Math.max(wide * Math.sqrt(Math.max(1 - (angle * 1.02 - 0.12) ** 2, 0)), 0.001) : wire + (wide - wire) * (1 - angle) ** Math.max(power, 0.5), angle * tall);
  });
  points.push(new THREE.Vector2(0.001, tall));
  const geometry = new THREE.LatheGeometry(points, state === 'cold' ? 14 : 24);

  if (state === 'cold') {
    const at = geometry.attributes.position;

    for (let index = 0; index < at.count; index += 1) {
      const [x, y, z] = [at.getX(index), at.getY(index), at.getZ(index)];
      const bump = 1 + 0.16 * Math.sin(Math.atan2(z, x) * 5 + y * 30) + 0.09 * Math.sin(Math.atan2(z, x) * 3 - y * 47);
      at.setXYZ(index, x * bump, y * (1 + 0.12 * Math.sin(x * 40 + z * 31)), z * bump);
    }

    geometry.computeVertexNormals();
  }

  return geometry;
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
    this.stage = createStage(el, { background: '#c8c8c8', center: [0, 0], span: 60, sky: 0.7, reflections: 0.5 });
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

  fit(id = ''): void {
    const layout = this.board.layout;

    if (!layout) {
      this.framed = false;

      return;
    }

    const item = layout.items.find((otherItem) => otherItem.id === id);
    const [left, top, right, bottom] = layout.edge;
    const [cx, cz] = [(left + right) / 2, (top + bottom) / 2];
    const aspect = Math.max(this.stage.camera.aspect, 0.5);
    const size = item ? 11 : Math.max(((right - left) * 1.25) / aspect, (bottom - top) * 1.6, 14) * 1.02;
    const [x, z] = item ? [item.x, this.upside ? 2 * cz - item.y : item.y] : [cx, cz];
    this.stage.controls.target.set(x, LIFT, z);
    this.stage.camera.position.set(x + size * 0.12, LIFT + size * 0.85, z + size * 0.72);
    this.stage.controls.update();
  }

  private net(node: number): number {
    return node === VCC ? this.store.doc.logicVoltage : node === GND ? 0 : (this.sim.frame?.voltages[node] ?? 0);
  }

  private syncPlate(layout: Layout): void {
    const { board, name, parts } = this.store.doc;
    const values = parts.map((part) => silkText(part, part.id).join(' ')).join('|');
    const text = JSON.stringify([board.kind, board.color, board.finish, board.trace, board.thickness, board.corner, board.silk, board.pour, name, values]);

    if (this.known === layout && this.drawn === text) {
      return;
    }

    this.drawn = text;
    this.plate.children.slice().forEach((object) => {
      this.plate.remove(object);
      release(object);
    });
    const [x0, y0, x1, y1] = layout.edge;
    const radius = Math.max(board.corner * MM, 0.01);
    const shape = new THREE.Shape();
    shape.absarc(x1 - radius, -(y0 + radius), radius, 0, Math.PI / 2);
    shape.absarc(x0 + radius, -(y0 + radius), radius, Math.PI / 2, Math.PI);
    shape.absarc(x0 + radius, -(y1 - radius), radius, Math.PI, Math.PI * 1.5);
    shape.absarc(x1 - radius, -(y1 - radius), radius, Math.PI * 1.5, Math.PI * 2);
    shape.closePath();
    layout.holes.forEach((hole) => {
      const path = new THREE.Path();
      path.absarc(hole.x, -hole.y, 1.6 * MM, 0, Math.PI * 2);
      shape.holes.push(path);
    });
    const thickness = board.thickness * MM;
    const core = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: thickness - 0.02, bevelEnabled: false, curveSegments: 12 }).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: SUBSTRATE[board.kind], roughness: 0.75 }));
    core.position.y = -thickness + 0.01;
    core.castShadow = true;
    this.plate.add(core);
    const byId = new Map(parts.map((part) => [part.id, part]));

    for (const side of [0, 1] as const) {
      const geometry = new THREE.ShapeGeometry(shape, 12);
      const at = geometry.attributes.position;
      const uv = geometry.attributes.uv;

      for (let index = 0; index < at.count; index += 1) {
        uv.setXY(index, (at.getX(index) - x0) / (x1 - x0), 1 - (-at.getY(index) - y0) / (y1 - y0));
      }

      geometry.rotateX(-Math.PI / 2);
      const art = faceArt(layout, board, side, byId, name);
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: art.color, roughnessMap: art.surface, metalnessMap: art.surface, bumpMap: art.bump, bumpScale: 1.2, roughness: 1, metalness: 1, side: side === 0 ? THREE.FrontSide : THREE.BackSide }));
      mesh.position.y = side === 0 ? 0 : -thickness;
      mesh.receiveShadow = true;
      this.plate.add(mesh);
    }

    const brass = new THREE.MeshStandardMaterial({ color: '#cfa650', metalness: 0.85, roughness: 0.3 });
    const steel = new THREE.MeshStandardMaterial({ color: '#cfd2d0', metalness: 0.85, roughness: 0.3 });
    layout.holes.forEach((hole) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(2.7 * MM, 2.7 * MM, LIFT - thickness, 6), brass);
      post.position.set(hole.x, -thickness - (LIFT - thickness) / 2, hole.y);
      const head = new THREE.Mesh(new THREE.CylinderGeometry(2.5 * MM, 2.8 * MM, 1.7 * MM, 24), steel);
      head.position.set(hole.x, 0.85 * MM, hole.y);
      const slot = new THREE.Mesh(new THREE.BoxGeometry(3.6 * MM, 0.1 * MM, 0.6 * MM), new THREE.MeshStandardMaterial({ color: '#6d7472', roughness: 0.6 }));
      slot.position.set(hole.x, 1.72 * MM, hole.y);
      slot.rotation.y = hole.x * 0.7;
      [post, head, slot].forEach((mesh) => {
        mesh.castShadow = true;
        this.plate.add(mesh);
      });
    });

    // Links that did not fit in copper: insulated wire over the parts.
    layout.jumpers.forEach((jumper, index) => {
      const long = Math.hypot(jumper.x2 - jumper.x1, jumper.y2 - jumper.y1);
      const up = 1.2 + Math.min(long * 0.12, 2.5) + (index % 3) * 0.3;
      const curve = new THREE.CatmullRomCurve3([[jumper.x1, 0, jumper.y1], [jumper.x1, up * 0.7, jumper.y1], [(jumper.x1 + jumper.x2) / 2, up, (jumper.y1 + jumper.y2) / 2 + 0.4], [jumper.x2, up * 0.7, jumper.y2], [jumper.x2, 0, jumper.y2]].map((point) => new THREE.Vector3(...(point as [number, number, number]))), false, 'catmullrom', 0.4);
      const wire = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.5 * MM, 8), new THREE.MeshStandardMaterial({ color: ['#e0b13a', '#3f8fc4', '#c2512f', '#5da35a'][index % 4], roughness: 0.45 }));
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

  private syncParts(layout: Layout): void {
    const { board, parts } = this.store.doc;
    const byId = new Map(parts.map((part) => [part.id, part]));
    const present = new Set<string>();
    this.tallest = 3;

    for (const item of layout.items) {
      const part = byId.get(item.id);

      if (!part && item.id !== SUPPLY_ID) {
        continue;
      }

      present.add(item.id);
      const text = JSON.stringify([item.x, item.y, item.rot, item.foot, board.thickness, item.foot.remote ? 0 : part?.props, this.options.names]);
      let shown = this.models.get(item.id);

      if (shown?.text !== text) {
        if (shown) {
          this.root.remove(shown.model.group);
          release(shown.model.group);
        }

        const model = part && !item.foot.remote ? buildPackage(part, item.foot, board.thickness) : terminalModel(board.thickness);
        model.group.position.set(item.x, 0, item.y);
        model.group.rotation.y = (-item.rot * Math.PI) / 2;
        model.group.userData.id = item.id;

        if (this.options.names) {
          const tag = label([silkText(part, item.id).join(' ')], 0.8);
          tag.position.set((item.foot.body[0] + item.foot.body[2]) / 2, model.height + 0.7, 0);
          model.group.add(tag);
        }

        this.root.add(model.group);
        shown = { model, text };
        this.models.set(item.id, shown);
      }

      shown.model.group.visible = !this.options.bare;
      this.tallest = Math.max(this.tallest, shown.model.height);
    }

    for (const [id, shown] of this.models) {
      if (!present.has(id)) {
        this.root.remove(shown.model.group);
        release(shown.model.group);
        this.models.delete(id);
      }
    }
  }

  private syncRemotes(layout: Layout): void {
    const { parts, logicVoltage } = this.store.doc;
    const wanted = layout.items.filter((item) => item.foot.remote);
    const text = JSON.stringify([layout.edge, wanted.map((item) => [item.id, item.x, item.y, item.rot, parts.find((part) => part.id === item.id)?.props]), logicVoltage]);

    if (text === this.wired) {
      return;
    }

    this.wired = text;
    this.table.children.slice().forEach((object) => {
      this.table.remove(object);
      release(object);
    });
    this.remotes.clear();
    const mid = (layout.edge[0] + layout.edge[2]) / 2;

    for (const left of [true, false]) {
      const list = wanted.filter((item) => item.x < mid === left).sort((minX, right) => minX.y - right.y);
      const built = list.map((item) => ({ i: item, remote: buildRemote(parts.find((part) => part.id === item.id) ?? null, logicVoltage) }));
      const total = built.reduce((sum, model) => sum + model.remote.depth + 2, -2);
      let z = list.length > 0 ? list.reduce((sum, item) => sum + item.y, 0) / list.length - total / 2 : 0;

      for (const { i: item, remote } of built) {
        const x = left ? layout.edge[0] - 9 : layout.edge[2] + 9;
        const at = z + remote.depth / 2;
        z += remote.depth + 2;
        const { group } = remote;
        group.position.set(x, 0, at);

        // Mirrored on the right, so that the connections always face the board.
        if (!left) {
          group.rotation.y = Math.PI;
        }

        group.userData.id = item.id;
        this.table.add(group);
        this.remotes.set(item.id, { model: remote, remote, text: '' });
        const ends = item.foot.pads.map((pad): THREE.Vector3 => {
          const [ax, ay] = turned(-1.6, pad.y, item.rot);

          return new THREE.Vector3(item.x + ax, LIFT + 2.8 * MM, item.y + ay);
        });
        const posts = remote.posts.map((post) => new THREE.Vector3(...post).applyAxisAngle(new THREE.Vector3(0, 1, 0), left ? 0 : Math.PI).add(group.position));
        const colors = item.type === 'vac' || item.type === 'lamp' ? ['#8a6a45', '#4a78a8'] : ['#c93c2c', '#3f4648'];
        ends.forEach((end, index) => {
          const post = posts[index];
          const out = left ? -1 : 1;
          const curve = new THREE.CatmullRomCurve3([end, end.clone().add(new THREE.Vector3(out * 1.6, 0.1, 0)), end.clone().lerp(post, 0.5).setY(0.5 + index * 0.3), post.clone().add(new THREE.Vector3(-out * 1.4, 0, 0)), post], false, 'catmullrom', 0.5);
          const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.75 * MM, 10), new THREE.MeshStandardMaterial({ color: colors[index], roughness: 0.42 }));
          cable.castShadow = true;
          this.table.add(cable);
        });

        if (this.options.names) {
          const tag = label([silkText(parts.find((part) => part.id === item.id), item.id).join(' ')], 1.2);
          tag.position.set(-6, remote.height + 2, 0);
          group.add(tag);
        }
      }
    }
  }

  private syncSolder(layout: Layout): void {
    const { board, parts } = this.store.doc;
    const text = JSON.stringify([board.joints, board.amount, board.alloy, board.kind, board.thickness, layout.items.map((item) => [item.id, item.x, item.y, item.rot]), layout.jumpers.length]);

    if (text === this.soldered) {
      return;
    }

    this.soldered = text;
    this.solder.children.slice().forEach((object) => {
      this.solder.remove(object);
      release(object);
    });
    const thickness = board.thickness * MM;
    const groups = new Map<JointState, { x: number; y: number; id: string; pin: number }[]>();
    const shiny = { color: board.alloy === 'snpb' ? '#d9dcdb' : '#c3c6c2', metalness: 0.92, roughness: board.alloy === 'snpb' ? 0.16 : 0.36 };

    for (const item of layout.items) {
      for (const otherPad of item.pads) {
        const state = (otherPad.pin >= 0 && board.joints[jointKey(item.id, otherPad.pin)]) || 'ok';
        const list = groups.get(state) ?? [];
        list.push({ x: otherPad.x, y: otherPad.y, id: item.id, pin: otherPad.pin });
        groups.set(state, list);

        if (state === 'bridge') {
          const part = parts.find((otherPart) => otherPart.id === item.id);
          const other = part ? item.pads.find((pad) => pad.pin === neighbour(part, otherPad.pin)) : undefined;

          if (other) {
            const blob = new THREE.Mesh(new THREE.CapsuleGeometry(PAD * 0.8, 1, 8, 16).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial(shiny));
            blob.scale.y = 0.62;
            blob.rotation.y = -Math.atan2(other.y - otherPad.y, other.x - otherPad.x);
            blob.position.set((otherPad.x + other.x) / 2, -thickness - 0.08, (otherPad.y + other.y) / 2);
            blob.castShadow = true;
            this.solder.add(blob);
          }
        }
      }
    }

    const matrix = new THREE.Matrix4();

    for (const [state, list] of groups) {
      const material = new THREE.MeshStandardMaterial(state === 'cold' ? { color: '#a3a6a2', metalness: 0.45, roughness: 0.78 } : shiny);

      // Plated holes let the solder climb to the other side; a single-sided board has it only underneath.
      for (const side of board.kind === 'fr4' ? [1, 0] : [1]) {
        const geometry = jointShape(state, board.amount, side === 1 ? 1 : 0.4);
        // A missing joint keeps an invisible target, or there would be nothing to click to fix it.
        const mesh = new THREE.InstancedMesh(geometry ?? new THREE.CylinderGeometry(PAD, PAD, 0.3, 12), geometry ? material : new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }), list.length);
        list.forEach((point, index) => {
          matrix.makeRotationY((point.x * 1.7 + point.y * 2.3) % 6.28);

          if (side === 1) {
            matrix.premultiply(new THREE.Matrix4().makeRotationX(Math.PI));
          }

          matrix.setPosition(point.x, side === 1 ? -thickness : 0, point.y);
          mesh.setMatrixAt(index, matrix);
        });
        mesh.castShadow = Boolean(geometry);
        mesh.receiveShadow = true;
        mesh.userData.joints = list;
        this.solder.add(mesh);
      }
    }
  }

  private syncFlow(layout: Layout): void {
    const pieces = layout.traces.flatMap((trace) => trace.points.slice(1).map((point, index) => ({ net: trace.net, layer: trace.layer, a: trace.points[index], b: point })));

    if (this.flow) {
      this.root.remove(this.flow);
      release(this.flow);
    }

    this.flow = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.02, this.store.doc.board.trace * MM * 1.15), new THREE.MeshBasicMaterial(), Math.max(pieces.length, 1));
    this.flow.count = pieces.length;
    this.flow.frustumCulled = false;
    this.flow.raycast = () => undefined;
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const thickness = this.store.doc.board.thickness * MM;
    pieces.forEach((piece, index) => {
      const [dx, dy] = [piece.b[0] - piece.a[0], piece.b[1] - piece.a[1]];
      quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(dy, dx));
      matrix.compose(new THREE.Vector3((piece.a[0] + piece.b[0]) / 2, piece.layer === 0 ? 0.012 : -thickness - 0.012, (piece.a[1] + piece.b[1]) / 2), quaternion, new THREE.Vector3(Math.hypot(dx, dy) + 0.1, 1, 1));
      this.flow!.setMatrixAt(index, matrix);
      this.flow!.setColorAt(index, new THREE.Color('#ffffff'));
    });
    this.flowNets = pieces.map((piece) => piece.net);
    this.root.add(this.flow);
  }

  private press: { x: number; y: number; id: string; joint: { id: string; pin: number } | null; button: string; from: THREE.Vector3 | null; moved: boolean; to: [number, number] | null } | null = null;

  private hit(event: PointerEvent): { id: string; joint: { id: string; pin: number } | null } {
    const found = this.stage.pick(event, [this.root, this.table]).find((hit) => hit.object !== this.halo && hit.object !== this.spot);

    if (!found) {
      return { id: '', joint: null };
    }

    const joints = found.object.userData.joints as { id: string; pin: number }[] | undefined;

    if (joints) {
      const joint = joints[found.instanceId!];

      return { id: joint.id, joint: joint.pin >= 0 ? joint : null };
    }

    for (let object: THREE.Object3D | null = found.object; object; object = object.parent) {
      if (object.userData.id) {
        return { id: String(object.userData.id), joint: null };
      }
    }

    return { id: '', joint: null };
  }

  private ground(event: PointerEvent): THREE.Vector3 | null {
    const bounds = this.stage.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((event.clientX - bounds.left) / bounds.width) * 2 - 1, 1 - ((event.clientY - bounds.top) / bounds.height) * 2), this.stage.camera);

    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -LIFT), new THREE.Vector3());
  }

  private down = (event: PointerEvent): void => {
    if (event.button !== 0) {
      return;
    }

    const { id, joint } = this.hit(event);
    const type = this.store.doc.parts.find((part) => part.id === id)?.type;
    const onBoard = this.models.has(id) && !this.upside && !joint && id !== SUPPLY_ID && this.board.layout?.items.some((item) => item.id === id);
    this.press = { x: event.clientX, y: event.clientY, id, joint, button: type === 'button' ? id : '', from: onBoard ? this.ground(event) : null, moved: false, to: null };

    if (onBoard) {
      this.stage.controls.enabled = false;
    }

    if (type === 'button') {
      this.stage.controls.enabled = false;
      this.view()?.setProp(id, 'closed', true, true);
    }
  };

  private move = (event: PointerEvent): void => {
    const { press } = this;
    const item = press?.from ? this.board.layout?.items.find((otherItem) => otherItem.id === press.id) : undefined;
    const at = item ? this.ground(event) : null;

    if (!press || !item || !at || (!press.moved && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5)) {
      return;
    }

    press.moved = true;
    press.to = [Math.round(item.x + at.x - press.from!.x), Math.round(item.y + at.z - press.from!.z)];
    const group = this.models.get(press.id)?.model.group;
    group?.position.set(press.to[0], 0.6, press.to[1]);
    this.showSpot(item, press.to);
  };

  private showSpot(item: Item, [x, y]: [number, number]): void {
    const [left, top, right, bottom] = item.foot.body;
    const [near, far] = [turned(left, top, item.rot), turned(right, bottom, item.rot)];
    this.spot.visible = true;
    this.spot.position.set(x + (near[0] + far[0]) / 2, 0.03, y + (near[1] + far[1]) / 2);
    this.spot.scale.set(Math.abs(far[0] - near[0]) + 0.3, 1, Math.abs(far[1] - near[1]) + 0.3);
  }

  private up = (event: PointerEvent): void => {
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
    } else if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5) {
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
    const item = this.board.layout?.items.find((otherItem) => otherItem.id === id);
    const { doc } = this.store;

    if (item && id !== SUPPLY_ID) {
      this.models.get(id)?.model.group.position.set(to[0], 0, to[1]);
      this.store.commit({ ...doc, board: { ...doc.board, place: { ...doc.board.place, [id]: { x: to[0], y: to[1], rot: (item.rot + turn) & 3 } } } });
    }
  }

  turn(): void {
    const id = [...this.store.selection][0];
    const item = this.board.layout?.items.find((otherItem) => otherItem.id === id);

    if (item) {
      this.place(id, [item.x, item.y], 1);
    }
  }

  private wasNamed = false;

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    const layout = this.board.layout;
    const now = performance.now() / 1000;
    this.flip.visible = Boolean(layout);
    this.table.visible = Boolean(layout) && this.angle < 0.02;

    if (layout) {
      if (!this.press?.moved) {
        if (this.wasNamed !== this.options.names) {
          this.wasNamed = this.options.names;
          this.wired = '';
        }

        this.syncPlate(layout);
        this.syncParts(layout);
        this.syncRemotes(layout);
        this.syncSolder(layout);
      }

      if (this.known !== layout) {
        this.known = layout;
        this.syncFlow(layout);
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
      this.flip.position.y = LIFT + Math.sin(this.angle) * ((layout.edge[3] - layout.edge[1]) / 2) + (1 - Math.cos(this.angle)) * 0.5 * Math.max(this.tallest + 0.6 - LIFT, 0);
      const view = this.view();
      const byId = new Map(this.store.doc.parts.map((part): [string, Part] => [part.id, part]));
      this.models.forEach((shown, id) => {
        const part = byId.get(id);
        shown.model.update(part ? view?.live(part) ?? null : null, now);
      });
      this.remotes.forEach((remote, id) => {
        const part = byId.get(id);
        remote.model.update(part ? view?.live(part) ?? null : null, now);
      });
      this.flow!.visible = this.options.flow;

      if (this.options.flow && this.sim.frame) {
        const frame = this.sim.frame;
        this.range += (frame.voltages.reduce((total, value) => Math.max(total, Math.abs(value)), 0.1) - this.range) * 0.1;
        const color = new THREE.Color();
        this.flowNets.forEach((flowNet, index) => this.flow!.setColorAt(index, color.set(voltageColor(this.net(flowNet), this.range))));
        this.flow!.instanceColor!.needsUpdate = true;
      }

      const picked = layout.items.find((item) => this.store.selection.has(item.id));
      this.halo.visible = Boolean(picked) && !this.press?.moved;

      if (picked) {
        const [left, top, right, bottom] = picked.foot.body;
        const [x, y] = turned((left + right) / 2, (top + bottom) / 2, picked.rot);
        this.halo.position.set(picked.x + x, this.upside ? -this.store.doc.board.thickness * MM - 0.06 : 0.06, picked.y + y);
        this.halo.scale.setScalar(Math.max(Math.hypot(right - left, bottom - top) / 2, 0.9) + 0.35);
      }
    }

    this.stage.render();
  };

  async glb(): Promise<Blob> {
    for (let index = 0; index < 100 && !this.board.layout; index += 1) {
      await new Promise((done) => window.setTimeout(done, 100));
    }

    const hidden = [this.halo, this.spot, this.flow!].map((mesh): [THREE.Object3D, boolean] => [mesh, mesh.visible]);
    hidden.forEach(([object]) => {
      object.visible = false;
    });

    try {
      return await baked(this.flip, () => toGlb(this.flip));
    } finally {
      hidden.forEach(([object, on]) => {
        object.visible = on;
      });
    }
  }
}

function terminalModel(thickness: number): Model {
  const builder = new Builder();
  buildTerminal(builder, -(thickness + 1.3) * MM, builder.mat('#d2d5d3', { metalness: 0.85, roughness: 0.28 }));

  return alive(builder, () => undefined, 10 * MM, 0);
}
