/**
 * 깃허브 gv80-bev-replay 실차 828프레임 로그(CAN-FD 360° 레이더 + modelV2)를
 * gv80-tesla-birdview의 3D 렌더러(RealisticBirdView / PerformanceBirdView) 포맷으로 변환하는 어댑터.
 */

export async function createRealLogPlayer(jsonUrl = './src/sim/realBevData.json') {
  const res = await fetch(jsonUrl);
  if (!res.ok) throw new Error(`실차 로그 로딩 실패: ${res.status}`);
  const data = await res.json();
  const frames = data.frames || [];
  const totalFrames = frames.length;

  let frameFloat = 180; // 차량이 많이 잡히는 12.9초 부근(preview.jpg 구간)부터 시작
  let playing = true;
  let playRate = 1.0;
  let distanceTravelled = 0;
  let timeSec = 0;

  const state = {
    scenarioId: 'real_log',
    segment: data.segment || 'GV80 REAL LOG',
    frameIdx: 0,
    totalFrames,
    elapsedSec: 0,
    durationSec: totalFrames > 1 ? frames[totalFrames - 1].t - frames[0].t : 0,
    timeSec: 0,
    distanceTravelled: 0,
    speedKmh: 55,
    targetSpeedKmh: 60,
    accelMs2: 0,
    brake: 0,
    steerDeg: 0,
    steerRad: 0,
    egoLaneFloat: 1.5,
    targetLane: 1.5,
    egoX: 0,
    egoYaw: 0,
    rollRad: 0,
    pitchRad: 0,
    turnSignal: 'off',
    hdaActive: true,
    gear: 'D',
    curvature: 0,
    trafficLight: 'green',
    crosswalkZ: 999,
    leadInfo: null,
    bsdLeft: false,
    bsdRight: false,
    fcwAlert: false,
    actors: [],
    pathPoints: [],
    sensorCounts: { front: 0, c24: 0, c27: 0, fused: 0 },
    navi: {
      source: '당근네비 · TMAP + 순정',
      tbtDistM: 350,
      tbtText: '판교JC 우측 분기점',
      roadName: '분당수서로',
      camLimit: 60,
      camDistM: 280,
    },
  };

  function clusterObjects(frame, speedMs) {
    const raw = [];
    // 전방 레이더 [id, dRel, yRel, vRel]
    for (const r of frame.fr || []) {
      const [id, d, y, vr] = r;
      if (d < -10 || d > 85 || Math.abs(y) > 12) continue;
      raw.push({ id: `fr_${id}`, z: d, x: y, vRel: vr, src: 'fr' });
    }
    // 좌측 코너 [id, dRel, yRel, vRel, ...]
    for (const r of frame.c24 || []) {
      const [id, d, y, vr] = r;
      if (d < -18 || d > 60 || Math.abs(y) > 12) continue;
      raw.push({ id: `c24_${id}`, z: d, x: y, vRel: vr, src: 'c24' });
    }
    // 우측 코너
    for (const r of frame.c27 || []) {
      const [id, d, y, vr] = r;
      if (d < -18 || d > 60 || Math.abs(y) > 12) continue;
      raw.push({ id: `c27_${id}`, z: d, x: y, vRel: vr, src: 'c27' });
    }

    // 거리 3.2m 이내 중복 센서 트랙 병합
    const clusters = [];
    for (const p of raw) {
      let merged = false;
      for (const c of clusters) {
        if (Math.hypot(c.z - p.z, c.x - p.x) < 3.2) {
          c.z = (c.z * c.n + p.z) / (c.n + 1);
          c.x = (c.x * c.n + p.x) / (c.n + 1);
          c.vRel = (c.vRel * c.n + p.vRel) / (c.n + 1);
          c.n += 1;
          merged = true;
          break;
        }
      }
      if (!merged && clusters.length < 28) {
        clusters.push({ ...p, n: 1 });
      }
    }

    const actors = [];
    let leadActorId = null;

    // 선행차(l1) 우선 배치
    if (frame.l1 && frame.l1.d > 1 && frame.l1.d < 90) {
      leadActorId = 'lead_primary';
      actors.push({
        id: leadActorId,
        kind: 'suv',
        x: frame.l1.y || 0,
        z: frame.l1.d,
        yaw: 0,
        speedMs: Math.max(0, speedMs + (frame.l1.v || 0)),
        isBraking: (frame.l1.v || 0) < -3.0,
        isBsdThreat: false,
        vRelKmh: (frame.l1.v || 0) * 3.6,
      });
    }

    clusters.forEach((c, idx) => {
      // 선행차와 너무 가까우면 중복 제거
      if (frame.l1 && Math.hypot(c.z - frame.l1.d, c.x - (frame.l1.y || 0)) < 4.0) return;

      const isOncoming = c.vRel < -12.0; // 대향차/고속접근
      const isBsdThreat =
        c.z > -10 && c.z < 7 && Math.abs(c.x) > 1.7 && Math.abs(c.x) < 5.4;
      const kind = idx % 5 === 0 ? 'suv' : idx % 9 === 0 ? 'truck' : 'sedan';

      actors.push({
        id: c.id,
        kind,
        x: c.x,
        z: c.z,
        yaw: isOncoming ? Math.PI : 0,
        speedMs: Math.max(0, speedMs + c.vRel),
        isBraking: false,
        isBsdThreat,
        vRelKmh: c.vRel * 3.6,
      });
    });

    return { actors, leadActorId };
  }

  function applyFrame(idx) {
    const f = frames[Math.max(0, Math.min(totalFrames - 1, idx))];
    if (!f) return;

    const cs = f.cs || {};
    const speedMs = cs.v || 0;
    state.frameIdx = idx;
    state.elapsedSec = f.t - frames[0].t;
    state.speedKmh = speedMs * 3.6;
    state.targetSpeedKmh = cs.cruise || 60;
    state.steerDeg = cs.steer || 0;
    state.steerRad = (state.steerDeg * Math.PI) / 180;
    state.brake = cs.brake ? 1 : 0;
    state.turnSignal = cs.lblink ? 'left' : cs.rblink ? 'right' : 'off';
    state.hdaActive = !!cs.eng;
    state.bsdLeft = !!cs.lb;
    state.bsdRight = !!cs.rb;

    // modelV2 path -> pathPoints & curvature 근사
    const path = f.m?.path || [];
    const pts = [];
    for (let i = 0; i < path.length; i++) {
      const [px, py] = path[i];
      if (px >= 0 && px <= 70) {
        pts.push({ x: py, z: px });
      }
    }
    if (pts.length < 2) {
      for (let z = 0; z <= 60; z += 4) pts.push({ x: 0, z });
    }
    state.pathPoints = pts;

    // 40m 지점 횡방향 편차로 도로 곡률 근사
    const farPt = pts[Math.min(pts.length - 1, 9)] || { x: 0, z: 30 };
    const z2 = Math.max(100, farPt.z * farPt.z);
    state.curvature = Math.max(-0.004, Math.min(0.004, (2 * farPt.x) / z2));

    // 360° 레이더 객체 변환
    const { actors, leadActorId } = clusterObjects(f, speedMs);
    state.actors = actors;
    state.sensorCounts = {
      front: (f.fr || []).length,
      c24: (f.c24 || []).length,
      c27: (f.c27 || []).length,
      fused: actors.length,
    };

    if (f.l1 && leadActorId) {
      const vRelKmh = (f.l1.v || 0) * 3.6;
      state.leadInfo = {
        id: leadActorId,
        dRel: f.l1.d,
        vRel: f.l1.v || 0,
        vRelKmh,
        ttc: f.l1.v < -0.5 ? f.l1.d / Math.abs(f.l1.v) : 99,
        isBraking: (f.l1.v || 0) < -3.0,
        kind: 'suv',
      };
      state.fcwAlert = f.l1.d < 12 && (f.l1.v || 0) < -4.0;
    } else {
      state.leadInfo = null;
      state.fcwAlert = false;
    }

    // 네비 TBT 카운트다운 연동 (실차 주행 거리 기반)
    const remainTbt = Math.max(30, Math.round(480 - (distanceTravelled % 450)));
    const remainCam = Math.max(40, Math.round(360 - (distanceTravelled % 320)));
    state.navi.tbtDistM = remainTbt;
    state.navi.camDistM = remainCam;
    state.navi.camLimit = f.navi?.speedLimit > 0 ? Math.round(f.navi.speedLimit) : 60;
  }

  applyFrame(Math.floor(frameFloat));

  return {
    state,
    step(dt) {
      timeSec += dt;
      state.timeSec = timeSec;
      if (playing && totalFrames > 1) {
        frameFloat += dt * 14 * playRate; // 실차 ~14~20fps 기준 재생
        if (frameFloat >= totalFrames) frameFloat = 0;
        distanceTravelled += (state.speedKmh / 3.6) * dt * playRate;
        state.distanceTravelled = distanceTravelled;
        applyFrame(Math.floor(frameFloat));
      }
      return state;
    },
    setFrame(idx) {
      frameFloat = Math.max(0, Math.min(totalFrames - 1, idx));
      applyFrame(Math.floor(frameFloat));
    },
    togglePlay() {
      playing = !playing;
      return playing;
    },
    isPlaying() {
      return playing;
    },
    cycleRate() {
      playRate = playRate === 1.0 ? 1.5 : playRate === 1.5 ? 0.5 : 1.0;
      return playRate;
    },
  };
}
