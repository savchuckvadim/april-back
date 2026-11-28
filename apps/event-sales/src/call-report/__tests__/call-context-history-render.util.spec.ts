import { CALL_HISTORY_LINE_MAX_CHARS } from '../services/call-context-history.const';
import type { CallPassportHistoryItem } from '../services/call-context-history.types';
import {
    renderHistoryBody,
    renderHistoryLine,
} from '../services/call-context-history-render.util';
import type { CallPassport } from '../services/call-context-builder.service';
import { renderPassportForPrompt } from '../services/call-context-render.util';

const RESUME = 'Клиент просил прислать КП на трёх сотрудников.';
const STEP_DATE = '2026-08-12';

const item = (
    overrides: Partial<CallPassportHistoryItem> = {},
): CallPassportHistoryItem => ({
    startedAt: '2026-08-01T09:00:00.000Z',
    resume: RESUME,
    outcome: 'Перезвон с датой',
    nextStep: {
        set: true,
        description: 'Созвониться и обсудить КП',
        date: STEP_DATE,
    },
    ...overrides,
});

const NO_STEP = { set: false, description: null, date: null } as const;

describe('renderHistoryBody: строка истории без даты', () => {
    it('полная: резюме, исход, шаг с датой', () => {
        expect(renderHistoryBody(item())).toBe(
            `${RESUME} Итог: Перезвон с датой. ` +
                'Договорились: Созвониться и обсудить КП (12.08.2026).',
        );
    });

    it('шаг без даты — без скобок', () => {
        const body = renderHistoryBody(
            item({
                nextStep: {
                    set: true,
                    description: 'Выслать счёт',
                    date: null,
                },
            }),
        );

        expect(body).toBe(
            `${RESUME} Итог: Перезвон с датой. Договорились: Выслать счёт.`,
        );
        expect(body).not.toContain('(');
    });

    it('шаг не назначен — «Следующий шаг не назначен.»', () => {
        expect(
            renderHistoryBody(item({ outcome: 'Отказ', nextStep: NO_STEP })),
        ).toBe(`${RESUME} Итог: Отказ. Следующий шаг не назначен.`);
    });

    it('нет исхода — нет «Итог: …»', () => {
        const body = renderHistoryBody(item({ outcome: null }));

        expect(body).toBe(
            `${RESUME} Договорились: Созвониться и обсудить КП (12.08.2026).`,
        );
        expect(body).not.toContain('Итог');
    });

    it('нет шага (не прочитан) — о шаге ни слова', () => {
        const body = renderHistoryBody(item({ nextStep: null }));

        expect(body).toBe(`${RESUME} Итог: Перезвон с датой.`);
        expect(body).not.toContain('шаг');
        expect(body).not.toContain('Договорились');
    });

    it('шаг set=true без описания не печатается', () => {
        const body = renderHistoryBody(
            item({
                outcome: null,
                nextStep: { set: true, description: null, date: STEP_DATE },
            }),
        );

        expect(body).toBe(RESUME);
    });

    it('резюме без точки на конце получает точку; со знаком — не удваивается', () => {
        expect(renderHistoryBody(item({ resume: 'Обсудили КП' }))).toMatch(
            /^Обсудили КП\. Итог:/,
        );
        expect(renderHistoryBody(item({ resume: 'Обсудили КП!' }))).toMatch(
            /^Обсудили КП! Итог:/,
        );
        expect(renderHistoryBody(item({ resume: 'Обсудили КП…' }))).toMatch(
            /^Обсудили КП… Итог:/,
        );
    });

    it('точка в конце описания шага не мешает дате в скобках', () => {
        expect(
            renderHistoryBody(
                item({
                    outcome: null,
                    nextStep: {
                        set: true,
                        description: 'Выслать КП.',
                        date: STEP_DATE,
                    },
                }),
            ),
        ).toBe(`${RESUME} Договорились: Выслать КП (12.08.2026).`);
    });

    it('дата шага в иной форме печатается как есть', () => {
        expect(
            renderHistoryBody(
                item({
                    outcome: null,
                    nextStep: {
                        set: true,
                        description: 'Созвон',
                        date: 'в четверг',
                    },
                }),
            ),
        ).toBe(`${RESUME} Договорились: Созвон (в четверг).`);
    });

    it('нет резюме, но есть исход и шаг — печатаются они одни', () => {
        expect(
            renderHistoryBody(
                item({ resume: null, outcome: 'Отказ', nextStep: NO_STEP }),
            ),
        ).toBe('Итог: Отказ. Следующий шаг не назначен.');
    });

    describe('как раньше, когда исхода и шага нет', () => {
        it('только резюме шага — резюме без добавлений', () => {
            expect(
                renderHistoryBody({
                    startedAt: null,
                    resume: 'Обещали выслать КП в среду',
                }),
            ).toBe('Обещали выслать КП в среду');
        });

        it('паспорт из кэша без новых полей печатается как прежде', () => {
            expect(
                renderHistoryBody({
                    startedAt: '2026-08-01T09:00:00.000Z',
                    resume: 'Старое резюме',
                }),
            ).toBe('Старое резюме');
        });

        it('ни разбора, ни резюме — «резюме отсутствует»', () => {
            expect(
                renderHistoryBody(
                    item({ resume: null, outcome: null, nextStep: null }),
                ),
            ).toBe('резюме отсутствует');
        });

        it('длинное резюме обрезается до предела с многоточием', () => {
            const body = renderHistoryBody({
                startedAt: null,
                resume: 'а'.repeat(CALL_HISTORY_LINE_MAX_CHARS + 100),
            });

            expect(body).toHaveLength(CALL_HISTORY_LINE_MAX_CHARS + 1);
            expect(body.endsWith('…')).toBe(true);
        });
    });

    describe('предел строки на звонок', () => {
        const TAIL =
            'Итог: Перезвон с датой. ' +
            'Договорились: Созвониться и обсудить КП (12.08.2026).';

        it('длинное резюме сокращается, исход и шаг остаются целиком', () => {
            const body = renderHistoryBody(
                item({ resume: 'б'.repeat(CALL_HISTORY_LINE_MAX_CHARS * 2) }),
            );

            expect(body.length).toBeLessThanOrEqual(
                CALL_HISTORY_LINE_MAX_CHARS,
            );
            expect(body.endsWith(TAIL)).toBe(true);
            expect(body).toContain('… Итог:');
        });

        it('резюме на самой границе помещается без обрезки', () => {
            const room = CALL_HISTORY_LINE_MAX_CHARS - TAIL.length - 2;
            const resume = `${'в'.repeat(room - 1)}.`;

            const body = renderHistoryBody(item({ resume }));

            expect(body).toBe(`${resume} ${TAIL}`);
            expect(body.length).toBeLessThanOrEqual(
                CALL_HISTORY_LINE_MAX_CHARS,
            );
        });

        it('огромный хвост обрезается общей обрезкой, строка не длиннее предела', () => {
            const body = renderHistoryBody(
                item({
                    nextStep: {
                        set: true,
                        description: 'ж'.repeat(
                            CALL_HISTORY_LINE_MAX_CHARS * 2,
                        ),
                        date: null,
                    },
                }),
            );

            expect(body).toHaveLength(CALL_HISTORY_LINE_MAX_CHARS + 1);
            expect(body.endsWith('…')).toBe(true);
            expect(body.startsWith(RESUME)).toBe(true);
        });
    });
});

