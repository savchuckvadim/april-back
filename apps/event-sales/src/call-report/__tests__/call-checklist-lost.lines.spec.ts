import {
    CALL_CHECKLIST_LOST_BLOCK,
    CHECKLIST_CLIENT_ENDED_ITEM_VALUE,
    CHECKLIST_CLIENT_ENDED_TOTAL_LINE,
    CHECKLIST_LOST_DROP_SIGN,
    CHECKLIST_LOST_ITEM_VALUE,
    CHECKLIST_LOST_TOTAL_LINE,
    checklistLostFiveKLine,
    checklistLostHvostLine,
} from '../contracts/call-checklist-connection-lost.contract';
import { CALL_CONNECTION_LOST_RULE } from '../contracts/call-connection-lost.contract';

/** Текст без переносов и двойных пробелов — для сравнения фраз. */
const flat = (text: string): string => text.replace(/\s+/g, ' ');

/**
 * Версия 2 (09.12.2026): клиент закончил разговор по своим обстоятельствам
 * — те же договоры со страницей звонка: значение пункта со слов «не дошли»,
 * строка вывода со слова «ИТОГ:», примеры в блоке отдельными строками.
 */
describe('правило обрыва связи (v2): строки чек-листа, когда разговор закончил клиент', () => {
    const lines = CALL_CHECKLIST_LOST_BLOCK.split('\n').map(line =>
        line.trim(),
    );

    it('значение пункта и строка вывода начинаются так, как ждёт страница звонка', () => {
        expect(CHECKLIST_CLIENT_ENDED_ITEM_VALUE).toBe(
            'не дошли: клиент закончил разговор.',
        );
        expect(CHECKLIST_CLIENT_ENDED_ITEM_VALUE.startsWith('не дошли')).toBe(
            true,
        );
        expect(CHECKLIST_CLIENT_ENDED_TOTAL_LINE).toBe(
            'ИТОГ: не оценён — клиент закончил разговор.',
        );
        expect(CHECKLIST_CLIENT_ENDED_TOTAL_LINE.startsWith('ИТОГ:')).toBe(
            true,
        );
    });

    it('строки собираются теми же функциями со своим значением; прежний вызов без значения — как раньше', () => {
        expect(
            checklistLostHvostLine(
                5,
                'ВЫХОД НА РЕШЕНИЕ',
                CHECKLIST_CLIENT_ENDED_ITEM_VALUE,
            ),
        ).toBe('5. ВЫХОД НА РЕШЕНИЕ — не дошли: клиент закончил разговор.');
        expect(
            checklistLostFiveKLine(
                'КОНКУРЕНТ',
                CHECKLIST_CLIENT_ENDED_ITEM_VALUE,
            ),
        ).toBe('КОНКУРЕНТ — не дошли: клиент закончил разговор.');
        expect(checklistLostHvostLine(4, 'ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ')).toBe(
            '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — не дошли: связь прервалась.',
        );
    });

    it('примеры обоих случаев — отдельными строками блока', () => {
        expect(lines).toContain(
            '5. ВЫХОД НА РЕШЕНИЕ — не дошли: клиент закончил разговор.',
        );
        expect(lines).toContain('ИТОГ: не оценён — клиент закончил разговор.');
        expect(lines).toContain('ИТОГ: не оценён — связь прервалась.');
    });
});

/**
 * Признак обрыва — слово в слово из общего правила «ОБРЫВ СВЯЗИ»; явное
 * завершение разговора — не обрыв (ревью W2). При обрыве не оцениваются все
 * пункты, не выполненные к моменту обрыва, — как считает страховка кодом;
 * блок не обещает отличать «не дошли» от «не сделал» (ревью W3).
 */
