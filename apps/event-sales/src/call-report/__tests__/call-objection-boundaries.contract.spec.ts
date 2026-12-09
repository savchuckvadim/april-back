import {
    CALL_DEEP_ANALYSIS_SYSTEM_PROMPT,
    OBJECTION_BOUNDARIES_SPEC,
} from '../contracts/call-deep-analysis.contract';
import {
    FOCUS_FORM_PROMPT,
    FOCUS_SYNTHESIS_PROMPT,
} from '../contracts/call-focus-analysis.contract';
import {
    FOCUS_MOVEMENT_PROMPT,
    focusClosingPrompt,
} from '../contracts/call-focus-deal.contract';
import { buildFocusPasses } from '../contracts/call-focus-passes.contract';
import { FACTS_CATCHUP_PROMPT } from '../contracts/call-report-facts-catchup.contract';
import {
    MOVEMENT_FACTS_SPEC,
    OBJECTIONS_PRICE_FACTS_SPEC,
} from '../contracts/call-report-facts.contract';
import { ERROR_CHECKPOINTS_RULES } from '../contracts/methodology-pass-markers.contract';

/**
 * Что НЕ считается возражением (focus-v3.9 / v3.10, 09.12.2026, решение
 * владельца по отзыву методиста на звонок 09.12: модель записала два ложных
 * возражения). Цена конкурента и текущие расходы клиента — сведения о рынке,
 * а не «Цена»; названный юрист, бухгалтер, руководитель или предложение
 * менеджера подключить коллегу — выход на ЛПР (следующий шаг), а не
 * «подумать, посоветоваться». Подсказка одна и стоит там, где модель
 * собирает возражения; пункт-ошибка методики «звонок по обратной связи» —
 * только при реальной договорённости на такой звонок.
 */

const flat = (text: string): string => text.replace(/\s+/g, ' ');

const occurrences = (text: string, part: string): number =>
    text.split(part).length - 1;

describe('что НЕ возражение (focus-v3.9)', () => {
    it('подсказка — по решению владельца: цена конкурента и выход на ЛПР — не возражения', () => {
        const spec = flat(OBJECTION_BOUNDARIES_SPEC);
        expect(spec).toContain('НЕ возражение — в objections не записывай');
        expect(spec).toContain(
            'клиент назвал цену конкурента или сумму, которую платит сейчас («у нас Консультант за 20 тысяч в месяц»), без отказа и без «дорого» в адрес нашего предложения — это сведения о рынке, а не возражение по цене',
        );
        expect(spec).toContain(
            'возражение «Цена» — только оценка НАШЕЙ цены или условий',
        );
        expect(spec).toContain(
            'надо спросить юриста, бухгалтера, руководителя, или менеджер сам предлагает подключить другого сотрудника — это выход на другого пользователя или ЛПР, то есть следующий шаг',
        );
        expect(spec).toContain(
            'а не возражение «подумать, посоветоваться» (оно — только когда клиент этим откладывает ответ, не называя, с кем и зачем)',
        );
    });

    it('подсказка ровно один раз в проходе «возражения и цена» (без цитат и с цитатами) и в цельном разборе — после скрытого сопротивления, перед таймкодами', () => {
        for (const prompt of [
            FOCUS_MOVEMENT_PROMPT,
            CALL_DEEP_ANALYSIS_SYSTEM_PROMPT,
        ]) {
            expect(occurrences(prompt, OBJECTION_BOUNDARIES_SPEC)).toBe(1);
            expect(prompt.indexOf('«надо посоветоваться»')).toBeLessThan(
                prompt.indexOf(OBJECTION_BOUNDARIES_SPEC),
            );
            expect(prompt.indexOf(OBJECTION_BOUNDARIES_SPEC)).toBeLessThan(
                prompt.indexOf('reaction — ПЕРВАЯ реакция менеджера'),
            );
        }
        for (const callType of ['presentation', 'cold', null]) {
            const movement = buildFocusPasses({
                quoteEvidence: true,
                callType,
            }).find(pass => pass.key === 'movement');
            expect(
                occurrences(movement?.prompt ?? '', OBJECTION_BOUNDARIES_SPEC),
            ).toBe(1);
        }
    });

    it('в заданиях, где возражения не собирают, подсказки нет', () => {
        for (const prompt of [
            FOCUS_FORM_PROMPT,
            FOCUS_SYNTHESIS_PROMPT,
            focusClosingPrompt(true),
            focusClosingPrompt(false),
            FACTS_CATCHUP_PROMPT,
        ]) {
            expect(prompt).not.toContain(OBJECTION_BOUNDARIES_SPEC);
        }
    });

    it('подсказки тем согласованы: think_over — без «с кем и зачем», price — о нашей цене, not_decision_maker — отказ без выхода на решающего', () => {
        const spec = flat(MOVEMENT_FACTS_SPEC);
        expect(spec).toContain(
            'think_over — «подумаем», «посоветуемся» без того, с кем и зачем (названы юрист, бухгалтер, руководитель — это выход на ЛПР, не возражение)',
        );
        expect(spec).toContain(
            'price — дорого о нашей цене (цена конкурента или текущие расходы клиента без «дорого» — не возражение)',
        );
        expect(spec).toContain(
            'not_decision_maker — решает руководитель, «я не решаю» (как отказ обсуждать, без выхода на решающего)',
        );
        // Те же подсказки тем — в проходе «возражения и цена».
        expect(flat(OBJECTIONS_PRICE_FACTS_SPEC)).toContain(
            'think_over — «подумаем», «посоветуемся» без того, с кем и зачем',
        );
    });

    it('пункт-ошибка методики о звонке «по обратной связи» — только при реальной договорённости на такой звонок', () => {
        const rules = flat(ERROR_CHECKPOINTS_RULES);
        expect(rules).toContain(
            'not_applicable — ситуация, где её можно допустить, не возникла: ошибка о договорённости определённого вида (например, звонок «по обратной связи» вместо решения) ставится только при реальной такой договорённости',
        );
        expect(rules).toContain(
            'если о следующем звонке в разговоре не договаривались вовсе — not_applicable, а не done',
        );
    });
});