describe('renderHistoryLine: строка с датой', () => {
    it('«  • [дата] текст»', () => {
        const date = new Date('2026-08-01T09:00:00.000Z').toLocaleDateString(
            'ru-RU',
        );

        expect(renderHistoryLine(item())).toBe(
            `  • [${date}] ${renderHistoryBody(item())}`,
        );
    });

    it('даты нет — «дата неизвестна»', () => {
        expect(renderHistoryLine(item({ startedAt: null }))).toMatch(
            /^ {2}• \[дата неизвестна\] /,
        );
    });
});

const passportWith = (history: CallPassportHistoryItem[]): CallPassport => ({
    certainty: 'rich',
    entityType: 'deal',
    entityId: 555,
    stageId: null,
    categoryId: null,
    stageTitle: 'Презентация',
    categoryTitle: 'ОП Основная',
    dealCategoryCode: null,
    dealStageCode: null,
    callTypePrior: null,
    leadStatusId: null,
    leadStatusTitle: null,
    leadWorkKind: null,
    contactPosition: null,
    contactName: null,
    crmNotes: null,
    crmCompanyId: null,
    crmContactId: null,
    companyTitle: null,
    companyNotes: null,
    opHistory: [],
    ownOrgNames: [],
    direction: null,
    identity: [],
    history,
});

describe('renderPassportForPrompt: история прошлых звонков', () => {
    it('строки истории — по одной на звонок, подпись про обещания на месте', () => {
        const prompt = renderPassportForPrompt(
            passportWith([
                item(),
                item({ outcome: null, nextStep: null, resume: 'Резюме шага' }),
            ]),
        );
        const lines = prompt.split('\n');
        const bullets = lines.filter(line => /^ {2}• \[/.test(line));

        expect(prompt).toContain(
            '- История прошлых звонков этой сущности (новые первыми):',
        );
        expect(bullets).toHaveLength(2);
        expect(bullets[0]).toContain('Итог: Перезвон с датой.');
        expect(bullets[1]).toMatch(/Резюме шага$/);
        expect(prompt).toContain(
            '  Сверь этот разговор с историей: невыполненные обещания и потерянные договорённости — обязательный флаг в разборе.',
        );
    });

    it('истории нет — блока нет', () => {
        const prompt = renderPassportForPrompt(passportWith([]));

        expect(prompt).not.toContain('История прошлых звонков');
    });
});
