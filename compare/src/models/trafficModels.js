import * as THREE from 'three';

/**
 * 공용 지오메트리 캐시 (성능/인식 모드 및 사실적 모드 모두 프레임당 할당 0 유지)
 */
function createSharedGeometries() {
  return {
    wheel: (() => {
      const g = new THREE.CylinderGeometry(0.33, 0.33, 0.22, 16);
      g.rotateZ(Math.PI / 2);
      return g;
    })(),
    motoWheel: (() => {
      const g = new THREE.CylinderGeometry(0.3, 0.3, 0.12, 16);
      g.rotateZ(Math.PI / 2);
      return g;
    })(),
    cone: new THREE.ConeGeometry(0.22, 0.72, 12),
    coneBase: new THREE.BoxGeometry(0.46, 0.05, 0.46),
    coneStripe: new THREE.CylinderGeometry(0.11, 0.145, 0.16, 12),
    pedHead: new THREE.SphereGeometry(0.13, 12, 10),
    pedTorso: new THREE.CylinderGeometry(0.16, 0.13, 0.56, 10),
    pedLeg: new THREE.CylinderGeometry(0.065, 0.055, 0.68, 8),
  };
}

/**
 * 주변 교통 객체(세단, SUV, 트럭, 오토바이, 보행자, 라바콘) 팩토리
 * mode: 'realistic' | 'performance'
 */
