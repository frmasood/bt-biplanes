import { joinRoom as joinNostrRoom, selfId } from 'trystero/nostr';
import { joinRoom as joinTorrentRoom } from 'trystero/torrent';
import type { Room } from 'trystero';
import type { PlaneEntity, PlayerInput, SoundEvent, SparkParticle, WorldSnapshot } from '../engine/types';

const APP_ID = 'bt-biplanes-open-p2p-2004-v1';
const GLOBAL_LOBBY_ROOM = 'global-open-sky-lobby';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

export type PublicRoomAdvertisement = {
  code: string;
  hostPeerId: string;
  hostName: string;
  pilotIdx: number;
  winScore: number;
  updatedAt: number;
};

export type GuestInputPacket = {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  fire: boolean;
  ejectSeq: number; // Monotonic counter so edge-triggered eject/chute taps never drop!
};

export interface HostStatePacket {
  world: WorldSnapshot;
  sounds: SoundEvent[];
}

export type MatchHelloPacket = {
  name: string;
  pilotIdx: number;
  winScore: number;
  role: 'host' | 'guest';
};

// Compact tuple wire format (~240 bytes vs ~4,500 bytes full JSON — 16x smaller, zero HoL fragmentation!)
type CompactPlane = [
  number, number, number, number, number, number, number, number, number,
  number, number, number, number, number, number, number, number, number, number,
  number, number, number, number, number, number, number, number
];

interface CompactStateWire {
  t: number; // tick
  w: number; // winScore
  wi: -1 | 0 | 1; // winnerIndex
  sf: number; // scoreFlashTimer
  zx: number; // zeppelinFpX
  zy: number; // zeppelinY
  c: number[]; // [c0x, c0y, c1x, c1y]
  p: [CompactPlane, CompactPlane];
  sp?: number[]; // flat triplets [fpX, fpY, spriteIdx, ...] ONLY for active sparks!
  tn?: [number, 2 | 3, string, number]; // optional taunt
  sn?: SoundEvent[]; // optional sounds
}

function packPlane(pl: PlaneEntity): CompactPlane {
  return [
    pl.state,
    pl.fpX,
    pl.fpY,
    pl.frame,
    pl.speed,
    pl.angle,
    pl.score,
    pl.accuracy,
    pl.damage,
    pl.fireAnim,
    pl.fireCd,
    pl.turnCd,
    pl.dirtHitX,
    pl.dirtHitY,
    pl.dirtHitFrame,
    pl.invincibleTicks,
    pl.pilotState,
    pl.pilotFpX,
    pl.pilotFpY,
    pl.pilotFrame,
    pl.chuteTilt,
    pl.bullets[0].x,
    pl.bullets[0].y,
    pl.bullets[0].angle,
    pl.bullets[1].x,
    pl.bullets[1].y,
    pl.bullets[1].angle,
  ];
}

export function packHostState(pkt: HostStatePacket): string {
  const w = pkt.world;
  const activeSparks: number[] = [];
  for (const sp of w.sparks) {
    if (sp.fpX !== -1) {
      activeSparks.push(sp.fpX, sp.fpY, sp.spriteIdx);
    }
  }
  const wire: CompactStateWire = {
    t: w.tick,
    w: w.winScore,
    wi: w.winnerIndex,
    sf: w.scoreFlashTimer,
    zx: w.zeppelinFpX,
    zy: w.zeppelinY,
    c: [w.clouds[0]?.x ?? 60, w.clouds[0]?.y ?? 40, w.clouds[1]?.x ?? 180, w.clouds[1]?.y ?? 60],
    p: [packPlane(w.planes[0]), packPlane(w.planes[1])],
  };
  if (activeSparks.length > 0) wire.sp = activeSparks;
  if (w.taunt) {
    wire.tn = [w.taunt.portraitIdx, w.taunt.orientation, w.taunt.text, w.taunt.timer];
  }
  if (pkt.sounds.length > 0) wire.sn = pkt.sounds;
  return JSON.stringify(wire);
}

