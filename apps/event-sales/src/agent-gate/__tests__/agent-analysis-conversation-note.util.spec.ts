import {
    CONVERSATION_NOTE_FULL_ANALYSIS,
    CONVERSATION_NOTE_OPENING,
    CONVERSATION_NOTE_REASON,
    CONVERSATION_NOTE_RECORDS_WORD,
    renderConversationRecordNote,
} from '../services/agent-analysis-conversation-note.util';
import { renderCallPageLink } from '../services/agent-analysis-text-render.util';

/**
 * Запись в таймлайн карточки ранней записи разговора: дословный текст, число
 * записей, ссылка на разбор главной записи в том же оформлении, что и в
 * обычном таймлайне разбора.
 */

const URL = 'https://site.test/call/42-abc';

describe('renderConversationRecordNote', () => {
    it('дословный текст: число записей и ссылка на страницу разбора главной записи', () => {
        expect(renderConversationRecordNote(2, URL)).toBe(
            'Этот звонок — часть разговора из 2 записей: связь прервалась, разговор продолжился следующим звонком. ' +
                `Полный разбор разговора — 🔎 [url=${URL}]Открыть разбор звонка: расшифровка, запись и места разбора[/url].`,
        );
    });

    it('число записей подставляется: от двух до пяти', () => {
        for (const count of [2, 3, 4, 5]) {
            expect(renderConversationRecordNote(count, URL)).toContain(
                `из ${count} записей:`,
            );
        }
    });

    it('ссылка оформлена так же, как в обычном таймлайне разбора (renderCallPageLink)', () => {
        expect(renderConversationRecordNote(3, URL)).toContain(
            renderCallPageLink(URL),
        );
    });

    it('адреса страницы нет — запись без ссылки и без обрывка подводки', () => {
        const text = renderConversationRecordNote(3, null);

        expect(text).toBe(
            'Этот звонок — часть разговора из 3 записей: связь прервалась, разговор продолжился следующим звонком.',
        );
        expect(text).not.toContain(CONVERSATION_NOTE_FULL_ANALYSIS);
        expect(text).not.toContain('[url=');
    });

    it('тексты — русские фразы без внутренних кодов', () => {
        for (const text of [
            CONVERSATION_NOTE_OPENING,
            CONVERSATION_NOTE_RECORDS_WORD,
            CONVERSATION_NOTE_REASON,
            CONVERSATION_NOTE_FULL_ANALYSIS,
        ]) {
            expect(text).toMatch(/^[А-Яа-яЁё —,\s]+$/);
        }
    });
});
