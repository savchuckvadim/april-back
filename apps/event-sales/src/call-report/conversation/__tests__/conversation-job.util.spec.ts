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
    it('собирается из домена, главной записи и числа записей', () => {
        expect(conversationJobId(DOMAIN, 42, 3)).toBe(
            `call-report:${DOMAIN}:analyze:conversation-42-3`,
        );
    });

    it('вырос состав — другой номер, тот же состав — тот же номер', () => {
        expect(conversationJobId(DOMAIN, 42, 2)).toBe(
            conversationJobId(DOMAIN, 42, 2),
        );
        expect(conversationJobId(DOMAIN, 42, 2)).not.toBe(
            conversationJobId(DOMAIN, 42, 3),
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
                entityType: 'company',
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

    it('лид: тип сущности сохраняется', () => {
        const payload = mainAnalyzePayload(
            analyzePayload('1'),
            makeRow(2, { activityId: '502', entityType: 'lead' }),
        );

        expect(payload?.entityType).toBe('lead');
    });
});
