import { CONVERSATION_CHECK_EDGE_CHARS } from '../conversation/conversation.const';
import {
    buildCallContinuationUserContent,
    CALL_CONTINUATION_CONFIDENCES,
    CALL_CONTINUATION_PROMPT,
    CALL_CONTINUATION_SCHEMA,
    CALL_CONTINUATION_SCHEMA_NAME,
} from '../contracts/call-continuation.contract';

/** Постановка задания дословно (system), по строкам. */
const EXPECTED_PROMPT = [
    'Ты проверяешь, являются ли две записи телефонных звонков одним разговором.',
    'Обе записи — звонки одного и того же менеджера по продажам, вторая началась',
    'вскоре после конца первой; к какой карточке CRM привязаны записи, сказано во',
    'входе. Часто это один разговор: связь оборвалась, и кто-то перезвонил. Но',
    'бывает и иначе: первый разговор закончился как положено, а второй — новый',
    'звонок по другому поводу, звонок другому человеку в той же компании или',
    'недозвон.',
    '',
    'Перед тобой конец первой записи и начало второй. Реши, продолжает ли вторая',
    'запись тот же разговор.',
    '',
    'Признаки продолжения: первая запись обрывается на полуслове или без прощания;',
    'во второй звучит «связь прервалась», «что-то сорвалось», «на чём мы',
    'остановились», «продолжим»; во второй продолжают ту же тему без нового',
    'знакомства и без нового повода; тот же собеседник.',
    '',
    'Признаки отдельного разговора: в первой записи стороны попрощались и обо всём',
    'договорились; во второй менеджер заново представляется и называет новый повод;',
    'отвечает другой человек, и разговор начинается сначала; вторая запись —',
    'автоответчик, гудки или «перезвоните позже».',
    '',
    'Исключения.',
    '- Повторное приветствие и представление во второй записи — не признак',
    '  отдельного разговора, если это перезвон тому же собеседнику по той же',
    '  теме, а первая запись оборвалась без прощания.',
    '- Прощание в первой записи — не признак отдельного разговора, если разговор',
    '  прервали из-за технической проблемы (не видно экрана, пропал звук,',
    '  сорвалась демонстрация, не открывается доступ, плохая связь) и',
    '  договорились сразу перезвонить, через несколько минут.',
    'Исключения не действуют, когда разговор отложили по просьбе собеседника или',
    'по другой причине («я на совещании, наберите через 15 минут», «перезвоните',
    'после обеда»): такую пару оценивай по общим признакам выше.',
    '',
    'Если во входе сказано, что записи привязаны к разным карточкам CRM, отвечай',
    'true только при явных признаках в самих репликах, что во второй записи тот же',
    'собеседник и тот же разговор: во второй записи ссылаются на обрыв («связь',
    'прервалась», «на чём остановились»), продолжают ту же демонстрацию или тот же',
    'вопрос, обращаются к собеседнику тем же именем. Та же компания сама по себе не',
    'признак: звонок другому человеку в той же компании — отдельный разговор.',
    'Названия карточек во входе — справка, а не часть разговора: совпадение',
    'названий ничего не доказывает. Без явных признаков — false.',
    '',
    'Верни:',
    '- continuation — true, если вторая запись продолжает тот же разговор; иначе',
    '  false.',
    '- confidence — high, если это видно из текста; low, если судить не по чему',
    '  или признаки противоречат друг другу.',
    '- reason — одной фразой, по какому признаку ты так решил.',
    '',
    'Правило: сомневаешься — confidence low. Склеивать разговоры по догадке нельзя.',
].join('\n');

