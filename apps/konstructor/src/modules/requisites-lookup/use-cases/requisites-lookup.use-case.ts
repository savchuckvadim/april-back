import { Injectable, Logger, Optional } from '@nestjs/common';
import {
    DADATA_DEFAULT_COUNT,
    DadataClient,
    type OrganizationRequisites,
} from '@lib/dadata';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { RedisService } from '@lib/core/redis/redis.service';
import { AlertThrottle } from '@lib/logger';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import {
    RequisitesBankLookupDto,
    RequisitesLookupDto,
} from '../dto/requisites-lookup.dto';
import {
    RequisitesBankDto,
    RequisitesBankResponseDto,
    RequisitesLookupResponseDto,
    RequisitesPartyDto,
} from '../dto/requisites-party.dto';
import { maskForLog } from '../lib/mask-inn';
import {
    RequisitesCache,
    bankCacheKey,
    partyCacheKey,
} from '../lib/requisites-cache';
import { parseBic, parsePartyQuery } from '../lib/requisites-input';
import { RequisitesLimits } from '../lib/requisites-limits';
import {
    REQUISITES_ERROR_CODES,
    REQUISITES_ERROR_LOG_WINDOW_MS,
    REQUISITES_MESSAGES,
} from '../lib/requisites-lookup.const';
import { SingleFlight } from '../lib/single-flight';
import { toBankDto, toPartyDto } from '../lib/to-party-dto';
import { translateDadataError } from '../lib/translate-dadata-error';

interface Caller {
    domain: string;
    userId: string | undefined;
}

interface Loaded<T> {
    value: T;
    /** Ответ из кэша: в DaData не ходили. */
    hit: boolean;
}

/**
 * Реквизиты клиента из реестров через DaData для формы конструктора.
 * Включается настройкой портала `requisites_lookup_enabled`. Кэш в Redis
 * общий для порталов (реестр публичный), недоступный Redis запрос не ломает.
 * Лимит DaData защищён счётчиками по промахам кэша (RequisitesLimits).
 */
@Injectable()
export class RequisitesLookupUseCase {
    private readonly logger = new Logger(RequisitesLookupUseCase.name);
    private readonly errorThrottle = new AlertThrottle(
        REQUISITES_ERROR_LOG_WINDOW_MS,
    );
    private readonly cache: RequisitesCache;
    private readonly limits: RequisitesLimits;
    private readonly partyFlight = new SingleFlight<RequisitesPartyDto[]>();
    private readonly bankFlight = new SingleFlight<RequisitesBankDto | null>();

    constructor(
        private readonly dadata: DadataClient,
        private readonly appSettings: PortalAppSettingsService,
        @Optional() redis?: RedisService,
    ) {
        this.cache = new RequisitesCache(redis);
        this.limits = new RequisitesLimits(redis);
    }

    /** Организации и ИП по ИНН (с КПП филиала) или ОГРН. */
    async lookup(
        dto: RequisitesLookupDto,
        userId?: string,
    ): Promise<RequisitesLookupResponseDto> {
        const caller = { domain: dto.domain, userId };
        const query = parsePartyQuery(dto);
        await this.assertEnabled(dto.domain);
        const started = Date.now();
        const label = `${this.who(caller)} ${query.by}=${maskForLog(query.by === 'inn' ? query.inn : query.ogrn)}${query.by === 'inn' && query.kpp ? ` kpp=${query.kpp}` : ''}`;
        try {
            const found =
                query.by === 'ogrn'
                    ? await this.byOgrn(caller, query.ogrn)
                    : await this.byInn(caller, query.inn, query.kpp);
            this.logLine(
                'party',
                label,
                found.hit,
                found.value.length,
                started,
            );
            return { items: found.value };
        } catch (error) {
            throw await this.fail('party', label, error, started);
        }
    }

    /** Банк по БИК. */
    async bank(
        dto: RequisitesBankLookupDto,
        userId?: string,
    ): Promise<RequisitesBankResponseDto> {
        const caller = { domain: dto.domain, userId };
        const bic = parseBic(dto.bic);
        await this.assertEnabled(dto.domain);
        const started = Date.now();
        const label = `${this.who(caller)} bic=${bic}`;
        const key = bankCacheKey(bic);
        try {
            const cached = await this.cache.getBank(key);
            if (cached !== undefined) {
                this.logLine('bank', label, true, cached ? 1 : 0, started);
                return { bank: cached };
            }
            const bank = await this.bankFlight.run(key, async () => {
                await this.limits.consume(caller.domain, caller.userId);
                const found = await this.dadata.findBankByBic(bic);
                const value = found ? toBankDto(found) : null;
                await this.cache.setBank(key, value);
                return value;
            });
            this.logLine('bank', label, false, bank ? 1 : 0, started);
            return { bank };
        } catch (error) {
            throw await this.fail('bank', label, error, started);
        }
    }

