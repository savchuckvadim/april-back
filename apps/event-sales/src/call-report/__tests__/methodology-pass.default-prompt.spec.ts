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
 * умолчанию — чинить код, а не отпечатки. Исключение — намеренная правка
 * задания для всех порталов с подъёмом версии: 09.12.2026 (focus-v3.9,
 * решение владельца: клиент сам закончил разговор — не обрыв связи)
 * пересняты все отпечатки — общее правило «ОБРЫВ СВЯЗИ» стоит в каждом
 * задании прохода, и статус not_applicable дополнен этим случаем.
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
    'e3f80b702fe19ece4d851eea8642458c8e721ea81ff4e63060d4a15b6b3fd7db';
const POLYANSKY_HASHES: Record<string, string> = {
    call: 'fed26e6462c85fe065f6bafb92c7c3981617c9e0db698ad4ead87bf468122843',
    cold: 'e1bcf0c72e91ca312085c9618150c542fa04e93336a79a5e513c071ebbe58a63',
    decision:
        '4e311e7a9744aa6a75a625093f30af80e9dab3e6723d5e2e52b6c6c6554d54c2',
    event_invite: POLYANSKY_EMPTY,
    irrelevant: POLYANSKY_EMPTY,
    null: POLYANSKY_EMPTY,
    other: POLYANSKY_EMPTY,
    payment: 'a3a21ba7661ebda588acd0af093ea0938c2eb6479243270a2960989131290e7c',
    presentation:
        '247a892bc3ba0de0f0c77f60f443657745dafd22b8da3004f55d7d428e9ae4c2',
    refine: '9c2a975c33b415f7bf28f751fa62beccbc8cbff5568d7b37dae9e33ce3859b1e',
    site_lead: POLYANSKY_EMPTY,
};

const OWN_EMPTY =
    'e1d960330e76ec2fb2b1e7c2884d7bfb33d51616d5ecbd99943ce7fa403cc670';
const OWN_HASHES: Record<string, string> = {
    call: OWN_EMPTY,
    cold: OWN_EMPTY,
    decision:
        'e290d30d3adbb31174b3551ef87b292a8cda1231b23f0f1c9df75f03b23a972b',
    event_invite: OWN_EMPTY,
    irrelevant: OWN_EMPTY,
    null: OWN_EMPTY,
    other: OWN_EMPTY,
    payment: OWN_EMPTY,
    presentation:
        '3f1cd95201085feca5583d31fcc552022cdd80d02c7688717ef0c755feca6fce',
    refine: '1a1c94c4c6495dd2bef8df0e0f2b72021963b8390c976a3a7d6cc63edf73cf91',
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
