import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { createGV80Model } from '../models/gv80Model.js';
import { createTrafficPool } from '../models/trafficModels.js';

/**
 * 원본 gv80-bev-replay/index.html의 360° 센서 융합 로직 유지.
 * Three.js 오른손 좌표계: +Z = 전방, +X = 좌측, +Y = 위쪽
 */
export function fuseRealFrameObjects(f) {
  const raw = [];
  for (const o of f.fr || []) {
    const z = o[1], x = o[2], vx = o[3];
    if (z < 0.5 || z > 105 || Math.abs(x) > 18) continue;
    raw.push({ z, x, vx, len: 4.5, wid: 1.9, src: 'fr', id: o[0] });
  }
  for (const o of f.c24 || []) {
    const z = o[1], x = o[2], vx = o[3];
    if (z < -35 || z > 85 || Math.abs(x) > 18) continue;
    raw.push({ z, x, vx, len: Math.max(3.6, Math.min(5.2, o[4] || 4.4)), wid: 1.85, src: 'c24', id: o[0] });
  }
  for (const o of f.c27 || []) {
    const z = o[1], x = o[2], vx = o[3];
    if (z < -35 || z > 85 || Math.abs(x) > 18) continue;
    raw.push({ z, x, vx, len: Math.max(3.6, Math.min(5.2, o[4] || 4.4)), wid: 1.85, src: 'c27', id: o[0] });
  }

  const clusters = [];
  for (const p of raw) {
    let matched = null;
    for (const c of clusters) {
      if (Math.abs(p.z - c.z) < 2.8 && Math.abs(p.x - c.x) < 1.55 && Math.abs(p.vx - c.vx) < 3.8) {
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

/**
 * 테슬라 FSD 스타일 깔끔한 다크 슬레이트 아스팔트 텍스처 (배경과 확실히 구분되는 세련된 명도)
 */
function createTeslaAsphaltTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#242b38';
  ctx.fillRect(0, 0, 512, 512);
  const img = ctx.getImageData(0, 0, 512, 512);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 10;
    d[i] = Math.max(24, Math.min(64, d[i] + n));
    d[i + 1] = Math.max(30, Math.min(72, d[i + 1] + n));
    d[i + 2] = Math.max(40, Math.min(86, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 16);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 점선 차선 텍스처 (테슬라 FSD 스타일 깔끔한 흰색 대시)
 */
function createDashedLineTexture() {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 32, 256);
  ctx.fillStyle = 'rgba(241, 245, 249, 0.92)';
  ctx.fillRect(6, 20, 20, 118);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 14);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 테슬라 FSD 시그니처 블루 경로 리본 텍스처 (부드러운 코어 발광 + 은은한 흐름 화살표)
 */
function createTeslaPathTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 256);

  // 부드러운 블루 코어 그라데이션
  const bg = ctx.createLinearGradient(0, 0, 128, 0);
  bg.addColorStop(0.0, 'rgba(37, 99, 235, 0.0)');
  bg.addColorStop(0.16, 'rgba(59, 130, 246, 0.42)');
  bg.addColorStop(0.50, 'rgba(96, 165, 250, 0.78)');
  bg.addColorStop(0.84, 'rgba(59, 130, 246, 0.42)');
  bg.addColorStop(1.0, 'rgba(37, 99, 235, 0.0)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 128, 256);

  // 깔끔하고 세련된 화이트-아이스 블루 쉐브론
  ctx.strokeStyle = 'rgba(224, 242, 254, 0.88)';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  [84, 212].forEach((cy) => {
    ctx.beginPath();
    ctx.moveTo(36, cy + 20);
    ctx.lineTo(64, cy - 12);
    ctx.lineTo(92, cy + 20);
    ctx.stroke();
  });

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 8);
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
  if (n < 2) {
    geo.setDrawRange(0, 0);
    return;
  }
  const pos = geo.attributes.position.array;
  const uv = geo.attributes.uv.array;
  let dist = 0;
  for (let i = 0; i < n; i++) {
    const l = leftPts[i];
    const r = rightPts[i];
    if (i > 0) {
      const mx0 = (leftPts[i - 1][0] + rightPts[i - 1][0]) * 0.5;
      const mz0 = (leftPts[i - 1][1] + rightPts[i - 1][1]) * 0.5;
      const mx1 = (l[0] + r[0]) * 0.5;
      const mz1 = (l[1] + r[1]) * 0.5;
      dist += Math.hypot(mx1 - mx0, mz1 - mz0);
    }
    const base = i * 6;
    pos[base] = l[0]; pos[base + 1] = y; pos[base + 2] = l[1];
    pos[base + 3] = r[0]; pos[base + 4] = y; pos[base + 5] = r[1];
    const uBase = i * 4;
    const v = dist / 90.0;
    uv[uBase] = 0; uv[uBase + 1] = v;
    uv[uBase + 2] = 1; uv[uBase + 3] = v;
  }
  geo.setDrawRange(0, (n - 1) * 6);
  geo.attributes.position.needsUpdate = true;
  geo.attributes.uv.needsUpdate = true;
  geo.computeVertexNormals();
}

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
    const nx = (dz / len) * halfWidth;
    const nz = (-dx / len) * halfWidth;
    left.push([pts[i][0] + nx, pts[i][1] + nz]);
    right.push([pts[i][0] - nx, pts[i][1] - nz]);
  }
  updateStripFromTwoCurves(geo, left, right, y);
}

