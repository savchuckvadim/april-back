import { CALL_HISTORY_LIMIT } from '../services/call-context-history.const';
import {
    conversationTranscriptionIds,
    passportWithoutConversationRecords,
} from '../services/call-context-history-conversation.util';
import {
    conversationOf,
    historyItem,
    makePassport,
} from './call-context-passport.fixture';

/**
 * Паспорт без записей своего разговора: звонки с номерами расшифровок
 * разговора уходят из истории, место добирается из запаса.
 */

const resumes = (items: { resume: string | null }[]): (string | null)[] =>
    items.map(item => item.resume);

/** История из трёх звонков (две ранние записи разговора 11 и 12) и запас из двух. */
const passportWithEarlyRecords = () =>
    makePassport({
        history: [
            historyItem('12', 'Ранняя запись 12'),
            historyItem('11', 'Ранняя запись 11'),
            historyItem('9', 'Прошлый звонок 9'),
        ],
        historyReserve: [
            historyItem('8', 'Прошлый звонок 8'),
            historyItem('7', 'Прошлый звонок 7'),
        ],
    });

describe('conversationTranscriptionIds', () => {
    it('номера расшифровок записей разговора — строками, по порядку', () => {
        expect(
            conversationTranscriptionIds(conversationOf(11, 12, 13)),
        ).toEqual(['11', '12', '13']);
    });
});

describe('passportWithoutConversationRecords: отсев записей своего разговора', () => {
    it('записи разговора уходят из истории, место добирается из запаса до трёх', () => {
        const passport = passportWithEarlyRecords();

        const result = passportWithoutConversationRecords(
            passport,
            conversationOf(11, 12, 13),
        );

        expect(result.history).toHaveLength(CALL_HISTORY_LIMIT);
        expect(resumes(result.history)).toEqual([
            'Прошлый звонок 9',
            'Прошлый звонок 8',
            'Прошлый звонок 7',
        ]);
        expect(result.historyReserve).toEqual([]);
    });

    it('порядок «новые первыми» сохраняется: оставшиеся, затем запас', () => {
        const passport = makePassport({
            history: [
                historyItem('20', 'Свежий звонок'),
                historyItem('12', 'Ранняя запись 12'),
                historyItem('9', 'Прошлый звонок 9'),
            ],
            historyReserve: [
                historyItem('8', 'Прошлый звонок 8'),
                historyItem('7', 'Прошлый звонок 7'),
            ],
        });

        const result = passportWithoutConversationRecords(
            passport,
            conversationOf(12, 13),
        );

        expect(resumes(result.history)).toEqual([
            'Свежий звонок',
            'Прошлый звонок 9',
            'Прошлый звонок 8',
        ]);
        expect(resumes(result.historyReserve ?? [])).toEqual([
            'Прошлый звонок 7',
        ]);
    });

    it('запаса не хватает — в истории остаётся, сколько есть', () => {
        const passport = makePassport({
            history: [
                historyItem('12', 'Ранняя запись 12'),
                historyItem('9', 'Прошлый звонок 9'),
            ],
            historyReserve: [historyItem('8', 'Прошлый звонок 8')],
        });

        const result = passportWithoutConversationRecords(
            passport,
            conversationOf(12, 13),
        );

        expect(resumes(result.history)).toEqual([
            'Прошлый звонок 9',
            'Прошлый звонок 8',
        ]);
    });

    it('записи своего разговора в запас не возвращаются', () => {
        const passport = makePassport({
            history: [
                historyItem('12', 'Ранняя запись 12'),
                historyItem('9', 'Прошлый звонок 9'),
                historyItem('8', 'Прошлый звонок 8'),
            ],
            historyReserve: [
                historyItem('11', 'Ранняя запись 11'),
                historyItem('7', 'Прошлый звонок 7'),
            ],
        });

        const result = passportWithoutConversationRecords(
            passport,
            conversationOf(11, 12, 13),
        );

        expect(resumes(result.history)).toEqual([
            'Прошлый звонок 9',
            'Прошлый звонок 8',
            'Прошлый звонок 7',
        ]);
    });

    it('запаса нет совсем — история короче трёх, без ошибок', () => {
        const passport = makePassport({
            history: [
                historyItem('12', 'Ранняя запись 12'),
                historyItem('9', 'Прошлый звонок 9'),
            ],
        });

        const result = passportWithoutConversationRecords(
            passport,
            conversationOf(12, 13),
        );

        expect(resumes(result.history)).toEqual(['Прошлый звонок 9']);
        expect(result.historyReserve).toEqual([]);
    });

    it('остальные поля паспорта не меняются, исходный паспорт не трогается', () => {
        const passport = passportWithEarlyRecords();
        passport.crmCompanyId = 33;
        const before = JSON.stringify(passport);

        const result = passportWithoutConversationRecords(
            passport,
            conversationOf(11, 12),
        );

        expect(result.crmCompanyId).toBe(33);
        expect(result.entityId).toBe(555);
        expect(JSON.stringify(passport)).toBe(before);
        expect(result).not.toBe(passport);
    });
});

describe('passportWithoutConversationRecords: убирать нечего', () => {
    it('разговора нет (одиночная запись) — тот же объект', () => {
        const passport = passportWithEarlyRecords();

        expect(passportWithoutConversationRecords(passport, null)).toBe(
            passport,
        );
        expect(passportWithoutConversationRecords(passport, undefined)).toBe(
            passport,
        );
    });

    it('в истории нет записей разговора — тот же объект', () => {
        const passport = passportWithEarlyRecords();

        expect(
            passportWithoutConversationRecords(
                passport,
                conversationOf(40, 41),
            ),
        ).toBe(passport);
    });

    it('запись разговора лежит только в запасе — тот же объект: история уже без своих', () => {
        const passport = makePassport({
            history: [historyItem('9', 'Прошлый звонок 9')],
            historyReserve: [historyItem('12', 'Ранняя запись 12')],
        });

        expect(
            passportWithoutConversationRecords(passport, conversationOf(12)),
        ).toBe(passport);
    });

    it('история пуста — тот же объект', () => {
        const passport = makePassport();

        expect(
            passportWithoutConversationRecords(passport, conversationOf(12)),
        ).toBe(passport);
    });

    it('паспорт из кэша без номеров расшифровок и без запаса — тот же объект', () => {
        const passport = makePassport({
            history: [
                historyItem(undefined, 'Звонок без номера'),
                historyItem(undefined, 'Ещё звонок без номера'),
            ],
        });

        expect(
            passportWithoutConversationRecords(
                passport,
                conversationOf(11, 12),
            ),
        ).toBe(passport);
    });

    it('в паспорте нет истории вовсе (повреждённый кэш) — тот же объект, без исключения', () => {
        const passport = {} as ReturnType<typeof makePassport>;

        expect(
            passportWithoutConversationRecords(passport, conversationOf(12)),
        ).toBe(passport);
    });
});
