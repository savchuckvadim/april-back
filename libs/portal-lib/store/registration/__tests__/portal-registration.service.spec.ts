import { ConflictException } from '@nestjs/common';
import { Portal } from 'generated/prisma';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { PortalRegistrationModule } from '../portal-registration.module';
import {
    NewPortalRow,
    PortalRegistrationRepository,
    RegisteredPortal,
} from '../portal-registration.repository';
import { PortalRegistrationService } from '../portal-registration.service';

const row = (
    id: bigint,
    domain: string | null,
    clientName: string | null = null,
): RegisteredPortal => ({
    id,
    domain,
    clients: clientName ? { id: 5n, name: clientName } : null,
});

function setup(rows: RegisteredPortal[] = []) {
    const repository = {
        // Как LIKE в базе: подстрока без учёта регистра.
        findDomainCandidates: jest.fn((domain: string) =>
            Promise.resolve(
                rows.filter(item =>
                    item.domain?.toLowerCase().includes(domain),
                ),
            ),
        ),
        create: jest.fn((data: NewPortalRow) =>
            Promise.resolve({ id: 77n, ...data } as unknown as Portal),
        ),
    };
    const service = new PortalRegistrationService(
        repository as unknown as PortalRegistrationRepository,
    );
    return { service, repository };
}

describe('PortalRegistrationService', () => {
    describe('findByDomain', () => {
        it('находит портал, записанный в старом виде', async () => {
            const { service } = setup([
                row(1n, 'https://Company.bitrix24.ru/'),
            ]);
            expect(
                (await service.findByDomain('company.bitrix24.ru'))?.id,
            ).toBe(1n);
        });

        it('похожий, но другой домен — не он', async () => {
            const { service } = setup([row(1n, 'my-company.bitrix24.ru')]);
            expect(
                await service.findByDomain('company.bitrix24.ru'),
            ).toBeNull();
        });

        it('из дублей берёт записанный точно — его находят приложения', async () => {
            const { service } = setup([
                row(1n, 'https://company.bitrix24.ru'),
                row(2n, 'company.bitrix24.ru'),
            ]);
            expect(
                (await service.findByDomain('company.bitrix24.ru/crm'))?.id,
            ).toBe(2n);
        });

        it('не домен — ошибка ввода, база не читается', async () => {
            const { service, repository } = setup();
            await expect(
                service.findByDomain('Ромашка'),
            ).rejects.toBeInstanceOf(UserInputException);
            expect(repository.findDomainCandidates).not.toHaveBeenCalled();
        });
    });

    describe('create', () => {
        it('домен приводится, номер по умолчанию 0', async () => {
            const { service, repository } = setup();

            const portal = await service.create({
                domain: 'https://Company.bitrix24.ru/',
                clientId: 5n,
            });

            expect(portal.id).toBe(77n);
            expect(repository.create).toHaveBeenCalledWith({
                domain: 'company.bitrix24.ru',
                clientId: 5n,
                number: 0,
            });
        });

        it('дубль в любом написании — 409 с номером и организацией', async () => {
            const { service, repository } = setup([
                row(12n, 'company.bitrix24.ru', 'ООО Ромашка'),
            ]);

            const attempt = service.create({
                domain: 'HTTPS://company.bitrix24.ru/crm/',
                clientId: null,
            });

            await expect(attempt).rejects.toBeInstanceOf(ConflictException);
            await expect(attempt).rejects.toThrow('№ 12');
            await expect(attempt).rejects.toThrow('«ООО Ромашка»');
            expect(repository.create).not.toHaveBeenCalled();
        });

        it('дубль без организации — текст говорит об этом', async () => {
            const { service } = setup([row(12n, 'company.bitrix24.ru')]);
            await expect(
                service.create({
                    domain: 'company.bitrix24.ru',
                    clientId: null,
                }),
            ).rejects.toThrow('организация не указана');
        });

        it('не домен — ошибка ввода, портал не создаётся', async () => {
            const { service, repository } = setup();
            await expect(
                service.create({ domain: 'company', clientId: null }),
            ).rejects.toBeInstanceOf(UserInputException);
            expect(repository.create).not.toHaveBeenCalled();
        });
    });

    it('модуль собирается сам, без остального хранилища портала', () => {
        expect(
            findMissingDependenciesDeep(PortalRegistrationModule, []),
        ).toEqual([]);
    });
});
