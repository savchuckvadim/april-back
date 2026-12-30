import { ConflictException, NotFoundException } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { Portal } from 'generated/prisma';
import { PortalRegistrationService } from '@lib/portal-lib/store/registration';
import { AdminPortalRepository } from '../repositories/portal.repository';
import { AdminPortalService } from '../services/portal.service';
import { AdminPortalRow } from '../type/admin-portal.type';
import { FRONT_PORTAL_FIELDS, portalRow } from './admin-portal.fixture';

function setup(found: AdminPortalRow | null, exists = found !== null) {
    const repository = {
        findById: jest.fn().mockResolvedValue(found),
        exists: jest.fn().mockResolvedValue(exists),
        update: jest
            .fn()
            .mockImplementation((_id: number, data: Partial<Portal>) =>
                Promise.resolve({ ...portalRow(), ...data } as Portal),
            ),
    };
    const registration = {
        create: jest.fn().mockResolvedValue({
            ...portalRow({ member_id: null, approval_status: null }),
            nestKey: 'лишняя колонка строки портала',
        }),
    };
    const service = new AdminPortalService(
        repository as unknown as AdminPortalRepository,
        registration as unknown as PortalRegistrationService,
    );
    return { service, repository, registration };
}

describe('AdminPortalService', () => {
    describe('create', () => {
        it('заводит портал общей регистрацией, поля формы передаются как есть', async () => {
            const { service, registration } = setup(null);

            const result = await service.create({
                domain: 'https://April.bitrix24.ru/',
                key: 'legacy-key',
                client_id: 3,
                C_REST_CLIENT_ID: 'local.abc',
                C_REST_CLIENT_SECRET: 'secret',
                C_REST_WEB_HOOK_URL: 'https://april.bitrix24.ru/rest/1/hook/',
                number: 12,
            });

            expect(registration.create).toHaveBeenCalledWith({
                domain: 'https://April.bitrix24.ru/',
                key: 'legacy-key',
                clientId: 3n,
                cRestClientId: 'local.abc',
                cRestClientSecret: 'secret',
                cRestWebHookUrl: 'https://april.bitrix24.ru/rest/1/hook/',
                number: 12,
            });
            expect(Object.keys(result).sort()).toEqual(
                [...FRONT_PORTAL_FIELDS].sort(),
            );
        });

        it('без организации — client_id null', async () => {
            const { service, registration } = setup(null);

            await service.create({ domain: 'april.bitrix24.ru' });

            expect(registration.create).toHaveBeenCalledWith(
                expect.objectContaining({ clientId: null }),
            );
        });

        it('дубль домена — отказ регистрации доходит до ручки как есть', async () => {
            const { service, registration } = setup(null);
            const conflict = new ConflictException('Портал уже заведён');
            registration.create.mockRejectedValue(conflict);

            await expect(
                service.create({ domain: 'april.bitrix24.ru' }),
            ).rejects.toBe(conflict);
        });
    });

    describe('findById', () => {
        it('отдаёт ровно поля карточки, которые читает фронт', async () => {
            const { service } = setup(portalRow());

            const result = await service.findById(7);

            expect(Object.keys(result).sort()).toEqual(
                [...FRONT_PORTAL_FIELDS].sort(),
            );
        });

        it('переводит id и client_id из bigint в число', async () => {
            const { service } = setup(portalRow());

            const result = await service.findById(7);

            expect(result).toEqual({
                id: 7,
                domain: 'april.bitrix24.ru',
                key: 'legacy-key',
                client_id: 3,
                C_REST_CLIENT_ID: 'local.abc',
                C_REST_CLIENT_SECRET: 'secret',
                C_REST_WEB_HOOK_URL: 'https://april.bitrix24.ru/rest/1/hook/',
                number: 12,
                created_at: new Date('2025-01-01T00:00:00.000Z'),
                updated_at: null,
                member_id: 'member-1',
                approval_status: 'approved',
            });
        });

        it('портал без организации — client_id null', async () => {
            const { service } = setup(portalRow({ client_id: null }));

            const result = await service.findById(7);

            expect(result.client_id).toBeNull();
        });

        it('нет портала — 404', async () => {
            const { service } = setup(null);

            await expect(service.findById(404)).rejects.toBeInstanceOf(
                NotFoundException,
            );
        });
    });

    describe('update', () => {
        it('проверяет портал через exists, карточку не читает', async () => {
            const { service, repository } = setup(portalRow());

            const result = await service.update(7, {
                domain: 'new.bitrix24.ru',
            });

            expect(repository.exists).toHaveBeenCalledWith(7);
            expect(repository.findById).not.toHaveBeenCalled();
            expect(repository.update).toHaveBeenCalledWith(7, {
                domain: 'new.bitrix24.ru',
            });
            expect(result.domain).toBe('new.bitrix24.ru');
        });

        it('адрес скопировали из браузера — сохраняем только имя портала', async () => {
            const { service, repository } = setup(portalRow());

            await service.update(7, {
                domain: 'https://New.bitrix24.ru/crm/deal/',
            });

            expect(repository.update).toHaveBeenCalledWith(7, {
                domain: 'new.bitrix24.ru',
            });
        });

        it('вписали не адрес — ошибка ввода и без записи', async () => {
            const { service, repository } = setup(portalRow());

            await expect(
                service.update(7, { domain: 'наш портал' }),
            ).rejects.toBeInstanceOf(UserInputException);
            expect(repository.update).not.toHaveBeenCalled();
        });

        it('пустой адрес сохранённый не затирает, остальное пишется', async () => {
            const { service, repository } = setup(portalRow());

            await service.update(7, { domain: '', number: 5 });

            expect(repository.update).toHaveBeenCalledWith(7, { number: 5 });
        });

        it('нет портала — 404 и без записи', async () => {
            const { service, repository } = setup(null);

            await expect(
                service.update(404, { domain: 'x.bitrix24.ru' }),
            ).rejects.toBeInstanceOf(NotFoundException);
            expect(repository.update).not.toHaveBeenCalled();
        });
    });
});
