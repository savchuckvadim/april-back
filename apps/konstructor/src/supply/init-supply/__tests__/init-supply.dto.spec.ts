import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { ComplectModeEnum } from '../../../modules/inner-deal/type/complect-composition.type';
import { InitSupplyDto } from '../dto/init-supply.dto';
import { prevFrontRequest } from './fixtures/prev-front-request.fixture';

const pipe = createGlobalValidationPipe();

/** Тело прежнего фронта и поля поверх него через ту же проверку, что на проде. */
const accept = async (
    over: Record<string, unknown> = {},
): Promise<InitSupplyDto> =>
    (await pipe.transform(
        { ...prevFrontRequest(), ...over },
        { type: 'body', metatype: InitSupplyDto },
    )) as InitSupplyDto;

describe('InitSupplyDto: сколько договоров у вариантов', () => {
    it.each(Object.values(ComplectModeEnum))(
        '%s доходит до заявки',
        async mode => {
            const dto = await accept({ compositionMode: mode });

            expect(dto.compositionMode).toBe(mode);
        },
    );

    it('прежний фронт поля не присылает: его тело принято целиком', async () => {
        const dto = await accept();

        expect(dto.compositionMode).toBeUndefined();
        expect(dto.variants?.map(({ title }) => title)).toEqual([
            'Головной офис',
            'Филиал',
        ]);
    });

    it('незнакомое значение отклоняется', async () => {
        await expect(accept({ compositionMode: 'both' })).rejects.toThrow(
            BadRequestException,
        );
    });
});
