import { joinRoom as joinNostrRoom, selfId } from 'trystero/nostr';
import { joinRoom as joinTorrentRoom } from 'trystero/torrent';
import type { Room } from 'trystero';
import type { PlayerInput, SoundEvent, WorldSnapshot } from '../engine/types';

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
  private sendStateFns: ((pkt: HostStatePacket, peerId?: string) => void)[] = [];
  private sendInputFns: ((pkt: GuestInputPacket, peerId?: string) => void)[] = [];
  private sendHelloFns: ((pkt: MatchHelloPacket, peerId?: string) => void)[] = [];
  private sendRematchFns: ((n: number, peerId?: string) => void)[] = [];
  private pingTimer: number | null = null;

  public onLobbyUpdate: (() => void) | null = null;
  public onMatchPeerConnected: ((peerId: string) => void) | null = null;
  public onMatchPeerDisconnected: ((peerId: string) => void) | null = null;
  public onMatchHello: ((pkt: MatchHelloPacket, peerId: string) => void) | null = null;
  public onHostState: ((pkt: HostStatePacket) => void) | null = null;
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
    const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || ServerlessP2PManager.generateRoomCode();
    const roomTopic = `match-${code}`;

    const wireRoom = (room: Room, transportIdx: number) => {
      const [sendStateRaw, getStateRaw] = room.makeAction<string>('st');
      const [sendInput, getInput] = room.makeAction<GuestInputPacket>('in');
      const [sendHello, getHello] = room.makeAction<MatchHelloPacket>('hi');
      const [sendPing, getPing] = room.makeAction<number>('pg');
      const [sendPong, getPong] = room.makeAction<number>('po');
      const [sendRematch, getRematch] = room.makeAction<number>('rm');

      this.sendStateFns[transportIdx] = (pkt, peer) => sendStateRaw(JSON.stringify(pkt), peer);
      this.sendInputFns[transportIdx] = (pkt, peer) => sendInput(pkt, peer);
      this.sendHelloFns[transportIdx] = (pkt, peer) => sendHello(pkt, peer);
      this.sendRematchFns[transportIdx] = (n, peer) => sendRematch(n, peer);

      room.onPeerJoin((peerId) => {
        const isFirst = !this.connectedPeerId;
        if (!this.connectedPeerId) {
          this.connectedPeerId = peerId;
          this.activeTransportIdx = transportIdx;
          // Once matched 1v1, unlist from open public rooms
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
          try {
            this.onHostState?.(JSON.parse(raw) as HostStatePacket);
          } catch {
            // ignore malformed packet
          }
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
        fn(pkt, this.connectedPeerId);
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
