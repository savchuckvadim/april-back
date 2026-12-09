import { POLYANSKY_METHODOLOGY } from '@lib/call-lib';
import {
    CALL_REPORT_ISSUE_CODES,
    CALL_REPORT_ISSUE_CONNECTION_LOST,
    CALL_REPORT_OUTCOME_CODES,
    CALL_REPORT_OUTCOME_CONNECTION_LOST,
} from '@lib/portal-lib/pbx/pbx-aicall-smart/type/pbx-aicall-report-facts.type';
import { CALL_REPORT_ENDED_BY_CODES } from '@lib/portal-lib/pbx/pbx-aicall-smart/type/pbx-aicall-report-facts.type';
import {
    CALL_AGREED_STEP_BLOCK,
    CALL_AGREED_STEP_RULE_VERSION,
} from '../contracts/call-agreed-step.contract';
import { CALL_CONNECTION_LOST_RULE } from '../contracts/call-connection-lost.contract';
import {
    CALL_CHECKLIST_LOST_BLOCK,
    CALL_CHECKLIST_LOST_RULE_VERSION,
    CHECKLIST_CLIENT_ENDED_ITEM_VALUE,
    CHECKLIST_CLIENT_ENDED_TOTAL_LINE,
    CHECKLIST_LOST_DROP_SIGN,
} from '../contracts/call-checklist-connection-lost.contract';
import {
    AFTER_PRESENTATION_CLOSING_RULE,
    CALL_DEEP_ANALYSIS_SYSTEM_PROMPT,
    DEEP_ANALYSIS_CORE_RULES,
    DEEP_ANALYSIS_OUTPUT_SPEC,
    DEEP_ANALYSIS_RULES_WITH_CONNECTION_LOST,
    OBJECTION_BOUNDARIES_SPEC,
    SECTION_FIELDS_SPEC,
} from '../contracts/call-deep-analysis.contract';
import { CLOSING_CHECKLISTS_SPEC } from '../contracts/call-focus-deal.contract';
import { FOCUS_SYNTHESIS_PROMPT } from '../contracts/call-focus-analysis.contract';
import { buildFocusPasses } from '../contracts/call-focus-passes.contract';
import { COMPLIANCE_REVIEW_PROMPT } from '../contracts/call-compliance-review.contract';
import { CALL_REVISION_PROMPT } from '../contracts/call-revision.contract';
import {
    CLOSING_FACTS_PROPERTIES,
    CLOSING_FACTS_REQUIRED,
    CLOSING_FACTS_SPEC,
    ENDED_BY_SCHEMA,
    ISSUES_SCHEMA,
    MOVEMENT_FACTS_PROPERTIES,
    MOVEMENT_FACTS_REQUIRED,
    MOVEMENT_FACTS_SPEC,
    OBJECTIONS_PRICE_FACTS_PROPERTIES,
    OBJECTIONS_PRICE_FACTS_SPEC,
    OUTCOME_SCHEMA,
} from '../contracts/call-report-facts.contract';
import {
    FACTS_CATCHUP_PROMPT,
    FACTS_CATCHUP_SCHEMA,
} from '../contracts/call-report-facts-catchup.contract';
import { RISK_FLAGS_SPEC } from '../contracts/call-risk-flags.contract';
import { PRESENTATION_AUDIT_PROMPT } from '../contracts/presentation-audit.contract';
import { buildMethodologyPassPrompt } from '../contracts/methodology-pass.contract';

/**
 * Обрыв связи — не вина менеджера (focus-v3.5 / v3.6, 26.11.2026): общее
 * правило стоит ровно один раз в каждом задании, где модель оценивает конец
 * разговора или ставит исход; новые коды исхода и сбоя принимает схема.
 */

const occurrences = (text: string, part: string): number =>
    text.split(part).length - 1;

/** Начало правила — по нему считаем, сколько раз оно встретилось. */
const RULE_HEAD = 'ОБРЫВ СВЯЗИ. Если запись кончается на полуслове';

