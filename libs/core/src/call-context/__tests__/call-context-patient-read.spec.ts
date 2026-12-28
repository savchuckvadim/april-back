import {
    CALL_CLASS,
    getCallContext,
    runAsInteractive,
    runAsManagerAction,
    runAsPatientRead,
} from '../call-context';

describe('runAsPatientRead — чтение, которое ждёт конца всплеска 5xx', () => {
    it('копия контекста с паузами: класс, признаки и таймаут прежние, снаружи пауз нет', () => {
        const [inner, outer] = runAsManagerAction(() =>
            runAsInteractive(
                'queue:event-sales-flow',
                () => [
                    runAsPatientRead([3_000, 10_000], () => getCallContext()),
                    getCallContext(),
                ],
                { requestTimeoutMs: 90_000 },
            ),
        );

        expect(inner).toEqual({
            callClass: CALL_CLASS.interactive,
            source: 'queue:event-sales-flow',
            managerAction: true,
            requestTimeoutMs: 90_000,
            transientPausesMs: [3_000, 10_000],
        });
        expect(outer).not.toHaveProperty('transientPausesMs');
    });

    it('паузы видны и после await внутри чтения', async () => {
        const pauses = await runAsPatientRead([1], async () => {
            await Promise.resolve();
            return getCallContext().transientPausesMs;
        });
        expect(pauses).toEqual([1]);
    });
});