export function unpackHostState(raw: string, template: WorldSnapshot): HostStatePacket {
  const wire = JSON.parse(raw) as CompactStateWire;

  const hydratePlane = (idx: 0 | 1, cp: CompactPlane): PlaneEntity => {
    const base = template.planes[idx];
    const x = cp[1] >> 6;
    const y = cp[2] >> 6;
    return {
      ...base,
      state: cp[0] as PlaneEntity['state'],
      fpX: cp[1],
      fpY: cp[2],
      x,
      y,
      prevX: x,
      prevY: y,
      frame: cp[3],
      speed: cp[4],
      angle: cp[5],
      score: cp[6],
      accuracy: cp[7],
      damage: cp[8],
      fireAnim: cp[9],
      fireCd: cp[10],
      turnCd: cp[11],
      dirtHitX: cp[12],
      dirtHitY: cp[13],
      dirtHitFrame: cp[14],
      invincibleTicks: cp[15],
      pilotState: cp[16] as PlaneEntity['pilotState'],
      pilotFpX: cp[17],
      pilotFpY: cp[18],
      prevPilotX: cp[17] >> 6,
      prevPilotY: cp[18] >> 6,
      pilotFrame: cp[19],
      chuteTilt: cp[20],
      bullets: [
        { x: cp[21], y: cp[22], angle: cp[23], age: cp[22] === 255 ? 0 : 2 },
        { x: cp[24], y: cp[25], angle: cp[26], age: cp[25] === 255 ? 0 : 2 },
      ],
      smoke: base.smoke,
    };
  };

  const sparks: SparkParticle[] = [];
  if (wire.sp) {
    for (let i = 0; i < wire.sp.length; i += 3) {
      sparks.push({
        fpX: wire.sp[i],
        fpY: wire.sp[i + 1],
        vx: 0,
        vy: 0,
        spriteIdx: wire.sp[i + 2],
      });
    }
  }

  const world: WorldSnapshot = {
    tick: wire.t,
    winScore: wire.w,
    winnerIndex: wire.wi,
    scoreFlashTimer: wire.sf,
    zeppelinFpX: wire.zx,
    zeppelinY: wire.zy,
    clouds: [
      { x: wire.c[0], y: wire.c[1], moveLeft: false },
      { x: wire.c[2], y: wire.c[3], moveLeft: true },
    ],
    planes: [hydratePlane(0, wire.p[0]), hydratePlane(1, wire.p[1])],
    sparks,
    taunt: wire.tn
      ? { portraitIdx: wire.tn[0], orientation: wire.tn[1], text: wire.tn[2], timer: wire.tn[3] }
      : null,
  };

  return { world, sounds: wire.sn ?? [] };
}

export class ServerlessP2PManager {
  public readonly myPeerId = selfId;
  public lobbyPeers = new Set<string>();
  public openRooms = new Map<string, PublicRoomAdvertisement>();
  public rttMs: number | null = null;
  public connectedPeerId: string | null = null;

  private lobbyNostr: Room | null = null;
  private lobbyTorrent: Room | null = null;
  private broadcastAdFn: ((ad: PublicRoomAdvertisement) => void)[] = [];
  private adTimer: number | null = null;
  private pruneTimer: number | null = null;
  private currentAd: PublicRoomAdvertisement | null = null;

  private matchRooms: Room[] = [];
  private activeTransportIdx = -1;
  private sendStateFns: ((raw: string, peerId?: string) => void)[] = [];
  private sendInputFns: ((pkt: GuestInputPacket, peerId?: string) => void)[] = [];
  private sendHelloFns: ((pkt: MatchHelloPacket, peerId?: string) => void)[] = [];
  private sendRematchFns: ((n: number, peerId?: string) => void)[] = [];
  private pingTimer: number | null = null;

  public onLobbyUpdate: (() => void) | null = null;
  public onMatchPeerConnected: ((peerId: string) => void) | null = null;
  public onMatchPeerDisconnected: ((peerId: string) => void) | null = null;
  public onMatchHello: ((pkt: MatchHelloPacket, peerId: string) => void) | null = null;
  public onHostStateRaw: ((raw: string) => void) | null = null;
  public onGuestInput: ((pkt: GuestInputPacket) => void) | null = null;
  public onRematchRequest: (() => void) | null = null;

