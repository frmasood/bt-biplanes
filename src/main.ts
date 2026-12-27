import './style.css';
import { RetroSoundEngine } from './audio/sound';
import { AI_PROFILES, BLUE_PILOTS, TICK_MS } from './engine/math';
import { BiplanesSim, EMPTY_INPUT } from './engine/sim';
import type { PlayerInput } from './engine/types';
import { SnapshotInterpolator } from './net/interpolator';
import { ServerlessP2PManager, unpackHostState } from './net/p2p';
import { loadAllAssets } from './render/assets';
import { GameRenderer } from './render/renderer';

// Modern Web Guidance: feature-detect Invoker Commands (`command` / `commandfor`) before loading polyfill
if (!('commandForElement' in HTMLButtonElement.prototype)) {
  void import('invokers-polyfill');
}

// Modern Web Guidance: fallback for `<dialog closedby="any">` light-dismiss on browsers lacking `closedBy` (e.g. Safari)
function installDialogLightDismissFallback(): void {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const isOutside = (e: PointerEvent, dlg: HTMLDialogElement) => {
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dlg of document.querySelectorAll<HTMLDialogElement>('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dlg.addEventListener('pointerdown', (e) => {
      pressedOutside = e.target === dlg && isOutside(e, dlg);
    });
    dlg.addEventListener('pointerup', (e) => {
      if (pressedOutside && e.target === dlg && isOutside(e, dlg)) {
        dlg.close();
      }
      pressedOutside = false;
    });
  }
}

