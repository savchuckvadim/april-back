import { Logger } from '@nestjs/common';
import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import {
    stripAnalysisJsonTails,
    stripJsonTail,
    stripJsonTailsDeep,
} from '../services/agent-analysis-json-tail.util';
import { normalizeAgentAnalysis } from '../services/agent-analysis-normalize.util';

/**
 * Прод 07.12.2026, звонок 5395: «Суть разговора» кончалась на `"}` — хвост
 * JSON внутри строки ответа модели. Хвост срезается при нормализации,
 * законные кавычки и парные скобки остаются.
 */
function makeLogger() {
    const log = jest.fn<void, [string]>();
    const warn = jest.fn<void, [string]>();
    return { logger: { log, warn } as unknown as Logger, log, warn };
}

describe('stripJsonTail', () => {
    it.each([
        ['Клиент перезвонит в четверг."}', 'Клиент перезвонит в четверг.'],
        ['Клиент перезвонит в четверг."}]', 'Клиент перезвонит в четверг.'],
        ['Клиент перезвонит в четверг."}}', 'Клиент перезвонит в четверг.'],
        ['Клиент перезвонит в четверг."},', 'Клиент перезвонит в четверг.'],
        ['Клиент перезвонит в четверг." }\n', 'Клиент перезвонит в четверг.'],
        ['Клиент перезвонит в четверг. }', 'Клиент перезвонит в четверг.'],
        ['Клиент перезвонит в четверг.}', 'Клиент перезвонит в четверг.'],
        ['Клиент перезвонит в четверг.]', 'Клиент перезвонит в четверг.'],
        ['Клиент перезвонит.\\"}', 'Клиент перезвонит.'],
    ])('срезает хвост %j', (input, expected) => {
        expect(stripJsonTail(input)).toBe(expected);
    });

    it.each([
        'Клиент сказал "нет".',
        'Работают в системе "Гарант"',
        'Тариф {базовый} обсуждали',
        'Обсудили пакет {базовый}',
        'Список [Гарант, Консультант]',
        '{"a":"b"}',
        'Обычный текст без хвоста.',
        // Законная скобка с парой в конце текста.
        'Отправить КП (см. п. 3)',
        'Клиент назвал цену [00:12]',
        'Работают по закупкам (44-ФЗ)',
        // Нечётная кавычка без скобок: дюймы, оборванная цитата.
        'Монитор 27"',
        'Клиент сказал "нет, пока',
        'Итог: "Гарант" подходит, но "дорого"',
        'Ответ "да" и "нет',
    ])('не меняет %j', input => {
        expect(stripJsonTail(input)).toBe(input);
    });

    it('парная кавычка перед непарной скобкой остаётся', () => {
        expect(stripJsonTail('Клиент сказал "да"}')).toBe('Клиент сказал "да"');
    });

    it('пустое и не-строка не падают', () => {
        expect(stripJsonTail('')).toBe('');
        expect(stripJsonTail('   ')).toBe('   ');
        expect(stripJsonTail(null)).toBeNull();
        expect(stripJsonTail(undefined)).toBeUndefined();
        expect(stripJsonTail(42)).toBe(42);
    });
});

describe('stripJsonTailsDeep', () => {
    it('называет пути изменённых полей и не мутирует исходник', () => {
        const source = {
            summary: 'Итог."}',
            sections: [{ analysis: 'Ок.' }, { analysis: 'Разбор."}]' }],
            recommendations: ['Позвонить."}'],
            score: 7,
        };
        const { value, fields } = stripJsonTailsDeep(source);
        expect(fields).toEqual([
            'summary',
            'sections[1].analysis',
            'recommendations[0]',
        ]);
        expect(value).toEqual({
            summary: 'Итог.',
            sections: [{ analysis: 'Ок.' }, { analysis: 'Разбор.' }],
            recommendations: ['Позвонить.'],
            score: 7,
        });
        expect(source.summary).toBe('Итог."}');
    });
});

describe('stripAnalysisJsonTails', () => {
    it('одна строка warn с номером расшифровки и полями, без текста', () => {
        const { logger, warn } = makeLogger();
        stripAnalysisJsonTails(
            '5395',
            { summary: 'Секретный текст клиента."}', speechAnalysis: 'X}' },
            logger,
        );
        expect(warn).toHaveBeenCalledTimes(1);
        const line = warn.mock.calls[0][0];
        expect(line).toContain('5395');
        expect(line).toContain('summary, speechAnalysis');
        expect(line).not.toContain('Секретный');
    });

    it('без хвостов — тот же объект и тишина в журнале', () => {
        const { logger, warn } = makeLogger();
        const dto = { summary: 'Чисто.' };
        expect(stripAnalysisJsonTails('1', dto, logger)).toBe(dto);
        expect(warn).not.toHaveBeenCalled();
    });
});

describe('normalizeAgentAnalysis: хвост JSON', () => {
    it('поле в нормализованном разборе очищено', () => {
        const { logger, warn } = makeLogger();
        const dto = {
            callType: 'cold',
            summary: 'Клиент работает в "Гарант", перезвонит в четверг."}',
            presentationDone: false,
            recommendations: ['Позвонить в четверг."}]'],
        } as AgentCallAnalysisDto;
        const result = normalizeAgentAnalysis('5395', 'agent', dto, logger);
        expect(result.summary).toBe(
            'Клиент работает в "Гарант", перезвонит в четверг.',
        );
        expect(result.recommendations).toEqual(['Позвонить в четверг.']);
        expect(
            warn.mock.calls.some(([line]) => line.includes('Хвост JSON')),
        ).toBe(true);
    });
});
