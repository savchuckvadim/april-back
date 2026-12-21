import { Injectable } from '@nestjs/common';
import {
    DADATA_DEFAULT_COUNT,
    DADATA_ENDPOINTS,
    DADATA_MAX_COUNT,
} from './dadata.constants';
import type {
    BankRequisites,
    FindPartyOptions,
    OrganizationRequisites,
} from './dadata.domain';
import { DadataBadResponseError, DadataValidationError } from './dadata.errors';
import { isBankData, isPartyData } from './dadata.guards';
import { mapBank, mapParty } from './dadata.mapper';
import type {
    DadataFindBankRequest,
    DadataFindPartyRequest,
    DadataSuggestPartyRequest,
} from './dadata.types';
import {
    assertBic,
    assertInn,
    assertKpp,
    assertOgrn,
} from './dadata.validators';
import { DadataHttpTransport } from './dadata-http.transport';

/**
 * Клиент DaData: реквизиты организации по ИНН/ОГРН, банк по БИК, подсказки по
 * названию. Ответы приведены к доменным типам (dadata.domain.ts). Все входные
 * данные проверяются до запроса; ошибки — классы из dadata.errors.ts.
 */
@Injectable()
export class DadataClient {
    constructor(private readonly transport: DadataHttpTransport) {}

    /** Организации/ИП по ИНН (у юрлица может быть несколько: головная и филиалы). */
    async findPartyByInn(
        inn: string,
        opts: FindPartyOptions = {},
    ): Promise<OrganizationRequisites[]> {
        return this.findParty(assertInn(inn), opts);
    }

    /** Организации/ИП по ОГРН или ОГРНИП. */
    async findPartyByOgrn(
        ogrn: string,
        opts: FindPartyOptions = {},
    ): Promise<OrganizationRequisites[]> {
        return this.findParty(assertOgrn(ogrn), opts);
    }

    /** Банк по БИК; не найден — null. */
    async findBankByBic(bic: string): Promise<BankRequisites | null> {
        const body: DadataFindBankRequest = { query: assertBic(bic) };
        const found = await this.transport.post(
            DADATA_ENDPOINTS.findBank,
            body,
        );
        for (const item of found) {
            if (isBankData(item.data)) return mapBank(item.data);
        }
        if (found.length > 0) throw badRecords();
        return null;
    }

    /** Подсказки организаций по названию/ИНН (для поля ввода). */
    async suggestParty(
        query: string,
        opts: Pick<FindPartyOptions, 'type' | 'count'> = {},
    ): Promise<OrganizationRequisites[]> {
        const text = (query ?? '').trim();
        if (text === '') {
            throw new DadataValidationError('Пустой поисковый запрос');
        }
        const body: DadataSuggestPartyRequest = {
            query: text,
            count: this.count(opts.count),
            ...(opts.type ? { type: opts.type } : {}),
        };
        const found = await this.transport.post(
            DADATA_ENDPOINTS.suggestParty,
            body,
        );
        return mapParties(found);
    }

    private async findParty(
        query: string,
        opts: FindPartyOptions,
    ): Promise<OrganizationRequisites[]> {
        const body: DadataFindPartyRequest = {
            query,
            count: this.count(opts.count),
            ...(opts.kpp ? { kpp: assertKpp(opts.kpp) } : {}),
            ...(opts.type ? { type: opts.type } : {}),
        };
        const found = await this.transport.post(
            DADATA_ENDPOINTS.findParty,
            body,
        );
        return mapParties(found);
    }

    /** Не число, NaN, ±Infinity — по умолчанию; иначе целая часть в пределах 1..300. */
    private count(value: number | undefined): number {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
            return DADATA_DEFAULT_COUNT;
        }
        return Math.min(Math.max(Math.trunc(value), 1), DADATA_MAX_COUNT);
    }
}

const badRecords = () =>
    new DadataBadResponseError(
        'ответ не пуст, но ни одна запись не годна (возможно, DaData сменила формат)',
    );

/**
 * Записи без обязательных полей (нет ИНН, неизвестный тип) пропускаются;
 * если не годна ни одна из непустого ответа — это смена формата, не «не найдено».
 */
function mapParties(
    found: readonly { data: unknown }[],
): OrganizationRequisites[] {
    const result: OrganizationRequisites[] = [];
    for (const item of found) {
        if (isPartyData(item.data)) result.push(mapParty(item.data));
    }
    if (found.length > 0 && result.length === 0) throw badRecords();
    return result;
}
