// Ray tracing module: path tracer scene, loop, denoise blit

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { state } from './state';
import { needsRebuild } from './rebuild';
import { getEditor } from './editor-state';
import { updateMeasureOverlay } from './measure';
import { renderer, camera, scene, mesh, boundaryLine, composer, groundMesh, canvas, coordAxesGroup, bgColor, posCamera, buildMesh, applyPostProcessing, setSceneBackground, scaleIntensity, isUsingWebGPU, consumeRenderDirty } from './scene';
import { intensityToRgb01, activePaletteId } from '../rendering/colors';

// ══════════════════════════════════════════════════════════════════════════════

let pathTracer: any = null;
let DenoiseCtor: any = null;
let rtLoading: Promise<boolean> | null = null;
let rtSceneGroup: THREE.Group | null = null;
let rtTargetSamples = 32;
let rtReady = false;
let rtPendingReset = false;

// DOM owned ray tracing options live here as module state.
let rtDenoise = false;
let rtRenderScale = 1;
// Denoise blit state (three-gpu-pathtracer DenoiseMaterial is the final pass)
let denoiseMat: any = null;
let denoiseQuad: any = null;
let lastBlitSamples = -1;
let lastBgCss = '';

/**
 * Lazily create the denoise fullscreen pass. DenoiseMaterial (verified from
 * the installed package source) extends MaterialBase, which proxies uniform
 * keys to properties, so `mat.map = texture` sets `uniforms.map.value`.
 * Its fragment shader does glslSmartDeNoise then includes
 * <tonemapping_fragment> and <colorspace_fragment>, so it is designed to be
 * the last pass to the screen. Defaults: sigma 5.0, kSigma 1.0, threshold 0.03.
 */
function ensureDenoiseSetup(): void {
  if (denoiseQuad || !pathTracer || !DenoiseCtor) return;
  denoiseMat = new DenoiseCtor();
  denoiseMat.map = pathTracer.target.texture;
  denoiseQuad = new FullScreenQuad(denoiseMat);
}

/** Blit the accumulated RT target through the denoise material to the canvas. */
function denoiseBlit(): void {
  if (!denoiseMat || !denoiseQuad || !pathTracer) return;
  denoiseMat.map = pathTracer.target.texture;
  renderer.setRenderTarget(null);
  renderer.autoClear = false;
  denoiseQuad.render(renderer);
  renderer.autoClear = true;
}

function isRTAvailable(): boolean {
  return rtReady && !!pathTracer;
}

async function initRayTracing(): Promise<boolean> {
  if (pathTracer) return rtReady;
  // The path tracer runs on a WebGL2 renderer instance only.
  if (isUsingWebGPU()) {
    rtReady = false;
    return false;
  }
  // The path tracer package loads on first ray tracing enable only.
  if (!rtLoading) {
    rtLoading = (async () => {
      try {
        const mod = await import('three-gpu-pathtracer');
        DenoiseCtor = mod.DenoiseMaterial;
        pathTracer = new mod.WebGLPathTracer(renderer as THREE.WebGLRenderer);
        pathTracer.tiles.set(3, 3);
        pathTracer.dynamicLowRes = true;
        pathTracer.lowResScale = 0.15;
        pathTracer.fadeDuration = 250;
        pathTracer.minSamples = 3;
        pathTracer.bounces = state.rayTracingBounces;
        pathTracer.renderScale = rtRenderScale;
        rtReady = true;
      } catch (e) {
        console.warn('[rt] path tracer init failed:', e);
        rtReady = false;
        pathTracer = null;
      }
      return rtReady;
    })();
  }
  return rtLoading;
}

