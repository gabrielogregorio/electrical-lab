import * as THREE from 'three';
import { ITEMS } from '../house/items';
import type { Device, Item } from '../house/model';

const M = 0.01;

class Shape {
  readonly group = new THREE.Group();

  mat(color: string, glow = 0): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...(glow > 0 ? { emissive: color, emissiveIntensity: glow } : {}) });
  }

  /** Sizes and positions in cm; y is the bottom. */
  box(w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material): THREE.Mesh {
    return this.add(new THREE.BoxGeometry(w * M, h * M, d * M), x, y + h / 2, z, m);
  }

  rod(r: number, h: number, x: number, y: number, z: number, m: THREE.Material, top = r): THREE.Mesh {
    return this.add(new THREE.CylinderGeometry(top * M, r * M, h * M, 24), x, y + h / 2, z, m);
  }

  add(g: THREE.BufferGeometry, x: number, y: number, z: number, m: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x * M, y * M, z * M);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);

    return mesh;
  }

  table(w: number, d: number, h: number, m: THREE.Material): void {
    this.box(w, 4, d, 0, h - 4, 0, m);
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => this.box(5, h - 4, 5, a * (w / 2 - 5), 0, b * (d / 2 - 5), m));
  }

  screen(w: number, h: number, y: number, z: number, on: boolean): void {
    this.box(w, h, 4, 0, y, z, this.mat('#30383c'));
    this.box(w - 5, h - 5, 1, 0, y + 2.5, z + 2.3, on ? this.mat('#5f9fc4', 0.7) : this.mat('#4a5357'));
  }
}