    private byOgrn(
        caller: Caller,
        ogrn: string,
    ): Promise<Loaded<RequisitesPartyDto[]>> {
        return this.cachedParties(partyCacheKey('ogrn', ogrn), caller, () =>
            this.dadata.findPartyByOgrn(ogrn),
        );
    }

    /**
     * С КПП сначала берётся список по ИНН без КПП (он общий для всех
     * филиалов и кэшируется), нужный филиал выбирается из него. Список в
     * DADATA_DEFAULT_COUNT записей мог быть обрезан: если филиала в нём нет,
     * спрашиваем DaData по КПП отдельно.
     */
    private async byInn(
        caller: Caller,
        inn: string,
        kpp: string | undefined,
    ): Promise<Loaded<RequisitesPartyDto[]>> {
        const list = await this.cachedParties(
            partyCacheKey('inn', inn),
            caller,
            () => this.dadata.findPartyByInn(inn),
        );
        if (!kpp) return list;
        const match = list.value.filter(item => item.kpp === kpp);
        if (match.length || list.value.length < DADATA_DEFAULT_COUNT) {
            return { value: match, hit: list.hit };
        }
        const exact = await this.cachedParties(
            partyCacheKey('inn-kpp', `${inn}:${kpp}`),
            caller,
            () => this.dadata.findPartyByInn(inn, { kpp }),
        );
        return { value: exact.value, hit: list.hit && exact.hit };
    }

    /** Кэш, при промахе один общий на одинаковые запросы поход в DaData с учётом лимитов. */
    private async cachedParties(
        key: string,
        caller: Caller,
        load: () => Promise<OrganizationRequisites[]>,
    ): Promise<Loaded<RequisitesPartyDto[]>> {
        const cached = await this.cache.getParties(key);
        if (cached) return { value: cached, hit: true };
        const value = await this.partyFlight.run(key, async () => {
            await this.limits.consume(caller.domain, caller.userId);
            const items = (await load()).map(toPartyDto);
            await this.cache.setParties(key, items);
            return items;
        });
        return { value, hit: false };
    }

    /** Настройка не прочиталась: считаем выключенной. */
    private async assertEnabled(domain: string): Promise<void> {
        let enabled = false;
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.konstructor,
            );
            enabled = Boolean(settings.requisitesLookupEnabled);
        } catch (error) {
            this.logger.warn(
                `${domain}: настройки не прочитаны, поиск реквизитов считается выключенным: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
        if (!enabled) {
            throw new UserInputException(REQUISITES_MESSAGES.disabled, {
                code: REQUISITES_ERROR_CODES.disabled,
            });
        }
    }

    private who(caller: Caller): string {
        return `domain=${caller.domain} user=${caller.userId ?? '-'}`;
    }

    private logLine(
        kind: string,
        label: string,
        hit: boolean,
        count: number,
        started: number,
    ): void {
        this.logger.log(
            `${kind} ${label} cache=${hit ? 'hit' : 'miss'} count=${count} ms=${Date.now() - started}`,
        );
    }

    /**
     * Исключение для ответа. Наши ошибки ввода и лимита идут как есть; ошибка
     * DaData переводится в ответ менеджеру; всё прочее (например TypeError в
     * маппере) пробрасывается без подмены. В лог идёт только класс и текст
     * ошибки библиотеки (ключа в них нет). Сбой пишется уровнем error не чаще
     * раза в полчаса на вид сбоя, остальное warn.
     */
    private async fail(
        kind: string,
        label: string,
        error: unknown,
        started: number,
    ): Promise<unknown> {
        if (error instanceof UserInputException) return error;
        const nearLimit = await this.limits.isTotalNearLimit();
        const translated = translateDadataError(error, nearLimit);
        if (!translated || !(error instanceof Error)) return error;
        const line = `${kind} ${label} ошибка ${error.name}: ${error.message} ms=${Date.now() - started}`;
        if (
            translated.isIncident &&
            this.errorThrottle.allow(error.name, Date.now())
        ) {
            this.logger.error(line);
        } else {
            this.logger.warn(line);
        }
        return translated.exception;
    }
}
