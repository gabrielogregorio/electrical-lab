import * as THREE from 'three';
import { ITEMS } from '../house/items';
import type { Device, Item } from '../house/model';

const METRES_PER_CM = 0.01;

class Shape {
  readonly group = new THREE.Group();

  mat(color: string, glow = 0): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...(glow > 0 ? { emissive: color, emissiveIntensity: glow } : {}) });
  }

  /** Sizes and positions in cm; y is the bottom. */
  box(width: number, height: number, depth: number, x: number, y: number, z: number, material: THREE.Material): THREE.Mesh {
    return this.add(new THREE.BoxGeometry(width * METRES_PER_CM, height * METRES_PER_CM, depth * METRES_PER_CM), x, y + height / 2, z, material);
  }

  rod(radius: number, height: number, x: number, y: number, z: number, material: THREE.Material, top = radius): THREE.Mesh {
    return this.add(new THREE.CylinderGeometry(top * METRES_PER_CM, radius * METRES_PER_CM, height * METRES_PER_CM, 24), x, y + height / 2, z, material);
  }

  add(geometry: THREE.BufferGeometry, x: number, y: number, z: number, material: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x * METRES_PER_CM, y * METRES_PER_CM, z * METRES_PER_CM);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);

    return mesh;
  }

  table(width: number, depth: number, height: number, material: THREE.Material): void {
    this.box(width, 4, depth, 0, height - 4, 0, material);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sideX, sideZ]) => this.box(5, height - 4, 5, sideX * (width / 2 - 5), 0, sideZ * (depth / 2 - 5), material));
  }

  screen(width: number, height: number, y: number, z: number, on: boolean): void {
    this.box(width, height, 4, 0, y, z, this.mat('#30383c'));
    this.box(width - 5, height - 5, 1, 0, y + 2.5, z + 2.3, on ? this.mat('#5f9fc4', 0.7) : this.mat('#4a5357'));
  }
}