async function bootstrap(): Promise<void> {
  installDialogLightDismissFallback();

  const canvas = document.getElementById('gameCanvas') as HTMLCanvasElement;
  const stageWrap = document.getElementById('stageWrap') as HTMLElement;
  const menuDialog = document.getElementById('menuDialog') as HTMLDialogElement;

  const modeBadge = document.getElementById('modeBadge') as HTMLElement;
  const blueHud = document.getElementById('blueHud') as HTMLElement;
  const redHud = document.getElementById('redHud') as HTMLElement;
  const netHud = document.getElementById('netHud') as HTMLElement;

  const gfxToggleBtn = document.getElementById('gfxToggleBtn') as HTMLButtonElement;
  const camToggleBtn = document.getElementById('camToggleBtn') as HTMLButtonElement;
  const soundToggleBtn = document.getElementById('soundToggleBtn') as HTMLButtonElement;

  const statusOverlay = document.getElementById('statusOverlay') as HTMLElement;
  const overlayTitle = document.getElementById('overlayTitle') as HTMLElement;
  const overlayDesc = document.getElementById('overlayDesc') as HTMLElement;
  const overlayCodeRow = document.getElementById('overlayCodeRow') as HTMLElement;
  const activeRoomCodeEl = document.getElementById('activeRoomCode') as HTMLElement;
  const copyLinkBtn = document.getElementById('copyLinkBtn') as HTMLButtonElement;
  const rematchBtn = document.getElementById('rematchBtn') as HTMLButtonElement;
  const cancelWaitBtn = document.getElementById('cancelWaitBtn') as HTMLButtonElement;

  const playerNameInput = document.getElementById('playerNameInput') as HTMLInputElement;
  const bluePilotSelect = document.getElementById('bluePilotSelect') as HTMLSelectElement;
  const bluePortraitPreview = document.getElementById('bluePortraitPreview') as HTMLImageElement;
  const winScoreSelect = document.getElementById('winScoreSelect') as HTMLSelectElement;
  const aiSelect = document.getElementById('aiSelect') as HTMLSelectElement;
  const aiPortraitPreview = document.getElementById('aiPortraitPreview') as HTMLImageElement;
  const tauntsCheck = document.getElementById('tauntsCheck') as HTMLInputElement;
  const touchCheck = document.getElementById('touchCheck') as HTMLInputElement;
  const touchControls = document.getElementById('touchControls') as HTMLElement;

  const hostPublicBtn = document.getElementById('hostPublicBtn') as HTMLButtonElement;
  const hostPrivateBtn = document.getElementById('hostPrivateBtn') as HTMLButtonElement;
  const joinCodeInput = document.getElementById('joinCodeInput') as HTMLInputElement;
  const joinCodeBtn = document.getElementById('joinCodeBtn') as HTMLButtonElement;
  const lobbyStatusPill = document.getElementById('lobbyStatusPill') as HTMLElement;
  const lobbyPeerCount = document.getElementById('lobbyPeerCount') as HTMLElement;
  const publicRoomList = document.getElementById('publicRoomList') as HTMLUListElement;
  const startAiBtn = document.getElementById('startAiBtn') as HTMLButtonElement;
  const startLocalBtn = document.getElementById('startLocalBtn') as HTMLButtonElement;

  // Restore saved callsign
  const savedName = localStorage.getItem('bt_biplanes_callsign');
  if (savedName) playerNameInput.value = savedName;
  playerNameInput.addEventListener('change', () => {
    localStorage.setItem('bt_biplanes_callsign', playerNameInput.value.trim() || 'Ace Pilot');
  });

  const sound = new RetroSoundEngine();
  const [assets] = await Promise.all([loadAllAssets(), sound.loadCues()]);

  const renderer = new GameRenderer(canvas, assets);
  const sim = new BiplanesSim(assets.meta.strings.tt);
  const p2p = new ServerlessP2PManager();
  const guestInterpolator = new SnapshotInterpolator();

  let gameStarted = false;
  let waitingForPeer = false;
  let renderPaused = false;
  let currentRoomCode = '';
  let remotePilotName = 'Rival Ace';
  let remotePilotIdx = 1;

  // Unlock Web Audio on first user interaction
  const unlockOnce = () => {
    sound.unlock();
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };
  window.addEventListener('pointerdown', unlockOnce);
  window.addEventListener('keydown', unlockOnce);

  // --- Modern Web Guidance: Efficient Background Processing (`contentvisibilityautostatechange`) ---
  stageWrap.addEventListener('contentvisibilityautostatechange', (event) => {
    const cvEvent = event as Event & { skipped?: boolean };
    renderPaused = Boolean(cvEvent.skipped);
  });

  // --- Input State (Keyboard + Touch + Gamepad + Remote P2P Guest) ---
  const keys = new Set<string>();
  const touchHeld = new Set<string>();
  let p1EjectEdge = false;
  let p2EjectEdge = false;

  // P2P Guest input state
  let localEjectSeq = 0;
  let lastSentInputSig = '';
  let lastProcessedGuestEjectSeq = 0;
  let remoteGuestInput: PlayerInput = { ...EMPTY_INPUT };

  window.addEventListener('keydown', (e) => {
    if (
      document.activeElement instanceof HTMLInputElement ||
      document.activeElement instanceof HTMLSelectElement ||
      menuDialog.open
    ) {
      return;
    }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    if (!keys.has(e.code)) {
      keys.add(e.code);
      // Edge-triggered eject keys
      if (sim.mode === 'local') {
        if (e.code === 'KeyE' || e.code === 'ShiftLeft') p1EjectEdge = true;
        if (e.code === 'Slash' || e.code === 'KeyM' || e.code === 'ShiftRight') p2EjectEdge = true;
      } else {
        if (
          e.code === 'KeyE' ||
          e.code === 'ShiftLeft' ||
          e.code === 'ShiftRight' ||
          e.code === 'NumpadMultiply' ||
          e.key === '*'
        ) {
          p1EjectEdge = true;
          localEjectSeq++;
        }
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
  });

  // Touch buttons
  for (const btn of touchControls.querySelectorAll<HTMLButtonElement>('.t-btn')) {
    const act = btn.dataset.action || '';
    const press = (e: PointerEvent) => {
      e.preventDefault();
      sound.unlock();
      btn.setPointerCapture(e.pointerId);
      btn.classList.add('active');
      if (act === 'eject') {
        p1EjectEdge = true;
        localEjectSeq++;
      } else {
        touchHeld.add(act);
      }
    };
    const release = (e: PointerEvent) => {
      e.preventDefault();
      btn.classList.remove('active');
      touchHeld.delete(act);
    };
    btn.addEventListener('pointerdown', press);
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
  }

  let prevGpEject = false;
  function readLocalP1Input(): PlayerInput {
    const hotseat = sim.mode === 'local';
    let up = keys.has('KeyW') || keys.has('Numpad2') || touchHeld.has('up') || (!hotseat && keys.has('ArrowUp'));
    let down = keys.has('KeyS') || keys.has('Numpad8') || touchHeld.has('down') || (!hotseat && keys.has('ArrowDown'));
    let left = keys.has('KeyA') || keys.has('Numpad4') || touchHeld.has('left') || (!hotseat && keys.has('ArrowLeft'));
    let right = keys.has('KeyD') || keys.has('Numpad6') || touchHeld.has('right') || (!hotseat && keys.has('ArrowRight'));
    let fire =
      keys.has('Space') ||
      keys.has('KeyF') ||
      keys.has('Numpad5') ||
      touchHeld.has('fire') ||
      (!hotseat && keys.has('Enter'));
    let eject = p1EjectEdge;
    p1EjectEdge = false;

    // HTML5 Gamepad support
    const gp = navigator.getGamepads?.()[0];
    if (gp) {
      if (gp.axes[1] < -0.35 || gp.buttons[12]?.pressed) up = true;
      if (gp.axes[1] > 0.35 || gp.buttons[13]?.pressed) down = true;
      if (gp.axes[0] < -0.35 || gp.buttons[14]?.pressed) left = true;
      if (gp.axes[0] > 0.35 || gp.buttons[15]?.pressed) right = true;
      if (gp.buttons[0]?.pressed || gp.buttons[7]?.pressed) fire = true;
      const gpEj = Boolean(gp.buttons[1]?.pressed || gp.buttons[2]?.pressed);
      if (gpEj && !prevGpEject) {
        eject = true;
        localEjectSeq++;
      }
      prevGpEject = gpEj;
    }

    return { up, down, left, right, fire, ejectPressed: eject };
  }

  function readLocalP2Input(): PlayerInput {
    const eject = p2EjectEdge;
    p2EjectEdge = false;
    return {
      up: keys.has('ArrowUp'),
      down: keys.has('ArrowDown'),
      left: keys.has('ArrowLeft'),
      right: keys.has('ArrowRight'),
      fire: keys.has('Enter') || keys.has('Period'),
      ejectPressed: eject,
    };
  }

  bluePilotSelect.addEventListener('change', () => {
    const idx = Number(bluePilotSelect.value) || 0;
    bluePortraitPreview.src = `./assets/remaster/sprites/s_${35 + idx}.png`;
  });

  aiSelect.addEventListener('change', () => {
    const idx = Number(aiSelect.value) || 0;
    aiPortraitPreview.src = `./assets/remaster/sprites/s_${39 + idx}.png`;
  });

  // --- Toolbar toggles ---
  gfxToggleBtn.addEventListener('click', () => {
    renderer.graphicsStyle = renderer.graphicsStyle === 'hd' ? 'retro' : 'hd';
    gfxToggleBtn.textContent = renderer.graphicsStyle === 'hd' ? 'HD Remaster' : '2004 Pixel';
    canvas.classList.toggle('retro-pixels', renderer.graphicsStyle === 'retro');
  });

  camToggleBtn.addEventListener('click', () => {
    const next = renderer.cameraStyle === 'full' ? 'follow' : 'full';
    renderer.setCameraStyle(next);
    camToggleBtn.textContent = next === 'full' ? 'Full Sky' : '128px Cam';
    canvas.classList.toggle('follow-aspect', next === 'follow');
  });

  soundToggleBtn.addEventListener('click', () => {
    sound.enabled = !sound.enabled;
    if (!sound.enabled) sound.stopMusic();
    soundToggleBtn.textContent = sound.enabled ? 'Sound: On' : 'Sound: Off';
  });

  tauntsCheck.addEventListener('change', () => {
    sim.tauntsEnabled = tauntsCheck.checked;
  });

  touchCheck.addEventListener('change', () => {
    touchControls.classList.toggle('visible', touchCheck.checked);
  });

  // --- Mode Starters ---
  function getCommonSettings() {
    return {
      callsign: playerNameInput.value.trim() || 'Ace Pilot',
      bluePilotIdx: Number(bluePilotSelect.value) || 0,
      winScore: Number(winScoreSelect.value),
      aiDifficulty: Number(aiSelect.value) || 1,
    };
  }

  function hideStatusOverlay() {
    statusOverlay.hidden = true;
    overlayCodeRow.hidden = true;
    rematchBtn.hidden = true;
  }

  function beginLocalOrAi(mode: 'ai' | 'local') {
    p2p.leaveMatchRoom();
    waitingForPeer = false;
    hideStatusOverlay();
    netHud.hidden = true;

    const cfg = getCommonSettings();
    sim.tauntsEnabled = tauntsCheck.checked;
    renderer.resetVictoryAnimation();
    sim.startMatch({
      mode,
      winScore: cfg.winScore,
      bluePilotIdx: cfg.bluePilotIdx,
      redPilotIdx: cfg.aiDifficulty,
      aiDifficulty: cfg.aiDifficulty,
      blueName: mode === 'local' ? 'Blue Ace' : BLUE_PILOTS[cfg.bluePilotIdx].name,
      redName: mode === 'local' ? 'Red Baron' : AI_PROFILES[cfg.aiDifficulty].name,
    });
    modeBadge.textContent = mode === 'ai' ? `1P vs ${AI_PROFILES[cfg.aiDifficulty].label}` : '2P Local Hotseat';
    gameStarted = true;
    sound.stopMusic();
    if (menuDialog.open) menuDialog.close();
  }

  startAiBtn.addEventListener('click', () => beginLocalOrAi('ai'));
  startLocalBtn.addEventListener('click', () => beginLocalOrAi('local'));

  // --- Serverless P2P Wiring ---
  function renderOpenRooms() {
    const peerTotal = p2p.lobbyPeers.size;
    lobbyStatusPill.textContent = peerTotal > 0 ? 'P2P Swarm Connected' : 'Swarm Listening (Nostr + Torrent)';
    lobbyPeerCount.textContent = `${peerTotal + 1} pilot${peerTotal === 0 ? '' : 's'} online`;

    publicRoomList.innerHTML = '';
    const rooms = Array.from(p2p.openRooms.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    if (rooms.length === 0) {
      const li = document.createElement('li');
      li.className = 'room-empty';
      li.textContent = 'No public rooms broadcasting right now—click "Host Public Match" to invite anyone online!';
      publicRoomList.appendChild(li);
      return;
    }

    for (const r of rooms) {
      const li = document.createElement('li');
      li.className = 'room-item';
      const formatLabel = r.winScore > 0 ? `First to ${r.winScore}` : 'Practice';
      const info = document.createElement('span');
      info.textContent = `${r.hostName} (${BLUE_PILOTS[r.pilotIdx % 4].name}) • ${formatLabel} • [${r.code}]`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-primary';
      btn.textContent = 'Join Dogfight';
      btn.addEventListener('click', () => joinP2PRoom(r.code, false, false));
      li.append(info, btn);
      publicRoomList.appendChild(li);
    }
  }

  p2p.onLobbyUpdate = renderOpenRooms;
  p2p.startGlobalLobby();
  renderOpenRooms();

  function joinP2PRoom(code: string, isHost: boolean, advertisePublic: boolean) {
    const cfg = getCommonSettings();
    waitingForPeer = true;
    gameStarted = true;
    lastProcessedGuestEjectSeq = 0;
    localEjectSeq = 0;
    lastSentInputSig = '';
    remoteGuestInput = { ...EMPTY_INPUT };
    guestInterpolator.reset();

    const cleanCode = p2p.joinMatchRoom(code, {
      name: cfg.callsign,
      pilotIdx: cfg.bluePilotIdx,
      winScore: cfg.winScore,
      role: isHost ? 'host' : 'guest',
    });
    currentRoomCode = cleanCode;

    if (isHost && advertisePublic) {
      p2p.advertisePublicRoom({
        code: cleanCode,
        hostName: cfg.callsign,
        pilotIdx: cfg.bluePilotIdx,
        winScore: cfg.winScore,
      });
    }

    sim.mode = isHost ? 'p2p-host' : 'p2p-guest';
    modeBadge.textContent = `Online P2P • Room ${cleanCode}`;
    netHud.hidden = false;
    netHud.textContent = 'P2P • Handshaking…';

    if (menuDialog.open) menuDialog.close();

    overlayTitle.textContent = isHost
      ? advertisePublic
        ? 'Broadcasting Public Match…'
        : 'Waiting for Friend to Join…'
      : `Connecting to Room ${cleanCode}…`;
    overlayDesc.textContent = isHost
      ? 'Your room is live over serverless WebRTC. Share the code or invite link below!'
      : 'Exchanging encrypted WebRTC handshake via public Nostr & WebTorrent relays…';
    activeRoomCodeEl.textContent = cleanCode;
    overlayCodeRow.hidden = false;
    rematchBtn.hidden = true;
    statusOverlay.hidden = false;
  }

  hostPublicBtn.addEventListener('click', () => {
    joinP2PRoom(ServerlessP2PManager.generateRoomCode(), true, true);
  });

  hostPrivateBtn.addEventListener('click', () => {
    joinP2PRoom(ServerlessP2PManager.generateRoomCode(), true, false);
  });

  joinCodeBtn.addEventListener('click', () => {
    const raw = joinCodeInput.value.trim();
    if (!raw) {
      joinCodeInput.focus();
      return;
    }
    joinP2PRoom(raw, false, false);
  });

  joinCodeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') joinCodeBtn.click();
  });

  copyLinkBtn.addEventListener('click', async () => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', currentRoomCode);
    try {
      await navigator.clipboard.writeText(url.toString());
      copyLinkBtn.textContent = 'Copied!';
      setTimeout(() => {
        copyLinkBtn.textContent = 'Copy Invite Link';
      }, 1800);
    } catch {
      prompt('Copy invite link:', url.toString());
    }
  });

  cancelWaitBtn.addEventListener('click', () => {
    p2p.leaveMatchRoom();
    waitingForPeer = false;
    hideStatusOverlay();
    netHud.hidden = true;
    menuDialog.showModal();
  });

  rematchBtn.addEventListener('click', () => {
    const cfg = getCommonSettings();
    renderer.resetVictoryAnimation();
    hideStatusOverlay();
    if (sim.mode === 'p2p-host') {
      sim.startMatch({
        mode: 'p2p-host',
        winScore: cfg.winScore,
        bluePilotIdx: cfg.bluePilotIdx,
        redPilotIdx: remotePilotIdx,
        aiDifficulty: 1,
        blueName: cfg.callsign,
        redName: remotePilotName,
      });
      p2p.sendRematch();
    } else if (sim.mode === 'p2p-guest') {
      p2p.sendRematch();
    } else {
      beginLocalOrAi(sim.mode === 'local' ? 'local' : 'ai');
    }
  });

  p2p.onMatchPeerConnected = () => {
    waitingForPeer = false;
    hideStatusOverlay();
    sound.stopMusic();
    sound.playEvent('rescue');
  };

  p2p.onMatchHello = (pkt) => {
    remotePilotName = pkt.name || 'Rival Ace';
    remotePilotIdx = pkt.pilotIdx || 0;
    const cfg = getCommonSettings();
    // Deterministic role tie-break if two players typed the exact same room code manually
    if (sim.mode === 'p2p-host' && pkt.role === 'host') {
      if (p2p.myPeerId < (p2p.connectedPeerId || '')) {
        sim.mode = 'p2p-host';
      } else {
        sim.mode = 'p2p-guest';
      }
    }
    renderer.resetVictoryAnimation();
    if (sim.mode === 'p2p-host') {
      sim.startMatch({
        mode: 'p2p-host',
        winScore: cfg.winScore,
        bluePilotIdx: cfg.bluePilotIdx,
        redPilotIdx: remotePilotIdx,
        aiDifficulty: 1,
        blueName: cfg.callsign,
        redName: remotePilotName,
      });
    } else {
      sim.startMatch({
        mode: 'p2p-guest',
        winScore: pkt.winScore ?? cfg.winScore,
        bluePilotIdx: remotePilotIdx,
        redPilotIdx: cfg.bluePilotIdx,
        aiDifficulty: 1,
        blueName: remotePilotName,
        redName: cfg.callsign,
      });
    }
  };

  p2p.onGuestInput = (pkt) => {
    const ejectTriggered = pkt.ejectSeq > lastProcessedGuestEjectSeq;
    if (ejectTriggered) lastProcessedGuestEjectSeq = pkt.ejectSeq;
    remoteGuestInput = {
      up: pkt.up,
      down: pkt.down,
      left: pkt.left,
      right: pkt.right,
      fire: pkt.fire,
      ejectPressed: remoteGuestInput.ejectPressed || ejectTriggered,
    };
  };

  p2p.onHostStateRaw = (raw) => {
    if (sim.mode !== 'p2p-guest') return;
    try {
      const pkt = unpackHostState(raw, sim.state);
      const accepted = guestInterpolator.push(pkt.world, performance.now());
      if (accepted) {
        for (const ev of pkt.sounds) {
          sound.playEvent(ev);
        }
      }
    } catch {
      // ignore malformed packet
    }
  };

  p2p.onRematchRequest = () => {
    renderer.resetVictoryAnimation();
    guestInterpolator.reset();
    hideStatusOverlay();
    if (sim.mode === 'p2p-host') {
      const cfg = getCommonSettings();
      sim.startMatch({
        mode: 'p2p-host',
        winScore: cfg.winScore,
        bluePilotIdx: cfg.bluePilotIdx,
        redPilotIdx: remotePilotIdx,
        aiDifficulty: 1,
        blueName: cfg.callsign,
        redName: remotePilotName,
      });
    }
  };

  p2p.onMatchPeerDisconnected = () => {
    waitingForPeer = true;
    overlayTitle.textContent = 'Opponent Disconnected';
    overlayDesc.textContent = 'The direct peer-to-peer WebRTC link closed. You can return to the lobby or start another match.';
    overlayCodeRow.hidden = true;
    rematchBtn.hidden = true;
    statusOverlay.hidden = false;
  };

  // --- Auto-join via `?room=CODE` invite link, or open Lobby modal on startup ---
  const urlRoom = new URLSearchParams(window.location.search).get('room');
  if (urlRoom) {
    joinCodeInput.value = urlRoom.toUpperCase();
    joinP2PRoom(urlRoom, false, false);
  } else {
    menuDialog.showModal();
  }

  // --- Main Fixed-Timestep 20 Hz Simulation + 60/120 FPS Interpolated Render Loop ---
  let lastTime = performance.now();
  let accumulator = 0;
  let victoryShownForWinner = -1;

  function frame(now: number): void {
    const dt = Math.min(200, now - lastTime);
    lastTime = now;

    if (!gameStarted) {
      if (!renderPaused) renderer.renderSplash();
      requestAnimationFrame(frame);
      return;
    }

    if (!waitingForPeer) {
      if (sim.mode === 'p2p-guest') {
        // Send Guest input IMMEDIATELY whenever any key/touch changes (cuts input latency by up to 50ms!)
        const liveInp = readLocalP1Input();
        const sig = `${+liveInp.up}${+liveInp.down}${+liveInp.left}${+liveInp.right}${+liveInp.fire}:${localEjectSeq}`;
        if (sig !== lastSentInputSig) {
          lastSentInputSig = sig;
          p2p.sendGuestInput(liveInp, localEjectSeq);
        }
      }

      accumulator += dt;
      while (accumulator >= TICK_MS) {
        accumulator -= TICK_MS;

        if (sim.mode === 'p2p-guest') {
          const guestInp = readLocalP1Input();
          p2p.sendGuestInput(guestInp, localEjectSeq);
        } else if (sim.mode === 'p2p-host') {
          const hostInp = readLocalP1Input();
          const guestInp: PlayerInput = { ...remoteGuestInput };
          remoteGuestInput.ejectPressed = false;
          sim.step(hostInp, guestInp);

          const sounds = sim.soundQueue.splice(0, sim.soundQueue.length);
          for (const ev of sounds) sound.playEvent(ev);
          p2p.sendHostState({ world: sim.state, sounds });
        } else if (sim.mode === 'local') {
          sim.step(readLocalP1Input(), readLocalP2Input());
          for (const ev of sim.soundQueue.splice(0)) sound.playEvent(ev);
        } else {
          sim.step(readLocalP1Input());
          for (const ev of sim.soundQueue.splice(0)) sound.playEvent(ev);
        }
      }
    }

    // For Guest, sample the adaptive jitter-buffer interpolator at full 60/120Hz!
    let renderWorld = sim.state;
    let renderAlpha = waitingForPeer ? 1 : accumulator / TICK_MS;
    if (sim.mode === 'p2p-guest' && !waitingForPeer) {
      const sampled = guestInterpolator.sample(dt);
      if (sampled) {
        renderWorld = sampled.world;
        renderAlpha = sampled.alpha;
        sim.state = sampled.world; // keeps HUD & victory check synced to smooth render state
      }
    }

    // Update top HUD pills
    const [p0, p1] = renderWorld.planes;
    blueHud.textContent = `${p0.pilotName}: ${p0.score}`;
    redHud.textContent = `${p1.pilotName}: ${p1.score}`;
    if (!netHud.hidden) {
      netHud.textContent = p2p.connectedPeerId
        ? `P2P Direct • ${p2p.rttMs !== null ? `${p2p.rttMs} ms` : 'Live'}`
        : 'P2P • Waiting';
    }

    // Show Play Again banner after Victory Parade plays for a few seconds
    if (renderWorld.winnerIndex !== -1) {
      if (victoryShownForWinner !== renderWorld.winnerIndex) {
        victoryShownForWinner = renderWorld.winnerIndex;
        window.setTimeout(() => {
          if (sim.state.winnerIndex === -1) return;
          const winPlane = sim.state.planes[sim.state.winnerIndex];
          overlayTitle.textContent = `${winPlane.pilotName} Wins the Skies!`;
          overlayDesc.textContent = `Final Score: ${p0.score} – ${p1.score} • Shot Accuracy: ${winPlane.accuracy}%${
            winPlane.perfectRun ? ' • Perfect Untouched Medal!' : ''
          }`;
          overlayCodeRow.hidden = true;
          rematchBtn.hidden = false;
          statusOverlay.hidden = false;
        }, 4500);
      }
    } else {
      victoryShownForWinner = -1;
    }

    if (!renderPaused) {
      const localIdx = sim.mode === 'p2p-guest' ? 1 : 0;
      renderer.renderWorld(renderWorld, renderAlpha, localIdx);
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

void bootstrap();
