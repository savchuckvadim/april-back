// сервис берёт конвертеры из бареля @lib/shared, а он тянет декораторы class-validator
import 'reflect-metadata';
import { ProviderService } from '@lib/portal-lib/konstructor/provider';
import type { IssuedInvoice } from '@app/konstructor/modules/konstructor-invoice';
import { OnecCatalogRepository } from '../repositories/onec-catalog.repository';
import { OnecCatalogService } from '../services/onec-catalog.service';
import { OnecManagerNamesService } from '../services/onec-manager-names.service';
import {
    ONEC_CATALOG,
    ONEC_MAPPING_ENTITY,
    OnecCatalogItem,
    OnecMapping,
} from '../type/onec-catalog.type';

const CODE_BY_NUMBER: Record<number, string> = { 0: 'buh', 3: 'ur' };

const itemOf = (code: string): OnecCatalogItem => ({
    id: `6a0c1f0e-2b9d-4a51-9f1c-0f2e7a3b4c-${code}`,
    portalId: 1,
    catalog: ONEC_CATALOG.complects,
    itemKey: `guid-${code}`,
    guid: `guid-${code}`,
    code: null,
    name: code,
    synonym: null,
    isFolder: false,
    inn: null,
    kpp: null,
    position: 0,
    data: {},
    removedAt: null,
});

const mappingOf = (code: string): OnecMapping => ({
    entityType: ONEC_MAPPING_ENTITY.complect,
    entityCode: code,
    catalog: ONEC_CATALOG.complects,
    itemKey: `guid-${code}`,
    source: 'manual',
});

const row = (number: unknown) => ({ complect: { type: 'prof', number } });

describe('OnecCatalogService.resolveInvoice: комплект', () => {
    const codes = Object.values(CODE_BY_NUMBER);

    const resolve = async (rows: Record<string, unknown>) => {
        const repository = {
            mappings: jest.fn().mockResolvedValue(codes.map(mappingOf)),
            itemsOf: jest.fn().mockResolvedValue(codes.map(itemOf)),
            complectCodeByNumber: jest.fn((number: number) =>
                Promise.resolve(CODE_BY_NUMBER[number] ?? null),
            ),
        };
        const service = new OnecCatalogService(
            repository as unknown as OnecCatalogRepository,
            {} as ProviderService,
            {} as OnecManagerNamesService,
        );
        const { complect, unmapped } = await service.resolveInvoice({
            id: 'c0ffee00-0000-4000-8000-000000000001',
            portalId: 1,
            providerInn: null,
            clientType: 'org',
            complectTitle: 'Гарант-Бухгалтер',
            snapshot: { v: 1, set: { rows } },
            userId: null,
            managerUserId: null,
        } as unknown as IssuedInvoice);
        return { guid: complect?.guid ?? null, unmapped };
    };

    it.each<[string, Record<string, unknown>, string]>([
        ['«Бухгалтер», номер 0', { garant: [row(0)] }, 'guid-buh'],
        ['комплект с обычным номером', { garant: [row(3)] }, 'guid-ur'],
        ['номер в снимке строкой', { garant: [row('3')] }, 'guid-ur'],
        [
            'в наборе два комплекта: берётся главный',
            { garant: [row(0), row(3)] },
            'guid-buh',
        ],
    ])('%s', async (_label, rows, guid) => {
        expect((await resolve(rows)).guid).toBe(guid);
    });

    it.each<[string, Record<string, unknown>]>([
        // 0 у строки без комплекта: номер «Бухгалтера» здесь ни при чём
        ['в счёте только услуги', { garant: [], lt: [row(0)] }],
        ['номера в снимке нет', { garant: [row(null), row(''), {}] }],
    ])('%s: комплект не сопоставлен', async (_label, rows) => {
        const { guid, unmapped } = await resolve(rows);
        expect(guid).toBeNull();
        expect(unmapped).toContain('комплект Гарант-Бухгалтер');
    });
});