/** Build the merged vertex-colored grid geometry for path tracing. */
function buildRTGridGeometry(): THREE.BufferGeometry {
  const grid = state.grid;
  const geo = new THREE.BufferGeometry();
  if (!grid || grid.cells.length === 0) return geo;

  const { cells, cellSize, gridType } = grid;
  const unit = gridType === 'square'
    ? new THREE.BoxGeometry(1, 1, 1)
    : new THREE.CylinderGeometry(1, 1, 1, 6);
  const posAttr = unit.attributes.position as THREE.BufferAttribute;
  const norAttr = unit.attributes.normal as THREE.BufferAttribute;
  const idxAttr = unit.index as THREE.BufferAttribute;
  const unitVerts = posAttr.count;

  const sx = gridType === 'square'
    ? cellSize * (1 - state.gap)
    : cellSize / Math.sqrt(3) * (1 - state.gap);

  const positions: number[] = [];
  const normals: number[] = [];
  const colorsArr: number[] = [];
  const indices: number[] = [];

  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const t = new THREE.Vector3();
  const col = new THREE.Color();
  let base = 0;

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const d = state.cellData[i] || { intensity: 0, count: 0 };
    const scaled = scaleIntensity(d.intensity);
    const h = Math.max(0.008, scaled * state.heightScale * 0.12 + 0.008);

    t.set(cell.cx - 0.5, h / 2, cell.cy - 0.5);
    s.set(sx, h, sx);
    m.compose(t, q, s);

    const [r, g, b] = intensityToRgb01(scaled, activePaletteId);
    col.setRGB(r, g, b);

    for (let j = 0; j < unitVerts; j++) {
      v.fromBufferAttribute(posAttr, j).applyMatrix4(m);
      positions.push(v.x, v.y, v.z);
      n.fromBufferAttribute(norAttr, j);
      normals.push(n.x, n.y, n.z);
      colorsArr.push(col.r, col.g, col.b);
    }
    for (let j = 0; j < idxAttr.count; j++) {
      indices.push(idxAttr.getX(j) + base);
    }
    base += unitVerts;
  }

  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colorsArr, 3));
  geo.setIndex(indices);
  unit.dispose();
  return geo;
}

function ensureRTEnvironment(): void {
  if (scene.environment) return;
  const pmremGenerator = new THREE.PMREMGenerator(renderer as THREE.WebGLRenderer);
  const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envTexture.texture;
  pmremGenerator.dispose();
}

function disposeRTScene(): void {
  if (rtSceneGroup) {
    scene.remove(rtSceneGroup);
    rtSceneGroup.traverse(obj => {
      const meshObj = obj as THREE.Mesh;
      if (meshObj.geometry) meshObj.geometry.dispose();
      if (meshObj.material) (meshObj.material as THREE.Material).dispose();
    });
    rtSceneGroup = null;
  }
  // Restore the normal scene objects
  if (mesh) mesh.visible = true;
  if (boundaryLine) boundaryLine.visible = true;
  if (coordAxesGroup) coordAxesGroup.visible = true;
  groundMesh.visible = true;
}

function rebuildRTScene(): void {
  if (!isRTAvailable()) return;
  disposeRTScene();

  const group = new THREE.Group();

  const gridGeo = buildRTGridGeometry();
  const gridMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.0,
  });
  group.add(new THREE.Mesh(gridGeo, gridMat));

  // Ground plane - path tracer needs a real surface material (no ShadowMaterial)
  const gGeo = new THREE.PlaneGeometry(6, 6);
  const gMat = new THREE.MeshStandardMaterial({ color: 0x1b2129, roughness: 1.0, metalness: 0.0 });
  const ground = new THREE.Mesh(gGeo, gMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.002;
  group.add(ground);

  rtSceneGroup = group;
  scene.add(group);

  // Hide WebGL-only scene chrome
  if (mesh) mesh.visible = false;
  if (boundaryLine) boundaryLine.visible = false;
  if (coordAxesGroup) coordAxesGroup.visible = false;
  groundMesh.visible = false;

  ensureRTEnvironment();
  pathTracer.setScene(scene, camera);
  rtPendingReset = false;
}

/** Restart RT accumulation after any view change. */
function notifyRTViewChanged(): void {
  if (!isRTAvailable() || !state.rayTracingEnabled) return;
  pathTracer.updateCamera();
  rtPendingReset = true;
}

/** Block until the path tracer has accumulated the quality target (async). */
async function ensureRTSamples(): Promise<void> {
  if (!isRTAvailable() || !state.rayTracingEnabled) return;
  const target = Math.min(state.rayTracingSamples, 256);
  const statusEl = document.getElementById('rt-status');
  while (pathTracer.samples < target) {
    pathTracer.renderSample();
    if (statusEl) statusEl.textContent = `· ${pathTracer.samples}/${target}`;
    await new Promise(r => requestAnimationFrame(r));
  }
  // Denoise the final accumulated frame before capture
  if (rtDenoise) {
    ensureDenoiseSetup();
    denoiseBlit();
    lastBlitSamples = pathTracer.samples;
  }
  if (statusEl) statusEl.textContent = '';
}

