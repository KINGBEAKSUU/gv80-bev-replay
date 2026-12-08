import { GV80_COLORS } from './models/gv80Model.js';
import { createSimulationEngine, SCENARIOS } from './sim/simulationEngine.js';
import { RealisticBirdView } from './renderers/RealisticBirdView.js';
import { PerformanceBirdView } from './renderers/PerformanceBirdView.js';

export function bootBirdViewApp({ defaultMode = null } = {}) {
  const params = new URLSearchParams(window.location.search);
  let activeMode =
    defaultMode ||
    (params.get('mode') === 'performance' ? 'performance' : 'realistic');
  let activeColor = 'savileSilver';
  let activeCamera = 'fsd';

  const viewport = document.getElementById('viewport');
  const sim = createSimulationEngine();

  let viewer = null;

  function mountViewer(mode) {
    if (viewer) {
      viewer.dispose();
      viewer = null;
    }
    activeMode = mode;
    viewer =
      mode === 'performance'
        ? new PerformanceBirdView(viewport, { colorKey: activeColor })
        : new RealisticBirdView(viewport, { colorKey: activeColor });
    viewer.setCameraMode(activeCamera);

    // 모드 버튼 상태 동기화
    document.querySelectorAll('.mode-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    const modeLabel = document.getElementById('perfModeLabel');
    if (modeLabel) {
      modeLabel.textContent = mode === 'performance' ? '성능·인식 모드' : '사실적 PBR 모드';
    }
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('mode', mode);
    window.history.replaceState({}, '', nextUrl);
  }

  // UI 요소 참조
  const elSpeed = document.getElementById('hudSpeed');
  const elMaxSpeed = document.getElementById('hudMaxSpeed');
  const elSteerSvg = document.getElementById('hudSteerSvg');
  const elSteerText = document.getElementById('hudSteerDeg');
  const elHdaBadge = document.getElementById('hudHdaBadge');
  const elTurnL = document.getElementById('hudTurnL');
  const elTurnR = document.getElementById('hudTurnR');
  const elLeadDist = document.getElementById('hudLeadDist');
  const elLeadRel = document.getElementById('hudLeadRel');
  const elBsdL = document.getElementById('hudBsdL');
  const elBsdR = document.getElementById('hudBsdR');
  const elFcw = document.getElementById('hudFcw');

  const elFps = document.getElementById('perfFps');
  const elFrameMs = document.getElementById('perfMs');
  const elDraws = document.getElementById('perfDraws');
  const elTris = document.getElementById('perfTris');

  const manualBar = document.getElementById('manualBar');
  const speedSlider = document.getElementById('manualSpeedSlider');
  const steerSlider = document.getElementById('manualSteerSlider');

  // 모드 전환 버튼
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.mode !== activeMode) {
        mountViewer(btn.dataset.mode);
      }
    });
  });

  // 시나리오 버튼
  document.querySelectorAll('[data-scenario]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.scenario;
      sim.setScenario(id);
      document.querySelectorAll('[data-scenario]').forEach((b) => {
        b.classList.toggle('active', b.dataset.scenario === id);
      });
      manualBar.classList.toggle('visible', id === 'manual');
      speedSlider.value = Math.round(sim.state.speedKmh);
      steerSlider.value = 0;
    });
  });

  // 카메라 프리셋 버튼
  document.querySelectorAll('[data-camera]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeCamera = btn.dataset.camera;
      viewer?.setCameraMode(activeCamera);
      document.querySelectorAll('[data-camera]').forEach((b) => {
        b.classList.toggle('active', b.dataset.camera === activeCamera);
      });
    });
  });

  // GV80 외장 컬러 스와치 생성
  const swatchContainer = document.getElementById('colorSwatches');
  Object.entries(GV80_COLORS).forEach(([key, info]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `color-swatch ${key === activeColor ? 'active' : ''}`;
    btn.title = info.name;
    btn.style.backgroundColor = `#${info.hex.toString(16).padStart(6, '0')}`;
    btn.addEventListener('click', () => {
      activeColor = key;
      viewer?.setColor(key);
      swatchContainer.querySelectorAll('.color-swatch').forEach((el) => el.classList.remove('active'));
      btn.classList.add('active');
    });
    swatchContainer.appendChild(btn);
  });

  // 차선 변경 버튼
  document.getElementById('btnLaneLeft')?.addEventListener('click', () => {
    sim.triggerLaneChange('left');
  });
  document.getElementById('btnLaneRight')?.addEventListener('click', () => {
    sim.triggerLaneChange('right');
  });

  // 수동 슬라이더
  speedSlider?.addEventListener('input', (e) => {
    sim.manualInput.manualSpeedSlider = Number(e.target.value);
  });
  steerSlider?.addEventListener('input', (e) => {
    sim.manualInput.manualSteerSlider = Number(e.target.value);
  });
  document.getElementById('btnToggleHda')?.addEventListener('click', () => {
    sim.state.hdaActive = !sim.state.hdaActive;
  });

  // 키보드 제어 (수동 모드 및 공용 단축키)
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'w' || e.key === 'ArrowUp') {
      sim.manualInput.manualSpeedSlider = null;
      sim.manualInput.throttle = true;
    } else if (k === 's' || e.key === 'ArrowDown' || e.key === ' ') {
      sim.manualInput.manualSpeedSlider = null;
      sim.manualInput.brake = true;
    } else if (k === 'a' || e.key === 'ArrowLeft') {
      if (sim.state.scenarioId === 'manual') sim.manualInput.steerLeft = true;
      else sim.triggerLaneChange('left');
    } else if (k === 'd' || e.key === 'ArrowRight') {
      if (sim.state.scenarioId === 'manual') sim.manualInput.steerRight = true;
      else sim.triggerLaneChange('right');
    } else if (k === 'q') {
      sim.triggerLaneChange('left');
    } else if (k === 'e') {
      sim.triggerLaneChange('right');
    } else if (k === '1') {
      mountViewer('realistic');
    } else if (k === '2') {
      mountViewer('performance');
    }
  });

  window.addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'w' || e.key === 'ArrowUp') sim.manualInput.throttle = false;
    else if (k === 's' || e.key === 'ArrowDown' || e.key === ' ') sim.manualInput.brake = false;
    else if (k === 'a' || e.key === 'ArrowLeft') sim.manualInput.steerLeft = false;
    else if (k === 'd' || e.key === 'ArrowRight') sim.manualInput.steerRight = false;
  });

  window.addEventListener('resize', () => {
    viewer?.resize(viewport.clientWidth, viewport.clientHeight);
  });

  // 초기 마운트
  mountViewer(activeMode);

  // 메인 렌더 루프
  let lastTime = performance.now();
  let fpsAccum = 0;
  let fpsFrames = 0;
  let lastHudPerfUpdate = lastTime;

  function frame(now) {
    const dt = (now - lastTime) / 1000;
    lastTime = now;

    const simState = sim.step(dt);
    const renderStats = viewer.render(simState, dt);

    // HUD 업데이트
    elSpeed.textContent = Math.round(simState.speedKmh);
    elMaxSpeed.textContent = SCENARIOS[simState.scenarioId].targetSpeedKmh;
    elSteerSvg.style.transform = `rotate(${-simState.steerDeg * 4.5}deg)`;
    elSteerText.textContent = `${simState.steerDeg >= 0 ? '+' : ''}${simState.steerDeg.toFixed(1)}°`;

    elHdaBadge.textContent = simState.hdaActive ? 'HDA2 활성' : '수동 제어';
    elHdaBadge.classList.toggle('manual', !simState.hdaActive);

    const blinkOn = Math.sin(simState.timeSec * Math.PI * 3.1) > 0;
    elTurnL.classList.toggle('blink', simState.turnSignal === 'left' && blinkOn);
    elTurnR.classList.toggle('blink', simState.turnSignal === 'right' && blinkOn);

    if (simState.leadInfo) {
      elLeadDist.textContent = `${simState.leadInfo.dRel.toFixed(1)} m`;
      const vRel = Math.round(simState.leadInfo.vRelKmh);
      elLeadRel.textContent = `${vRel > 0 ? '+' : ''}${vRel} km/h`;
    } else {
      elLeadDist.textContent = '-- m';
      elLeadRel.textContent = '전방 여유';
    }

    elBsdL.classList.toggle('alert', simState.bsdLeft);
    elBsdR.classList.toggle('alert', simState.bsdRight);
    elFcw.classList.toggle('visible', simState.fcwAlert);

    // FPS / 성능 메트릭 집계 (0.4초 주기)
    fpsAccum += dt;
    fpsFrames += 1;
    if (now - lastHudPerfUpdate > 400) {
      const fps = Math.round(fpsFrames / Math.max(0.001, fpsAccum));
      const ms = (fpsAccum / Math.max(1, fpsFrames)) * 1000;
      elFps.textContent = `${fps}`;
      elFrameMs.textContent = `${ms.toFixed(1)} ms`;
      elDraws.textContent = `${renderStats.drawCalls}`;
      elTris.textContent = `${(renderStats.triangles / 1000).toFixed(1)}k`;
      fpsAccum = 0;
      fpsFrames = 0;
      lastHudPerfUpdate = now;
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}
