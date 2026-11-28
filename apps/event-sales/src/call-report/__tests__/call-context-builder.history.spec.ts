import { CallContextBuilderService } from '../services/call-context-builder.service';
import { CALL_HISTORY_LOOKUP_LIMIT } from '../services/call-context-history.const';
import type { HistoryAiRecord } from '../services/call-context-history-result.util';
import type { HistoryRow } from '../services/call-context-history.util';
import {
    analysisRecord,
    fullAnalysis,
    markerRecord,
    previousRow,
    resetRecordIds,
    resumeRecord,
    supersededAnalysis,
} from './call-context-history.fixture';

const DOMAIN = 'test.bitrix24.ru';

const currentRow = {
    id: '115',
    domain: DOMAIN,
    activityId: '901',
    entityType: 'deal',
    entityId: '555',
    callStartedAt: new Date('2026-08-05T10:00:00Z'),
    text: 'текст',
};

/**
 * Построитель паспорта с одной живой частью — историей: CRM недоступна
 * (паспорт naked), хранилище и ais отдают заданные строки и записи.
 */
function makeBuilder(options: {
    previous?: HistoryRow[];
    records?: HistoryAiRecord[];
    recordsError?: boolean;
}) {
    const transcriptionStore = {
        findRecentByEntity: jest.fn().mockResolvedValue(options.previous ?? []),
    };
    const aiService = {
        findByTranscriptionIds: options.recordsError
            ? jest.fn().mockRejectedValue(new Error('db down'))
            : jest.fn().mockResolvedValue(options.records ?? []),
    };
    const service = new CallContextBuilderService(
        {
            init: jest.fn().mockRejectedValue(new Error('portal down')),
        } as never,
        transcriptionStore as never,
        aiService as never,
        {
            getClient: () => ({
                get: jest.fn().mockResolvedValue(null),
                set: jest.fn().mockResolvedValue('OK'),
            }),
        } as never,
        { resolve: jest.fn() } as never,
        {
            resolve: jest.fn().mockResolvedValue({ ownOrgNames: [] }),
        } as never,
    );

    return { service, transcriptionStore, aiService };
}

describe('CallContextBuilderService: история прошлых звонков из разбора', () => {
    beforeEach(resetRecordIds);

    it('хранилище опрашивается с запасом, а не на три звонка', async () => {
        const { service, transcriptionStore } = makeBuilder({});

        await service.build(currentRow as never);

        expect(transcriptionStore.findRecentByEntity).toHaveBeenCalledWith(
            DOMAIN,
            'deal',
            '555',
            '115',
            CALL_HISTORY_LOOKUP_LIMIT,
        );
        expect(CALL_HISTORY_LOOKUP_LIMIT).toBeGreaterThan(3);
    });

    it('итог — из разбора; нет разбора — из резюме шага; нет ничего — пусто', async () => {
        const { service } = makeBuilder({
            previous: [
                previousRow('90', '2026-08-01T09:00:00Z'),
                previousRow('80', '2026-07-20T09:00:00Z'),
                previousRow('70', '2026-07-10T09:00:00Z'),
            ],
            records: [
                analysisRecord('90', fullAnalysis()),
                resumeRecord('90', 'Резюме шага не нужно: есть разбор'),
                resumeRecord('80', 'Обещали выслать КП в среду'),
            ],
        });

        const passport = await service.build(currentRow as never);

        expect(passport.history).toEqual([
            {
                startedAt: '2026-08-01T09:00:00.000Z',
                resume: 'Клиент просил прислать КП на трёх сотрудников.',
                outcome: 'Перезвон с датой',
                nextStep: {
                    set: true,
                    description: 'Созвониться и обсудить КП',
                    date: '2026-08-12',
                },
            },
            {
                startedAt: '2026-07-20T09:00:00.000Z',
                resume: 'Обещали выслать КП в среду',
                outcome: null,
                nextStep: null,
            },
            {
                startedAt: '2026-07-10T09:00:00.000Z',
                resume: null,
                outcome: null,
                nextStep: null,
            },
        ]);
    });

    it('в промпте: итог из разбора, резюме шага как раньше, «резюме отсутствует»', async () => {
        const { service } = makeBuilder({
            previous: [
                previousRow('90', '2026-08-01T09:00:00Z'),
                previousRow('80', '2026-07-20T09:00:00Z'),
                previousRow('70', '2026-07-10T09:00:00Z'),
            ],
            records: [
                analysisRecord('90', fullAnalysis()),
                resumeRecord('80', 'Обещали выслать КП в среду'),
            ],
        });

        const passport = await service.build(currentRow as never);
        const bullets = service
            .renderForPrompt(passport)
            .split('\n')
            .filter(line => /^ {2}• \[/.test(line));

        expect(bullets).toHaveLength(3);
        expect(bullets[0]).toMatch(
            /Клиент просил прислать КП на трёх сотрудников\. Итог: Перезвон с датой\. Договорились: Созвониться и обсудить КП \(12\.08\.2026\)\.$/,
        );
        expect(bullets[1]).toMatch(/Обещали выслать КП в среду$/);
        expect(bullets[2]).toMatch(/резюме отсутствует$/);
    });

    it('замещённый разбор не берётся: действующий новее', async () => {
        const { service } = makeBuilder({
            previous: [previousRow('90', '2026-08-01T09:00:00Z')],
            records: [
                supersededAnalysis(
                    '90',
                    fullAnalysis({ summary: 'Старый', outcome: 'refused' }),
                ),
                analysisRecord('90', fullAnalysis({ summary: 'Новый' })),
            ],
        });

        const passport = await service.build(currentRow as never);

        expect(passport.history).toHaveLength(1);
        expect(passport.history[0].resume).toBe('Новый');
        expect(passport.history[0].outcome).toBe('Перезвон с датой');
    });

    it('ранняя запись разговора в историю не идёт; остаются три самых свежих из запаса', async () => {
        const previous = Array.from(
            { length: CALL_HISTORY_LOOKUP_LIMIT },
            (_, index) => previousRow(String(100 - index)),
        );
        const early = ['100', '98'];
        const { service } = makeBuilder({
            previous,
            records: [
                // Главная запись одной из ранних — текущий звонок, другой — 97.
                markerRecord('100', { mainTranscriptionId: 115, order: 1 }),
                markerRecord('98', { mainTranscriptionId: 97, order: 2 }),
                ...previous.map(row =>
                    analysisRecord(
                        row.id,
                        fullAnalysis({ summary: `Звонок ${row.id}` }),
                    ),
                ),
            ],
        });

        const passport = await service.build(currentRow as never);

        expect(passport.history.map(item => item.resume)).toEqual([
            'Звонок 99',
            'Звонок 97',
            'Звонок 96',
        ]);
        for (const id of early) {
            expect(
                passport.history.some(item => item.resume === `Звонок ${id}`),
            ).toBe(false);
        }
    });

    it('ошибка чтения записей проглатывается: паспорт собран, история пуста', async () => {
        const { service } = makeBuilder({
            previous: [previousRow('90')],
            recordsError: true,
        });

        const passport = await service.build(currentRow as never);

        expect(passport.certainty).toBe('naked');
        expect(passport.history).toEqual([]);
    });

    it('звонок без привязки к сущности: хранилище не опрашивается', async () => {
        const { service, transcriptionStore } = makeBuilder({
            previous: [previousRow('90')],
        });

        const passport = await service.build({
            ...currentRow,
            entityType: null,
            entityId: null,
        } as never);

        expect(transcriptionStore.findRecentByEntity).not.toHaveBeenCalled();
        expect(passport.history).toEqual([]);
    });
});