/** Furniture or gadget standing on the floor (y = 0). `ceiling` is the height of the room. */
export function itemModel(item: Item, ceiling: number): THREE.Group {
  const kind = ITEMS[item.type];
  const shape = new Shape();
  const { w: span, d: deep, h: height } = kind;
  const tint = item.color ?? kind.color;
  const body = shape.mat(tint);
  const wood = shape.mat('#a37a55');
  const pale = shape.mat('#e4e2da');
  const on = item.on && item.watts > 0;

  switch (item.type) {
    case 'pcgamer':
      shape.table(span, deep, 75, wood);
      shape.screen(70, 40, 88, -15, on);
      shape.box(20, 13, 15, 0, 75, -15, body);
      shape.box(45, 3, 15, -5, 75, 15, body);
      shape.box(20, 44, 42, span / 2 - 16, 75, -4, body);
      [0, 1, 2].forEach((step) => shape.box(12, 11, 1, span / 2 - 16, 79 + step * 13, 17.6, shape.mat(['#d95926', '#3987e5', '#199e70'][step], on ? 1.1 : 0)));
      shape.box(48, 8, 48, -5, 45, deep / 2 + 25, body);
      shape.box(46, 65, 8, -5, 53, deep / 2 + 47, body);
      shape.rod(4, 40, -5, 5, deep / 2 + 25, body);
      shape.rod(28, 5, -5, 0, deep / 2 + 25, body, 6);
      break;
    case 'notebook':
      shape.table(span, deep, 75, wood);
      shape.box(36, 2, 25, 0, 75, 4, body);
      shape.screen(36, 23, 77, -9, on);
      break;
    case 'tv':
      shape.box(span, 45, deep, 0, 0, 0, wood);
      shape.screen(span * 0.95, height - 52, 52, 0, on);
      shape.box(35, 7, 18, 0, 45, 0, body);
      break;
    case 'monitor':
      shape.screen(span, 36, 84, 0, on);
      shape.box(18, 10, 15, 0, 75, 0, body);
      break;
    case 'videogame':
      shape.box(span, 40, deep, 0, 0, 0, wood);
      shape.box(30, 7, 24, 0, 40, 0, body);
      shape.box(12, 1, 1, 0, 43, 12.5, shape.mat('#3987e5', on ? 1.2 : 0));
      shape.box(15, 4, 9, 12, 47, 2, pale);
      break;
    case 'fan': {
      shape.rod(20, 4, 0, 0, 0, body);
      shape.rod(2.5, height - 25, 0, 4, 0, body);
      shape.add(new THREE.TorusGeometry(0.21, 0.012, 8, 36), 0, height - 21, 6, body);
      [0, 1, 2].forEach((step) => {
        shape.add(new THREE.BoxGeometry(0.1, 0.17, 0.01).translate(0, 0.1, 0), 0, height - 21, 6, pale).rotation.z = (step * 2 * Math.PI) / 3;
      });
      shape.add(new THREE.CylinderGeometry(0.05, 0.05, 0.14, 16).rotateX(Math.PI / 2), 0, height - 21, 0, body);
      break;
    }

    case 'ceilingfan':
      shape.rod(2, 20, 0, ceiling - 20, 0, pale);
      shape.rod(11, 12, 0, ceiling - 32, 0, pale);
      [0, 1, 2, 3].forEach((step) => {
        shape.add(new THREE.BoxGeometry(0.48, 0.012, 0.13).translate(0.34, 0, 0), 0, ceiling - 26, 0, body).rotation.y = (step * Math.PI) / 2;
      });
      shape.rod(9, 7, 0, ceiling - 39, 0, shape.mat('#fff1cf', on ? 0.7 : 0), 10);
      break;
    case 'heater':
      shape.box(span, height, deep * 0.6, 0, 0, 0, body);
      [12, 22, 32].forEach((y) => shape.box(span - 10, 4, 1, 0, y, deep * 0.31, shape.mat('#ef6a34', on ? 1.2 : 0)));
      break;
    case 'fridge':
      shape.box(span, height, deep, 0, 0, 0, body);
      shape.box(span - 1, 1, 1, 0, 120, deep / 2, shape.mat('#8a938f'));
      shape.box(3, 40, 4, -span / 2 + 8, 70, deep / 2 + 2, shape.mat('#8a938f'));
      shape.box(3, 25, 4, -span / 2 + 8, 130, deep / 2 + 2, shape.mat('#8a938f'));
      break;
    case 'stove':
      shape.box(span, height - 3, deep, 0, 0, 0, body);
      shape.box(span - 12, 35, 1, 0, 25, deep / 2 + 0.6, shape.mat('#59646a'));
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sideX, sideZ]) => shape.rod(9, 3, sideX * 15, height - 3, sideZ * 15, shape.mat('#59646a')));
      break;
    case 'iron':
      shape.box(span, 4, deep, 0, height - 8, 0, shape.mat('#b8c4cc'));
      shape.add(new THREE.BoxGeometry(0.04, 0.95, 0.04), 0, (height - 8) / 2, 0, body).rotation.z = 0.6;
      shape.add(new THREE.BoxGeometry(0.04, 0.95, 0.04), 0, (height - 8) / 2, 0, body).rotation.z = -0.6;
      shape.box(22, 11, 11, 20, height - 4, 0, body);
      break;
    case 'lamp':
      shape.rod(9, 3, 0, 0, 0, wood);
      shape.rod(1.5, 72, 0, 3, 0, wood);
      shape.rod(15, 25, 0, 75, 0, shape.mat(tint, on ? 0.8 : 0), 10);
      break;
    case 'doublebed':
    case 'singlebed':
      shape.box(span, 28, deep, 0, 0, 0, wood);
      shape.box(span - 4, 20, deep - 6, 0, 28, 1, pale);
      shape.box(span - 2, 4, deep * 0.62, 0, 47, deep * 0.17, body);
      shape.box(span, 95, 5, 0, 0, -deep / 2 + 2.5, wood);
      (item.type === 'doublebed' ? [-span / 4, span / 4] : [0]).forEach((x) => shape.box(50, 10, 32, x, 48, -deep / 2 + 26, pale));
      break;
    case 'sofa':
      shape.box(span, 40, deep, 0, 0, 0, body);
      shape.box(span, 40, 22, 0, 40, -deep / 2 + 11, body);
      [-1, 1].forEach((step) => shape.box(18, 20, deep, step * (span / 2 - 9), 40, 0, body));
      break;
    case 'table':
      shape.table(span, deep, height, body);
      break;
    case 'cabinet':
      shape.box(span, height, deep, 0, 0, 0, body);
      [-1, 0, 1].forEach((step) => shape.box(1, height - 12, 1, (step * span) / 3 - span / 6 + span / 6, 6, deep / 2 + 0.4, shape.mat('#6f5a45')));
      break;
    case 'sink':
      shape.box(span, height - 5, deep, 0, 0, 0, wood);
      shape.box(span, 5, deep, 0, height - 5, 0, body);
      shape.box(45, 1, 34, 0, height, 2, shape.mat('#8a938f'));
      shape.rod(1.5, 25, 0, height, -deep / 2 + 8, shape.mat('#8a938f'));
      break;
    case 'toilet':
      shape.rod(13, 38, 0, 0, 10, body, 19);
      shape.box(36, 36, 17, 0, 39, -deep / 2 + 9, body);
      break;
    case 'showerbox': {
      const glass = new THREE.MeshStandardMaterial({ color: tint, transparent: true, opacity: 0.35, roughness: 0.2 });
      shape.box(span, 4, deep, 0, 0, 0, pale);
      shape.box(span, height, 1, 0, 4, deep / 2, glass);
      shape.box(1, height, deep, -span / 2, 4, 0, glass);
      break;
    }

    case 'stairs': {
      const steps = 16;

      for (let index = 0; index < steps; index += 1) {
        shape.box(span, ((index + 1) * ceiling) / steps, deep / steps, 0, 0, deep / 2 - ((index + 0.5) * deep) / steps, body);
      }

      break;
    }

    case 'arcade': {
      const trim = shape.mat('#e0b13a', on ? 0.5 : 0);
      shape.box(span, 95, deep - 10, 0, 0, -5, body);
      shape.box(span, 80, deep - 38, 0, 95, -19, body);
      [-1, 1].forEach((step) => shape.box(3, height, deep - 8, step * (span / 2 - 1.5), 0, -4, body));
      shape.box(span - 10, 44, 2, 0, 106, 3, shape.mat('#5f9fc4', on ? 0.8 : 0.1)).rotation.x = -0.22;
      shape.box(span - 8, 14, 3, 0, 158, 4, trim);
      shape.box(span - 7, 4, 26, 0, 95, 18, shape.mat('#3a4046'));
      [-14, 10].forEach((x) => {
        shape.rod(0.9, 9, x - 4, 99, 18, pale);
        shape.add(new THREE.SphereGeometry(0.022, 14, 10), x - 4, 109, 18, shape.mat('#c9402f'));
        [0, 1, 2].forEach((step) => shape.rod(1.6, 1.5, x + 4 + step * 4.5, 99, 17 + (step % 2) * 4, shape.mat(['#e0b13a', '#3987e5', '#4fae6a'][step])));
      });
      break;
    }

    case 'cockpit': {
      const frame = shape.mat('#59646a');
      [-1, 1].forEach((step) => shape.box(6, 6, deep, step * (span / 2 - 6), 4, 0, frame));
      shape.box(span, 6, 6, 0, 4, -deep / 2 + 12, frame);
      shape.box(48, 14, 50, 0, 22, 40, body);
      shape.box(48, 70, 12, 0, 32, 66, body).rotation.x = 0.28;
      shape.box(26, 18, 11, 0, 98, 80, body).rotation.x = 0.28;
      [-1, 1].forEach((step) => shape.box(5, 62, 5, step * (span / 2 - 6), 10, -20, frame));
      shape.box(span - 8, 5, 10, 0, 70, -20, frame);
      shape.add(new THREE.TorusGeometry(0.15, 0.018, 10, 32), 0, 78, -4, shape.mat('#3a4046')).rotation.x = -0.3;
      shape.box(22, 3, 3, 0, 76.5, -4, shape.mat('#3a4046'));
      [-9, 0, 9].forEach((x) => shape.box(6, 14, 2, x, 14, -48, pale).rotateX(-0.5));
      shape.box(70, 40, 4, 0, 84, -deep / 2 + 14, shape.mat('#30383c'));
      shape.box(66, 36, 1, 0, 86, -deep / 2 + 16.4, shape.mat('#5f9fc4', on ? 0.7 : 0.05));
      shape.box(6, 80, 6, 0, 6, -deep / 2 + 11, frame);
      break;
    }

    case 'retro':
      shape.box(span, 45, deep, 0, 0, 0, wood);
      shape.box(56, 46, 40, -8, 45, -3, body);
      shape.box(40, 32, 2, -13, 52, 17.5, shape.mat('#6fa3b8', on ? 0.6 : 0.05));
      [0, 1].forEach((step) => shape.add(new THREE.CylinderGeometry(0.018, 0.018, 0.02, 14).rotateX(Math.PI / 2), 14, 78 - step * 9, 17.5, pale));
      [-1, 1].forEach((step) => {
        shape.rod(0.4, 34, -8 + step * 8, 90, -5, shape.mat('#b9c0be')).rotation.z = -step * 0.45;
      });
      shape.box(24, 6, 18, 30, 45, 4, shape.mat('#c9c6bc'));
      shape.box(10, 2, 3, 30, 51, 2, shape.mat('#6b6f74'));
      shape.box(12, 2.5, 5, 30, 45, 20, shape.mat('#6b6f74'));
      break;
    case 'wardrobe':
      shape.box(span, height, deep, 0, 0, 0, body);
      [0, 1, 2, 3].forEach((step) => {
        const x = -span / 2 + ((step + 0.5) * span) / 4;
        shape.box(span / 4 - 1.2, height - 14, 1.6, x, 8, deep / 2 + 0.8, body);
        shape.box(1.6, 26, 2.4, x + (step % 2 ? -1 : 1) * (span / 8 - 5), 95, deep / 2 + 2.6, shape.mat('#8a938f'));
      });
      break;
    case 'nightstand':
      shape.box(span, height - 10, deep, 0, 10, 0, body);
      [0, 1].forEach((step) => {
        shape.box(span - 5, 16, 1.4, 0, 13 + step * 18, deep / 2 + 0.7, body);
        shape.box(10, 1.6, 2, 0, 20 + step * 18, deep / 2 + 2, shape.mat('#8a938f'));
      });
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sideX, sideZ]) => shape.box(3, 10, 3, sideX * (span / 2 - 3), 0, sideZ * (deep / 2 - 3), body));
      break;
    case 'chair':
      shape.box(span - 3, 4, deep - 6, 0, 42, 2, body);
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sideX, sideZ]) => shape.box(3.5, 42, 3.5, sideX * (span / 2 - 4), 0, sideZ * (deep / 2 - 5), body));
      [-1, 1].forEach((step) => shape.box(3.5, 44, 3.5, step * (span / 2 - 4), 46, -deep / 2 + 5, body));
      [58, 70, 82].forEach((y) => shape.box(span - 8, 6, 2, 0, y, -deep / 2 + 5, body));
      break;
    case 'armchair':
      shape.box(span, 26, deep - 6, 0, 10, 3, body);
      shape.box(span - 36, 12, deep - 28, 0, 36, 10, body);
      shape.box(span - 8, 56, 20, 0, 34, -deep / 2 + 13, body).rotation.x = -0.12;
      [-1, 1].forEach((step) => shape.box(17, 28, deep - 10, step * (span / 2 - 8.5), 34, 3, body));
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sideX, sideZ]) => shape.rod(2, 10, sideX * (span / 2 - 8), 0, sideZ * (deep / 2 - 12), wood, 2.6));
      break;
    case 'coffeetable':
      shape.table(span, deep, height, body);
      shape.box(24, 3, 17, -20, height, 4, shape.mat('#6f93b5'));
      shape.box(21, 2.5, 15, -20, height + 3, 4, shape.mat('#e3b04b')).rotation.y = 0.2;
      break;
    case 'bookshelf': {
      const books = ['#b34a3c', '#3e5c76', '#e3b04b', '#6f8a5e', '#d9d2c2', '#7a5c86', '#cf7a4a'];
      [-1, 1].forEach((step) => shape.box(3, height, deep, step * (span / 2 - 1.5), 0, 0, body));
      shape.box(span, height, 1.5, 0, 0, -deep / 2 + 0.8, body);

      for (let index = 0; index <= 5; index += 1) {
        const y = index * ((height - 3) / 5);
        shape.box(span - 6, 3, deep, 0, y, 0, body);

        for (let x = -span / 2 + 6, book = index * 3; index < 5 && x < span / 2 - 12 - ((index * 17) % 30); book += 1) {
          const thick = 2.6 + ((book * 7) % 4) * 0.8;
          shape.box(thick - 0.3, 21 + ((book * 5) % 4) * 2.4, 19, x + thick / 2, y + 3, -3, shape.mat(books[(book * 3 + index) % books.length]));
          x += thick;
        }
      }

      break;
    }

    case 'rug':
      shape.box(span, 1.2, deep, 0, 0, 0, body);
      shape.box(span - 24, 0.4, deep - 24, 0, 1.2, 0, pale);
      shape.box(span - 34, 0.4, deep - 34, 0, 1.6, 0, body);
      break;
    case 'plant': {
      const leaf = shape.mat('#5f8a4c');
      leaf.side = THREE.DoubleSide;
      shape.rod(12, 34, 0, 0, 0, body, 18);
      shape.rod(16.5, 1, 0, 33, 0, shape.mat('#6b5644'));

      for (let index = 0; index < 15; index += 1) {
        const long = 0.5 + ((index * 7) % 5) * 0.09;
        const geometry = new THREE.PlaneGeometry(0.13, long, 2, 6).translate(0, long / 2, 0);
        const at = geometry.attributes.position;

        for (let vertex = 0; vertex < at.count; vertex += 1) {
          const along = at.getY(vertex) / long;
          at.setXYZ(vertex, at.getX(vertex) * Math.sin(Math.PI * Math.min(along * 0.9 + 0.12, 1)), at.getY(vertex) * (1 - 0.22 * along), along * along * (0.16 + (index % 4) * 0.08));
        }

        geometry.computeVertexNormals();
        shape.add(geometry, 0, 34, 0, leaf).rotation.y = index * 2.4;
      }

      break;
    }

    case 'picture': {
      const y = kind.lift!;
      shape.box(span, height - y, 3, 0, y, -0.5, wood);
      shape.box(span - 7, height - y - 7, 1, 0, y + 3.5, 1.4, pale);
      shape.box(span - 24, (height - y) * 0.36, 0.5, 0, y + 11, 2, body);
      shape.add(new THREE.CylinderGeometry(0.085, 0.085, 0.004, 28).rotateX(Math.PI / 2), span * 0.16, y + (height - y) * 0.66, 2.1, shape.mat('#e0a04a'));
      break;
    }

    case 'mirror': {
      const y = kind.lift!;
      shape.box(span, height - y, 3, 0, y, -0.5, wood);
      shape.box(span - 6, height - y - 6, 1, 0, y + 3, 1.3, new THREE.MeshStandardMaterial({ color: tint, metalness: 0.9, roughness: 0.08 }));
      break;
    }

    case 'pooltable':
      shape.box(span, 18, deep, 0, 62, 0, wood);
      shape.box(span - 20, 1, deep - 20, 0, 80, 0, body);
      [[-1, 0, 6, deep], [1, 0, 6, deep], [0, -1, span, 6], [0, 1, span, 6]].forEach(([sideX, sideZ, width, depth]) => shape.box(width, 4, depth, sideX * (span / 2 - 3), 80, sideZ * (deep / 2 - 3), wood));
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sideX, sideZ]) => shape.box(13, 62, 13, sideX * (span / 2 - 14), 0, sideZ * (deep / 2 - 14), wood));
      [-1, 0, 1].forEach((sideX) => [-1, 1].forEach((sideZ) => shape.rod(5.5, 0.6, sideX * (span / 2 - 9), 81, sideZ * (deep / 2 - 9), shape.mat('#4a4f50'))));

      for (let index = 0; index < 10; index += 1) {
        const row = [0, 1, 1, 2, 2, 2, 3, 3, 3, 3][index];
        shape.add(new THREE.SphereGeometry(0.028, 16, 12), 38 + row * 5, 83.8, ([0, 0, 1, 0, 1, 2, 0, 1, 2, 3][index] - row / 2) * 5.8, shape.mat(['#e3b04b', '#3e5c76', '#b34a3c', '#7a5c86', '#cf7a4a', '#4fae6a'][index % 6]));
      }

      shape.add(new THREE.SphereGeometry(0.028, 16, 12), -55, 83.8, 0, pale);
      break;
    case 'pool': {
      const water = new THREE.MeshStandardMaterial({ color: tint, roughness: 0.08, metalness: 0.1 });
      const stone = shape.mat('#d9d2c2');
      shape.box(span - 40, 5, deep - 40, 0, 0, 0, water);
      [[-1, 0, 25, deep], [1, 0, 25, deep], [0, -1, span, 25], [0, 1, span, 25]].forEach(([sideX, sideZ, width, depth]) => shape.box(width, 10, depth, sideX * (span / 2 - 12.5), 0, sideZ * (deep / 2 - 12.5), stone));
      [-1, 1].forEach((step) => {
        shape.add(new THREE.TorusGeometry(0.3, 0.02, 8, 20, Math.PI).rotateY(Math.PI / 2), step * 22, 12, -deep / 2 + 28, shape.mat('#b8c0c2'));
      });
      break;
    }

    case 'grill':
      shape.box(span, 85, deep, 0, 0, 0, body);
      shape.box(span + 6, 5, deep + 6, 0, 85, 0, shape.mat('#7d8482'));
      [-1, 1].forEach((step) => shape.box(12, 50, deep - 8, step * (span / 2 - 6), 90, -3, body));
      shape.box(span, 50, 10, 0, 90, -deep / 2 + 6, body);
      shape.box(span - 26, 6, deep - 26, 0, 90, 2, shape.mat('#c2512f', 0.35));
      [-20, -7, 7, 20].forEach((x) => shape.box(1.5, 1.5, deep - 10, x, 108, 4, shape.mat('#b8c0c2')));
      shape.add(new THREE.CylinderGeometry(0.3, 0.68, 0.34, 4).rotateY(Math.PI / 4), 0, 157, -4, body);
      shape.box(38, height - 172, 34, 0, 172, -4, body);
      break;
    case 'bench':
      [0, 1, 2, 3].forEach((step) => shape.box(span, 3, 9, 0, 42, -12 + step * 11, body));
      [0, 1, 2].forEach((step) => shape.box(span, 8, 3, 0, 50 + step * 11, -deep / 2 + 5, body));
      [-1, 1].forEach((step) => {
        shape.box(5, 42, deep - 12, step * (span / 2 - 14), 0, 2, shape.mat('#59646a'));
        shape.box(5, 42, 4, step * (span / 2 - 14), 40, -deep / 2 + 2.5, shape.mat('#59646a'));
      });
      break;
    case 'tree':
    case 'bush': {
      const tree = item.type === 'tree';

      if (tree) {
        shape.rod(16, 330, 0, 0, 0, shape.mat('#7a5f48'), 8);
      }

      const size = span * 0.0031;

      for (let index = 0; index < (tree ? 9 : 5); index += 1) {
        const geometry = new THREE.IcosahedronGeometry(size * (0.8 + ((index * 5) % 4) * 0.12), 4);
        const at = geometry.attributes.position;

        for (let vertex = 0; vertex < at.count; vertex += 1) {
          const [x, y, z] = [at.getX(vertex), at.getY(vertex), at.getZ(vertex)];
          const bump = 1 + 0.1 * Math.sin(x * 19 + index) * Math.sin(y * 17) + 0.08 * Math.sin(z * 23 + index * 2);
          at.setXYZ(vertex, x * bump, y * bump * 0.85, z * bump);
          const long = Math.hypot(x, y, z);
          geometry.attributes.normal.setXYZ(vertex, x / long, y / long, z / long);
        }

        const turn = index * 2.4;
        const out = index === 0 ? 0 : span * 0.2;
        shape.add(geometry, Math.cos(turn) * out, height - span * (tree ? 0.42 : 0.5) + (index % 3) * span * 0.12 - (index === 0 ? 0 : span * 0.1), Math.sin(turn) * out, body);
      }

      break;
    }

    case 'car':
      shape.box(span, 55, deep, 0, 25, 0, body);
      shape.box(span - 25, 48, deep * 0.5, 0, 80, 15, shape.mat('#a9bcc4'));
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sideX, sideZ]) => {
        shape.add(new THREE.CylinderGeometry(0.32, 0.32, 0.2, 24).rotateZ(Math.PI / 2), sideX * (span / 2 - 10), 32, sideZ * deep * 0.31, shape.mat('#4a5052'));
      });
      break;
    default: {
      const lift = kind.lift ?? 0;
      shape.box(span, height - lift, deep, 0, lift, 0, body);

      if (lift > 0) {
        shape.box(span + 14, 3, deep + 12, 0, lift - 3, 0, wood);
      }

      if (item.watts > 0) {
        shape.box(4, 2, 1, span / 4, lift + (height - lift) * 0.8, deep / 2 + 0.5, shape.mat('#63d596', on ? 1.2 : 0));
      }
    }
  }

  return shape.group;
}

