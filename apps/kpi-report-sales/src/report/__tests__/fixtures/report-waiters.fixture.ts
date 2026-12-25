import { ReportWaitersNotifier } from '../../services/report-waiters.notifier';
import type { ReportWaitKey } from '../../services/report-waiters.store';

const keyOf = (at: ReportWaitKey): string =>
    `${at.app}:${at.domain}:${at.resultKey}`;

/** Набор сокетов, ждущих ключ, в памяти (вместо Redis). */
export class MemoryReportWaiters {
    readonly sets = new Map<string, Set<string>>();

    add = jest.fn((at: ReportWaitKey, socketId: string) => {
        this.of(at).add(socketId);
        return Promise.resolve();
    });

    list = jest.fn((at: ReportWaitKey) => Promise.resolve([...this.of(at)]));

    remove = jest.fn((at: ReportWaitKey, socketIds: readonly string[]) => {
        for (const id of socketIds) this.of(at).delete(id);
        return Promise.resolve();
    });

    /** Кто сейчас ждёт ключ. */
    of(at: ReportWaitKey): Set<string> {
        const key = keyOf(at);
        const found = this.sets.get(key);
        if (found) return found;
        const created = new Set<string>();
        this.sets.set(key, created);
        return created;
    }
}

/** WS в тестах: отправка — мок; «подключён» не задан — подключены все. */
export interface TestWs {
    sendToClient: jest.Mock;
    isConnected?: (socketId: string) => boolean;
}

/** Рассылка ждущим ключа поверх мока WS и набора в памяти. */
export const notifierFor = (
    ws: TestWs,
    waiters: MemoryReportWaiters = new MemoryReportWaiters(),
): ReportWaitersNotifier =>
    new ReportWaitersNotifier(
        {
            sendToClient: ws.sendToClient,
            isConnected: ws.isConnected ?? (() => true),
        } as never,
        waiters as never,
    );
