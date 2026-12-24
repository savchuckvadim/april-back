import { BITRIX_LANE_WAITER_TTL_MS } from '../bitrix-portal-lane.config';
import {
    BITRIX_LANE_TAKE,
    BitrixLaneMarkInput,
    BitrixLaneStore,
    BitrixLaneTake,
    BitrixLaneTakeInput,
} from '../bitrix-lane.store';

interface PortalLaneState {
    slot: { token: string; expiresAt: number } | null;
    /** Человек в полёте: токен → срок отметки. */
    interactive: Map<string, number>;
    /** Очередь: токен → номер прихода. */
    queue: Map<string, number>;
    /** Живость ждущих: токен → срок без опроса. */
    alive: Map<string, number>;
    seq: number;
}

/**
 * Хранилище места в памяти — для тестов сервиса. Повторяет правила
 * скриптов Redis (bitrix-lane.lua.ts) один в один: очередь по номеру
 * прихода, вычёркивание ушедших, человек в полёте, аренда со сроком.
 * `failing` — Redis «упал»: каждый метод бросает ошибку.
 */
export class MemoryBitrixLaneStore extends BitrixLaneStore {
    failing = false;
    /** Кому и в каком порядке доставалось место. */
    readonly takenBy: string[] = [];
    private readonly portals = new Map<string, PortalLaneState>();

    takeSlot(input: BitrixLaneTakeInput): Promise<BitrixLaneTake> {
        return this.run(() => this.take(input));
    }

    releaseSlot(domain: string, token: string): Promise<boolean> {
        return this.run(() => {
            const state = this.state(domain);
            if (state.slot?.token !== token) return false;
            state.slot = null;
            return true;
        });
    }

    leaveQueue(domain: string, token: string): Promise<void> {
        return this.run(() => {
            const state = this.state(domain);
            state.queue.delete(token);
            state.alive.delete(token);
        });
    }

    markInteractive(input: BitrixLaneMarkInput): Promise<void> {
        return this.run(() => {
            const state = this.state(input.domain);
            this.dropExpired(state.interactive, input.nowMs);
            state.interactive.set(input.token, input.nowMs + input.leaseMs);
        });
    }

    unmarkInteractive(domain: string, token: string): Promise<void> {
        return this.run(() => {
            this.state(domain).interactive.delete(token);
        });
    }

    /** Место сейчас занято (с учётом срока аренды). */
    slotHolder(domain: string, nowMs: number): string | null {
        const slot = this.state(domain).slot;
        return slot && slot.expiresAt > nowMs ? slot.token : null;
    }

    /** Сколько фоновых запросов стоит в очереди. */
    queueLength(domain: string): number {
        return this.state(domain).queue.size;
    }

    /** Сколько отметок человека в полёте (включая протухшие). */
    interactiveCount(domain: string): number {
        return this.state(domain).interactive.size;
    }

    private take({
        domain,
        token,
        nowMs,
        leaseMs,
    }: BitrixLaneTakeInput): BitrixLaneTake {
        const state = this.state(domain);
        if (!state.queue.has(token)) {
            state.seq += 1;
            state.queue.set(token, state.seq);
        }
        state.alive.set(token, nowMs + BITRIX_LANE_WAITER_TTL_MS);

        for (const [member, expiresAt] of state.alive) {
            if (expiresAt <= nowMs) {
                state.queue.delete(member);
                state.alive.delete(member);
            }
        }
        const head = [...state.queue.entries()].sort((a, b) => a[1] - b[1])[0];
        if (head?.[0] !== token) return BITRIX_LANE_TAKE.queued;

        this.dropExpired(state.interactive, nowMs);
        if (state.interactive.size > 0) return BITRIX_LANE_TAKE.interactive;

        if (state.slot && state.slot.expiresAt > nowMs) {
            return BITRIX_LANE_TAKE.busy;
        }
        state.slot = { token, expiresAt: nowMs + leaseMs };
        state.queue.delete(token);
        state.alive.delete(token);
        this.takenBy.push(token);
        return BITRIX_LANE_TAKE.taken;
    }

    private dropExpired(marks: Map<string, number>, nowMs: number): void {
        for (const [member, expiresAt] of marks) {
            if (expiresAt <= nowMs) marks.delete(member);
        }
    }

    private state(domain: string): PortalLaneState {
        let state = this.portals.get(domain);
        if (!state) {
            state = {
                slot: null,
                interactive: new Map(),
                queue: new Map(),
                alive: new Map(),
                seq: 0,
            };
            this.portals.set(domain, state);
        }
        return state;
    }

    private run<T>(work: () => T): Promise<T> {
        if (this.failing) {
            return Promise.reject(new Error('Connection is closed.'));
        }
        return Promise.resolve(work());
    }
}
