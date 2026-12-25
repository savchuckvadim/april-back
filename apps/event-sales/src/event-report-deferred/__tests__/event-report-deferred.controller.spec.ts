import {
    CALL_CLASS,
    CallContext,
    canWaitLong,
    getCallContext,
    goesAheadOfBackground,
    runWithCallContext,
} from '@lib/core/call-context';
import { EventReportDeferredController } from '../controllers/event-report-deferred.controller';
import { EventReportDeferredRequestDto } from '../dto/event-report-deferred.dto';

/**
 * Хвост отчёта — действие менеджера: за кронами в очереди к Битриксу не
 * стоит. Но ответа ждёт HTTP-соединение, поэтому долгой паузы на лимите
 * метода нет: шаг вернётся в `pending`, браузер повторит.
 */
describe('EventReportDeferredController', () => {
    it('хвост отчёта идёт впереди фона, но соединение долгой паузой не держит', async () => {
        const contexts: CallContext[] = [];
        const controller = new EventReportDeferredController({
            execute: () => {
                contexts.push({ ...getCallContext() });
                return Promise.resolve({ steps: [], pending: [] });
            },
        } as never);

        await runWithCallContext(
            {
                callClass: CALL_CLASS.background,
                source: 'http:flow/deferred',
                answersHttpRequest: true,
            },
            () =>
                controller.deferred({
                    domain: 'a.bitrix24.ru',
                    payload: { domain: 'a.bitrix24.ru' },
                } as EventReportDeferredRequestDto),
        );

        const [context] = contexts;
        expect(context).toMatchObject({ callClass: CALL_CLASS.background });
        expect(goesAheadOfBackground(context)).toBe(true);
        expect(canWaitLong(context)).toBe(false);
    });
});
