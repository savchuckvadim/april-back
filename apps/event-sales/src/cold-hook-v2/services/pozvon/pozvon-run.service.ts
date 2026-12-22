import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@lib/pbx/pbx.service';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { BitrixDateTime } from '@lib/shared/lib/date';
import { getErrorDetails } from '@/shared';
import {
    PozvonResponseDto,
    PozvonRunMode,
    PozvonPlanRowDto,
} from '../../dto/pozvon.dto';
import { ColdStartSettingsReader } from '../silence/cold-start-settings.reader';
import { PozvonPlanItem, PozvonPlanService } from './pozvon-plan.service';
import { PozvonRestartWriter } from './pozvon-restart.writer';
import { PozvonSendWriter } from './pozvon-send.writer';

/** Сколько строк разбора кладём в ответ ручки (полный журнал — в лог). */
const RESPONSE_ROWS_LIMIT = 50;

/**
 * Прогон прозвона: разбор, затем запись. Один портал за раз.
 *
 * Два шага внутри прогона, как просил владелец: сперва считаем и пишем в
 * журнал, кого отправим, кого перезапустим и где дубли, и только потом
 * пишем в Битрикс. В режиме `preview` второй шаг не выполняется вовсе.
 */
@Injectable()
export class PozvonRunService {
    private readonly logger = new Logger(PozvonRunService.name);

    constructor(
        private readonly pbxService: PBXService,
        private readonly appSettings: PortalAppSettingsService,
    ) {}

    async run(
        domain: string,
        target: { companyId?: number; dealId?: number },
        mode: PozvonRunMode,
    ): Promise<PozvonResponseDto> {
        const { bitrix, PortalModel: portal } =
            await this.pbxService.init(domain);
        const settingsReader = new ColdStartSettingsReader(this.appSettings);
        const options = await settingsReader.pozvonOptions(domain);
        if (!options.stage) {
            return this.empty(
                domain,
                mode,
                'Прозвон на портале выключен: не задана стадия запуска ' +
                    'автодозвона (настройка «Прозвон: стадия запуска ' +
                    'автодозвона»).',
            );
        }

        // Шаг 1 — разбор. Ничего не пишем.
        const planService = new PozvonPlanService(bitrix, portal);
        const clients = await planService.loadClients(options, target);
        const plan = planService.plan(clients, options);
        const rows = PozvonPlanService.toRows(plan.items);
        this.logPlan(domain, mode, plan.items, rows);

        if (!plan.items.length) {
            return this.empty(
                domain,
                mode,
                'Клиентов для прозвона не нашлось.',
            );
        }
        const base: PozvonResponseDto = {
            domain,
            mode,
            total: plan.items.length,
            toSend: plan.toSend,
            toRestart: plan.toRestart,
            skipped: plan.skipped,
            rows: rows.slice(0, RESPONSE_ROWS_LIMIT),
            warning: null,
        };
        if (mode === 'preview') return base;

        // Шаг 2 — запись.
        const botUserId = await this.botUserId(domain);
        const now = BitrixDateTime.now(portal.getTimezone()).toCrmDateTime();

        const sendItems = plan.items.filter(item => item.action === 'send');
        if (sendItems.length) {
            const writer = new PozvonSendWriter(bitrix, portal, domain);
            const outcomes = await writer.send(
                sendItems.map(item => ({
                    companyId: item.companyId,
                    baseDeal: item.baseDeal,
                    extraDeals: item.extraDeals,
                })),
                options.stage,
                botUserId,
                now,
            );
            for (const outcome of outcomes) {
                this.logger.log(
                    `[pozvon][итог] ${domain} компания ${outcome.companyId}: ${outcome.note}`,
                );
            }
        }

        const restartIds = plan.items
            .filter(item => item.action === 'restart' && item.baseDeal)
            .map(item => Number(item.baseDeal?.dealId));
        let warning: string | null = null;
        if (restartIds.length) {
            if (!options.restartStage) {
                warning =
                    'Перезапуск пропущен: не задана промежуточная стадия ' +
                    '(настройка «Прозвон: промежуточная стадия для ' +
                    'перезапуска»).';
                this.logger.warn(`[pozvon] ${domain}: ${warning}`, { domain });
            } else {
                const restarter = new PozvonRestartWriter(bitrix, domain);
                const result = await restarter.restart(
                    restartIds,
                    options.stage,
                    options.restartStage,
                    undefined,
                    botUserId,
                );
                if (result.stuck.length) {
                    warning =
                        `Сделки застряли вне стадии прозвона и требуют ` +
                        `ручного возврата: ${result.stuck.join(', ')}.`;
                }
            }
        }
        return { ...base, warning };
    }

    /**
     * Сотрудник-бот обзвона: на него идёт работа прозвона. Берём первого из
     * настройки «Сотрудники-боты обзвона» — ею же включён перехват работы
     * дозвонившимся менеджером, так что заводить вторую настройку с тем же
     * смыслом незачем. Пусто — ответственного не меняем.
     */
    private async botUserId(domain: string): Promise<number> {
        try {
            const settings = (await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            )) as unknown as Record<string, unknown>;
            // Значение настройки — строка «643» или «643,644»; всё, что не
            // строка и не число, игнорируем: String(объект) дал бы мусор.
            const value: unknown = settings.xoStartBotUserIds;
            const raw =
                typeof value === 'string' || typeof value === 'number'
                    ? String(value)
                    : '';
            const first = raw
                .split(',')
                .map(item => Number(item.trim()))
                .find(id => Number.isInteger(id) && id > 0);
            if (!first) {
                this.logger.warn(
                    `[pozvon] ${domain}: «Сотрудники-боты обзвона» не заданы — ` +
                        'ответственный сделок не меняется, робот автодозвона может не запуститься',
                    { domain },
                );
            }
            return first ?? 0;
        } catch (error) {
            this.logger.warn(
                `[pozvon] ${domain}: настройка ботов не прочитана (${getErrorDetails(error).message}) — ` +
                    'ответственный не меняется',
                { domain },
            );
            return 0;
        }
    }

    /** Полный журнал разбора — в лог: по нему владелец видит, что будет. */
    private logPlan(
        domain: string,
        mode: PozvonRunMode,
        items: readonly PozvonPlanItem[],
        rows: readonly PozvonPlanRowDto[],
    ): void {
        this.logger.log(
            `[pozvon][разбор] ${domain} режим=${mode}: всего ${items.length}, ` +
                `отправка ${items.filter(i => i.action === 'send').length}, ` +
                `перезапуск ${items.filter(i => i.action === 'restart').length}, ` +
                `пропуск ${items.filter(i => i.action === 'skip').length}`,
        );
        for (const row of rows) {
            this.logger.log(
                `[pozvon][разбор] ${domain} компания ${row.companyId}: ${row.note}`,
            );
        }
    }

    private empty(
        domain: string,
        mode: PozvonRunMode,
        warning: string,
    ): PozvonResponseDto {
        this.logger.warn(`[pozvon] ${domain}: ${warning}`, { domain });
        return {
            domain,
            mode,
            total: 0,
            toSend: 0,
            toRestart: 0,
            skipped: 0,
            rows: [],
            warning,
        };
    }
}
