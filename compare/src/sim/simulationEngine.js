/**
 * GV80 Tesla FSD 스타일 ADAS 주행 시뮬레이션 엔진
 * - 4가지 시나리오: highway (고속도로 HDA2), urban (도심 교차로), traffic_jam (정체·급제동), manual (직접 주행)
 * - 자차 동역학, 도로 곡률, 주변 차량/트럭/오토바이/보행자/라바콘, 선행차량 및 사각지대(BSD) 실시간 계산
 */

export const LANE_WIDTH = 3.55;
export const NUM_LANES = 4; // 좌측(+X)부터 차선 0, 1, 2, 3 -> 중앙선 기준 대칭 배치

/**
 * 차선 인덱스(0..3)를 로컬 도로 X 좌표로 변환 (+X가 좌측, -X가 우측)
 */
export function laneIndexToX(laneIdx) {
  return (1.5 - laneIdx) * LANE_WIDTH;
}

export const SCENARIOS = {
  highway: {
    id: 'highway',
    label: '고속도로 HDA2 순항',
    description: '고속 주행 중 자동 차선 변경 및 끼어들기 대응',
    targetSpeedKmh: 105,
    laneCount: 4,
    hasTrafficLight: false,
  },
  urban: {
    id: 'urban',
    label: '도심 교차로 주행',
    description: '신호등·횡단보도 보행자·공사 구간 라바콘 인식',
    targetSpeedKmh: 52,
    laneCount: 4,
    hasTrafficLight: true,
  },
  traffic_jam: {
    id: 'traffic_jam',
    label: '정체 구간 · 급제동',
    description: '가다 서다 정체 주행 및 선행차 급제동 FCW 경고',
    targetSpeedKmh: 42,
    laneCount: 4,
    hasTrafficLight: false,
  },
  manual: {
    id: 'manual',
    label: '수동 시승 제어',
    description: 'WASD/방향키 또는 하단 슬라이더로 직접 가속·조향·방향지시등 조작',
    targetSpeedKmh: 75,
    laneCount: 4,
    hasTrafficLight: false,
  },
};