/** Правило в тексте ровно один раз — целиком, а не обрывком. */
const expectRuleOnce = (prompt: string): void => {
    expect(occurrences(prompt, RULE_HEAD)).toBe(1);
    expect(occurrences(prompt, CALL_CONNECTION_LOST_RULE)).toBe(1);
};

const flat = (text: string): string => text.replace(/\s+/g, ' ');

describe('общее правило «обрыв связи»', () => {
    it('текст правила — по ключевым требованиям задания', () => {
        const rule = flat(CALL_CONNECTION_LOST_RULE);
        expect(rule).toContain('это обрыв связи, а не поступок менеджера');
        expect(rule).toContain('«бросил трубку»');
        expect(rule).toContain('«не завершил разговор»');
        expect(rule).toContain('недостижимый этап');
        expect(rule).toContain(
            'то, что прозвучало до обрыва, оценивай как обычно',
        );
        expect(rule).toContain(
            'сомневаешься, оборвалась связь или разговор закончили, — считай, что оборвалась связь',
        );
        // Модель читает правило как текст для людей: кодов в нём нет.
        expect(rule).not.toContain(CALL_REPORT_OUTCOME_CONNECTION_LOST);
    });

    it('ядро правил остаётся прежним, а версия с правилом — ядро плюс правило', () => {
        expect(DEEP_ANALYSIS_CORE_RULES).not.toContain(RULE_HEAD);
        expect(DEEP_ANALYSIS_RULES_WITH_CONNECTION_LOST).toBe(
            `${DEEP_ANALYSIS_CORE_RULES}\n\n${CALL_CONNECTION_LOST_RULE}`,
        );
        expectRuleOnce(DEEP_ANALYSIS_RULES_WITH_CONNECTION_LOST);
    });
});

describe('правило «обрыв связи» в заданиях модели — ровно один раз', () => {
    it('цельный глубокий разбор', () => {
        expectRuleOnce(CALL_DEEP_ANALYSIS_SYSTEM_PROMPT);
    });

    it('синтез', () => {
        expectRuleOnce(FOCUS_SYNTHESIS_PROMPT);
    });

    it('все четыре фокус-прохода прежнего задания', () => {
        const passes = buildFocusPasses({
            quoteEvidence: false,
            callType: 'presentation',
        });
        expect(passes.map(pass => pass.key)).toEqual([
            'form',
            'content',
            'movement',
            'closing',
        ]);
        for (const pass of passes) expectRuleOnce(pass.prompt);
    });

    it('все четыре фокус-прохода задания с цитатами — для презентации и для остальных типов', () => {
        for (const callType of ['presentation', 'cold', null]) {
            const passes = buildFocusPasses({ quoteEvidence: true, callType });
            expect(passes).toHaveLength(4);
            for (const pass of passes) expectRuleOnce(pass.prompt);
        }
    });

    it('проход «методика»: с пунктами и спиралями и для типа без спиралей', () => {
        for (const callType of ['presentation', 'cold']) {
            expectRuleOnce(
                buildMethodologyPassPrompt(POLYANSKY_METHODOLOGY, callType),
            );
        }
    });

    it('догон признаков', () => {
        expectRuleOnce(FACTS_CATCHUP_PROMPT);
    });

    it('сверка с регламентом, ночной ревизор и сверка отчётности конец разговора не оценивают — правила в них нет', () => {
        for (const prompt of [
            COMPLIANCE_REVIEW_PROMPT,
            CALL_REVISION_PROMPT,
            PRESENTATION_AUDIT_PROMPT,
        ]) {
            expect(prompt).not.toContain(RULE_HEAD);
        }
    });
});