/**
 * 곡선에서 법선 방향으로 offset만큼 평행 이동한 폴리라인 반환 (도로 외곽 실선·차선용)
 */
function offsetCurve(pts, lateralOffset) {
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(n - 1, i + 1)];
    const dx = next[0] - prev[0];
    const dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = (dz / len) * lateralOffset;
    const nz = (-dx / len) * lateralOffset;
    out.push([pts[i][0] + nx, pts[i][1] + nz]);
  }
  return out;
}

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
 * 테슬라 FSD 클린 스타일 3D 듀얼 렌더러
 * - 확실하게 구분되는 다크 슬레이트 아스팔트 도로 (본선 + 분기 램프 + 교차로가 하나의 도로로 자연스럽게 연결!)
 * - 깔끔한 흰색 점선/실선 차선 & 연석(보라색/그리드 잡선 제거)
 * - 테슬라 FSD 시그니처 블루 주행 유도선 (항상 도로 위를 따라감!)
 */
export class RealLogDualRenderer {
  constructor(container, { mode = 'performance' } = {}) {
    this.container = container;
    this.mode = mode;
    this.isPbr = mode === 'realistic';
    this.cameraMode = 'fsd';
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
    this.renderer.toneMappingExposure = this.isPbr ? 0.96 : 1.0;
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

    // 테슬라 FSD 다크 모드 배경 (도로와 확연히 대비되는 깊은 매트 다크)
    this.scene = new THREE.Scene();
    const bgHex = 0x0b0f17;
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = new THREE.FogExp2(bgHex, 0.0072);

    this.camera = new THREE.PerspectiveCamera(48, width / height, 0.3, 240);
    this.camera.position.set(0, 9.2, -12.8);
    this.cameraTarget = new THREE.Vector3(0, 0.5, 22);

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
    this._scroll = 0;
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
      this.scene.environmentIntensity = 0.45;
      pmrem.dispose();

      this.scene.add(new THREE.HemisphereLight(0xb8d4f4, 0x111827, 0.72));

      const sun = new THREE.DirectionalLight(0xf1f7ff, 1.35);
      sun.position.set(14, 26, -8);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.camera.left = -30;
      sun.shadow.camera.right = 30;
      sun.shadow.camera.top = 65;
      sun.shadow.camera.bottom = -20;
      sun.shadow.bias = -0.0005;
      this.scene.add(sun);

      const rim = new THREE.DirectionalLight(0x60a5fa, 0.35);
      rim.position.set(-16, 12, 24);
      this.scene.add(rim);
    } else {
      this.scene.add(new THREE.HemisphereLight(0xdbeafe, 0x111827, 1.05));
      const dir = new THREE.DirectionalLight(0xffffff, 0.85);
      dir.position.set(10, 22, -10);
      this.scene.add(dir);
    }
  }

  _createRoadMaterial() {
    if (this.isPbr) {
      if (!this.asphaltTex) this.asphaltTex = createTeslaAsphaltTexture();
      return new THREE.MeshStandardMaterial({
        map: this.asphaltTex,
        color: 0xffffff,
        roughness: 0.86,
        metalness: 0.04,
        side: THREE.DoubleSide,
      });
    }
    return new THREE.MeshBasicMaterial({
      color: 0x222936,
      side: THREE.DoubleSide,
    });
  }

  _setupDynamicRoad() {
    // 깔끔한 테슬라 다크 그라운드 (잡스러운 그리드 없음!)
    const groundGeo = new THREE.PlaneGeometry(340, 340);
    groundGeo.rotateX(-Math.PI / 2);
    const ground = new THREE.Mesh(groundGeo, new THREE.MeshBasicMaterial({ color: 0x0b0f17 }));
    ground.position.y = -0.04;
    this.scene.add(ground);

    // 본선 아스팔트 도로 (배경 #0b0f17 대비 확실히 보이는 #222936 슬레이트 아스팔트!)
    this.roadGeo = buildStripGeometry(24);
    this.roadMat = this._createRoadMaterial();
    this.roadMesh = new THREE.Mesh(this.roadGeo, this.roadMat);
    this.roadMesh.receiveShadow = this.isPbr;
    this.scene.add(this.roadMesh);

    // 본선 도로 외곽 실선 (깔끔한 연회색/화이트 연석 경계)
    this.edgeMeshes = [0, 1].map(() => {
      const geo = buildStripGeometry(24);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
      });
      const m = new THREE.Mesh(geo, mat);
      this.scene.add(m);
      return m;
    });

    // 본선 점선 차선 (텍스처 스크롤로 실제 주행감!)
    this.dashTex = createDashedLineTexture();
    this.laneMeshes = [0, 1, 2, 3].map((idx) => {
      const geo = buildStripGeometry(24);
      const isCenter = idx === 1 || idx === 2;
      const mat = new THREE.MeshBasicMaterial({
        map: this.dashTex,
        color: isCenter ? 0xf8fafc : 0xcbd5e1,
        transparent: true,
        opacity: isCenter ? 0.90 : 0.50,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const m = new THREE.Mesh(geo, mat);
      this.scene.add(m);
      return m;
    });

    // 좌/우 BSD 경고 존 (테슬라 FSD 스타일 은은한 레드 그라데이션)
    const bsdGeo = new THREE.PlaneGeometry(3.2, 10.5);
    bsdGeo.rotateX(-Math.PI / 2);
    this.bsdLeftMat = new THREE.MeshBasicMaterial({
      color: 0xef4444, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false,
    });
    this.bsdRightMat = this.bsdLeftMat.clone();
    this.bsdLeftMesh = new THREE.Mesh(bsdGeo, this.bsdLeftMat);
    this.bsdLeftMesh.position.set(2.9, 0.04, -2.5);
    this.scene.add(this.bsdLeftMesh);
    this.bsdRightMesh = new THREE.Mesh(bsdGeo, this.bsdRightMat);
    this.bsdRightMesh.position.set(-2.9, 0.04, -2.5);
    this.scene.add(this.bsdRightMesh);
  }

  /**
   * 네비 경로에 맞춰 본선과 똑같은 선명한 아스팔트 도로(분기 램프 / 교차로 / 좌회전 도로 + 차선 + 연석)를 생성!
   */
  _setupNavVirtualRoad() {
    // 1. 분기 램프 / 좌회전 진출 아스팔트 도로 (본선과 완전히 동일한 선명한 슬레이트 아스팔트!)
    this.branchRoadGeo = buildStripGeometry(32);
    this.branchRoadMat = this._createRoadMaterial();
    this.branchRoadMesh = new THREE.Mesh(this.branchRoadGeo, this.branchRoadMat);
    this.branchRoadMesh.receiveShadow = this.isPbr;
    this.branchRoadMesh.position.y = 0.004;
    this.scene.add(this.branchRoadMesh);

    // 분기 도로 좌/우 흰색 외곽 실선 + 중앙 점선 차선
    const solidEdgeMat = new THREE.MeshBasicMaterial({
      color: 0xe2e8f0, transparent: true, opacity: 0.85, side: THREE.DoubleSide,
    });
    this.branchEdgeL = new THREE.Mesh(buildStripGeometry(32), solidEdgeMat);
    this.branchEdgeR = new THREE.Mesh(buildStripGeometry(32), solidEdgeMat);
    this.branchCenterDash = new THREE.Mesh(
      buildStripGeometry(32),
      new THREE.MeshBasicMaterial({
        map: this.dashTex,
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.scene.add(this.branchEdgeL, this.branchEdgeR, this.branchCenterDash);

    // 2. 교차로 횡단 도로 + 2차로 점선 + 정지선 + 횡단보도 + 깔끔한 3D 신호등
    this.crossGroup = new THREE.Group();
    const crossRoadMat = this._createRoadMaterial();
    const crossAsphalt = new THREE.Mesh(new THREE.PlaneGeometry(110, 15.0), crossRoadMat);
    crossAsphalt.rotation.x = -Math.PI / 2;
    crossAsphalt.position.y = 0.003;
    crossAsphalt.receiveShadow = this.isPbr;
    this.crossGroup.add(crossAsphalt);

    // 횡단 도로 상/하 외곽 실선 + 중앙선
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.82 });
    const yellowMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.82 });
    [-7.4, 7.4].forEach((oz) => {
      const l = new THREE.Mesh(new THREE.PlaneGeometry(110, 0.18), lineMat);
      l.rotation.x = -Math.PI / 2;
      l.position.set(0, 0.022, oz);
      this.crossGroup.add(l);
    });
    // 횡단 도로 노란 중앙선 (좌/우 뻗어가는 도로에 표시)
    [-34, 34].forEach((ox) => {
      const yl = new THREE.Mesh(new THREE.PlaneGeometry(52, 0.22), yellowMat);
      yl.rotation.x = -Math.PI / 2;
      yl.position.set(ox, 0.023, 0);
      this.crossGroup.add(yl);
    });

    // 정지선 + 횡단보도
    const stopLine = new THREE.Mesh(new THREE.PlaneGeometry(13.0, 0.42), lineMat);
    stopLine.rotation.x = -Math.PI / 2;
    stopLine.position.set(0, 0.026, -10.2);
    this.crossGroup.add(stopLine);

    for (let sx = -5.4; sx <= 5.4; sx += 1.2) {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 3.0), lineMat);
      s.rotation.x = -Math.PI / 2;
      s.position.set(sx, 0.025, -8.0);
      this.crossGroup.add(s);
    }

    // 테슬라 스타일 미니멀 3D 신호등 갠트리
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.65, roughness: 0.35 });
    const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 6.2, 10), poleMat);
    postL.position.set(8.2, 3.1, 7.6);
    const postR = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 6.2, 10), poleMat);
    postR.position.set(-8.2, 3.1, 7.6);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(17.0, 0.20, 0.20), poleMat);
    beam.position.set(0, 6.1, 7.6);
    const housing = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.82, 0.36), new THREE.MeshBasicMaterial({ color: 0x0f172a }));
    housing.position.set(0, 5.55, 7.5);
    this.crossGroup.add(postL, postR, beam, housing);

    const bulbGeo = new THREE.CircleGeometry(0.24, 18);
    [0x2b1212, 0x2b220d, 0x10b981, 0x34d399].forEach((col, i) => {
      const b = new THREE.Mesh(bulbGeo, new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }));
      b.position.set(0.90 - i * 0.60, 5.55, 7.31);
      this.crossGroup.add(b);
    });
    this.crossGroup.visible = false;
    this.scene.add(this.crossGroup);

    // 3. 권장 차로 바닥 은은한 블루 가이드 하이라이트
    this.targetLaneGeo = buildStripGeometry(32);
    this.targetLaneMat = new THREE.MeshBasicMaterial({
      color: 0x3b82f6,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.targetLaneMesh = new THREE.Mesh(this.targetLaneGeo, this.targetLaneMat);
    this.scene.add(this.targetLaneMesh);

    // 4. 테슬라 FSD 시그니처 블루 주행 유도선 (항상 아스팔트 도로 위!)
    this.navPathGeo = buildStripGeometry(40);
    this.pathTex = createTeslaPathTexture();
    this.navPathMat = new THREE.MeshBasicMaterial({
      map: this.pathTex,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.navPathMesh = new THREE.Mesh(this.navPathGeo, this.navPathMat);
    this.navPathMesh.renderOrder = 4;
    this.scene.add(this.navPathMesh);
  }

  _setupEgoCar() {
    this.gv80 = createGV80Model({
      colorKey: 'savileSilver',
      detail: this.isPbr ? 'high' : 'medium',
      castShadow: this.isPbr,
    });
    this.scene.add(this.gv80.root);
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
      const bodyGeo = new THREE.BoxGeometry(1.88, 1.36, 4.4);
      const bodyMat = new THREE.MeshLambertMaterial({ color: 0x94a3b8 });
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.position.y = 0.74;
      grp.add(body);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.50, 2.2), new THREE.MeshLambertMaterial({ color: 0x334155 }));
      roof.position.set(0, 1.54, -0.15);
      grp.add(roof);

      const wire = new THREE.LineSegments(new THREE.EdgesGeometry(bodyGeo), new THREE.LineBasicMaterial({ color: 0xe2e8f0 }));
      wire.position.y = 0.74;
      grp.add(wire);

      this.trafficGroup.add(grp);
      this._boxPool[index] = { grp, bodyMat, lineMat: wire.material };
    }
    return this._boxPool[index];
  }

  _getOrCreateRing(index) {
    if (!this._ringPool[index]) {
      const geo = new THREE.RingGeometry(1.30, 1.54, 28);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x3b82f6, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false,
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
   * 네비 경로에 맞춰 '유도선이 나가는 모든 구간'에 선명한 아스팔트 도로 + 차선 + 연석을 완벽하게 같이 생성!
   */
  _updateNavVirtualRoadAndPath(basePathPts, dt, distTravelled) {
    this.pathTex.offset.y -= dt * 2.0;

    // 분기점/교차로 전방 거리 (50m -> 20m 자연스럽게 접근)
    const cycleDist = 50 - ((distTravelled * 0.55) % 30);

    if (this.navScenario === 'lane_change_exit' || this.navScenario === 'already_in_exit') {
      this.crossGroup.visible = false;
      this.branchRoadMesh.visible = true;
      this.branchEdgeL.visible = true;
      this.branchEdgeR.visible = true;
      this.branchCenterDash.visible = true;

      const splitZ = cycleDist;
      const isAlreadyInLane = this.navScenario === 'already_in_exit';
      const exitLaneOffset = isAlreadyInLane ? 0.0 : -3.5;

      // 1) 본선 우측에서 매끄럽게 갈라져 나가는 2차로 폭(6.8m) 3D 분기 램프 아스팔트 도로 생성!
      const rampCenterPts = [];
      for (let i = 0; i <= 26; i++) {
        const u = i / 26;
        const z = -10 + u * 115; // 자차 뒤쪽부터 분기 끝까지 쭉 이어지는 진출 차로 + 분기 램프!
        const baseX = sampleCurveX(basePathPts, Math.min(90, Math.max(0, z)));
        const flare = z > splitZ ? -Math.pow((z - splitZ) / 36, 1.5) * 18.0 : 0;
        rampCenterPts.push([baseX + exitLaneOffset + flare, z]);
      }

      // 램프 아스팔트 면 (반폭 3.3m = 6.6m 넓은 램프 도로 -> 유도선이 절대 허공에 뜨지 않음!)
      updateRibbonAlongCurve(this.branchRoadGeo, rampCenterPts, 3.3, 0.008);
      // 램프 좌/우 흰색 외곽 실선 + 중앙 점선
      updateRibbonAlongCurve(this.branchEdgeL.geometry, offsetCurve(rampCenterPts, 3.25), 0.10, 0.026);
      updateRibbonAlongCurve(this.branchEdgeR.geometry, offsetCurve(rampCenterPts, -3.25), 0.10, 0.026);
      updateRibbonAlongCurve(this.branchCenterDash.geometry, offsetCurve(rampCenterPts, 1.7), 0.07, 0.024);

      // 2) 권장 차로 바닥 하이라이트 (우측 진출 차로 강조)
      updateRibbonAlongCurve(this.targetLaneGeo, rampCenterPts.filter(p => p[1] >= 0), 1.65, 0.022);
      this.targetLaneMesh.visible = !isAlreadyInLane;

      // 3) 테슬라 FSD 블루 주행 유도선 (현재 차로 -> 목표 차로 이동 or 직결, 항상 도로 위!)
      const navPts = [];
      for (let i = 0; i <= 34; i++) {
        const z = 2.6 + i * 2.8;
        const baseX = sampleCurveX(basePathPts, Math.min(90, z));
        const flare = z > splitZ ? -Math.pow((z - splitZ) / 36, 1.5) * 18.0 : 0;
        let latOffset = 0;
        if (isAlreadyInLane) {
          latOffset = flare;
        } else {
          const lcFrac = Math.max(0, Math.min(1, (z - 5) / 22));
          const smoothLc = lcFrac * lcFrac * (3 - 2 * lcFrac);
          latOffset = exitLaneOffset * smoothLc + flare;
        }
        navPts.push([baseX + latOffset, z]);
      }
      updateRibbonAlongCurve(this.navPathGeo, navPts, 0.92, 0.045);

      return {
        tbtIcon: '↱',
        tbtDistM: Math.max(15, Math.round(splitZ + 10)),
        tbtTitle: '판교JC 우측 분기점 진출',
        noaGuide: isAlreadyInLane
          ? 'NOA 진출 차로 유지 · 분기점 직결'
          : 'NOA 우측 차선변경 예정 → 분기점 진출',
        noaColor: '#60a5fa',
      };
    } else {
      // 시나리오 3: 교차로 좌회전 (횡단 도로 + 좌회전 2차로 진출 도로 + 3D 신호등 + 블루 유도선)
      const interZ = cycleDist + 2;
      const interX = sampleCurveX(basePathPts, Math.min(90, interZ));
      this.crossGroup.visible = true;
      this.crossGroup.position.set(interX, 0, interZ);

      // 좌회전 진출 아스팔트 도로 (교차로 진입 -> 부드러운 90° 곡선 -> 좌측(+X) 2차로 도로로 길게 뻗어나감)
      const turnRoadPts = [];
      for (let i = 0; i <= 18; i++) {
        const u = i / 18;
        const angle = u * (Math.PI * 0.5);
        const R = 11.5;
        const x = interX + (1 - Math.cos(angle)) * R;
        const z = interZ - 8.0 + Math.sin(angle) * R;
        turnRoadPts.push([x, z]);
      }
      // 좌회전 후 직진 뻗어나가는 구간 추가
      const last = turnRoadPts[turnRoadPts.length - 1];
      for (let k = 1; k <= 8; k++) {
        turnRoadPts.push([last[0] + k * 5.0, last[1]]);
      }

      this.branchRoadMesh.visible = true;
      this.branchEdgeL.visible = true;
      this.branchEdgeR.visible = true;
      this.branchCenterDash.visible = true;

      // 좌회전 도로 아스팔트 면 (폭 7.4m) + 외곽 실선 + 점선
      updateRibbonAlongCurve(this.branchRoadGeo, turnRoadPts, 3.7, 0.008);
      updateRibbonAlongCurve(this.branchEdgeL.geometry, offsetCurve(turnRoadPts, 3.65), 0.10, 0.026);
      updateRibbonAlongCurve(this.branchEdgeR.geometry, offsetCurve(turnRoadPts, -3.65), 0.10, 0.026);
      updateRibbonAlongCurve(this.branchCenterDash.geometry, turnRoadPts, 0.07, 0.024);

      // 테슬라 FSD 블루 좌회전 유도선 (자차 앞 -> 정지선 통과 -> 좌회전 도로 정중앙!)
      const navPts = [];
      const straightEndZ = interZ - 8.0;
      for (let i = 0; i <= 10; i++) {
        const z = 2.6 + ((straightEndZ - 2.6) * i) / 10;
        const bx = sampleCurveX(basePathPts, Math.min(90, Math.max(0, z)));
        navPts.push([bx, z]);
      }
      for (let i = 1; i < turnRoadPts.length; i++) {
        navPts.push(turnRoadPts[i]);
      }
      updateRibbonAlongCurve(this.navPathGeo, navPts, 0.92, 0.045);
      this.targetLaneMesh.visible = false;

      return {
        tbtIcon: '↰',
        tbtDistM: Math.max(15, Math.round(interZ)),
        tbtTitle: '서현역 사거리 좌회전',
        noaGuide: 'NOA 좌회전 경로 유도 · 좌회전 녹색불 14초',
        noaColor: '#60a5fa',
      };
    }
  }

  renderFrame(f, dt, timeSec, distTravelled = 0) {
    const cs = f.cs || {};
    const speedMs = cs.v || 0;
    const steerRad = ((cs.steer || 0) * Math.PI) / 180;

    // 도로 아스팔트 & 점선 차선 주행 스크롤
    this._scroll += speedMs * dt * 0.16;
    if (this.asphaltTex) this.asphaltTex.offset.y = -this._scroll;
    if (this.dashTex) this.dashTex.offset.y = -this._scroll * 0.9;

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

    // 실제 modelV2 본선 도로 경계 & 차선 (Three.js X = -p[1])
    const rearZ = -22;
    if (f.m?.edges?.length >= 2) {
      const eL = [[-f.m.edges[0][0][1], rearZ], ...f.m.edges[0].filter(p => p[0] <= 115).map(p => [-p[1], p[0]])];
      const eR = [[-f.m.edges[1][0][1], rearZ], ...f.m.edges[1].filter(p => p[0] <= 115).map(p => [-p[1], p[0]])];
      updateStripFromTwoCurves(this.roadGeo, eL, eR, 0.0);
      updateRibbonAlongCurve(this.edgeMeshes[0].geometry, eL, 0.10, 0.022);
      updateRibbonAlongCurve(this.edgeMeshes[1].geometry, eR, 0.10, 0.022);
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
      updateRibbonAlongCurve(mesh.geometry, pts, isCenter ? 0.085 : 0.06, 0.02);
      mesh.material.opacity = Math.min(0.92, lane.p) * (isCenter ? 0.92 : 0.55);
      mesh.visible = true;
    }

    const basePathPts = (f.m?.path || []).filter(p => p[0] >= 0 && p[0] <= 95).map(p => [-p[1], p[0]]);

    // 네비 경로 기반 3D 분기/교차로 도로 + 테슬라 블루 유도선 갱신
    const navHud = this._updateNavVirtualRoadAndPath(basePathPts, dt, distTravelled);

    // BSD 경고 존
    const pulse = 0.55 + 0.45 * Math.sin(timeSec * 8);
    this.bsdLeftMat.opacity = cs.lb ? 0.30 * pulse : 0;
    this.bsdRightMat.opacity = cs.rb ? 0.30 * pulse : 0;

    // 360° 레이더 융합 객체
    const fused = fuseRealFrameObjects(f);
    const tagged = [];

    if (this.isPbr) {
      const actors = [];
      let leadId = null;
      let ringIdx = 0;
      fused.forEach((o, i) => {
        const isLead = f.l1 && Math.abs(o.z - f.l1.d) < 3.5 && Math.abs(o.x - f.l1.y) < 1.5;
        const isDangerSide = (o.z > -12 && o.z < 7 && Math.abs(o.x) < 5.0 && ((o.x > 0 && cs.lb) || (o.x < 0 && cs.rb)));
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
        if (isLead || isDangerSide) {
          const r = this._getOrCreateRing(ringIdx++);
          r.mesh.visible = true;
          r.mesh.position.set(o.x, 0.04, o.z);
          r.mat.color.setHex(isLead ? 0x3b82f6 : 0xef4444);
        }
        tagged.push({ o, isLead, isDangerSide, isOncoming });
      });
      for (let i = ringIdx; i < this._ringPool.length; i++) this._ringPool[i].mesh.visible = false;
      this.trafficPool.sync(this.trafficGroup, actors, leadId, timeSec, dt);
    } else {
      fused.forEach((o, i) => {
        const isLead = f.l1 && Math.abs(o.z - f.l1.d) < 3.5 && Math.abs(o.x - f.l1.y) < 1.5;
        const isDangerSide = (o.z > -12 && o.z < 7 && Math.abs(o.x) < 5.0 && ((o.x > 0 && cs.lb) || (o.x < 0 && cs.rb)));
        const isOncoming = o.vx < -11.0 && Math.abs(o.x) > 1.8;
        const box = this._getOrCreateBox(i);
        box.grp.visible = true;
        box.grp.position.set(o.x, 0, o.z);
        box.grp.rotation.y = isOncoming ? Math.PI : 0;
        if (isLead) { box.bodyMat.color.setHex(0x60a5fa); box.lineMat.color.setHex(0xbfdbfe); }
        else if (isDangerSide) { box.bodyMat.color.setHex(0xef4444); box.lineMat.color.setHex(0xfecaca); }
        else { box.bodyMat.color.setHex(0x94a3b8); box.lineMat.color.setHex(0xcbd5e1); }
        tagged.push({ o, isLead, isDangerSide, isOncoming });
      });
      for (let i = fused.length; i < this._boxPool.length; i++) this._boxPool[i].grp.visible = false;
    }

    // 카메라
    if (this.cameraMode === 'orbit') {
      this.controls.target.set(0, 0.8, 10);
      this.controls.update();
    } else {
      let pos, target;
      if (this.cameraMode === 'top') {
        pos = [0, 44, 16];
        target = [0, 0, 20];
      } else if (this.cameraMode === 'hero') {
        pos = [4.5, 3.0, -6.5];
        target = [0, 0.9, 6];
      } else {
        pos = [0, 9.5, -13.2];
        target = [0, 0.4, 24];
      }
      this.camera.position.lerp(new THREE.Vector3(...pos), Math.min(1, dt * 6));
      this.cameraTarget.lerp(new THREE.Vector3(...target), Math.min(1, dt * 6));
      this.camera.lookAt(this.cameraTarget);
    }

    this.renderer.render(this.scene, this.camera);
    this._drawCleanTags(tagged);

    return {
      fusedCount: fused.length,
      frontCount: (f.fr || []).length,
      c24Count: (f.c24 || []).length,
      c27Count: (f.c27 || []).length,
      navHud,
      blinker,
    };
  }

  /**
   * 테슬라 FSD 미니멀 태그: 선행차(LEAD)와 근접 위험(BSD) 위주로 깔끔하게 표시 (겹침 최소화!)
   */
  _drawCleanTags(tagged) {
    const ctx = this.overlayCtx;
    const w = this._viewW;
    const h = this._viewH;
    ctx.clearRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const { o, isLead, isDangerSide } of tagged) {
      if (!isLead && !isDangerSide) continue;
      this._projVec.set(o.x, 2.0, o.z);
      this._projVec.project(this.camera);
      if (this._projVec.z > 1 || this._projVec.z < -1) continue;
      const sx = (this._projVec.x * 0.5 + 0.5) * w;
      const sy = (-this._projVec.y * 0.5 + 0.5) * h;
      if (sx < 30 || sx > w - 30 || sy < 30 || sy > h - 30) continue;

      const text = isLead ? `${o.z.toFixed(1)}m` : `주의 ${Math.round(o.z)}m`;
      ctx.font = '700 11px system-ui, sans-serif';
      const tw = ctx.measureText(text).width + 14;
      ctx.fillStyle = isLead ? 'rgba(30, 58, 138, 0.86)' : 'rgba(153, 27, 27, 0.88)';
      ctx.strokeStyle = isLead ? '#60a5fa' : '#f87171';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(sx - tw / 2, sy - 10, tw, 20, 10);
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
    this.dashTex?.dispose();
    this.pathTex?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) this.container.removeChild(this.renderer.domElement);
    if (this.overlayCanvas.parentNode === this.container) this.container.removeChild(this.overlayCanvas);
  }
}
