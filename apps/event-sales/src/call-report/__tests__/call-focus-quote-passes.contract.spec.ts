import { createHash } from 'crypto';
import {
    AI_ANALYSIS_SERIES_START,
    PROMPT_SERIES_START,
    versionSeriesDate,
} from '@lib/sales-ai-analytics';
import { FIVE_K_ITEM_KEYS, HVOST_STEP_KEYS } from '@lib/call-lib';
import {
    CHECKLIST_EVIDENCE_SPEC,
    EVIDENCE_QUOTE_RULES,
    NEED_ITEMS_SPEC,
    QUOTE_EVIDENCE_ENABLED,
    SECTION_EVIDENCE_SPEC,
    afterPresentationBlockFor,
    checklistsAskedFor,
} from '../contracts/call-evidence.contract';
import {
    AFTER_PRESENTATION_CLOSING_RULE,
    AFTER_PRESENTATION_STRICT_BLOCK,
    CALL_DEEP_ANALYSIS_SCHEMA,
    CALL_DEEP_ANALYSIS_SYSTEM_PROMPT,
} from '../contracts/call-deep-analysis.contract';
import {
    FOCUS_FORM_PROMPT,
    FOCUS_MOVEMENT_PROMPT,
    FOCUS_SECTION_CODES,
} from '../contracts/call-focus-analysis.contract';
import { CLOSING_CHECKLISTS_SPEC } from '../contracts/call-focus-deal.contract';
import {
    FOCUS_PASSES,
    buildFocusPasses,
    type FocusPass,
} from '../contracts/call-focus-passes.contract';
import {
    CALL_REPORT_PROMPT_VERSION,
    CALL_REPORT_PROMPT_VERSION_BASE,
    promptVersionFor,
} from '../contracts/call-report-versions.const';

/**
 * Задание с цитатами (focus-v3.4) и выключатель: пока он выключен, задание
 * модели прежнее — без блока цитат; с цитатами — строгие схемы с новыми
 * полями. Хэши ниже — снимок базового задания: сняты с кода до цитат
 * (a818f857, focus-v3.3) и пересняты 26.11.2026 после правки «обрыв связи»
 * (focus-v3.5); блок отчётности после презентации не менялся — его хэш
 * прежний. 07.12.2026 (focus-v3.7, «Специалист по закупкам») пересняты
 * хэши прохода «форма» и цельного разбора; в той же версии (на прод ещё не
 * выходила) — факт «что показывали» (productsShown): пересняты хэши прохода
 * «содержание» и цельного разбора. 09.12.2026 (focus-v3.9, решение
 * владельца: клиент сам закончил разговор — не обрыв; что не возражение)
 * пересняты хэши всех четырёх проходов и цельного разбора — общее правило
 * «ОБРЫВ СВЯЗИ» стоит в каждом задании; блок отчётности не тронут. В той же
 * версии (ревью 09.12.2026, до выкладки) пересняты все хэши, включая блок
 * отчётности: признак endedBy в схемах закрытия и цельного разбора,
 * условная формулировка описания разделов, исключение в правиле закрытия
 * после презентации, оговорки в чек-листах и границах возражения.
 */

const hash = (value: unknown): string =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Хэши {prompt, schema} проходов и цельного разбора: снимок focus-v3.9 после ревью (09.12.2026). */
const ORIGINAL_HASHES: Record<string, string> = {
    form: 'd27498ea5e46951c701a8d69f0fe5ceb2870cb89a02b50a5fe62e056f4ea9cb0',
    content: '49c629cfd675b5f668daf1ae5fd7972c4aed7647e7da98cbff6f1b68c0c402cd',
    movement:
        '4e43309befdb749962c34cc5d8d7db262f65ebf5fcac4fb7aa6d5bdd006cba78',
    closing: '6d58f9269864dbe7ba39199e4643451d71892ba735c59f18d77b4555f22dea05',
    // Блок обязательной отчётности после презентации (withCheckPresentation):
    // с 09.12.2026 — с исключением для обрыва и завершения разговора клиентом.
    afterPresentation:
        '09d4ddf6a578acebdbcdf67bc291cbd33e001c40345296fc8801a4ec128f8997',
    deep: 'c4cfb99f48cf2e9a190005b3fa996ed2984e30f8477e7e68d056071a20d4547f',
};

type Schema = Record<string, unknown>;

const propertiesOf = (schema: Schema): Schema => schema.properties as Schema;