let resizePending = true;
let resizeObserverOn = false;

function ensureResizeObserver(): void {
  if (resizeObserverOn) return;
  resizeObserverOn = true;
  // Canvas resizes arrive through the observer only.
  new ResizeObserver(() => { resizePending = true; }).observe(canvas);
}

function loop() {
  requestAnimationFrame(loop);
  ensureResizeObserver();
  if (resizePending) {
    resizePending = false;
    const pr = renderer.getPixelRatio();
    const W = canvas.clientWidth, H = canvas.clientHeight;
    renderer.setSize(W, H, false);
    if (composer) {
      composer.setSize(W * pr, H * pr);
    }
    posCamera();
  }
  const rebuilt = needsRebuild();
  if (rebuilt) {
    if (isRTAvailable() && state.rayTracingEnabled) {
      rebuildRTScene();
    } else {
      buildMesh();
    }
  }
  applyPostProcessing();
  // Managed background converts through the active render target space.
  let bg = bgColor;
  if (!bg) {
    setSceneBackground(new THREE.Color());
    bg = bgColor;
  }
  if (!scene.background) scene.background = bg;
  const bgChanged = lastBgCss !== state.background;
  if (bgChanged) {
    bg!.set(state.background);
    lastBgCss = state.background;
  }
  // Clean frames skip the GPU render entirely.
  const rtActive = isRTAvailable() && state.rayTracingEnabled && pathTracer;
  if (!rtActive) {
    const dirty = rebuilt || bgChanged || consumeRenderDirty();
    if (!dirty) return;
    renderer.setClearColor(state.background, 1);
    const effectsActive = (composer !== null) && (state.bloomEnabled || state.toneMapping !== 0 || state.fogEnabled || state.envMapEnabled);
    if (effectsActive) {
      composer!.render();
    } else {
      renderer.render(scene, camera);
    }
    const editor = getEditor();
    if (editor.activeMeasurement || editor.measurements.length > 0) {
      const rect = canvas.getBoundingClientRect();
      updateMeasureOverlay(camera, rect);
    }
    return;
  }

  // Keep the clear color in sync too (used for the underlying RT clear)
  renderer.setClearColor(state.background, 1);

  // Ray tracing path - accumulate samples to the quality target
  if (pathTracer) {
    if (rtPendingReset) {
      pathTracer.reset();
      rtPendingReset = false;
      lastBlitSamples = -1;
    }
    // Settled accumulation stays presented on canvas.
    if (!rtDenoise && pathTracer.samples >= state.rayTracingSamples) return;
    if (pathTracer.samples < state.rayTracingSamples) {
      pathTracer.renderSample();
    }
    // Denoise blit follows completed accumulation at the sample target.
    if (rtDenoise && pathTracer.samples >= state.rayTracingSamples && pathTracer.samples !== lastBlitSamples) {
      ensureDenoiseSetup();
      denoiseBlit();
      lastBlitSamples = pathTracer.samples;
    }
    return;
  }
}



// ── State access for the wiring module (imported bindings can't be assigned) ─
export function setRtDenoise(v: boolean): void {
  rtDenoise = v;
}
export function setRtRenderScale(v: number): void {
  rtRenderScale = v;
}
export function getRtRenderScale(): number {
  return rtRenderScale;
}
export function markRTBlitStale(): void {
  lastBlitSamples = -1;
}

export function restartRTAccumulation(): void {
  if (!isRTAvailable()) return;
  pathTracer.reset();
  rtPendingReset = false;
  lastBlitSamples = -1;
}

// ── Exports for wiring, capture and bootstrap ─────────────────────────────────
export {
  initRayTracing, rebuildRTScene, notifyRTViewChanged, ensureRTSamples,
  disposeRTScene, denoiseBlit, loop, ensureDenoiseSetup, isRTAvailable,
  pathTracer, rtDenoise, rtTargetSamples,
};
