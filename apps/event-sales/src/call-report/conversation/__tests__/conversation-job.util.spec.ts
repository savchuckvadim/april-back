import {
    conversationJobId,
    mainAnalyzePayload,
} from '../conversation-job.util';
import {
    analyzePayload,
    conversationRows,
} from './conversation-analysis.fixture';
import { DOMAIN, makeRow } from './conversation-source.fixture';

describe('conversationJobId', () => {
    it('собирается из домена, главной записи и всего состава', () => {
        expect(conversationJobId(DOMAIN, 42, [40, 41, 42])).toBe(
            `call-report:${DOMAIN}:analyze:conversation-42-40_41_42`,
        );
    });

    it('вырос состав — другой номер, тот же состав — тот же номер', () => {
        expect(conversationJobId(DOMAIN, 42, [41, 42])).toBe(
            conversationJobId(DOMAIN, 42, ['41', '42']),
        );
        expect(conversationJobId(DOMAIN, 42, [41, 42])).not.toBe(
            conversationJobId(DOMAIN, 42, [40, 41, 42]),
        );
    });

    it('тот же главный и то же число записей, но другой состав — другой номер (задание не отбрасывается)', () => {
        expect(conversationJobId(DOMAIN, 42, [40, 42])).not.toBe(
            conversationJobId(DOMAIN, 42, [41, 42]),
        );
    });
});

describe('mainAnalyzePayload', () => {
    const main = conversationRows(2)[1];

    it('адрес звонка, сущность и время берутся из строки главной записи, флаги и домен — из задания', () => {
        const payload = mainAnalyzePayload(
            analyzePayload('1', { ignoreDurationGate: true }),
            main,
        );

        expect(payload).toEqual({
            domain: DOMAIN,
            activityId: 502,
            dealId: 9001,
            entityType: 'deal',
            callId: 'call-2',
            callStartedAtIso: main.callStartedAt?.toISOString(),
            durationSec: 60,
            callerUserId: 17,
            createSmartItem: true,
            ignoreDurationGate: true,
            transcriptionId: '2',
        });
    });

    it('активность и сущность — не числа (старая строка): задание не собрать', () => {
        const early = analyzePayload('1');

        expect(
            mainAnalyzePayload(early, makeRow(2, { activityId: 'act-2' })),
        ).toBeNull();
        expect(
            mainAnalyzePayload(early, makeRow(2, { activityId: null })),
        ).toBeNull();
        expect(
            mainAnalyzePayload(
                early,
                makeRow(2, { activityId: '502', entityId: null }),
            ),
        ).toBeNull();
    });

    it('чужой тип сущности и пустые необязательные поля не попадают в задание', () => {
        const payload = mainAnalyzePayload(
            analyzePayload('1'),
            makeRow(2, {
                activityId: '502',
                entityType: 'smart',
                callId: null,
                callStartedAt: null,
                durationSec: null,
                userId: null,
            }),
        );

        expect(payload).toMatchObject({
            activityId: 502,
            dealId: 9001,
            transcriptionId: '2',
        });
        expect(payload?.entityType).toBeUndefined();
        expect(payload?.callId).toBeUndefined();
        expect(payload?.callStartedAtIso).toBeUndefined();
        expect(payload?.durationSec).toBeUndefined();
        expect(payload?.callerUserId).toBeUndefined();
    });

    it('звонок без сделки: компания и контакт остаются собой, а не становятся «сделкой по умолчанию»', () => {
        for (const entityType of ['company', 'contact'] as const) {
            const payload = mainAnalyzePayload(
                analyzePayload('1'),
                makeRow(2, { activityId: '502', entityType }),
            );

            expect(payload?.entityType).toBe(entityType);
        }
    });

    it('догон прошлого: «без карточки» и «без алертов» переходят в задание главной записи', () => {
        const flagged = mainAnalyzePayload(
            analyzePayload('1', { skipCard: true, skipAlerts: true }),
            main,
        );
        const plain = mainAnalyzePayload(analyzePayload('1'), main);

        expect(flagged).toMatchObject({ skipCard: true, skipAlerts: true });
        expect(plain).not.toHaveProperty('skipCard');
        expect(plain).not.toHaveProperty('skipAlerts');
    });

    it('карточки выключены на портале: главная запись (сделка) тоже без карточки и без базового элемента', () => {
        const payload = mainAnalyzePayload(
            analyzePayload('1', { createSmartItem: false, skipCard: true }),
            main,
        );

        expect(payload).toMatchObject({
            entityType: 'deal',
            createSmartItem: false,
            skipCard: true,
        });
        expect(payload).not.toHaveProperty('skipAlerts');
    });

    it('лид: тип сущности сохраняется', () => {
        const payload = mainAnalyzePayload(
            analyzePayload('1'),
            makeRow(2, { activityId: '502', entityType: 'lead' }),
        );

        expect(payload?.entityType).toBe('lead');
    });
});
