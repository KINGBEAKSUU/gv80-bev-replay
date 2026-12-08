import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { createGV80Model } from '../models/gv80Model.js';
import { createTrafficPool } from '../models/trafficModels.js';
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

/**
 * 사실적 아스팔트 텍스처 생성 (미세 골재 그레인 + 휠 트랙 광택 변화)
 */
function createAsphaltTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#181d26';
  ctx.fillRect(0, 0, 512, 512);

  // 아스팔트 골재 노이즈
  const imgData = ctx.getImageData(0, 0, 512, 512);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 18;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n + 2));
  }
  ctx.putImageData(imgData, 0, 0);

  // 4개 차로의 미세한 타이어 주행 흔적
  ctx.fillStyle = 'rgba(10, 14, 20, 0.28)';
  for (let lane = 0; lane < 4; lane++) {
    const cx = 64 + lane * 128;
    ctx.fillRect(cx - 26, 0, 14, 512);
    ctx.fillRect(cx + 12, 0, 14, 512);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 14);
  tex.anisotropy = 4;
  return tex;
}

/**
 * Tesla FSD 스타일 셰이더 주행 경로 카펫 머티리얼
 */
function createFsdPathMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0x2d8cff) },
      uCoreColor: { value: new THREE.Color(0x7be0ff) },
      uOpacity: { value: 0.72 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uCoreColor;
      uniform float uOpacity;
      varying vec2 vUv;

      void main() {
        float edge = 1.0 - abs(vUv.x * 2.0 - 1.0);
        float softEdge = smoothstep(0.0, 0.35, edge);
        float core = smoothstep(0.62, 0.98, edge);
        float longFade = smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
        float pulse = 0.85 + 0.15 * sin(vUv.y * 22.0 - uTime * 7.5);
        vec3 col = mix(uColor, uCoreColor, core * 0.75) * pulse;
        float alpha = softEdge * longFade * uOpacity * (0.55 + 0.45 * core);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * 버전 1: 사실적 3D 버드뷰 렌더러 (PBR 자동차 도장, 환경 반사, 블룸, 동적 조명, 헤드라이트 콘)
 */
export class RealisticBirdView {
  constructor(container, { colorKey = 'savileSilver' } = {}) {
    this.container = container;
    this.cameraMode = 'fsd'; // 'fsd' | 'top' | 'hero' | 'orbit'

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x090d14);
    this.scene.fog = new THREE.FogExp2(0x090d14, 0.0115);

    // 자동차 도장 환경 반사용 PMREM 스튜디오 환경
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = this.pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;

    this.camera = new THREE.PerspectiveCamera(46, width / height, 0.3, 240);
    this.camera.position.set(1.2, 7.0, -9.8);
    this.cameraTarget = new THREE.Vector3(1.5, 0.7, 12);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minDistance = 4.2;
    this.controls.maxDistance = 42;
    this.controls.enabled = false;

    // 포스트 프로세싱 (살짝 절제된 자동차 라이트 블룸)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.36, 0.55, 0.92);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this._setupLights();
    this._setupRoadAndEnvironment();

    // 정교한 GV80 자차 모델
    this.gv80 = createGV80Model({ colorKey, detail: 'high', castShadow: true });
    this.scene.add(this.gv80.root);

    // 자차 바닥 소프트 접촉 그림자 & 헤드라이트 빔 콘
    this._setupEgoEffects();

    // 주변 차량/보행자 풀
    this.trafficGroup = new THREE.Group();
    this.scene.add(this.trafficGroup);
    this.trafficPool = createTrafficPool('realistic');
  }

  _setupLights() {
    const hemi = new THREE.HemisphereLight(0x8bb4e8, 0x161b24, 0.75);
    this.scene.add(hemi);

    this.dirLight = new THREE.DirectionalLight(0xf6f9ff, 1.9);
    this.dirLight.position.set(14, 24, 12);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(1024, 1024);
    this.dirLight.shadow.camera.near = 2;
    this.dirLight.shadow.camera.far = 75;
    const d = 22;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d + 12;
    this.dirLight.shadow.camera.bottom = -d + 8;
    this.dirLight.shadow.bias = -0.0006;
    this.scene.add(this.dirLight);

    const rimLight = new THREE.DirectionalLight(0x4b8dff, 0.75);
    rimLight.position.set(-14, 9, -16);
    this.scene.add(rimLight);
  }

  _setupRoadAndEnvironment() {
    // 지반 평면 (도로 양옆 어두운 지형)
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(360, 360),
      new THREE.MeshStandardMaterial({ color: 0x070a10, roughness: 0.95, metalness: 0.05 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.03;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // 동적 곡률 아스팔트 도로
    this.asphaltTex = createAsphaltTexture();
    this.roadGeo = createCurvedRoadGeometry(48);
    this.roadMesh = new THREE.Mesh(
      this.roadGeo,
      new THREE.MeshStandardMaterial({
        map: this.asphaltTex,
        roughness: 0.68,
        metalness: 0.14,
      })
    );
    this.roadMesh.receiveShadow = true;
    this.scene.add(this.roadMesh);

    // 좌/우 실선 및 가드레일
    this.dividers = getLaneDividerOffsets();
    this.leftSolidGeo = createRibbonGeometry(44);
    this.rightSolidGeo = createRibbonGeometry(44);
    const yellowMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0x4a2c00,
      roughness: 0.5,
    });
    const whiteSolidMat = new THREE.MeshStandardMaterial({
      color: 0xdce3ec,
      emissive: 0x1a2230,
      roughness: 0.5,
    });
    this.scene.add(new THREE.Mesh(this.leftSolidGeo, yellowMat));
    this.scene.add(new THREE.Mesh(this.rightSolidGeo, whiteSolidMat));

    // 콘크리트/메탈 가드레일
    this.leftBarrierGeo = createRibbonGeometry(40);
    this.rightBarrierGeo = createRibbonGeometry(40);
    const barrierMat = new THREE.MeshStandardMaterial({
      color: 0x2a313d,
      roughness: 0.55,
      metalness: 0.45,
    });
    this.scene.add(new THREE.Mesh(this.leftBarrierGeo, barrierMat));
    this.scene.add(new THREE.Mesh(this.rightBarrierGeo, barrierMat));

    // 점선 차선 마킹 풀 (3열 * 16개 = 48개 인스턴스)
    const dashGeo = new THREE.PlaneGeometry(0.16, 4.2);
    dashGeo.rotateX(-Math.PI / 2);
    this.dashMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0x222c3a,
      roughness: 0.5,
    });
    this.dashSegmentsPerLane = 15;
    this.dashSpacing = 10.0;
    this.dashMeshes = [];
    for (let l = 0; l < this.dividers.dashedXs.length; l++) {
      const arr = [];
      for (let i = 0; i < this.dashSegmentsPerLane; i++) {
        const m = new THREE.Mesh(dashGeo, this.dashMat);
        this.scene.add(m);
        arr.push(m);
      }
      this.dashMeshes.push(arr);
    }

    // 고속도로 가로등 폴 (이동하면서 헤드라이트/반사감 극대화)
    this.streetLights = [];
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.11, 6.4, 8);
    const armGeo = new THREE.BoxGeometry(1.9, 0.08, 0.12);
    const lampGeo = new THREE.BoxGeometry(0.45, 0.06, 0.2);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3b4454, metalness: 0.7, roughness: 0.4 });
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xfff3d6,
      emissive: 0xffdca8,
      emissiveIntensity: 2.2,
    });

    for (let i = 0; i < 6; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const g = new THREE.Group();
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.y = 3.2;
      const arm = new THREE.Mesh(armGeo, poleMat);
      arm.position.set(-side * 0.9, 6.3, 0);
      const lamp = new THREE.Mesh(lampGeo, lampMat);
      lamp.position.set(-side * 1.65, 6.22, 0);
      g.add(pole, arm, lamp);
      this.scene.add(g);
      this.streetLights.push({ group: g, side, baseZ: i * 24 - 20 });
    }

    // 도심 교차로 횡단보도 & 신호등 게이트
    this.urbanGroup = new THREE.Group();
    const stripeGeo = new THREE.PlaneGeometry(0.65, 3.6);
    stripeGeo.rotateX(-Math.PI / 2);
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.6 });
    for (let x = -6.8; x <= 6.8; x += 1.35) {
      const s = new THREE.Mesh(stripeGeo, stripeMat);
      s.position.set(x, 0.02, 0);
      this.urbanGroup.add(s);
    }

    // 신호등 갠트리
    const gantryPostGeo = new THREE.CylinderGeometry(0.14, 0.16, 5.6, 10);
    const gantryBeamGeo = new THREE.BoxGeometry(ROAD_WIDTH + 1.2, 0.22, 0.22);
    const gantryMat = new THREE.MeshStandardMaterial({ color: 0x2b3340, metalness: 0.7, roughness: 0.35 });
    const postL = new THREE.Mesh(gantryPostGeo, gantryMat);
    postL.position.set(ROAD_WIDTH * 0.5 + 0.4, 2.8, 3.2);
    const postR = new THREE.Mesh(gantryPostGeo, gantryMat);
    postR.position.set(-ROAD_WIDTH * 0.5 - 0.4, 2.8, 3.2);
    const beam = new THREE.Mesh(gantryBeamGeo, gantryMat);
    beam.position.set(0, 5.5, 3.2);
    this.urbanGroup.add(postL, postR, beam);

    const tlHousing = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 0.48, 0.28),
      new THREE.MeshStandardMaterial({ color: 0x11151c, roughness: 0.5 })
    );
    tlHousing.position.set(0, 5.15, 3.15);
    this.urbanGroup.add(tlHousing);

    this.tlMaterials = {
      red: new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff2222, emissiveIntensity: 0 }),
      yellow: new THREE.MeshStandardMaterial({ color: 0x332200, emissive: 0xffbb00, emissiveIntensity: 0 }),
      green: new THREE.MeshStandardMaterial({ color: 0x003318, emissive: 0x10e878, emissiveIntensity: 2.5 }),
    };
    const bulbGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.06, 14);
    bulbGeo.rotateX(Math.PI / 2);
    for (const [idx, key] of ['red', 'yellow', 'green'].entries()) {
      const bulb = new THREE.Mesh(bulbGeo, this.tlMaterials[key]);
      bulb.position.set((1 - idx) * 0.38, 5.15, 3.01);
      this.urbanGroup.add(bulb);
    }
    this.urbanGroup.visible = false;
    this.scene.add(this.urbanGroup);

    // Tesla FSD 주행 경로 리본
    this.pathGeo = createRibbonGeometry(28);
    this.pathMat = createFsdPathMaterial();
    this.pathMesh = new THREE.Mesh(this.pathGeo, this.pathMat);
    this.pathMesh.renderOrder = 2;
    this.scene.add(this.pathMesh);
  }

  _setupEgoEffects() {
    // GV80 헤드라이트 바닥 빔 콘
    const coneCanvas = document.createElement('canvas');
    coneCanvas.width = 256;
    coneCanvas.height = 256;
    const ctx = coneCanvas.getContext('2d');
    const grad = ctx.createRadialGradient(128, 240, 8, 128, 128, 165);
    grad.addColorStop(0, 'rgba(210, 232, 255, 0.34)');
    grad.addColorStop(0.5, 'rgba(140, 195, 255, 0.11)');
    grad.addColorStop(1, 'rgba(140, 195, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    const beamTex = new THREE.CanvasTexture(coneCanvas);
    const beamMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 16.5),
      new THREE.MeshBasicMaterial({
        map: beamTex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    beamMesh.rotation.x = -Math.PI / 2;
    beamMesh.position.set(0, 0.028, 10.6);
    this.gv80.root.add(beamMesh);

    // 선행 차량 타겟 브래킷 링 (바닥 홀로그램)
    const leadRingGeo = new THREE.RingGeometry(1.15, 1.32, 32);
    leadRingGeo.rotateX(-Math.PI / 2);
    this.leadHaloMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.leadHalo = new THREE.Mesh(leadRingGeo, this.leadHaloMat);
    this.leadHalo.position.y = 0.04;
    this.leadHalo.visible = false;
    this.scene.add(this.leadHalo);

    // 사각지대(BSD) 좌/우 경고 아크
    const bsdArcGeo = new THREE.RingGeometry(1.9, 2.7, 24, 1, -Math.PI * 0.25, Math.PI * 0.5);
    bsdArcGeo.rotateX(-Math.PI / 2);
    this.bsdLeftMat = new THREE.MeshBasicMaterial({
      color: 0xff5722,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.bsdRightMat = this.bsdLeftMat.clone();

    this.bsdLeftArc = new THREE.Mesh(bsdArcGeo, this.bsdLeftMat);
    this.bsdLeftArc.position.set(0.4, 0.045, -0.4);
    this.gv80.root.add(this.bsdLeftArc);

    this.bsdRightArc = new THREE.Mesh(bsdArcGeo, this.bsdRightMat);
    this.bsdRightArc.rotation.z = Math.PI;
    this.bsdRightArc.position.set(-0.4, 0.045, -0.4);
    this.gv80.root.add(this.bsdRightArc);
  }

  setColor(colorKey) {
    this.gv80.setColor(colorKey);
  }

  setCameraMode(mode) {
    this.cameraMode = mode;
    this.controls.enabled = mode === 'orbit';
    if (mode === 'orbit') {
      this.controls.target.set(this.gv80.root.position.x, 0.9, 0.2);
      this.camera.position.set(this.gv80.root.position.x + 4.8, 3.2, -5.8);
      this.controls.update();
    }
  }

  resize(width, height) {
    if (!width || !height) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);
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
      trafficLight,
      crosswalkZ,
    } = simState;

    const speedMs = speedKmh / 3.6;

    // 1. GV80 자차 상태 업데이트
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

    // 2. 도로 아스팔트 텍스처 스크롤 & 곡률 업데이트
    this.asphaltTex.offset.y = -(distanceTravelled / 10.5) % 1;
    updateCurvedRoadGeometry(this.roadGeo, curvature);
    updateLaneRibbonGeometry(this.leftSolidGeo, this.dividers.leftSolidX, 0.11, curvature, 0.022);
    updateLaneRibbonGeometry(this.rightSolidGeo, this.dividers.rightSolidX, 0.11, curvature, 0.022);
    updateLaneRibbonGeometry(this.leftBarrierGeo, ROAD_WIDTH * 0.5 + 0.15, 0.28, curvature, 0.35);
    updateLaneRibbonGeometry(this.rightBarrierGeo, -ROAD_WIDTH * 0.5 - 0.15, 0.28, curvature, 0.35);

    // 점선 차선 스크롤
    const cycleOffset = distanceTravelled % this.dashSpacing;
    for (let l = 0; l < this.dividers.dashedXs.length; l++) {
      const baseX = this.dividers.dashedXs[l];
      const arr = this.dashMeshes[l];
      for (let i = 0; i < arr.length; i++) {
        const z = ROAD_Z_MIN + i * this.dashSpacing - cycleOffset;
        const m = arr[i];
        m.position.set(baseX + curveOffsetX(z, curvature), 0.022, z);
        m.rotation.y = Math.atan(curvature * z);
      }
    }

    // 가로등 이동
    for (const sl of this.streetLights) {
      let z = ((sl.baseZ - distanceTravelled) % 144 + 144) % 144 - 30;
      sl.group.position.set(sl.side * (ROAD_WIDTH * 0.5 + 0.55) + curveOffsetX(z, curvature), 0, z);
      sl.group.rotation.y = Math.atan(curvature * z);
    }

    // 도심 교차로 & 신호등
    this.urbanGroup.visible = scenarioId === 'urban';
    if (this.urbanGroup.visible) {
      this.urbanGroup.position.set(curveOffsetX(crosswalkZ, curvature), 0, crosswalkZ);
      this.urbanGroup.rotation.y = Math.atan(curvature * crosswalkZ);
      this.tlMaterials.red.emissiveIntensity = trafficLight === 'red' ? 3.2 : 0.08;
      this.tlMaterials.yellow.emissiveIntensity = trafficLight === 'yellow' ? 3.2 : 0.08;
      this.tlMaterials.green.emissiveIntensity = trafficLight === 'green' ? 3.0 : 0.08;
    }

    // 3. FSD 주행 경로 리본 업데이트
    updatePathRibbonGeometry(this.pathGeo, pathPoints, 0.92, 0.038);
    this.pathMat.uniforms.uTime.value = timeSec;
    if (fcwAlert) {
      this.pathMat.uniforms.uColor.value.setHex(0xff3b30);
      this.pathMat.uniforms.uCoreColor.value.setHex(0xffa48e);
    } else if (turnSignal !== 'off') {
      this.pathMat.uniforms.uColor.value.setHex(0x10b981);
      this.pathMat.uniforms.uCoreColor.value.setHex(0x6ee7b7);
    } else {
      this.pathMat.uniforms.uColor.value.setHex(0x2d8cff);
      this.pathMat.uniforms.uCoreColor.value.setHex(0x7be0ff);
    }

    // 4. 주변 교통 객체 동기화 & 선행차 홀로그램
    this.trafficPool.sync(this.trafficGroup, actors, leadInfo?.id, timeSec, dt);

    if (leadInfo) {
      const leadActor = actors.find((a) => a.id === leadInfo.id);
      if (leadActor) {
        this.leadHalo.visible = true;
        this.leadHalo.position.set(leadActor.x, 0.04, leadActor.z);
        this.leadHaloMat.color.setHex(fcwAlert ? 0xff3b3b : leadInfo.isBraking ? 0xf59e0b : 0x38bdf8);
        const pulse = 1 + Math.sin(timeSec * 6) * 0.06;
        this.leadHalo.scale.set(pulse, 1, pulse);
      } else {
        this.leadHalo.visible = false;
      }
    } else {
      this.leadHalo.visible = false;
    }

    // 사각지대 경고 아크
    const bsdPulse = 0.45 + 0.35 * Math.sin(timeSec * 9);
    this.bsdLeftMat.opacity = bsdLeft ? bsdPulse : 0;
    this.bsdRightMat.opacity = bsdRight ? bsdPulse : 0;

    // 5. 카메라 추적
    if (this.cameraMode === 'orbit') {
      this.controls.target.set(egoX, 0.9, 0.2);
      this.controls.update();
    } else {
      let desiredPos, desiredTarget;
      if (this.cameraMode === 'top') {
        desiredPos = new THREE.Vector3(egoX * 0.45 + curvature * 200, 23.5, -5.2);
        desiredTarget = new THREE.Vector3(egoX * 0.65 + curvature * 420, 0, 14.5);
      } else if (this.cameraMode === 'hero') {
        desiredPos = new THREE.Vector3(egoX + 4.3, 2.05, 5.1);
        desiredTarget = new THREE.Vector3(egoX, 0.85, 0.4);
      } else {
        // fsd 버드뷰 (테슬라 FSD 표준 화각)
        desiredPos = new THREE.Vector3(egoX * 0.55 - steerRad * 1.4, 7.1, -9.6);
        desiredTarget = new THREE.Vector3(egoX * 0.72 + curveOffsetX(14, curvature) * 0.6, 0.6, 13.5);
      }
      this.camera.position.lerp(desiredPos, 0.08);
      this.cameraTarget.lerp(desiredTarget, 0.1);
      this.camera.lookAt(this.cameraTarget);
    }

    // 그림자 라이트를 자차 주변에 유지
    this.dirLight.position.set(egoX + 14, 24, 12);

    this.composer.render();

    return {
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
    };
  }

  dispose() {
    this.controls.dispose();
    this.composer.dispose();
    this.envRT.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
