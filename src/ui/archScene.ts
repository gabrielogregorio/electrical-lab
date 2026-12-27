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

const METRES_PER_CM = 0.01;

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
  quad(corners: [number, number, number][], uv: [number, number][]): void {
    [0, 1, 2, 0, 2, 3].forEach((corner) => {
      this.at.push(...corners[corner]);
      this.uv.push(...uv[corner]);
    });
  }

  get empty(): boolean {
    return this.at.length === 0;
  }

  mesh(material: THREE.Material): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.at, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;

    return mesh;
  }
}

const boxBetween = (rect: Rect, low: number, high: number, material: THREE.Material): THREE.Mesh => {
  const geometry = new THREE.BoxGeometry((rect[2] - rect[0]) * METRES_PER_CM, (high - low) * METRES_PER_CM, (rect[3] - rect[1]) * METRES_PER_CM);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(((rect[0] + rect[2]) / 2) * METRES_PER_CM, ((low + high) / 2) * METRES_PER_CM, ((rect[1] + rect[3]) / 2) * METRES_PER_CM);
  const [at, normal, uv] = [geometry.attributes.position, geometry.attributes.normal, geometry.attributes.uv];

  for (let index = 0; index < at.count; index += 1) {
    const [x, y, z] = [at.getX(index) + mesh.position.x, at.getY(index) + mesh.position.y, at.getZ(index) + mesh.position.z];
    uv.setXY(index, Math.abs(normal.getX(index)) > 0.5 ? z : x, Math.abs(normal.getY(index)) > 0.5 ? z : y);
  }

  mesh.castShadow = true;
  mesh.receiveShadow = true;

  return mesh;
};

