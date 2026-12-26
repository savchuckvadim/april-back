import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { EventSalesHookController } from '../controllers/hook.controller';
import { EnumColdCallEntityType, EnumColdCallIsTmc } from '../dto/cold.dto';

/** Так `@nestjs/swagger` хранит описание ручки. */
const SWAGGER_OPERATION = 'swagger/apiOperation';

describe('холодный звонок v1 выводится из работы', () => {
    afterEach(() => jest.restoreAllMocks());

    it('ручка помечена устаревшей', () => {
        const handler = Object.getOwnPropertyDescriptor(
            EventSalesHookController.prototype,
            'coldCall',
        )?.value as object;

        expect(Reflect.getMetadata(SWAGGER_OPERATION, handler)).toMatchObject({
            deprecated: true,
            description: expect.stringMatching(/^Устарело/) as string,
        });
    });

    it('каждый вызов пишет в лог портал, а хук принимается как раньше', async () => {
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        const accepted = { accepted: true };
        const createColdCallHook = jest.fn().mockResolvedValue(accepted);
        const controller = new EventSalesHookController({
            createColdCallHook,
        } as never);
        const dto = {
            entityType: EnumColdCallEntityType.COMPANY,
            entityId: '15',
            responsible: '7',
            created: '7',
            deadline: '13.10.2026 10:00:00',
            name: 'Холодный обзвон',
            isTmc: EnumColdCallIsTmc.N,
        };

        await expect(
            controller.coldCall(
                { auth: { domain: 'example.bitrix24.ru' } } as never,
                dto,
            ),
        ).resolves.toBe(accepted);

        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('example.bitrix24.ru'),
        );
        expect(createColdCallHook).toHaveBeenCalledWith(
            'example.bitrix24.ru',
            dto,
        );
    });
});
