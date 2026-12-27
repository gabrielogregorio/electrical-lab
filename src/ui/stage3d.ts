import { tr } from '../i18n';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export interface Stage {
  scene: THREE.Scene;
  sun: THREE.DirectionalLight;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  canvas: HTMLCanvasElement;
  render: () => void;
  /** What sits under a point of the screen, nearest first. */
  pick: (e: { clientX: number; clientY: number }, targets: THREE.Object3D[]) => THREE.Intersection[];
  png: () => Promise<Blob>;
  dispose: () => void;
}

/** Renderer, light, camera and mouse shared by the 3D views. Throws when the browser has no WebGL. */
export function createStage(el: HTMLElement, o: { background: string; center: [number, number]; span: number; sky?: number; reflections?: number; onRender?: () => void }): Stage {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  el.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(o.background);
  const [cx, cz] = o.center;
  const { span } = o;
  let room: THREE.WebGLRenderTarget | null = null;

  if (o.reflections) {
    // Photographic response: bright metal keeps its shape instead of turning into a white patch.
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 0.92;
    const maker = new THREE.PMREMGenerator(renderer);
    room = maker.fromScene(new RoomEnvironment(), 0.03);
    maker.dispose();
    scene.environment = room.texture;
    scene.environmentIntensity = o.reflections;
  }

  // Strong sky light keeps the shadows grey.
  scene.add(new THREE.HemisphereLight('#ffffff', '#b9b2a4', o.sky ?? 2.1));
  const sun = new THREE.DirectionalLight('#fff3df', 1.5);
  sun.position.set(cx - span * 0.5, span * 1.3, cz + span * 0.6);
  sun.target.position.set(cx, 0, cz);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span, far: span * 4 });
  scene.add(sun, sun.target);
  const camera = new THREE.PerspectiveCamera(42, 1, span / 200, span * 12);
  camera.position.set(cx + span * 0.35, span * 1.05, cz + span * 1.05);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.maxPolarAngle = Math.PI / 2 - 0.02;
  const render = (): void => {
    o.onRender?.();
    renderer.render(scene, camera);
  };
  controls.addEventListener('change', render);
  const observer = new ResizeObserver(() => {
    renderer.setSize(el.clientWidth, el.clientHeight);
    camera.aspect = el.clientWidth / Math.max(el.clientHeight, 1);
    camera.updateProjectionMatrix();
    render();
  });
  observer.observe(el);
  camera.aspect = el.clientWidth / Math.max(el.clientHeight, 1);
  const ray = new THREE.Raycaster();

  return {
    scene,
    sun,
    camera,
    controls,
    canvas: renderer.domElement,
    render,
    pick: (e, targets) => {
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);

      return ray.intersectObjects(targets, true);
    },
    png: () => {
      render();

      return new Promise((resolve, reject) => renderer.domElement.toBlob((b) => (b ? resolve(b) : reject(new Error(tr('The browser did not produce the image.')))), 'image/png'));
    },
    dispose: () => {
      observer.disconnect();
      controls.dispose();
      room?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

export function release(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) {
      o.geometry.dispose();

      for (const m of (Array.isArray(o.material) ? o.material : [o.material]) as THREE.MeshStandardMaterial[]) {
        [m.map, m.bumpMap, m.metalnessMap, m.roughnessMap].forEach((t) => t?.dispose());
        m.dispose();
      }
    }
  });
}

/**
 * Swaps what other programs do not read (instances, camera-facing labels) for plain meshes, runs `use` and puts everything back.
 */
export async function baked<T>(root: THREE.Object3D, use: () => Promise<T>): Promise<T> {
  const hidden: THREE.Object3D[] = [];
  const sources: THREE.InstancedMesh[] = [];
  root.traverse((o) => {
    if (o.visible && (o instanceof THREE.Sprite || o instanceof THREE.InstancedMesh)) {
      hidden.push(o);

      if (o instanceof THREE.InstancedMesh) {
        sources.push(o);
      }
    }
  });
  const plain = new THREE.Group();
  const m = new THREE.Matrix4();
  const c = new THREE.Color('#ffffff');
  const materials = new Map<string, THREE.Material>();

  for (const s of sources) {
    for (let k = 0; k < s.count; k += 1) {
      s.getMatrixAt(k, m);

      if (s.instanceColor) {
        s.getColorAt(k, c);
      }

      const key = c.getHexString();
      const material = materials.get(key) ?? new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 });
      materials.set(key, material);
      const mesh = new THREE.Mesh(s.geometry, material);
      mesh.applyMatrix4(m);
      plain.add(mesh);
    }
  }

  hidden.forEach((o) => {
    o.visible = false;
  });
  root.add(plain);

  try {
    return await use();
  } finally {
    root.remove(plain);
    materials.forEach((q) => q.dispose());
    hidden.forEach((o) => {
      o.visible = true;
    });
  }
}

/** Binary glTF, which Blender, Windows and most viewers open. */
export async function toGlb(root: THREE.Object3D): Promise<Blob> {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const data = await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: true });

  return new Blob([data as ArrayBuffer], { type: 'model/gltf-binary' });
}

function paint(g: CanvasRenderingContext2D, lines: string[], color: string, ground: string | null, w: number, h: number): void {
  g.clearRect(0, 0, w, h);

  if (ground) {
    g.fillStyle = ground;
    g.beginPath();
    g.roundRect(0, 0, w, h, 10);
    g.fill();
  }

  g.fillStyle = color;
  g.font = '500 34px "IBM Plex Mono", monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  lines.forEach((t, k) => g.fillText(t, w / 2, 26 + 40 * k, w - 12));
}

export interface TextArt {
  texture: THREE.CanvasTexture;
  aspect: number;
  write: (lines: string[]) => void;
}

export function textArt(lines: string[], color: string, ground: string | null = null, minimum = 0): TextArt {
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d')!;
  g.font = '500 34px "IBM Plex Mono", monospace';
  canvas.width = Math.ceil(Math.max(minimum, ...lines.map((t) => g.measureText(t).width)) + 26);
  canvas.height = 12 + 40 * lines.length;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  let shown = '';
  const write = (next: string[]): void => {
    if (next.join('\n') !== shown) {
      shown = next.join('\n');
      paint(g, next, color, ground, canvas.width, canvas.height);
      texture.needsUpdate = true;
    }
  };
  write(lines);

  return { texture, aspect: canvas.width / canvas.height, write };
}

/** Text that always faces the camera. */
export function label(lines: string[], height: number, color = '#e4ece8', ground: string | null = 'rgba(24,32,28,.82)'): THREE.Sprite & { write?: (l: string[]) => void } {
  const art = textArt(lines, color, ground);
  const sprite: THREE.Sprite & { write?: (l: string[]) => void } = new THREE.Sprite(new THREE.SpriteMaterial({ map: art.texture, depthTest: false, transparent: true }));
  sprite.scale.set(height * lines.length * art.aspect, height * lines.length, 1);
  sprite.renderOrder = 5;
  sprite.write = art.write;

  return sprite;
}
