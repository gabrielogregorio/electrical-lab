import * as THREE from 'three';
import { ITEMS } from '../house/items';
import { APPLIANCES, newDevice } from '../house/model';
import { applianceModel, itemModel } from './items3d';
import { release } from './stage3d';

const SIZE = 80;

/** Small pictures of the same models the 3D view uses, handed over a few at a time so the page never stops. */
export async function drawThumbs(done: (pictures: [string, string][]) => void): Promise<void> {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(SIZE, SIZE, false);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#ffffff', '#b9b2a4', 2.6));
  const sun = new THREE.DirectionalLight('#fff3df', 1.8);
  sun.position.set(-2, 4, 3);
  scene.add(sun);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
  const jobs: [string, () => THREE.Object3D][] = [
    ...APPLIANCES.map((appliance): [string, () => THREE.Object3D] => [appliance.name, () => applianceModel(newDevice('appliance', appliance), '#a8499c')]),
    ...Object.entries(ITEMS).map(([type, kind]): [string, () => THREE.Object3D] => [type, () => itemModel({ id: '', type, name: '', x: 0, y: 0, turn: 0, floor: 0, watts: kind.watts, plug: '', on: true }, 280)]),
  ];

  try {
    for (let inner = 0; inner < jobs.length; inner += 6) {
      const batch = jobs.slice(inner, inner + 6).map(([name, make]): [string, string] => {
        const model = make();
        scene.add(model);
        const ball = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere());
        camera.position.copy(ball.center).add(new THREE.Vector3(0.75, 0.6, 1).normalize().multiplyScalar(ball.radius * 3));
        camera.lookAt(ball.center);
        camera.updateMatrixWorld();
        // Closes in on what is seen, which is less than the sphere for long and flat things.
        const seen = new THREE.Box3();
        const vector = new THREE.Vector3();
        model.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            const at = object.geometry.getAttribute('position');

            for (let index = 0; index < at.count; index += 1) {
              seen.expandByPoint(vector.fromBufferAttribute(at, index).applyMatrix4(object.matrixWorld).applyMatrix4(camera.matrixWorldInverse));
            }
          }
        });
        const half = (Math.max(seen.max.x - seen.min.x, seen.max.y - seen.min.y) / 2) * 1.06;
        const [x, y] = [(seen.max.x + seen.min.x) / 2, (seen.max.y + seen.min.y) / 2];
        Object.assign(camera, { left: x - half, right: x + half, bottom: y - half, top: y + half, far: ball.radius * 7 });
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
        const url = renderer.domElement.toDataURL();
        scene.remove(model);
        release(model);

        return [name, url];
      });
      done(batch);
      await new Promise((next) => window.setTimeout(next, 0));
    }
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
