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
 * задании прохода, и статус not_applicable дополнен этим случаем; в той же
 * версии (ревью 09.12.2026, до выкладки) пересняты ещё раз — уточнён текст
 * правила (внешняя причина, а не нежелание продолжать).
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
    '43e7cf50496492f2b31e7c4290f22235a527118e5996ee8f32db92b8f889223c';
const POLYANSKY_HASHES: Record<string, string> = {
    call: '5ccc1b1cde49e73230d2251861e27014e295f7787ce121a25aa6495f7628606c',
    cold: '08ad30825623be0cee801f8916410a4ce8f04064d061a168d4bf06bf0d2eb7bf',
    decision:
        'bfb979534a1773f6c8926d024e07b27a485fad2b2de96bcd9bbf8f1f8af5f15c',
    event_invite: POLYANSKY_EMPTY,
    irrelevant: POLYANSKY_EMPTY,
    null: POLYANSKY_EMPTY,
    other: POLYANSKY_EMPTY,
    payment: '605a09164fe9537124f99051a70c96fc21b861201933f457fd1b3d42f6bacfe0',
    presentation:
        'b69f59db8b9ca9218f902b1d95159bba3ed8ee1b7464d2759dc79b61c46af862',
    refine: '921df96642c0e67ee2b556ab60c339be0cd95f1304daa94f04c36c235118fec4',
    site_lead: POLYANSKY_EMPTY,
};

const OWN_EMPTY =
    '77cfe9486d9962b2a33f12751e4931ac9a877b6afc42afc75adca9874cede134';
const OWN_HASHES: Record<string, string> = {
    call: OWN_EMPTY,
    cold: OWN_EMPTY,
    decision:
        'faef1c395d9325d7907464ac95f9702f5b38158a19ff5267f5b4e13952452dcb',
    event_invite: OWN_EMPTY,
    irrelevant: OWN_EMPTY,
    null: OWN_EMPTY,
    other: OWN_EMPTY,
    payment: OWN_EMPTY,
    presentation:
        'c939ee4a3011aa863156957a04f77ab0cca90e14bc6a8e547b4b1229c8199e63',
    refine: '59167417b130d1408625c50d06e863676532cf04ae15e2331c1cb599e8080523',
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