describe('правило обрыва связи: признак обрыва и формулировка', () => {
    const block = flat(CALL_CHECKLIST_LOST_BLOCK);

    it('признак обрыва — дословно из общего правила, без расширения «без завершения по существу»', () => {
        expect(flat(CALL_CONNECTION_LOST_RULE)).toContain(
            CHECKLIST_LOST_DROP_SIGN,
        );
        expect(block).toContain(CHECKLIST_LOST_DROP_SIGN);
        expect(block).not.toContain('по существу');
    });

    it('прощание, «перезвоните позже», «я подумаю», отказ без внешней причины — обычное завершение, а не обрыв и не завершение клиентом: правило не применяется', () => {
        expect(block).toContain(
            'Прощание, «перезвоните позже», «я подумаю», отказ без внешней причины — это обычное завершение разговора, а не обрыв и не завершение по обстоятельствам клиента: тогда это правило не применяется',
        );
    });

    it('не оцениваются пункты, не выполненные к моменту обрыва или слов клиента о завершении; «дошли / не дошли» не различаются', () => {
        expect(block).toContain(
            'Пункты «Хвоста» и 5К, не выполненные к моменту обрыва или слов клиента о завершении, не оцениваются: в чек-листе (hvostSteps, fiveKItems) по ним null, а не false.',
        );
        expect(block).not.toMatch(/НЕ ДОШ|до которых разговор/);
    });
});

/**
 * Правило портала «чек-листы при обрыве связи»: вид строк текста чек-листа —
 * договор со страницей звонка. Пункт серый («не оценивался»), только если
 * его значение после «НАЗВАНИЕ — » начинается со слов «не дошли»; строка
 * вывода — со слова «ИТОГ:», по нему страница её распознаёт.
 * Строки примеров в блоке задания — отдельными строками, слово в слово.
 */

const blockLines = CALL_CHECKLIST_LOST_BLOCK.split('\n').map(line =>
    line.trim(),
);

/** Значение пункта — то, что после «НАЗВАНИЕ — ». */
const valueOf = (line: string): string =>
    line.slice(line.indexOf(' — ') + ' — '.length);

describe('правило обрыва связи: точный вид строк чек-листа', () => {
    it('(1) «Хвост»: «N. НАЗВАНИЕ БЛОКА — не дошли: связь прервалась.»', () => {
        expect(CHECKLIST_LOST_ITEM_VALUE).toBe('не дошли: связь прервалась.');
        expect(checklistLostHvostLine(4, 'ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ')).toBe(
            '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — не дошли: связь прервалась.',
        );
        expect(blockLines).toContain(
            '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — не дошли: связь прервалась.',
        );
    });

    it('(1) 5К: «НАЗВАНИЕ БЛОКА — не дошли: связь прервалась.»', () => {
        expect(checklistLostFiveKLine('КОНКУРЕНТ')).toBe(
            'КОНКУРЕНТ — не дошли: связь прервалась.',
        );
        expect(blockLines).toContain('КОНКУРЕНТ — не дошли: связь прервалась.');
    });

    it('(1) значение пункта начинается со слов «не дошли» — без ✗ и других слов перед ними', () => {
        for (const line of [
            checklistLostHvostLine(1, 'ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ'),
            checklistLostFiveKLine('КРИТЕРИИ ВЫБОРА'),
        ]) {
            expect(valueOf(line).startsWith('не дошли')).toBe(true);
        }
        expect(CALL_CHECKLIST_LOST_BLOCK).not.toMatch(/✗\s*не дошли/);
    });

    it('(2) строка вывода при не оценённом итоге — «ИТОГ: не оценён — связь прервалась.» отдельной строкой', () => {
        expect(CHECKLIST_LOST_TOTAL_LINE).toBe(
            'ИТОГ: не оценён — связь прервалась.',
        );
        expect(blockLines).toContain('ИТОГ: не оценён — связь прервалась.');
        expect(CALL_CHECKLIST_LOST_BLOCK.replace(/\s+/g, ' ')).toContain(
            'Строка вывода — последней строкой текста чек-листа и со слова «ИТОГ:»',
        );
    });
});
