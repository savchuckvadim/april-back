import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ContractGenerateDto } from '../dto/contract-generate.dto';

/** Те же настройки, что в libs/core bootstrap-app: whitelist режет свойства без валидаторов. */
const parse = async (body: Record<string, unknown>) => {
    const dto = plainToInstance(ContractGenerateDto, body, {
        enableImplicitConversion: true,
    });
    const errors = await validate(dto, {
        whitelist: true,
        forbidNonWhitelisted: false,
        forbidUnknownValues: false,
    });
    return {
        dto,
        monthsErrors: errors.filter(
            error => error.property === 'contractMonths',
        ),
    };
};

describe('ContractGenerateDto.contractMonths', () => {
    it('целое больше нуля принимается и не срезается whitelist', async () => {
        for (const months of [1, 12, 24, 36]) {
            const { dto, monthsErrors } = await parse({
                contractMonths: months,
            });
            expect(monthsErrors).toEqual([]);
            expect(dto.contractMonths).toBe(months);
        }
    });

    it('число строкой приводится к числу', async () => {
        const { dto, monthsErrors } = await parse({ contractMonths: '12' });

        expect(monthsErrors).toEqual([]);
        expect(dto.contractMonths).toBe(12);
    });

    it('поле необязательное: без него ошибки нет', async () => {
        const { dto, monthsErrors } = await parse({});

        expect(monthsErrors).toEqual([]);
        expect(dto.contractMonths).toBeUndefined();
    });

    it('ноль, минус, дробь и не число отклоняются', async () => {
        for (const months of [0, -1, 2.5, 'abc']) {
            const { monthsErrors } = await parse({ contractMonths: months });
            expect(monthsErrors).toHaveLength(1);
        }
    });
});
