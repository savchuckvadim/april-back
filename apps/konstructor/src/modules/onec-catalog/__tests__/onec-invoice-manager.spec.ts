// сервис берёт конвертеры из бареля @lib/shared, а он тянет декораторы class-validator
import 'reflect-metadata';
import { ProviderService } from '@lib/portal-lib/konstructor/provider';
import {
    invoiceManagerId,
    type IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';
import {
    invoiceManagers,
    type InvoiceManagerRow,
} from '../lib/invoice-managers';
import { OnecCatalogRepository } from '../repositories/onec-catalog.repository';
import { OnecCatalogService } from '../services/onec-catalog.service';
import { OnecManagerNamesService } from '../services/onec-manager-names.service';
import {
    ONEC_CATALOG,
    ONEC_MAPPING_ENTITY,
    OnecCatalogItem,
    OnecMapping,
} from '../type/onec-catalog.type';

const managerRow = (patch: Partial<InvoiceManagerRow>): InvoiceManagerRow => ({
    userId: null,
    managerUserId: null,
    snapshot: null,
    createdAt: new Date('2026-12-20T09:00:00Z'),
    ...patch,
});

const signedBy = (name: string) => ({ v: 1, manager: { name } });

describe('invoiceManagerId', () => {
    it('менеджер счёта — тот, чьё имя в счёте', () => {
        expect(invoiceManagerId({ userId: 7, managerUserId: 501 })).toBe(501);
    });

    it('у старой строки менеджера нет — тот, кто выставил', () => {
        expect(invoiceManagerId({ userId: 7, managerUserId: null })).toBe(7);
        expect(invoiceManagerId({ userId: null, managerUserId: null })).toBe(
            null,
        );
    });
});

describe('invoiceManagers', () => {
    it('счёт в чужой сделке: id и имя одного человека — ответственного сделки', () => {
        // Иванов (7) выставил счёт в сделке Петрова (501): в подписи Петров
        const managers = invoiceManagers([
            managerRow({
                userId: 7,
                managerUserId: 501,
                snapshot: signedBy('Пётр Петров'),
            }),
        ]);

        expect(managers).toEqual([
            {
                code: '501',
                name: 'Пётр Петров',
                names: ['Пётр Петров', 'Пётр'],
                hint: 'id 501',
            },
        ]);
    });

    it('старые строки без менеджера читаются по тому, кто выставил, как раньше', () => {
        expect(
            invoiceManagers([
                managerRow({ userId: 7, snapshot: signedBy('Иван Иванов') }),
            ]),
        ).toEqual([
            {
                code: '7',
                name: 'Иван Иванов',
                names: ['Иван Иванов', 'Иван'],
                hint: 'id 7',
            },
        ]);
    });

    it('один менеджер в старых и новых строках — одна запись по самой свежей строке', () => {
        const managers = invoiceManagers([
            managerRow({
                userId: 501,
                snapshot: signedBy('Чужое имя'),
                createdAt: new Date('2026-12-01T09:00:00Z'),
            }),
            managerRow({
                userId: 7,
                managerUserId: 501,
                snapshot: signedBy('Пётр Петров'),
                createdAt: new Date('2026-12-22T09:00:00Z'),
            }),
        ]);

        expect(managers).toHaveLength(1);
        expect(managers[0]).toMatchObject({ code: '501', name: 'Пётр Петров' });
    });

    it('свежие менеджеры первыми; без имени в снимке — «Сотрудник N»', () => {
        const managers = invoiceManagers([
            managerRow({
                userId: 7,
                createdAt: new Date('2026-12-01T09:00:00Z'),
            }),
            managerRow({
                managerUserId: 501,
                snapshot: signedBy('Пётр Петров'),
                createdAt: new Date('2026-12-22T09:00:00Z'),
            }),
            managerRow({ createdAt: null }),
        ]);

        expect(managers.map(manager => manager.code)).toEqual(['501', '7']);
        expect(managers[1]).toMatchObject({
            name: 'Сотрудник 7',
            names: [],
        });
    });
});

describe('OnecCatalogService.resolveInvoice: менеджер', () => {
    const managerItem: OnecCatalogItem = {
        id: '6a0c1f0e-2b9d-4a51-9f1c-0f2e7a3b4c51',
        portalId: 1,
        catalog: ONEC_CATALOG.managers,
        itemKey: 'guid-petrov',
        guid: 'guid-petrov',
        code: '00042',
        name: 'Петров Пётр',
        synonym: null,
        isFolder: false,
        inn: null,
        kpp: null,
        position: 0,
        data: {},
        removedAt: null,
    };
    const mappings: OnecMapping[] = [
        {
            entityType: ONEC_MAPPING_ENTITY.manager,
            entityCode: '501',
            catalog: ONEC_CATALOG.managers,
            itemKey: 'guid-petrov',
            source: 'manual',
        },
    ];

    const makeService = () => {
        const repository = {
            mappings: jest.fn().mockResolvedValue(mappings),
            itemsOf: jest.fn().mockResolvedValue([managerItem]),
            complectCodeByNumber: jest.fn().mockResolvedValue(null),
        };
        return new OnecCatalogService(
            repository as unknown as OnecCatalogRepository,
            {} as ProviderService,
            {} as OnecManagerNamesService,
        );
    };

    const invoice = (patch: Partial<IssuedInvoice>): IssuedInvoice =>
        ({
            id: 'c0ffee00-0000-4000-8000-000000000001',
            portalId: 1,
            providerInn: null,
            clientType: 'org',
            complectTitle: null,
            snapshot: null,
            userId: null,
            managerUserId: null,
            ...patch,
        }) as IssuedInvoice;

    it('счёт в чужой сделке: в 1С уходит ответственный сделки', async () => {
        const mapping = await makeService().resolveInvoice(
            invoice({ userId: 7, managerUserId: 501 }),
        );

        expect(mapping.manager).toMatchObject({ guid: 'guid-petrov' });
        expect(mapping.unmapped).not.toContainEqual(
            expect.stringContaining('менеджер'),
        );
    });

    it('старая строка без менеджера: сопоставляется тот, кто выставил', async () => {
        const mapping = await makeService().resolveInvoice(
            invoice({ userId: 7 }),
        );

        expect(mapping.manager).toBeNull();
        expect(mapping.unmapped).toContain('менеджер 7');
    });
});
