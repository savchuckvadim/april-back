import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PortalAiSettingsService } from '@lib/portal-lib/store/ai-settings/portal-ai-settings.service';
import { finiteTemperature } from '@lib/vibecode/chat-temperature.util';
import {
    normalizeProviderOrder,
    resolveProviderOrder,
} from './llm-provider-order.util';
import type { LlmProviderCode } from './structured-llm.types';

/** TTL кэша настроек домена, мс: разбор звонка — несколько вызовов подряд. */
const CACHE_TTL_MS = 60_000;

/** Что шлюз берёт из настроек AI портала — одним чтением на домен. */
interface PortalLlmSettings {
    order: LlmProviderCode[];
    /** Температура модели портала; null — не задана, параметр не шлётся. */
    temperature: number | null;
}

/**
 * Пер-портальные настройки шлюза из настроек AI портала (админка →
 * настройки AI портала), одним чтением на домен с кэшем на минуту:
 *
 * - порядок провайдеров `llmProviderOrder` важнее общего env
 *   LLM_PROVIDER_ORDER. Так портал со своим ключом считает разборы у себя
 *   (`['openai-compatible', 'vibecode']`), а остальные — как приложение;
 * - температура модели `llmTemperature` (01.12.2026); не задана — null.
 *
 * Ошибка чтения настроек не роняет вызов — общий порядок, без температуры.
 * В кэше лежит обещание: параллельные вызовы одного домена (порядок и
 * температура одного запроса, фокус-проходы разбора) читают БД один раз.
 *
 * `@Injectable` без bitrix-состояния: домен приходит параметром.
 */
@Injectable()
export class LlmProviderOrderResolver {
    private readonly logger = new Logger(LlmProviderOrderResolver.name);
    /** Общий порядок приложения (env); он же ответ при ошибке чтения портала. */
    readonly fallbackOrder: LlmProviderCode[];
    private readonly cache = new Map<
        string,
        { settings: Promise<PortalLlmSettings>; expiresAt: number }
    >();

    constructor(
        configService: ConfigService,
        private readonly portalAiSettings: PortalAiSettingsService,
    ) {
        this.fallbackOrder = resolveProviderOrder(
            configService.get<string>('LLM_PROVIDER_ORDER'),
        );
    }

    /** Порядок провайдеров для домена: портал → общий. */
    async orderFor(domain: string): Promise<LlmProviderCode[]> {
        return (await this.settingsFor(domain)).order;
    }

    /**
     * Температура модели портала; null — не задана. Домен пустой (или не
     * пришёл вовсе — вызывающий в обход типов) — портала нет, настройки не
     * читаются. Домен-заглушка админки (строки настроек у него нет)
     * получает null из того же чтения.
     */
    async temperatureFor(domain: string): Promise<number | null> {
        if (!domain?.trim()) return null;
        return (await this.settingsFor(domain)).temperature;
    }

    /** Сброс кэша после правки настроек портала; без домена — весь. */
    invalidate(domain?: string): void {
        if (domain === undefined) this.cache.clear();
        else this.cache.delete(domain);
    }

    private settingsFor(domain: string): Promise<PortalLlmSettings> {
        const cached = this.cache.get(domain);
        if (cached && cached.expiresAt > Date.now()) return cached.settings;
        const settings = this.readPortal(domain);
        this.cache.set(domain, {
            settings,
            expiresAt: Date.now() + CACHE_TTL_MS,
        });
        return settings;
    }

    /** Чтение настроек портала; не бросает — при ошибке общий порядок без температуры. */
    private async readPortal(domain: string): Promise<PortalLlmSettings> {
        try {
            const record = await this.portalAiSettings.getByDomain(domain);
            return {
                order:
                    normalizeProviderOrder(record?.llmProviderOrder ?? []) ??
                    this.fallbackOrder,
                temperature: finiteTemperature(record?.llmTemperature) ?? null,
            };
        } catch (error) {
            this.logger.warn(
                `Настройки LLM портала ${domain} не прочитаны (${(error as Error).message}) — общий порядок, без температуры`,
            );
            return { order: this.fallbackOrder, temperature: null };
        }
    }
}
