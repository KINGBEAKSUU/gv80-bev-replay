import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { createGV80Model } from '../models/gv80Model.js';
import { createTrafficPool } from '../models/trafficModels.js';

/**
 * 원본 gv80-bev-replay/index.html의 360° 센서 융합 로직을 100% 그대로 사용.
 * 좌표계 (Three.js 오른손 좌표계, 카메라가 -Z에서 +Z 전방을 바라볼 때):
 *   +Z = 전방(Forward)
 *   +X = 좌측(Left)   <- 레이더 yRel은 좌측이 +, modelV2 y는 우측이 +이므로 modelV2는 부호 반전(-y)!
 *   +Y = 위쪽(Up)
 */
export function fuseRealFrameObjects(f) {
  const raw = [];
  for (const o of f.fr || []) {
    const z = o[1], x = o[2], vx = o[3];
    if (z < 0.5 || z > 110 || Math.abs(x) > 20) continue;
    raw.push({ z, x, vx, len: 4.5, wid: 1.9, src: 'fr', id: o[0] });
  }
  for (const o of f.c24 || []) {
    const z = o[1], x = o[2], vx = o[3];
    if (z < -45 || z > 90 || Math.abs(x) > 20) continue;
    raw.push({ z, x, vx, len: Math.max(3.6, Math.min(5.2, o[4] || 4.4)), wid: 1.85, src: 'c24', id: o[0] });
  }
  for (const o of f.c27 || []) {
    const z = o[1], x = o[2], vx = o[3];
    if (z < -45 || z > 90 || Math.abs(x) > 20) continue;
    raw.push({ z, x, vx, len: Math.max(3.6, Math.min(5.2, o[4] || 4.4)), wid: 1.85, src: 'c27', id: o[0] });
  }

  const clusters = [];
  for (const p of raw) {
    let matched = null;
    for (const c of clusters) {
      if (Math.abs(p.z - c.z) < 2.6 && Math.abs(p.x - c.x) < 1.45 && Math.abs(p.vx - c.vx) < 3.5) {
        matched = c;
        break;
      }
    }
    if (matched) {
      matched.count++;
      matched.z = (matched.z * (matched.count - 1) + p.z) / matched.count;
      matched.x = (matched.x * (matched.count - 1) + p.x) / matched.count;
      matched.vx = (matched.vx * (matched.count - 1) + p.vx) / matched.count;
      if (!matched.srcs.includes(p.src)) matched.srcs.push(p.src);
    } else {
      clusters.push({ ...p, count: 1, srcs: [p.src] });
    }
  }
  return clusters;
}

function createDarkAsphaltTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#141923';
  ctx.fillRect(0, 0, 512, 512);
  const img = ctx.getImageData(0, 0, 512, 512);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 16;
    d[i] = Math.max(8, Math.min(48, d[i] + n));
    d[i + 1] = Math.max(10, Math.min(54, d[i + 1] + n));
    d[i + 2] = Math.max(14, Math.min(64, d[i + 2] + n + 2));
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 18);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 흐르는 쉐브론(>>>) 화살표 텍스처 — NOA/네비 가야 할 방향 유도선용
 */
function createChevronRibbonTexture(hexColor = '#34d399') {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 256);

  // 부드러운 리본 바탕
  const bg = ctx.createLinearGradient(0, 0, 128, 0);
  bg.addColorStop(0, 'rgba(16, 185, 129, 0.0)');
  bg.addColorStop(0.18, 'rgba(16, 185, 129, 0.30)');
  bg.addColorStop(0.5, 'rgba(52, 211, 153, 0.45)');
  bg.addColorStop(0.82, 'rgba(16, 185, 129, 0.30)');
  bg.addColorStop(1, 'rgba(16, 185, 129, 0.0)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 128, 256);

  // 전방(+V) 향하는 선명한 쉐브론 화살표 2개
  ctx.strokeStyle = hexColor;
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  [76, 204].forEach((cy) => {
    ctx.beginPath();
    ctx.moveTo(28, cy + 28);
    ctx.lineTo(64, cy - 16);
    ctx.lineTo(100, cy + 28);
    ctx.stroke();
  });

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 9);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildStripGeometry(maxPts) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(maxPts * 2 * 3);
  const uv = new Float32Array(maxPts * 2 * 2);
  const idx = [];
  for (let i = 0; i < maxPts - 1; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, c, b, d, c);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

function updateStripFromTwoCurves(geo, leftPts, rightPts, y = 0.0) {
  const n = Math.min(leftPts.length, rightPts.length);
  const pos = geo.attributes.position.array;
  const uv = geo.attributes.uv.array;
  for (let i = 0; i < n; i++) {
    const l = leftPts[i];
    const r = rightPts[i];
    const base = i * 6;
    pos[base] = l[0]; pos[base + 1] = y; pos[base + 2] = l[1];
    pos[base + 3] = r[0]; pos[base + 4] = y; pos[base + 5] = r[1];
    const uBase = i * 4;
    const v = i / Math.max(1, n - 1);
    uv[uBase] = 0; uv[uBase + 1] = v;
    uv[uBase + 2] = 1; uv[uBase + 3] = v;
  }
  geo.setDrawRange(0, Math.max(0, (n - 1) * 6));
  geo.attributes.position.needsUpdate = true;
  geo.attributes.uv.needsUpdate = true;
  geo.computeVertexNormals();
}

