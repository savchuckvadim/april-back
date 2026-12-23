import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    decidePozvonAction,
    extraBaseDeals,
    pickPozvonBaseDeal,
    pickRestartDeal,
    PozvonDeal,
    toPozvonDeal,
} from '../lib/pozvon-decision';
import { parseSkipStages, parseStageTarget } from '../lib/pozvon-options';
import { pozvonTraceFields } from '../lib/pozvon-trace';

/**
 * Чистые функции режима прозвона (gsr, Бот Манго).
 *
 * Главное, что проверяем: адрес стадии приходит из настройки портала, и
 * воронка берётся ИЗ НЕГО (стадии «Прозвон» нет в каноне portal-lib,
 * подставить «ОП Основную» из слепка значило бы увести сделку не туда).
 */

const deal = (id: number, stage: string, assigned = 643): PozvonDeal => ({
    dealId: id,
    stageId: stage,
    responsibleId: assigned,
});

const POZVON = 'C97:UC_YJOC8K';
const DOZVON = 'C97:UC_8144OL';
const NOT_TOUCH = 'C97:UC_EEKDAI';

/** Слепок портала с полями следа; коды → UF-имена. */
const portalWithFields = (
    map: Record<string, string | undefined>,
): PortalModel =>
    ({
        getEntityFieldByCode: (_entity: string, code: string) =>
            map[code] ? { bitrixId: map[code] } : undefined,
    }) as unknown as PortalModel;

describe('parseStageTarget', () => {
    it('адрес стадии непервой воронки → воронка из адреса', () => {
        expect(parseStageTarget(POZVON)).toEqual({
            categoryId: '97',
            stageId: 'C97:UC_YJOC8K',
        });
    });

    it('стадия общей воронки — без префикса, воронка 0', () => {
        expect(parseStageTarget('NEW')).toEqual({
            categoryId: '0',
            stageId: 'NEW',
        });
    });

    it('пробелы по краям не мешают', () => {
        expect(parseStageTarget('  C97:COLD  ')?.stageId).toBe('C97:COLD');
    });

    it('пусто и мусор → null (режим выключен, а не «куда-нибудь»)', () => {
        expect(parseStageTarget('')).toBeNull();
        expect(parseStageTarget(null)).toBeNull();
        expect(parseStageTarget(undefined)).toBeNull();
        expect(parseStageTarget('   ')).toBeNull();
        expect(parseStageTarget('C97:')).toBeNull();
        expect(parseStageTarget('C97:UC YJOC8K')).toBeNull();
        expect(parseStageTarget('ну какая-то стадия')).toBeNull();
    });
});

describe('parseSkipStages', () => {
    it('список через запятую, пробелы и пустые элементы отбрасываются', () => {
        const stages = parseSkipStages(` ${NOT_TOUCH} , C97:LOSE ,, `);
        expect([...stages].sort()).toEqual(['C97:LOSE', NOT_TOUCH]);
    });

    it('пусто → исключений нет', () => {
        expect(parseSkipStages('').size).toBe(0);
        expect(parseSkipStages(null).size).toBe(0);
    });
});

describe('decidePozvonAction', () => {
    it('клиента ещё не отправляли — отправка', () => {
        expect(
            decidePozvonAction({
                openBaseDeals: [deal(1, 'C97:COLD')],
                pozvonStageId: POZVON,
                skipStages: new Set(),
            }),
        ).toBe('send');
    });

    it('клиент уже в стадии прозвона — перезапуск', () => {
        expect(
            decidePozvonAction({
                openBaseDeals: [deal(1, POZVON)],
                pozvonStageId: POZVON,
                skipStages: new Set(),
            }),
        ).toBe('restart');
    });

    it('стадия в исключениях — не трогаем, даже если есть и прозвон', () => {
        expect(
            decidePozvonAction({
                openBaseDeals: [deal(1, POZVON), deal(2, NOT_TOUCH)],
                pozvonStageId: POZVON,
                skipStages: new Set([NOT_TOUCH]),
            }),
        ).toBe('skip');
    });

    it('открытых основных нет — отправка (поток заведёт новую)', () => {
        expect(
            decidePozvonAction({
                openBaseDeals: [],
                pozvonStageId: POZVON,
                skipStages: new Set([NOT_TOUCH]),
            }),
        ).toBe('send');
    });

    /*
     * «Дозвон» = робот уже дозвонился. Такого клиента перезапускаем, а НЕ
     * отправляем заново: отправка тронула бы дубли и переназначила
     * ответственного, хотя сделку ведёт живой менеджер (решение 22.12.2026).
     */
    it('клиент в промежуточной стадии «Дозвон» — перезапуск, не отправка', () => {
        expect(
            decidePozvonAction({
                openBaseDeals: [deal(1, DOZVON)],
                pozvonStageId: POZVON,
                skipStages: new Set(),
                restartStageId: DOZVON,
            }),
        ).toBe('restart');
    });

    it('промежуточная стадия не задана — клиент из «Дозвона» уходит в отправку', () => {
        expect(
            decidePozvonAction({
                openBaseDeals: [deal(1, DOZVON)],
                pozvonStageId: POZVON,
                skipStages: new Set(),
            }),
        ).toBe('send');
    });

    it('исключения сильнее «Дозвона»', () => {
        expect(
            decidePozvonAction({
                openBaseDeals: [deal(1, DOZVON), deal(2, NOT_TOUCH)],
                pozvonStageId: POZVON,
                skipStages: new Set([NOT_TOUCH]),
                restartStageId: DOZVON,
            }),
        ).toBe('skip');
    });
});

