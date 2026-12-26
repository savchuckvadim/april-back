import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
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

    describe('владелец', () => {
        const base = { domain: 'a.bitrix24.ru', clientId: 6 };
        const owner = {
            email: 'anna@company.ru',
            firstName: 'Анна',
            lastName: 'Смирнова',
        };

        it('не обязателен; с ID сотрудника Битрикс24 и без него', () => {
            for (const value of [
                undefined,
                null,
                owner,
                { ...owner, bitrixUserId: '7' },
            ]) {
                expect(invalidFields({ ...base, owner: value })).toEqual([]);
            }
        });

        it('без фамилии или с битым ID сотрудника не принимается', () => {
            for (const value of [
                { email: owner.email, firstName: owner.firstName },
                { ...owner, bitrixUserId: 'abc' },
            ]) {
                expect(invalidFields({ ...base, owner: value })).toEqual([
                    'owner',
                ]);
            }
        });

        it('опечатка в почте проходит: о ней словами скажет сервис', () => {
            expect(
                invalidFields({ ...base, owner: { ...owner, email: 'почта' } }),
            ).toEqual([]);
        });

        it('роль отрезается: он и так владелец', async () => {
            const dto = (await createGlobalValidationPipe().transform(
                { ...base, owner: { ...owner, role: 'member' } },
                { type: 'body', metatype: StartConnectionDto },
            )) as StartConnectionDto;

            expect({ ...dto.owner }).toEqual(owner);
        });
    });
});