/** Все объекты схемы со списком полей — для проверки strict-режима. */
function objectSchemas(schema: unknown): Schema[] {
    if (schema === null || typeof schema !== 'object') return [];
    const node = schema as Schema;
    const own = node.properties ? [node] : [];
    const nested = [
        ...Object.values((node.properties as Schema | undefined) ?? {}),
        node.items,
    ].flatMap(objectSchemas);
    return [...own, ...nested];
}

const passOf = (passes: readonly FocusPass[], key: string): FocusPass => {
    const pass = passes.find(item => item.key === key);
    if (!pass) throw new Error(`нет прохода ${key}`);
    return pass;
};

const sectionItemOf = (pass: FocusPass): Schema =>
    (propertiesOf(pass.schema).sections as Schema).items as Schema;

describe('задание фокус-проходов: выключатель цитат', () => {
    it('выключатель по умолчанию выключен, версия — базовая 3.9 в общей серии оценок', () => {
        expect(QUOTE_EVIDENCE_ENABLED).toBe(false);
        expect(CALL_REPORT_PROMPT_VERSION).toBe('focus-v3.9-2026-12-09');
        expect(Object.keys(PROMPT_SERIES_START)).toContain(
            CALL_REPORT_PROMPT_VERSION,
        );
        expect(versionSeriesDate(CALL_REPORT_PROMPT_VERSION)).toBe(
            AI_ANALYSIS_SERIES_START,
        );
        expect(promptVersionFor(false)).toBe(CALL_REPORT_PROMPT_VERSION_BASE);
    });

    it('без цитат — тот же список проходов для любого типа звонка', () => {
        for (const callType of ['presentation', 'refine', 'cold', null]) {
            expect(buildFocusPasses({ quoteEvidence: false, callType })).toBe(
                FOCUS_PASSES,
            );
        }
    });

    it('без цитат задание — снимок focus-v3.9 (хэши), блок отчётности не тронут', () => {
        // Одна сверка целого объекта: при расхождении видны сразу все хэши.
        expect({
            ...Object.fromEntries(
                FOCUS_PASSES.map(pass => [
                    pass.key,
                    hash({ prompt: pass.prompt, schema: pass.schema }),
                ]),
            ),
            afterPresentation: createHash('sha256')
                .update(AFTER_PRESENTATION_STRICT_BLOCK)
                .digest('hex'),
            deep: hash({
                prompt: CALL_DEEP_ANALYSIS_SYSTEM_PROMPT,
                schema: CALL_DEEP_ANALYSIS_SCHEMA,
            }),
        }).toEqual(ORIGINAL_HASHES);
    });

    it('обязательная отчётность без цитат — прежний блок у презентации и решения', () => {
        for (const callType of ['presentation', 'decision']) {
            expect(afterPresentationBlockFor(callType, false)).toBe(
                AFTER_PRESENTATION_STRICT_BLOCK,
            );
        }
        for (const callType of ['refine', 'cold', null]) {
            expect(afterPresentationBlockFor(callType, false)).toBe('');
        }
    });

    it('версия с цитатами 3.10 — в общей серии оценок', () => {
        const quotes = promptVersionFor(true);
        expect(quotes).toBe('focus-v3.10-2026-12-09');
        expect(Object.keys(PROMPT_SERIES_START)).toContain(quotes);
        expect(versionSeriesDate(quotes)).toBe(AI_ANALYSIS_SERIES_START);
    });
});