describe('toPozvonDeal', () => {
    it('строку Битрикса приводит к форме отбора', () => {
        expect(
            toPozvonDeal({
                ID: 224707,
                STAGE_ID: POZVON,
                ASSIGNED_BY_ID: '643',
            } as never),
        ).toEqual({ dealId: 224707, stageId: POZVON, responsibleId: 643 });
    });

    it('сделка без ответственного — 0, а не NaN', () => {
        expect(
            toPozvonDeal({
                ID: 1,
                STAGE_ID: 'C97:COLD',
                ASSIGNED_BY_ID: '',
            } as never).responsibleId,
        ).toBe(0);
    });
});

describe('pickPozvonBaseDeal и extraBaseDeals', () => {
    it('в работе остаётся самая свежая основная', () => {
        const deals = [
            deal(10, 'C97:COLD'),
            deal(42, 'C97:WARM'),
            deal(7, 'C97:NEW'),
        ];
        expect(pickPozvonBaseDeal(deals)?.dealId).toBe(42);
    });

    it('открытых нет — null', () => {
        expect(pickPozvonBaseDeal([])).toBeNull();
    });

    it('лишние — все, кроме оставленной', () => {
        const deals = [deal(10, 'C97:COLD'), deal(42, 'C97:WARM')];
        expect(extraBaseDeals(deals, 42).map(d => d.dealId)).toEqual([10]);
    });

    it('оставлять нечего — лишними считаются все', () => {
        const deals = [deal(10, 'C97:COLD')];
        expect(extraBaseDeals(deals, null).map(d => d.dealId)).toEqual([10]);
    });
});

describe('pozvonTraceFields', () => {
    const portal = portalWithFields({
        op_pozvon_last_at: 'POZVON_AT',
        op_pozvon_count: 'POZVON_N',
    });

    it('первый запуск: дата и счётчик = 1', () => {
        expect(
            pozvonTraceFields(
                portal,
                'deal',
                null,
                '2026-12-21T10:00:00+03:00',
            ),
        ).toEqual({
            UF_CRM_POZVON_AT: '2026-12-21T10:00:00+03:00',
            UF_CRM_POZVON_N: 1,
        });
    });

    it('повторный запуск увеличивает счётчик', () => {
        const current = { UF_CRM_POZVON_N: '4' };
        expect(
            pozvonTraceFields(portal, 'deal', current, 'now').UF_CRM_POZVON_N,
        ).toBe(5);
    });

    it('мусор в счётчике считается нулём, а не ломает запись', () => {
        for (const raw of ['', 'abc', null, undefined, -3, {}]) {
            expect(
                pozvonTraceFields(
                    portal,
                    'deal',
                    { UF_CRM_POZVON_N: raw },
                    'now',
                ).UF_CRM_POZVON_N,
            ).toBe(1);
        }
    });

    it('поля не установлены на портале — пусто, без падения', () => {
        expect(
            pozvonTraceFields(portalWithFields({}), 'deal', null, 'now'),
        ).toEqual({});
    });

    it('установлена только дата — пишется только она', () => {
        expect(
            pozvonTraceFields(
                portalWithFields({ op_pozvon_last_at: 'POZVON_AT' }),
                'company',
                null,
                'now',
            ),
        ).toEqual({ UF_CRM_POZVON_AT: 'now' });
    });
});

describe('pickRestartDeal', () => {
    const POZVON = 'C97:UC_YJOC8K';
    const DOZVON = 'C97:UC_8144OL';

    it('берёт сделку из стадии прозвона, а не самую свежую открытую', () => {
        // Урок 23.12.2026: свежая сделка в «Переговорах» уходила по кругу
        // вместо сделки, по которой звонит робот.
        const picked = pickRestartDeal(
            [deal(100, POZVON), deal(200, 'C97:PREPARATION')],
            POZVON,
            DOZVON,
        );
        expect(picked?.dealId).toBe(100);
    });

    it('в прозвоне нет — берёт сделку из «Дозвона»', () => {
        const picked = pickRestartDeal(
            [deal(100, DOZVON), deal(200, 'C97:PREPARATION')],
            POZVON,
            DOZVON,
        );
        expect(picked?.dealId).toBe(100);
    });

    it('из нескольких в прозвоне — самая свежая', () => {
        const picked = pickRestartDeal(
            [deal(100, POZVON), deal(150, POZVON)],
            POZVON,
            DOZVON,
        );
        expect(picked?.dealId).toBe(150);
    });

    it('ни в одной из стадий — null', () => {
        expect(
            pickRestartDeal([deal(100, 'C97:NEW')], POZVON, DOZVON),
        ).toBeNull();
        expect(pickRestartDeal([deal(100, DOZVON)], POZVON)).toBeNull();
    });
});
