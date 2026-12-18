// The events of this run of the server, numbered in order, which the Worker reads from where it left off.

import { randomUUID } from "node:crypto";
import type { AgentEvent, SequencedAgentEvent } from "../shared/agent-server-protocol.ts";

export class EventLog {
    // Names this run, so that the Worker can tell that the numbers started again.
    readonly serverId = randomUUID();
    readonly #events: SequencedAgentEvent[] = [];
    readonly #listeners = new Set<(event: SequencedAgentEvent) => void>();

    append(event: AgentEvent): void {
        const sequenced = { ...event, sequence: this.#events.length };
        this.#events.push(sequenced);
        for (const listener of this.#listeners) listener(sequenced);
    }

    // The events after `sequence`, and then each new one, until `signal` aborts.
    async *read(after: number, signal: AbortSignal): AsyncGenerator<SequencedAgentEvent> {
        const waiting: SequencedAgentEvent[] = this.#events.slice(after + 1);
        let wake: (() => void) | undefined;
        const listener = (event: SequencedAgentEvent) => {
            waiting.push(event);
            wake?.();
        };
        const abort = () => wake?.();
        this.#listeners.add(listener);
        signal.addEventListener("abort", abort);
        try {
            while (!signal.aborted) {
                const event = waiting.shift();
                if (event !== undefined) {
                    yield event;
                    continue;
                }
                await new Promise<void>((resolve) => {
                    wake = resolve;
                });
                wake = undefined;
            }
        } finally {
            this.#listeners.delete(listener);
            signal.removeEventListener("abort", abort);
        }
    }
}