/**
 * 곡선 진행 방향의 수직 법선(normal)을 따라 일정 폭의 리본을 생성 — 90° 꺾이는 교차로/분기 램프에서도 폭이 찌그러지지 않음!
 */
function updateRibbonAlongCurve(geo, pts, halfWidth, y = 0.03) {
  const n = pts.length;
  if (n < 2) {
    geo.setDrawRange(0, 0);
    return;
  }
  const left = [];
  const right = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(n - 1, i + 1)];
    const dx = next[0] - prev[0];
    const dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    // +Z 진행 시 좌측 법선 (+X 방향): (dz/len, -dx/len)
    const nx = (dz / len) * halfWidth;
    const nz = (-dx / len) * halfWidth;
    left.push([pts[i][0] + nx, pts[i][1] + nz]);
    right.push([pts[i][0] - nx, pts[i][1] - nz]);
  }
  updateStripFromTwoCurves(geo, left, right, y);
}

/**
 * modelV2 polyline에서 특정 전방 거리 z의 X좌표를 선형 보간
 */
function sampleCurveX(pts, z) {
  if (!pts || pts.length === 0) return 0;
  if (z <= pts[0][1]) return pts[0][0];
  for (let i = 0; i < pts.length - 1; i++) {
    const z0 = pts[i][1], z1 = pts[i + 1][1];
    if (z >= z0 && z <= z1) {
      const f = (z - z0) / Math.max(1e-4, z1 - z0);
      return pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f;
    }
  }
  return pts[pts.length - 1][0];
}

/**
 * 실차 로그 + 네비 경로 기반 3D 가상도로 & NOA 동적 유도 듀얼 렌더러
 */
