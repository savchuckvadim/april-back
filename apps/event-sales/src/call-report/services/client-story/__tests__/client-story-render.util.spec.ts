import type { CallPassportClientStory } from '../client-story.types';
import {
    historyHeadingOf,
    renderClientStoryClassifyFacts,
    renderClientStoryPromptLines,
} from '../client-story-render.util';

/** Паспорт случая 30.11 с правилом: отчёт, план, начало, хронология. */
const CASE: CallPassportClientStory = {
    callReport: {
        eventType: 'Холодный звонок',
        action: 'Состоялся',
        comment: 'она для себя дома хочет прогу',
        at: '30.11.2026 09:52',
        nextPlan: { eventType: 'Звонок', title: 'кп', date: '03.12.2026' },
    },
    story: [
        {
            date: '29.11.2026',
            eventType: 'Холодный звонок',
            action: 'Запланирован',
            comment: null,
        },
        {
            date: '27.11.2026',
            eventType: 'Заявка с сайта',
            action: 'Запланирован',
            comment: 'Холодный обзвон. Заявка.',
        },
    ],
    shownBefore: { status: 'no' },
    origin: { eventType: 'Заявка с сайта', date: '27.11.2026' },
};

describe('контекст работы с клиентом: блок фактов классификатора', () => {
    it('случай 30.11 — строки в порядке задания', () => {
        expect(renderClientStoryClassifyFacts(CASE)).toBe(
            '\n\nКОНТЕКСТ РАБОТЫ С КЛИЕНТОМ (сведения CRM и слова менеджера):\n' +
                '- Менеджер отметил этот разговор в отчёте как: «Холодный звонок» — «Состоялся». Его комментарий (слова менеджера): «она для себя дома хочет прогу».\n' +
                '- После разговора менеджер запланировал: «Звонок» — «кп», 03.12.2026.\n' +
                '- Первое событие по клиенту: «Заявка с сайта», 27.11.2026.\n' +
                '- Показ системы раньше: не проводился (по записям работы с клиентом).\n' +
                '- Последние события: 29.11 «Холодный звонок» — «Запланирован»; 27.11 «Заявка с сайта» — «Запланирован».',
        );
    });

    it('показ был: «проводился» с датой и без; неизвестно — только рядом с другими сведениями', () => {
        expect(
            renderClientStoryClassifyFacts({
                shownBefore: { status: 'yes', date: '28.11.2026' },
            }),
        ).toContain('- Показ системы раньше: проводился 28.11.2026.');
        expect(
            renderClientStoryClassifyFacts({ shownBefore: { status: 'yes' } }),
        ).toContain('- Показ системы раньше: проводился.');
        expect(
            renderClientStoryClassifyFacts({
                ...CASE,
                shownBefore: { status: 'unknown' },
            }),
        ).toContain('- Показ системы раньше: неизвестно.');
        expect(
            renderClientStoryClassifyFacts({
                story: [],
                shownBefore: { status: 'unknown' },
            }),
        ).toBe('');
    });

    it('строки без данных не выводятся: нет комментария, нет плана, нет хронологии', () => {
        const block = renderClientStoryClassifyFacts({
            callReport: {
                eventType: 'Звонок',
                action: 'Состоялся',
                comment: null,
                at: null,
            },
            story: [],
            shownBefore: { status: 'no' },
        });
        expect(block).toBe(
            '\n\nКОНТЕКСТ РАБОТЫ С КЛИЕНТОМ (сведения CRM и слова менеджера):\n' +
                '- Менеджер отметил этот разговор в отчёте как: «Звонок» — «Состоялся».\n' +
                '- Показ системы раньше: не проводился (по записям работы с клиентом).',
        );
    });

    it('паспорт без полей правила (правило выключено, кэш до правила) — блока нет', () => {
        expect(renderClientStoryClassifyFacts({})).toBe('');
        expect(renderClientStoryClassifyFacts({ story: CASE.story })).toBe('');
    });
});

describe('контекст работы с клиентом: разделы паспорта глубокого разбора', () => {
    it('запись менеджера, хронология с комментариями и строка о показе', () => {
        expect(renderClientStoryPromptLines(CASE)).toEqual([
            '- Запись менеджера об этом звонке (его слова из отчёта в CRM, не расшифровка):',
            '  • «Холодный звонок» — «Состоялся», 30.11.2026 09:52. Комментарий менеджера: «она для себя дома хочет прогу».',
            '  • После разговора менеджер запланировал: «Звонок» — «кп», 03.12.2026.',
            '- Хронология работы с клиентом (записи CRM по связке сделок за 60 дней до звонка, новые первыми):',
            '  • 29.11.2026 «Холодный звонок» — «Запланирован».',
            '  • 27.11.2026 «Заявка с сайта» — «Запланирован». Комментарий: «Холодный обзвон. Заявка.».',
            '  Первое событие по клиенту: «Заявка с сайта», 27.11.2026.',
            '- Показ системы раньше: не проводился (по записям работы с клиентом).',
        ]);
    });

    it('без правила — ни строки, заголовок истории прежний; с правилом — «Прошлые звонки связки»', () => {
        expect(renderClientStoryPromptLines({})).toEqual([]);
        expect(historyHeadingOf({})).toBe(
            '- История прошлых звонков этой сущности (новые первыми):',
        );
        expect(historyHeadingOf(CASE)).toContain('- Прошлые звонки связки');
    });

    it('неизвестно о показе и больше ничего — строки нет; есть прошлые звонки — строка есть', () => {
        const unknown: CallPassportClientStory = {
            shownBefore: { status: 'unknown' },
        };
        expect(renderClientStoryPromptLines(unknown)).toEqual([]);
        expect(
            renderClientStoryPromptLines({ ...unknown, history: [{}] }),
        ).toEqual(['- Показ системы раньше: неизвестно.']);
    });
});
