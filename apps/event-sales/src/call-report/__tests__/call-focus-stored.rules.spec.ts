import { Logger } from '@nestjs/common';
import { CALL_REPORT_PROMPT_VERSION } from '../contracts/call-report-versions.const';
import {
    buildStoredFocusPasses,
    parseStoredFocusPasses,
    storedPassesMatchRules,
    usableStoredFocusPasses,
    withFocusPasses,
    type StoredFocusPasses,
} from '../services/call-focus-stored.util';
import { storedForRepair } from '../use-cases/call-analysis-repair-passes.util';
import { makeFocusService, RULES_DOMAIN } from './analysis-rules.fixture';

/**
 * Сохранённые проходы и правила разбора портала (02.12.2026): проходы,
 * полученные с другим набором правил (в том числе «без правил» против «с
 * правилами»), не смешиваются — разбор делается целиком. Проходы без метки
 * на портале без правил — весь сегодняшний прод — берутся, как раньше:
 * после выкладки массового переразбора нет. Догон целиком — в
 * call-analysis-repair.rules.spec.
 */

const BY_KEY = {
    form: { sections: [{ section: 'GREETING' }] },
    content: null,
    movement: { sections: [] },
    closing: null,
};

/** Проходы, сохранённые до правил: без поля `rules`. */
const LEGACY: StoredFocusPasses = {
    promptVersion: CALL_REPORT_PROMPT_VERSION,
    passes: {
        form: { sections: [{ section: 'GREETING' }] },
        movement: { sections: [] },
    },
};

describe('сохранённые проходы: метка правил', () => {
    it('без правил запись проходов прежняя — поля rules нет; с правилами — есть', () => {
        expect(
            buildStoredFocusPasses(BY_KEY, null, CALL_REPORT_PROMPT_VERSION),
        ).toEqual(LEGACY);
        expect(
            Object.keys(
                buildStoredFocusPasses(
                    BY_KEY,
                    null,
                    CALL_REPORT_PROMPT_VERSION,
                    null,
                ),
            ),
        ).not.toContain('rules');
        expect(
            buildStoredFocusPasses(
                BY_KEY,
                null,
                CALL_REPORT_PROMPT_VERSION,
                'cold-demo@1',
            ),
        ).toEqual({ ...LEGACY, rules: 'cold-demo@1' });
    });

    it('чтение из записи: метка читается; пустая — как нет', () => {
        expect(
            parseStoredFocusPasses(
                withFocusPasses({}, { ...LEGACY, rules: 'cold-demo@1' }),
            )?.rules,
        ).toBe('cold-demo@1');
        expect(
            parseStoredFocusPasses(withFocusPasses({}, LEGACY)),
        ).not.toHaveProperty('rules');
        expect(
            parseStoredFocusPasses({
                extra: { focusPasses: { ...LEGACY, rules: '' } },
            }),
        ).not.toHaveProperty('rules');
    });

    it('без метки и без правил на портале — годятся (сегодняшний прод), в том числе по умолчанию', () => {
        expect(storedPassesMatchRules(LEGACY, null)).toBe(true);
        expect(
            usableStoredFocusPasses(LEGACY, CALL_REPORT_PROMPT_VERSION, null),
        ).toBe(true);
        expect(
            usableStoredFocusPasses(LEGACY, CALL_REPORT_PROMPT_VERSION),
        ).toBe(true);
    });

    it('расхождение набора правил — не годятся: без правил против с правилами, другая версия правила', () => {
        const ruled = { ...LEGACY, rules: 'cold-demo@1' };
        expect(
            usableStoredFocusPasses(
                LEGACY,
                CALL_REPORT_PROMPT_VERSION,
                'cold-demo@1',
            ),
        ).toBe(false);
        expect(
            usableStoredFocusPasses(ruled, CALL_REPORT_PROMPT_VERSION, null),
        ).toBe(false);
        expect(
            usableStoredFocusPasses(
                ruled,
                CALL_REPORT_PROMPT_VERSION,
                'cold-demo@2',
            ),
        ).toBe(false);
        expect(
            usableStoredFocusPasses(
                ruled,
                CALL_REPORT_PROMPT_VERSION,
                'cold-demo@1',
            ),
        ).toBe(true);
    });

    it('догон: какие проходы брать и сброшены ли они по правилам', () => {
        expect(storedForRepair(LEGACY, null)).toEqual({
            stored: LEGACY,
            droppedByRules: false,
        });
        expect(storedForRepair(LEGACY, 'cold-demo@1')).toEqual({
            droppedByRules: true,
        });
        expect(storedForRepair(null, 'cold-demo@1')).toEqual({
            droppedByRules: false,
        });
        // Прежний промпт — не годятся, но это не «по правилам»: как раньше.
        expect(
            storedForRepair(
                { ...LEGACY, promptVersion: 'focus-v3.2-2026-11-16' },
                null,
            ),
        ).toEqual({ droppedByRules: false });
    });
});

describe('фокус-разбор: страховка от чужих проходов', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const STORED: StoredFocusPasses = {
        promptVersion: CALL_REPORT_PROMPT_VERSION,
        passes: {
            form: { sections: [{ section: 'GREETING', relevance: 90 }] },
            content: { sections: [] },
            movement: { sections: [] },
        },
    };

    it('без правил проходы без метки берутся — модель зовут только за недостающим', async () => {
        const { service, calls } = makeFocusService({
            presentationStrictness: 'strict',
            analysisRules: [],
        });

        await service.run(RULES_DOMAIN, 'текст', 'cold', undefined, {
            stored: STORED,
        });

        expect(calls.map(call => call.schema).sort()).toEqual([
            'call_focus_closing',
            'call_focus_synthesis',
        ]);
    });

    it('портал с правилом, но задание презентации (блока нет) — проходы без метки берутся', async () => {
        const { service, calls } = makeFocusService({
            presentationStrictness: 'strict',
            analysisRules: ['cold_demo'],
        });

        await service.run(RULES_DOMAIN, 'текст', 'presentation', undefined, {
            stored: STORED,
        });

        expect(calls.map(call => call.schema).sort()).toEqual([
            'call_focus_closing',
            'call_focus_synthesis',
        ]);
    });

    it('сохранённые шли без правил, а задание холодного — с блоком правила: проходы заново', async () => {
        const { service, calls } = makeFocusService({
            presentationStrictness: 'strict',
            analysisRules: ['cold_demo'],
        });

        await service.run(RULES_DOMAIN, 'текст', 'cold', undefined, {
            stored: STORED,
        });

        expect(calls.map(call => call.schema).sort()).toEqual([
            'call_focus_closing',
            'call_focus_content',
            'call_focus_form',
            'call_focus_movement',
            'call_focus_synthesis',
        ]);
    });
});