describe('задание «это продолжение?»: роль, задание и схема', () => {
    it('имя роли — call_continuation_check', () => {
        expect(CALL_CONTINUATION_SCHEMA_NAME).toBe('call_continuation_check');
    });

    it('текст задания совпадает с постановкой посимвольно', () => {
        expect(CALL_CONTINUATION_PROMPT).toBe(EXPECTED_PROMPT);
        expect(CALL_CONTINUATION_PROMPT).not.toContain('\r');
    });

    it('признаки продолжения и отдельного разговора — дословно как в прошлой версии (в проде): «называет новый повод»', () => {
        const text = CALL_CONTINUATION_PROMPT.replace(/\s+/g, ' ');

        expect(text).toContain(
            'Признаки продолжения: первая запись обрывается на полуслове или без прощания; во второй звучит «связь прервалась», «что-то сорвалось», «на чём мы остановились», «продолжим»; во второй продолжают ту же тему без нового знакомства и без нового повода; тот же собеседник.',
        );
        expect(text).toContain(
            'Признаки отдельного разговора: в первой записи стороны попрощались и обо всём договорились; во второй менеджер заново представляется и называет новый повод; отвечает другой человек, и разговор начинается сначала; вторая запись — автоответчик, гудки или «перезвоните позже».',
        );
    });

    it('исключения: повторное представление — при обрыве без прощания; прощание — при техническом сбое и уговоре сразу перезвонить', () => {
        const text = CALL_CONTINUATION_PROMPT.replace(/\s+/g, ' ');

        expect(text).toContain(
            'Исключения. - Повторное приветствие и представление во второй записи — не признак отдельного разговора, если это перезвон тому же собеседнику по той же теме, а первая запись оборвалась без прощания.',
        );
        expect(text).toContain(
            '- Прощание в первой записи — не признак отдельного разговора, если разговор прервали из-за технической проблемы (не видно экрана, пропал звук, сорвалась демонстрация, не открывается доступ, плохая связь) и договорились сразу перезвонить, через несколько минут.',
        );
        // Без тавтологии и без «одного из двух условий» прошлой редакции.
        expect(text).not.toContain('одно из двух условий');
        expect(text).not.toContain('Прощание в первой записи и повторное');
    });

    it('разговор отложили («наберите через 15 минут») — исключения не действуют, пару оценивают по общим признакам', () => {
        const text = CALL_CONTINUATION_PROMPT.replace(/\s+/g, ' ');

        expect(text).toContain(
            'Исключения не действуют, когда разговор отложили по просьбе собеседника или по другой причине («я на совещании, наберите через 15 минут», «перезвоните после обеда»): такую пару оценивай по общим признакам выше.',
        );
        expect(text).not.toContain('не исключение: это отдельный разговор');
    });

    it('карточка CRM — во входе; для разных карточек «да» только при явных признаках в репликах, та же компания и совпадение названий карточек — не признак', () => {
        const text = CALL_CONTINUATION_PROMPT.replace(/\s+/g, ' ');

        expect(text).not.toMatch(/одной и той же сделке/);
        expect(text).not.toContain('решай только по тексту');
        expect(text).not.toContain('то же имя или та же компания');
        expect(text).toContain(
            'к какой карточке CRM привязаны записи, сказано во входе',
        );
        expect(text).toContain(
            'Если во входе сказано, что записи привязаны к разным карточкам CRM, отвечай true только при явных признаках в самих репликах, что во второй записи тот же собеседник и тот же разговор',
        );
        expect(text).toContain(
            'Та же компания сама по себе не признак: звонок другому человеку в той же компании — отдельный разговор.',
        );
        expect(text).toContain(
            'Названия карточек во входе — справка, а не часть разговора: совпадение названий ничего не доказывает.',
        );
        expect(text).toContain('Без явных признаков — false.');
    });

    it('схема строгая: три обязательных поля, лишних нет, уверенность — high или low', () => {
        expect(CALL_CONTINUATION_SCHEMA.additionalProperties).toBe(false);
        expect([...CALL_CONTINUATION_SCHEMA.required].sort()).toEqual([
            'confidence',
            'continuation',
            'reason',
        ]);
        expect(Object.keys(CALL_CONTINUATION_SCHEMA.properties).sort()).toEqual(
            [...CALL_CONTINUATION_SCHEMA.required].sort(),
        );
        expect(CALL_CONTINUATION_SCHEMA.properties.continuation.type).toBe(
            'boolean',
        );
        expect(CALL_CONTINUATION_SCHEMA.properties.reason.type).toBe('string');
        expect(CALL_CONTINUATION_SCHEMA.properties.confidence.enum).toEqual([
            'high',
            'low',
        ]);
        expect([...CALL_CONTINUATION_CONFIDENCES]).toEqual(['high', 'low']);
    });
});

