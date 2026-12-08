import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

import { createGV80Model } from '../models/gv80Model.js';
import { createTrafficPool } from '../models/trafficModels.js';
import { LANE_WIDTH, laneIndexToX } from '../sim/simulationEngine.js';
import {
  ROAD_Z_MIN,
  ROAD_Z_MAX,
  ROAD_WIDTH,
  curveOffsetX,
  createCurvedRoadGeometry,
  updateCurvedRoadGeometry,
  createRibbonGeometry,
  updateLaneRibbonGeometry,
  updatePathRibbonGeometry,
  getLaneDividerOffsets,
} from './roadGeometry.js';

const KIND_LABELS = {
  sedan: 'SEDAN',
  suv: 'SUV',
  truck: 'TRUCK',
  motorcycle: 'MOTO',
  pedestrian: 'PED',
  cone: 'CONE',
};

/**
 * 버전 2: 성능·인식·분별 위주 경량 버드뷰 렌더러
 * - 포스트프로세싱/그림자맵/환경큐브맵 제거로 최고 프레임레이트 유지
 * - InstancedMesh 점선 차선, 거리 그리드, 2D 프로젝션 인식 배지(거리·상대속도·TTC·차종·BSD) 제공
 */
export class PerformanceBirdView {
  constructor(container, { colorKey = 'savileSilver' } = {}) {
    this.container = container;
    this.cameraMode = 'fsd';

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = false;
    container.appendChild(this.renderer.domElement);

    // 2D 인식 오버레이 캔버스 (DOM 리플로우 없이 고속 객체 라벨/타겟 브래킷 렌더링)
    this.overlayCanvas = document.createElement('canvas');
    this.overlayCanvas.className = 'perception-overlay-canvas';
    this.overlayCtx = this.overlayCanvas.getContext('2d');
    this._resizeOverlay(width, height);
    container.appendChild(this.overlayCanvas);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070b12);
    this.scene.fog = new THREE.Fog(0x070b12, 65, 130);

    this.camera = new THREE.PerspectiveCamera(48, width / height, 0.3, 180);
    this.camera.position.set(1.2, 8.4, -10.8);
    this.cameraTarget = new THREE.Vector3(1.5, 0.4, 14);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minDistance = 4.5;
    this.controls.maxDistance = 48;
    this.controls.enabled = false;

    this._setupLights();
    this._setupVectorRoad();

    // 경량 머티리얼 + 정교한 GV80 실루엣 유지
    this.gv80 = createGV80Model({ colorKey, detail: 'medium', castShadow: false });
    this.scene.add(this.gv80.root);

    this._setupSensorOverlays();

    this.trafficGroup = new THREE.Group();
    this.scene.add(this.trafficGroup);
    this.trafficPool = createTrafficPool('performance');