/** Fixed equipment on the wall: x along the wall, z out of it, y = 0 at the electrical point. */
export function applianceModel(device: Device, color: string): THREE.Group {
  const shape = new Shape();
  const white = shape.mat('#e4e6e2');
  const mark = shape.mat(color);
  const name = device.name.toLowerCase();

  if (/chuveiro|shower/.test(name)) {
    shape.add(new THREE.CylinderGeometry(0.015, 0.015, 0.35, 12).rotateX(Math.PI / 2), 0, -8, 17, shape.mat('#aeb6b3'));
    shape.rod(11, 9, 0, -20, 36, white, 7);
    shape.box(9, 9, 3, 0, -4, 1.5, mark);
  } else if (/ar-cond|air cond/.test(name)) {
    shape.box(82, 28, 20, 0, -14, 10, white);
    shape.box(70, 3, 1, 0, -11, 20.4, mark);
  } else if (/lavadora|secadora|lava-lou|washer|dryer/.test(name)) {
    shape.box(60, Math.min(device.height, 85), 60, 0, -device.height, 32, white);
    shape.add(new THREE.TorusGeometry(0.17, 0.02, 8, 32), 0, -device.height + 45, 62, shape.mat('#7d888c'));
    shape.box(9, 13, 3, 0, -6, 1.5, mark);
  } else if (/banheira|bathtub/.test(name)) {
    shape.box(160, 50, 75, 0, -device.height, 38, white);
    shape.box(140, 1, 56, 0, -device.height + 50, 38, shape.mat('#a8c8d2'));
  } else if (/cooktop/.test(name)) {
    shape.box(60, 4, 52, 0, 90 - device.height, 30, shape.mat('#4a5357'));
    shape.box(70, 88, 56, 0, -device.height, 29, white);
  } else {
    shape.box(48, 30, 34, 0, -15, 18, white);
    shape.box(30, 18, 1, -6, -9, 35.4, shape.mat('#59646a'));
    shape.box(5, 5, 1, 18, 2, 35.4, mark);
  }

  return shape.group;
}