/** Furniture or gadget standing on the floor (y = 0). `ceiling` is the height of the room. */
export function itemModel(item: Item, ceiling: number): THREE.Group {
  const k = ITEMS[item.type];
  const s = new Shape();
  const { w, d, h } = k;
  const tint = item.color ?? k.color;
  const body = s.mat(tint);
  const wood = s.mat('#a37a55');
  const pale = s.mat('#e4e2da');
  const on = item.on && item.watts > 0;

  switch (item.type) {
    case 'pcgamer':
      s.table(w, d, 75, wood);
      s.screen(70, 40, 88, -15, on);
      s.box(20, 13, 15, 0, 75, -15, body);
      s.box(45, 3, 15, -5, 75, 15, body);
      s.box(20, 44, 42, w / 2 - 16, 75, -4, body);
      [0, 1, 2].forEach((n) => s.box(12, 11, 1, w / 2 - 16, 79 + n * 13, 17.6, s.mat(['#d95926', '#3987e5', '#199e70'][n], on ? 1.1 : 0)));
      s.box(48, 8, 48, -5, 45, d / 2 + 25, body);
      s.box(46, 65, 8, -5, 53, d / 2 + 47, body);
      s.rod(4, 40, -5, 5, d / 2 + 25, body);
      s.rod(28, 5, -5, 0, d / 2 + 25, body, 6);
      break;
    case 'notebook':
      s.table(w, d, 75, wood);
      s.box(36, 2, 25, 0, 75, 4, body);
      s.screen(36, 23, 77, -9, on);
      break;
    case 'tv':
      s.box(w, 45, d, 0, 0, 0, wood);
      s.screen(w * 0.95, h - 52, 52, 0, on);
      s.box(35, 7, 18, 0, 45, 0, body);
      break;
    case 'monitor':
      s.screen(w, 36, 84, 0, on);
      s.box(18, 10, 15, 0, 75, 0, body);
      break;
    case 'videogame':
      s.box(w, 40, d, 0, 0, 0, wood);
      s.box(30, 7, 24, 0, 40, 0, body);
      s.box(12, 1, 1, 0, 43, 12.5, s.mat('#3987e5', on ? 1.2 : 0));
      s.box(15, 4, 9, 12, 47, 2, pale);
      break;
    case 'ventilador': {
      s.rod(20, 4, 0, 0, 0, body);
      s.rod(2.5, h - 25, 0, 4, 0, body);
      s.add(new THREE.TorusGeometry(0.21, 0.012, 8, 36), 0, h - 21, 6, body);
      [0, 1, 2].forEach((n) => {
        s.add(new THREE.BoxGeometry(0.1, 0.17, 0.01).translate(0, 0.1, 0), 0, h - 21, 6, pale).rotation.z = (n * 2 * Math.PI) / 3;
      });
      s.add(new THREE.CylinderGeometry(0.05, 0.05, 0.14, 16).rotateX(Math.PI / 2), 0, h - 21, 0, body);
      break;
    }

    case 'ventiladorteto':
      s.rod(2, 20, 0, ceiling - 20, 0, pale);
      s.rod(11, 12, 0, ceiling - 32, 0, pale);
      [0, 1, 2, 3].forEach((n) => {
        s.add(new THREE.BoxGeometry(0.48, 0.012, 0.13).translate(0.34, 0, 0), 0, ceiling - 26, 0, body).rotation.y = (n * Math.PI) / 2;
      });
      s.rod(9, 7, 0, ceiling - 39, 0, s.mat('#fff1cf', on ? 0.7 : 0), 10);
      break;
    case 'aquecedor':
      s.box(w, h, d * 0.6, 0, 0, 0, body);
      [12, 22, 32].forEach((y) => s.box(w - 10, 4, 1, 0, y, d * 0.31, s.mat('#ef6a34', on ? 1.2 : 0)));
      break;
    case 'geladeira':
      s.box(w, h, d, 0, 0, 0, body);
      s.box(w - 1, 1, 1, 0, 120, d / 2, s.mat('#8a938f'));
      s.box(3, 40, 4, -w / 2 + 8, 70, d / 2 + 2, s.mat('#8a938f'));
      s.box(3, 25, 4, -w / 2 + 8, 130, d / 2 + 2, s.mat('#8a938f'));
      break;
    case 'fogao':
      s.box(w, h - 3, d, 0, 0, 0, body);
      s.box(w - 12, 35, 1, 0, 25, d / 2 + 0.6, s.mat('#59646a'));
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => s.rod(9, 3, a * 15, h - 3, b * 15, s.mat('#59646a')));
      break;
    case 'ferro':
      s.box(w, 4, d, 0, h - 8, 0, s.mat('#b8c4cc'));
      s.add(new THREE.BoxGeometry(0.04, 0.95, 0.04), 0, (h - 8) / 2, 0, body).rotation.z = 0.6;
      s.add(new THREE.BoxGeometry(0.04, 0.95, 0.04), 0, (h - 8) / 2, 0, body).rotation.z = -0.6;
      s.box(22, 11, 11, 20, h - 4, 0, body);
      break;
    case 'abajur':
      s.rod(9, 3, 0, 0, 0, wood);
      s.rod(1.5, 72, 0, 3, 0, wood);
      s.rod(15, 25, 0, 75, 0, s.mat(tint, on ? 0.8 : 0), 10);
      break;
    case 'cama':
    case 'camasolteiro':
      s.box(w, 28, d, 0, 0, 0, wood);
      s.box(w - 4, 20, d - 6, 0, 28, 1, pale);
      s.box(w - 2, 4, d * 0.62, 0, 47, d * 0.17, body);
      s.box(w, 95, 5, 0, 0, -d / 2 + 2.5, wood);
      (item.type === 'cama' ? [-w / 4, w / 4] : [0]).forEach((x) => s.box(50, 10, 32, x, 48, -d / 2 + 26, pale));
      break;
    case 'sofa':
      s.box(w, 40, d, 0, 0, 0, body);
      s.box(w, 40, 22, 0, 40, -d / 2 + 11, body);
      [-1, 1].forEach((n) => s.box(18, 20, d, n * (w / 2 - 9), 40, 0, body));
      break;
    case 'mesa':
      s.table(w, d, h, body);
      break;
    case 'armario':
      s.box(w, h, d, 0, 0, 0, body);
      [-1, 0, 1].forEach((n) => s.box(1, h - 12, 1, (n * w) / 3 - w / 6 + w / 6, 6, d / 2 + 0.4, s.mat('#6f5a45')));
      break;
    case 'pia':
      s.box(w, h - 5, d, 0, 0, 0, wood);
      s.box(w, 5, d, 0, h - 5, 0, body);
      s.box(45, 1, 34, 0, h, 2, s.mat('#8a938f'));
      s.rod(1.5, 25, 0, h, -d / 2 + 8, s.mat('#8a938f'));
      break;
    case 'vaso':
      s.rod(13, 38, 0, 0, 10, body, 19);
      s.box(36, 36, 17, 0, 39, -d / 2 + 9, body);
      break;
    case 'box': {
      const glass = new THREE.MeshStandardMaterial({ color: tint, transparent: true, opacity: 0.35, roughness: 0.2 });
      s.box(w, 4, d, 0, 0, 0, pale);
      s.box(w, h, 1, 0, 4, d / 2, glass);
      s.box(1, h, d, -w / 2, 4, 0, glass);
      break;
    }

    case 'escada': {
      const steps = 16;

      for (let n = 0; n < steps; n += 1) {
        s.box(w, ((n + 1) * ceiling) / steps, d / steps, 0, 0, d / 2 - ((n + 0.5) * d) / steps, body);
      }

      break;
    }

    case 'fliperama': {
      const trim = s.mat('#e0b13a', on ? 0.5 : 0);
      s.box(w, 95, d - 10, 0, 0, -5, body);
      s.box(w, 80, d - 38, 0, 95, -19, body);
      [-1, 1].forEach((n) => s.box(3, h, d - 8, n * (w / 2 - 1.5), 0, -4, body));
      s.box(w - 10, 44, 2, 0, 106, 3, s.mat('#5f9fc4', on ? 0.8 : 0.1)).rotation.x = -0.22;
      s.box(w - 8, 14, 3, 0, 158, 4, trim);
      s.box(w - 7, 4, 26, 0, 95, 18, s.mat('#3a4046'));
      [-14, 10].forEach((x) => {
        s.rod(0.9, 9, x - 4, 99, 18, pale);
        s.add(new THREE.SphereGeometry(0.022, 14, 10), x - 4, 109, 18, s.mat('#c9402f'));
        [0, 1, 2].forEach((n) => s.rod(1.6, 1.5, x + 4 + n * 4.5, 99, 17 + (n % 2) * 4, s.mat(['#e0b13a', '#3987e5', '#4fae6a'][n])));
      });
      break;
    }

    case 'cockpit': {
      const frame = s.mat('#59646a');
      [-1, 1].forEach((n) => s.box(6, 6, d, n * (w / 2 - 6), 4, 0, frame));
      s.box(w, 6, 6, 0, 4, -d / 2 + 12, frame);
      s.box(48, 14, 50, 0, 22, 40, body);
      s.box(48, 70, 12, 0, 32, 66, body).rotation.x = 0.28;
      s.box(26, 18, 11, 0, 98, 80, body).rotation.x = 0.28;
      [-1, 1].forEach((n) => s.box(5, 62, 5, n * (w / 2 - 6), 10, -20, frame));
      s.box(w - 8, 5, 10, 0, 70, -20, frame);
      s.add(new THREE.TorusGeometry(0.15, 0.018, 10, 32), 0, 78, -4, s.mat('#3a4046')).rotation.x = -0.3;
      s.box(22, 3, 3, 0, 76.5, -4, s.mat('#3a4046'));
      [-9, 0, 9].forEach((x) => s.box(6, 14, 2, x, 14, -48, pale).rotateX(-0.5));
      s.box(70, 40, 4, 0, 84, -d / 2 + 14, s.mat('#30383c'));
      s.box(66, 36, 1, 0, 86, -d / 2 + 16.4, s.mat('#5f9fc4', on ? 0.7 : 0.05));
      s.box(6, 80, 6, 0, 6, -d / 2 + 11, frame);
      break;
    }

    case 'retro':
      s.box(w, 45, d, 0, 0, 0, wood);
      s.box(56, 46, 40, -8, 45, -3, body);
      s.box(40, 32, 2, -13, 52, 17.5, s.mat('#6fa3b8', on ? 0.6 : 0.05));
      [0, 1].forEach((n) => s.add(new THREE.CylinderGeometry(0.018, 0.018, 0.02, 14).rotateX(Math.PI / 2), 14, 78 - n * 9, 17.5, pale));
      [-1, 1].forEach((n) => {
        s.rod(0.4, 34, -8 + n * 8, 90, -5, s.mat('#b9c0be')).rotation.z = -n * 0.45;
      });
      s.box(24, 6, 18, 30, 45, 4, s.mat('#c9c6bc'));
      s.box(10, 2, 3, 30, 51, 2, s.mat('#6b6f74'));
      s.box(12, 2.5, 5, 30, 45, 20, s.mat('#6b6f74'));
      break;
    case 'guardaroupa':
      s.box(w, h, d, 0, 0, 0, body);
      [0, 1, 2, 3].forEach((n) => {
        const x = -w / 2 + ((n + 0.5) * w) / 4;
        s.box(w / 4 - 1.2, h - 14, 1.6, x, 8, d / 2 + 0.8, body);
        s.box(1.6, 26, 2.4, x + (n % 2 ? -1 : 1) * (w / 8 - 5), 95, d / 2 + 2.6, s.mat('#8a938f'));
      });
      break;
    case 'criado':
      s.box(w, h - 10, d, 0, 10, 0, body);
      [0, 1].forEach((n) => {
        s.box(w - 5, 16, 1.4, 0, 13 + n * 18, d / 2 + 0.7, body);
        s.box(10, 1.6, 2, 0, 20 + n * 18, d / 2 + 2, s.mat('#8a938f'));
      });
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => s.box(3, 10, 3, a * (w / 2 - 3), 0, b * (d / 2 - 3), body));
      break;
    case 'cadeira':
      s.box(w - 3, 4, d - 6, 0, 42, 2, body);
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => s.box(3.5, 42, 3.5, a * (w / 2 - 4), 0, b * (d / 2 - 5), body));
      [-1, 1].forEach((n) => s.box(3.5, 44, 3.5, n * (w / 2 - 4), 46, -d / 2 + 5, body));
      [58, 70, 82].forEach((y) => s.box(w - 8, 6, 2, 0, y, -d / 2 + 5, body));
      break;
    case 'poltrona':
      s.box(w, 26, d - 6, 0, 10, 3, body);
      s.box(w - 36, 12, d - 28, 0, 36, 10, body);
      s.box(w - 8, 56, 20, 0, 34, -d / 2 + 13, body).rotation.x = -0.12;
      [-1, 1].forEach((n) => s.box(17, 28, d - 10, n * (w / 2 - 8.5), 34, 3, body));
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => s.rod(2, 10, a * (w / 2 - 8), 0, b * (d / 2 - 12), wood, 2.6));
      break;
    case 'mesacentro':
      s.table(w, d, h, body);
      s.box(24, 3, 17, -20, h, 4, s.mat('#6f93b5'));
      s.box(21, 2.5, 15, -20, h + 3, 4, s.mat('#e3b04b')).rotation.y = 0.2;
      break;
    case 'estante': {
      const books = ['#b34a3c', '#3e5c76', '#e3b04b', '#6f8a5e', '#d9d2c2', '#7a5c86', '#cf7a4a'];
      [-1, 1].forEach((n) => s.box(3, h, d, n * (w / 2 - 1.5), 0, 0, body));
      s.box(w, h, 1.5, 0, 0, -d / 2 + 0.8, body);

      for (let n = 0; n <= 5; n += 1) {
        const y = n * ((h - 3) / 5);
        s.box(w - 6, 3, d, 0, y, 0, body);

        for (let x = -w / 2 + 6, q = n * 3; n < 5 && x < w / 2 - 12 - ((n * 17) % 30); q += 1) {
          const thick = 2.6 + ((q * 7) % 4) * 0.8;
          s.box(thick - 0.3, 21 + ((q * 5) % 4) * 2.4, 19, x + thick / 2, y + 3, -3, s.mat(books[(q * 3 + n) % books.length]));
          x += thick;
        }
      }

      break;
    }

    case 'tapete':
      s.box(w, 1.2, d, 0, 0, 0, body);
      s.box(w - 24, 0.4, d - 24, 0, 1.2, 0, pale);
      s.box(w - 34, 0.4, d - 34, 0, 1.6, 0, body);
      break;
    case 'planta': {
      const leaf = s.mat('#5f8a4c');
      leaf.side = THREE.DoubleSide;
      s.rod(12, 34, 0, 0, 0, body, 18);
      s.rod(16.5, 1, 0, 33, 0, s.mat('#6b5644'));

      for (let n = 0; n < 15; n += 1) {
        const long = 0.5 + ((n * 7) % 5) * 0.09;
        const g = new THREE.PlaneGeometry(0.13, long, 2, 6).translate(0, long / 2, 0);
        const at = g.attributes.position;

        for (let q = 0; q < at.count; q += 1) {
          const t = at.getY(q) / long;
          at.setXYZ(q, at.getX(q) * Math.sin(Math.PI * Math.min(t * 0.9 + 0.12, 1)), at.getY(q) * (1 - 0.22 * t), t * t * (0.16 + (n % 4) * 0.08));
        }

        g.computeVertexNormals();
        s.add(g, 0, 34, 0, leaf).rotation.y = n * 2.4;
      }

      break;
    }

    case 'quadro': {
      const y = k.lift!;
      s.box(w, h - y, 3, 0, y, -0.5, wood);
      s.box(w - 7, h - y - 7, 1, 0, y + 3.5, 1.4, pale);
      s.box(w - 24, (h - y) * 0.36, 0.5, 0, y + 11, 2, body);
      s.add(new THREE.CylinderGeometry(0.085, 0.085, 0.004, 28).rotateX(Math.PI / 2), w * 0.16, y + (h - y) * 0.66, 2.1, s.mat('#e0a04a'));
      break;
    }

    case 'espelho': {
      const y = k.lift!;
      s.box(w, h - y, 3, 0, y, -0.5, wood);
      s.box(w - 6, h - y - 6, 1, 0, y + 3, 1.3, new THREE.MeshStandardMaterial({ color: tint, metalness: 0.9, roughness: 0.08 }));
      break;
    }

    case 'sinuca':
      s.box(w, 18, d, 0, 62, 0, wood);
      s.box(w - 20, 1, d - 20, 0, 80, 0, body);
      [[-1, 0, 6, d], [1, 0, 6, d], [0, -1, w, 6], [0, 1, w, 6]].forEach(([a, b, q, r]) => s.box(q, 4, r, a * (w / 2 - 3), 80, b * (d / 2 - 3), wood));
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => s.box(13, 62, 13, a * (w / 2 - 14), 0, b * (d / 2 - 14), wood));
      [-1, 0, 1].forEach((a) => [-1, 1].forEach((b) => s.rod(5.5, 0.6, a * (w / 2 - 9), 81, b * (d / 2 - 9), s.mat('#4a4f50'))));

      for (let n = 0; n < 10; n += 1) {
        const row = [0, 1, 1, 2, 2, 2, 3, 3, 3, 3][n];
        s.add(new THREE.SphereGeometry(0.028, 16, 12), 38 + row * 5, 83.8, ([0, 0, 1, 0, 1, 2, 0, 1, 2, 3][n] - row / 2) * 5.8, s.mat(['#e3b04b', '#3e5c76', '#b34a3c', '#7a5c86', '#cf7a4a', '#4fae6a'][n % 6]));
      }

      s.add(new THREE.SphereGeometry(0.028, 16, 12), -55, 83.8, 0, pale);
      break;
    case 'piscina': {
      const water = new THREE.MeshStandardMaterial({ color: tint, roughness: 0.08, metalness: 0.1 });
      const stone = s.mat('#d9d2c2');
      s.box(w - 40, 5, d - 40, 0, 0, 0, water);
      [[-1, 0, 25, d], [1, 0, 25, d], [0, -1, w, 25], [0, 1, w, 25]].forEach(([a, b, q, r]) => s.box(q, 10, r, a * (w / 2 - 12.5), 0, b * (d / 2 - 12.5), stone));
      [-1, 1].forEach((n) => {
        s.add(new THREE.TorusGeometry(0.3, 0.02, 8, 20, Math.PI).rotateY(Math.PI / 2), n * 22, 12, -d / 2 + 28, s.mat('#b8c0c2'));
      });
      break;
    }

    case 'churrasqueira':
      s.box(w, 85, d, 0, 0, 0, body);
      s.box(w + 6, 5, d + 6, 0, 85, 0, s.mat('#7d8482'));
      [-1, 1].forEach((n) => s.box(12, 50, d - 8, n * (w / 2 - 6), 90, -3, body));
      s.box(w, 50, 10, 0, 90, -d / 2 + 6, body);
      s.box(w - 26, 6, d - 26, 0, 90, 2, s.mat('#c2512f', 0.35));
      [-20, -7, 7, 20].forEach((x) => s.box(1.5, 1.5, d - 10, x, 108, 4, s.mat('#b8c0c2')));
      s.add(new THREE.CylinderGeometry(0.3, 0.68, 0.34, 4).rotateY(Math.PI / 4), 0, 157, -4, body);
      s.box(38, h - 172, 34, 0, 172, -4, body);
      break;
    case 'banco':
      [0, 1, 2, 3].forEach((n) => s.box(w, 3, 9, 0, 42, -12 + n * 11, body));
      [0, 1, 2].forEach((n) => s.box(w, 8, 3, 0, 50 + n * 11, -d / 2 + 5, body));
      [-1, 1].forEach((n) => {
        s.box(5, 42, d - 12, n * (w / 2 - 14), 0, 2, s.mat('#59646a'));
        s.box(5, 42, 4, n * (w / 2 - 14), 40, -d / 2 + 2.5, s.mat('#59646a'));
      });
      break;
    case 'arvore':
    case 'arbusto': {
      const tree = item.type === 'arvore';

      if (tree) {
        s.rod(16, 330, 0, 0, 0, s.mat('#7a5f48'), 8);
      }

      const size = w * 0.0031;

      for (let n = 0; n < (tree ? 9 : 5); n += 1) {
        const g = new THREE.IcosahedronGeometry(size * (0.8 + ((n * 5) % 4) * 0.12), 4);
        const at = g.attributes.position;

        for (let q = 0; q < at.count; q += 1) {
          const [x, y, z] = [at.getX(q), at.getY(q), at.getZ(q)];
          const bump = 1 + 0.1 * Math.sin(x * 19 + n) * Math.sin(y * 17) + 0.08 * Math.sin(z * 23 + n * 2);
          at.setXYZ(q, x * bump, y * bump * 0.85, z * bump);
          const long = Math.hypot(x, y, z);
          g.attributes.normal.setXYZ(q, x / long, y / long, z / long);
        }

        const turn = n * 2.4;
        const out = n === 0 ? 0 : w * 0.2;
        s.add(g, Math.cos(turn) * out, h - w * (tree ? 0.42 : 0.5) + (n % 3) * w * 0.12 - (n === 0 ? 0 : w * 0.1), Math.sin(turn) * out, body);
      }

      break;
    }

    case 'carro':
      s.box(w, 55, d, 0, 25, 0, body);
      s.box(w - 25, 48, d * 0.5, 0, 80, 15, s.mat('#a9bcc4'));
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => {
        s.add(new THREE.CylinderGeometry(0.32, 0.32, 0.2, 24).rotateZ(Math.PI / 2), a * (w / 2 - 10), 32, b * d * 0.31, s.mat('#4a5052'));
      });
      break;
    default: {
      const lift = k.lift ?? 0;
      s.box(w, h - lift, d, 0, lift, 0, body);

      if (lift > 0) {
        s.box(w + 14, 3, d + 12, 0, lift - 3, 0, wood);
      }

      if (item.watts > 0) {
        s.box(4, 2, 1, w / 4, lift + (h - lift) * 0.8, d / 2 + 0.5, s.mat('#63d596', on ? 1.2 : 0));
      }
    }
  }

  return s.group;
}

