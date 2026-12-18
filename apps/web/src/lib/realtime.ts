import { useEffect, useSyncExternalStore } from 'react';
import type { ClientToServerEvents, ServerToClientEvents } from '@flowforge/shared-types';
import { io, type Socket } from 'socket.io-client';
import { forgetAccessToken, getAccessToken } from './api';

export type RealtimeSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: RealtimeSocket | undefined;
let users = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

/**
 * One shared connection (api spec §4). The handshake reads the access token each time it
 * connects, so a reconnect after the token expired sends a fresh one.
 */
export function getSocket(): RealtimeSocket {
  if (!socket) {
    const created: RealtimeSocket = io({
      path: '/socket.io',
      autoConnect: false,
      transports: ['websocket'],
      auth: (send) => {
        getAccessToken().then(
          (token) => send({ token }),
          () => send({}),
        );
      },
    });
    created.on('connect', notify);
    created.on('disconnect', notify);
    created.on('connect_error', (error) => {
      notify();
      if (error.message !== 'UNAUTHENTICATED') return; // socket.io retries by itself
      // Token expired: refresh on the next handshake, and retry once things settle.
      forgetAccessToken();
      setTimeout(() => created.connect(), 1000);
    });
    socket = created;
  }
  return socket;
}

/** Keeps the shared socket connected while at least one component uses it. */
export function useSocket(): RealtimeSocket {
  const current = getSocket();
  useEffect(() => {
    users += 1;
    if (users === 1) current.connect();
    return () => {
      users -= 1;
      if (users === 0) current.disconnect();
    };
  }, [current]);
  return current;
}

export function useSocketConnected(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => socket?.connected ?? false,
    () => false,
  );
}

/** Test helper: forget the shared socket. */
export function resetSocketForTests() {
  socket?.disconnect();
  socket = undefined;
  users = 0;
}
