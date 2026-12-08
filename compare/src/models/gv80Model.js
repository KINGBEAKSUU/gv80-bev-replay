import * as THREE from 'three';

/**
 * 제네시스 GV80 외장 컬러 프리셋
 */
export const GV80_COLORS = {
  savileSilver: { name: '세빌 실버', hex: 0xb9c0c7, metalness: 0.85, roughness: 0.22, clearcoat: 1.0 },
  uyuniWhite: { name: '우유니 화이트', hex: 0xf1f3f5, metalness: 0.22, roughness: 0.18, clearcoat: 1.0 },
  vikBlack: { name: '비크 블랙', hex: 0x16191f, metalness: 0.68, roughness: 0.2, clearcoat: 1.0 },
  cardiffGreen: { name: '카디프 그린', hex: 0x1d352e, metalness: 0.72, roughness: 0.24, clearcoat: 1.0 },
  melbourneGray: { name: '멜버른 그레이 (매트)', hex: 0x5c636b, metalness: 0.55, roughness: 0.52, clearcoat: 0.18 },
  adriaticBlue: { name: '아드리아틱 블루', hex: 0x203b5c, metalness: 0.78, roughness: 0.22, clearcoat: 1.0 },
};

const FRONT_AXLE_Z = 1.475;
const REAR_AXLE_Z = -1.475;
const WHEEL_RADIUS = 0.392; // 22인치 265/40R22 규격 근사
const WHEEL_WIDTH = 0.265;
const TRACK_HALF_X = 0.845;

/**
 * 두 값 사이를 부드럽게 보간
 */
function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * z 위치에서의 휠 아치 컷아웃 높이 계산
 */
function wheelArchCutoutY(z) {
  const rArch = 0.455;
  let cut = 0;
  for (const az of [FRONT_AXLE_Z, REAR_AXLE_Z]) {
    const dz = Math.abs(z - az);
    if (dz < rArch) {
      const archCurve = Math.sqrt(Math.max(0, rArch * rArch - dz * dz));
      cut = Math.max(cut, 0.2 + archCurve * 0.92);
    }
  }
  return cut;
}

/**
 * GV80 로우/미들 바디 로프트 지오메트리 생성 (앞/뒤 범퍼, 펜더, 도어, 휠하우스 아치 포함)
 */