    this._projVec = new THREE.Vector3();
    this._dummyObj = new THREE.Object3D();
  }

  _resizeOverlay(width, height) {
    const dpr = Math.min(window.devicePixelRatio, 1.5);
    this.overlayCanvas.width = Math.floor(width * dpr);
    this.overlayCanvas.height = Math.floor(height * dpr);
    this.overlayCanvas.style.width = `${width}px`;
    this.overlayCanvas.style.height = `${height}px`;
    this.overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._viewW = width;
    this._viewH = height;
  }

  _setupLights() {
    // 단일 헤미스피어 + 단일 디렉셔널 라이트 (그림자 없음)
    const hemi = new THREE.HemisphereLight(0xc2dcf8, 0x1a2232, 1.15);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffffff, 1.25);
    dir.position.set(10, 22, 14);
    this.scene.add(dir);
  }

  _setupVectorRoad() {
    // 고대비 매트 다크 로드
    this.roadGeo = createCurvedRoadGeometry(32);
    this.roadMesh = new THREE.Mesh(
      this.roadGeo,
      new THREE.MeshBasicMaterial({ color: 0x0d131d })
    );
    this.scene.add(this.roadMesh);

    // 20m / 40m / 60m 거리 참조 라인
    this.distRingMeshes = [];
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x1e293b,
      transparent: true,
      opacity: 0.75,
    });
    const ringGeo = new THREE.PlaneGeometry(ROAD_WIDTH, 0.14);
    ringGeo.rotateX(-Math.PI / 2);
    for (const distZ of [20, 40, 60]) {
      const m = new THREE.Mesh(ringGeo, ringMat);
      m.position.y = 0.014;
      this.scene.add(m);
      this.distRingMeshes.push({ mesh: m, z: distZ });
    }

    // 실선 (좌 황색 / 우 백색)
    this.dividers = getLaneDividerOffsets();
    this.leftSolidGeo = createRibbonGeometry(32);
    this.rightSolidGeo = createRibbonGeometry(32);
    this.scene.add(new THREE.Mesh(this.leftSolidGeo, new THREE.MeshBasicMaterial({ color: 0xfbbf24 })));
    this.scene.add(new THREE.Mesh(this.rightSolidGeo, new THREE.MeshBasicMaterial({ color: 0x94a3b8 })));

    // InstancedMesh로 모든 점선 차선을 단일 Draw Call로 렌더링!
    const dashGeo = new THREE.PlaneGeometry(0.18, 4.0);
    dashGeo.rotateX(-Math.PI / 2);
    const dashMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });
    this.dashSegmentsPerLane = 15;
    this.dashSpacing = 10.0;
    const totalDashes = this.dividers.dashedXs.length * this.dashSegmentsPerLane;
    this.dashInstanced = new THREE.InstancedMesh(dashGeo, dashMat, totalDashes);
    this.dashInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.dashInstanced);

    // 주행 경로 리본 (단순 MeshBasicMaterial — 셰이더/블룸 오버헤드 없음)
    this.pathGeo = createRibbonGeometry(28);
    this.pathMat = new THREE.MeshBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.pathMesh = new THREE.Mesh(this.pathGeo, this.pathMat);
    this.scene.add(this.pathMesh);

    // 경로 좌/우 외곽선 (분별력 극대화)
    this.pathCenterGeo = createRibbonGeometry(28);
    this.pathCenterMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.scene.add(new THREE.Mesh(this.pathCenterGeo, this.pathCenterMat));

    // 도심 횡단보도 & 정지선
    this.urbanGroup = new THREE.Group();
    const stopLine = new THREE.Mesh(
      new THREE.PlaneGeometry(ROAD_WIDTH - 2.4, 0.35),
      new THREE.MeshBasicMaterial({ color: 0xf8fafc })
    );
    stopLine.rotation.x = -Math.PI / 2;
    stopLine.position.set(0, 0.02, -3.2);
    this.urbanGroup.add(stopLine);

    const stripeGeo = new THREE.PlaneGeometry(0.65, 3.4);
    stripeGeo.rotateX(-Math.PI / 2);
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xcbd5e1 });
    for (let x = -6.8; x <= 6.8; x += 1.35) {
      const s = new THREE.Mesh(stripeGeo, stripeMat);
      s.position.set(x, 0.02, 0);
      this.urbanGroup.add(s);
    }
    this.urbanGroup.visible = false;
    this.scene.add(this.urbanGroup);
  }

  _setupSensorOverlays() {
    // 전방 레이더/비전 FOV 부채꼴 (인식 영역 시각화)
    const fovGeo = new THREE.RingGeometry(2.6, 26, 24, 1, Math.PI * 0.5 - 0.42, 0.84);
    fovGeo.rotateX(-Math.PI / 2);
    const fovMat = new THREE.MeshBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.06,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fovMesh = new THREE.Mesh(fovGeo, fovMat);
    fovMesh.position.y = 0.015;
    this.gv80.root.add(fovMesh);

    // 좌/우 측후방 BSD 레이더 섹터
    const bsdGeo = new THREE.RingGeometry(1.4, 3.6, 18, 1, -0.55, 1.1);
    bsdGeo.rotateX(-Math.PI / 2);
    this.bsdLeftMat = new THREE.MeshBasicMaterial({
      color: 0xff4d2e,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.bsdRightMat = this.bsdLeftMat.clone();

    const bsdL = new THREE.Mesh(bsdGeo, this.bsdLeftMat);
    bsdL.position.set(0.3, 0.02, -0.8);
    this.gv80.root.add(bsdL);

    const bsdR = new THREE.Mesh(bsdGeo, this.bsdRightMat);
    bsdR.rotation.z = Math.PI;
    bsdR.position.set(-0.3, 0.02, -0.8);
    this.gv80.root.add(bsdR);
  }

  setColor(colorKey) {
    this.gv80.setColor(colorKey);
  }

  setCameraMode(mode) {
    this.cameraMode = mode;
    this.controls.enabled = mode === 'orbit';
    if (mode === 'orbit') {
      this.controls.target.set(this.gv80.root.position.x, 0.9, 0.2);
      this.camera.position.set(this.gv80.root.position.x + 5.2, 3.6, -6.4);
      this.controls.update();
    }
  }

  resize(width, height) {
    if (!width || !height) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this._resizeOverlay(width, height);
  }

  _drawPerceptionOverlay(simState) {
    const ctx = this.overlayCtx;
    const w = this._viewW;
    const h = this._viewH;
    ctx.clearRect(0, 0, w, h);

    if (this.cameraMode === 'hero') return; // 차량 클로즈업 시 라벨 가림 방지

    const { actors, leadInfo, fcwAlert, scenarioId, trafficLight, crosswalkZ, curvature } = simState;

    // 도심 신호등 상단 인식 배지
    if (scenarioId === 'urban' && crosswalkZ > 0 && crosswalkZ < 75) {
      this._projVec.set(curveOffsetX(crosswalkZ, curvature), 4.6, crosswalkZ);
      this._projVec.project(this.camera);
      if (this._projVec.z < 1) {
        const sx = (this._projVec.x * 0.5 + 0.5) * w;
        const sy = (-this._projVec.y * 0.5 + 0.5) * h;
        const tlColor = trafficLight === 'red' ? '#ef4444' : trafficLight === 'yellow' ? '#f59e0b' : '#10b981';
        const tlText = trafficLight === 'red' ? 'STOP · RED' : trafficLight === 'yellow' ? 'CAUTION' : 'GO · GREEN';
        ctx.save();
        ctx.fillStyle = 'rgba(7, 11, 18, 0.85)';
        ctx.strokeStyle = tlColor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(sx - 44, sy - 14, 88, 22, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = tlColor;
        ctx.font = '700 10px Inter, Pretendard, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tlText, sx, sy - 3);
        ctx.restore();
      }
    }

    // 모든 주변 객체 인식 배지 투영
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const actor of actors) {
      if (actor.z < -12 || actor.z > 76) continue;
      const anchorY = actor.kind === 'truck' ? 3.25 : actor.kind === 'pedestrian' ? 1.85 : actor.kind === 'cone' ? 1.0 : 1.75;
      this._projVec.set(actor.x, anchorY, actor.z);
      this._projVec.project(this.camera);
      if (this._projVec.z > 1 || this._projVec.z < -1) continue;

      const sx = (this._projVec.x * 0.5 + 0.5) * w;
      const sy = (-this._projVec.y * 0.5 + 0.5) * h;
      if (sx < 24 || sx > w - 24 || sy < 24 || sy > h - 24) continue;

      const isLead = leadInfo && actor.id === leadInfo.id;
      const distM = Math.max(0, actor.z - 2.4).toFixed(1);

      let badgeColor = '#64748b';
      let tag = KIND_LABELS[actor.kind] || 'OBJ';

      if (isLead) {
        badgeColor = fcwAlert ? '#ff3b3b' : actor.isBraking ? '#f59e0b' : '#00e5ff';
        const vRel = Math.round(leadInfo.vRelKmh);
        const sign = vRel > 0 ? '+' : '';
        tag = `LEAD ${distM}m · ${sign}${vRel}km/h`;
      } else if (actor.isBsdThreat) {
        badgeColor = '#ff5722';
        tag = `BSD! ${KIND_LABELS[actor.kind]}`;
      } else if (actor.kind === 'truck') {
        badgeColor = '#c084fc';
        tag = `TRUCK ${distM}m`;
      } else if (actor.kind === 'motorcycle') {
        badgeColor = '#fb7185';
        tag = `MOTO ${distM}m`;
      } else if (actor.kind === 'pedestrian') {
        badgeColor = '#facc15';
        tag = `PED ${distM}m`;
      } else if (actor.kind === 'cone') {
        badgeColor = '#fb923c';
        tag = `CONE`;
      } else {
        tag = `${KIND_LABELS[actor.kind]} ${distM}m`;
      }

      ctx.font = isLead ? '700 11px Inter, Pretendard, monospace' : '600 10px Inter, Pretendard, monospace';
      const tw = ctx.measureText(tag).width + 14;
      const bh = isLead ? 22 : 18;

      ctx.fillStyle = 'rgba(7, 11, 18, 0.82)';
      ctx.strokeStyle = badgeColor;
      ctx.lineWidth = isLead || actor.isBsdThreat ? 1.6 : 1;
      ctx.beginPath();
      ctx.roundRect(sx - tw * 0.5, sy - bh * 0.5, tw, bh, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = badgeColor;
      ctx.fillText(tag, sx, sy + 0.5);

      // 선행 차량 추가 타겟 브래킷 & 제동 표시
      if (isLead) {
        ctx.strokeStyle = badgeColor;
        ctx.lineWidth = 1.8;
        const bw = 24;
        ctx.beginPath();
        // 좌측 코너
        ctx.moveTo(sx - bw, sy + 16);
        ctx.lineTo(sx - bw, sy + 24);
        ctx.lineTo(sx - bw + 8, sy + 24);
        // 우측 코너
        ctx.moveTo(sx + bw, sy + 16);
        ctx.lineTo(sx + bw, sy + 24);
        ctx.lineTo(sx + bw - 8, sy + 24);
        ctx.stroke();

        if (actor.isBraking || fcwAlert) {
          const warnLabel = fcwAlert ? 'FCW WARNING' : 'BRAKING';
          ctx.fillStyle = fcwAlert ? '#ff3b3b' : '#f59e0b';
          ctx.font = '800 10px Inter, Pretendard, sans-serif';
          ctx.fillText(warnLabel, sx, sy - 18);
        }
      }
    }
  }

  render(simState, dt) {
    const {
      egoX,
      egoYaw,
      steerRad,
      rollRad,
      pitchRad,
      speedKmh,
      brake,
      turnSignal,
      curvature,
      distanceTravelled,
      timeSec,
      actors,
      leadInfo,
      pathPoints,
      bsdLeft,
      bsdRight,
      fcwAlert,
      scenarioId,
      crosswalkZ,
    } = simState;

    const speedMs = speedKmh / 3.6;

    // 1. GV80 자차 업데이트
    this.gv80.root.position.set(egoX, 0, 0);
    this.gv80.root.rotation.y = egoYaw;
    this.gv80.updateState({
      speedMs,
      steerRad,
      brake,
      turnSignal,
      rollRad,
      pitchRad,
      timeSec,
      dt,
    });

    // 2. 도로 곡률 및 거리 마커
    updateCurvedRoadGeometry(this.roadGeo, curvature);
    updateLaneRibbonGeometry(this.leftSolidGeo, this.dividers.leftSolidX, 0.12, curvature, 0.02);
    updateLaneRibbonGeometry(this.rightSolidGeo, this.dividers.rightSolidX, 0.12, curvature, 0.02);

    for (const ring of this.distRingMeshes) {
      ring.mesh.position.set(curveOffsetX(ring.z, curvature), 0.015, ring.z);
      ring.mesh.rotation.y = Math.atan(curvature * ring.z);
    }

    // InstancedMesh 점선 차선 업데이트 (단일 드로우콜)
    const cycleOffset = distanceTravelled % this.dashSpacing;
    let idx = 0;
    for (let l = 0; l < this.dividers.dashedXs.length; l++) {
      const baseX = this.dividers.dashedXs[l];
      for (let i = 0; i < this.dashSegmentsPerLane; i++) {
        const z = ROAD_Z_MIN + i * this.dashSpacing - cycleOffset;
        this._dummyObj.position.set(baseX + curveOffsetX(z, curvature), 0.02, z);
        this._dummyObj.rotation.set(0, Math.atan(curvature * z), 0);
        this._dummyObj.updateMatrix();
        this.dashInstanced.setMatrixAt(idx++, this._dummyObj.matrix);
      }
    }
    this.dashInstanced.instanceMatrix.needsUpdate = true;

    // 도심 횡단보도
    this.urbanGroup.visible = scenarioId === 'urban';
    if (this.urbanGroup.visible) {
      this.urbanGroup.position.set(curveOffsetX(crosswalkZ, curvature), 0, crosswalkZ);
      this.urbanGroup.rotation.y = Math.atan(curvature * crosswalkZ);
    }

    // 3. 경로 리본 업데이트 (컬러 분별)
    updatePathRibbonGeometry(this.pathGeo, pathPoints, 0.94, 0.032);
    updatePathRibbonGeometry(this.pathCenterGeo, pathPoints, 0.11, 0.036);
    if (fcwAlert) {
      this.pathMat.color.setHex(0xff3b30);
      this.pathCenterMat.color.setHex(0xff8a80);
    } else if (turnSignal !== 'off') {
      this.pathMat.color.setHex(0x10b981);
      this.pathCenterMat.color.setHex(0x34d399);
    } else {
      this.pathMat.color.setHex(0x0ea5e9);
      this.pathCenterMat.color.setHex(0x38bdf8);
    }

    // 4. 사각지대 레이더 섹터 상태
    this.bsdLeftMat.opacity = bsdLeft ? 0.52 : 0.06;
    this.bsdLeftMat.color.setHex(bsdLeft ? 0xff4d2e : 0x38bdf8);
    this.bsdRightMat.opacity = bsdRight ? 0.52 : 0.06;
    this.bsdRightMat.color.setHex(bsdRight ? 0xff4d2e : 0x38bdf8);

    // 5. 주변 객체 동기화
    this.trafficPool.sync(this.trafficGroup, actors, leadInfo?.id, timeSec, dt);

    // 6. 카메라 추적
    if (this.cameraMode === 'orbit') {
      this.controls.target.set(egoX, 0.9, 0.2);
      this.controls.update();
    } else {
      let desiredPos, desiredTarget;
      if (this.cameraMode === 'top') {
        desiredPos = new THREE.Vector3(egoX * 0.45 + curvature * 200, 26.5, -4.5);
        desiredTarget = new THREE.Vector3(egoX * 0.65 + curvature * 420, 0, 15.5);
      } else if (this.cameraMode === 'hero') {
        desiredPos = new THREE.Vector3(egoX + 4.3, 2.05, 5.1);
        desiredTarget = new THREE.Vector3(egoX, 0.85, 0.4);
      } else {
        // 인식 위주 버드뷰는 표준 FSD보다 살짝 높은 시야로 주변 차량·차선 분별 극대화
        desiredPos = new THREE.Vector3(egoX * 0.55 - steerRad * 1.2, 8.6, -10.8);
        desiredTarget = new THREE.Vector3(egoX * 0.7 + curveOffsetX(16, curvature) * 0.6, 0.3, 15.5);
      }
      this.camera.position.lerp(desiredPos, 0.1);
      this.cameraTarget.lerp(desiredTarget, 0.12);
      this.camera.lookAt(this.cameraTarget);
    }

    this.renderer.render(this.scene, this.camera);
    this._drawPerceptionOverlay(simState);

    return {
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
    };
  }

  dispose() {
    this.controls.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
    if (this.overlayCanvas.parentNode === this.container) {
      this.container.removeChild(this.overlayCanvas);
    }
  }
}
