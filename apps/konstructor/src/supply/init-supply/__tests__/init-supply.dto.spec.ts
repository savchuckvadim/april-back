import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ComplectModeEnum } from '../../../modules/inner-deal/type/complect-composition.type';
import { InitSupplyDto } from '../dto/init-supply.dto';

/** Замечания к полю и его значение после той же проверки, что на проде. */
const parse = async (body: Record<string, unknown>) => {
    const dto = plainToInstance(InitSupplyDto, body, {
        enableImplicitConversion: true,
    });
    const errors = await validate(dto, {
        whitelist: true,
        forbidNonWhitelisted: false,
        forbidUnknownValues: false,
    });
    return {
        mode: dto.compositionMode,
        isRejected: errors.some(
            ({ property }) => property === 'compositionMode',
        ),
    };
};

describe('InitSupplyDto: сколько договоров у вариантов', () => {
    it.each(Object.values(ComplectModeEnum))(
        '%s доходит до заявки',
        async mode => {
            expect(await parse({ compositionMode: mode })).toEqual({
                mode,
                isRejected: false,
            });
        },
    );

    it('прежний фронт поля не присылает, заявка принимается', async () => {
        expect(await parse({})).toEqual({ mode: undefined, isRejected: false });
    });

    it('незнакомое значение отклоняется', async () => {
        expect(await parse({ compositionMode: 'both' })).toMatchObject({
            isRejected: true,
        });
    });
});
