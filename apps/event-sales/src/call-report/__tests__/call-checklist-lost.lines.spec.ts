import {
    CALL_CHECKLIST_LOST_BLOCK,
    CHECKLIST_LOST_ITEM_VALUE,
    CHECKLIST_LOST_TOTAL_LINE,
    checklistLostFiveKLine,
    checklistLostHvostLine,
} from '../contracts/call-checklist-connection-lost.contract';

/**
 * Правило портала «чек-листы при обрыве связи»: вид строк текста чек-листа —
 * договор со страницей звонка. Пункт серый («не оценивался»), только если
 * его значение после «НАЗВАНИЕ — » начинается со слов «не дошли»; строка
 * вывода — со слова «ИТОГ:», иначе приклеивается к последнему пункту.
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