export class RealLogDualRenderer {
  constructor(container, { mode = 'performance' } = {}) {
    this.container = container;
    this.mode = mode;
    this.isPbr = mode === 'realistic';
    this.cameraMode = 'fsd';
    // navScenario: 'lane_change_exit' | 'already_in_exit' | 'left_turn_signal'
    this.navScenario = 'lane_change_exit';

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.isPbr ? 2 : 1.5));
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.isPbr ? 0.92 : 1.0;
    this.renderer.shadowMap.enabled = this.isPbr;
    if (this.isPbr) {
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    container.appendChild(this.renderer.domElement);

    this.overlayCanvas = document.createElement('canvas');
    this.overlayCanvas.className = 'perception-overlay-canvas';
    this.overlayCtx = this.overlayCanvas.getContext('2d');
    this._resizeOverlay(width, height);
    container.appendChild(this.overlayCanvas);

    this.scene = new THREE.Scene();
    const bgHex = this.isPbr ? 0x060a12 : 0x060911;
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = new THREE.FogExp2(bgHex, this.isPbr ? 0.0075 : 0.0068);

    this.camera = new THREE.PerspectiveCamera(50, width / height, 0.3, 240);
    this.camera.position.set(0, 8.8, -12.6);
    this.cameraTarget = new THREE.Vector3(0, 0.5, 20);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 68;
    this.controls.enabled = false;

    this._setupLights();
    this._setupDynamicRoad();
    this._setupNavVirtualRoad();
    this._setupEgoCar();
    this._setupTraffic();

    this._projVec = new THREE.Vector3();
    this._asphaltScroll = 0;
  }

  _resizeOverlay(width, height) {
    const dpr = Math.min(window.devicePixelRatio, 2);
    this.overlayCanvas.width = Math.floor(width * dpr);
    this.overlayCanvas.height = Math.floor(height * dpr);
    this.overlayCanvas.style.width = `${width}px`;
    this.overlayCanvas.style.height = `${height}px`;
    this.overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._viewW = width;
    this._viewH = height;
  }

  _setupLights() {
    if (this.isPbr) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this._envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
      this.scene.environment = this._envRT.texture;
      this.scene.environmentIntensity = 0.42;
      pmrem.dispose();

      this.scene.add(new THREE.HemisphereLight(0x9ec5fe, 0x0f172a, 0.65));

      const sun = new THREE.DirectionalLight(0xeef6ff, 1.35);
      sun.position.set(14, 24, -6);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.camera.left = -28;
      sun.shadow.camera.right = 28;
      sun.shadow.camera.top = 60;
      sun.shadow.camera.bottom = -20;
      sun.shadow.bias = -0.0005;
      this.scene.add(sun);

      const rim = new THREE.DirectionalLight(0x38bdf8, 0.45);
      rim.position.set(-16, 10, 22);
      this.scene.add(rim);
    } else {
      this.scene.add(new THREE.HemisphereLight(0xcbd5e1, 0x0f172a, 1.0));
      const dir = new THREE.DirectionalLight(0xffffff, 0.9);
      dir.position.set(8, 20, -10);
      this.scene.add(dir);
    }
  }

  _setupDynamicRoad() {
    const groundGeo = new THREE.PlaneGeometry(300, 300);
    groundGeo.rotateX(-Math.PI / 2);
    const ground = new THREE.Mesh(groundGeo, new THREE.MeshBasicMaterial({ color: 0x060911 }));
    ground.position.y = -0.05;
    this.scene.add(ground);

    const gridHelper = new THREE.GridHelper(180, 36, 0x1e293b, 0x0f172a);
    gridHelper.position.set(0, -0.03, 50);
    gridHelper.material.transparent = true;
    gridHelper.material.opacity = this.isPbr ? 0.22 : 0.42;
    this.scene.add(gridHelper);

    this.roadGeo = buildStripGeometry(24);
    if (this.isPbr) {
      this.asphaltTex = createDarkAsphaltTexture();
      this.roadMat = new THREE.MeshStandardMaterial({
        map: this.asphaltTex,
        color: 0xffffff,
        roughness: 0.84,
        metalness: 0.08,
        side: THREE.DoubleSide,
      });
    } else {
      this.roadMat = new THREE.MeshBasicMaterial({
        color: 0x111827,
        transparent: true,
        opacity: 0.90,
        side: THREE.DoubleSide,
      });
    }
    this.roadMesh = new THREE.Mesh(this.roadGeo, this.roadMat);
    this.roadMesh.receiveShadow = this.isPbr;
    this.scene.add(this.roadMesh);

    this.edgeMeshes = [0, 1].map(() => {
      const geo = buildStripGeometry(24);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xa855f7,
        transparent: true,
        opacity: this.isPbr ? 0.55 : 0.72,
        side: THREE.DoubleSide,
      });
      const m = new THREE.Mesh(geo, mat);
      this.scene.add(m);
      return m;
    });

    this.laneMeshes = [0, 1, 2, 3].map((idx) => {
      const geo = buildStripGeometry(24);
      const isCenter = idx === 1 || idx === 2;
      const mat = new THREE.MeshBasicMaterial({
        color: isCenter ? 0xe2e8f0 : 0x94a3b8,
        transparent: true,
        opacity: isCenter ? 0.85 : 0.45,
        side: THREE.DoubleSide,
      });
      const m = new THREE.Mesh(geo, mat);
      this.scene.add(m);
      return m;
    });

    // openpilot 기본 modelV2 현재 차로 경로 (연한 시안 베이스)
    this.pathGeo = buildStripGeometry(24);
    this.pathMat = new THREE.MeshBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.pathMesh = new THREE.Mesh(this.pathGeo, this.pathMat);
    this.scene.add(this.pathMesh);

    // BSD 경고 존
    const bsdGeo = new THREE.PlaneGeometry(3.2, 11.0);
    bsdGeo.rotateX(-Math.PI / 2);
    this.bsdLeftMat = new THREE.MeshBasicMaterial({
      color: 0xef4444, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false,
    });
    this.bsdRightMat = this.bsdLeftMat.clone();
    this.bsdLeftMesh = new THREE.Mesh(bsdGeo, this.bsdLeftMat);
    this.bsdLeftMesh.position.set(2.9, 0.04, -3.0);
    this.scene.add(this.bsdLeftMesh);
    this.bsdRightMesh = new THREE.Mesh(bsdGeo, this.bsdRightMat);
    this.bsdRightMesh.position.set(-2.9, 0.04, -3.0);
    this.scene.add(this.bsdRightMesh);
  }

  /**
   * 네비 경로 기반 3D 가상도로 (갈라지는 우측 분기 램프 / 교차로 좌회전 도로 + 3D 신호등)
   * 및 NOA/네비 동적 유도선(흐르는 화살표 3D 리본 + 권장 차로 바닥 하이라이트)
   */
  _setupNavVirtualRoad() {
    // 1. 네비 분기/회전 3D 가상도로 아스팔트 메쉬 (본선에서 갈라져 나가는 도로)
    this.branchRoadGeo = buildStripGeometry(28);
    this.branchRoadMat = this.isPbr
      ? new THREE.MeshStandardMaterial({
          map: this.asphaltTex,
          color: 0xdfe8f6,
          roughness: 0.80,
          metalness: 0.10,
          side: THREE.DoubleSide,
        })
      : new THREE.MeshBasicMaterial({
          color: 0x162033,
          transparent: true,
          opacity: 0.94,
          side: THREE.DoubleSide,
        });
    this.branchRoadMesh = new THREE.Mesh(this.branchRoadGeo, this.branchRoadMat);
    this.branchRoadMesh.receiveShadow = this.isPbr;
    this.branchRoadMesh.position.y = 0.005;
    this.scene.add(this.branchRoadMesh);

    // 분기 도로 좌/우 외곽선 (보라/에메랄드 하이라이트)
    this.branchEdgeL = new THREE.Mesh(
      buildStripGeometry(28),
      new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    this.branchEdgeR = new THREE.Mesh(
      buildStripGeometry(28),
      new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    this.scene.add(this.branchEdgeL, this.branchEdgeR);

    // 2. 교차로 횡단 도로 + 횡단보도 + 3D 신호등 갠트리 (좌회전 시나리오용)
    this.crossGroup = new THREE.Group();
    const crossAsphalt = new THREE.Mesh(
      new THREE.PlaneGeometry(76, 13.5),
      this.isPbr
        ? new THREE.MeshStandardMaterial({ color: 0x151c28, roughness: 0.85, metalness: 0.05 })
        : new THREE.MeshBasicMaterial({ color: 0x121a29 })
    );
    crossAsphalt.rotation.x = -Math.PI / 2;
    crossAsphalt.position.y = 0.004;
    this.crossGroup.add(crossAsphalt);

    // 정지선 + 횡단보도 줄무늬
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.78 });
    const stopLine = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 0.35), stripeMat);
    stopLine.rotation.x = -Math.PI / 2;
    stopLine.position.set(0, 0.025, -8.2);
    this.crossGroup.add(stopLine);

    for (let sx = -4.8; sx <= 4.8; sx += 1.2) {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 2.8), stripeMat);
      s.rotation.x = -Math.PI / 2;
      s.position.set(sx, 0.024, -6.2);
      this.crossGroup.add(s);
    }

    // 3D 신호등 갠트리 (초록 + 좌회전 화살표 점등)
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.6, roughness: 0.4 });
    const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 6.0, 8), poleMat);
    postL.position.set(7.2, 3.0, 6.2);
    const postR = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 6.0, 8), poleMat);
    postR.position.set(-7.2, 3.0, 6.2);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.22, 0.22), poleMat);
    beam.position.set(0, 5.9, 6.2);
    const box = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.78, 0.35), new THREE.MeshBasicMaterial({ color: 0x0f172a }));
    box.position.set(0, 5.4, 6.1);
    this.crossGroup.add(postL, postR, beam, box);

    const bulbGeo = new THREE.CircleGeometry(0.22, 16);
    const colors = [0x331111, 0x332200, 0x10b981, 0x34d399]; // 빨/노/좌회전(녹)/직진(녹)
    colors.forEach((col, i) => {
      const b = new THREE.Mesh(bulbGeo, new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }));
      b.position.set(0.84 - i * 0.56, 5.4, 5.91);
      this.crossGroup.add(b);
    });
    this.crossGroup.visible = false;
    this.scene.add(this.crossGroup);

    // 3. 권장 차로 바닥 하이라이트 (가야 할 차로)
    this.targetLaneGeo = buildStripGeometry(28);
    this.targetLaneMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.targetLaneMesh = new THREE.Mesh(this.targetLaneGeo, this.targetLaneMat);
    this.scene.add(this.targetLaneMesh);

    // 4. NOA / 네비 동적 주행 유도선 (흐르는 쉐브론 화살표 리본!)
    this.navPathGeo = buildStripGeometry(36);
    this.chevronTex = createChevronRibbonTexture('#6ee7b7');
    this.navPathMat = new THREE.MeshBasicMaterial({
      map: this.chevronTex,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.navPathMesh = new THREE.Mesh(this.navPathGeo, this.navPathMat);
    this.navPathMesh.renderOrder = 3;
    this.scene.add(this.navPathMesh);
  }

  _setupEgoCar() {
    this.gv80 = createGV80Model({
      colorKey: 'savileSilver',
      detail: this.isPbr ? 'high' : 'medium',
      castShadow: this.isPbr,
    });
    this.scene.add(this.gv80.root);

    if (this.isPbr) {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 256;
      const ctx = c.getContext('2d');
      const g = ctx.createLinearGradient(0, 256, 0, 0);
      g.addColorStop(0, 'rgba(219, 234, 254, 0.28)');
      g.addColorStop(0.5, 'rgba(186, 230, 253, 0.08)');
      g.addColorStop(1, 'rgba(186, 230, 253, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(46, 256);
      ctx.lineTo(82, 256);
      ctx.lineTo(126, 0);
      ctx.lineTo(2, 0);
      ctx.closePath();
      ctx.fill();
      const beamGeo = new THREE.PlaneGeometry(7.2, 16);
      beamGeo.rotateX(-Math.PI / 2);
      const beamMesh = new THREE.Mesh(
        beamGeo,
        new THREE.MeshBasicMaterial({
          map: new THREE.CanvasTexture(c),
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      beamMesh.position.set(0, 0.03, 10.2);
      this.scene.add(beamMesh);
    }
  }

  _setupTraffic() {
    this.trafficGroup = new THREE.Group();
    this.scene.add(this.trafficGroup);
    if (this.isPbr) {
      this.trafficPool = createTrafficPool('realistic');
      this.ringGroup = new THREE.Group();
      this.scene.add(this.ringGroup);
      this._ringPool = [];
    } else {
      this._boxPool = [];
    }
  }

  _getOrCreateBox(index) {
    if (!this._boxPool[index]) {
      const grp = new THREE.Group();
      const bodyGeo = new THREE.BoxGeometry(1.88, 1.38, 4.4);
      const bodyMat = new THREE.MeshLambertMaterial({ color: 0x475569, transparent: true, opacity: 0.88 });
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.position.y = 0.75;
      grp.add(body);

      const wire = new THREE.LineSegments(new THREE.EdgesGeometry(bodyGeo), new THREE.LineBasicMaterial({ color: 0x94a3b8 }));
      wire.position.y = 0.75;
      grp.add(wire);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.52, 2.2), new THREE.MeshLambertMaterial({ color: 0x1e293b }));
      roof.position.set(0, 1.56, -0.15);
      grp.add(roof);

      this.trafficGroup.add(grp);
      this._boxPool[index] = { grp, bodyMat, lineMat: wire.material };
    }
    return this._boxPool[index];
  }

  _getOrCreateRing(index) {
    if (!this._ringPool[index]) {
      const geo = new THREE.RingGeometry(1.25, 1.52, 28);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x34d399, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = 0.04;
      this.ringGroup.add(mesh);
      this._ringPool[index] = { mesh, mat };
    }
    return this._ringPool[index];
  }

  setCameraMode(mode) {
    this.cameraMode = mode;
    this.controls.enabled = mode === 'orbit';
  }

  setNavScenario(sc) {
    this.navScenario = sc;
  }

  resize(width, height) {
    if (!width || !height) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this._resizeOverlay(width, height);
  }

  /**
   * 네비 경로(분기점 / 교차로 좌회전)에 맞춰 3D 가상도로 & NOA 동적 유도선 생성
   */
  _updateNavVirtualRoadAndPath(basePathPts, dt, distTravelled) {
    // 쉐브론 화살표 전방으로 흐르는 애니메이션
    this.chevronTex.offset.y -= dt * 2.2;

    // 분기점/교차로 전방 거리 (실차 주행 속도에 맞춰 65m -> 18m로 자연스럽게 다가오며 순환)
    const cycleDist = 52 - ((distTravelled * 0.65) % 34); // 52m ~ 18m

    if (this.navScenario === 'lane_change_exit' || this.navScenario === 'already_in_exit') {
      this.crossGroup.visible = false;
      this.branchRoadMesh.visible = true;
      this.branchEdgeL.visible = true;
      this.branchEdgeR.visible = true;

      const splitZ = cycleDist; // 우측 분기점 시작 지점
      const isAlreadyInLane = this.navScenario === 'already_in_exit';
      // 이미 진출차로에 미리 들어가 있으면 분기 램프가 바로 내 차로 우측(-0.2m)에서 자연스럽게 열리고,
      // 아직 2차선에 있으면 한 차로 오른쪽(-3.4m)에서 분기 램프가 열림!
      const exitLaneOffset = isAlreadyInLane ? 0.0 : -3.45;

      // 1) 갈라져 나가는 우측 분기점 3D 램프 도로 메쉬 생성
      const rampPts = [];
      for (let i = 0; i <= 20; i++) {
        const u = i / 20;
        const z = splitZ - 6 + u * 66;
        const baseX = sampleCurveX(basePathPts, Math.min(90, Math.max(0, z)));
        // splitZ 이후부터 오른쪽(-X)으로 부드럽게 갈라져 나가는 분기 램프 곡선
        const flare = z > splitZ ? -Math.pow((z - splitZ) / 38, 1.55) * 14.5 : 0;
        rampPts.push([baseX + exitLaneOffset + flare, z]);
      }
      updateRibbonAlongCurve(this.branchRoadGeo, rampPts, 2.35, 0.008);
      const leftEdge = rampPts.map((p) => [p[0] + 2.35, p[1]]);
      const rightEdge = rampPts.map((p) => [p[0] - 2.35, p[1]]);
      updateRibbonAlongCurve(this.branchEdgeL.geometry, leftEdge, 0.11, 0.032);
      updateRibbonAlongCurve(this.branchEdgeR.geometry, rightEdge, 0.11, 0.032);

      // 2) 권장 차로 바닥 하이라이트 (우측 진출 차로 미리 강조)
      const recPts = [];
      for (let i = 0; i <= 22; i++) {
        const z = 2 + i * 3.8;
        const baseX = sampleCurveX(basePathPts, Math.min(90, z));
        const flare = z > splitZ ? -Math.pow((z - splitZ) / 38, 1.55) * 14.5 : 0;
        recPts.push([baseX + exitLaneOffset + flare, z]);
      }
      updateRibbonAlongCurve(this.targetLaneGeo, recPts, 1.55, 0.025);
      this.targetLaneMesh.visible = true;

      // 3) NOA / 네비 가야 할 방향 동적 유도선 (현재 차로 -> 목표 차로 미리 이동 or 직결!)
      const navPts = [];
      for (let i = 0; i <= 32; i++) {
        const z = 2.6 + i * 2.5;
        const baseX = sampleCurveX(basePathPts, Math.min(90, z));
        let latOffset = 0;
        if (isAlreadyInLane) {
          // 이미 진출 차로에 미리 들어와 있음 -> 불필요한 꺾임 없이 바로 분기 램프로 직결!
          latOffset = z > splitZ ? -Math.pow((z - splitZ) / 38, 1.55) * 14.5 : 0;
        } else {
          // 아직 본선 차로 -> 6m~26m 구간에서 우측 목표 차로(-3.45m)로 미리 부드럽게 차선 변경 유도 후 분기 램프로 직결!
          const lcFrac = Math.max(0, Math.min(1, (z - 6) / 20));
          const smoothLc = lcFrac * lcFrac * (3 - 2 * lcFrac);
          const flare = z > splitZ ? -Math.pow((z - splitZ) / 38, 1.55) * 14.5 : 0;
          latOffset = exitLaneOffset * smoothLc + flare;
        }
        navPts.push([baseX + latOffset, z]);
      }
      updateRibbonAlongCurve(this.navPathGeo, navPts, 0.98, 0.048);

      return {
        tbtIcon: '↱',
        tbtDistM: Math.max(15, Math.round(splitZ + 12)),
        tbtTitle: '판교JC 우측 분기점 진출',
        noaGuide: isAlreadyInLane
          ? 'NOA 진출 차로 유지 · 분기점 직결 유도'
          : 'NOA 우측 차선변경 예정 → 분기점 진출',
        noaColor: isAlreadyInLane ? '#38bdf8' : '#34d399',
        signalText: null,
      };
    } else {
      // 시나리오 3: 교차로 좌회전 + 3D 신호등 + 좌측으로 꺾이는 가상도로 생성
      const interZ = cycleDist + 4;
      const interX = sampleCurveX(basePathPts, Math.min(90, interZ));
      this.crossGroup.visible = true;
      this.crossGroup.position.set(interX, 0, interZ);

      // 좌회전 진출 3D 가상도로 (교차로 중심에서 좌측 +X 방향으로 꺾여 나감)
      const turnRoadPts = [];
      for (let i = 0; i <= 20; i++) {
        const u = i / 20;
        const angle = u * (Math.PI * 0.5); // 0 -> 90도 좌회전
        const R = 14.0;
        const x = interX + (1 - Math.cos(angle)) * R + (u > 0.7 ? (u - 0.7) * 28 : 0);
        const z = interZ - 8 + Math.sin(angle) * R;
        turnRoadPts.push([x, z]);
      }
      this.branchRoadMesh.visible = true;
      this.branchEdgeL.visible = true;
      this.branchEdgeR.visible = true;
      updateRibbonAlongCurve(this.branchRoadGeo, turnRoadPts, 3.2, 0.009);
      updateRibbonAlongCurve(this.branchEdgeL.geometry, turnRoadPts.map(p => [p[0], p[1] + 3.2]), 0.11, 0.032);
      updateRibbonAlongCurve(this.branchEdgeR.geometry, turnRoadPts.map(p => [p[0], p[1] - 3.2]), 0.11, 0.032);

      // 좌회전 유도 경로 리본 (현재 차로 -> 교차로 진입 -> 좌측 90도 회전!)
      const navPts = [];
      for (let i = 0; i <= 12; i++) {
        const z = 2.6 + ((interZ - 8 - 2.6) * i) / 12;
        const bx = sampleCurveX(basePathPts, Math.min(90, Math.max(0, z)));
        navPts.push([bx, z]);
      }
      for (let i = 1; i <= 18; i++) {
        const u = i / 18;
        const angle = u * (Math.PI * 0.5);
        const R = 14.0;
        const x = interX + (1 - Math.cos(angle)) * R + (u > 0.8 ? (u - 0.8) * 24 : 0);
        const z = interZ - 8 + Math.sin(angle) * R;
        navPts.push([x, z]);
      }
      updateRibbonAlongCurve(this.navPathGeo, navPts, 0.96, 0.048);
      this.targetLaneMesh.visible = false;

      return {
        tbtIcon: '↰',
        tbtDistM: Math.max(15, Math.round(interZ)),
        tbtTitle: '서현역 사거리 좌회전',
        noaGuide: 'NOA 좌회전 경로 유도 · 좌회전 녹색불 14초',
        noaColor: '#34d399',
        signalText: '좌회전 녹색 · 14s',
      };
    }
  }

  renderFrame(f, dt, timeSec, distTravelled = 0) {
    const cs = f.cs || {};
    const speedMs = cs.v || 0;
    const steerRad = ((cs.steer || 0) * Math.PI) / 180;

    if (this.isPbr && this.asphaltTex) {
      this._asphaltScroll += speedMs * dt * 0.14;
      this.asphaltTex.offset.y = -this._asphaltScroll;
    }

    // 1. GV80 자차 (항상 (0,0,0))
    const blinker =
      this.navScenario === 'lane_change_exit'
        ? 'right'
        : this.navScenario === 'left_turn_signal'
          ? 'left'
          : cs.lblink
            ? 'left'
            : cs.rblink
              ? 'right'
              : 'off';

    this.gv80.root.position.set(0, 0, 0);
    this.gv80.root.rotation.y = 0;
    this.gv80.updateState({
      speedMs,
      steerRad,
      brake: cs.brake ? 1 : 0,
      turnSignal: blinker,
      rollRad: 0,
      pitchRad: 0,
      timeSec,
      dt,
    });

    // 2. 실제 modelV2 도로 경계 & 차선
    const rearZ = -22;
    if (f.m?.edges?.length >= 2) {
      const eL = [[-f.m.edges[0][0][1], rearZ], ...f.m.edges[0].filter(p => p[0] <= 115).map(p => [-p[1], p[0]])];
      const eR = [[-f.m.edges[1][0][1], rearZ], ...f.m.edges[1].filter(p => p[0] <= 115).map(p => [-p[1], p[0]])];
      updateStripFromTwoCurves(this.roadGeo, eL, eR, 0.0);
      updateRibbonAlongCurve(this.edgeMeshes[0].geometry, eL, 0.13, 0.03);
      updateRibbonAlongCurve(this.edgeMeshes[1].geometry, eR, 0.13, 0.03);
      this.roadMesh.visible = true;
    }

    const lanes = f.m?.lanes || [];
    for (let i = 0; i < 4; i++) {
      const lane = lanes[i];
      const mesh = this.laneMeshes[i];
      if (!lane || lane.p < 0.25 || !lane.pts?.length) {
        mesh.visible = false;
        continue;
      }
      const pts = [[-lane.pts[0][1], rearZ], ...lane.pts.filter(p => p[0] <= 115).map(p => [-p[1], p[0]])];
      const isCenter = i === 1 || i === 2;
      updateRibbonAlongCurve(mesh.geometry, pts, isCenter ? 0.08 : 0.055, 0.02);
      mesh.material.opacity = Math.min(0.9, lane.p) * (isCenter ? 0.9 : 0.5);
      mesh.visible = true;
    }

    const basePathPts = (f.m?.path || []).filter(p => p[0] >= 0 && p[0] <= 95).map(p => [-p[1], p[0]]);
    if (basePathPts.length > 2) {
      updateRibbonAlongCurve(this.pathGeo, basePathPts, 0.85, 0.028);
      this.pathMesh.visible = true;
    }

    // 3. 네비 경로 기반 3D 분기/교차로 가상도로 + NOA 동적 유도선 갱신!
    const navHud = this._updateNavVirtualRoadAndPath(basePathPts, dt, distTravelled);

    // 4. BSD 경고 존
    const pulse = 0.55 + 0.45 * Math.sin(timeSec * 8);
    this.bsdLeftMat.opacity = cs.lb ? 0.34 * pulse : 0;
    this.bsdRightMat.opacity = cs.rb ? 0.34 * pulse : 0;

    // 5. 360° 레이더 융합 객체
    const fused = fuseRealFrameObjects(f);
    const tagged = [];

    if (this.isPbr) {
      const actors = [];
      let leadId = null;
      let ringIdx = 0;
      fused.forEach((o, i) => {
        const isLead = f.l1 && Math.abs(o.z - f.l1.d) < 3.5 && Math.abs(o.x - f.l1.y) < 1.5;
        const isDangerSide = (o.z > -14 && o.z < 7 && Math.abs(o.x) < 5.2 && ((o.x > 0 && cs.lb) || (o.x < 0 && cs.rb)));
        const isOncoming = o.vx < -11.0 && Math.abs(o.x) > 1.8;
        const id = `obj_${i}`;
        if (isLead) leadId = id;
        actors.push({
          id,
          kind: o.len > 4.9 ? 'suv' : 'sedan',
          x: o.x,
          z: o.z,
          yaw: isOncoming ? Math.PI : 0,
          speedMs: Math.max(0, speedMs + o.vx),
          isBraking: isLead && o.vx < -2.5,
          isBsdThreat: isDangerSide,
        });
        if (isLead || isDangerSide || isOncoming) {
          const r = this._getOrCreateRing(ringIdx++);
          r.mesh.visible = true;
          r.mesh.position.set(o.x, 0.04, o.z);
          r.mat.color.setHex(isLead ? 0x34d399 : isDangerSide ? 0xef4444 : 0xfbbf24);
        }
        tagged.push({ o, isLead, isDangerSide, isOncoming });
      });
      for (let i = ringIdx; i < this._ringPool.length; i++) this._ringPool[i].mesh.visible = false;
      this.trafficPool.sync(this.trafficGroup, actors, leadId, timeSec, dt);
    } else {
      fused.forEach((o, i) => {
        const isLead = f.l1 && Math.abs(o.z - f.l1.d) < 3.5 && Math.abs(o.x - f.l1.y) < 1.5;
        const isDangerSide = (o.z > -14 && o.z < 7 && Math.abs(o.x) < 5.2 && ((o.x > 0 && cs.lb) || (o.x < 0 && cs.rb)));
        const isOncoming = o.vx < -11.0 && Math.abs(o.x) > 1.8;
        const box = this._getOrCreateBox(i);
        box.grp.visible = true;
        box.grp.position.set(o.x, 0, o.z);
        box.grp.rotation.y = isOncoming ? Math.PI : 0;
        if (isLead) { box.bodyMat.color.setHex(0x10b981); box.lineMat.color.setHex(0xa7f3d0); }
        else if (isDangerSide) { box.bodyMat.color.setHex(0xef4444); box.lineMat.color.setHex(0xfecaca); }
        else if (isOncoming) { box.bodyMat.color.setHex(0xd97706); box.lineMat.color.setHex(0xfde68a); }
        else { box.bodyMat.color.setHex(0x475569); box.lineMat.color.setHex(0x94a3b8); }
        tagged.push({ o, isLead, isDangerSide, isOncoming });
      });
      for (let i = fused.length; i < this._boxPool.length; i++) this._boxPool[i].grp.visible = false;
    }

    // 6. 카메라
    if (this.cameraMode === 'orbit') {
      this.controls.target.set(0, 0.8, 8);
      this.controls.update();
    } else {
      let pos, target;
      if (this.cameraMode === 'top') {
        pos = [0, 42, 14];
        target = [0, 0, 18];
      } else if (this.cameraMode === 'hero') {
        pos = [4.5, 3.0, -6.5];
        target = [0, 0.9, 6];
      } else {
        pos = [0, 9.2, -13.0];
        target = [0, 0.5, 22];
      }
      this.camera.position.lerp(new THREE.Vector3(...pos), Math.min(1, dt * 6));
      this.cameraTarget.lerp(new THREE.Vector3(...target), Math.min(1, dt * 6));
      this.camera.lookAt(this.cameraTarget);
    }

    this.renderer.render(this.scene, this.camera);
    this._drawTags(tagged);

    return {
      fusedCount: fused.length,
      frontCount: (f.fr || []).length,
      c24Count: (f.c24 || []).length,
      c27Count: (f.c27 || []).length,
      navHud,
      blinker,
    };
  }

  _drawTags(tagged) {
    const ctx = this.overlayCtx;
    const w = this._viewW;
    const h = this._viewH;
    ctx.clearRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const { o, isLead, isDangerSide, isOncoming } of tagged) {
      const show = isLead || isDangerSide || (o.z > -8 && o.z < 34 && Math.abs(o.x) < 9);
      if (!show) continue;
      this._projVec.set(o.x, 2.05, o.z);
      this._projVec.project(this.camera);
      if (this._projVec.z > 1 || this._projVec.z < -1) continue;
      const sx = (this._projVec.x * 0.5 + 0.5) * w;
      const sy = (-this._projVec.y * 0.5 + 0.5) * h;
      if (sx < 30 || sx > w - 30 || sy < 30 || sy > h - 30) continue;

      const text = isLead
        ? `LEAD ${o.z.toFixed(1)}m`
        : `${Math.round(o.z)}m · ${Math.round(o.vx * 3.6)}km/h`;
      ctx.font = '700 11px Consolas, system-ui, sans-serif';
      const tw = ctx.measureText(text).width + 12;
      ctx.fillStyle = isLead ? 'rgba(6,78,59,0.9)' : isDangerSide ? 'rgba(127,29,29,0.9)' : isOncoming ? 'rgba(120,53,15,0.88)' : 'rgba(15,23,42,0.85)';
      ctx.strokeStyle = isLead ? '#34d399' : isDangerSide ? '#f87171' : isOncoming ? '#fbbf24' : '#64748b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(sx - tw / 2, sy - 10, tw, 20, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(text, sx, sy);
    }
  }

  dispose() {
    this.controls.dispose();
    this._envRT?.dispose();
    this.asphaltTex?.dispose();
    this.chevronTex?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) this.container.removeChild(this.renderer.domElement);
    if (this.overlayCanvas.parentNode === this.container) this.container.removeChild(this.overlayCanvas);
  }
}
