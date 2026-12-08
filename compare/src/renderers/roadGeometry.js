import * as THREE from 'three';
import { LANE_WIDTH, NUM_LANES, laneIndexToX } from '../sim/simulationEngine.js';

export const ROAD_Z_MIN = -32;
export const ROAD_Z_MAX = 115;
export const ROAD_WIDTH = LANE_WIDTH * NUM_LANES + 2.4; // 갓길 포함

/**
 * 곡률 kappa에 따른 z 위치의 횡방향 오프셋
 */
export function curveOffsetX(z, curvature) {
  return 0.5 * curvature * z * z;
}

/**
 * 동적 곡률에 맞춰 정점 위치를 갱신할 수 있는 도로 평면 지오메트리 생성
 */
export function createCurvedRoadGeometry(segZ = 48) {
  const geo = new THREE.PlaneGeometry(ROAD_WIDTH, ROAD_Z_MAX - ROAD_Z_MIN, 1, segZ);
  geo.rotateX(-Math.PI / 2);
  //PlaneGeometry(w, h) rotateX(-PI/2) -> x: [-w/2, w/2], z: [-h/2, h/2]
  // Z 범위를 ROAD_Z_MIN .. ROAD_Z_MAX 로 시프트
  const zShift = (ROAD_Z_MIN + ROAD_Z_MAX) * 0.5;
  const pos = geo.attributes.position;
  const baseX = new Float32Array(pos.count);
  const baseZ = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i) + zShift;
    pos.setZ(i, z);
    baseX[i] = pos.getX(i);
    baseZ[i] = z;
  }
  geo.userData.baseX = baseX;
  geo.userData.baseZ = baseZ;
  geo.computeVertexNormals();
  return geo;
}

/**
 * 기존 도로 평면 정점을 현재 곡률에 맞춰 업데이트
 */
export function updateCurvedRoadGeometry(geo, curvature) {
  const pos = geo.attributes.position;
  const { baseX, baseZ } = geo.userData;
  for (let i = 0; i < pos.count; i++) {
    const z = baseZ[i];
    pos.setX(i, baseX[i] + curveOffsetX(z, curvature));
  }
  pos.needsUpdate = true;
}

/**
 * 연속 차선(실선) 또는 갓길 가드레일 리본 지오메트리 생성/업데이트
 */
export function createRibbonGeometry(segZ = 44) {
  const count = (segZ + 1) * 2;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const indices = [];

  for (let i = 0; i <= segZ; i++) {
    const f = i / segZ;
    uvs[i * 4 + 0] = 0;
    uvs[i * 4 + 1] = f;
    uvs[i * 4 + 2] = 1;
    uvs[i * 4 + 3] = f;
  }
  for (let i = 0; i < segZ; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    indices.push(a, c, b, b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * 곡선 위의 일정 횡오프셋 리본 정점 갱신
 */
export function updateLaneRibbonGeometry(geo, xOffset, halfWidth, curvature, y = 0.022) {
  const pos = geo.attributes.position;
  const segZ = pos.count / 2 - 1;
  for (let i = 0; i <= segZ; i++) {
    const f = i / segZ;
    const z = ROAD_Z_MIN + (ROAD_Z_MAX - ROAD_Z_MIN) * f;
    const cx = xOffset + curveOffsetX(z, curvature);
    pos.setXYZ(i * 2, cx + halfWidth, y, z);
    pos.setXYZ(i * 2 + 1, cx - halfWidth, y, z);
  }
  pos.needsUpdate = true;
}

/**
 * 자차 예측 주행 경로 카펫(FSD Path Ribbon) 정점 갱신
 */
export function updatePathRibbonGeometry(geo, pathPoints, halfWidth = 0.88, y = 0.038) {
  const pos = geo.attributes.position;
  const count = Math.min(pathPoints.length, pos.count / 2);
  for (let i = 0; i < count; i++) {
    const p = pathPoints[i];
    const next = pathPoints[Math.min(count - 1, i + 1)];
    const prev = pathPoints[Math.max(0, i - 1)];
    const dx = next.x - prev.x;
    const dz = Math.max(0.001, next.z - prev.z);
    const len = Math.hypot(dx, dz);
    // 진행 방향의 좌측 법선
    const nx = dz / len;
    const nz = -dx / len;
    pos.setXYZ(i * 2, p.x + nx * halfWidth, y, p.z + nz * halfWidth);
    pos.setXYZ(i * 2 + 1, p.x - nx * halfWidth, y, p.z - nz * halfWidth);
  }
  pos.needsUpdate = true;
}

/**
 * 점선 차선 경계 X 좌표 목록 반환 (좌측 황색 실선, 중앙 점선 3개, 우측 백색 실선)
 */
export function getLaneDividerOffsets() {
  return {
    leftSolidX: laneIndexToX(0) + LANE_WIDTH * 0.5,
    rightSolidX: laneIndexToX(NUM_LANES - 1) - LANE_WIDTH * 0.5,
    dashedXs: [
      laneIndexToX(0) - LANE_WIDTH * 0.5,
      laneIndexToX(1) - LANE_WIDTH * 0.5,
      laneIndexToX(2) - LANE_WIDTH * 0.5,
    ],
  };
}
