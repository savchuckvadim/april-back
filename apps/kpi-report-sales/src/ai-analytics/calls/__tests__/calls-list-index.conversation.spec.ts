import type { DatedEarlyRecord, DatedLiteRow } from '@lib/sales-ai-analytics';
import type { PBXService } from '@/modules/pbx';
import type { AiAnalyticsCacheService } from '../../cache/ai-analytics-cache.service';
import type { CallsLoader } from '../../domain/loaders/calls.loader';
import type { SettingsLoader } from '../../domain/loaders/settings.loader';
import type { AiAnalyticsFeedbackStore } from '../../store/ai-analytics-feedback.store';
import { buildCallListRows } from '../calls-list-index.mapper';
import { CallListIndexLoader } from '../calls-list-index.loader';

const liteOf = (
    transcriptionId: string,
    fields: Partial<DatedLiteRow> = {},
): DatedLiteRow => ({
    transcriptionId,
    managerId: '447',
    callStartedAt: new Date('2026-11-10T08:00:00.000Z'),
    durationSec: 95.6,
    callType: 'cold',
    analysisPresent: true,
    score: 64,
    nextStep: null,
    riskFlags: [],
    coachingPriority: null,
    sections: [],
    objections: [],
    versions: null,
    ...fields,
});

const earlyOf = (
    transcriptionId: string,
    fields: Partial<DatedEarlyRecord> = {},
): DatedEarlyRecord => ({
    transcriptionId,
    managerId: '447',
    callStartedAt: new Date('2026-11-10T07:00:00.000Z'),
    durationSec: 720,
    callType: 'presentation',
    mainTranscriptionId: '2',
    order: 1,
    ...fields,
});

/** Разговор из двух записей: ранняя №1 (12 минут) и главная №2 (2 минуты, всего 14). */
const conversationMain = (): DatedLiteRow =>
    liteOf('2', {
        callStartedAt: new Date('2026-11-10T07:13:00.000Z'),
        durationSec: 840,
        callType: 'presentation',
        conversation: { records: 2, ownDurationSec: 120 },
    });

describe('buildCallListRows: разговор из нескольких записей', () => {
    it('главная запись — один звонок с числом записей и длительностью всего разговора', () => {
        const { rows } = buildCallListRows(
            [conversationMain()],
            [earlyOf('1')],
        );

        const main = rows.find(row => row.transcriptionId === '2');
        expect(main).toMatchObject({
            durationSec: 840,
            recordsCount: 2,
            aiScore: 6.4,
        });
        expect(main).not.toHaveProperty('mainTranscriptionId');
    });

    it('ранняя запись — отдельная строка без оценки, бейджей и пунктов, с номером главной', () => {
        const { rows } = buildCallListRows(
            [conversationMain()],
            [earlyOf('1')],
        );

        const early = rows.find(row => row.transcriptionId === '1');
        expect(early).toEqual({
            transcriptionId: '1',
            managerId: '447',
            startedAt: '2026-11-10T07:00:00.000Z',
            durationSec: 720,
            callType: 'presentation',
            aiScore: null,
            badges: [],
            points: '',
            mainTranscriptionId: '2',
            recordOrder: 1,
        });
        expect(early).not.toHaveProperty('recordsCount');
    });

    it('строки идут по времени, новые сверху, ранние вперемешку со звонками', () => {
        const { rows } = buildCallListRows(
            [
                liteOf('3', {
                    callStartedAt: new Date('2026-11-11T09:00:00.000Z'),
                }),
                conversationMain(),
            ],
            [earlyOf('1')],
        );

        expect(rows.map(row => row.transcriptionId)).toEqual(['3', '2', '1']);
    });

    it('ранняя запись коды пунктов методики не добавляет, а свои статусы — «не проверялся»', () => {
        const { rows, pointCodes } = buildCallListRows(
            [
                liteOf('2', {
                    methodology: {
                        code: 'polyansky',
                        checkpointsDone: null,
                        checkpointsTotal: null,
                        spiralsFull: null,
                        spiralsMinFull: null,
                        dealProgress: null,
                        capsApplied: 0,
                        points: [{ code: 'pres.a', status: 'missed' }],
                    },
                }),
            ],
            [earlyOf('1')],
        );

        expect(pointCodes).toEqual(['pres.a']);
        expect(rows.find(row => row.transcriptionId === '1')?.points).toBe('-');
    });

    it('ранние записи не переданы или набор без новых полей — строки те же, что раньше', () => {
        const withoutEarly = buildCallListRows([liteOf('1')]);
        const emptyEarly = buildCallListRows([liteOf('1')], []);

        expect(emptyEarly).toEqual(withoutEarly);
        // Ни одного нового ключа: набор и порядок полей прежние.
        expect(Object.keys(withoutEarly.rows[0])).toEqual([
            'transcriptionId',
            'managerId',
            'startedAt',
            'durationSec',
            'callType',
            'aiScore',
            'badges',
            'points',
        ]);
        expect(withoutEarly.rows[0]).toMatchObject({
            durationSec: 96,
            aiScore: 6.4,
            points: '',
        });
    });

    it('мусор в поле разговора: число записей не число — строка как у обычного звонка', () => {
        const broken = liteOf('1', {
            conversation: { records: 'два' } as never,
        });

        const { rows } = buildCallListRows([broken]);

        expect(rows[0]).not.toHaveProperty('recordsCount');
    });
});