describe('тексты заданий про обрыв связи', () => {
    it('описание разделов: обрыв связи — недостижимый этап, закрытие и шаг не оцениваются', () => {
        const spec = flat(SECTION_FIELDS_SPEC);
        expect(spec).toContain(
            'разговор просто не дошёл. Сюда же — обрыв связи посреди разговора: этапы, до которых разговор не успел дойти (закрытие, следующий шаг, работа с отказом), недостижимы.',
        );
        expect(spec).toContain(
            'оцениваются и в таком звонке. Закрытие и следующий шаг при обрыве связи и при завершении разговора клиентом не оцениваются, ЕСЛИ до них не дошли',
        );
        // Прежнее последнее предложение абзаца заменено, а не продублировано.
        expect(occurrences(spec, 'оцениваются и в таком звонке')).toBe(1);
    });

    it('описание исхода называет код connection_lost и отделяет его от no_contact', () => {
        const spec = flat(MOVEMENT_FACTS_SPEC);
        expect(spec).toContain(
            'connection_lost — разговор по существу шёл и оборвался',
        );
        expect(spec).toContain(
            'успели договориться или клиент отказал до обрыва',
        );
        expect(spec).toContain(
            'связь оборвалась раньше, чем начался разговор по существу',
        );
        // Обрыв больше не перечислен среди причин «без контакта» (прежнее «автоответчик, обрыв»).
        expect(spec).not.toContain('автоответчик, обрыв');
    });

    it('описание сбоев: «телефония» — помехи, «связь прервалась» — запись кончается на полуслове', () => {
        const spec = flat(MOVEMENT_FACTS_SPEC);
        expect(spec).toContain(
            'telephony — помехи, плохо слышно, не дозвонились в договорённое время',
        );
        expect(spec).toContain(
            'connection_lost — связь оборвалась посреди разговора: запись кончается на полуслове или без прощания (цитата — последняя прозвучавшая фраза)',
        );
        expect(spec).not.toContain('telephony — обрыв');
    });

    it('шапка фактов: при сомнении — обрыв связи, а не «более слабый вариант для менеджера»', () => {
        expect(flat(MOVEMENT_FACTS_SPEC)).toContain(
            'выбирай более слабый для менеджера. Исключение — обрыв связи: сомневаешься, оборвалась связь или разговор закончили, — считай, что оборвалась связь.',
        );
    });

    it('риск-флаги: при обрыве связи door_closed не ставится', () => {
        expect(flat(RISK_FLAGS_SPEC)).toContain(
            'При обрыве связи door_closed не ставится: возможности оставить дверь открытой у менеджера не было.',
        );
    });

    it('методика: пункты, до которых разговор не дошёл из-за обрыва, — not_applicable', () => {
        const prompt = flat(
            buildMethodologyPassPrompt(POLYANSKY_METHODOLOGY, 'presentation'),
        );
        expect(prompt).toContain(
            'Пункты, до которых разговор не дошёл из-за обрыва связи (резюме договорённостей, следующий шаг, прощание), — not_applicable, а не missed.',
        );
    });
});

/**
 * Клиент сам закончил разговор — не обрыв связи (focus-v3.9 / v3.10,
 * решение владельца 09.12.2026): «мне надо бежать, руководитель вызывает» в
 * конце 25-минутной презентации выходило исходом «связь прервалась» и
 * главной ошибкой менеджера.
 */
