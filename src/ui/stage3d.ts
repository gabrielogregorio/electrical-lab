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
  pick: (event: { clientX: number; clientY: number }, targets: THREE.Object3D[]) => THREE.Intersection[];
  png: () => Promise<Blob>;
  dispose: () => void;
}

/** Renderer, light, camera and mouse shared by the 3D views. Throws when the browser has no WebGL. */
export function createStage(el: HTMLElement, options: { background: string; center: [number, number]; span: number; sky?: number; reflections?: number; onRender?: () => void }): Stage {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  el.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(options.background);
  const [cx, cz] = options.center;
  const { span } = options;
  let room: THREE.WebGLRenderTarget | null = null;

  if (options.reflections) {
    // Photographic response: bright metal keeps its shape instead of turning into a white patch.
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 0.92;
    const maker = new THREE.PMREMGenerator(renderer);
    room = maker.fromScene(new RoomEnvironment(), 0.03);
    maker.dispose();
    scene.environment = room.texture;
    scene.environmentIntensity = options.reflections;
  }

  // Strong sky light keeps the shadows grey.
  scene.add(new THREE.HemisphereLight('#ffffff', '#b9b2a4', options.sky ?? 2.1));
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
    options.onRender?.();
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
    pick: (event, targets) => {
      const bounds = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((event.clientX - bounds.left) / bounds.width) * 2 - 1, 1 - ((event.clientY - bounds.top) / bounds.height) * 2), camera);

      return ray.intersectObjects(targets, true);
    },
    png: () => {
      render();

      return new Promise((resolve, reject) => renderer.domElement.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(tr('The browser did not produce the image.')))), 'image/png'));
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
  root.traverse((object) => {
    if (object instanceof THREE.Mesh || object instanceof THREE.Sprite) {
      object.geometry.dispose();

      for (const material of (Array.isArray(object.material) ? object.material : [object.material]) as THREE.MeshStandardMaterial[]) {
        [material.map, material.bumpMap, material.metalnessMap, material.roughnessMap].forEach((texture) => texture?.dispose());
        material.dispose();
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
  root.traverse((object) => {
    if (object.visible && (object instanceof THREE.Sprite || object instanceof THREE.InstancedMesh)) {
      hidden.push(object);

      if (object instanceof THREE.InstancedMesh) {
        sources.push(object);
      }
    }
  });
  const plain = new THREE.Group();
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color('#ffffff');
  const materials = new Map<string, THREE.Material>();

  for (const instancedMesh of sources) {
    for (let index = 0; index < instancedMesh.count; index += 1) {
      instancedMesh.getMatrixAt(index, matrix);

      if (instancedMesh.instanceColor) {
        instancedMesh.getColorAt(index, color);
      }

      const key = color.getHexString();
      const material = materials.get(key) ?? new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
      materials.set(key, material);
      const mesh = new THREE.Mesh(instancedMesh.geometry, material);
      mesh.applyMatrix4(matrix);
      plain.add(mesh);
    }
  }

  hidden.forEach((object) => {
    object.visible = false;
  });
  root.add(plain);

  try {
    return await use();
  } finally {
    root.remove(plain);
    materials.forEach((material) => material.dispose());
    hidden.forEach((object) => {
      object.visible = true;
    });
  }
}

/** Binary glTF, which Blender, Windows and most viewers open. */
export async function toGlb(root: THREE.Object3D): Promise<Blob> {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const data = await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: true });

  return new Blob([data as ArrayBuffer], { type: 'model/gltf-binary' });
}

function paint(canvas: CanvasRenderingContext2D, lines: string[], color: string, ground: string | null, width: number, height: number): void {
  canvas.clearRect(0, 0, width, height);

  if (ground) {
    canvas.fillStyle = ground;
    canvas.beginPath();
    canvas.roundRect(0, 0, width, height, 10);
    canvas.fill();
  }

  canvas.fillStyle = color;
  canvas.font = '500 34px "IBM Plex Mono", monospace';
  canvas.textAlign = 'center';
  canvas.textBaseline = 'middle';
  lines.forEach((line, index) => canvas.fillText(line, width / 2, 26 + 40 * index, width - 12));
}

export interface TextArt {
  texture: THREE.CanvasTexture;
  aspect: number;
  write: (lines: string[]) => void;
}

export function textArt(lines: string[], color: string, ground: string | null = null, minimum = 0): TextArt {
  const canvas = document.createElement('canvas');
  const otherCanvas = canvas.getContext('2d')!;
  otherCanvas.font = '500 34px "IBM Plex Mono", monospace';
  canvas.width = Math.ceil(Math.max(minimum, ...lines.map((line) => otherCanvas.measureText(line).width)) + 26);
  canvas.height = 12 + 40 * lines.length;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  let shown = '';
  const write = (next: string[]): void => {
    if (next.join('\n') !== shown) {
      shown = next.join('\n');
      paint(otherCanvas, next, color, ground, canvas.width, canvas.height);
      texture.needsUpdate = true;
    }
  };
  write(lines);

  return { texture, aspect: canvas.width / canvas.height, write };
}

export function label(lines: string[], height: number, color = '#e4ece8', ground: string | null = 'rgba(24,32,28,.82)'): THREE.Sprite & { write?: (text: string[]) => void } {
  const art = textArt(lines, color, ground);
  const sprite: THREE.Sprite & { write?: (text: string[]) => void } = new THREE.Sprite(new THREE.SpriteMaterial({ map: art.texture, depthTest: false, transparent: true }));
  sprite.scale.set(height * lines.length * art.aspect, height * lines.length, 1);
  sprite.renderOrder = 5;
  sprite.write = art.write;

  return sprite;
}
