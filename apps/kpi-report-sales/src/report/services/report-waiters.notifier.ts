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
 * Отправка — в сокеты этого процесса (`WsService` без общего адаптера
 * socket.io): сокет, подключённый к другому узлу, отсюда не достать, для
 * него остаётся опрос; поэтому «не подключён здесь» значит «ушёл». Набор при
 * этом общий: на каком бы узле ни шла задача, она видит все сокеты ключа.
 * Сокету самой задачи ответ уходит, как раньше, без этой проверки — где он,
 * решает `WsService`. Появится у `WsService` доставка на другие узлы —
 * проверку «подключён» брать оттуда же, иначе ждущие на других узлах будут
 * считаться ушедшими.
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
            const here = this.ws.isConnected(id);
            if (here || id === own) this.ws.sendToClient(id, message);
            if (!here) gone.push(id);
        }
        await this.waiters.remove(at, final ? [...ids] : gone);
    }
}
