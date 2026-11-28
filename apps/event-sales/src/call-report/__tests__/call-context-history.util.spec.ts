import {
    CALL_HISTORY_LIMIT,
    CALL_HISTORY_LOOKUP_LIMIT,
} from '../services/call-context-history.const';
import {
    buildCallHistory,
    isEarlyConversationRecord,
} from '../services/call-context-history.util';
import {
    analysisRecord,
    fullAnalysis,
    markerRecord,
    previousRow,
    resetRecordIds,
    resumeRecord,
    supersededAnalysis,
} from './call-context-history.fixture';

describe('isEarlyConversationRecord: пометка ранней записи разговора', () => {
    beforeEach(resetRecordIds);

    it('действующая пометка с читаемым user_result — ранняя запись', () => {
        expect(isEarlyConversationRecord([markerRecord('90')])).toBe(true);
    });

    it('замещённая пометка не считается', () => {
        expect(
            isEarlyConversationRecord([
                markerRecord('90', undefined, 'superseded'),
            ]),
        ).toBe(false);
    });

    it('замещённая пометка и действующая новая — ранняя запись', () => {
        expect(
            isEarlyConversationRecord([
                markerRecord('90', undefined, 'superseded'),
                markerRecord('90', { mainTranscriptionId: 700, order: 2 }),
            ]),
        ).toBe(true);
    });

    it.each([
        ['null', null],
        ['строка', 'главная'],
        ['нет order', { mainTranscriptionId: 5 }],
        ['нет mainTranscriptionId', { order: 1 }],
        ['не числа', { mainTranscriptionId: '5', order: '1' }],
    ])('нечитаемый user_result (%s) пометкой не считается', (_label, value) => {
        expect(isEarlyConversationRecord([markerRecord('90', value)])).toBe(
            false,
        );
    });

    it('разбор звонка и резюме без пометки — не ранняя запись', () => {
        expect(
            isEarlyConversationRecord([
                analysisRecord('90', fullAnalysis()),
                resumeRecord('90', 'Резюме'),
            ]),
        ).toBe(false);
        expect(isEarlyConversationRecord([])).toBe(false);
    });
});

describe('buildCallHistory: отсев и сборка истории паспорта', () => {
    beforeEach(resetRecordIds);

    it('запас запроса больше размера истории', () => {
        expect(CALL_HISTORY_LOOKUP_LIMIT).toBeGreaterThan(CALL_HISTORY_LIMIT);
        expect(CALL_HISTORY_LIMIT).toBe(3);
    });

    it('итог берётся из разбора каждого звонка; дата — ISO', () => {
        const history = buildCallHistory(
            [
                previousRow('90', '2026-08-01T09:00:00Z'),
                previousRow('80', '2026-07-20T09:00:00Z'),
            ],
            [
                analysisRecord('90', fullAnalysis()),
                resumeRecord('80', 'Обещали выслать КП в среду'),
            ],
        );

        expect(history).toEqual([
            {
                transcriptionId: '90',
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
                transcriptionId: '80',
                startedAt: '2026-07-20T09:00:00.000Z',
                resume: 'Обещали выслать КП в среду',
                outcome: null,
                nextStep: null,
            },
        ]);
    });

    it('звонок без разбора и без резюме остаётся в истории с пустым итогом', () => {
        const history = buildCallHistory([previousRow('90')], []);

        expect(history).toEqual([
            {
                transcriptionId: '90',
                startedAt: null,
                resume: null,
                outcome: null,
                nextStep: null,
            },
        ]);
    });

    it('записи чужих расшифровок не попадают в итог звонка', () => {
        const history = buildCallHistory(
            [previousRow('90')],
            [
                analysisRecord('91', fullAnalysis({ summary: 'Чужой разбор' })),
                resumeRecord('92', 'Чужое резюме'),
            ],
        );

        expect(history[0].resume).toBeNull();
    });

    describe('ранние записи разговора не идут в историю', () => {
        it('пометка с главной записью — текущим звонком', () => {
            const history = buildCallHistory(
                [previousRow('90'), previousRow('80')],
                [
                    markerRecord('90', { mainTranscriptionId: 115, order: 1 }),
                    analysisRecord('90', fullAnalysis({ summary: 'Ранняя' })),
                    analysisRecord('80', fullAnalysis({ summary: 'Обычный' })),
                ],
            );

            expect(history.map(item => item.resume)).toEqual(['Обычный']);
        });

        it('пометка с главной записью — другим, более ранним разговором', () => {
            const history = buildCallHistory(
                [previousRow('90'), previousRow('80'), previousRow('70')],
                [
                    markerRecord('80', { mainTranscriptionId: 70, order: 2 }),
                    analysisRecord('90', fullAnalysis({ summary: 'Свежий' })),
                    analysisRecord('80', fullAnalysis({ summary: 'Ранняя' })),
                    analysisRecord(
                        '70',
                        fullAnalysis({ summary: 'Главная, полный разбор' }),
                    ),
                ],
            );

            expect(history.map(item => item.resume)).toEqual([
                'Свежий',
                'Главная, полный разбор',
            ]);
        });

        it('замещённая пометка звонок из истории не убирает', () => {
            const history = buildCallHistory(
                [previousRow('90')],
                [
                    markerRecord('90', undefined, 'superseded'),
                    analysisRecord('90', fullAnalysis({ summary: 'Обычный' })),
                ],
            );

            expect(history.map(item => item.resume)).toEqual(['Обычный']);
        });

        it('замещённый разбор у ранней записи ничего не меняет — она всё равно ранняя', () => {
            const history = buildCallHistory(
                [previousRow('90')],
                [markerRecord('90'), supersededAnalysis('90', fullAnalysis())],
            );

            expect(history).toEqual([]);
        });
    });

    describe('запас: остаются три самых свежих из того, что осталось', () => {
        const rows = Array.from({ length: CALL_HISTORY_LOOKUP_LIMIT }, (_, i) =>
            previousRow(
                String(100 - i),
                `2026-08-0${CALL_HISTORY_LOOKUP_LIMIT - i}T09:00:00Z`,
            ),
        );
        const summaryOf = (id: string): string => `Звонок ${id}`;
        const analyses = rows.map(row =>
            analysisRecord(
                row.id,
                fullAnalysis({ summary: summaryOf(row.id) }),
            ),
        );

        it('без отсева — первые три (самые свежие)', () => {
            const history = buildCallHistory(rows, analyses);

            expect(history.map(item => item.resume)).toEqual([
                'Звонок 100',
                'Звонок 99',
                'Звонок 98',
            ]);
        });

        it('ранние записи в начале выборки не съедают места', () => {
            const markers = ['100', '99', '97'].map(id => markerRecord(id));

            const history = buildCallHistory(rows, [...markers, ...analyses]);

            expect(history.map(item => item.resume)).toEqual([
                'Звонок 98',
                'Звонок 96',
                'Звонок 95',
            ]);
        });

        it('почти всё — ранние записи: остаётся, сколько есть', () => {
            const markers = rows.slice(0, 6).map(row => markerRecord(row.id));

            const history = buildCallHistory(rows, [...markers, ...analyses]);

            expect(history.map(item => item.resume)).toEqual([
                'Звонок 94',
                'Звонок 93',
            ]);
        });

        it('все записи ранние — история пуста', () => {
            const markers = rows.map(row => markerRecord(row.id));

            expect(buildCallHistory(rows, markers)).toEqual([]);
        });
    });

    it('нет прошлых звонков — пустая история', () => {
        expect(buildCallHistory([], [])).toEqual([]);
    });
});