  /** Join the decentralized zero-backend global discovery swarm (Nostr + WebTorrent) */
  public startGlobalLobby(): void {
    if (this.lobbyNostr || this.lobbyTorrent) return;

    const attachLobby = (room: Room) => {
      room.onPeerJoin((id) => {
        this.lobbyPeers.add(id);
        if (this.currentAd) {
          sendAd(this.currentAd, id);
        }
        this.onLobbyUpdate?.();
      });
      room.onPeerLeave((id) => {
        this.lobbyPeers.delete(id);
        for (const [code, ad] of this.openRooms) {
          if (ad.hostPeerId === id) this.openRooms.delete(code);
        }
        this.onLobbyUpdate?.();
      });

      const [sendAd, getAd] = room.makeAction<PublicRoomAdvertisement>('roomAd');
      this.broadcastAdFn.push((ad) => sendAd(ad));

      getAd((ad, peerId) => {
        if (!ad || !ad.code) return;
        if (ad.updatedAt === -1) {
          this.openRooms.delete(ad.code);
        } else {
          this.openRooms.set(ad.code, {
            ...ad,
            hostPeerId: peerId,
            updatedAt: Date.now(),
          });
        }
        this.onLobbyUpdate?.();
      });
    };

    try {
      this.lobbyNostr = joinNostrRoom({ appId: APP_ID, rtcConfig: RTC_CONFIG }, GLOBAL_LOBBY_ROOM);
      attachLobby(this.lobbyNostr);
    } catch (err) {
      console.warn('Nostr lobby init warning:', err);
    }

    try {
      this.lobbyTorrent = joinTorrentRoom({ appId: APP_ID, rtcConfig: RTC_CONFIG }, GLOBAL_LOBBY_ROOM);
      attachLobby(this.lobbyTorrent);
    } catch (err) {
      console.warn('WebTorrent lobby init warning:', err);
    }

    this.pruneTimer = window.setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [code, ad] of this.openRooms) {
        if (now - ad.updatedAt > 10000) {
          this.openRooms.delete(code);
          changed = true;
        }
      }
      if (changed) this.onLobbyUpdate?.();
    }, 3000);
  }

  public advertisePublicRoom(ad: Omit<PublicRoomAdvertisement, 'hostPeerId' | 'updatedAt'>): void {
    this.stopAdvertising();
    this.currentAd = {
      ...ad,
      hostPeerId: this.myPeerId,
      updatedAt: Date.now(),
    };
    const push = () => {
      if (!this.currentAd) return;
      this.currentAd.updatedAt = Date.now();
      for (const fn of this.broadcastAdFn) {
        try {
          fn(this.currentAd);
        } catch {
          // ignore transient channel errors
        }
      }
    };
    push();
    this.adTimer = window.setInterval(push, 2500);
  }

  public stopAdvertising(): void {
    if (this.adTimer !== null) {
      clearInterval(this.adTimer);
      this.adTimer = null;
    }
    if (this.currentAd) {
      const cancelAd: PublicRoomAdvertisement = { ...this.currentAd, updatedAt: -1 };
      for (const fn of this.broadcastAdFn) {
        try {
          fn(cancelAd);
        } catch {
          // ignore
        }
      }
      this.currentAd = null;
    }
  }

  /** Join a 1v1 dogfight room directly P2P over both Nostr & WebTorrent signaling swarms */
  public joinMatchRoom(rawCode: string, hello: MatchHelloPacket): string {
    this.leaveMatchRoom();
    const code =
      rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) ||
      ServerlessP2PManager.generateRoomCode();
    const roomTopic = `match-${code}`;

    const wireRoom = (room: Room, transportIdx: number) => {
      const [sendStateRaw, getStateRaw] = room.makeAction<string>('st');
      const [sendInput, getInput] = room.makeAction<GuestInputPacket>('in');
      const [sendHello, getHello] = room.makeAction<MatchHelloPacket>('hi');
      const [sendPing, getPing] = room.makeAction<number>('pg');
      const [sendPong, getPong] = room.makeAction<number>('po');
      const [sendRematch, getRematch] = room.makeAction<number>('rm');

      this.sendStateFns[transportIdx] = (raw, peer) => sendStateRaw(raw, peer);
      this.sendInputFns[transportIdx] = (pkt, peer) => sendInput(pkt, peer);
      this.sendHelloFns[transportIdx] = (pkt, peer) => sendHello(pkt, peer);
      this.sendRematchFns[transportIdx] = (n, peer) => sendRematch(n, peer);

      room.onPeerJoin((peerId) => {
        const isFirst = !this.connectedPeerId;
        if (!this.connectedPeerId) {
          this.connectedPeerId = peerId;
          this.activeTransportIdx = transportIdx;
          this.stopAdvertising();
        }
        sendHello(hello, peerId);
        if (isFirst) {
          this.onMatchPeerConnected?.(peerId);
        }
      });

      room.onPeerLeave((peerId) => {
        if (this.connectedPeerId === peerId && this.activeTransportIdx === transportIdx) {
          this.connectedPeerId = null;
          this.activeTransportIdx = -1;
          this.rttMs = null;
          this.onMatchPeerDisconnected?.(peerId);
        }
      });

      getHello((pkt, peerId) => {
        if (!this.connectedPeerId) {
          this.connectedPeerId = peerId;
          this.activeTransportIdx = transportIdx;
          this.stopAdvertising();
          this.onMatchPeerConnected?.(peerId);
        }
        if (peerId === this.connectedPeerId && this.activeTransportIdx === transportIdx) {
          this.onMatchHello?.(pkt, peerId);
        }
      });

      getStateRaw((raw, peerId) => {
        if (peerId === this.connectedPeerId && this.activeTransportIdx === transportIdx) {
          this.onHostStateRaw?.(raw);
        }
      });

      getInput((pkt, peerId) => {
        if (peerId === this.connectedPeerId && this.activeTransportIdx === transportIdx) {
          this.onGuestInput?.(pkt);
        }
      });

      getPing((ts, peerId) => {
        sendPong(ts, peerId);
      });

      getPong((ts) => {
        this.rttMs = Math.max(1, Math.round(performance.now() - ts));
      });

      getRematch((_n, peerId) => {
        if (peerId === this.connectedPeerId && this.activeTransportIdx === transportIdx) {
          this.onRematchRequest?.();
        }
      });

      return (ts: number) => {
        if (this.activeTransportIdx === transportIdx && this.connectedPeerId) {
          sendPing(ts, this.connectedPeerId);
        }
      };
    };

    const pingSenders: ((ts: number) => void)[] = [];
    try {
      const r1 = joinNostrRoom({ appId: APP_ID, rtcConfig: RTC_CONFIG }, roomTopic);
      this.matchRooms.push(r1);
      pingSenders.push(wireRoom(r1, 0));
    } catch (e) {
      console.warn('Nostr match room error:', e);
    }

    try {
      const r2 = joinTorrentRoom({ appId: APP_ID, rtcConfig: RTC_CONFIG }, roomTopic);
      this.matchRooms.push(r2);
      pingSenders.push(wireRoom(r2, 1));
    } catch (e) {
      console.warn('Torrent match room error:', e);
    }

    this.pingTimer = window.setInterval(() => {
      if (!this.connectedPeerId) return;
      const now = performance.now();
      for (const sp of pingSenders) {
        try {
          sp(now);
        } catch {
          // ignore
        }
      }
    }, 2000);

    return code;
  }

  public sendHostState(pkt: HostStatePacket): void {
    if (!this.connectedPeerId || this.activeTransportIdx < 0) return;
    const fn = this.sendStateFns[this.activeTransportIdx];
    if (fn) {
      try {
        fn(packHostState(pkt), this.connectedPeerId);
      } catch {
        // ignore transient WebRTC buffer pressure
      }
    }
  }

  public sendGuestInput(inp: PlayerInput, ejectSeq: number): void {
    if (!this.connectedPeerId || this.activeTransportIdx < 0) return;
    const pkt: GuestInputPacket = {
      up: inp.up,
      down: inp.down,
      left: inp.left,
      right: inp.right,
      fire: inp.fire,
      ejectSeq,
    };
    const fn = this.sendInputFns[this.activeTransportIdx];
    if (fn) {
      try {
        fn(pkt, this.connectedPeerId);
      } catch {
        // ignore transient WebRTC buffer pressure
      }
    }
  }

  public sendRematch(): void {
    if (!this.connectedPeerId || this.activeTransportIdx < 0) return;
    try {
      this.sendRematchFns[this.activeTransportIdx]?.(Date.now(), this.connectedPeerId);
    } catch {
      // ignore
    }
  }

  public leaveMatchRoom(): void {
    this.stopAdvertising();
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    for (const r of this.matchRooms) {
      try {
        r.leave();
      } catch {
        // ignore
      }
    }
    this.matchRooms = [];
    this.activeTransportIdx = -1;
    this.sendStateFns = [];
    this.sendInputFns = [];
    this.sendHelloFns = [];
    this.sendRematchFns = [];
    this.connectedPeerId = null;
    this.rttMs = null;
  }

  public destroy(): void {
    this.leaveMatchRoom();
    if (this.pruneTimer !== null) clearInterval(this.pruneTimer);
    this.lobbyNostr?.leave();
    this.lobbyTorrent?.leave();
  }

  public static generateRoomCode(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    const arr = new Uint8Array(6);
    crypto.getRandomValues(arr);
    for (const b of arr) out += alphabet[b % alphabet.length];
    return out;
  }
}
