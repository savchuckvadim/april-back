import {
    analysisRulesTagOf,
    hasAnalysisRule,
    isPortalAnalysisRuleCode,
    parseAnalysisRulesTag,
    PORTAL_ANALYSIS_RULE,
    PORTAL_ANALYSIS_RULE_CODES,
    PORTAL_ANALYSIS_RULE_TAGS,
    PORTAL_ANALYSIS_RULE_TITLES,
    sameAnalysisRulesTag,
    toAnalysisRules,
} from '../portal-analysis-rules.types';

/** Дата вида YYYY-MM-DD — её versionSeriesDate приняла бы за границу ряда. */
const ISO_DATE = /\d{4}-\d{2}-\d{2}/;

describe('перечень правил разбора портала', () => {
    it('у каждого кода есть подпись и имя метки; имя — латиница и дефис, без даты', () => {
        for (const code of PORTAL_ANALYSIS_RULE_CODES) {
            expect(PORTAL_ANALYSIS_RULE_TITLES[code].trim()).not.toBe('');
            expect(PORTAL_ANALYSIS_RULE_TAGS[code]).toMatch(/^[a-z][a-z-]*$/);
            expect(PORTAL_ANALYSIS_RULE_TAGS[code]).not.toMatch(ISO_DATE);
        }
        expect(PORTAL_ANALYSIS_RULE_TAGS.cold_demo).toBe('cold-demo');
        expect(PORTAL_ANALYSIS_RULE_TAGS.agreed_step).toBe('agreed-step');
    });

    it('правило «итоги — договорённость» — третьим в перечне, «контекст работы с клиентом» — последним', () => {
        expect(PORTAL_ANALYSIS_RULE_CODES).toEqual([
            'cold_demo',
            'connection_lost',
            'agreed_step',
            'cold_single',
            'no_question_norm',
            'client_story',
        ]);
        expect(PORTAL_ANALYSIS_RULE_TAGS.client_story).toBe('client-story');
        expect(PORTAL_ANALYSIS_RULE_TITLES.client_story).toBe(
            'Контекст работы с клиентом: запись менеджера о звонке, хронология по связке сделок и прошлые звонки связки — в определении типа и в разборе',
        );
        expect(
            analysisRulesTagOf(['client_story', 'agreed_step'], () => 1),
        ).toBe('agreed-step@1,client-story@1');
        expect(
            analysisRulesTagOf(
                ['agreed_step', 'cold_demo', 'connection_lost'],
                () => 1,
            ),
        ).toBe('cold-demo@1,connection-lost@1,agreed-step@1');
        expect(
            hasAnalysisRule('cold-demo@1,agreed-step@1', 'agreed_step'),
        ).toBe(true);
        expect(hasAnalysisRule('cold-demo@1', 'agreed_step')).toBe(false);
    });

    it('правила 11.12.2026 «один холодный звонок» и «нормы числа вопросов нет»: подписи, имена меток, место в метке набора', () => {
        expect(PORTAL_ANALYSIS_RULE.coldSingle).toBe('cold_single');
        expect(PORTAL_ANALYSIS_RULE.noQuestionNorm).toBe('no_question_norm');
        expect(PORTAL_ANALYSIS_RULE_TAGS.cold_single).toBe('cold-single');
        expect(PORTAL_ANALYSIS_RULE_TAGS.no_question_norm).toBe(
            'no-question-norm',
        );
        expect(PORTAL_ANALYSIS_RULE_TITLES.cold_single).toBe(
            'Один холодный звонок: тип „Звонок (цель — презентация)“ не используется, такие звонки считаются холодными; название типа — „Холодный звонок“',
        );
        expect(PORTAL_ANALYSIS_RULE_TITLES.no_question_norm).toBe(
            'Норма числа вопросов менеджера не применяется: оценивается, что выяснено и что осталось выяснить',
        );
        // В метке набора — после прежних правил и перед «контекстом работы».
        expect(
            analysisRulesTagOf(
                [
                    'client_story',
                    'no_question_norm',
                    'cold_single',
                    'cold_demo',
                ],
                () => 1,
            ),
        ).toBe('cold-demo@1,cold-single@1,no-question-norm@1,client-story@1');
        expect(
            hasAnalysisRule('cold-single@1,no-question-norm@1', 'cold_single'),
        ).toBe(true);
        expect(hasAnalysisRule('no-question-norm@1', 'cold_single')).toBe(
            false,
        );
        expect(
            parseAnalysisRulesTag('cold-single@1,no-question-norm@1'),
        ).toEqual({ codes: ['cold_single', 'no_question_norm'], unknown: [] });
        expect(toAnalysisRules(['no_question_norm', 'cold_single'])).toEqual([
            'cold_single',
            'no_question_norm',
        ]);
    });

    it('код правила: только из перечня', () => {
        expect(isPortalAnalysisRuleCode('cold_demo')).toBe(true);
        for (const value of ['cold-demo', 'COLD_DEMO', '', null, 1]) {
            expect(isPortalAnalysisRuleCode(value)).toBe(false);
        }
    });

    it('набор правил: известные коды без повторов в порядке перечня; пусто и не список — null', () => {
        expect(toAnalysisRules(['x', 'cold_demo', 'cold_demo'])).toEqual([
            'cold_demo',
        ]);
        for (const value of [[], ['x'], 'cold_demo', null, undefined, {}]) {
            expect(toAnalysisRules(value)).toBeNull();
        }
    });

    it('метка набора: «имя@версия» через запятую; правил нет — null, ключа в версиях нет', () => {
        const versionOf = () => 3;
        expect(analysisRulesTagOf(['cold_demo'], versionOf)).toBe(
            'cold-demo@3',
        );
        expect(analysisRulesTagOf([], versionOf)).toBeNull();
        expect(analysisRulesTagOf(null, versionOf)).toBeNull();
        expect(analysisRulesTagOf(undefined, versionOf)).toBeNull();
        // Повтор кода в наборе метку не удваивает.
        expect(analysisRulesTagOf(['cold_demo', 'cold_demo'], versionOf)).toBe(
            'cold-demo@3',
        );
    });

    it('правило в метке разбора: по имени, версия не важна; нет метки — правил не было', () => {
        expect(hasAnalysisRule('cold-demo@1', 'cold_demo')).toBe(true);
        expect(hasAnalysisRule('pres-visual@1, cold-demo@2', 'cold_demo')).toBe(
            true,
        );
        expect(hasAnalysisRule('cold-demo-x@1', 'cold_demo')).toBe(false);
        expect(hasAnalysisRule('', 'cold_demo')).toBe(false);
        expect(hasAnalysisRule(null, 'cold_demo')).toBe(false);
        expect(hasAnalysisRule(undefined, 'cold_demo')).toBe(false);
    });

    it('разбор метки: правила перечня по имени, остальное — в неузнанные', () => {
        expect(parseAnalysisRulesTag('cold-demo@1')).toEqual({
            codes: ['cold_demo'],
            unknown: [],
        });
        expect(parseAnalysisRulesTag(' cold-demo@2 , cold-demo@1')).toEqual({
            codes: ['cold_demo'],
            unknown: [],
        });
        expect(
            parseAnalysisRulesTag('pres-visual@1,cold-demo,x,cold-demo@1'),
        ).toEqual({
            codes: ['cold_demo'],
            unknown: ['pres-visual@1', 'cold-demo', 'x'],
        });
        expect(parseAnalysisRulesTag(null)).toEqual({ codes: [], unknown: [] });
        expect(parseAnalysisRulesTag('')).toEqual({ codes: [], unknown: [] });
    });

    it('одна ли метка: нет метки и пустая — одно и то же «без правил»', () => {
        expect(sameAnalysisRulesTag(undefined, null)).toBe(true);
        expect(sameAnalysisRulesTag('', null)).toBe(true);
        expect(sameAnalysisRulesTag('cold-demo@1', 'cold-demo@1')).toBe(true);
        expect(sameAnalysisRulesTag(undefined, 'cold-demo@1')).toBe(false);
        expect(sameAnalysisRulesTag('cold-demo@1', null)).toBe(false);
        expect(sameAnalysisRulesTag('cold-demo@1', 'cold-demo@2')).toBe(false);
    });
});
