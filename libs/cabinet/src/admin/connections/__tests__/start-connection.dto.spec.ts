import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { StartConnectionDto } from '../../../dto/cabinet-connection-start.dto';

/** Как глобальный ValidationPipe: с приведением типов. */
const invalidFields = (body: Record<string, unknown>): string[] =>
    validateSync(
        plainToInstance(StartConnectionDto, body, {
            enableImplicitConversion: true,
        }),
    ).map(error => error.property);

describe('StartConnectionDto', () => {
    it('название обязательно, если организация не выбрана', () => {
        expect(invalidFields({ domain: 'a.bitrix24.ru' })).toEqual([
            'clientName',
        ]);
        expect(
            invalidFields({ domain: 'a.bitrix24.ru', clientName: '' }),
        ).toEqual(['clientName']);
    });

    it('с выбранной организацией название не нужно', () => {
        expect(invalidFields({ domain: 'a.bitrix24.ru', clientId: 6 })).toEqual(
            [],
        );
    });

    it('пустой email из формы — «без email», битый — ошибка', () => {
        const base = { domain: 'a.bitrix24.ru', clientName: 'Альфа' };
        expect(invalidFields({ ...base, clientEmail: '' })).toEqual([]);
        expect(invalidFields({ ...base, clientEmail: 'не почта' })).toEqual([
            'clientEmail',
        ]);
    });

    it('домен обязателен', () => {
        expect(invalidFields({ domain: '', clientName: 'Альфа' })).toEqual([
            'domain',
        ]);
    });
});
