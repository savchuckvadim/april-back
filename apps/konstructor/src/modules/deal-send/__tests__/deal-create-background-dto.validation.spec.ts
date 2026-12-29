import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { DealCreateBackgroundDto } from '../dto/deal-create-background.dto';
import { DOMAIN, REQUEST_KEY } from './deal-send.fixtures';

const transform = (body: unknown): Promise<DealCreateBackgroundDto> =>
    createGlobalValidationPipe().transform(body, {
        type: 'body',
        metatype: DealCreateBackgroundDto,
    }) as Promise<DealCreateBackgroundDto>;

const body = (extra: Record<string, unknown> = {}) => ({
    domain: DOMAIN,
    requestKey: REQUEST_KEY,
    dealName: 'ООО Ромашка',
    fields: [
        { code: 'complect_name', appType: 'product', value: 'Гарант-Офис' },
    ],
    productRows: [{ productName: 'Гарант-Офис', price: 7000, quantity: 1 }],
    ...extra,
});

describe('DealCreateBackgroundDto', () => {
    it('поля, строки и сборка доходят целиком', async () => {
        const rows = JSON.stringify({ schemaVersion: 2, general: {} });

        const dto = await transform(
            body({ snapshot: { userId: 187, templateId: 7, rows } }),
        );

        expect(dto).toMatchObject(
            body({ snapshot: { userId: 187, templateId: 7, rows } }),
        );
    });

    it('сборки может не быть', async () => {
        await expect(transform(body())).resolves.toMatchObject({
            requestKey: REQUEST_KEY,
        });
    });

    // без ключа повтор после обрыва завёл бы вторую сделку
    it.each([
        ['нет', undefined],
        ['пустой', ''],
        ['посторонний текст', 'нажатие-1'],
    ])('ключ нажатия: %s — 400', async (_kind, requestKey) => {
        await expect(transform(body({ requestKey }))).rejects.toBeInstanceOf(
            BadRequestException,
        );
    });

    it('номер сделки и адрес смарта срезаются: ручка только для новой сделки', async () => {
        const dto = await transform(
            body({ dealId: 217301, target: { kind: 'smart' } }),
        );

        expect(dto).not.toHaveProperty('dealId');
        expect(dto).not.toHaveProperty('target');
    });
});
