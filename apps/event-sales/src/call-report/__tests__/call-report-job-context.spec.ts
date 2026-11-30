import { callReportJobCallContext } from '../queue/call-report-job-context';

describe('callReportJobCallContext — подпись джобов разбора звонков', () => {
    it('звонок по сделке: портал, сделка и кто звонил', () => {
        expect(
            callReportJobCallContext({
                domain: 'gsr.bitrix24.ru',
                dealId: 26735,
                callerUserId: 325,
            }),
        ).toEqual({
            domain: 'gsr.bitrix24.ru',
            entity: { type: 'deal', id: '26735' },
            actor: { userId: 325 },
        });
    });

    it('звонок по лиду: в dealId лежит id лида', () => {
        expect(
            callReportJobCallContext({
                domain: 'gsr.bitrix24.ru',
                dealId: 42,
                entityType: 'lead',
            }).entity,
        ).toEqual({ type: 'lead', id: '42' });
    });

    it.each([
        ['company', 'company'],
        ['contact', 'contact'],
    ] as const)(
        'звонок по сущности «%s»: подпись — эта сущность',
        (entityType, type) => {
            expect(
                callReportJobCallContext({
                    domain: 'gsr.bitrix24.ru',
                    dealId: 22,
                    entityType,
                }).entity,
            ).toEqual({ type, id: '22' });
        },
    );

    it('звонок без сущности — подписи карточки нет', () => {
        expect(
            callReportJobCallContext({
                domain: 'gsr.bitrix24.ru',
                dealId: 0,
                entityType: 'none',
            }).entity,
        ).toBeUndefined();
    });

    it('джоб по порталу (догон, переразбор) — только портал', () => {
        expect(callReportJobCallContext({ domain: 'gsr.bitrix24.ru' })).toEqual(
            { domain: 'gsr.bitrix24.ru', entity: undefined, actor: undefined },
        );
    });
});