/** Fixed equipment on the wall: x along the wall, z out of it, y = 0 at the electrical point. */
export function applianceModel(d: Device, color: string): THREE.Group {
  const s = new Shape();
  const white = s.mat('#e4e6e2');
  const mark = s.mat(color);
  const name = d.name.toLowerCase();

  if (name.includes('chuveiro')) {
    s.add(new THREE.CylinderGeometry(0.015, 0.015, 0.35, 12).rotateX(Math.PI / 2), 0, -8, 17, s.mat('#aeb6b3'));
    s.rod(11, 9, 0, -20, 36, white, 7);
    s.box(9, 9, 3, 0, -4, 1.5, mark);
  } else if (name.includes('ar-cond')) {
    s.box(82, 28, 20, 0, -14, 10, white);
    s.box(70, 3, 1, 0, -11, 20.4, mark);
  } else if (name.includes('lavadora') || name.includes('secadora') || name.includes('lava-lou')) {
    s.box(60, Math.min(d.height, 85), 60, 0, -d.height, 32, white);
    s.add(new THREE.TorusGeometry(0.17, 0.02, 8, 32), 0, -d.height + 45, 62, s.mat('#7d888c'));
    s.box(9, 13, 3, 0, -6, 1.5, mark);
  } else if (name.includes('banheira')) {
    s.box(160, 50, 75, 0, -d.height, 38, white);
    s.box(140, 1, 56, 0, -d.height + 50, 38, s.mat('#a8c8d2'));
  } else if (name.includes('cooktop')) {
    s.box(60, 4, 52, 0, 90 - d.height, 30, s.mat('#4a5357'));
    s.box(70, 88, 56, 0, -d.height, 29, white);
  } else {
    s.box(48, 30, 34, 0, -15, 18, white);
    s.box(30, 18, 1, -6, -9, 35.4, s.mat('#59646a'));
    s.box(5, 5, 1, 18, 2, 35.4, mark);
  }

  return s.group;
}
