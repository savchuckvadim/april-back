import { CALL_REPORT_OUTCOME_ITEMS } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { readCallHistoryResult } from '../services/call-context-history-result.util';
import {
    analysisRecord,
    fullAnalysis,
    resetRecordIds,
    resumeRecord,
    supersededAnalysis,
} from './call-context-history.fixture';

const ID = '90';

describe('readCallHistoryResult: итог прошлого звонка из его разбора', () => {
    beforeEach(resetRecordIds);

    it('действующий разбор даёт резюме, исход (подпись) и шаг с датой', () => {
        const result = readCallHistoryResult([
            analysisRecord(ID, fullAnalysis()),
        ]);

        expect(result).toEqual({
            resume: 'Клиент просил прислать КП на трёх сотрудников.',
            outcome: 'Перезвон с датой',
            nextStep: {
                set: true,
                description: 'Созвониться и обсудить КП',
                date: '2026-08-12',
            },
        });
    });

    it('шаг без даты: дата null', () => {
        const result = readCallHistoryResult([
            analysisRecord(
                ID,
                fullAnalysis({
                    nextStep: {
                        set: true,
                        description: 'Выслать счёт',
                        date: null,
                    },
                }),
            ),
        ]);

        expect(result.nextStep).toEqual({
            set: true,
            description: 'Выслать счёт',
            date: null,
        });
    });

    it('шаг не назначен: это известный факт, а не неизвестность', () => {
        const result = readCallHistoryResult([
            analysisRecord(
                ID,
                fullAnalysis({
                    nextStep: { set: false, description: null, date: null },
                }),
            ),
        ]);

        expect(result.nextStep).toEqual({
            set: false,
            description: null,
            date: null,
        });
    });

    it('подпись исхода берётся из справочника для каждого кода', () => {
        for (const item of CALL_REPORT_OUTCOME_ITEMS) {
            const result = readCallHistoryResult([
                analysisRecord(ID, fullAnalysis({ outcome: item.CODE })),
            ]);

            expect(result.outcome).toBe(item.VALUE);
        }
    });

    it('неизвестный код исхода, не строка и null — исхода нет', () => {
        for (const outcome of ['unknown_code', 5, null, { code: 'refused' }]) {
            const result = readCallHistoryResult([
                analysisRecord(ID, fullAnalysis({ outcome })),
            ]);

            expect(result.outcome).toBeNull();
            expect(result.resume).not.toBeNull();
        }
    });

    it('резюме: переносы и повторные пробелы схлопываются в одну строку', () => {
        const result = readCallHistoryResult([
            analysisRecord(
                ID,
                fullAnalysis({
                    summary: '  Первая часть.\n\nВторая   часть.  ',
                }),
            ),
        ]);

        expect(result.resume).toBe('Первая часть. Вторая часть.');
    });

    describe('user_result мусорной формы: поля нет, исключений нет', () => {
        const garbage: [string, unknown][] = [
            ['null', null],
            ['undefined', undefined],
            ['строка', 'строка'],
            ['число', 42],
            ['boolean', true],
            ['массив', ['массив']],
            ['пустой объект', {}],
        ];

        it.each(garbage)('user_result: %s', (_label, value) => {
            const result = readCallHistoryResult([analysisRecord(ID, value)]);

            expect(result).toEqual({
                resume: null,
                outcome: null,
                nextStep: null,
            });
        });

        it('мусорные поля внутри объекта: каждое читается отдельно', () => {
            const result = readCallHistoryResult([
                analysisRecord(ID, {
                    summary: { text: 'не строка' },
                    outcome: 7,
                    nextStep: 'потом созвонимся',
                }),
            ]);

            expect(result).toEqual({
                resume: null,
                outcome: null,
                nextStep: null,
            });
        });

        it.each([
            ['set не boolean', { set: 'yes', description: 'Созвон' }],
            ['set = true без описания', { set: true, description: null }],
            ['set = true, описание не строка', { set: true, description: 5 }],
            ['пустой объект', {}],
            ['массив', [1, 2]],
        ])('шаг: %s — шаг не прочитан', (_label, nextStep) => {
            const result = readCallHistoryResult([
                analysisRecord(ID, fullAnalysis({ nextStep })),
            ]);

            expect(result.nextStep).toBeNull();
        });

        it('дата шага не строка — шаг без даты', () => {
            const result = readCallHistoryResult([
                analysisRecord(
                    ID,
                    fullAnalysis({
                        nextStep: {
                            set: true,
                            description: 'Созвон',
                            date: 20260812,
                        },
                    }),
                ),
            ]);

            expect(result.nextStep).toEqual({
                set: true,
                description: 'Созвон',
                date: null,
            });
        });
    });

    describe('замещённые разборы', () => {
        it('разбор superseded не берётся — берётся действующий', () => {
            const result = readCallHistoryResult([
                supersededAnalysis(
                    ID,
                    fullAnalysis({
                        summary: 'Старый разбор',
                        outcome: 'refused',
                    }),
                ),
                analysisRecord(ID, fullAnalysis({ summary: 'Новый разбор' })),
            ]);

            expect(result.resume).toBe('Новый разбор');
            expect(result.outcome).toBe('Перезвон с датой');
        });

        it('новый действующий разбор важнее старого, даже если пришёл раньше в выборке', () => {
            const older = analysisRecord(
                ID,
                fullAnalysis({ summary: 'Первый' }),
            );
            const newer = analysisRecord(
                ID,
                fullAnalysis({ summary: 'Второй' }),
            );

            expect(readCallHistoryResult([newer, older]).resume).toBe('Второй');
        });

        it('есть только замещённый разбор — берётся резюме шага', () => {
            const result = readCallHistoryResult([
                supersededAnalysis(ID, fullAnalysis()),
                resumeRecord(ID, 'Резюме шага'),
            ]);

            expect(result).toEqual({
                resume: 'Резюме шага',
                outcome: null,
                nextStep: null,
            });
        });
    });

    describe('нет разбора', () => {
        it('есть резюме шага — оно и берётся, исхода и шага нет', () => {
            const result = readCallHistoryResult([
                resumeRecord(ID, 'Обещали выслать КП в среду'),
            ]);

            expect(result).toEqual({
                resume: 'Обещали выслать КП в среду',
                outcome: null,
                nextStep: null,
            });
        });

        it('резюме шага пустое или из пробелов — как будто его нет', () => {
            expect(
                readCallHistoryResult([resumeRecord(ID, '   ')]).resume,
            ).toBeNull();
            expect(
                readCallHistoryResult([resumeRecord(ID, '')]).resume,
            ).toBeNull();
        });

        it('первое пустое резюме не мешает следующему непустому', () => {
            const result = readCallHistoryResult([
                resumeRecord(ID, ''),
                resumeRecord(ID, 'Настоящее резюме'),
            ]);

            expect(result.resume).toBe('Настоящее резюме');
        });

        it('нет ни разбора, ни резюме — итога нет', () => {
            expect(readCallHistoryResult([])).toEqual({
                resume: null,
                outcome: null,
                nextStep: null,
            });
        });
    });

    it('в разборе нет summary — резюме берётся у шага, исход и шаг остаются из разбора', () => {
        const result = readCallHistoryResult([
            analysisRecord(ID, fullAnalysis({ summary: '' })),
            resumeRecord(ID, 'Резюме шага'),
        ]);

        expect(result.resume).toBe('Резюме шага');
        expect(result.outcome).toBe('Перезвон с датой');
        expect(result.nextStep?.set).toBe(true);
    });

    it('разбор приоритетнее резюме шага, когда есть и то и другое', () => {
        const result = readCallHistoryResult([
            resumeRecord(ID, 'Резюме шага'),
            analysisRecord(ID, fullAnalysis({ summary: 'Резюме разбора' })),
        ]);

        expect(result.resume).toBe('Резюме разбора');
    });
});
