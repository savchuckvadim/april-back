import {
    hasAnalysisRulesJunk,
    warnAnalysisRulesJunk,
} from '../portal-analysis-rules.junk.util';

/**
 * Мусор в настройке правил разбора портала (ревью W6, 03.12.2026): при
 * чтении он по-прежнему отбрасывается, но строка в журнал — с доменом, без
 * содержимого, раз на домен.
 */
describe('правила разбора портала: мусор в настройках', () => {
    it.each<[unknown, boolean]>([
        [{ analysisRules: 'cold_demo' }, true],
        [{ analysisRules: { cold_demo: true } }, true],
        [{ analysisRules: ['cold_demo', 'pres_visual'] }, true],
        [{ analysisRules: [1] }, true],
        [{ analysisRules: ['cold_demo', 'connection_lost'] }, false],
        [
            { analysisRules: ['cold_demo', 'connection_lost', 'agreed_step'] },
            false,
        ],
        [{ analysisRules: ['agreed_step', 'client_story'] }, false],
        [{ analysisRules: [] }, false],
        [{ analysisRules: null }, false],
        [{ presentationStrictness: 'strict' }, false],
        [null, false],
        ['строка', false],
        [[], false],
    ])('%j → мусор: %s', (settings, junk) => {
        expect(hasAnalysisRulesJunk(settings)).toBe(junk);
    });

    it('строка в журнал — с доменом, без содержимого, раз на домен', () => {
        const logger = { warn: jest.fn() };
        const junk = { analysisRules: ['секретный-код'] };

        warnAnalysisRulesJunk('junk-a.bitrix24.ru', junk, logger);
        warnAnalysisRulesJunk('junk-a.bitrix24.ru', junk, logger);
        warnAnalysisRulesJunk(
            'clean.bitrix24.ru',
            { analysisRules: [] },
            logger,
        );

        expect(logger.warn).toHaveBeenCalledTimes(1);
        const [message] = logger.warn.mock.calls[0] as [string];
        expect(message).toContain('junk-a.bitrix24.ru');
        expect(message).not.toContain('секретный-код');
    });
});
