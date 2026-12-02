import { createHash } from 'crypto';
import {
    POLYANSKY_METHODOLOGY,
    parseMethodology,
    type Methodology,
} from '@lib/call-lib';
import { CALL_REPORT_CALL_TYPE_CODES } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import {
    buildMethodologyPassPrompt,
    buildMethodologyPassSchema,
} from '../contracts/methodology-pass.contract';
import { buildMethodologyPass } from '../services/call-focus-methodology.util';

/**
 * Задание прохода «методика» для конфигов БЕЗ новых полей (вид пункта,
 * чьи слова, группы, режим прохода) не меняется ни на байт: смена промпта
 * начала бы новую серию оценок. Отпечатки сняты с кода ДО появления новых
 * полей (01.12.2026); правка, которая их меняет, протекла в путь по
 * умолчанию — чинить код, а не отпечатки.
 */

const hash = (value: unknown): string =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Своя методика портала без новых полей: правила, подсказки, факт, правило кода, спирали. */
const OWN_CONFIG = {
    code: 'own-legacy',
    title: 'Своя',
    version: '1.2.0',
    types: ['presentation', 'refine', 'decision'],
    principles: ['Цену называем после показа.'],
    checkpoints: [
        {
            code: 'pres.needs',
            title: 'Резюмировал потребности вслух',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
            hint: 'итог выявления словами менеджера',
        },
        {
            code: 'pres.price',
            title: 'Не называл цену до показа',
            types: ['presentation', 'refine'],
            evidence: 'fact',
            mandatory: false,
        },
        {
            code: 'pres.step',
            title: 'Назначил следующий шаг',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
            ending: true,
        },
        {
            code: 'pres.rule',
            title: 'Шаг полный',
            types: ['presentation'],
            evidence: 'fact',
            mandatory: true,
            rule: [{ op: 'is', field: 'nextStepComplete', value: true }],
        },
    ],
    spirals: { enabled: true, minFull: 2, types: ['presentation', 'decision'] },
};

const ownMethodology = (): Methodology => {
    const parsed = parseMethodology(OWN_CONFIG);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    return parsed.value;
};

/** Отпечаток задания по всем типам звонков: промпт и схема. */
const fingerprint = (methodology: Methodology): Record<string, string> =>
    Object.fromEntries(
        [...CALL_REPORT_CALL_TYPE_CODES, null].map(callType => [
            String(callType),
            hash({
                prompt: buildMethodologyPassPrompt(methodology, callType),
                schema: buildMethodologyPassSchema(methodology, callType),
            }),
        ]),
    );

/** Без пунктов для типа: промпт «пунктов нет», схемы нет. */
const POLYANSKY_EMPTY =
    '063553cb15d3caba71a454103d3dc23b3055ca4de337c6e7e0f2348d619e2365';
const POLYANSKY_HASHES: Record<string, string> = {
    call: '15e7222be56f3abb5aed0372543e208aeb8b5c9eb0d99c567acf2b3e68360819',
    cold: 'c8927ed94313aa58ab89a5bd055fda07c891131c1e84f6da29a35b031005ef70',
    decision:
        '79267cf413769dc0a665436e08bfbf963a75d1578c6b9e4c80a40cfb52b6dea3',
    event_invite: POLYANSKY_EMPTY,
    irrelevant: POLYANSKY_EMPTY,
    null: POLYANSKY_EMPTY,
    other: POLYANSKY_EMPTY,
    payment: '2f963b31911ad08cc0e1337d54ac7d814c5009fff2a2dbab22a56f669be54154',
    presentation:
        'd205d10fd8827f78dbacbdca0bd1a0b2f7dc08eef6f3c1955672fef0c0b81113',
    refine: 'beced12532ff72f5774045fbe573bf32bcd150e8d577fb890819624cb4f7a0c4',
    site_lead: POLYANSKY_EMPTY,
};

const OWN_EMPTY =
    '3a3da15054f0c55024fcb8f02d15a58de1ee5585e332ab5886c0547f13ec1db0';
const OWN_HASHES: Record<string, string> = {
    call: OWN_EMPTY,
    cold: OWN_EMPTY,
    decision:
        '88e9e0c1a2b4f7021c355de4371eb8d100996d38203991f95eddad007663c180',
    event_invite: OWN_EMPTY,
    irrelevant: OWN_EMPTY,
    null: OWN_EMPTY,
    other: OWN_EMPTY,
    payment: OWN_EMPTY,
    presentation:
        '8cf83c4d6db3d647544664979cc3929cfebcbbd1af9ad06af3bd431cf79c1082',
    refine: '0aee751a61fd77149c02ffe28950e7e73de0f3db34a9a5732d0ee027ca2eb3b8',
    site_lead: OWN_EMPTY,
};

describe('проход «методика»: задание без новых полей не меняется', () => {
    it('встроенная методика Полянского — те же промпт и схема по всем типам звонков', () => {
        expect(fingerprint(POLYANSKY_METHODOLOGY)).toEqual(POLYANSKY_HASHES);
    });

    it('своя методика без новых полей — те же промпт и схема по всем типам звонков', () => {
        expect(fingerprint(ownMethodology())).toEqual(OWN_HASHES);
    });

    it('проход собирается одним запросом из тех же промпта и схемы', () => {
        const pass = buildMethodologyPass(
            {
                methodology: POLYANSKY_METHODOLOGY,
                scope: 'common',
                source: 'builtin',
                versionTag: 'polyansky@1.0.0',
            },
            'presentation',
        );
        expect(pass?.mode).toBe('single');
        if (pass?.mode !== 'single') return;
        expect(hash({ prompt: pass.prompt, schema: pass.schema })).toBe(
            POLYANSKY_HASHES.presentation,
        );
    });

    it('разбор старого конфига не добавляет новых полей: ни вида, ни чьих слов, ни группы, ни режима', () => {
        const methodology = ownMethodology();
        expect(methodology.passMode).toBeUndefined();
        for (const checkpoint of methodology.checkpoints) {
            expect(Object.keys(checkpoint)).toEqual(
                expect.not.arrayContaining(['kind', 'subject', 'group']),
            );
        }
    });
});
