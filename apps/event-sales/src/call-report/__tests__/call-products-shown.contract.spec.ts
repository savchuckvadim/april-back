import {
    CALL_DEEP_ANALYSIS_SCHEMA,
    CALL_DEEP_ANALYSIS_SYSTEM_PROMPT,
} from '../contracts/call-deep-analysis.contract';
import {
    FOCUS_CONTENT_PROMPT,
    FOCUS_CONTENT_SCHEMA,
} from '../contracts/call-focus-analysis.contract';
import { buildFocusPasses } from '../contracts/call-focus-passes.contract';
import { PRODUCTS_SHOWN_SPEC } from '../contracts/call-products-shown.contract';

/**
 * Факт «что показывали» `productsShown` (решение владельца 07.12.2026): в
 * той же схеме и том же проходе, что `productsOffered`, описание — сразу
 * после строки productsOffered, слова — из задания владельца.
 */
const OFFERED_LINE =
    '- productsOffered — что именно предлагали, по одному на пункт.';

type Schema = {
    properties: Record<string, unknown>;
    required: string[];
};

describe('факт разбора productsShown', () => {
    it('описание — слова задания владельца', () => {
        expect(PRODUCTS_SHOWN_SPEC.replace(/\s+/g, ' ')).toBe(
            '- productsShown — что менеджер показал клиенту в системе в этом разговоре: ' +
                'сервисы, функции, экраны, по одному на пункт; показа не было — пустой массив.',
        );
    });

    it.each<[string, string, Schema]>([
        [
            'фокус «содержание»',
            FOCUS_CONTENT_PROMPT,
            FOCUS_CONTENT_SCHEMA as Schema,
        ],
        [
            'цельный разбор',
            CALL_DEEP_ANALYSIS_SYSTEM_PROMPT,
            CALL_DEEP_ANALYSIS_SCHEMA as Schema,
        ],
    ])(
        '%s: описание сразу после productsOffered, поле в схеме и required рядом с ним',
        (_name, prompt, schema) => {
            expect(prompt).toContain(
                `${OFFERED_LINE}\n${PRODUCTS_SHOWN_SPEC}\n`,
            );
            expect(prompt.split(PRODUCTS_SHOWN_SPEC)).toHaveLength(2);
            expect(schema.properties.productsShown).toEqual({
                type: 'array',
                items: { type: 'string' },
            });
            const at = schema.required.indexOf('productsOffered');
            expect(schema.required[at + 1]).toBe('productsShown');
        },
    );

    it('задание с цитатами: проход «содержание» тоже просит показанное', () => {
        const content = buildFocusPasses({
            quoteEvidence: true,
            callType: 'presentation',
        }).find(pass => pass.key === 'content');
        expect(content?.prompt).toContain(PRODUCTS_SHOWN_SPEC);
        expect((content?.schema as Schema | undefined)?.required).toContain(
            'productsShown',
        );
    });

    it('другие проходы показанного не просят', () => {
        for (const pass of buildFocusPasses({
            quoteEvidence: false,
            callType: 'presentation',
        })) {
            expect(pass.prompt.includes('productsShown')).toBe(
                pass.key === 'content',
            );
        }
    });
});