function roofMesh(faces: Vertex[][], base: number, material: THREE.Material): THREE.Mesh {
  const thick = 9;
  const at: number[] = [];
  const uv: number[] = [];
  const tri = (firstVertex: Vertex, secondVertex: Vertex, otherVertex: Vertex, map: (vertex: Vertex) => [number, number]): void => {
    [firstVertex, secondVertex, otherVertex].forEach((vertex) => {
      at.push(vertex[0] * METRES_PER_CM, (base + vertex[2]) * METRES_PER_CM, vertex[1] * METRES_PER_CM);
      uv.push(...map(vertex));
    });
  };
  const edges = new Map<string, [Vertex, Vertex]>();
  const name = (vertex: Vertex): string => vertex.map((coordinate) => Math.round(coordinate)).join(',');

  for (const vertexes of faces) {
    const lift = vertexes.map(([x, y, height]): Vertex => [x, y, height + thick]);
    // Uphill direction on the plan: tiles run along it.
    const uphill = vertexes[1].map((value, index) => value - vertexes[0][index]);
    const sideways = vertexes[2].map((value, index) => value - vertexes[0][index]);
    const normal = [uphill[1] * sideways[2] - uphill[2] * sideways[1], uphill[2] * sideways[0] - uphill[0] * sideways[2], uphill[0] * sideways[1] - uphill[1] * sideways[0]];
    const flat = Math.hypot(normal[0], normal[1]) || 1;
    const sign = normal[2] > 0 ? -1 : 1;
    const up = [(normal[0] / flat) * sign, (normal[1] / flat) * sign];
    const stretch = Math.hypot(...normal) / Math.abs(normal[2] || 1);
    const map = (vertex: Vertex): [number, number] => [(vertex[0] * up[1] - vertex[1] * up[0]) * METRES_PER_CM, (vertex[0] * up[0] + vertex[1] * up[1]) * stretch * METRES_PER_CM];

    for (let index = 1; index + 1 < vertexes.length; index += 1) {
      tri(lift[0], lift[index + 1], lift[index], map);
      tri(vertexes[0], vertexes[index], vertexes[index + 1], map);
    }

    vertexes.forEach((otherVertex, index) => {
      const vertex = vertexes[(index + 1) % vertexes.length];
      const back = `${name(vertex)}|${name(otherVertex)}`;

      if (!edges.delete(back)) {
        edges.set(`${name(otherVertex)}|${name(vertex)}`, [otherVertex, vertex]);
      }
    });
  }

  for (const [vertex, otherVertex] of edges.values()) {
    const [pp, qq]: Vertex[] = [[vertex[0], vertex[1], vertex[2] + thick], [otherVertex[0], otherVertex[1], otherVertex[2] + thick]];
    const plain = (): [number, number] => [0.3, 0.3];
    tri(vertex, pp, qq, plain);
    tri(vertex, qq, otherVertex, plain);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  material.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(geometry, material);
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
  onSpot: (spot: Spot) => void = () => undefined;
  onPlace: (type: string, x: number, y: number, turn: number, floor: number) => void = () => undefined;
  onMove: (item: Item) => void = () => undefined;
  onMiss: () => void = () => undefined;

  constructor(el: HTMLElement, doc: HouseDoc) {
    this.doc = doc;
    const [left, top, right, bottom] = planBounds(doc).map((value) => value * METRES_PER_CM);
    this.center = [(left + right) / 2, (top + bottom) / 2];
    this.span = Math.max(right - left, bottom - top, this.tall * 1.2, 5);
    const { center, span } = this;
    this.stage = createStage(el, { background: '#c6dbe4', center, span, sky: 1.5, reflections: 0.3 });
    const { scene, sun, camera, controls } = this.stage;
    this.sky = scene.children.find((object): object is THREE.HemisphereLight => object instanceof THREE.HemisphereLight)!;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.normalBias = 0.04;
    sun.shadow.bias = -0.0004;
    sun.shadow.radius = 2.5;
    camera.far = span * 30;
    camera.updateProjectionMatrix();
    controls.maxDistance = span * 6;
    const lawn = new THREE.CircleGeometry(span * 9, 72).rotateX(-Math.PI / 2);
    const [at, uv] = [lawn.attributes.position, lawn.attributes.uv];

    for (let index = 0; index < at.count; index += 1) {
      uv.setXY(index, at.getX(index), at.getZ(index));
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
    return this.doc.floors.length * this.storey * METRES_PER_CM;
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
    const shell = [doc.walls, doc.openings, doc.devices, doc.settings, doc.floors, rooms, look.walls, look.floors, look.facade, look.frames, look.doors, look.roof, look.ground, view.open, view.doorsOpen, doc.items.filter((otherItem) => otherItem.type === 'stairs').map((otherItem) => itemRect(otherItem).join()).join()];
    const furniture = [doc.items, rooms, doc.settings, view.open, view.furniture];
    const same = (before: unknown[], after: unknown[]): boolean => before.length === after.length && before.every((value, index) => value === after[index]);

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
    const item = doc.items.find((otherItem) => otherItem.id === picked);
    this.outlineItem(item && view.furniture && this.visible(item.floor) ? item : null);
    this.setSun(sun);
  }

  private clear(group: THREE.Group): void {
    group.children.slice().forEach((otherObject) => {
      otherObject.traverse((object) => object instanceof THREE.Mesh && [object.material].flat().forEach((material) => this.lit.delete(material)));
      group.remove(otherObject);
      release(otherObject);
    });
  }

  private visible(floor: number): boolean {
    return this.view.open < 0 || floor <= this.view.open;
  }

  /** Marks a material as lit by the lamps of its room at night. */
  private lamp(material: THREE.Material, room: Room | null | undefined): void {
    if (room && material instanceof THREE.MeshStandardMaterial && material.emissive.getHex() === 0 && this.doc.devices.some((device) => (device.kind === 'light' || device.kind === 'sconce') && device.floor === room.floor && this.roomAt(device.kind === 'light' ? device.x : this.spotOf(device.wall, device.at, device.side)[0], device.kind === 'light' ? device.y : this.spotOf(device.wall, device.at, device.side)[1], device.floor) === room)) {
      material.emissive.copy(material.color).multiply(new THREE.Color('#ffe2b0'));
      material.emissiveMap = material.map;
      material.emissiveIntensity = 0;
      this.lit.add(material);
    }
  }

  private spotOf(wall: string, at: number, side: number): [number, number] {
    const target = this.doc.walls.find((otherWall) => otherWall.id === wall)!;

    return wallPoint(target, at, side * (target.thick / 2 + 8));
  }

  private roomAt(x: number, y: number, floor: number): Room | undefined {
    return this.rooms.find((room) => room.floor === floor && room.polygon.reduce((hit, [ax, ay], index, points) => {
      const [bx, by] = points[(index + points.length - 1) % points.length];

      return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !hit : hit;
    }, false));
  }

  private buildShell(): void {
    const { doc, rooms, view } = this;
    const { look } = doc;
    const ceiling = doc.settings.ceiling;
    const top = view.open < 0 ? doc.floors.length - 1 : view.open;
    const straight = square(doc);
    // Pushed back in depth, or the hidden sides of its blocks show through the paint as thin lines.
    const core = new THREE.MeshStandardMaterial({ color: '#d9d6cd', roughness: 0.95, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 });
    const frame = new THREE.MeshStandardMaterial({ color: look.frames, roughness: 0.5 });
    const door = surface({ kind: 'paint', color: look.doors });
    door.roughness = 0.6;
    const steel = new THREE.MeshStandardMaterial({ color: '#b8bdbc', metalness: 0.8, roughness: 0.3 });
    const glass = new THREE.MeshStandardMaterial({ color: '#a9c7cf', transparent: true, opacity: 0.32, roughness: 0.06, metalness: 0.2, depthWrite: false });
    const covers = doc.floors.map((_, index) => footprint(doc, rooms, index));
    const stairs = (floor: number): Rect[] => doc.items.filter((item) => item.type === 'stairs' && item.floor === floor).map(itemRect);
    const within = (list: Rect[], x: number, y: number): boolean => list.some((rect) => x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3]);
    const lineOf = (list: Rect[]): { xs: number[]; ys: number[] } => ({ xs: list.flatMap((rect) => [rect[0], rect[2]]), ys: list.flatMap((rect) => [rect[1], rect[3]]) });

    for (let floor = 0; floor <= top; floor += 1) {
      const base = floor * this.storey;
      const group = new THREE.Group();
      group.position.y = base * METRES_PER_CM;
      group.userData.floor = floor;
      this.shell.add(group);
      const walls = doc.walls.filter((wall) => wall.floor === floor);
      const put = (wall: Wall, from: number, to: number, low: number, high: number, off: number, thick: number, material: THREE.Material): THREE.Mesh => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry((to - from) * METRES_PER_CM, (high - low) * METRES_PER_CM, thick * METRES_PER_CM), material);
        const [x, y] = wallPoint(wall, (from + to) / 2, off);
        mesh.position.set(x * METRES_PER_CM, ((low + high) / 2) * METRES_PER_CM, y * METRES_PER_CM);
        mesh.rotation.y = -Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);

        return mesh;
      };
      const blocks = new Map(walls.map((wall) => [wall.id, wallBlocks(doc, wall)]));

      for (const wall of walls) {
        blocks.get(wall.id)!.forEach(([from, to, low, high]) => put(wall, from - 0.3, to + 0.3, low, high, 0, wall.thick, core));
        [[wall.x1, wall.y1], [wall.x2, wall.y2]].forEach(([x, y]) => {
          const post = new THREE.Mesh(new THREE.BoxGeometry(wall.thick * METRES_PER_CM * 0.998, ceiling * METRES_PER_CM, wall.thick * METRES_PER_CM * 0.998), core);
          post.position.set(x * METRES_PER_CM, (ceiling * METRES_PER_CM) / 2, y * METRES_PER_CM);
          post.rotation.y = -Math.atan2(wall.y2 - wall.y1, wall.x2 - wall.x1);
          post.castShadow = true;
          group.add(post);
        });
        put(wall, -wall.thick / 2, wallLength(wall) + wall.thick / 2, -4, 0.2, 0, wall.thick, core);
      }

      for (const face of wallFaces({ walls }, rooms.filter((room) => room.floor === floor))) {
        const skin = new Skin();
        const { wall: otherWall, side } = face;
        const len = wallLength(otherWall);
        const along = [(otherWall.x2 - otherWall.x1) / len, (otherWall.y2 - otherWall.y1) / len];
        // Outdoors the paint wraps the corner; not where the wall simply goes on.
        const goesOn = (x: number, y: number): boolean => walls.some((wall) => wall !== otherWall && ((Math.hypot(wall.x1 - x, wall.y1 - y) < 1) || (Math.hypot(wall.x2 - x, wall.y2 - y) < 1)) && Math.abs((wall.x2 - wall.x1) * along[1] - (wall.y2 - wall.y1) * along[0]) < 1);
        const from = !face.room && face.from <= 0 && !goesOn(otherWall.x1, otherWall.y1) ? -otherWall.thick / 2 - 0.4 : face.from;
        const to = !face.room && face.to >= len && !goesOn(otherWall.x2, otherWall.y2) ? len + otherWall.thick / 2 + 0.4 : face.to;
        const reach = blocks.get(otherWall.id)!.map(([start, end, low, high]) => [start <= 0 ? Math.min(start, from) : start, end >= len ? Math.max(end, to) : end, low, high]);

        // Cut at every height used on this wall, so neighbouring pieces share corners and no crack shows between them.
        const levels = [...new Set(reach.flatMap(([, , low, high]) => [low, high]))].sort((x, y) => x - y);

        for (const [begin, finish, low, high] of reach.flatMap(([start, end, floorLine, minY]) => levels.filter((level) => level >= floorLine && level < minY).map((value, index, all) => [start, end, value, all[index + 1] ?? minY]))) {
          const [start, end] = [Math.max(begin, from), Math.min(finish, to)];

          if (end - start > 0.1) {
            const at = (x: number, height: number): [number, number, number] => {
              const [px, py] = wallPoint(otherWall, x, side * (otherWall.thick / 2 + 0.4));

              return [px * METRES_PER_CM, height * METRES_PER_CM, py * METRES_PER_CM];
            };
            const [left, right] = side > 0 ? [start, end] : [end, start];
            skin.quad([at(left, low), at(right, low), at(right, high), at(left, high)], [[left * METRES_PER_CM, low * METRES_PER_CM], [right * METRES_PER_CM, low * METRES_PER_CM], [right * METRES_PER_CM, high * METRES_PER_CM], [left * METRES_PER_CM, high * METRES_PER_CM]]);
          }
        }

        if (!skin.empty) {
          const material = surface(wallFinish(look, face.key, useOf(face)));
          this.lamp(material, face.room);
          const mesh = skin.mesh(material);
          mesh.userData.spot = { kind: 'wall', key: face.key, wall: otherWall.id, side, room: face.room?.id ?? '' } satisfies Spot;
          group.add(mesh);
        }
      }

      // Free ends and tops of the walls keep the façade colour.
      core.color.set(look.facade.kind === 'paint' ? look.facade.color : '#d9d6cd');

      for (const otherRoom of rooms.filter((room) => room.floor === floor)) {
        const shape = new THREE.Shape(otherRoom.polygon.map(([x, y]) => new THREE.Vector2(x * METRES_PER_CM, y * METRES_PER_CM)));

        for (const rect of floor > 0 ? stairs(floor - 1) : []) {
          const corners: [number, number][] = [[rect[0], rect[1]], [rect[2], rect[1]], [rect[2], rect[3]], [rect[0], rect[3]]];

          // A hole that touches the outline would break the triangulation.
          if (corners.every(([x, y]) => this.roomAt(x, y, floor) === otherRoom)) {
            shape.holes.push(new THREE.Path(corners.map(([x, y]) => new THREE.Vector2(x * METRES_PER_CM, y * METRES_PER_CM))));
          }
        }

        const material = surface(floorFinish(look, otherRoom.id, otherRoom.use));
        material.side = THREE.DoubleSide;
        this.lamp(material, otherRoom);
        const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
        mesh.rotation.x = Math.PI / 2;
        mesh.position.y = 0.006;
        mesh.receiveShadow = true;
        mesh.userData.spot = { kind: 'floor', room: otherRoom.id } satisfies Spot;
        group.add(mesh);
      }

      for (const opening of doc.openings) {
        const otherWall = walls.find((wall) => wall.id === opening.wall);

        if (!otherWall || opening.kind === 'gap') {
          continue;
        }

        const [start, end, low, high] = [opening.at - opening.width / 2, opening.at + opening.width / 2, opening.sill, opening.sill + opening.height];
        const deep = Math.min(otherWall.thick * 0.6, 9);
        [[start, start + 5, low, high], [end - 5, end, low, high], [start + 5, end - 5, high - 5, high], ...(opening.kind === 'window' ? [[start + 5, end - 5, low, low + 5]] : [])].forEach(([from, to, floorLine, minY]) => put(otherWall, from, to, floorLine, minY, 0, deep, frame));

        if (opening.kind === 'window') {
          const panes = Math.max(Math.round(opening.width / 75), 1);

          for (let index = 1; index < panes; index += 1) {
            const x = start + (index * opening.width) / panes;
            put(otherWall, x - 2.5, x + 2.5, low + 5, high - 5, 0, deep * 0.7, frame);
          }

          const pane = put(otherWall, start + 5, end - 5, low + 5, high - 5, 0, 1, glass);
          // Clear glass: the sun comes in.
          pane.castShadow = false;
          put(otherWall, start - 4, end + 4, low - 3, low, 0, otherWall.thick + 5, frame);
        } else if (opening.width >= 200) {
          const count = Math.max(Math.round((opening.height - 5) / 40), 2);

          for (let index = 0; index < count; index += 1) {
            const panel = (opening.height - 5) / count;

            // Rolled up, only the last panel shows.
            if (!view.doorsOpen || index === count - 1) {
              put(otherWall, start + 5, end - 5, index * panel + 0.8, (index + 1) * panel, 0, 4, frame);
            }
          }
        } else {
          const wide = opening.width - 10;
          const leaf = new THREE.Group();
          const plate = new THREE.Mesh(new THREE.BoxGeometry(wide * METRES_PER_CM, (opening.height - 6) * METRES_PER_CM, 3.5 * METRES_PER_CM).translate((wide / 2) * METRES_PER_CM, ((opening.height - 6) / 2 + 1) * METRES_PER_CM, 0), door);
          plate.castShadow = true;
          plate.receiveShadow = true;
          leaf.add(plate);
          [-1, 1].forEach((side) => {
            const knob = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.018, 0.022), steel);
            knob.position.set((wide - 11) * METRES_PER_CM, 1.02, side * 0.042);
            leaf.add(knob);
          });
          const [x, y] = wallPoint(otherWall, start + 5, view.doorsOpen ? otherWall.thick / 2 : 0);
          leaf.position.set(x * METRES_PER_CM, 0, y * METRES_PER_CM);
          leaf.rotation.y = -Math.atan2(otherWall.y2 - otherWall.y1, otherWall.x2 - otherWall.x1) - (view.doorsOpen ? Math.PI * 0.46 : 0);
          group.add(leaf);
        }
      }

      for (const otherDevice of doc.devices.filter((device) => device.floor === floor)) {
        if (otherDevice.kind === 'outlet' && offWall(otherDevice)) {
          const plate = new THREE.Mesh(new THREE.BoxGeometry(12 * METRES_PER_CM, 1.4 * METRES_PER_CM, 12 * METRES_PER_CM), new THREE.MeshStandardMaterial({ color: '#d8d9d4', roughness: 0.45 }));
          plate.position.set(otherDevice.x * METRES_PER_CM, (onCeiling(otherDevice) ? ceiling - 0.9 : 0.9) * METRES_PER_CM, otherDevice.y * METRES_PER_CM);
          group.add(plate);
        } else if (onCeiling(otherDevice)) {
          const lampHead = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.06, 24), new THREE.MeshStandardMaterial({ color: '#fff8e6' }));
          lampHead.position.set(otherDevice.x * METRES_PER_CM, (ceiling - 3) * METRES_PER_CM, otherDevice.y * METRES_PER_CM);
          this.lamp(lampHead.material, this.roomAt(otherDevice.x, otherDevice.y, floor));
          group.add(lampHead);
        } else if (otherDevice.kind === 'appliance') {
          const otherWall = walls.find((wall) => wall.id === otherDevice.wall)!;
          const model = applianceModel(otherDevice, '#c9ccc8');
          const [x, y] = wallPoint(otherWall, otherDevice.at, otherDevice.side * (otherWall.thick / 2));
          const [nx, ny] = wallPoint(otherWall, otherDevice.at, otherDevice.side * (otherWall.thick / 2 + 10));
          model.position.set(x * METRES_PER_CM, otherDevice.height * METRES_PER_CM, y * METRES_PER_CM);
          model.rotation.y = Math.atan2(nx - x, ny - y);
          group.add(model);
        } else {
          const otherWall = walls.find((wall) => wall.id === otherDevice.wall)!;
          const [width, height, thickness] = otherDevice.kind === 'board' ? [38, 45, 3] : otherDevice.kind === 'sconce' ? [14, 22, 9] : [8, 12, 1.2];
          const material = new THREE.MeshStandardMaterial({ color: otherDevice.kind === 'sconce' ? '#fff1cf' : '#f1f0ea', roughness: 0.5 });

          if (otherDevice.kind === 'sconce') {
            const [x, y] = this.spotOf(otherDevice.wall, otherDevice.at, otherDevice.side);
            this.lamp(material, this.roomAt(x, y, floor));
          }

          put(otherWall, otherDevice.at - width / 2, otherDevice.at + width / 2, otherDevice.height - height / 2, otherDevice.height + height / 2, otherDevice.side * (otherWall.thick / 2 + thickness / 2 + 0.4), thickness, material);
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
        this.obliqueSlab(group, rooms.filter((room) => room.floor === floor && room.use !== 'outdoor'), walls, slab);
        continue;
      }

      const covered = makeGrid([covers[floor], ...(above ? [above] : []), lineOf(holes)], (x, y) => (covers[floor].has(x, y) || (above?.has(x, y) ?? false)) && !within(holes, x, y));
      const roofed = makeGrid([covers[floor], ...(above ? [above] : [])], (x, y) => covers[floor].has(x, y) && !(above?.has(x, y) ?? false));

      if (floor < top || look.roof.kind !== 'none') {
        tiles(covered).forEach((rect) => group.add(boxBetween(rect, ceiling, ceiling + doc.settings.slab, slab)));
      }

      if (floor < top) {
        this.parapet(group, roofed, ceiling + doc.settings.slab, 25, slab, above);
      } else {
        this.buildRoof(group, roofed, ceiling + doc.settings.slab, slab);
      }
    }
  }

  private parapet(group: THREE.Group, grid: Grid, base: number, high: number, material: THREE.Material, above: { has: (x: number, y: number) => boolean } | null): void {
    const THICKNESS = 12;

    for (const edge of outline(grid)) {
      const [mx, my] = [(edge.a[0] + edge.b[0]) / 2 - edge.inward[0] * 3, (edge.a[1] + edge.b[1]) / 2 - edge.inward[1] * 3];

      if (above?.has(mx, my) || Math.hypot(edge.b[0] - edge.a[0], edge.b[1] - edge.a[1]) < 20) {
        continue;
      }

      const xs = [edge.a[0], edge.b[0], edge.a[0] + edge.inward[0] * THICKNESS];
      const ys = [edge.a[1], edge.b[1], edge.a[1] + edge.inward[1] * THICKNESS];
      group.add(boxBetween([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], base, base + high, material));
    }

    // Inner corners, where the two runs only touch.
    for (let inner = 1; inner < grid.xs.length - 1; inner += 1) {
      for (let index = 1; index < grid.ys.length - 1; index += 1) {
        const near = [[-1, -1], [0, -1], [-1, 0], [0, 0]].filter(([stepX, stepY]) => !grid.on(inner + stepX, index + stepY));

        if (near.length === 1 && !above) {
          const [sx, sy] = [near[0][0] === 0 ? -THICKNESS : 0, near[0][1] === 0 ? -THICKNESS : 0];
          group.add(boxBetween([grid.xs[inner] + sx, grid.ys[index] + sy, grid.xs[inner] + sx + THICKNESS, grid.ys[index] + sy + THICKNESS], base, base + high, material));
        }
      }
    }
  }

  private buildRoof(group: THREE.Group, grid: Grid, base: number, plain: THREE.Material): void {
    const { roof, facade } = this.doc.look;

    if (roof.kind === 'none') {
      return;
    }

    if (roof.kind === 'parapet') {
      this.parapet(group, grid, base, 60, plain, null);

      return;
    }

    const rects = largestRects(grid);

    if (roof.kind === 'slab') {
      rects.forEach((rect, index) => group.add(boxBetween([rect[0] - roof.eave, rect[1] - roof.eave, rect[2] + roof.eave, rect[3] + roof.eave], base - 0.2 - index * 0.02, base + 8 + index * 0.02, plain)));

      return;
    }

    rects.forEach((rect) => group.add(roofMesh(slopes(rect, rects, roof), base, roofSurface(roof))));

    if (roof.kind === 'hip') {
      return;
    }

    // Gables: the wall goes up to meet the slope.
    const skin = new Skin();

    for (const edge of outline(grid)) {
      const len = Math.hypot(edge.b[0] - edge.a[0], edge.b[1] - edge.a[1]);
      const count = Math.max(Math.ceil(len / 10), 2);
      const along = [(edge.b[0] - edge.a[0]) / len, (edge.b[1] - edge.a[1]) / len];
      const at = (step: number): { x: number; y: number; h: number; t: number } => {
        const share = (step * len) / count;
        const [x, y] = [edge.a[0] + along[0] * share, edge.a[1] + along[1] * share];

        return { x, y, t: share, h: roofHeight(rects, roof, x + edge.inward[0] * 0.5, y + edge.inward[1] * 0.5) };
      };

      for (let index = 0; index < count; index += 1) {
        const [near, far] = [at(index), at(index + 1)];

        if (near.h > 0.5 || far.h > 0.5) {
          skin.quad([[near.x * METRES_PER_CM, base * METRES_PER_CM, near.y * METRES_PER_CM], [far.x * METRES_PER_CM, base * METRES_PER_CM, far.y * METRES_PER_CM], [far.x * METRES_PER_CM, (base + far.h) * METRES_PER_CM, far.y * METRES_PER_CM], [near.x * METRES_PER_CM, (base + near.h) * METRES_PER_CM, near.y * METRES_PER_CM]], [[near.t * METRES_PER_CM, base * METRES_PER_CM], [far.t * METRES_PER_CM, base * METRES_PER_CM], [far.t * METRES_PER_CM, (base + far.h) * METRES_PER_CM], [near.t * METRES_PER_CM, (base + near.h) * METRES_PER_CM]]);
        }
      }
    }

    if (!skin.empty) {
      const material = surface(facade);
      material.side = THREE.DoubleSide;
      const mesh = skin.mesh(material);
      mesh.castShadow = true;
      group.add(mesh);
    }
  }

  /** Plain slab for houses with slanted walls. */
  private obliqueSlab(group: THREE.Group, rooms: Room[], walls: Wall[], material: THREE.Material): void {
    const ceiling = this.doc.settings.ceiling;
    const slab = this.doc.settings.slab;
    const used = new Set(rooms.flatMap((room) => room.sides));

    for (const room of rooms) {
      const shape = new THREE.Shape(room.polygon.map(([x, y]) => new THREE.Vector2(x * METRES_PER_CM, y * METRES_PER_CM)));
      const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: slab * METRES_PER_CM, bevelEnabled: false }), material);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = (ceiling + slab) * METRES_PER_CM;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    for (const otherWall of walls.filter((wall) => used.has(wall.id))) {
      const len = wallLength(otherWall) + otherWall.thick;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(len * METRES_PER_CM, slab * METRES_PER_CM, otherWall.thick * METRES_PER_CM), material);
      mesh.position.set(((otherWall.x1 + otherWall.x2) / 2) * METRES_PER_CM, (ceiling + slab / 2) * METRES_PER_CM, ((otherWall.y1 + otherWall.y2) / 2) * METRES_PER_CM);
      mesh.rotation.y = -Math.atan2(otherWall.y2 - otherWall.y1, otherWall.x2 - otherWall.x1);
      mesh.castShadow = true;
      group.add(mesh);
    }
  }

  private buildFurniture(): void {
    for (const otherItem of this.doc.items.filter((item) => this.visible(item.floor))) {
      const model = itemModel(otherItem, this.doc.settings.ceiling);
      const room = this.roomAt(otherItem.x, otherItem.y, otherItem.floor);
      model.position.set(otherItem.x * METRES_PER_CM, (otherItem.floor * this.storey + (room ? 0.7 : -4)) * METRES_PER_CM, otherItem.y * METRES_PER_CM);
      model.rotation.y = (-otherItem.turn * Math.PI) / 180;
      model.userData.spot = { kind: 'item', id: otherItem.id } satisfies Spot;
      model.userData.id = otherItem.id;
      model.traverse((object) => object instanceof THREE.Mesh && this.lamp(object.material as THREE.Material, room));

      // Unseen target, so that a click between slats or legs still finds the piece.
      if (otherItem.type !== 'tree') {
        const kind = ITEMS[otherItem.type];
        const low = kind.ceiling ? this.doc.settings.ceiling - kind.h : kind.onWall ? kind.lift! : 0;
        const target = new THREE.Mesh(new THREE.BoxGeometry(kind.w * METRES_PER_CM, (kind.h - (kind.onWall ? low : 0)) * METRES_PER_CM, kind.d * METRES_PER_CM));
        target.position.y = low * METRES_PER_CM + (target.geometry as THREE.BoxGeometry).parameters.height / 2;
        target.visible = false;
        model.add(target);
      }

      this.furniture.add(model);
    }
  }

  private outlineItem(item: Pick<Item, 'type' | 'x' | 'y' | 'turn' | 'floor'> | null): void {
    this.frame.visible = item !== null;

    if (item) {
      const kind = ITEMS[item.type];
      const { ceiling } = this.doc.settings;
      const low = kind.ceiling ? ceiling - kind.h : kind.onWall ? kind.lift! : 0;
      this.frame.position.set(item.x * METRES_PER_CM, (item.floor * this.storey + low) * METRES_PER_CM + 0.01, item.y * METRES_PER_CM);
      this.frame.rotation.y = (-item.turn * Math.PI) / 180;
      this.frame.scale.set((kind.w + 4) * METRES_PER_CM, (kind.h - (kind.onWall ? kind.lift! : 0) + 3) * METRES_PER_CM, (kind.d + 4) * METRES_PER_CM);
    }
  }

  setSun(otherSun: Sun): void {
    const { scene, sun } = this.stage;
    const [cx, cz] = this.center;
    const [x, y, up] = sunVector(otherSun);
    const { altitude } = sunAt(otherSun);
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
    this.lit.forEach((material) => {
      material.emissiveIntensity = this.night && this.view.lights ? 0.62 : 0;
    });
    this.drawCompass(otherSun);
    this.stage.render();
  }

  private drawCompass(sun: Sun): void {
    this.compass.visible = this.view.compass;
    const text = `${sun.north}|${sun.latitude}|${sun.month}|${sun.day}`;
    const [cx, cz] = this.center;
    const radius = this.span * 0.95;

    if (text !== this.made.compass) {
      this.made.compass = text;
      this.clear(this.compass);
      const ring = new THREE.Mesh(new THREE.RingGeometry(radius - 0.05, radius + 0.05, 96).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#f4f1ea', transparent: true, opacity: 0.8 }));
      this.compass.add(ring);
      ['N', tr('E'), 'S', tr('W')].forEach((letter, index) => {
        const angle = ((index * 90 + sun.north) * Math.PI) / 180;
        const tag = label([letter], this.span * 0.055, index === 0 ? '#ffb27a' : '#e4ece8');
        tag.position.set(Math.sin(angle) * radius * 1.06, 0.3, -Math.cos(angle) * radius * 1.06);
        this.compass.add(tag);
      });
      const [rise, set] = daylight(sun);

      if (set > rise) {
        const points = Array.from({ length: 65 }, (_, index) => {
          const [x, y, z] = sunVector(sun, rise + ((set - rise) * index) / 64);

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
    const [x, y, z] = sunVector(sun);
    ball.visible = z > -0.01;
    ball.position.set(x * radius, z * radius, y * radius);
  }

  private hit(event: PointerEvent): { spot: Spot; point: THREE.Vector3; floor: number } | null {
    for (const hit of this.stage.pick(event, [this.furniture, this.shell, this.ground])) {
      let floor = 0;
      let spot: Spot = { kind: 'other' };

      for (let object: THREE.Object3D | null = hit.object; object; object = object.parent) {
        spot = (object.userData.spot as Spot | undefined) ?? spot;
        floor = (object.userData.floor as number | undefined) ?? floor;
      }

      if (spot.kind === 'item' && this.tool.kind !== 'select') {
        continue;
      }

      return { spot, point: hit.point, floor };
    }

    return null;
  }

  private onPlane(event: PointerEvent, floor: number): THREE.Vector3 | null {
    const bounds = this.stage.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((event.clientX - bounds.left) / bounds.width) * 2 - 1, 1 - ((event.clientY - bounds.top) / bounds.height) * 2), this.stage.camera);

    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -floor * this.storey * METRES_PER_CM), new THREE.Vector3());
  }

  private settle(type: string, x: number, y: number, turn: number, floor: number): Pick<Item, 'type' | 'x' | 'y' | 'turn' | 'floor'> {
    const snap = (value: number): number => Math.round(value / 5) * 5;

    return { ...lean({ type, x: snap(x), y: snap(y), turn }, this.doc.walls.filter((wall) => wall.floor === floor)), floor };
  }

  private target(event: PointerEvent): ReturnType<ArchScene['settle']> | null {
    if (this.tool.kind !== 'item') {
      return null;
    }

    const hit = this.hit(event);

    if (hit?.spot.kind === 'wall') {
      // On a wall, it goes to the floor in front of it, leaning on it.
      const { wall, side } = hit.spot;
      const host = this.doc.walls.find((otherWall) => otherWall.id === wall)!;
      const len = wallLength(host);
      const normal = [(-(host.y2 - host.y1) / len) * side, ((host.x2 - host.x1) / len) * side];
      const box = itemRect({ type: this.tool.item, x: 0, y: 0, turn: this.tool.turn });
      const reach = Math.abs(normal[0]) * box[2] + Math.abs(normal[1]) * box[3];

      return this.settle(this.tool.item, hit.point.x / METRES_PER_CM + normal[0] * reach, hit.point.z / METRES_PER_CM + normal[1] * reach, this.tool.turn, host.floor);
    }

    return hit && (hit.spot.kind === 'floor' || hit.spot.kind === 'ground') ? this.settle(this.tool.item, hit.point.x / METRES_PER_CM, hit.point.z / METRES_PER_CM, this.tool.turn, hit.floor) : null;
  }

  private down = (event: PointerEvent): void => {
    if (event.button !== 0) {
      return;
    }

    const hit = this.tool.kind === 'select' ? this.hit(event) : null;
    const item = hit?.spot.kind === 'item' ? this.doc.items.find((otherItem) => otherItem.id === (hit.spot as { id: string }).id) : undefined;
    this.press = { x: event.clientX, y: event.clientY, id: item?.id ?? '', from: item ? this.onPlane(event, item.floor) : null, moved: false, to: null };

    if (item) {
      this.stage.controls.enabled = false;
    }
  };

  private move = (event: PointerEvent): void => {
    if (this.tool.kind === 'item' && !this.press) {
      this.outlineItem(this.target(event));
      this.stage.render();

      return;
    }

    const { press } = this;
    const item = press?.from ? this.doc.items.find((otherItem) => otherItem.id === press.id) : undefined;

    if (!press || !item || (!press.moved && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5)) {
      return;
    }

    const vector = this.onPlane(event, item.floor);

    if (vector) {
      press.moved = true;
      press.to = { ...item, ...this.settle(item.type, item.x + (vector.x - press.from!.x) / METRES_PER_CM, item.y + (vector.z - press.from!.z) / METRES_PER_CM, item.turn, item.floor) };
      const model = this.furniture.children.find((object) => object.userData.id === item.id);
      model?.position.setX(press.to.x * METRES_PER_CM).setZ(press.to.y * METRES_PER_CM);

      if (model) {
        model.rotation.y = (-press.to.turn * Math.PI) / 180;
      }

      this.outlineItem(press.to);
      this.stage.render();
    }
  };

  private up = (event: PointerEvent): void => {
    const { press } = this;
    this.press = null;
    this.stage.controls.enabled = true;

    if (!press) {
      return;
    }

    if (press.moved && press.to) {
      this.onMove(press.to);
    } else if (event.button === 0 && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5) {
      if (this.tool.kind === 'item') {
        const target = this.target(event);

        if (target) {
          this.onPlace(target.type, target.x, target.y, target.turn, target.floor);
        } else {
          this.onMiss();
        }
      } else {
        this.onSpot(this.hit(event)?.spot ?? { kind: 'other' });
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