describe('задание с цитатами (focus-v3.4)', () => {
    const presentation = buildFocusPasses({
        quoteEvidence: true,
        callType: 'presentation',
    });
    const refine = buildFocusPasses({
        quoteEvidence: true,
        callType: 'refine',
    });

    it('ключи, подписи и зоны разделов — прежние', () => {
        expect(
            presentation.map(({ key, label, digestLabel }) => ({
                key,
                label,
                digestLabel,
            })),
        ).toEqual(
            FOCUS_PASSES.map(({ key, label, digestLabel }) => ({
                key,
                label,
                digestLabel,
            })),
        );
        for (const pass of presentation) {
            const section = propertiesOf(sectionItemOf(pass)).section as Schema;
            expect(section.enum).toEqual(FOCUS_SECTION_CODES[pass.key]);
        }
    });

    it('строгие схемы: в каждом объекте required — все поля, лишних полей нет', () => {
        for (const pass of [...presentation, ...refine]) {
            for (const node of objectSchemas(pass.schema)) {
                expect([...(node.required as string[])].sort()).toEqual(
                    Object.keys(propertiesOf(node)).sort(),
                );
                expect(node.additionalProperties).toBe(false);
            }
        }
    });

    it('у раздела — цитата и секунда рядом с asWas, в каждом проходе', () => {
        for (const pass of presentation) {
            const fields = Object.keys(propertiesOf(sectionItemOf(pass)));
            expect(fields).toEqual(
                expect.arrayContaining(['asWas', 'quote', 'startSec']),
            );
            expect(pass.prompt).toContain(EVIDENCE_QUOTE_RULES);
            expect(pass.prompt).toContain(SECTION_EVIDENCE_SPEC);
        }
    });

    it('форма и возражения: прежнее задание плюс блок цитат в конце', () => {
        expect(
            passOf(presentation, 'form').prompt.startsWith(FOCUS_FORM_PROMPT),
        ).toBe(true);
        expect(
            passOf(presentation, 'movement').prompt.startsWith(
                FOCUS_MOVEMENT_PROMPT,
            ),
        ).toBe(true);
    });

    it('содержание: needItems на месте needs, текст needs из задания убран', () => {
        const content = passOf(presentation, 'content');
        const keys = Object.keys(propertiesOf(content.schema));
        const before = Object.keys(
            propertiesOf(passOf([...FOCUS_PASSES], 'content').schema),
        );
        expect(keys).toEqual(
            before.map(key => (key === 'needs' ? 'needItems' : key)),
        );
        expect(content.prompt).toContain(NEED_ITEMS_SPEC);
        expect(content.prompt).not.toContain('- needs —');
    });

    it('закрытие презентации: «хвост» и 5К с местами пунктов, ключи — из анкеты', () => {
        const closing = passOf(presentation, 'closing');
        const properties = propertiesOf(closing.schema);
        expect(Object.keys(properties)).toEqual(
            expect.arrayContaining([
                'hvostDone',
                'hvostSteps',
                'fiveKItems',
                'hvostEvidence',
                'fiveKEvidence',
            ]),
        );
        const keyEnum = (field: string): unknown =>
            propertiesOf((properties[field] as Schema).items as Schema).key;
        expect((keyEnum('hvostEvidence') as Schema).enum).toEqual([
            ...HVOST_STEP_KEYS,
        ]);
        expect((keyEnum('fiveKEvidence') as Schema).enum).toEqual([
            ...FIVE_K_ITEM_KEYS,
        ]);
        expect(closing.prompt).toContain(CLOSING_CHECKLISTS_SPEC);
        expect(closing.prompt).toContain(CHECKLIST_EVIDENCE_SPEC);
    });

    it('закрытие не-презентации: «хвоста» и 5К в задании нет вовсе', () => {
        for (const callType of ['refine', 'decision', 'cold', null]) {
            const closing = passOf(
                buildFocusPasses({ quoteEvidence: true, callType }),
                'closing',
            );
            const keys = Object.keys(propertiesOf(closing.schema));
            expect(keys.filter(key => /hvost|fiveK/.test(key))).toEqual([]);
            expect(closing.prompt).not.toContain('hvost');
            expect(closing.prompt).not.toContain('«хвост»');
            expect(closing.prompt).not.toContain(CHECKLIST_EVIDENCE_SPEC);
        }
    });

    it('обязательная отчётность: у решения — правило оценки закрытия без «хвоста» и 5К, у презентации — весь блок', () => {
        const decision = afterPresentationBlockFor('decision', true);
        expect(decision).toContain(AFTER_PRESENTATION_CLOSING_RULE);
        expect(decision).toContain('не выше 5');
        expect(decision).not.toContain('«хвост»');
        expect(decision).not.toContain('5К');
        expect(afterPresentationBlockFor('presentation', true)).toBe(
            AFTER_PRESENTATION_STRICT_BLOCK,
        );
        for (const callType of ['refine', 'cold', null]) {
            expect(afterPresentationBlockFor(callType, true)).toBe('');
        }
    });

    it('«хвост» и 5К спрашиваются только у презентации', () => {
        expect(checklistsAskedFor('presentation')).toBe(true);
        for (const callType of ['decision', 'refine', 'cold', 'other', null]) {
            expect(checklistsAskedFor(callType)).toBe(false);
        }
    });

    it('прежнее задание блока цитат не содержит', () => {
        for (const pass of FOCUS_PASSES) {
            expect(pass.prompt).not.toContain(EVIDENCE_QUOTE_RULES);
            expect(pass.prompt).not.toContain('needItems');
        }
    });
});