describe('buildCallContinuationUserContent: пауза в заголовке второй записи', () => {
    const build = (gapSec: number | null) =>
        buildCallContinuationUserContent({
            previousText: '[00:00] Менеджер: раз',
            nextText: '[00:00] Менеджер: два',
            gapSec,
        });

    it('пауза в минутах, округление вверх', () => {
        expect(build(240)).toBe(
            [
                'КОНЕЦ ПЕРВОЙ ЗАПИСИ:',
                '[00:00] Менеджер: раз',
                '',
                'ВТОРАЯ ЗАПИСЬ НАЧАЛАСЬ ЧЕРЕЗ 4 МИН ПОСЛЕ КОНЦА ПЕРВОЙ. НАЧАЛО ВТОРОЙ ЗАПИСИ:',
                '[00:00] Менеджер: два',
            ].join('\n'),
        );
        expect(build(60)).toContain('НАЧАЛАСЬ ЧЕРЕЗ 1 МИН ПОСЛЕ');
        expect(build(61)).toContain('НАЧАЛАСЬ ЧЕРЕЗ 2 МИН ПОСЛЕ');
    });

    it('меньше минуты — «МЕНЬШЕ ЧЕМ ЧЕРЕЗ МИНУТУ»', () => {
        for (const gap of [0, 30, 59]) {
            expect(build(gap)).toBe(
                [
                    'КОНЕЦ ПЕРВОЙ ЗАПИСИ:',
                    '[00:00] Менеджер: раз',
                    '',
                    'ВТОРАЯ ЗАПИСЬ НАЧАЛАСЬ МЕНЬШЕ ЧЕМ ЧЕРЕЗ МИНУТУ ПОСЛЕ КОНЦА ПЕРВОЙ. НАЧАЛО ВТОРОЙ ЗАПИСИ:',
                    '[00:00] Менеджер: два',
                ].join('\n'),
            );
        }
    });

    it('одна и та же карточка CRM — во входе сначала строка об этом', () => {
        const content = buildCallContinuationUserContent({
            previousText: 'раз',
            nextText: 'два',
            gapSec: 120,
            cards: { kind: 'same', card: 'сделка' },
        });

        expect(
            content.startsWith(
                'ЗАПИСИ ПРИВЯЗАНЫ К ОДНОЙ И ТОЙ ЖЕ КАРТОЧКЕ CRM: сделка.\n\nКОНЕЦ ПЕРВОЙ ЗАПИСИ:\nраз',
            ),
        ).toBe(true);
    });

    it('записи разных карточек CRM — сначала строка о карточках; карточки не заданы — строки нет', () => {
        const content = buildCallContinuationUserContent({
            previousText: '[00:00] Менеджер: раз',
            nextText: '[00:00] Менеджер: два',
            gapSec: 120,
            cards: {
                kind: 'different',
                previous: 'сделка «ООО Ромашка»',
                next: 'контакт',
            },
        });

        expect(content).toBe(
            [
                'ЗАПИСИ ПРИВЯЗАНЫ К РАЗНЫМ КАРТОЧКАМ CRM: первая — сделка «ООО Ромашка», вторая — контакт.',
                '',
                'КОНЕЦ ПЕРВОЙ ЗАПИСИ:',
                '[00:00] Менеджер: раз',
                '',
                'ВТОРАЯ ЗАПИСЬ НАЧАЛАСЬ ЧЕРЕЗ 2 МИН ПОСЛЕ КОНЦА ПЕРВОЙ. НАЧАЛО ВТОРОЙ ЗАПИСИ:',
                '[00:00] Менеджер: два',
            ].join('\n'),
        );
        expect(build(120).startsWith('КОНЕЦ ПЕРВОЙ ЗАПИСИ:')).toBe(true);
        expect(
            buildCallContinuationUserContent({
                previousText: 'раз',
                nextText: 'два',
                gapSec: 120,
                cards: null,
            }).startsWith('КОНЕЦ ПЕРВОЙ ЗАПИСИ:'),
        ).toBe(true);
    });

    it('пауза неизвестна — «ВТОРАЯ ЗАПИСЬ — СЛЕДУЮЩАЯ ПОСЛЕ ПЕРВОЙ»', () => {
        expect(build(null)).toBe(
            [
                'КОНЕЦ ПЕРВОЙ ЗАПИСИ:',
                '[00:00] Менеджер: раз',
                '',
                'ВТОРАЯ ЗАПИСЬ — СЛЕДУЮЩАЯ ПОСЛЕ ПЕРВОЙ. НАЧАЛО ВТОРОЙ ЗАПИСИ:',
                '[00:00] Менеджер: два',
            ].join('\n'),
        );
    });
});

