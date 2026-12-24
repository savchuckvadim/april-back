import { Injectable } from '@nestjs/common';
import { WsService, type WsClientPayload } from '@/core/ws';
import { ReportWaitersStore, type ReportWaitKey } from './report-waiters.store';

/** Событие WS: имя и тело (как `WsService.sendToClient`). */
export interface ReportWsMessage extends WsClientPayload {
    event: string;
    data: unknown;
}

/**
 * «Готово» всем вкладкам (7в плана первой загрузки): запрос, не получивший
 * итог из кэша, записывает свой сокет в набор ждущих ключа
 * (`ReportWaitersStore`); задача шлёт промежуточные ответы, итог и ошибку
 * всем сокетам набора (и сокету самой задачи — на случай сбоя Redis).
 * Промежуточный ответ набор не меняет — ждут дальше; итог и ошибка убирают
 * получивших. Отключившийся сокет убирается при первой же отправке.
 *
 * Вкладка может быть подключена к другому узлу, а набор ждущих общий: на
 * каком бы узле ни шла задача, она видит все сокеты ключа. Поэтому «ушёл» —
 * это «не подключён ни к одному узлу» (`isConnectedAnywhere`), а доставку на
 * другой узел `sendToClient` делает сам. Узел один (без `WS_CLUSTER`) —
 * проверка равна «подключён здесь». Сокету самой задачи ответ уходит без
 * проверки: где он, решает `WsService`.
 * Используется отчётом, статистикой звонков и дайджестом. Без
 * bitrix-состояния.
 */
@Injectable()
export class ReportWaitersNotifier {
    constructor(
        private readonly ws: WsService,
        private readonly waiters: ReportWaitersStore,
    ) {}

    /** Запрос ждёт результат ключа: его сокет получит ответы задачи. */
    async register(
        at: ReportWaitKey,
        socketId: string | undefined,
    ): Promise<void> {
        if (!socketId) return;
        await this.waiters.add(at, socketId);
    }

    /** Промежуточный ответ — всем ждущим ключа (они ждут итог дальше). */
    progress(
        at: ReportWaitKey,
        own: string | undefined,
        message: ReportWsMessage,
    ): Promise<void> {
        return this.deliver(at, own, message, false);
    }

    /** Итог или ошибка — всем ждущим ключа; получившие уходят из набора. */
    finish(
        at: ReportWaitKey,
        own: string | undefined,
        message: ReportWsMessage,
    ): Promise<void> {
        return this.deliver(at, own, message, true);
    }

    private async deliver(
        at: ReportWaitKey,
        own: string | undefined,
        message: ReportWsMessage,
        final: boolean,
    ): Promise<void> {
        const listed = await this.waiters.list(at);
        const ids = new Set(own ? [own, ...listed] : listed);
        const gone: string[] = [];
        for (const id of ids) {
            const online = await this.ws.isConnectedAnywhere(id);
            if (online || id === own) this.ws.sendToClient(id, message);
            if (!online) gone.push(id);
        }
        await this.waiters.remove(at, final ? [...ids] : gone);
    }
}
