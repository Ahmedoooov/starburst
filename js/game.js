/**
 * Starburst — Main HTML5 Canvas game engine.
 * Features:
 * - Continuous speed & hazard escalation across 9 levels + endless overdrive
 * - Screen-roaming score multiplier (1.0x -> 4.0x) rewarding active wide travel
 * - All 5 classic power-ups: Shield (S), Gravity (G), Minimize (M), Time Warp (T), Life Up (1)
 * - Tail life orbs, glass-shard shatter particles, localStorage high-score & level unlocks
 */
(() => {
  const Audio = window.SinuousAudio;
  const canvas = document.getElementById('gameCanvas');
  const stageWrap = document.getElementById('stageWrap');
  const ctx = canvas.getContext('2d');

  // 9 classic progression tiers + endless speed escalation beyond level 9
  const LEVELS = [
    { factor: 1.2, duration: 95, multiplier: 0.55 },
    { factor: 1.45, duration: 180, multiplier: 0.65 },
    { factor: 1.7, duration: 270, multiplier: 0.78 },
    { factor: 1.98, duration: 380, multiplier: 0.92 },
    { factor: 2.28, duration: 500, multiplier: 1.1 },
    { factor: 2.65, duration: 640, multiplier: 1.3 },
    { factor: 3.1, duration: 820, multiplier: 1.55 },
    { factor: 3.65, duration: 1050, multiplier: 1.85 },
    { factor: 4.35, duration: 1350, multiplier: 2.2 }
  ];

  const POWERUP_POOL = ['shield', 'shield', 'life', 'gravity', 'gravity', 'timewarp', 'minimize'];
  const BASE_VELOCITY = { x: -1.35, y: 1.02 };

  function safeGet(key, fallback) {
    try {
      const v = window.localStorage.getItem(key);
      return v !== null ? v : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function safeSet(key, val) {
    try {
      window.localStorage.setItem(key, String(val));
    } catch (_) {}
  }

  let W = 960;
  let H = 600;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  let bgStars = [];
  function buildStars() {
    bgStars = [];
    const count = Math.max(70, Math.min(160, Math.floor((W * H) / 7000)));
    for (let i = 0; i < count; i++) {
      bgStars.push({
        x: Math.random() * W,
        y: Math.random() * H,
        r: 0.6 + Math.random() * 1.45,
        speed: 0.14 + Math.random() * 0.48,
        alpha: 0.2 + Math.random() * 0.58
      });
    }
  }

  function resizeCanvas() {
    const rect = stageWrap.getBoundingClientRect();
    const nextW = Math.max(300, Math.floor(rect.width || window.innerWidth));
    const nextH = Math.max(320, Math.floor(rect.height || (window.innerHeight - 48)));
    if (nextW === W && nextH === H && canvas.width === W * dpr) return;
    W = nextW;
    H = nextH;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    buildStars();
  }
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => resizeCanvas()).observe(stageWrap);
  }

  // Persistent progression (reset old inflated best score under new scoring system)
  try {
    window.localStorage.removeItem('sinuous.bestScore');
  } catch (_) {}
  let unlockedLevels = Math.max(1, Math.min(9, Number(safeGet('sinuous.unlockedLevels', '1')) || 1));
  let selectedLevel = Math.max(1, Math.min(unlockedLevels, Number(safeGet('sinuous.selectedLevel', '1')) || 1));
  let bestScore = Math.max(0, Number(safeGet('starburst.bestScore.v2', '0')) || 0);

  // Runtime state
  let playing = false;
  let paused = false;
  let level = 1;
  let score = 0;
  let survivalMs = 0;
  let passedEnemies = 0;
  let smashedCount = 0;
  let lastFrameTime = performance.now();
  let lastRunSummary = null;
  let levelBanner = { text: '', progress: 0, target: 0 };

  const pointer = { x: W * 0.42, y: H * 0.55 };
  const player = {
    x: W * 0.42,
    y: H * 0.55,
    size: 9,
    trail: [],
    roamHistory: [],
    roamMult: 1.0,
    lives: 2, // 2 tail life orbs + core dot (max 3 tail orbs)
    flicker: 0,
    shield: 0,
    gravityWarped: false,
    gravityFactor: 0,
    timeWarped: false,
    timeFactor: 0,
    sizeWarped: false,
    sizeFactor: 0
  };

  let enemies = [];
  let powerups = [];
  let particles = [];
  let popups = [];

  function dist(ax, ay, bx, by) {
    const dx = ax - bx;
    const dy = ay - by;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function spawnAtEdge(item) {
    if (Math.random() > 0.5) {
      item.x = Math.random() * W;
      item.y = -24;
    } else {
      item.x = W + 24;
      item.y = -0.15 * H + Math.random() * H * 1.15;
    }
    return item;
  }

  function createEnemy() {
    const sz = 6.5 + Math.random() * 4.5;
    return spawnAtEdge({
      x: 0,
      y: 0,
      ox: 0,
      oy: 0,
      originalSize: sz,
      size: sz,
      force: 1.0 + Math.random() * 0.45
    });
  }

  function createPowerUp() {
    const type = POWERUP_POOL[Math.floor(Math.random() * POWERUP_POOL.length)];
    return spawnAtEdge({
      type,
      x: 0,
      y: 0,
      size: 24,
      force: 0.78 + Math.random() * 0.34
    });
  }

  function createGlassShards(x, y, color, count = 14, spread = 5.5) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spd = 1.2 + Math.random() * spread;
      particles.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd,
        size: 1.5 + Math.random() * 2.5,
        alpha: 1,
        color: i % 3 === 0 ? '#ffffff' : color,
        rot: Math.random() * Math.PI
      });
    }
  }

  function addPopup(text, x, y, force = 1, color = '#ffffff') {
    popups.push({ text, x, y, alpha: 1, force, color });
  }

  // Compute current speed factor & score multiplier (scales smoothly through L1-L9 + endless overdrive!)
  function getDifficulty() {
    const idx = Math.min(level - 1, LEVELS.length - 1);
    const cur = LEVELS[idx];
    const next = LEVELS[idx + 1];

    // Continuous elapsed-time pressure boost so the game always gets subtly faster the longer you survive
    const timeSeconds = survivalMs / 1000;
    const timeRamp = playing ? Math.min(2.2, timeSeconds * 0.0085) : 0;

    let factor = cur.factor;
    if (next && playing) {
      factor += Math.min(1, passedEnemies / cur.duration) * (next.factor - cur.factor);
    } else if (level > LEVELS.length && playing) {
      const extraLevels = level - LEVELS.length;
      factor += extraLevels * 0.48 + Math.min(1, passedEnemies / 1400) * 0.48;
    }

    factor += timeRamp;
    const multiplier = cur.multiplier + (level > LEVELS.length ? (level - LEVELS.length) * 0.35 : 0);
    const duration = level > LEVELS.length ? 1400 : cur.duration;

    return { factor, multiplier, duration };
  }

  function activatePowerUp(type, px, py) {
    if (type === 'shield') {
      player.shield = 340; // ~5.6s
      Audio.setState('shield');
      addPopup('SHIELD!', px, py - 8, 0.8, '#00ffcc');
    } else if (type === 'life') {
      if (player.lives < 3) {
        player.lives++;
        addPopup('LIFE UP!', px, py - 8, 0.8, '#00ff99');
      } else {
        score += 8;
        addPopup('+8', px, py - 8, 0.8, '#00ff99');
      }
    } else if (type === 'gravity') {
      player.gravityWarped = true;
      addPopup('GRAVITY FIELD', px, py - 8, 0.8, '#66b2ff');
    } else if (type === 'timewarp') {
      player.timeWarped = true;
      addPopup('TIME WARP', px, py - 8, 0.8, '#b899ff');
    } else if (type === 'minimize') {
      player.sizeWarped = true;
      addPopup('MINIMIZE', px, py - 8, 0.8, '#ffe666');
    }

    Audio.playPowerUp(type);

    if (type !== 'life') {
      score += 4;
      addPopup('+4', px, py + 8, 0.9, '#b8fff3');
    }

    // Classic shockwave clear: shatters nearby red stars within 108px (+2 small bonus each)
    let shockCleared = false;
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (dist(e.x, e.y, px, py) < 108) {
        createGlassShards(e.x, e.y, '#ff5566', 12, 4.8);
        score += 2;
        smashedCount++;
        addPopup('+2', e.x, e.y, e.force, '#ffd6dc');
        enemies.splice(i, 1);
        shockCleared = true;
      }
    }
    if (shockCleared) Audio.playHeavyGlassBurst(false);
  }

  function startGame() {
    Audio.setState('calm');
    playing = true;
    paused = false;
    level = selectedLevel;
    score = 0;
    survivalMs = 0;
    passedEnemies = 0;
    smashedCount = 0;
    enemies = [];
    powerups = [];
    particles = [];
    popups = [];

    player.x = Math.min(Math.max(pointer.x, 40), W - 40);
    player.y = Math.min(Math.max(pointer.y, 40), H - 40);
    player.trail = [];
    player.roamHistory = [];
    player.roamMult = 1.0;
    player.lives = 2;
    player.flicker = 0;
    player.shield = 0;
    player.gravityWarped = false;
    player.gravityFactor = 0;
    player.timeWarped = false;
    player.timeFactor = 0;
    player.sizeWarped = false;
    player.sizeFactor = 0;

    levelBanner = { text: 'LEVEL ' + level, progress: 0, target: 1 };
    canvas.classList.add('playing');
    document.getElementById('overlay').classList.add('hidden');
    document.getElementById('pauseOverlay').classList.add('hidden');
    document.getElementById('audioDrawer').classList.add('hidden');
    document.getElementById('pauseBtn').disabled = false;
    lastFrameTime = performance.now();
    updateHud();
  }

  function setPaused(nextPaused) {
    if (!playing) return;
    paused = nextPaused;
    const pauseEl = document.getElementById('pauseOverlay');
    const pauseBtn = document.getElementById('pauseBtn');
    if (paused) {
      pauseEl.classList.remove('hidden');
      canvas.classList.remove('playing');
      pauseBtn.textContent = '▶ Resume';
      Audio.setState('menu');
    } else {
      pauseEl.classList.add('hidden');
      canvas.classList.add('playing');
      pauseBtn.textContent = '❚❚ Pause';
      lastFrameTime = performance.now();
      Audio.setState(player.shield > 0 ? 'shield' : 'calm');
    }
  }

  function endGame() {
    playing = false;
    paused = false;
    canvas.classList.remove('playing');
    document.getElementById('pauseBtn').disabled = true;
    document.getElementById('pauseBtn').textContent = '❚❚ Pause';
    document.getElementById('pauseOverlay').classList.add('hidden');

    createGlassShards(player.x, player.y, '#8ff1ff', 30, 7.2);
    Audio.playGameOver();
    Audio.setState('menu');

    const finalSc = Math.round(score);
    const isNewBest = finalSc > bestScore && finalSc > 0;
    if (isNewBest) {
      bestScore = finalSc;
      safeSet('starburst.bestScore.v2', bestScore);
    }

    const timeStr = (survivalMs / 1000).toFixed(1) + 's';
    lastRunSummary = { score: finalSc, level, timeStr, smashed: smashedCount };

    document.getElementById('overlayTitle').textContent = 'GAME OVER';
    document.getElementById('overlaySubtitle').textContent = 'Fly faster and cover the whole screen to push your score higher!';
    document.getElementById('newBestBanner').classList.toggle('hidden', !isNewBest);
    document.getElementById('finalScore').textContent = finalSc.toLocaleString();
    document.getElementById('finalLevel').textContent = level;
    document.getElementById('finalTime').textContent = timeStr;
    document.getElementById('finalSmashed').textContent = smashedCount;
    document.getElementById('gameOverStats').classList.remove('hidden');
    document.getElementById('shareBtn').classList.remove('hidden');
    document.getElementById('shareBtn').textContent = 'Copy Score to Share';
    document.getElementById('startBtn').textContent = 'PLAY AGAIN';
    document.getElementById('overlay').classList.remove('hidden');

    renderLevelButtons();
    updateHud();
  }

  function updateHud() {
    document.getElementById('hudLevel').textContent = level;
    document.getElementById('hudScore').textContent = Math.round(score).toLocaleString();
    const rm = playing ? (player.roamMult || 1.0) : 1.0;
    const roamEl = document.getElementById('hudRoam');
    roamEl.textContent = rm.toFixed(1) + 'x';
    roamEl.style.color = rm >= 2.6 ? '#00ffcc' : rm >= 1.7 ? '#8ff1ff' : '#8ea5be';

    document.getElementById('hudBest').textContent = bestScore.toLocaleString();
    document.getElementById('hudTime').textContent = (survivalMs / 1000).toFixed(1) + 's';
    document.getElementById('hudLives').textContent = '●'.repeat(player.lives + (playing ? 1 : 0)) || '—';

    const active = [];
    if (player.shield > 0) active.push(`SHIELD ${(player.shield / 60).toFixed(1)}s`);
    if (player.gravityFactor > 0.08) active.push('GRAVITY');
    if (player.sizeFactor > 0.08) active.push('MINI DOTS');
    if (player.timeFactor > 0.08) active.push('TIME WARP');
    document.getElementById('activeBoostPill').textContent = active.join(' · ');
  }

  function renderLevelButtons() {
    const container = document.getElementById('levelButtons');
    container.innerHTML = '';
    for (let i = 1; i <= 9; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = String(i);
      btn.className = 'lvl-btn' + (i === selectedLevel ? ' selected' : '');
      const locked = i > unlockedLevels;
      btn.disabled = locked;
      btn.title = locked ? `Reach Level ${i} to unlock` : `Start at Level ${i}`;
      btn.addEventListener('click', () => {
        if (locked) return;
        selectedLevel = i;
        safeSet('sinuous.selectedLevel', selectedLevel);
        renderLevelButtons();
      });
      container.appendChild(btn);
    }
    const hint = document.getElementById('unlockedHint');
    hint.textContent = unlockedLevels >= 9
      ? 'All 9 levels unlocked!'
      : `${unlockedLevels}/9 unlocked`;
  }

  // Input handlers
  function setPointer(cx, cy, isTouch) {
    const rect = canvas.getBoundingClientRect();
    let nx = cx - rect.left;
    let ny = cy - rect.top;
    if (isTouch) {
      nx -= 34;
      ny -= 32;
    }
    pointer.x = Math.min(Math.max(nx, 10), W - 10);
    pointer.y = Math.min(Math.max(ny, 10), H - 10);
  }

  canvas.addEventListener('mousemove', (e) => setPointer(e.clientX, e.clientY, false));
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      e.preventDefault();
      setPointer(e.touches[0].clientX, e.touches[0].clientY, true);
    }
  }, { passive: false });
  canvas.addEventListener('touchmove', (e) => {
    if (e.touches.length === 1) {
      e.preventDefault();
      setPointer(e.touches[0].clientX, e.touches[0].clientY, true);
    }
  }, { passive: false });

  // Main 60fps-normalized loop
  function loop(now) {
    const dtMs = Math.min(40, Math.max(4, now - lastFrameTime));
    lastFrameTime = now;
    const dt = paused ? 0 : dtMs / 16.6667;

    if (playing && !paused) {
      survivalMs += dtMs;
    }

    // Cosmic dark backdrop (subtle indigo tint during Time Warp)
    ctx.fillStyle = player.timeFactor > 0.05 ? '#0b0818' : '#070911';
    ctx.fillRect(0, 0, W, H);

    const { factor, duration: levelDuration } = getDifficulty();
    const vx = BASE_VELOCITY.x * factor * (1 - player.timeFactor);
    const vy = BASE_VELOCITY.y * factor * (1 - player.timeFactor);

    // Ambient parallax starfield
    for (let i = 0; i < bgStars.length; i++) {
      const s = bgStars[i];
      if (!paused) {
        s.x += vx * s.speed * 0.45 * dt;
        s.y += vy * s.speed * 0.45 * dt;
        if (s.x < 0) s.x += W;
        if (s.y > H) s.y -= H;
      }
      ctx.fillStyle = `rgba(195, 225, 255, ${s.alpha})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    const isFlickerDim = Math.floor(player.flicker) % 6 < 3 && player.flicker > 0;

    if (playing) {
      if (!paused) {
        const prevX = player.x;
        const prevY = player.y;
        const follow = 1 - Math.pow(0.75, dt);
        player.x += (pointer.x - player.x) * follow;
        player.y += (pointer.y - player.y) * follow;

        // Reworked movement-first scoring (resolution- and refresh-rate-independent):
        // - Rewards flying fast AND covering wide stretches of the screen over a 2.4s window.
        // - Standing still, creeping slowly, or small left-right dodges earns very little.
        // - Target: ~600-800 on a strong active run, breaking 1,000 only on epic runs.
        const stepDist = dist(player.x, player.y, prevX, prevY);
        const arenaDiag = Math.max(300, Math.hypot(W, H));
        const dtSec = dtMs / 1000;
        const normSpeed = (stepDist / arenaDiag) / Math.max(dtSec, 0.004);

        player.roamHistory.push({ x: player.x, y: player.y, t: survivalMs });
        while (player.roamHistory.length > 1 && survivalMs - player.roamHistory[0].t > 2400) {
          player.roamHistory.shift();
        }

        let minX = player.x, maxX = player.x, minY = player.y, maxY = player.y;
        for (let i = 0; i < player.roamHistory.length; i++) {
          const h = player.roamHistory[i];
          if (h.x < minX) minX = h.x;
          if (h.x > maxX) maxX = h.x;
          if (h.y < minY) minY = h.y;
          if (h.y > maxY) maxY = h.y;
        }
        const spanRatio = Math.hypot(maxX - minX, maxY - minY) / arenaDiag;

        // Deadzone under 15% of screen diagonal blocks camping & small-box jittering
        const spreadNorm = Math.max(0, Math.min(1, (spanRatio - 0.15) / 0.53));
        const speedNorm = Math.max(0, Math.min(1, (normSpeed - 0.07) / 0.56));
        const speedCurve = Math.pow(speedNorm, 0.62);

        const targetRoam = 1.0 + 3.0 * spreadNorm * (0.2 + 0.8 * speedCurve);
        player.roamMult += (targetRoam - player.roamMult) * (1 - Math.pow(0.94, dt));

        // Gentle level bonus (L1=1.00, L5=1.16, L9=1.32)
        const levelBonus = 1 + (level - 1) * 0.04;
        const baseTrickle = 0.22;
        const localDodgeTick = 0.28 * speedNorm * (1 - spreadNorm);
        const roamRate = 7.9 * spreadNorm * speedCurve;
        score += (baseTrickle + localDodgeTick + roamRate) * levelBonus * dtSec;

        const hadShield = player.shield > 0;
        player.flicker = Math.max(0, player.flicker - dt);
        player.shield = Math.max(0, player.shield - dt);

        if (hadShield && player.shield === 0) {
          Audio.setState('calm');
        }

        // Power-up smooth curves
        if (player.timeWarped) {
          if (player.timeFactor > 0.595) player.timeWarped = false;
          player.timeFactor += (0.6 - player.timeFactor) * 0.1 * dt;
        } else {
          player.timeFactor += (0 - player.timeFactor) * 0.0024 * dt;
        }
        player.timeFactor = Math.max(0, Math.min(1, player.timeFactor));

        if (player.sizeWarped) {
          if (player.sizeFactor > 0.64) player.sizeWarped = false;
          player.sizeFactor += (0.65 - player.sizeFactor) * 0.055 * dt;
        } else {
          player.sizeFactor += (0 - player.sizeFactor) * 0.0045 * dt;
        }
        player.sizeFactor = Math.max(0, Math.min(1, player.sizeFactor));

        if (player.gravityWarped) {
          if (player.gravityFactor > 0.995) player.gravityWarped = false;
          player.gravityFactor += (1 - player.gravityFactor) * 0.04 * dt;
        } else {
          if (player.gravityFactor < 0.08) player.gravityFactor = 0;
          player.gravityFactor += (0 - player.gravityFactor) * 0.012 * dt;
        }
        player.gravityFactor = Math.max(0, Math.min(1, player.gravityFactor));

        player.trail.push({ x: player.x, y: player.y });
        while (player.trail.length > 54) player.trail.shift();
        for (let i = 0; i < player.trail.length - 1; i++) {
          player.trail[i].x += vx * dt;
          player.trail[i].y += vy * dt;
        }
      }

      // Gravity Field aura
      if (player.gravityFactor > 0.02) {
        const gRad = 132 * player.gravityFactor;
        const grad = ctx.createRadialGradient(player.x, player.y, 4, player.x, player.y, gRad);
        grad.addColorStop(0.05, 'rgba(40, 145, 255, 0.42)');
        grad.addColorStop(0.7, 'rgba(0, 110, 160, 0.16)');
        grad.addColorStop(1, 'rgba(0, 80, 120, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(player.x, player.y, gRad, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(100, 190, 255, 0.35)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      // Shield Ring
      if (player.shield > 0 && (player.shield > 90 || Math.floor(player.shield / 4) % 2 === 0)) {
        const sRad = (Math.min(player.shield, 90) / 45) * (player.size * 1.48) + 4;
        ctx.save();
        ctx.beginPath();
        ctx.fillStyle = 'rgba(0, 210, 175, 0.24)';
        ctx.strokeStyle = '#00ffcc';
        ctx.lineWidth = 2;
        ctx.shadowColor = '#00ffcc';
        ctx.shadowBlur = 14;
        ctx.arc(player.x, player.y, sRad, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // Glowing Sinuous Trail (brightens with ROAM multiplier)
      if (player.trail.length > 2) {
        const roamGlow = Math.max(0, Math.min(1, (player.roamMult - 1) / 3));
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = isFlickerDim
          ? 'rgba(90,100,115,0.45)'
          : roamGlow > 0.45
            ? `rgba(115, 245, 230, ${0.78 + roamGlow * 0.2})`
            : 'rgba(100, 168, 184, 0.78)';
        ctx.lineWidth = 2.0 + roamGlow * 1.3;
        if (roamGlow > 0.35 && !isFlickerDim) {
          ctx.shadowColor = '#00ffcc';
          ctx.shadowBlur = 6 * roamGlow;
        }
        ctx.moveTo(player.trail[0].x, player.trail[0].y);
        for (let i = 1; i < player.trail.length - 1; i++) {
          const p = player.trail[i];
          const p2 = player.trail[i + 1];
          ctx.quadraticCurveTo(p.x, p.y, (p.x + p2.x) * 0.5, (p.y + p2.y) * 0.5);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Tail Life Orbs
      const lifeOffsets = [8, 15, 22];
      for (let lIdx = 0; lIdx < player.lives; lIdx++) {
        const tIdx = player.trail.length - 1 - lifeOffsets[lIdx];
        if (tIdx >= 0) {
          const lp = player.trail[tIdx];
          ctx.save();
          ctx.fillStyle = isFlickerDim ? '#445' : '#8ff1ff';
          ctx.shadowColor = '#66eeff';
          ctx.shadowBlur = 8;
          ctx.beginPath();
          ctx.arc(lp.x, lp.y, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Player Head Dot + Halo Ring
      ctx.save();
      ctx.beginPath();
      ctx.strokeStyle = isFlickerDim ? 'rgba(100,110,120,0.4)' : 'rgba(143, 241, 255, 0.58)';
      ctx.lineWidth = 1.4;
      ctx.arc(player.x, player.y, player.size * 0.96, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = isFlickerDim ? '#4a5568' : '#b8f7ff';
      ctx.shadowColor = '#00eeff';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(player.x, player.y, player.size * 0.52, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Enemy spawning scaled by screen area & current difficulty factor
    const areaScale = Math.max(0.65, Math.min(1.65, (W * H) / (960 * 540)));
    const targetEnemyCount = Math.floor(25 * factor * areaScale);
    if (!paused && enemies.length < Math.max(15, targetEnemyCount)) {
      enemies.push(createEnemy());
    }

    // Update & Draw Red Stars
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (!paused) {
        e.size = e.originalSize * (1 - player.sizeFactor);
        e.ox *= Math.pow(0.94, dt);
        e.oy *= Math.pow(0.94, dt);
      }

      const ex = e.x + e.ox;
      const ey = e.y + e.oy;
      const d = dist(ex, ey, player.x, player.y);

      if (playing && !paused) {
        if (player.gravityFactor > 0.04) {
          const gRad = 132 * player.gravityFactor;
          if (d < gRad) {
            const ang = Math.atan2(ey - player.y, ex - player.x);
            e.ox += 0.24 * (Math.cos(ang) * (gRad - d) - e.ox) * dt;
            e.oy += 0.24 * (Math.sin(ang) * (gRad - d) - e.oy) * dt;
          }
        } else if (player.shield > 0) {
          const shieldHitRad = (Math.min(player.shield, 90) / 45) * (player.size * 1.48) + 4 + e.size * 0.5;
          if (d < shieldHitRad) {
            createGlassShards(ex, ey, '#ff4d6d', 15, 6);
            Audio.playHeavyGlassBurst(false);
            score += 2;
            smashedCount++;
            addPopup('+2', ex, ey, e.force, '#8ff1ff');
            enemies.splice(i, 1);
            continue;
          }
        } else if (d < (player.size + e.size) * 0.52 && player.flicker <= 0) {
          if (player.lives > 0) {
            player.lives--;
            player.flicker = 64;
            createGlassShards(player.x, player.y, '#8ff1ff', 14, 5);
            Audio.playLifeLost();
            addPopup('LIFE LOST', player.x, player.y - 12, 0.5, '#ff8095');
            enemies.splice(i, 1);
            continue;
          } else {
            enemies.splice(i, 1);
            endGame();
            break;
          }
        }
      }

      ctx.save();
      ctx.fillStyle = '#ff2442';
      ctx.shadowColor = 'rgba(255, 36, 66, 0.65)';
      ctx.shadowBlur = 7;
      ctx.beginPath();
      ctx.arc(e.x + e.ox, e.y + e.oy, Math.max(2, e.size * 0.52), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (!paused) {
        e.x += vx * e.force * dt;
        e.y += vy * e.force * dt;
        if (e.x < -32 || e.y > H + 32) {
          enemies.splice(i, 1);
          if (playing) passedEnemies++;
        }
      }
    }

    // Power-Up spawning
    const isBoosted = player.shield > 0 || player.gravityFactor > 0.1;
    if (playing && !paused && powerups.length < 1 && !isBoosted && Math.random() < 0.0085 * dt) {
      let p = createPowerUp();
      while (p.type === 'life' && player.lives >= 3) p = createPowerUp();
      powerups.push(p);
    }

    const PU_STYLE = {
      shield: { label: 'S', fill: '#008874', glow: '#00ffcc' },
      life: { label: '1', fill: '#00a862', glow: '#44ffaa' },
      gravity: { label: 'G', fill: '#2463b8', glow: '#66b2ff' },
      timewarp: { label: 'T', fill: '#6d58b5', glow: '#b899ff' },
      minimize: { label: 'M', fill: '#b5a600', glow: '#ffe666' }
    };

    for (let i = powerups.length - 1; i >= 0; i--) {
      const p = powerups[i];
      if (playing && !paused && dist(p.x, p.y, player.x, player.y) < (player.size + p.size) * 0.64) {
        activatePowerUp(p.type, p.x, p.y);
        powerups.splice(i, 1);
        continue;
      }

      const st = PU_STYLE[p.type];
      ctx.save();
      ctx.fillStyle = st.fill;
      ctx.strokeStyle = st.glow;
      ctx.lineWidth = 1.6;
      ctx.shadowColor = st.glow;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(st.label, p.x, p.y + 0.5);
      ctx.restore();

      if (!paused) {
        p.x += vx * p.force * dt;
        p.y += vy * p.force * dt;
        if (p.x < -36 || p.y > H + 36) powerups.splice(i, 1);
      }
    }

    // Glass Shard Particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      if (!paused) {
        pt.vx += (vx - pt.vx) * 0.035 * dt;
        pt.vy += (vy - pt.vy) * 0.035 * dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.alpha -= 0.024 * dt;
        if (pt.alpha <= 0) {
          particles.splice(i, 1);
          continue;
        }
      }
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.alpha);
      ctx.fillStyle = pt.color;
      ctx.translate(pt.x, pt.y);
      ctx.rotate(pt.rot);
      ctx.fillRect(-pt.size * 0.6, -pt.size * 0.4, pt.size * 1.2, pt.size * 0.8);
      ctx.restore();
    }

    // Floating Score Popups
    for (let i = popups.length - 1; i >= 0; i--) {
      const pp = popups[i];
      if (!paused) {
        pp.x += vx * pp.force * 0.5 * dt;
        pp.y += (vy * pp.force * 0.5 - 0.75) * dt;
        pp.alpha *= Math.pow(0.955, dt);
        if (pp.alpha < 0.05) {
          popups.splice(i, 1);
          continue;
        }
      }
      ctx.save();
      ctx.globalAlpha = pp.alpha;
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = pp.color;
      ctx.fillText(pp.text, pp.x, pp.y);
      ctx.restore();
    }

    // Level Up & Endless Overdrive Progression
    if (playing && !paused && passedEnemies >= levelDuration) {
      level++;
      passedEnemies = 0;
      if (level <= 9 && level > unlockedLevels) {
        unlockedLevels = level;
        safeSet('sinuous.unlockedLevels', unlockedLevels);
      }
      levelBanner = {
        text: level > 9 ? `OVERDRIVE ${level}!` : `LEVEL ${level}!`,
        progress: 0,
        target: 1
      };
      Audio.playLevelUp();
    }

    if (levelBanner.text) {
      if (!paused) {
        levelBanner.progress += (levelBanner.target - levelBanner.progress) * 0.06 * dt;
        if (levelBanner.progress > 0.96) levelBanner.target = 0;
        if (levelBanner.target === 0 && levelBanner.progress < 0.04) levelBanner.text = '';
      }
      if (levelBanner.text) {
        ctx.save();
        ctx.font = 'bold 22px system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillStyle = `rgba(143, 241, 255, ${levelBanner.progress})`;
        ctx.fillText(levelBanner.text, W - 20, H + 28 - 48 * levelBanner.progress);
        ctx.restore();
      }
    }

    if (playing && !paused) updateHud();
    requestAnimationFrame(loop);
  }

  // Wire UI
  const muteBtn = document.getElementById('muteBtn');
  const volSlider = document.getElementById('volSlider');
  const volValue = document.getElementById('volValue');
  const audioDrawer = document.getElementById('audioDrawer');
  const audioDrawerBtn = document.getElementById('audioDrawerBtn');
  const musicStateBadge = document.getElementById('musicStateBadge');

  function syncAudioUi() {
    muteBtn.textContent = Audio.isMuted() ? '🔇' : '🔊';
    const pct = Math.round(Audio.getVolume() * 100);
    volSlider.value = String(pct);
    volValue.textContent = pct + '%';
    const cur = Audio.getTrack();
    document.querySelectorAll('.track-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.track === cur);
    });
  }

  Audio.setOnStateChange((state) => {
    const labels = { stopped: 'Idle', menu: 'Menu', calm: 'Gameplay', shield: 'SHIELD BOOST' };
    musicStateBadge.textContent = labels[state] || 'Idle';
    musicStateBadge.style.color = state === 'shield' ? '#00ffcc' : '#8ea5be';
  });

  syncAudioUi();
  renderLevelButtons();
  updateHud();

  document.getElementById('startBtn').addEventListener('click', startGame);
  document.getElementById('pauseBtn').addEventListener('click', () => setPaused(!paused));
  document.getElementById('resumeBtn').addEventListener('click', () => setPaused(false));
  document.getElementById('restartBtn').addEventListener('click', startGame);

  audioDrawerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    audioDrawer.classList.toggle('hidden');
  });

  document.addEventListener('click', (e) => {
    if (!audioDrawer.classList.contains('hidden') && !audioDrawer.contains(e.target) && e.target !== audioDrawerBtn) {
      audioDrawer.classList.add('hidden');
    }
  });

  muteBtn.addEventListener('click', () => {
    Audio.init();
    Audio.toggleMute();
    syncAudioUi();
  });

  volSlider.addEventListener('input', (e) => {
    Audio.init();
    Audio.setVolume(Number(e.target.value) / 100);
    volValue.textContent = e.target.value + '%';
  });

  document.querySelectorAll('.track-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      Audio.setTrack(btn.dataset.track);
      syncAudioUi();
      if (Audio.getState() === 'stopped') {
        Audio.setState(playing && !paused ? (player.shield > 0 ? 'shield' : 'calm') : 'menu');
      }
    });
  });

  document.getElementById('shareBtn').addEventListener('click', async () => {
    if (!lastRunSummary) return;
    const shareText = `Starburst Score: ${lastRunSummary.score.toLocaleString()} | Level ${lastRunSummary.level} | ${lastRunSummary.smashed} stars smashed (${lastRunSummary.timeStr}) — Can you beat me? ${window.location.href}`;
    const btn = document.getElementById('shareBtn');
    try {
      await navigator.clipboard.writeText(shareText);
      btn.textContent = 'Copied! Paste to challenge friends';
    } catch (_) {
      btn.textContent = shareText;
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (playing) {
        e.preventDefault();
        setPaused(!paused);
      }
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && playing && !paused) {
      setPaused(true);
    }
  });

  requestAnimationFrame(loop);
})();
