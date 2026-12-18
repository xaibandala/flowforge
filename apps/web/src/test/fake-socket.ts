/** Stand-in for the shared Socket.IO client in component tests. */
export class FakeSocket {
  connected = true;
  readonly sent: { event: string; body: unknown }[] = [];
  private readonly listeners = new Map<string, Set<(payload: unknown) => void>>();

  on(event: string, listener: (payload: unknown) => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(listener);
    return this;
  }

  off(event: string, listener: (payload: unknown) => void) {
    this.listeners.get(event)?.delete(listener);
    return this;
  }

  emit(event: string, body: unknown, ack?: (result: unknown) => void) {
    this.sent.push({ event, body });
    ack?.({ ok: true });
    return this;
  }

  /** Delivers a server event to the listeners. */
  receive(event: string, payload: unknown) {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener(payload);
  }
}
