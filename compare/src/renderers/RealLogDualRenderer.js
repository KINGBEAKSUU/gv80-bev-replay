import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { createGV80Model } from '../models/gv80Model.js';
import { createTrafficPool } from '../models/trafficModels.js';

/**
 * 원본 gv80-bev-replay/index.html의 360° 센서 융합 로직을 100% 그대로 사용.
 * 좌표계 통일 (Three.js 오른손 좌표계, 카메라가 -Z에서 +Z 전방을 바라볼 때):
 *   +Z = 전방(Forward)
 *   +X = 좌측(Left)   <- 레이더 yRel은 좌측이 +, modelV2 y는 우측이 +이므로 modelV2는 부호 반전(-y)!
 *   +Y = 위쪽(Up)
 */
export function fuseRealFrameObjects(f) {
  const raw = [];
  for (const o of f.fr || []) {
    const z = o[1], x = o[2], vx = o[3]; // +x = LEFT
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
 * 두 폴리라인(좌/우 엣지) 사이를 채우는 동적 리본 메쉬 빌더
 */
function buildStripGeometry(maxPts) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(maxPts * 2 * 3);
  const uv = new Float32Array(maxPts * 2 * 2);
  const idx = [];
  for (let i = 0; i < maxPts - 1; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, c, b, b, c, d);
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

function updateRibbonFromCenterCurve(geo, pts, halfWidth, y = 0.03) {
  const left = pts.map((p) => [p[0] + halfWidth, p[1]]);
  const right = pts.map((p) => [p[0] - halfWidth, p[1]]);
  updateStripFromTwoCurves(geo, left, right, y);
}

/**
 * 실차 로그 전용 3D 듀얼 렌더러
 * - mode === 'performance': OpenGL ES 3.0 스타일 (초경량, 고대비 다크 로드, 선명한 차선/레이더 색상 구분 & 거리/속도 태그)
 * - mode === 'realistic'  : Google Filament PBR 스타일 (다크 톤매핑 PBR 아스팔트, IBL 금속 광택, 실시간 그림자, 3D 차량 메쉬)
 */
export class RealLogDualRenderer {
  constructor(container, { mode = 'performance' } = {}) {
    this.container = container;
    this.mode = mode;
    this.isPbr = mode === 'realistic';
    this.cameraMode = 'fsd';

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

    // 2D 인식 태그 오버레이 (거리/상대속도)
    this.overlayCanvas = document.createElement('canvas');
    this.overlayCanvas.className = 'perception-overlay-canvas';
    this.overlayCtx = this.overlayCanvas.getContext('2d');
    this._resizeOverlay(width, height);
    container.appendChild(this.overlayCanvas);

    this.scene = new THREE.Scene();
    const bgHex = this.isPbr ? 0x060a12 : 0x060911;
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = new THREE.FogExp2(bgHex, this.isPbr ? 0.0085 : 0.0075);

    this.camera = new THREE.PerspectiveCamera(50, width / height, 0.3, 220);
    this.camera.position.set(0, 7.6, -11.5);
    this.cameraTarget = new THREE.Vector3(0, 0.4, 16);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 60;
    this.controls.enabled = false;

    this._setupLights();
    this._setupDynamicRoad();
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
      // Google Filament PBR 스타일: 과다노출 없이 깊이감 있는 IBL + 방향성 그림자 조명
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this._envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
      this.scene.environment = this._envRT.texture;
      this.scene.environmentIntensity = 0.42;
      pmrem.dispose();

      const hemi = new THREE.HemisphereLight(0x9ec5fe, 0x0f172a, 0.65);
      this.scene.add(hemi);

      const sun = new THREE.DirectionalLight(0xeef6ff, 1.35);
      sun.position.set(14, 24, -6);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      sun.shadow.camera.left = -26;
      sun.shadow.camera.right = 26;
      sun.shadow.camera.top = 55;
      sun.shadow.camera.bottom = -20;
      sun.shadow.camera.near = 2;
      sun.shadow.camera.far = 90;
      sun.shadow.bias = -0.0005;
      this.scene.add(sun);

      const rim = new THREE.DirectionalLight(0x38bdf8, 0.45);
      rim.position.set(-16, 10, 22);
      this.scene.add(rim);
    } else {
      // OpenGL ES 3.0 스타일: 그림자·환경맵 없이 초경량 라이팅
      const hemi = new THREE.HemisphereLight(0xcbd5e1, 0x0f172a, 1.0);
      this.scene.add(hemi);
      const dir = new THREE.DirectionalLight(0xffffff, 0.9);
      dir.position.set(8, 20, -10);
      this.scene.add(dir);
    }
  }

  _setupDynamicRoad() {
    // 무한 다크 지면 베이스
    const groundGeo = new THREE.PlaneGeometry(260, 260);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshBasicMaterial({ color: 0x060911 });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.y = -0.04;
    this.scene.add(ground);

    // 거리 그리드 (OpenGL ES 스타일에서 선명하게, PBR에서 은은하게)
    const gridHelper = new THREE.GridHelper(160, 32, 0x1e293b, 0x0f172a);
    gridHelper.position.set(0, -0.02, 45);
    gridHelper.material.transparent = true;
    gridHelper.material.opacity = this.isPbr ? 0.22 : 0.45;
    this.scene.add(gridHelper);

    // modelV2 실제 roadEdges 사이 아스팔트 도로 메쉬 (동적 갱신)
    this.roadGeo = buildStripGeometry(24);
    if (this.isPbr) {
      this.asphaltTex = createDarkAsphaltTexture();
      this.roadMat = new THREE.MeshStandardMaterial({
        map: this.asphaltTex,
        color: 0xffffff,
        roughness: 0.84,
        metalness: 0.08,
      });
    } else {
      this.roadMat = new THREE.MeshBasicMaterial({
        color: 0x111827,
        transparent: true,
        opacity: 0.88,
      });
    }
    this.roadMesh = new THREE.Mesh(this.roadGeo, this.roadMat);
    this.roadMesh.receiveShadow = this.isPbr;
    this.scene.add(this.roadMesh);

    // modelV2 도로 경계선 (좌/우 보라색 프리스페이스 벽면 느낌)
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

    // modelV2 실제 4개 차선 (laneLines[0..3])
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

    // modelV2 실제 openpilot 주행 경로 리본
    this.pathGeo = buildStripGeometry(24);
    this.pathMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: this.isPbr ? 0.30 : 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.pathMesh = new THREE.Mesh(this.pathGeo, this.pathMat);
    this.scene.add(this.pathMesh);

    this.pathCenterGeo = buildStripGeometry(24);
    this.pathCenterMat = new THREE.MeshBasicMaterial({
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.pathCenterMesh = new THREE.Mesh(this.pathCenterGeo, this.pathCenterMat);
    this.scene.add(this.pathCenterMesh);

    // 좌/우 BSD 사각지대 경고 존 (지면 투영)
    const bsdGeo = new THREE.PlaneGeometry(3.2, 11.0);
    bsdGeo.rotateX(-Math.PI / 2);
    this.bsdLeftMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.bsdRightMat = this.bsdLeftMat.clone();

    this.bsdLeftMesh = new THREE.Mesh(bsdGeo, this.bsdLeftMat);
    this.bsdLeftMesh.position.set(2.9, 0.04, -3.0);
    this.scene.add(this.bsdLeftMesh);

    this.bsdRightMesh = new THREE.Mesh(bsdGeo, this.bsdRightMat);
    this.bsdRightMesh.position.set(-2.9, 0.04, -3.0);
    this.scene.add(this.bsdRightMesh);
  }

  _setupEgoCar() {
    this.gv80 = createGV80Model({
      colorKey: 'savileSilver',
      detail: this.isPbr ? 'high' : 'medium',
      castShadow: this.isPbr,
    });
    this.scene.add(this.gv80.root);

    // PBR 모드: 은은한 헤드라이트 바닥 빛 원뿔
    if (this.isPbr) {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 256;
      const ctx = c.getContext('2d');
      const g = ctx.createLinearGradient(0, 256, 0, 0);
      g.addColorStop(0, 'rgba(219, 234, 254, 0.30)');
      g.addColorStop(0.5, 'rgba(186, 230, 253, 0.10)');
      g.addColorStop(1, 'rgba(186, 230, 253, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(46, 256);
      ctx.lineTo(82, 256);
      ctx.lineTo(126, 0);
      ctx.lineTo(2, 0);
      ctx.closePath();
      ctx.fill();
      const beamTex = new THREE.CanvasTexture(c);
      const beamGeo = new THREE.PlaneGeometry(7.2, 16);
      beamGeo.rotateX(-Math.PI / 2);
      const beamMesh = new THREE.Mesh(
        beamGeo,
        new THREE.MeshBasicMaterial({
          map: beamTex,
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
    // Performance: 깔끔한 OpenGL ES 3.0 색상 분별 3D 박스+실루엣 풀
    // Realistic  : 실제 PBR 3D 차량 모델 풀 (createTrafficPool) + 하단 상태 링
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

      const edges = new THREE.EdgesGeometry(bodyGeo);
      const lineMat = new THREE.LineBasicMaterial({ color: 0x94a3b8 });
      const wire = new THREE.LineSegments(edges, lineMat);
      wire.position.y = 0.75;
      grp.add(wire);

      const roofGeo = new THREE.BoxGeometry(1.52, 0.52, 2.2);
      const roofMat = new THREE.MeshLambertMaterial({ color: 0x1e293b });
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.set(0, 1.56, -0.15);
      grp.add(roof);

      this.trafficGroup.add(grp);
      this._boxPool[index] = { grp, bodyMat, lineMat };
    }
    return this._boxPool[index];
  }

  _getOrCreateRing(index) {
    if (!this._ringPool[index]) {
      const geo = new THREE.RingGeometry(1.25, 1.52, 28);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x34d399,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false,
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

  resize(width, height) {
    if (!width || !height) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this._resizeOverlay(width, height);
  }

  renderFrame(f, dt, timeSec) {
    const cs = f.cs || {};
    const speedMs = cs.v || 0;
    const steerRad = ((cs.steer || 0) * Math.PI) / 180;

    // 1. 아스팔트 텍스처 스크롤 (PBR)
    if (this.isPbr && this.asphaltTex) {
      this._asphaltScroll += speedMs * dt * 0.14;
      this.asphaltTex.offset.y = -this._asphaltScroll;
    }

    // 2. GV80 자차 업데이트 (항상 원점 (0,0,0) = 실차 센서 기준점!)
    this.gv80.root.position.set(0, 0, 0);
    this.gv80.root.rotation.y = 0;
    this.gv80.updateState({
      speedMs,
      steerRad,
      brake: cs.brake ? 1 : 0,
      turnSignal: cs.lblink ? 'left' : cs.rblink ? 'right' : 'off',
      rollRad: 0,
      pitchRad: 0,
      timeSec,
      dt,
    });

    // 3. 실제 modelV2 도로 경계 (edges[0]=좌측, edges[1]=우측, Three.js X = -p[1]!)
    const rearZ = -22;
    if (f.m?.edges?.length >= 2) {
      const eL = [[ -f.m.edges[0][0][1], rearZ ], ...f.m.edges[0].filter(p => p[0] <= 115).map(p => [-p[1], p[0]])];
      const eR = [[ -f.m.edges[1][0][1], rearZ ], ...f.m.edges[1].filter(p => p[0] <= 115).map(p => [-p[1], p[0]])];
      updateStripFromTwoCurves(this.roadGeo, eL, eR, 0.0);
      updateRibbonFromCenterCurve(this.edgeMeshes[0].geometry, eL, 0.14, 0.03);
      updateRibbonFromCenterCurve(this.edgeMeshes[1].geometry, eR, 0.14, 0.03);
      this.roadMesh.visible = true;
      this.edgeMeshes[0].visible = true;
      this.edgeMeshes[1].visible = true;
    } else {
      this.roadMesh.visible = false;
    }

    // 4. 실제 modelV2 차선 4개 (lanes[0..3], Three.js X = -p[1]!)
    const lanes = f.m?.lanes || [];
    for (let i = 0; i < 4; i++) {
      const lane = lanes[i];
      const mesh = this.laneMeshes[i];
      if (!lane || lane.p < 0.25 || !lane.pts?.length) {
        mesh.visible = false;
        continue;
      }
      const pts = [[ -lane.pts[0][1], rearZ ], ...lane.pts.filter(p => p[0] <= 115).map(p => [-p[1], p[0]])];
      const isCenter = i === 1 || i === 2;
      updateRibbonFromCenterCurve(mesh.geometry, pts, isCenter ? 0.085 : 0.06, 0.02);
      mesh.material.opacity = Math.min(0.9, lane.p) * (isCenter ? 0.92 : 0.55);
      mesh.visible = true;
    }

    // 5. 실제 modelV2 주행 경로 리본 (Three.js X = -p[1]!)
    if (f.m?.path?.length > 2) {
      const pts = f.m.path.filter(p => p[0] >= 0 && p[0] <= 95).map(p => [-p[1], p[0]]);
      updateRibbonFromCenterCurve(this.pathGeo, pts, 0.92, 0.03);
      updateRibbonFromCenterCurve(this.pathCenterGeo, pts, 0.10, 0.04);
      this.pathMesh.visible = true;
      this.pathCenterMesh.visible = true;
    }

    // 6. BSD 경고 존
    const pulse = 0.55 + 0.45 * Math.sin(timeSec * 8);
    this.bsdLeftMat.opacity = cs.lb ? 0.34 * pulse : 0;
    this.bsdRightMat.opacity = cs.rb ? 0.34 * pulse : 0;

    // 7. 360° 레이더 융합 객체 렌더링 (원본 fuseRealFrameObjects 그대로!)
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

      for (let i = ringIdx; i < this._ringPool.length; i++) {
        this._ringPool[i].mesh.visible = false;
      }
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

        if (isLead) {
          box.bodyMat.color.setHex(0x10b981);
          box.lineMat.color.setHex(0xa7f3d0);
        } else if (isDangerSide) {
          box.bodyMat.color.setHex(0xef4444);
          box.lineMat.color.setHex(0xfecaca);
        } else if (isOncoming) {
          box.bodyMat.color.setHex(0xd97706);
          box.lineMat.color.setHex(0xfde68a);
        } else {
          box.bodyMat.color.setHex(0x475569);
          box.lineMat.color.setHex(0x94a3b8);
        }

        tagged.push({ o, isLead, isDangerSide, isOncoming });
      });

      for (let i = fused.length; i < this._boxPool.length; i++) {
        this._boxPool[i].grp.visible = false;
      }
    }

    // 8. 카메라 업데이트
    if (this.cameraMode === 'orbit') {
      this.controls.target.set(0, 0.8, 4);
      this.controls.update();
    } else {
      let pos, target;
      if (this.cameraMode === 'top') {
        pos = [0, 38, 8];
        target = [0, 0, 12];
      } else if (this.cameraMode === 'hero') {
        pos = [4.5, 3.0, -6.5];
        target = [0, 0.9, 4];
      } else {
        // 기본 3D FSD 시점 (gv80-bev-replay와 동일한 황금 비율!)
        pos = [0, 8.2, -12.2];
        target = [0, 0.5, 18];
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
      ctx.fillStyle = isLead
        ? 'rgba(6, 78, 59, 0.90)'
        : isDangerSide
          ? 'rgba(127, 29, 29, 0.90)'
          : isOncoming
            ? 'rgba(120, 53, 15, 0.88)'
            : 'rgba(15, 23, 42, 0.85)';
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
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
    if (this.overlayCanvas.parentNode === this.container) {
      this.container.removeChild(this.overlayCanvas);
    }
  }
}