describe('клиент сам закончил разговор — не обрыв связи (focus-v3.9)', () => {
    it('правило: отдельный пункт — завершение по обстоятельствам клиента, исход по общему правилу, этапы недостижимы, без главной ошибки и сигнала', () => {
        const rule = flat(CALL_CONNECTION_LOST_RULE);
        expect(rule).toContain(
            'КЛИЕНТ САМ ЗАКОНЧИЛ РАЗГОВОР — это не обрыв связи.',
        );
        // Ревью 09.12.2026: в перечне реплик — только внешняя причина;
        // «давайте позже, я занят» и «перезвоню» из перечня убраны и названы
        // обычным завершением.
        expect(rule).toContain(
            'по внешней причине («мне надо бежать», «меня вызывают», «руководитель зовёт», «у меня начинается совещание»), и разговор на этом закончился',
        );
        expect(rule).toContain(
            'Внешняя причина, а не нежелание продолжать: «перезвоню», «давайте позже, я занят», «я подумаю», отказ — обычное завершение разговора, и менеджер обязан был зафиксировать дату.',
        );
        expect(rule).toContain(
            'это завершение по обстоятельствам клиента, не обрыв связи и не ошибка менеджера',
        );
        expect(rule).toContain(
            'успел менеджер при словах клиента зафиксировать дату или шаг — закрытие состоялось, оцени его как обычно',
        );
        expect(rule).toContain(
            'договорились о созвоне — «перезвон с датой», нет — «отложено», но не «связь прервалась»',
        );
        expect(rule).toContain(
            '(итог, следующий шаг, выход на решение, прощание), — недостижимые, как при обрыве',
        );
        expect(rule).toContain(
            'не делай из них главную ошибку менеджера и не ставь по ним сигнал руководителю',
        );
        expect(rule).toContain(
            'то, что прозвучало до этих слов, оценивай как обычно',
        );
    });

    it('«сомневаешься — обрыв» только когда слов о завершении нет вовсе; признак обрыва в первой фразе прежний', () => {
        const rule = flat(CALL_CONNECTION_LOST_RULE);
        expect(rule).toContain(
            'считай, что оборвалась связь; так считай только когда слов о завершении нет вовсе',
        );
        expect(rule).toContain(CHECKLIST_LOST_DROP_SIGN);
        // Пункт о клиенте стоит до пункта о сомнении: сомнение — последнее.
        expect(rule.indexOf('КЛИЕНТ САМ ЗАКОНЧИЛ РАЗГОВОР')).toBeLessThan(
            rule.indexOf('сомневаешься, оборвалась связь'),
        );
    });

    it('факты: шапка, исход и сбой connection_lost не считают слова клиента о завершении обрывом', () => {
        const spec = flat(MOVEMENT_FACTS_SPEC);
        expect(spec).toContain(
            'оборвалась связь. Но если клиент сам сказал, что должен закончить («мне надо бежать», «меня вызывают»), — это не обрыв, а завершение разговора по его обстоятельствам.',
        );
        expect(spec).toContain(
            'клиент сам сказал, что должен закончить, — не обрыв: callback_dated или postponed по общему правилу',
        );
        expect(spec).toContain(
            '(цитата — последняя прозвучавшая фраза) — слова клиента о том, что ему надо закончить, сбоем не считаются',
        );
        // Та же шапка — в обоих фокус-проходах.
        for (const text of [OBJECTIONS_PRICE_FACTS_SPEC, CLOSING_FACTS_SPEC]) {
            expect(flat(text)).toContain(
                'завершение разговора по его обстоятельствам',
            );
        }
    });

    it('описание разделов, риск-флаги и методика: завершение разговора клиентом — как обрыв', () => {
        const sections = flat(SECTION_FIELDS_SPEC);
        expect(sections).toContain(
            'То же, когда клиент сам закончил разговор по своим обстоятельствам («мне надо бежать», «меня вызывают»): это не обрыв связи, но этапы, до которых не дошли, так же недостижимы.',
        );
        // Условная формулировка (ревью 09.12.2026): не оцениваются, ЕСЛИ до
        // них не дошли; успел зафиксировать дату — закрытие оценивается.
        expect(sections).toContain(
            'Закрытие и следующий шаг при обрыве связи и при завершении разговора клиентом не оцениваются, ЕСЛИ до них не дошли; успел менеджер при словах клиента зафиксировать дату или шаг — закрытие состоялось, оцени его как обычно.',
        );
        expect(sections).not.toContain(
            'То же при завершении разговора клиентом по его обстоятельствам.',
        );
        expect(flat(RISK_FLAGS_SPEC)).toContain(
            'дверь открытой у менеджера не было. То же, когда клиент сам закончил разговор по своим обстоятельствам («мне надо бежать», «меня вызывают»).',
        );
        expect(
            flat(
                buildMethodologyPassPrompt(
                    POLYANSKY_METHODOLOGY,
                    'presentation',
                ),
            ),
        ).toContain(
            'not_applicable, а не missed. То же, когда клиент сам закончил разговор по своим обстоятельствам («мне надо бежать», «меня вызывают»).',
        );
    });

    it('правило портала «чек-листы при обрыве» (версия 2): завершение клиентом — как обрыв; «перезвоните позже» без внешней причины — обычное завершение', () => {
        const block = flat(CALL_CHECKLIST_LOST_BLOCK);
        expect(block).toContain(
            'Правило действует и когда клиент сам закончил разговор по своим обстоятельствам («мне надо бежать», «меня вызывают»; в фактах endedBy = client)',
        );
        expect(block).toContain(
            'Прощание, «перезвоните позже», «я подумаю», отказ без внешней причины — это обычное завершение разговора, а не обрыв и не завершение по обстоятельствам клиента',
        );
        expect(block).toContain(CHECKLIST_CLIENT_ENDED_ITEM_VALUE);
        expect(block).toContain(CHECKLIST_CLIENT_ENDED_TOTAL_LINE);
        expect(CALL_CHECKLIST_LOST_RULE_VERSION).toBe(2);
    });
});

