import { prepareAgentAnalysis } from '../services/agent-analysis-prepare.util';
import {
    applyChecklistRule,
    applyScriptComplianceRule,
} from '../services/agent-analysis-display-rules.util';
import {
    CHECKLIST_NULLS,
    dtoOf,
    log,
    logger,
    warn,
    withChecklists,
} from './agent-analysis-display.fixture';

/**
 * Правила показа разбора при записи (решения владельца 18.11.2026): что
 * снимается в самом разборе. Поля карточки по тем же правилам —
 * agent-analysis-display-rules.card.spec.
 */

describe('правила показа при записи разбора: соответствие скрипту', () => {
    beforeEach(() => jest.clearAllMocks());

    it('скрипта в разборе не было — процент модели обнуляется, признак false', () => {
        const fixed = applyScriptComplianceRule(
            '1',
            dtoOf({ scriptCompliance: 40, scriptIncluded: false }),
            logger,
        );
        expect(fixed.scriptCompliance).toBeNull();
        expect(fixed.scriptIncluded).toBe(false);
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('Соответствие скрипту 40% снято'),
        );
    });

    it('скрипт был — процент сохраняется', () => {
        const fixed = applyScriptComplianceRule(
            '1',
            dtoOf({ scriptCompliance: 80, scriptIncluded: true }),
            logger,
        );
        expect(fixed.scriptCompliance).toBe(80);
        expect(fixed.scriptIncluded).toBe(true);
        expect(log).not.toHaveBeenCalled();
    });

    it('признака нет (внешний агент, старый разбор при перезаписи) — процент не сохраняется', () => {
        const fixed = applyScriptComplianceRule(
            '1',
            dtoOf({ scriptCompliance: 55 }),
            logger,
        );
        expect(fixed.scriptCompliance).toBeNull();
        expect(fixed.scriptIncluded).toBe(false);
    });

    it('исходный разбор не мутируется', () => {
        const source = dtoOf({ scriptCompliance: 40 });
        applyScriptComplianceRule('1', source, logger);
        expect(source.scriptCompliance).toBe(40);
        expect(source.scriptIncluded).toBeUndefined();
    });

    it('общая подготовка разбора (приём, переразбор, догон) применяет правило', () => {
        const withoutScript = prepareAgentAnalysis(
            '1',
            'call-report-analyzer',
            dtoOf({ scriptCompliance: 40, scriptIncluded: false }),
            null,
            logger,
        );
        expect(withoutScript.scriptCompliance).toBeNull();
        expect(withoutScript.scriptIncluded).toBe(false);

        const withScript = prepareAgentAnalysis(
            '1',
            'call-report-analyzer',
            dtoOf({ scriptCompliance: 90, scriptIncluded: true }),
            null,
            logger,
        );
        expect(withScript.scriptCompliance).toBe(90);
        expect(withScript.scriptIncluded).toBe(true);
    });
});

describe('правила показа при записи разбора: чек-листы «Хвост» и 5К', () => {
    beforeEach(() => jest.clearAllMocks());

    it('не презентация — все шесть полей обнуляются', () => {
        const fixed = applyChecklistRule('1', withChecklists('call'), logger);
        expect(fixed).toMatchObject(CHECKLIST_NULLS);
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('Чек-листы «Хвост» и 5К сняты'),
        );
    });

    it('звонок по решению тоже теряет чек-листы (решение владельца: только презентация)', () => {
        expect(
            applyChecklistRule('1', withChecklists('decision'), logger),
        ).toMatchObject(CHECKLIST_NULLS);
    });

    it('презентация — чек-листы как были', () => {
        const source = withChecklists('presentation');
        expect(applyChecklistRule('1', source, logger)).toBe(source);
        expect(log).not.toHaveBeenCalled();
    });

    it('у не-презентации без чек-листов — поля null, без записи в журнал', () => {
        const fixed = applyChecklistRule(
            '1',
            dtoOf({ callType: 'cold' }),
            logger,
        );
        expect(fixed).toMatchObject(CHECKLIST_NULLS);
        expect(log).not.toHaveBeenCalled();
    });

    it('общая подготовка: обнулённое не вызывает ни предупреждения о форме, ни «исправлений» консистентности', () => {
        const prepared = prepareAgentAnalysis(
            '1',
            'call-report-analyzer',
            withChecklists('decision'),
            null,
            logger,
        );
        expect(prepared).toMatchObject(CHECKLIST_NULLS);
        expect(warn).not.toHaveBeenCalled();
        const logged = log.mock.calls.map(([message]) => message).join('\n');
        expect(logged).not.toContain('Консистентность');
        expect(logged).not.toContain('собран кодом из чеклиста');
    });
});
