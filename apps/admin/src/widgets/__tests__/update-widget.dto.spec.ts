import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { UpdateWidgetDto } from '../dto/update-widget.dto';

/** Тело через тот же ValidationPipe, что и в проде. */
const parse = (body: Record<string, unknown>): Promise<UpdateWidgetDto> =>
    createGlobalValidationPipe().transform(body, {
        type: 'body',
        metatype: UpdateWidgetDto,
    }) as Promise<UpdateWidgetDto>;

describe('UpdateWidgetDto через ValidationPipe', () => {
    it('поля нет — undefined, а не null: сервис его не тронет', async () => {
        const dto = await parse({ title: 'Отчёт' });

        expect(dto.title).toBe('Отчёт');
        expect(dto.frontUrl).toBeUndefined();
        expect(dto.places).toBeUndefined();
    });

    it('null доезжает как null — вернуть по умолчанию', async () => {
        const dto = await parse({ title: null, frontUrl: null, places: null });

        expect(dto.title).toBeNull();
        expect(dto.frontUrl).toBeNull();
        expect(dto.places).toBeNull();
    });

    it('места остаются списком строк, лишние поля срезаются', async () => {
        const dto = await parse({ places: ['LEFT_MENU'], code: 'x' });

        expect(dto.places).toEqual(['LEFT_MENU']);
        expect(dto).not.toHaveProperty('code');
    });

    it('правила для человека проверяет сервис: пустое и длинное название проходит', async () => {
        expect((await parse({ title: '' })).title).toBe('');
        expect((await parse({ title: 'я'.repeat(101) })).title).toHaveLength(
            101,
        );
    });

    it.each([
        ['места строкой', { places: 'LEFT_MENU' }],
        ['не строка в местах', { places: [{ code: 'LEFT_MENU' }] }],
        [
            'слишком много мест',
            { places: Array<string>(201).fill('LEFT_MENU') },
        ],
        ['слишком длинный адрес', { frontUrl: 'x'.repeat(2001) }],
    ])('%s — отказ', async (_name, body) => {
        await expect(parse(body)).rejects.toBeInstanceOf(BadRequestException);
    });
});