/**
 * Ревью 09.12.2026: защита менеджера — не только текстом. Структурный
 * признак endedBy в фактах закрытия и движения, его описание в заданиях,
 * исключения в правиле закрытия после презентации, чек-листах, границах
 * возражения и правиле портала agreed_step.
 */
describe('признак endedBy — клиент закончил разговор по своим обстоятельствам', () => {
    it('схема признака — из справочника, с null; поле в фактах движения, закрытия и догона признаков', () => {
        expect(ENDED_BY_SCHEMA.enum).toEqual([
            ...CALL_REPORT_ENDED_BY_CODES,
            null,
        ]);
        expect(Object.keys(MOVEMENT_FACTS_PROPERTIES)).toContain('endedBy');
        expect([...MOVEMENT_FACTS_REQUIRED]).toContain('endedBy');
        expect(Object.keys(CLOSING_FACTS_PROPERTIES)).toContain('endedBy');
        expect([...CLOSING_FACTS_REQUIRED]).toContain('endedBy');
        expect(Object.keys(OBJECTIONS_PRICE_FACTS_PROPERTIES)).not.toContain(
            'endedBy',
        );
        expect(
            Object.keys(FACTS_CATCHUP_SCHEMA.properties as object),
        ).toContain('endedBy');
        expect([...FACTS_CATCHUP_SCHEMA.required]).toContain('endedBy');
    });

    it('описание признака: только прямые слова клиента о внешней причине; «перезвоню», «я занят», «я подумаю», отказ — null', () => {
        for (const text of [MOVEMENT_FACTS_SPEC, CLOSING_FACTS_SPEC]) {
            const spec = flat(text);
            expect(spec).toContain(
                'endedBy — кто закончил разговор раньше его конца: client — клиент сам прямо сказал, что должен закончить по внешней причине',
            );
            expect(spec).toContain(
                'Ставь ТОЛЬКО при таких словах клиента: это не обрыв связи (исход — по общему правилу, callback_dated или postponed) и не ошибка менеджера.',
            );
            expect(spec).toContain(
                'Иначе null: «перезвоню», «давайте позже, я занят», «я подумаю», отказ, прощание — обычное завершение, менеджер обязан был зафиксировать дату',
            );
        }
        // В проходе «возражения и цена» признака нет — он у закрытия.
        expect(OBJECTIONS_PRICE_FACTS_SPEC).not.toContain('endedBy —');
        // Тема «нет времени» отделена от слов клиента о завершении.
        expect(flat(MOVEMENT_FACTS_SPEC)).toContain(
            'слова клиента, что он должен закончить разговор по своим обстоятельствам, — не возражение, а endedBy = client',
        );
    });

    it('границы возражения: слова клиента о завершении — не no_time, а endedBy = client', () => {
        expect(flat(OBJECTION_BOUNDARIES_SPEC)).toContain(
            'это не возражение «нет времени» (no_time), а завершение разговора клиентом: признак endedBy = client в фактах',
        );
    });

    it('правило закрытия после презентации — с исключением для обрыва и завершения клиентом', () => {
        expect(flat(AFTER_PRESENTATION_CLOSING_RULE)).toContain(
            'грубая ошибка передачи инициативы (кроме обрыва связи и завершения разговора клиентом по его обстоятельствам: там закрытия не было и ошибки нет)',
        );
    });

    it('чек-листы в цельном разборе и проходе «закрытие»: пункты, до которых не дошли, — null, итог — null', () => {
        for (const text of [
            DEEP_ANALYSIS_OUTPUT_SPEC,
            CLOSING_CHECKLISTS_SPEC,
        ]) {
            const spec = flat(text);
            expect(spec).toContain(
                'Разговор закончен клиентом по его обстоятельствам (endedBy = client) и выполнены не все пункты — null (не оценён), а не false.',
            );
            expect(spec).toContain(
                'разговор закончен клиентом по его обстоятельствам и выяснены не все — null (не оценён)',
            );
            expect(spec).toContain(
                'или разговор закончен клиентом по его обстоятельствам и до пункта не дошли',
            );
            expect(spec).toContain(
                'или разговор закончен клиентом по его обстоятельствам и до блока не дошли',
            );
        }
    });

    it('правило портала agreed_step (версия 4): завершение клиентом — пункт 5 не ✗, «Хвост» не false', () => {
        expect(CALL_AGREED_STEP_RULE_VERSION).toBe(4);
        expect(flat(CALL_AGREED_STEP_BLOCK)).toContain(
            'Исключение — клиент сам закончил разговор по своим обстоятельствам («мне надо бежать», «меня вызывают»; в фактах endedBy = client) до выхода на решение: пункт не ✗, а null (не дошли), и «Хвост» из-за него не false (hvostDone = null)',
        );
    });
});