describe('buildCallContinuationUserContent: обрезка конца и начала', () => {
    const lines = (prefix: string, count: number): string[] =>
        Array.from(
            { length: count },
            (_, index) =>
                `[${String(index).padStart(2, '0')}:00] ${prefix}: ${'слово '.repeat(10).trim()} ${index + 1}`,
        );

    const sections = (content: string) => {
        const [tail, head] = content
            .replace('КОНЕЦ ПЕРВОЙ ЗАПИСИ:\n', '')
            .split(/\n\nВТОРАЯ ЗАПИСЬ[^\n]*:\n/);

        return { tail, head };
    };

    it('конец первой — последние целые строки, начало второй — первые, по 2 000 знаков', () => {
        const previous = lines('Менеджер', 300);
        const next = lines('Клиент', 300);
        const { tail, head } = sections(
            buildCallContinuationUserContent({
                previousText: previous.join('\n'),
                nextText: next.join('\n'),
                gapSec: 120,
            }),
        );
        const tailLines = tail.split('\n');
        const headLines = head.split('\n');

        expect(tail.length).toBeLessThanOrEqual(CONVERSATION_CHECK_EDGE_CHARS);
        expect(head.length).toBeLessThanOrEqual(CONVERSATION_CHECK_EDGE_CHARS);
        expect(tailLines).toEqual(
            previous.slice(previous.length - tailLines.length),
        );
        expect(headLines).toEqual(next.slice(0, headLines.length));
        // Ещё одна строка уже не поместилась бы.
        expect(
            [
                previous[previous.length - tailLines.length - 1],
                ...tailLines,
            ].join('\n').length,
        ).toBeGreaterThan(CONVERSATION_CHECK_EDGE_CHARS);
        expect(
            [...headLines, next[headLines.length]].join('\n').length,
        ).toBeGreaterThan(CONVERSATION_CHECK_EDGE_CHARS);
    });

    it('короткие записи идут целиком', () => {
        const content = buildCallContinuationUserContent({
            previousText: 'раз\nдва',
            nextText: 'три\nчетыре',
            gapSec: 600,
        });

        expect(content).toContain('КОНЕЦ ПЕРВОЙ ЗАПИСИ:\nраз\nдва\n\n');
        expect(
            content.endsWith(
                'ПОСЛЕ КОНЦА ПЕРВОЙ. НАЧАЛО ВТОРОЙ ЗАПИСИ:\nтри\nчетыре',
            ),
        ).toBe(true);
    });

    it('последняя строка первой длиннее предела — её конец; первая строка второй — её начало', () => {
        const longPrevious = `${'а'.repeat(3000)}${'б'.repeat(CONVERSATION_CHECK_EDGE_CHARS)}`;
        const longNext = `${'в'.repeat(CONVERSATION_CHECK_EDGE_CHARS)}${'г'.repeat(3000)}`;
        const { tail, head } = sections(
            buildCallContinuationUserContent({
                previousText: `[00:00] Менеджер: до\n${longPrevious}`,
                nextText: `${longNext}\n[00:30] Менеджер: после`,
                gapSec: 90,
            }),
        );

        expect(tail).toBe('б'.repeat(CONVERSATION_CHECK_EDGE_CHARS));
        expect(head).toBe('в'.repeat(CONVERSATION_CHECK_EDGE_CHARS));
    });

    it('текст без переводов строк режется по знакам: конец первой и начало второй', () => {
        const previous = `${'а'.repeat(5000)}${'б'.repeat(10)}`;
        const next = `${'в'.repeat(10)}${'г'.repeat(5000)}`;
        const { tail, head } = sections(
            buildCallContinuationUserContent({
                previousText: previous,
                nextText: next,
                gapSec: 90,
            }),
        );

        expect(tail).toBe(previous.slice(-CONVERSATION_CHECK_EDGE_CHARS));
        expect(head).toBe(next.slice(0, CONVERSATION_CHECK_EDGE_CHARS));
    });
});
