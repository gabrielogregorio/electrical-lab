import { tr } from '../i18n';
import { useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { jointKey } from '../board/solder';
import { CATALOG } from '../circuit/catalog';
import { docBounds, transform, type CircuitDoc, type Part } from '../circuit/document';
import { formatValue } from '../circuit/units';
import { BoardScene } from './board3d';
import type { BoardClient } from './boardClient';
import { voltageColor, type CircuitView } from './circuitView';
import { buildPart, type Model } from './parts3d';
import type { SimClient } from './simClient';
import { baked, createStage, label, release, toGlb, type Stage } from './stage3d';
import { useStore, type DocStore } from './store';
import { CheckField } from './widgets';

/** Beyond this the parts become plain blocks, which a graphics card draws all at once. */
const DETAILED = 500;
const DOTS = 4000;

export interface Handle3D {
  fit: () => void;
  png: () => Promise<Blob>;
  glb: () => Promise<Blob>;
  /** Turns the selected part on the board. */
  turn: () => void;
}

interface Shown {
  model: Model;
  text: string;
  tag: THREE.Sprite | null;
}

function tagLines(p: Part): string[] {
  if (p.type === 'text') {
    return [String(p.props.text)];
  }

  if (p.type === 'label') {
    return [String(p.props.name)];
  }

  const show = CATALOG[p.type].props.find((q) => q.key === CATALOG[p.type].show);

  return [show ? `${p.id} ${formatValue(Number(p.props[show.key]), show.unit ?? '')}` : p.id];
}

class Scene3D {
  readonly stage: Stage;
  readonly root = new THREE.Group();
  private readonly models = new Map<string, Shown>();
  private wires: THREE.InstancedMesh | null = null;
  private readonly dots: THREE.InstancedMesh;
  private blocks: THREE.InstancedMesh | null = null;
  private readonly halo: THREE.Mesh;
  private phase = new Float64Array(0);
  private raf = 0;
  private last = performance.now();
  private segments: unknown = null;
  private range = 5;
  names = true;

  constructor(el: HTMLElement, private readonly store: DocStore<CircuitDoc>, private readonly sim: SimClient, private readonly view: () => CircuitView | null) {
    const [a, b, c, d] = docBounds(store.doc);
    const span = Math.max(c - a, (d - b) * 1.3, 12);
    this.stage = createStage(el, { background: '#b6b6b6', center: [(a + c) / 2, (b + d) / 2], span: span * 0.85, sky: 2.3 });
    this.stage.scene.add(this.root);
    const top = new THREE.Mesh(new THREE.BoxGeometry(400 + c - a, 0.4, 400 + d - b), new THREE.MeshStandardMaterial({ color: '#8f9c95', roughness: 0.95 }));
    top.position.set((a + c) / 2, -0.24, (b + d) / 2);
    top.receiveShadow = true;
    this.stage.scene.add(top);
    this.dots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.15, 8, 6), new THREE.MeshBasicMaterial({ color: '#fff3c4' }), DOTS);
    this.dots.count = 0;
    this.dots.frustumCulled = false;
    this.stage.scene.add(this.dots);
    this.halo = new THREE.Mesh(new THREE.TorusGeometry(1, 0.05, 8, 48), new THREE.MeshBasicMaterial({ color: '#d2691e' }));
    this.halo.rotation.x = Math.PI / 2;
    this.halo.visible = false;
    this.stage.scene.add(this.halo);
    this.fit();
    this.stage.canvas.addEventListener('pointerdown', this.down);
    this.stage.canvas.addEventListener('pointerup', this.up);
    this.loop();
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.stage.canvas.removeEventListener('pointerdown', this.down);
    this.stage.canvas.removeEventListener('pointerup', this.up);
    release(this.stage.scene);
    this.stage.dispose();
  }

  /** Frames the whole circuit, or one part. */
  fit(id = ''): void {
    const p = this.store.doc.parts.find((q) => q.id === id);
    const [a, b, c, d] = docBounds(this.store.doc);
    const { aspect } = this.stage.camera;
    const [x, z, size] = p ? [p.x, p.y, 9] : [(a + c) / 2, (b + d) / 2, Math.max(((c - a) * 1.25) / Math.max(aspect, 0.5), (d - b) * 1.35, 9) * 1.2];
    this.stage.controls.target.set(x, p ? 0.8 : 0, z);
    this.stage.camera.position.set(x + size * 0.03, size * 0.76, z + size * 0.65);
    this.stage.controls.update();
  }

  private press: { x: number; y: number; button: string } | null = null;

  private hit(e: PointerEvent): string {
    const targets = this.blocks ? [this.blocks] : [...this.models.values()].map((m) => m.model.group);
    const found = this.stage.pick(e, targets)[0];

    if (!found) {
      return '';
    }

    if (this.blocks) {
      return this.store.doc.parts[found.instanceId ?? -1]?.id ?? '';
    }

    for (let o: THREE.Object3D | null = found.object; o; o = o.parent) {
      if (o.userData.id) {
        return String(o.userData.id);
      }
    }

    return '';
  }

  private down = (e: PointerEvent): void => {
    const id = e.button === 0 ? this.hit(e) : '';
    const button = this.store.doc.parts.find((p) => p.id === id)?.type === 'button' ? id : '';
    this.press = { x: e.clientX, y: e.clientY, button };

    if (button) {
      this.stage.controls.enabled = false;
      this.view()?.setProp(button, 'closed', true, true);
    }
  };

  private up = (e: PointerEvent): void => {
    const { press } = this;
    this.press = null;
    this.stage.controls.enabled = true;

    if (press?.button) {
      this.view()?.setProp(press.button, 'closed', false, true);
      this.store.select([press.button]);
    } else if (press && e.button === 0 && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) {
      const id = this.hit(e);

      if (id) {
        this.view()?.click(id);
      } else {
        this.store.select([]);
      }
    }
  };

  /** Rebuilds only what changed in the document. */
  private syncParts(): void {
    const { parts } = this.store.doc;

    if (parts.length > DETAILED) {
      if (!this.blocks || this.blocks.count !== parts.length) {
        this.models.forEach((m) => {
          this.root.remove(m.model.group);
          release(m.model.group);
        });
        this.models.clear();
        this.blocks?.removeFromParent();
        this.blocks = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.6 }), parts.length);
        this.blocks.frustumCulled = false;
        this.root.add(this.blocks);
      }

      const m = new THREE.Matrix4();
      parts.forEach((p, k) => {
        const [x0, y0, x1, y1] = CATALOG[p.type].box(p.props);
        const [a, b] = transform(p, x0, y0);
        const [c, d] = transform(p, x1, y1);
        const h = p.type === 'ground' || p.type === 'label' ? 0.4 : 1;
        m.makeScale(Math.max(Math.abs(c - a), 0.8), h, Math.max(Math.abs(d - b), 0.8)).setPosition((a + c) / 2, h / 2, (b + d) / 2);
        this.blocks!.setMatrixAt(k, m);
      });
      this.blocks.instanceMatrix.needsUpdate = true;
      this.blocks.computeBoundingSphere();

      return;
    }

    if (this.blocks) {
      this.root.remove(this.blocks);
      release(this.blocks);
      this.blocks = null;
    }

    const alive = new Set(parts.map((p) => p.id));

    for (const p of parts) {
      const text = JSON.stringify([p, this.names]);
      const old = this.models.get(p.id);

      if (old?.text === text) {
        continue;
      }

      if (old) {
        this.root.remove(old.model.group);
        release(old.model.group);
      }

      const model = buildPart(p);
      const { group } = model;
      group.position.set(p.x, 0, p.y);
      group.rotation.y = (-p.rot * Math.PI) / 2;
      group.scale.z = p.flip ? -1 : 1;
      group.userData.id = p.id;
      let tag: THREE.Sprite | null = null;

      if ((this.names && p.type !== 'ground') || p.type === 'text') {
        tag = label(tagLines(p), 0.62);
        const [x0, , x1] = CATALOG[p.type].box(p.props);
        tag.position.set(p.type === 'text' ? tag.scale.x / 2 : (x0 + x1) / 2, model.height + 0.55, 0);
        group.add(tag);
      }

      this.root.add(group);
      this.models.set(p.id, { model, text, tag });
    }

    for (const [id, m] of this.models) {
      if (!alive.has(id)) {
        this.root.remove(m.model.group);
        release(m.model.group);
        this.models.delete(id);
      }
    }
  }

  private syncWires(dt: number): void {
    const { sim } = this;
    const { segments } = sim.extraction;
    const { wires } = this.store.doc;
    const f = sim.frame;
    const line = (k: number): [number, number, number, number] | null => {
      const s = segments[k];
      const w = wires[s.wire];

      return w ? [w.x1 + (w.x2 - w.x1) * s.from, w.y1 + (w.y2 - w.y1) * s.from, w.x1 + (w.x2 - w.x1) * s.to, w.y1 + (w.y2 - w.y1) * s.to] : null;
    };

    if (this.segments !== segments) {
      this.segments = segments;

      if (this.wires) {
        this.root.remove(this.wires);
        release(this.wires);
      }

      this.wires = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.11, 1, 3, 8).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ roughness: 0.6 }), Math.max(segments.length, 1));
      this.wires.count = segments.length;
      this.wires.castShadow = true;
      this.wires.frustumCulled = false;
      const m = new THREE.Matrix4();
      const turn = new THREE.Quaternion();
      segments.forEach((_, k) => {
        const l = line(k);

        if (l) {
          turn.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.atan2(l[3] - l[1], l[2] - l[0]));
          m.compose(new THREE.Vector3((l[0] + l[2]) / 2, 0.11, (l[1] + l[3]) / 2), turn, new THREE.Vector3(Math.hypot(l[2] - l[0], l[3] - l[1]), 1, 1));
          this.wires!.setMatrixAt(k, m);
        }

        this.wires!.setColorAt(k, new THREE.Color('#7a8a82'));
      });
      this.root.add(this.wires);
      this.phase = new Float64Array(segments.length);
    }

    this.dots.count = 0;

    if (!f || !this.wires || f.voltages.length !== sim.extraction.net.nodeCount) {
      return;
    }

    const top = f.voltages.reduce((n, v) => Math.max(n, Math.abs(v)), 0.1);
    this.range += (top - this.range) * 0.1;
    const color = new THREE.Color();
    const biggest = sim.wireCurrents.reduce((n, i) => Math.max(n, Math.abs(i)), 1e-6);
    const m = new THREE.Matrix4();
    segments.forEach((s, k) => {
      this.wires!.setColorAt(k, color.set(voltageColor(f.voltages[s.net], this.range)));
      const share = Math.abs(sim.wireCurrents[k]) / biggest;
      const l = share < 1e-3 ? null : line(k);

      if (!l || this.blocks) {
        return;
      }

      if (sim.running) {
        this.phase[k] = (((this.phase[k] + Math.sign(sim.wireCurrents[k]) * Math.sqrt(share) * 5 * dt) % 1) + 1) % 1;
      }

      const length = Math.hypot(l[2] - l[0], l[3] - l[1]);

      for (let at = this.phase[k]; at < length && this.dots.count < DOTS; at += 1) {
        const t = at / length;
        this.dots.setMatrixAt(this.dots.count, m.makeTranslation(l[0] + (l[2] - l[0]) * t, 0.2, l[1] + (l[3] - l[1]) * t));
        this.dots.count += 1;
      }
    });
    this.wires.instanceColor!.needsUpdate = true;
    this.dots.instanceMatrix.needsUpdate = true;
  }

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    this.syncParts();
    this.syncWires(dt);
    const view = this.view();
    const { parts } = this.store.doc;

    if (this.blocks && view) {
      const color = new THREE.Color();
      parts.forEach((p, k) => {
        const live = view.live(p);
        this.blocks!.setColorAt(k, color.set(live?.failure ? '#ff5a4d' : this.store.selection.has(p.id) ? '#ffb27a' : live ? voltageColor(live.v.reduce((n, v) => n + v, 0) / live.v.length, this.range) : '#7a8a82'));
      });
      this.blocks.instanceColor!.needsUpdate = true;
    } else {
      parts.forEach((p) => this.models.get(p.id)?.model.update(view?.live(p) ?? null, now / 1000));
    }

    const picked = parts.find((p) => this.store.selection.has(p.id));
    this.halo.visible = !!picked;

    if (picked) {
      const [x0, y0, x1, y1] = CATALOG[picked.type].box(picked.props);
      const [x, z] = transform(picked, (x0 + x1) / 2, (y0 + y1) / 2);
      this.halo.position.set(x, 0.06, z);
      this.halo.scale.setScalar(Math.max(Math.hypot(x1 - x0, y1 - y0) / 2, 1) + 0.3);
    }

    this.stage.render();
  };

  glb(): Promise<Blob> {
    return baked(this.root, () => toGlb(this.root));
  }
}