describe('схемы ответа принимают новые коды', () => {
    it('схема исхода собрана из справочника и содержит connection_lost', () => {
        expect(OUTCOME_SCHEMA.enum).toEqual([
            ...CALL_REPORT_OUTCOME_CODES,
            null,
        ]);
        expect(OUTCOME_SCHEMA.enum).toContain(
            CALL_REPORT_OUTCOME_CONNECTION_LOST,
        );
    });

    it('схема кода сбоя собрана из справочника и содержит connection_lost', () => {
        const codes = ISSUES_SCHEMA.items.properties.code.enum;
        expect(codes).toEqual([...CALL_REPORT_ISSUE_CODES]);
        expect(codes).toContain(CALL_REPORT_ISSUE_CONNECTION_LOST);
    });

    it('схема догона признаков принимает те же коды', () => {
        const properties = FACTS_CATCHUP_SCHEMA.properties;
        expect(properties.outcome.enum).toContain(
            CALL_REPORT_OUTCOME_CONNECTION_LOST,
        );
        expect(properties.issues.items.properties.code.enum).toContain(
            CALL_REPORT_ISSUE_CONNECTION_LOST,
        );
    });

    it('текст исхода и сбоя описывает каждый код справочников, включая новый', () => {
        for (const code of [
            ...CALL_REPORT_OUTCOME_CODES,
            ...CALL_REPORT_ISSUE_CODES,
        ]) {
            expect(MOVEMENT_FACTS_SPEC).toContain(`${code} —`);
        }
    });
});
