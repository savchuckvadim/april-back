import { Injectable, Logger } from '@nestjs/common';
import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { getErrorDetails } from '@/shared';
import {
    parseSkipStages,
    parseStageTarget,
    POZVON_DEFAULT_OPTIONS,
    PozvonOptions,
} from '../lib/pozvon-options';

const SETTINGS = PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.eventSales];

/**
 * Настройки портала, которые читает прозвон (группа «Прозвон», коды
 * `xo_start_pozvon_*`, плюс «Сотрудники-боты обзвона»).
 *
 * Состояния здесь нет — только чтение через общий сервис настроек, поэтому
 * класс `@Injectable`: Битрикса в нём нет (CLAUDE.md).
 */
@Injectable()
export class PozvonSettingsReader {
    private readonly logger = new Logger(PozvonSettingsReader.name);

    constructor(private readonly appSettings: PortalAppSettingsService) {}

    /**
     * Стадии прозвона. Стадия запуска не задана — режим на портале выключен
     * (`stage: null`). Настройки не прочитались — тоже выключен: молча
     * звонить клиентам «куда-нибудь» нельзя.
     */
    async options(domain: string): Promise<PozvonOptions> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return {
                stage: parseStageTarget(settings.xoStartPozvonStage),
                restartStage: parseStageTarget(
                    settings.xoStartPozvonRestartStage,
                ),
                skipStages: parseSkipStages(settings.xoStartPozvonSkipStages),
            };
        } catch (error) {
            this.logger.warn(
                `[pozvon] ${domain}: настройки прозвона не прочитаны — режим выключен ` +
                    `(${getErrorDetails(error).message})`,
                { domain },
            );
            return POZVON_DEFAULT_OPTIONS;
        }
    }

    /**
     * Сотрудник-бот обзвона: на него идёт работа прозвона. Первый из
     * «Сотрудники-боты обзвона» — той же настройкой включён перехват работы
     * дозвонившимся менеджером, вторую с тем же смыслом заводить незачем.
     * 0 — не задан: ответственный не меняется, и робот может не позвонить.
     */
    async botUserId(domain: string): Promise<number> {
        const [first] = await this.botUserIds(domain);
        if (!first) {
            this.logger.warn(
                `[pozvon] ${domain}: «Сотрудники-боты обзвона» не заданы — ` +
                    'ответственный сделок не меняется, робот автодозвона может не запуститься',
                { domain },
            );
        }
        return first ?? 0;
    }

    /** Все сотрудники-боты: им не шлём «у вас забрали клиента». */
    async botUserIds(domain: string): Promise<number[]> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return String(settings.xoStartBotUserIds ?? '')
                .split(',')
                .map(item => Number(item.trim()))
                .filter(id => Number.isInteger(id) && id > 0);
        } catch (error) {
            this.logger.warn(
                `[pozvon] ${domain}: настройка ботов не прочитана ` +
                    `(${getErrorDetails(error).message}) — ответственный не меняется`,
                { domain },
            );
            return [];
        }
    }

    /**
     * Порталы с включённой подстраховкой прозвона. БД не ответила — пустой
     * список и ошибка в Telegram: тик пропускается, метки остаются в
     * карточках и дождутся следующего.
     */
    async rescueDomains(): Promise<string[]> {
        try {
            const rows = await this.appSettings.listByAppCode(
                EnumPortalAppCode.eventSales,
            );
            const key = SETTINGS.xoStartPozvonRescueEnabled.code;
            return rows
                .filter(row => row.settings[key] === true)
                .map(row => row.domain);
        } catch (error) {
            this.logger.error(
                `[pozvon][подстраховка] порталы не прочитаны (${getErrorDetails(error).message}) — тик пропущен`,
                { telegram: true },
            );
            return [];
        }
    }
}
