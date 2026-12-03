import { ITEM, makeCtx } from './transfer-work.harness';

/**
 * Передача работы НЕ меняет название задачи: в нём записан тип события, по
 * которому «Звонки» решают, как отчитываться. Префикс «Звонок» нужен был на
 * время переезда, а потом стал ломать презентации: «Звонок ⚡ Презентация
 * Демо» приложение видело звонком, отметка «проведена» давала спонтанную
 * презентацию, а запланированная висела (garantservisvoronezh, 27587 и
 * 27003, 03.12.2026).
 */
describe('TransferWorkUseCase — название задачи', () => {
    it.each([
        '⚡ Презентация  Демо',
        '🔧 Доработка  позвонить',
        'Холодный обзвон хо Женя 27.11.2026',
        'Перезвонить бухгалтеру',
    ])('«%s» — название не трогаем, задача переезжает', async title => {
        const { ctx, taskUpdates, useCase } = makeCtx([], {
            tasks: [{ id: '827769', title, ufCrmTask: ['D_1024'] }],
        });

        await useCase.execute(ctx as never, [ITEM]);

        expect(taskUpdates).toHaveLength(1);
        expect(taskUpdates[0].id).toBe(827769);
        expect(taskUpdates[0].fields).not.toHaveProperty('TITLE');
        expect(taskUpdates[0].fields).toMatchObject({ RESPONSIBLE_ID: 8 });
    });
});