export function createSimulationEngine() {
  const state = {
    scenarioId: 'highway',
    timeSec: 0,
    distanceTravelled: 0,
    speedKmh: 96,
    targetSpeedKmh: 105,
    accelMs2: 0,
    brake: 0,
    steerDeg: 0,
    steerRad: 0,
    egoLaneFloat: 1.0, // 0,1,2,3 (1번 차선 = 주행 2차선)
    targetLane: 1,
    egoX: laneIndexToX(1),
    egoYaw: 0,
    rollRad: 0,
    pitchRad: 0,
    turnSignal: 'off', // 'off' | 'left' | 'right'
    hdaActive: true,
    gear: 'D',
    curvature: 0.0012, // 도로 곡률 (1/m)
    trafficLight: 'green', // 'green' | 'yellow' | 'red'
    crosswalkZ: 45,
    leadInfo: null, // { id, dRel, vRel, ttc, isBraking, kind }
    bsdLeft: false,
    bsdRight: false,
    fcwAlert: false,
    actors: [],
    pathPoints: [],
  };

  // 수동 입력 상태
  const manualInput = {
    throttle: false,
    brake: false,
    steerLeft: false,
    steerRight: false,
    manualSpeedSlider: null, // null이면 자동/키보드, 숫자면 슬라이더 우선
    manualSteerSlider: 0,
    turnSignalOverride: 'off',
  };

  let actors = [];

  function initActors(scenarioId) {
    actors = [];
    if (scenarioId === 'highway') {
      actors = [
        { id: 'lead_suv', kind: 'suv', lane: 1, z: 28, speedKmh: 94, color: 0x2f3b4c, baseZ: 28 },
        { id: 'left_sedan', kind: 'sedan', lane: 0, z: 14, speedKmh: 114, color: 0xcbd5e1, baseZ: 14 },
        { id: 'right_truck', kind: 'truck', lane: 2, z: 36, speedKmh: 82, color: 0x3b4d63, baseZ: 36 },
        { id: 'right_bsd', kind: 'sedan', lane: 2, z: -2.2, speedKmh: 103, color: 0x1e293b, baseZ: -2.2 },
        { id: 'far_sedan', kind: 'sedan', lane: 3, z: 48, speedKmh: 90, color: 0x64748b, baseZ: 48 },
        { id: 'moto_pass', kind: 'motorcycle', lane: 0, z: -12, speedKmh: 122, color: 0xd946ef, baseZ: -12 },
      ];
    } else if (scenarioId === 'urban') {
      actors = [
        { id: 'urb_lead', kind: 'sedan', lane: 1, z: 22, speedKmh: 45, color: 0xdbe2ea, baseZ: 22 },
        { id: 'urb_left', kind: 'suv', lane: 0, z: 16, speedKmh: 48, color: 0x2d3748, baseZ: 16 },
        { id: 'urb_truck', kind: 'truck', lane: 2, z: 30, speedKmh: 38, color: 0x475569, baseZ: 30 },
        { id: 'urb_moto', kind: 'motorcycle', lane: 2, z: 4, speedKmh: 50, color: 0xec4899, baseZ: 4 },
        { id: 'urb_ped1', kind: 'pedestrian', lane: 3, z: 38, speedKmh: 4, lateralPhase: 0, crossDir: 1 },
        { id: 'urb_ped2', kind: 'pedestrian', lane: 3, z: 40, speedKmh: 4, lateralPhase: 1.4, crossDir: -1 },
        { id: 'urb_cone1', kind: 'cone', lane: 3, z: 18, speedKmh: 0 },
        { id: 'urb_cone2', kind: 'cone', lane: 3, z: 22, speedKmh: 0 },
        { id: 'urb_cone3', kind: 'cone', lane: 3, z: 26, speedKmh: 0 },
      ];
    } else if (scenarioId === 'traffic_jam') {
      actors = [
        { id: 'jam_lead', kind: 'sedan', lane: 1, z: 15, speedKmh: 34, color: 0x94a3b8, baseZ: 15 },
        { id: 'jam_left1', kind: 'suv', lane: 0, z: 11, speedKmh: 30, color: 0x1f2937, baseZ: 11 },
        { id: 'jam_left2', kind: 'sedan', lane: 0, z: -4, speedKmh: 34, color: 0xe2e8f0, baseZ: -4 },
        { id: 'jam_right1', kind: 'truck', lane: 2, z: 20, speedKmh: 28, color: 0x334155, baseZ: 20 },
        { id: 'jam_right2', kind: 'suv', lane: 2, z: 1.5, speedKmh: 35, color: 0x475569, baseZ: 1.5 },
        { id: 'jam_moto', kind: 'motorcycle', lane: 3, z: -6, speedKmh: 52, color: 0xf43f5e, baseZ: -6 },
      ];
    } else {
      // manual
      actors = [
        { id: 'man_lead', kind: 'suv', lane: 1, z: 30, speedKmh: 72, color: 0x334155, baseZ: 30 },
        { id: 'man_left', kind: 'sedan', lane: 0, z: 12, speedKmh: 84, color: 0xe2e8f0, baseZ: 12 },
        { id: 'man_truck', kind: 'truck', lane: 2, z: 42, speedKmh: 66, color: 0x475569, baseZ: 42 },
        { id: 'man_bsd', kind: 'sedan', lane: 2, z: -1.8, speedKmh: 76, color: 0x1e293b, baseZ: -1.8 },
        { id: 'man_cone1', kind: 'cone', lane: 3, z: 25, speedKmh: 0 },
        { id: 'man_cone2', kind: 'cone', lane: 3, z: 31, speedKmh: 0 },
      ];
    }
  }

  function setScenario(scenarioId) {
    if (!SCENARIOS[scenarioId]) return;
    state.scenarioId = scenarioId;
    state.timeSec = 0;
    state.egoLaneFloat = 1.0;
    state.targetLane = 1;
    state.egoX = laneIndexToX(1);
    state.turnSignal = 'off';
    state.brake = 0;
    state.fcwAlert = false;
    state.crosswalkZ = 45;
    state.trafficLight = 'green';
    state.hdaActive = scenarioId !== 'manual';
    state.speedKmh = scenarioId === 'highway' ? 98 : scenarioId === 'urban' ? 48 : scenarioId === 'traffic_jam' ? 35 : 70;
    state.targetSpeedKmh = SCENARIOS[scenarioId].targetSpeedKmh;
    manualInput.manualSpeedSlider = null;
    manualInput.manualSteerSlider = 0;
    initActors(scenarioId);
  }

  function triggerLaneChange(dir) {
    // dir: 'left' (-1 lane index), 'right' (+1 lane index)
    const delta = dir === 'left' ? -1 : 1;
    const next = Math.max(0, Math.min(NUM_LANES - 1, state.targetLane + delta));
    if (next !== state.targetLane) {
      state.targetLane = next;
      state.turnSignal = dir;
    }
  }

  initActors('highway');

  function step(dt) {
    const clampedDt = Math.min(dt, 0.05);
    state.timeSec += clampedDt;
    const t = state.timeSec;

    // 1. 도로 곡률 생성 (부드러운 S자 고속도로 커브)
    if (state.scenarioId === 'urban') {
      state.curvature = Math.sin(t * 0.14) * 0.0012;
    } else if (state.scenarioId === 'highway') {
      state.curvature = Math.sin(t * 0.18) * 0.0038 + Math.cos(t * 0.07) * 0.0014;
    } else if (state.scenarioId === 'traffic_jam') {
      state.curvature = Math.sin(t * 0.12) * 0.0022;
    } else {
      state.curvature = Math.sin(t * 0.15) * 0.0024 + (manualInput.manualSteerSlider * 0.003);
    }

    // 2. 시나리오별 자동 차선변경 / 신호등 / 속도 이벤트
    let desiredSpeedKmh = SCENARIOS[state.scenarioId].targetSpeedKmh;
    let isManualBraking = false;

    if (state.scenarioId === 'highway') {
      // 주기적으로 추월 차선 변경 연출 (10~15초 -> 0번 차선, 22~27초 -> 1번 차선 복귀)
      const cycle = t % 28;
      if (cycle > 8.5 && cycle < 17.5 && state.targetLane !== 0) {
        state.targetLane = 0;
        state.turnSignal = 'left';
      } else if ((cycle >= 17.5 || cycle < 8.5) && state.targetLane !== 1) {
        state.targetLane = 1;
        state.turnSignal = 'right';
      }
      desiredSpeedKmh = state.targetLane === 0 ? 116 : 98;
    } else if (state.scenarioId === 'urban') {
      // 도심 신호등 주기 (16초 루프: 0-8 녹색, 8-10.5 황색, 10.5-15 적색, 15-16 녹색)
      const c = t % 16;
      state.trafficLight = c < 8 ? 'green' : c < 10.5 ? 'yellow' : 'red';
      const egoMs = state.speedKmh / 3.6;
      state.crosswalkZ -= egoMs * clampedDt;
      if (state.crosswalkZ < -18) {
        state.crosswalkZ = 75;
      }
      if (state.trafficLight !== 'green' && state.crosswalkZ > 6 && state.crosswalkZ < 38) {
        desiredSpeedKmh = 0;
      } else {
        desiredSpeedKmh = 52;
      }
    } else if (state.scenarioId === 'traffic_jam') {
      // 정체 + 급제동 파동
      const wave = Math.sin(t * 0.55);
      desiredSpeedKmh = wave < -0.35 ? 6 : 38 + wave * 14;
    } else if (state.scenarioId === 'manual') {
      if (manualInput.manualSpeedSlider !== null) {
        desiredSpeedKmh = manualInput.manualSpeedSlider;
      } else {
        if (manualInput.throttle) desiredSpeedKmh = Math.min(160, state.speedKmh + 28 * clampedDt);
        else if (manualInput.brake) {
          desiredSpeedKmh = Math.max(0, state.speedKmh - 55 * clampedDt);
          isManualBraking = true;
        } else {
          desiredSpeedKmh = state.speedKmh * 0.997;
        }
      }

      if (manualInput.steerLeft) {
        state.egoLaneFloat = Math.max(-0.2, state.egoLaneFloat - 0.85 * clampedDt);
        state.targetLane = Math.round(Math.max(0, Math.min(3, state.egoLaneFloat)));
      } else if (manualInput.steerRight) {
        state.egoLaneFloat = Math.min(3.2, state.egoLaneFloat + 0.85 * clampedDt);
        state.targetLane = Math.round(Math.max(0, Math.min(3, state.egoLaneFloat)));
      } else if (Math.abs(manualInput.manualSteerSlider) > 0.02) {
        state.egoLaneFloat = Math.max(
          0,
          Math.min(3, state.egoLaneFloat + manualInput.manualSteerSlider * 0.8 * clampedDt)
        );
        state.targetLane = Math.round(state.egoLaneFloat);
      }

      if (manualInput.turnSignalOverride !== 'off') {
        state.turnSignal = manualInput.turnSignalOverride;
      }
    }

    // 3. 자차 차선 추종 및 조향/롤 계산
    const laneDiff = state.targetLane - state.egoLaneFloat;
    if (state.scenarioId !== 'manual' || (!manualInput.steerLeft && !manualInput.steerRight && Math.abs(manualInput.manualSteerSlider) <= 0.02)) {
      const laneRate = Math.max(-0.58, Math.min(0.58, laneDiff * 2.1));
      state.egoLaneFloat += laneRate * clampedDt;
      if (Math.abs(laneDiff) < 0.04 && manualInput.turnSignalOverride === 'off') {
        state.turnSignal = 'off';
      }
    }

    const nextEgoX = laneIndexToX(state.egoLaneFloat);
    const lateralVel = (nextEgoX - state.egoX) / Math.max(clampedDt, 0.001);
    state.egoX = nextEgoX;

    // 4. 주변 교통 객체 업데이트 & 선행차(Lead) 추적
    const egoMs = state.speedKmh / 3.6;
    let closestLead = null;
    state.bsdLeft = false;
    state.bsdRight = false;

    for (const a of actors) {
      if (a.kind === 'pedestrian') {
        // 횡단보도 근처에서 횡단 (도로 곡률 반영)
        a.z = state.crosswalkZ + (a.id.endsWith('1') ? 1.5 : -1.5);
        a.lateralPhase = (a.lateralPhase || 0) + clampedDt * 1.15;
        const curveX = 0.5 * state.curvature * a.z * a.z;
        a.x = Math.sin(a.lateralPhase) * 6.8 * (a.crossDir || 1) + curveX;
        a.yaw = Math.cos(a.lateralPhase) * (a.crossDir || 1) > 0 ? Math.PI / 2 : -Math.PI / 2;
        a.speedMs = 1.3;
        a.isBraking = false;
        continue;
      }

      if (a.kind === 'cone') {
        a.z -= egoMs * clampedDt;
        if (a.z < -15) a.z += 85;
        const curveX = 0.5 * state.curvature * a.z * a.z;
        a.x = laneIndexToX(a.lane) + curveX;
        a.yaw = Math.atan(state.curvature * a.z);
        a.speedMs = 0;
        a.isBraking = false;
        continue;
      }

      // 차량/트럭/오토바이 속도 패턴
      let targetActorKmh = a.speedKmh;
      let actorBraking = false;
      let actorTurnSignal = 'off';

      if (state.scenarioId === 'traffic_jam' && a.id === 'jam_lead') {
        const wave = Math.sin(t * 0.55);
        if (wave < -0.25) {
          targetActorKmh = 4;
          actorBraking = true;
        } else {
          targetActorKmh = 40 + wave * 12;
        }
      } else if (state.scenarioId === 'urban' && (a.id === 'urb_lead' || a.id === 'urb_left')) {
        if (state.trafficLight !== 'green' && a.z > 10 && a.z < state.crosswalkZ) {
          targetActorKmh = 0;
          actorBraking = true;
        } else {
          targetActorKmh = 48;
        }
      } else if (state.scenarioId === 'highway' && a.id === 'lead_suv') {
        targetActorKmh = 92 + Math.sin(t * 0.4) * 8;
        actorBraking = Math.sin(t * 0.4) < -0.75;
      }

      a.curSpeedKmh = a.curSpeedKmh ?? targetActorKmh;
      a.curSpeedKmh += (targetActorKmh - a.curSpeedKmh) * Math.min(1, clampedDt * 2.5);
      const actorMs = a.curSpeedKmh / 3.6;
      a.speedMs = actorMs;
      a.isBraking = actorBraking;

      // 상대 거리 업데이트
      a.z += (actorMs - egoMs) * clampedDt;

      // 순환 래핑 (시야 밖으로 너무 멀어지면 재배치)
      if (a.z > 82) a.z = -24;
      if (a.z < -26) a.z = 78;

      // 고속도로 끼어들기 시뮬레이션 (우측 차량이 가끔 깜빡이 켜고 접근)
      let laneFloat = a.lane;
      if (state.scenarioId === 'highway' && a.id === 'right_truck') {
        laneFloat = 2 + Math.sin(t * 0.35) * 0.04;
      }
      if (state.scenarioId === 'highway' && a.id === 'left_sedan' && a.z > 16 && a.z < 36) {
        actorTurnSignal = 'right';
      }
      a.turnSignal = actorTurnSignal;

      const roadCurveX = 0.5 * state.curvature * a.z * a.z;
      a.x = laneIndexToX(laneFloat) + roadCurveX;
      a.yaw = Math.atan(state.curvature * a.z);

      // 자차와의 횡/종 거리 계산 (커브 보정 후 순수 차로 기준)
      const laneLateralDist = Math.abs(laneIndexToX(laneFloat) - state.egoX);

      // 선행 차량 판정 (자차 앞 2m ~ 75m, 같은 차로 폭 이내)
      if (a.z > 2.8 && a.z < 75 && laneLateralDist < 1.85) {
        if (!closestLead || a.z < closestLead.dRel) {
          const vRelMs = actorMs - egoMs;
          const closingMs = Math.max(0.01, -vRelMs);
          const ttc = vRelMs < -0.3 ? (a.z - 2.5) / closingMs : 99;
          closestLead = {
            id: a.id,
            kind: a.kind,
            dRel: a.z - 2.5,
            vRelKmh: vRelMs * 3.6,
            ttc,
            isBraking: a.isBraking,
          };
        }
      }

      // 사각지대(BSD) 경고 판정: 자차 옆 -6.5m ~ +5.5m, 옆 차선(횡거리 2.2 ~ 4.8m)
      a.isBsdThreat = false;
      if (a.z > -6.5 && a.z < 5.5 && laneLateralDist >= 2.1 && laneLateralDist <= 5.0) {
        a.isBsdThreat = true;
        if (laneIndexToX(laneFloat) > state.egoX) state.bsdLeft = true;
        else state.bsdRight = true;
      }

      a.isAlert = false;
    }

    // 5. ACC / AEB 속도 연동 (선행 차량 거리 유지)
    let fcwAlert = false;
    if (closestLead && state.hdaActive) {
      const safeDist = 8 + egoMs * 1.1;
      if (closestLead.dRel < safeDist) {
        const leadTargetKmh = Math.max(0, egoMs * 3.6 + closestLead.vRelKmh - (safeDist - closestLead.dRel) * 1.8);
        desiredSpeedKmh = Math.min(desiredSpeedKmh, leadTargetKmh);
      }
      if (closestLead.ttc < 2.4 || (closestLead.isBraking && closestLead.dRel < 13)) {
        fcwAlert = true;
        const leadActor = actors.find((x) => x.id === closestLead.id);
        if (leadActor) leadActor.isAlert = true;
      }
    } else if (closestLead && (closestLead.ttc < 2.1 || closestLead.dRel < 8)) {
      fcwAlert = true;
      const leadActor = actors.find((x) => x.id === closestLead.id);
      if (leadActor) leadActor.isAlert = true;
    }

    state.leadInfo = closestLead;
    state.fcwAlert = fcwAlert;

    // 6. 자차 가감속 적분
    const prevSpeedMs = state.speedKmh / 3.6;
    const targetMs = desiredSpeedKmh / 3.6;
    const speedErr = targetMs - prevSpeedMs;
    const maxAccel = speedErr > 0 ? 2.6 : -6.2;
    const accel = Math.max(-6.2, Math.min(2.6, speedErr * 1.6));
    const nextSpeedMs = Math.max(0, prevSpeedMs + accel * clampedDt);
    state.accelMs2 = accel;
    state.speedKmh = nextSpeedMs * 3.6;
    state.distanceTravelled += nextSpeedMs * clampedDt;

    // 브레이크 페달/등 비율
    state.brake = isManualBraking || accel < -0.7 ? Math.min(1, Math.abs(accel) / 4.2) : 0;

    // 조향각 및 차체 요/롤/피치
    const curveSteerRad = Math.atan(2.955 * state.curvature);
    const laneSteerRad = Math.atan2(lateralVel, Math.max(6, nextSpeedMs)) * 0.48;
    const targetSteerRad = Math.max(-0.55, Math.min(0.55, curveSteerRad + laneSteerRad));
    state.steerRad += (targetSteerRad - state.steerRad) * Math.min(1, clampedDt * 8);
    state.steerDeg = (state.steerRad * 180) / Math.PI;
    state.egoYaw = laneSteerRad * 0.55;
    state.rollRad = lateralVel * 0.0085 + state.curvature * nextSpeedMs * 0.015;
    state.pitchRad = -accel * 0.0085; // 가속 시 노즈 리프트(-), 감속 시 노즈 다이브(+)

    // 7. 예측 주행 경로 스플라인 생성 (FSD Path Ribbon)
    const pts = [];
    const steps = 28;
    const pathLen = Math.max(22, Math.min(68, 18 + state.speedKmh * 0.45));
    const targetXOffset = laneIndexToX(state.targetLane) - state.egoX;

    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const z = 1.6 + f * pathLen;
      const curveX = 0.5 * state.curvature * z * z;
      // S-커브 차선변경 보간
      const sCurve = f * f * (3 - 2 * f);
      const x = state.egoX + targetXOffset * sCurve + curveX;
      pts.push({ x, z });
    }
    state.pathPoints = pts;
    state.actors = actors;

    return state;
  }

  return {
    state,
    manualInput,
    setScenario,
    triggerLaneChange,
    step,
  };
}