export function Circuit3D({ store, sim, view, focus, board, onJoint, ref }: { store: DocStore<CircuitDoc>; sim: SimClient; view: () => CircuitView | null; focus: string; board: BoardClient; onJoint: (key: string) => void; ref: React.Ref<Handle3D> }): React.ReactNode {
  const holder = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene3D | BoardScene | null>(null);
  const { on } = useStore(store).board;
  useSyncExternalStore(board.subscribe, () => board.version);
  const [names, setNames] = useState(true);
  const [flow, setFlow] = useState(false);
  const [bare, setBare] = useState(false);
  const [upside, setUpside] = useState(false);
  const [error, setError] = useState('');
  const mounted = on ? scene.current instanceof BoardScene && scene.current : null;
  const show = (): void => {
    if (scene.current instanceof BoardScene) {
      scene.current.options = { names, flow, bare };
      scene.current.upside = upside;
    } else if (scene.current) {
      scene.current.names = names;
    }
  };

  useEffect(() => {
    try {
      if (on) {
        const made = new BoardScene(holder.current!, store, sim, board, view);
        made.onJoint = (id, pin) => onJoint(jointKey(id, pin));
        scene.current = made;
      } else {
        scene.current = new Scene3D(holder.current!, store, sim, view);
      }
    } catch {
      setError(tr('This browser has no WebGL. The schematic still works.'));
    }

    return () => {
      scene.current?.dispose();
      scene.current = null;
    };
  }, [store, sim, view, board, on, onJoint]);

  useEffect(show);

  useEffect(() => {
    if (focus) {
      scene.current?.fit(focus);
    }
  }, [focus]);

  useImperativeHandle(ref, () => ({
    fit: () => scene.current?.fit(),
    png: () => scene.current!.stage.png(),
    glb: () => scene.current!.glb(),
    turn: () => scene.current instanceof BoardScene && scene.current.turn(),
  }));

  const change = (v: boolean): void => {
    setNames(!v);
    setUpside(false);
    store.commit({ ...store.doc, board: { ...store.doc.board, on: v } });
  };

  return (
    <div className="three">
      <div className="run">
        <div className="switch" role="tablist" aria-label={tr('Assembly')}>
          <button type="button" role="tab" aria-selected={!on} data-tip={tr('The loose parts, in the same position as the schematic.')} onClick={() => change(false)}>{tr('Loose')}</button>
          <button type="button" role="tab" aria-selected={on} data-tip={tr('The parts in real size, soldered on a board with tracks.')} onClick={() => change(true)}>{tr('Board')}</button>
        </div>
        <button type="button" onClick={() => scene.current?.fit()} data-tip={tr('Shows everything.')}>{tr('Fit')}</button>
        <button type="button" onClick={() => scene.current?.fit([...store.selection][0])} data-tip={tr('Brings the camera close to the selected part.')}>{tr('Close-up')}</button>
        {on && <button type="button" aria-pressed={upside} onClick={() => setUpside(!upside)} data-tip={tr('Shows the other side, where the joints are.')}>{tr('Flip board')}</button>}
        <CheckField label={tr('Names')} value={names} onChange={setNames} />
        {on && <CheckField label={tr('Voltage on the tracks')} tip={tr('Paints the tracks with the same voltage colour as the schematic.')} value={flow} onChange={setFlow} />}
        {on && <CheckField label={tr('Board only')} tip={tr('Hides the parts to show the tracks.')} value={bare} onChange={setBare} />}
        <span className="hint">{on ? tr('Drag a part to move it, or an empty spot to turn the view. Right button pans, wheel zooms. Click a joint to change it.') : tr('Drag turns, right button pans, wheel zooms. Click selects and works the switches.')}</span>
      </div>
      {error ? <p className="empty">{error}</p> : <div ref={holder} className="stage" data-ready={mounted && board.layout && !board.busy ? tr('board') : undefined} />}
      {on && board.busy && <p className="working" role="status">{tr('Routing the tracks…')}</p>}
      {on && !board.busy && !board.layout && <p className="working" role="status">{board.tooBig ? tr('This circuit has too many parts for a single board.') : tr('Put a part on the schematic to build the board.')}</p>}
    </div>
  );
}