function buildLowerBodyGeometry(slices = 38) {
  const zFront = 2.46;
  const zRear = -2.44;
  const zCoords = [];

  for (let i = 0; i <= slices; i++) {
    const t = i / slices;
    zCoords.push(zFront + (zRear - zFront) * t);
  }

  // 각 Z 단면의 우측(+X 아님, 대칭 횡단면 링) 프로파일 점 수: 14개
  // 하단 좌측 -> 횡측 상단 -> 숄더 -> 후드/트렁크 중심 -> 반대편 동일 대칭
  const ringPointsCount = 18;
  const positions = [];
  const indices = [];

  for (let i = 0; i < zCoords.length; i++) {
    const z = zCoords[i];

    // 차체 폭 프로파일 (범퍼 테이퍼 + 앞/뒤 근육질 펜더 플레어)
    let halfW = 0.965;
    if (z > 1.75) {
      const f = smoothstep(1.75, zFront, z);
      halfW -= f * f * 0.22;
    } else if (z < -1.75) {
      const r = smoothstep(-1.75, zRear, z);
      halfW -= r * r * 0.16;
    }

    // 앞/뒤 휠 주변 근육질 펜더 볼륨
    const frontFlare = Math.exp(-Math.pow((z - FRONT_AXLE_Z) / 0.45, 2)) * 0.032;
    const rearFlare = Math.exp(-Math.pow((z - REAR_AXLE_Z) / 0.48, 2)) * 0.042;
    halfW += frontFlare + rearFlare;

    // 하부 스커트 높이 + 휠 아치 절개
    let yBase = 0.22;
    if (z > 2.05) yBase += smoothstep(2.05, zFront, z) * 0.13;
    if (z < -2.05) yBase += smoothstep(-2.05, zRear, z) * 0.16;
    const archY = wheelArchCutoutY(z);
    const yBottom = Math.max(yBase, archY);

    // 웨이스트라인(벨트라인) 높이: 앞은 약간 낮고 뒤로 갈수록 살짝 상승하는 GV80 파라볼릭 라인
    let yBelt = 1.07;
    if (z > 0.95) {
      // 후드 영역에서 노즈로 부드럽게 하강
      const h = smoothstep(0.95, zFront, z);
      yBelt = 1.07 - h * 0.21;
    } else if (z < -1.1) {
      // 테일게이트 상단 리어 숄더
      const r = smoothstep(-1.1, zRear, z);
      yBelt = 1.07 + r * 0.06 - smoothstep(-2.15, zRear, z) * 0.08;
    }

    // 후드/카울/트렁크 센터 크라운 높이
    let yCenterTop = yBelt + 0.055;
    if (z > 0.95 && z < 2.38) {
      // GV80 특유의 볼륨감 있는 후드 파워 돔
      yCenterTop = yBelt + 0.065 * (1 - smoothstep(1.9, zFront, z) * 0.5);
    } else if (z <= 0.95 && z >= -1.9) {
      // 캐빈 내부 영역이므로 벨트라인 높이를 평평하게 유지
      yCenterTop = yBelt + 0.015;
    }

    const hwRocker = halfW * 0.92;
    const hwMid = halfW;
    const hwShoulder = halfW * 0.915;
    const hwUpper = halfW * 0.82;
    const yMid = yBottom + (yBelt - yBottom) * 0.52;
    const yLowerCrease = Math.min(yBelt - 0.08, Math.max(yBottom + 0.06, 0.43));

    // 시계/반시계 일관성 있는 폐곡선 단면 (+X 좌측 -> 상단 중앙 -> -X 우측 -> 하단 중앙)
    const ring = [
      [0, yBottom + 0.01],
      [hwRocker * 0.72, yBottom],
      [hwRocker, yBottom + 0.04],
      [hwMid, yLowerCrease],
      [hwMid * 1.005, yMid],
      [hwShoulder, yBelt - 0.05],
      [hwUpper, yBelt],
      [hwUpper * 0.58, yCenterTop - 0.015],
      [0, yCenterTop],
      [-hwUpper * 0.58, yCenterTop - 0.015],
      [-hwUpper, yBelt],
      [-hwShoulder, yBelt - 0.05],
      [-hwMid * 1.005, yMid],
      [-hwMid, yLowerCrease],
      [-hwRocker, yBottom + 0.04],
      [-hwRocker * 0.72, yBottom],
      [0, yBottom + 0.01],
      [0, yBottom + 0.01], // 닫힘 보정용 더미 대신 인덱스 래핑 사용
    ].slice(0, ringPointsCount);

    for (let j = 0; j < ringPointsCount; j++) {
      positions.push(ring[j][0], ring[j][1], z);
    }
  }

  // 측면 스트립 인덱스 구성
  for (let i = 0; i < zCoords.length - 1; i++) {
    for (let j = 0; j < ringPointsCount; j++) {
      const nextJ = (j + 1) % ringPointsCount;
      const a = i * ringPointsCount + j;
      const b = i * ringPointsCount + nextJ;
      const c = (i + 1) * ringPointsCount + j;
      const d = (i + 1) * ringPointsCount + nextJ;

      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // 전면 캡 (i = 0) & 후면 캡 (i = last)
  const frontCenterIdx = positions.length / 3;
  positions.push(0, 0.64, zFront);
  for (let j = 0; j < ringPointsCount; j++) {
    const nextJ = (j + 1) % ringPointsCount;
    indices.push(frontCenterIdx, j, nextJ);
  }

  const lastRowOffset = (zCoords.length - 1) * ringPointsCount;
  const rearCenterIdx = positions.length / 3;
  positions.push(0, 0.76, zRear);
  for (let j = 0; j < ringPointsCount; j++) {
    const nextJ = (j + 1) % ringPointsCount;
    indices.push(rearCenterIdx, lastRowOffset + nextJ, lastRowOffset + j);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 캐빈(그린하우스 + 루프) 로프트 지오메트리 생성
 */
function buildCabinGeometry(isGlass = false) {
  const stations = isGlass
    ? [
        // [z, halfWidthBottom, yBottom, halfWidthTop, yTop]
        [0.92, 0.76, 1.07, 0.72, 1.12],   // 윈드실드 하단
        [0.18, 0.74, 1.09, 0.63, 1.63],   // A필러 상단
        [-0.75, 0.75, 1.10, 0.64, 1.66],  // B필러/루프 중앙
        [-1.68, 0.74, 1.11, 0.61, 1.63],  // C~D필러 상단
        [-2.24, 0.69, 1.12, 0.56, 1.38],  // 테일게이트 글래스 하단
      ]
    : [
        // 메탈 루프 + 필러 쉘 (글래스보다 상단 루프와 테두리 감싸기)
        [0.18, 0.66, 1.615, 0.62, 1.665],
        [-0.45, 0.665, 1.63, 0.63, 1.69],
        [-1.15, 0.665, 1.63, 0.63, 1.685],
        [-1.78, 0.645, 1.605, 0.60, 1.655],
        [-2.12, 0.61, 1.54, 0.56, 1.59],
      ];

  const positions = [];
  const indices = [];
  const ptsPerRing = 6;

  for (const [z, wb, yb, wt, yt] of stations) {
    const ring = [
      [wb, yb],
      [wt, yt],
      [0, yt + (isGlass ? 0.015 : 0.028)],
      [-wt, yt],
      [-wb, yb],
      [0, yb],
    ];
    for (const [x, y] of ring) {
      positions.push(x, y, z);
    }
  }

  for (let i = 0; i < stations.length - 1; i++) {
    for (let j = 0; j < ptsPerRing; j++) {
      const nj = (j + 1) % ptsPerRing;
      const a = i * ptsPerRing + j;
      const b = i * ptsPerRing + nj;
      const c = (i + 1) * ptsPerRing + j;
      const d = (i + 1) * ptsPerRing + nj;
      indices.push(a, c, b, b, c, d);
    }
  }

  // 앞/뒤 막음
  const fc = positions.length / 3;
  positions.push(0, (stations[0][2] + stations[0][4]) * 0.5, stations[0][0]);
  for (let j = 0; j < ptsPerRing; j++) {
    indices.push(fc, j, (j + 1) % ptsPerRing);
  }
  const last = stations.length - 1;
  const rc = positions.length / 3;
  positions.push(0, (stations[last][2] + stations[last][4]) * 0.5, stations[last][0]);
  const off = last * ptsPerRing;
  for (let j = 0; j < ptsPerRing; j++) {
    indices.push(rc, off + ((j + 1) % ptsPerRing), off + j);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 제네시스 오각형 크레스트 그릴 Shape 생성
 */
function createCrestGrilleShape(w = 0.44, h = 0.34) {
  const shape = new THREE.Shape();
  shape.moveTo(0, -h * 0.52);
  shape.lineTo(w * 0.36, -h * 0.22);
  shape.lineTo(w * 0.50, h * 0.32);
  shape.lineTo(w * 0.34, h * 0.48);
  shape.lineTo(-w * 0.34, h * 0.48);
  shape.lineTo(-w * 0.50, h * 0.32);
  shape.lineTo(-w * 0.36, -h * 0.22);
  shape.closePath();
  return shape;
}

/**
 * 제네시스 22인치 다이아몬드 컷 휠 생성 (타이어 + 브레이크 디스크 + 캘리퍼 분리)
 */
function createGV80Wheel({ side = 1, isFront = true, detail = 'high', materials }) {
  const hubGroup = new THREE.Group();
  const steerGroup = new THREE.Group();
  const spinGroup = new THREE.Group();
  hubGroup.add(steerGroup);
  steerGroup.add(spinGroup);

  // 타이어 프로필 (LatheGeometry를 X축 기준으로 회전시켜 바퀴 모양 생성)
  const rInner = 0.268;
  const rOuter = WHEEL_RADIUS;
  const hw = WHEEL_WIDTH * 0.5;
  const tireProfile = [
    new THREE.Vector2(rInner, -hw * 0.88),
    new THREE.Vector2(rOuter - 0.025, -hw),
    new THREE.Vector2(rOuter, -hw * 0.78),
    new THREE.Vector2(rOuter, hw * 0.78),
    new THREE.Vector2(rOuter - 0.025, hw),
    new THREE.Vector2(rInner, hw * 0.88),
    new THREE.Vector2(rInner, -hw * 0.88),
  ];
  const tireSegs = detail === 'high' ? 32 : 20;
  const tireGeo = new THREE.LatheGeometry(tireProfile, tireSegs);
  tireGeo.rotateZ(Math.PI / 2);
  const tireMesh = new THREE.Mesh(tireGeo, materials.tire);
  spinGroup.add(tireMesh);

  // 림 내부 배럴
  const barrelGeo = new THREE.CylinderGeometry(rInner + 0.004, rInner + 0.004, WHEEL_WIDTH * 0.78, tireSegs, 1, true);
  barrelGeo.rotateZ(Math.PI / 2);
  const barrelMesh = new THREE.Mesh(barrelGeo, materials.darkAlloy);
  spinGroup.add(barrelMesh);

  // 브레이크 디스크 (로터)
  const rotorGeo = new THREE.CylinderGeometry(0.195, 0.195, 0.022, 24);
  rotorGeo.rotateZ(Math.PI / 2);
  const rotorMesh = new THREE.Mesh(rotorGeo, materials.rotor);
  rotorMesh.position.x = -side * 0.025;
  spinGroup.add(rotorMesh);

  // 브레이크 캘리퍼 (조향 너클에 고정 — 휠 회전 시 따라 돌지 않음!)
  const caliperGeo = new THREE.BoxGeometry(0.052, 0.125, 0.075);
  const caliperMesh = new THREE.Mesh(caliperGeo, materials.caliper);
  caliperMesh.position.set(-side * 0.028, 0.03, isFront ? -0.145 : 0.145);
  steerGroup.add(caliperMesh);

  // 5-트윈 스포크 G-Matrix 알로이 페이스
  const rimOuterRingGeo = new THREE.TorusGeometry(rInner - 0.008, 0.013, 8, tireSegs);
  rimOuterRingGeo.rotateY(Math.PI / 2);
  const rimOuterRing = new THREE.Mesh(rimOuterRingGeo, materials.diamondAlloy);
  rimOuterRing.position.x = side * (hw * 0.76);
  spinGroup.add(rimOuterRing);

  const spokeGroup = new THREE.Group();
  spokeGroup.position.x = side * (hw * 0.72);
  spinGroup.add(spokeGroup);

  const spokeCount = 5;
  const spokeLen = rInner - 0.065;
  const spokeGeo = new THREE.BoxGeometry(0.016, spokeLen, 0.019);
  for (let i = 0; i < spokeCount; i++) {
    const baseAngle = (i / spokeCount) * Math.PI * 2;
    for (const splitOffset of [-0.14, 0.14]) {
      const spoke = new THREE.Mesh(spokeGeo, materials.diamondAlloy);
      const a = baseAngle + splitOffset;
      const rMid = 0.058 + spokeLen * 0.5;
      spoke.position.set(0, Math.cos(a) * rMid, Math.sin(a) * rMid);
      spoke.rotation.x = -a;
      spokeGroup.add(spoke);
    }
  }

  // 센터 허브 캡
  const capGeo = new THREE.CylinderGeometry(0.056, 0.064, 0.028, 18);
  capGeo.rotateZ(Math.PI / 2);
  const capMesh = new THREE.Mesh(capGeo, materials.darkAlloy);
  capMesh.position.x = side * (hw * 0.74);
  spinGroup.add(capMesh);

  const emblemRingGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.031, 16);
  emblemRingGeo.rotateZ(Math.PI / 2);
  const emblemRing = new THREE.Mesh(emblemRingGeo, materials.chrome);
  emblemRing.position.x = side * (hw * 0.75);
  spinGroup.add(emblemRing);

  return { hubGroup, steerGroup, spinGroup };
}

/**
 * 정교한 제네시스 GV80 3D 차량 인스턴스 생성
 */
export function createGV80Model({
  colorKey = 'savileSilver',
  detail = 'high',
  castShadow = true,
} = {}) {
  const preset = GV80_COLORS[colorKey] || GV80_COLORS.savileSilver;
  const isHigh = detail === 'high';

  const makePaintMat = () =>
    isHigh
      ? new THREE.MeshPhysicalMaterial({
          color: preset.hex,
          metalness: preset.metalness,
          roughness: preset.roughness,
          clearcoat: preset.clearcoat,
          clearcoatRoughness: 0.08,
          envMapIntensity: 1.25,
        })
      : new THREE.MeshStandardMaterial({
          color: preset.hex,
          metalness: preset.metalness * 0.75,
          roughness: Math.max(0.28, preset.roughness),
        });

  const materials = {
    paint: makePaintMat(),
    glass: isHigh
      ? new THREE.MeshPhysicalMaterial({
          color: 0x0b121c,
          metalness: 0.1,
          roughness: 0.06,
          clearcoat: 1.0,
          transparent: true,
          opacity: 0.88,
          envMapIntensity: 1.4,
        })
      : new THREE.MeshStandardMaterial({
          color: 0x0d1522,
          metalness: 0.45,
          roughness: 0.18,
        }),
    chrome: new THREE.MeshStandardMaterial({
      color: 0xd9e0e8,
      metalness: 0.92,
      roughness: 0.14,
    }),
    darkChrome: new THREE.MeshStandardMaterial({
      color: 0x262b33,
      metalness: 0.85,
      roughness: 0.25,
    }),
    cladding: new THREE.MeshStandardMaterial({
      color: 0x171a20,
      metalness: 0.15,
      roughness: 0.72,
    }),
    tire: new THREE.MeshStandardMaterial({
      color: 0x16181c,
      metalness: 0.05,
      roughness: 0.86,
    }),
    diamondAlloy: new THREE.MeshStandardMaterial({
      color: 0xc9d1da,
      metalness: 0.9,
      roughness: 0.18,
    }),
    darkAlloy: new THREE.MeshStandardMaterial({
      color: 0x232730,
      metalness: 0.7,
      roughness: 0.35,
    }),
    rotor: new THREE.MeshStandardMaterial({
      color: 0x7b828c,
      metalness: 0.82,
      roughness: 0.34,
    }),
    caliper: new THREE.MeshStandardMaterial({
      color: 0xc92a2a,
      metalness: 0.5,
      roughness: 0.3,
    }),
    headlightLed: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xe8f3ff,
      emissiveIntensity: 2.2,
      roughness: 0.1,
    }),
    taillightLed: new THREE.MeshStandardMaterial({
      color: 0xff2828,
      emissive: 0xe61919,
      emissiveIntensity: 1.65,
      roughness: 0.15,
    }),
    brakeLed: new THREE.MeshStandardMaterial({
      color: 0xff2222,
      emissive: 0xff1e1e,
      emissiveIntensity: 1.35,
      roughness: 0.15,
    }),
    turnLeftLed: new THREE.MeshStandardMaterial({
      color: 0xff9d00,
      emissive: 0xff8800,
      emissiveIntensity: 0.0,
      roughness: 0.15,
    }),
    turnRightLed: new THREE.MeshStandardMaterial({
      color: 0xff9d00,
      emissive: 0xff8800,
      emissiveIntensity: 0.0,
      roughness: 0.15,
    }),
  };

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group(); // 서스펜션 롤/피치 애니메이션 적용 그룹
  root.add(bodyGroup);

  // 1. 메인 스컬프티드 로우 바디
  const lowerBodyGeo = buildLowerBodyGeometry(isHigh ? 40 : 24);
  const lowerBody = new THREE.Mesh(lowerBodyGeo, materials.paint);
  if (castShadow) lowerBody.castShadow = true;
  lowerBody.receiveShadow = true;
  bodyGroup.add(lowerBody);

  // 2. 그린하우스 글래스 + 루프 쉘
  const glassGeo = buildCabinGeometry(true);
  const glassCabin = new THREE.Mesh(glassGeo, materials.glass);
  bodyGroup.add(glassCabin);

  const roofGeo = buildCabinGeometry(false);
  const roofShell = new THREE.Mesh(roofGeo, materials.paint);
  if (castShadow) roofShell.castShadow = true;
  bodyGroup.add(roofShell);

  // 파노라마 선루프 글래스 패널
  const sunroofGeo = new THREE.BoxGeometry(0.96, 0.025, 1.38);
  const sunroof = new THREE.Mesh(sunroofGeo, materials.glass);
  sunroof.position.set(0, 1.682, -0.58);
  bodyGroup.add(sunroof);

  // 3. 필러 디테일 (A, B, C, D 필러 + DLO 크롬 트림)
  const pillarConfigs = [
    // [x, y, z, rx, rz, w, h, d, mat]
    [0.695, 1.36, 0.56, -0.78, 0.18, 0.055, 0.72, 0.08, materials.darkChrome],   // 좌 A필러
    [-0.695, 1.36, 0.56, -0.78, -0.18, 0.055, 0.72, 0.08, materials.darkChrome], // 우 A필러
    [0.70, 1.37, -0.35, 0, 0.14, 0.04, 0.56, 0.14, materials.darkChrome],       // 좌 B필러
    [-0.70, 1.37, -0.35, 0, -0.14, 0.04, 0.56, 0.14, materials.darkChrome],     // 우 B필러
    [0.69, 1.37, -1.24, 0.22, 0.16, 0.055, 0.56, 0.17, materials.paint],         // 좌 C필러 (GV80 두꺼운 필러)
    [-0.69, 1.37, -1.24, 0.22, -0.16, 0.055, 0.56, 0.17, materials.paint],       // 우 C필러
    [0.64, 1.37, -1.92, 0.68, 0.18, 0.06, 0.62, 0.14, materials.darkChrome],     // 좌 D필러
    [-0.64, 1.37, -1.92, 0.68, -0.18, 0.06, 0.62, 0.14, materials.darkChrome],   // 우 D필러
  ];
  for (const [x, y, z, rx, rz, w, h, d, mat] of pillarConfigs) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    p.position.set(x, y, z);
    p.rotation.set(rx, 0, rz);
    bodyGroup.add(p);
  }

  // 벨트라인 크롬 몰딩 (좌/우)
  for (const side of [1, -1]) {
    const beltTrim = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.025, 2.55), materials.chrome);
    beltTrim.position.set(side * 0.77, 1.09, -0.45);
    bodyGroup.add(beltTrim);

    // 루프 레일
    const roofRail = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.04, 1.85), materials.chrome);
    roofRail.position.set(side * 0.56, 1.695, -0.78);
    bodyGroup.add(roofRail);

    // 사이드 도어 하단 크롬 가니쉬 & 블랙 로커 클래딩
    const rockerClad = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.11, 2.02), materials.cladding);
    rockerClad.position.set(side * 0.905, 0.27, 0);
    bodyGroup.add(rockerClad);

    const sideChrome = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.026, 1.94), materials.chrome);
    sideChrome.position.set(side * 0.915, 0.34, 0);
    bodyGroup.add(sideChrome);

    // 도어 핸들 (앞/뒤)
    for (const hz of [0.22, -0.68]) {
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.035, 0.19), materials.paint);
      handle.position.set(side * 0.955, 0.93, hz);
      bodyGroup.add(handle);
      const handleChrome = new THREE.Mesh(new THREE.BoxGeometry(0.039, 0.011, 0.175), materials.chrome);
      handleChrome.position.set(side * 0.958, 0.946, hz);
      bodyGroup.add(handleChrome);
    }

    // 사이드 미러 + 방향지시등 스트립
    const mirrorGroup = new THREE.Group();
    mirrorGroup.position.set(side * 0.92, 1.13, 0.56);
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.04, 0.065), materials.darkChrome);
    stalk.position.set(side * 0.04, -0.02, 0);
    stalk.rotation.z = side * 0.25;
    mirrorGroup.add(stalk);

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.105, 0.12), materials.paint);
    housing.position.set(side * 0.12, 0.015, -0.02);
    housing.rotation.y = side * -0.18;
    mirrorGroup.add(housing);

    const mirrorGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.13, 0.085),
      new THREE.MeshStandardMaterial({ color: 0x9eb4cc, metalness: 0.95, roughness: 0.08 })
    );
    mirrorGlass.position.set(side * 0.12, 0.015, -0.082);
    mirrorGlass.rotation.y = Math.PI - side * 0.18;
    mirrorGroup.add(mirrorGlass);

    const mirrorSignal = new THREE.Mesh(
      new THREE.BoxGeometry(0.135, 0.014, 0.018),
      side > 0 ? materials.turnLeftLed : materials.turnRightLed
    );
    mirrorSignal.position.set(side * 0.13, 0.015, 0.042);
    mirrorSignal.rotation.y = side * -0.18;
    mirrorGroup.add(mirrorSignal);
    bodyGroup.add(mirrorGroup);

    // 휠 아치 플레어 클래딩 (앞/뒤)
    for (const az of [FRONT_AXLE_Z, REAR_AXLE_Z]) {
      const archGeo = new THREE.TorusGeometry(0.458, 0.036, 8, 22, Math.PI);
      archGeo.rotateY(Math.PI / 2);
      const arch = new THREE.Mesh(archGeo, materials.paint);
      arch.position.set(side * 0.945, 0.31, az);
      bodyGroup.add(arch);

      // 휠하우스 내부 블랙 라이너
      const wellGeo = new THREE.CylinderGeometry(0.44, 0.44, 0.34, 18, 1, true, 0, Math.PI);
      wellGeo.rotateZ(Math.PI / 2);
      const well = new THREE.Mesh(wellGeo, materials.cladding);
      well.position.set(side * 0.78, 0.32, az);
      bodyGroup.add(well);
    }
  }

  // 4. 시그니처 제네시스 크레스트 그릴 + G-Matrix 다이아몬드 메쉬
  const grilleGroup = new THREE.Group();
  grilleGroup.position.set(0, 0.65, 2.435);
  grilleGroup.rotation.x = -0.14;
  bodyGroup.add(grilleGroup);

  const outerShape = createCrestGrilleShape(0.68, 0.44);
  const innerShape = createCrestGrilleShape(0.61, 0.38);
  const frameShape = outerShape.clone();
  frameShape.holes.push(innerShape);

  const grilleFrameGeo = new THREE.ExtrudeGeometry(frameShape, {
    depth: 0.045,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 2,
  });
  const grilleFrame = new THREE.Mesh(grilleFrameGeo, materials.chrome);
  grilleGroup.add(grilleFrame);

  const grilleBackingGeo = new THREE.ExtrudeGeometry(innerShape, { depth: 0.02, bevelEnabled: false });
  const grilleBacking = new THREE.Mesh(grilleBackingGeo, materials.cladding);
  grilleBacking.position.z = 0.004;
  grilleGroup.add(grilleBacking);

  // G-Matrix 격자 메쉬 패턴
  const barMat = materials.darkChrome;
  const barGeo = new THREE.BoxGeometry(0.012, 0.46, 0.018);
  for (let gx = -0.26; gx <= 0.26; gx += 0.065) {
    for (const tilt of [0.58, -0.58]) {
      const bar = new THREE.Mesh(barGeo, barMat);
      bar.position.set(gx, 0.02, 0.028);
      bar.rotation.z = tilt;
      // 그릴 외곽 안쪽 느낌으로 스케일 제한
      bar.scale.y = Math.max(0.35, 1 - Math.abs(gx) * 2.1);
      grilleGroup.add(bar);
    }
  }

  // 제네시스 윙 엠블럼 (노즈 상단)
  const emblemGroup = new THREE.Group();
  emblemGroup.position.set(0, 0.905, 2.41);
  emblemGroup.rotation.x = -0.55;
  const crestCenter = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.036, 0.014), materials.darkChrome);
  const leftWing = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.016, 0.01), materials.chrome);
  leftWing.position.set(0.055, 0.005, 0);
  leftWing.rotation.z = 0.14;
  const rightWing = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.016, 0.01), materials.chrome);
  rightWing.position.set(-0.055, 0.005, 0);
  rightWing.rotation.z = -0.14;
  emblemGroup.add(crestCenter, leftWing, rightWing);
  bodyGroup.add(emblemGroup);

  // 전면 하단 인테이크 & 스키드 플레이트
  const frontIntake = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.14, 0.08), materials.cladding);
  frontIntake.position.set(0, 0.34, 2.41);
  bodyGroup.add(frontIntake);

  const frontSkid = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.045, 0.11), materials.chrome);
  frontSkid.position.set(0, 0.245, 2.405);
  bodyGroup.add(frontSkid);

  // 5. 시그니처 두 줄 쿼드 램프 (전면 + 측면 펜더 리피터 + 후면)
  for (const side of [1, -1]) {
    const turnMat = side > 0 ? materials.turnLeftLed : materials.turnRightLed;

    // 전면 쿼드램프 (상/하 2줄 + 측면 랩어라운드)
    for (const ly of [0.805, 0.735]) {
      const lampMain = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.023, 0.08), materials.headlightLed);
      lampMain.position.set(side * 0.62, ly, 2.31);
      lampMain.rotation.y = side * -0.34;
      bodyGroup.add(lampMain);

      // 측면 랩어라운드 + 방향지시등 겸용 외곽 블레이드
      const lampWrap = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.022, 0.24), materials.headlightLed);
      lampWrap.position.set(side * 0.84, ly, 2.13);
      lampWrap.rotation.y = side * -0.18;
      bodyGroup.add(lampWrap);

      const turnOverlay = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.024, 0.14), turnMat);
      turnOverlay.position.set(side * 0.843, ly, 2.14);
      turnOverlay.rotation.y = side * -0.18;
      bodyGroup.add(turnOverlay);
    }

    // 측면 펜더 두 줄 리피터 (앞 휠 아치 뒤쪽 GV80 시그니처)
    for (const ry of [0.81, 0.745]) {
      const fenderDash = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.016, 0.17), turnMat);
      fenderDash.position.set(side * 0.942, ry, 0.96);
      bodyGroup.add(fenderDash);
    }

    // 후면 쿼드 테일램프 (상/하 2줄 분할 LED)
    for (const ty of [1.01, 0.935]) {
      const tailOuter = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.024, 0.06), materials.taillightLed);
      tailOuter.position.set(side * 0.64, ty, -2.39);
      tailOuter.rotation.y = side * 0.18;
      bodyGroup.add(tailOuter);

      const tailSide = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.023, 0.22), materials.taillightLed);
      tailSide.position.set(side * 0.84, ty, -2.26);
      tailSide.rotation.y = side * 0.15;
      bodyGroup.add(tailSide);

      // 브레이크 시 밝기 강화 코어
      const brakeCore = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.016, 0.065), materials.brakeLed);
      brakeCore.position.set(side * 0.62, ty, -2.395);
      brakeCore.rotation.y = side * 0.18;
      bodyGroup.add(brakeCore);
    }

    // 후면 턴시그널 스트립 (하단 줄 바깥쪽)
    const rearTurn = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.022, 0.066), turnMat);
    rearTurn.position.set(side * 0.74, 0.935, -2.375);
    rearTurn.rotation.y = side * 0.24;
    bodyGroup.add(rearTurn);

    // 후면 오각형 머플러 팁 & 리플렉터
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.078, 0.12, 5), materials.chrome);
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(side * 0.56, 0.34, -2.41);
    bodyGroup.add(exhaust);

    const reflector = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.022, 0.02), materials.taillightLed);
    reflector.position.set(side * 0.65, 0.46, -2.435);
    bodyGroup.add(reflector);
  }

  // 후면 리어 스포일러 + 보조제동등(CHMSL) + 트렁크 가니쉬 + 샤크핀 안테나
  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.055, 0.24), materials.paint);
  spoiler.position.set(0, 1.59, -2.14);
  spoiler.rotation.x = 0.14;
  bodyGroup.add(spoiler);

  const chmsl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.018, 0.024), materials.brakeLed);
  chmsl.position.set(0, 1.575, -2.26);
  bodyGroup.add(chmsl);

  const rearDiffuser = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.16, 0.08), materials.cladding);
  rearDiffuser.position.set(0, 0.36, -2.415);
  bodyGroup.add(rearDiffuser);

  const rearGarnish = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.022, 0.024), materials.chrome);
  rearGarnish.position.set(0, 1.075, -2.425);
  bodyGroup.add(rearGarnish);

  const sharkFin = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.12, 4), materials.paint);
  sharkFin.position.set(0, 1.71, -1.72);
  sharkFin.rotation.x = -0.35;
  sharkFin.scale.set(0.55, 1, 1.8);
  bodyGroup.add(sharkFin);

  // 6. 4개 휠 조립 (앞바퀴 조향 + 4바퀴 회전)
  const wheelConfigs = [
    { key: 'fl', side: 1, z: FRONT_AXLE_Z, isFront: true },
    { key: 'fr', side: -1, z: FRONT_AXLE_Z, isFront: true },
    { key: 'rl', side: 1, z: REAR_AXLE_Z, isFront: false },
    { key: 'rr', side: -1, z: REAR_AXLE_Z, isFront: false },
  ];

  const wheels = {};
  for (const wc of wheelConfigs) {
    const wheelObj = createGV80Wheel({ side: wc.side, isFront: wc.isFront, detail, materials });
    wheelObj.hubGroup.position.set(wc.side * TRACK_HALF_X, WHEEL_RADIUS, wc.z);
    root.add(wheelObj.hubGroup);
    wheels[wc.key] = wheelObj;
  }

  let wheelAngle = 0;

  return {
    root,
    bodyGroup,
    materials,
    setColor(nextColorKey) {
      const next = GV80_COLORS[nextColorKey];
      if (!next) return;
      materials.paint.color.setHex(next.hex);
      materials.paint.metalness = isHigh ? next.metalness : next.metalness * 0.75;
      materials.paint.roughness = isHigh ? next.roughness : Math.max(0.28, next.roughness);
      if (isHigh && 'clearcoat' in materials.paint) {
        materials.paint.clearcoat = next.clearcoat;
      }
      materials.paint.needsUpdate = true;
    },
    /**
     * 주행 상태에 따라 휠 회전, 앞바퀴 조향, 차체 롤/피치, 램프 상태 실시간 갱신
     */
    updateState({
      speedMs = 0,
      steerRad = 0,
      brake = 0,
      turnSignal = 'off', // 'off' | 'left' | 'right'
      rollRad = 0,
      pitchRad = 0,
      timeSec = 0,
      dt = 0.016,
    }) {
      // 바퀴 회전
      wheelAngle += (speedMs * dt) / WHEEL_RADIUS;
      for (const key of ['fl', 'fr', 'rl', 'rr']) {
        wheels[key].spinGroup.rotation.x = wheelAngle;
      }

      // 앞바퀴 조향 (아커만 근사)
      wheels.fl.steerGroup.rotation.y = steerRad;
      wheels.fr.steerGroup.rotation.y = steerRad * 0.94;

      // 서스펜션 바디 롤 & 노즈 다이브/스쿼트 피치
      bodyGroup.rotation.z = THREE.MathUtils.lerp(bodyGroup.rotation.z, rollRad, 0.14);
      bodyGroup.rotation.x = THREE.MathUtils.lerp(bodyGroup.rotation.x, pitchRad, 0.14);

      // 브레이크 램프 강도
      const brakeGlow = 1.3 + brake * 3.8;
      materials.brakeLed.emissiveIntensity = brakeGlow;
      materials.taillightLed.emissiveIntensity = 1.55 + brake * 1.4;

      // 방향지시등 점멸 (약 1.5Hz)
      const blinkOn = Math.sin(timeSec * Math.PI * 3.1) > 0;
      materials.turnLeftLed.emissiveIntensity = turnSignal === 'left' && blinkOn ? 3.2 : 0.0;
      materials.turnRightLed.emissiveIntensity = turnSignal === 'right' && blinkOn ? 3.2 : 0.0;
    },
  };
}
