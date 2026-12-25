import 'reflect-metadata';
import { HTTP_CODE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { CabinetEmailConfirmService } from '../../session/cabinet-email-confirm.service';
import { CabinetEmailConfirmController } from '../cabinet-email-confirm.controller';

describe('CabinetEmailConfirmController', () => {
    const inspect = jest
        .fn()
        .mockResolvedValue({ valid: true, emailMasked: 'i***@company.ru' });
    const confirm = jest.fn().mockResolvedValue(undefined);
    const controller = new CabinetEmailConfirmController({
        inspect,
        confirm,
    } as unknown as CabinetEmailConfirmService);

    it('адрес — рядом с ручками входа', () => {
        expect(
            Reflect.getMetadata(PATH_METADATA, CabinetEmailConfirmController),
        ).toBe('cabinet/auth/confirm-email');
    });

    it('открытие ссылки только проверяет её', async () => {
        await expect(controller.inspect('token')).resolves.toEqual({
            valid: true,
            emailMasked: 'i***@company.ru',
        });
        expect(confirm).not.toHaveBeenCalled();
    });

    it('подтверждение отвечает 200 с телом: сайт всегда разбирает JSON', async () => {
        await expect(controller.confirm({ token: 'token' })).resolves.toEqual({
            ok: true,
        });
        expect(confirm).toHaveBeenCalledWith('token');
        const handler = Object.getOwnPropertyDescriptor(
            CabinetEmailConfirmController.prototype,
            'confirm',
        )?.value as object;
        expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(200);
    });
});