export function createTrafficPool(mode = 'realistic') {
  const isRealistic = mode === 'realistic';
  const geos = createSharedGeometries();

  const sharedMats = {
    tire: new THREE.MeshStandardMaterial({ color: 0x181a1f, roughness: 0.85, metalness: 0.08 }),
    glass: isRealistic
      ? new THREE.MeshPhysicalMaterial({
          color: 0x0d1420,
          metalness: 0.15,
          roughness: 0.08,
          clearcoat: 0.9,
          transparent: true,
          opacity: 0.85,
        })
      : new THREE.MeshBasicMaterial({ color: 0x111927 }),
    headlight: new THREE.MeshStandardMaterial({
      color: 0xf4f8ff,
      emissive: 0xdceeff,
      emissiveIntensity: isRealistic ? 1.8 : 1.1,
    }),
    coneOrange: new THREE.MeshStandardMaterial({
      color: 0xff6a1a,
      emissive: isRealistic ? 0x331100 : 0xff5500,
      emissiveIntensity: isRealistic ? 0.35 : 0.75,
      roughness: 0.45,
    }),
    coneWhite: new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xffffff,
      emissiveIntensity: isRealistic ? 0.25 : 0.6,
    }),
    pedBody: new THREE.MeshStandardMaterial({
      color: isRealistic ? 0x6c829d : 0x38bdf8,
      emissive: isRealistic ? 0x000000 : 0x0ea5e9,
      emissiveIntensity: isRealistic ? 0 : 0.45,
      roughness: 0.6,
    }),
    pedHead: new THREE.MeshStandardMaterial({
      color: isRealistic ? 0xd9b89c : 0x7dd3fc,
      roughness: 0.55,
    }),
    cargoWhite: new THREE.MeshStandardMaterial({
      color: isRealistic ? 0xdde3ea : 0xcbd5e1,
      roughness: 0.48,
      metalness: 0.15,
    }),
  };

  function makePaintMaterial(hexColor, role = 'normal') {
    if (isRealistic) {
      return new THREE.MeshPhysicalMaterial({
        color: hexColor,
        metalness: 0.65,
        roughness: 0.28,
        clearcoat: 0.85,
        clearcoatRoughness: 0.12,
      });
    }
    // 성능/인식 모드: 역할과 차종 분별이 즉각적으로 되도록 고대비 컬러 적용
    return new THREE.MeshLambertMaterial({
      color: hexColor,
      emissive: role === 'lead' ? 0x0b3a4a : 0x0b1220,
      emissiveIntensity: 0.55,
    });
  }

  function createTailLampMat() {
    return new THREE.MeshStandardMaterial({
      color: 0xff2b2b,
      emissive: 0xff1e1e,
      emissiveIntensity: 1.1,
      roughness: 0.2,
    });
  }

  function createTurnLampMat() {
    return new THREE.MeshStandardMaterial({
      color: 0xffa600,
      emissive: 0xff9500,
      emissiveIntensity: 0.0,
      roughness: 0.2,
    });
  }

  function buildSedan(colorHex) {
    const group = new THREE.Group();
    const paintMat = makePaintMaterial(colorHex);
    const tailMat = createTailLampMat();
    const turnLMat = createTurnLampMat();
    const turnRMat = createTurnLampMat();

    const lower = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.56, 4.55), paintMat);
    lower.position.y = 0.52;
    if (isRealistic) lower.castShadow = true;
    group.add(lower);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.52, 2.35), sharedMats.glass);
    cabin.position.set(0, 1.02, -0.18);
    group.add(cabin);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.07, 1.55), paintMat);
    roof.position.set(0, 1.29, -0.22);
    group.add(roof);

    // 4바퀴
    const wheelMeshes = [];
    for (const [wx, wz] of [[0.84, 1.38], [-0.84, 1.38], [0.84, -1.36], [-0.84, -1.36]]) {
      const w = new THREE.Mesh(geos.wheel, sharedMats.tire);
      w.position.set(wx, 0.33, wz);
      group.add(w);
      wheelMeshes.push(w);
    }

    // 헤드라이트 / 테일램프 / 턴시그널
    for (const side of [1, -1]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.09, 0.06), sharedMats.headlight);
      hl.position.set(side * 0.64, 0.62, 2.27);
      group.add(hl);

      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.09, 0.06), tailMat);
      tl.position.set(side * 0.62, 0.68, -2.27);
      group.add(tl);

      const ts = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.07, 0.07),
        side > 0 ? turnLMat : turnRMat
      );
      ts.position.set(side * 0.82, 0.68, -2.26);
      group.add(ts);
    }

    return { group, paintMat, tailMat, turnLMat, turnRMat, wheelMeshes, length: 4.55, width: 1.84 };
  }

  function buildSUV(colorHex) {
    const group = new THREE.Group();
    const paintMat = makePaintMaterial(colorHex);
    const tailMat = createTailLampMat();
    const turnLMat = createTurnLampMat();
    const turnRMat = createTurnLampMat();

    const lower = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.72, 4.7), paintMat);
    lower.position.y = 0.64;
    if (isRealistic) lower.castShadow = true;
    group.add(lower);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.64, 2.85), sharedMats.glass);
    cabin.position.set(0, 1.28, -0.45);
    group.add(cabin);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.08, 2.3), paintMat);
    roof.position.set(0, 1.62, -0.55);
    group.add(roof);

    const wheelMeshes = [];
    for (const [wx, wz] of [[0.88, 1.42], [-0.88, 1.42], [0.88, -1.42], [-0.88, -1.42]]) {
      const w = new THREE.Mesh(geos.wheel, sharedMats.tire);
      w.scale.set(1.05, 1.12, 1.12);
      w.position.set(wx, 0.37, wz);
      group.add(w);
      wheelMeshes.push(w);
    }

    for (const side of [1, -1]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.06), sharedMats.headlight);
      hl.position.set(side * 0.68, 0.76, 2.35);
      group.add(hl);

      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.11, 0.06), tailMat);
      tl.position.set(side * 0.66, 0.88, -2.35);
      group.add(tl);

      const ts = new THREE.Mesh(
        new THREE.BoxGeometry(0.15, 0.08, 0.07),
        side > 0 ? turnLMat : turnRMat
      );
      ts.position.set(side * 0.85, 0.88, -2.34);
      group.add(ts);
    }

    return { group, paintMat, tailMat, turnLMat, turnRMat, wheelMeshes, length: 4.7, width: 1.9 };
  }

  function buildTruck(colorHex) {
    const group = new THREE.Group();
    const paintMat = makePaintMaterial(colorHex);
    const tailMat = createTailLampMat();
    const turnLMat = createTurnLampMat();
    const turnRMat = createTurnLampMat();

    // 캡
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.26, 2.05, 1.95), paintMat);
    cab.position.set(0, 1.38, 2.45);
    if (isRealistic) cab.castShadow = true;
    group.add(cab);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.78, 0.08), sharedMats.glass);
    windshield.position.set(0, 1.76, 3.41);
    group.add(windshield);

    // 화물 박스
    const cargo = new THREE.Mesh(new THREE.BoxGeometry(2.38, 2.45, 5.2), sharedMats.cargoWhite);
    cargo.position.set(0, 1.78, -1.25);
    if (isRealistic) cargo.castShadow = true;
    group.add(cargo);

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.35, 7.1), sharedMats.tire);
    chassis.position.set(0, 0.52, -0.3);
    group.add(chassis);

    const wheelMeshes = [];
    for (const [wx, wz] of [[1.02, 2.4], [-1.02, 2.4], [1.02, -1.8], [-1.02, -1.8], [1.02, -2.9], [-1.02, -2.9]]) {
      const w = new THREE.Mesh(geos.wheel, sharedMats.tire);
      w.scale.set(1.25, 1.35, 1.35);
      w.position.set(wx, 0.44, wz);
      group.add(w);
      wheelMeshes.push(w);
    }

    for (const side of [1, -1]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.08), sharedMats.headlight);
      hl.position.set(side * 0.82, 0.82, 3.43);
      group.add(hl);

      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.08), tailMat);
      tl.position.set(side * 0.82, 0.78, -3.85);
      group.add(tl);

      const ts = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.14, 0.08),
        side > 0 ? turnLMat : turnRMat
      );
      ts.position.set(side * 1.04, 0.78, -3.85);
      group.add(ts);
    }

    return { group, paintMat, tailMat, turnLMat, turnRMat, wheelMeshes, length: 7.3, width: 2.38 };
  }

  function buildMotorcycle(colorHex) {
    const group = new THREE.Group();
    const paintMat = makePaintMaterial(colorHex);
    const tailMat = createTailLampMat();
    const turnLMat = createTurnLampMat();
    const turnRMat = createTurnLampMat();

    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.45, 1.55), paintMat);
    frame.position.set(0, 0.62, 0);
    group.add(frame);

    const riderTorso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.34), sharedMats.pedBody);
    riderTorso.position.set(0, 1.08, -0.05);
    riderTorso.rotation.x = 0.25;
    group.add(riderTorso);

    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 10), sharedMats.cargoWhite);
    helmet.position.set(0, 1.48, 0.06);
    group.add(helmet);

    const wheelMeshes = [];
    for (const wz of [0.68, -0.68]) {
      const w = new THREE.Mesh(geos.motoWheel, sharedMats.tire);
      w.position.set(0, 0.3, wz);
      group.add(w);
      wheelMeshes.push(w);
    }

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.06), tailMat);
    tl.position.set(0, 0.72, -0.82);
    group.add(tl);

    return { group, paintMat, tailMat, turnLMat, turnRMat, wheelMeshes, length: 2.0, width: 0.75 };
  }

  function buildPedestrian() {
    const group = new THREE.Group();
    const torso = new THREE.Mesh(geos.pedTorso, sharedMats.pedBody);
    torso.position.y = 1.02;
    if (isRealistic) torso.castShadow = true;
    group.add(torso);

    const head = new THREE.Mesh(geos.pedHead, sharedMats.pedHead);
    head.position.y = 1.48;
    group.add(head);

    const legL = new THREE.Mesh(geos.pedLeg, sharedMats.tire);
    legL.position.set(0.09, 0.36, 0);
    const legR = new THREE.Mesh(geos.pedLeg, sharedMats.tire);
    legR.position.set(-0.09, 0.36, 0);
    group.add(legL, legR);

    return { group, legL, legR, wheelMeshes: [], length: 0.65, width: 0.65 };
  }

  function buildCone() {
    const group = new THREE.Group();
    const base = new THREE.Mesh(geos.coneBase, sharedMats.tire);
    base.position.y = 0.025;
    const cone = new THREE.Mesh(geos.cone, sharedMats.coneOrange);
    cone.position.y = 0.38;
    const stripe = new THREE.Mesh(geos.coneStripe, sharedMats.coneWhite);
    stripe.position.y = 0.44;
    group.add(base, cone, stripe);
    return { group, wheelMeshes: [], length: 0.5, width: 0.5 };
  }

  /**
   * 성능/인식 모드용 타겟 링 및 바운딩 마커 생성
   */
  function attachPerceptionRing(entity, kind) {
    const isHazard = kind === 'pedestrian' || kind === 'cone';
    const w = entity.width * 1.15;
    const l = entity.length * 1.06;
    const ringGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(w, 0.08, l));
    const ringMat = new THREE.LineBasicMaterial({
      color: isHazard ? 0xf59e0b : 0x38bdf8,
      transparent: true,
      opacity: 0.82,
    });
    const ring = new THREE.LineSegments(ringGeo, ringMat);
    ring.position.y = 0.06;
    entity.group.add(ring);
    entity.perceptionRing = ring;
    entity.perceptionRingMat = ringMat;
  }

  const instances = new Map();

  function getOrCreate(actor) {
    let entry = instances.get(actor.id);
    if (entry) return entry;

    let built;
    const defaultColors = {
      sedan: isRealistic ? 0x64748b : 0x475569,
      suv: isRealistic ? 0x2c3644 : 0x3b495e,
      truck: isRealistic ? 0x3a4a5e : 0x4b5d75,
      motorcycle: 0xd946ef,
    };
    const colorHex = actor.color ?? defaultColors[actor.kind] ?? 0x64748b;

    if (actor.kind === 'sedan') built = buildSedan(colorHex);
    else if (actor.kind === 'suv') built = buildSUV(colorHex);
    else if (actor.kind === 'truck') built = buildTruck(colorHex);
    else if (actor.kind === 'motorcycle') built = buildMotorcycle(colorHex);
    else if (actor.kind === 'pedestrian') built = buildPedestrian();
    else built = buildCone();

    if (!isRealistic) {
      attachPerceptionRing(built, actor.kind);
    }

    entry = { kind: actor.kind, ...built };
    instances.set(actor.id, entry);
    return entry;
  }

  return {
    sync(parentGroup, actors, leadId, timeSec, dt) {
      const activeIds = new Set();

      for (const actor of actors) {
        activeIds.add(actor.id);
        const entry = getOrCreate(actor);
        if (entry.group.parent !== parentGroup) {
          parentGroup.add(entry.group);
        }

        entry.group.position.set(actor.x, 0, actor.z);
        entry.group.rotation.y = actor.yaw || 0;

        // 바퀴 회전
        if (entry.wheelMeshes?.length && actor.speedMs) {
          const dRot = (actor.speedMs * dt) / 0.34;
          for (const w of entry.wheelMeshes) {
            w.rotation.x += dRot;
          }
        }

        // 보행자 걷기 애니메이션
        if (actor.kind === 'pedestrian' && entry.legL && entry.legR) {
          const swing = Math.sin(timeSec * 7.2 + actor.id.length) * 0.42;
          entry.legL.rotation.x = swing;
          entry.legR.rotation.x = -swing;
        }

        // 브레이크등 / 방향지시등 갱신
        if (entry.tailMat) {
          entry.tailMat.emissiveIntensity = actor.isBraking ? (isRealistic ? 4.2 : 3.2) : 1.05;
        }
        const blink = Math.sin(timeSec * Math.PI * 3.1) > 0;
        if (entry.turnLMat) {
          entry.turnLMat.emissiveIntensity = actor.turnSignal === 'left' && blink ? 3.2 : 0.0;
        }
        if (entry.turnRMat) {
          entry.turnRMat.emissiveIntensity = actor.turnSignal === 'right' && blink ? 3.2 : 0.0;
        }

        // 성능/인식 모드: 역할에 따른 고대비 박스 엣지 컬러 분별
        if (!isRealistic && entry.perceptionRingMat) {
          const isLead = actor.id === leadId;
          if (actor.isAlert) {
            entry.perceptionRingMat.color.setHex(0xff3b3b);
          } else if (isLead) {
            entry.perceptionRingMat.color.setHex(actor.isBraking ? 0xf97316 : 0x00e5ff);
          } else if (actor.isBsdThreat) {
            entry.perceptionRingMat.color.setHex(0xff6b35);
          } else if (actor.kind === 'truck') {
            entry.perceptionRingMat.color.setHex(0xa855f7);
          } else if (actor.kind === 'motorcycle') {
            entry.perceptionRingMat.color.setHex(0xf43f5e);
          } else if (actor.kind === 'pedestrian' || actor.kind === 'cone') {
            entry.perceptionRingMat.color.setHex(0xfacc15);
          } else {
            entry.perceptionRingMat.color.setHex(0x64748b);
          }
        }
      }

      // 비활성 객체 숨김/제거
      for (const [id, entry] of instances.entries()) {
        if (!activeIds.has(id) && entry.group.parent === parentGroup) {
          parentGroup.remove(entry.group);
        }
      }
    },
  };
}