describe('CallListIndexLoader: ранние записи в выборке периода', () => {
    const harness = (early: DatedEarlyRecord[]) => {
        const calls = {
            loadLiteWithEarly: jest.fn(() =>
                Promise.resolve({
                    rows: [conversationMain()],
                    earlyRecords: early,
                }),
            ),
        };
        const cache = {
            getJson: jest.fn(() => Promise.resolve(null)),
            setVolatileJson: jest.fn(() => Promise.resolve()),
            remember: jest.fn(
                async (
                    _key: string,
                    _ttl: number,
                    compute: () => Promise<unknown>,
                ) => ({
                    value: await compute(),
                    fromCache: false,
                }),
            ),
        };
        const pbx = {
            init: jest.fn(() =>
                Promise.resolve({
                    bitrix: {
                        user: {
                            get: jest.fn(() =>
                                Promise.resolve({
                                    result: [
                                        {
                                            ID: '447',
                                            NAME: 'Мария',
                                            LAST_NAME: 'Иванова',
                                        },
                                        {
                                            ID: '512',
                                            NAME: 'Пётр',
                                            LAST_NAME: 'Сидоров',
                                        },
                                    ],
                                }),
                            ),
                        },
                    },
                }),
            ),
        };
        const loader = new CallListIndexLoader(
            {
                load: jest.fn(() =>
                    Promise.resolve({
                        calendar: { timeZone: 'Europe/Moscow' },
                    }),
                ),
            } as unknown as SettingsLoader,
            calls as unknown as CallsLoader,
            {
                listInPeriod: jest.fn(() => Promise.resolve([])),
            } as unknown as AiAnalyticsFeedbackStore,
            pbx as unknown as PBXService,
            cache as unknown as AiAnalyticsCacheService,
        );
        return { loader, pbx };
    };

    it('выборка несёт звонок и ранние записи; менеджеры ранних записей — в именах', async () => {
        const { loader, pbx } = harness([
            earlyOf('1'),
            earlyOf('0', { managerId: '512', mainTranscriptionId: '9' }),
        ]);

        const index = await loader.load(
            'gsr.bitrix24.ru',
            '2026-11-01',
            '2026-11-19',
        );

        expect(index.rows.map(row => row.transcriptionId).sort()).toEqual([
            '0',
            '1',
            '2',
        ]);
        expect(pbx.init).toHaveBeenCalledTimes(1);
        expect(index.managerNames).toEqual({
            '447': 'Иванова Мария',
            '512': 'Сидоров Пётр',
        });
    });

    it('без ранних записей выборка прежняя', async () => {
        const { loader } = harness([]);

        const index = await loader.load(
            'gsr.bitrix24.ru',
            '2026-11-01',
            '2026-11-19',
        );

        expect(index.rows.map(row => row.transcriptionId)).toEqual(['2']);
    });
});
