import { DuplicateEntityType } from '../type/duplicate.type';
import {
    aggregateBulkMatches,
    bulkEntityKey,
    missingEntityIds,
} from './bulk-duplicate.aggregator';
import {
    BulkDuplicatePhase,
    BulkDuplicateQuery,
    BulkDuplicateResult,
    BulkDuplicateRunOptions,
} from './bulk-duplicate.types';
import { BulkBatchBitrix, BulkBatchRunner } from './bulk-batch.runner';
import {
    BulkEntityInfo,
    BulkRawHit,
    parseBulkResponse,
} from './bulk-response.parser';
import {
    BULK_LIST_PAGE,
    BulkCommand,
    buildBulkSearchPlan,
    buildEntityByIdPlan,
    createCmdSequence,
    splitOverflowCommand,
} from './bulk-search-plan.builder';

/** Сколько ошибок команд показывать текстом; остальные — числом. */
const WARNINGS_LIMIT = 20;

/**
 * Массовая проверка дублей одного портала (только чтение).
 *
 * Раунды: поиск (реквизиты, поля ИНН, findbycomm, точное название) →
 * пересылка переполненных списков по одному значению → дозапрос названий и
 * ответственных найденных по ID → компании найденных контактов. Все раунды
 * идут через один bitrix-инстанс и одного {@link BulkBatchRunner}: пачки по
 * `batchSize` с паузой `pauseMs`, отмена проверяется перед каждой пачкой.
 *
 * Не @Injectable — `new BulkDuplicateSearch(bitrix, options)` на прогон.
 */
export class BulkDuplicateSearch {
    private readonly runner: BulkBatchRunner;
    private readonly nextCmd = createCmdSequence();
    private readonly hits: BulkRawHit[] = [];
    private readonly infos = new Map<string, BulkEntityInfo>();
    private readonly errors: string[] = [];
    private errorCount = 0;

    constructor(bitrix: BulkBatchBitrix, options: BulkDuplicateRunOptions) {
        this.runner = new BulkBatchRunner(bitrix, options);
    }

    async run(
        queries: readonly BulkDuplicateQuery[],
        companyInnFields: readonly string[],
    ): Promise<BulkDuplicateResult> {
        const startedAt = Date.now();
        const warnings: string[] = [];

        const plan = buildBulkSearchPlan(
            { queries, companyInnFields },
            this.nextCmd,
        );
        const overflow = await this.round(plan, 'search');

        const split = overflow.flatMap(command =>
            splitOverflowCommand(command, this.nextCmd),
        );
        const stillFull = await this.round(split, 'split');
        for (const command of [...overflow, ...stillFull]) {
            if (command.meta.values.length === 1) {
                warnings.push(
                    `По значению «${command.meta.values[0]}» (${command.meta.source}) нашлось ${BULK_LIST_PAGE} и больше записей — показаны первые`,
                );
            }
        }

        await this.round(
            buildEntityByIdPlan(
                missingEntityIds(this.hits, this.infos),
                this.nextCmd,
            ),
            'enrich',
        );
        await this.round(
            buildEntityByIdPlan(
                missingEntityIds(this.contactCompanies(), this.infos),
                this.nextCmd,
            ),
            'companies',
        );

        if (this.errorCount > this.errors.length) {
            this.errors.push(
                `…и ещё ${this.errorCount - this.errors.length} ошибок команд`,
            );
        }
        const stats = this.runner.stats;
        return {
            results: aggregateBulkMatches(queries, this.hits, this.infos),
            stats: {
                commands: stats.commands,
                requests: stats.requests,
                durationMs: Date.now() - startedAt,
            },
            warnings: [...warnings, ...this.errors],
        };
    }

    /** Раунд команд; возвращает команды, ответ которых упёрся в страницу. */
    private async round(
        commands: readonly BulkCommand[],
        phase: BulkDuplicatePhase,
    ): Promise<BulkCommand[]> {
        if (!commands.length) return [];
        const outcome = await this.runner.run(commands, phase);
        const overflow: BulkCommand[] = [];
        for (const command of commands) {
            const error = outcome.errors.get(command.cmd);
            if (error) this.addError(command, error);
            if (!outcome.results.has(command.cmd)) continue;
            const parsed = parseBulkResponse(
                command,
                outcome.results.get(command.cmd),
            );
            this.hits.push(...parsed.hits);
            for (const info of parsed.infos) {
                this.infos.set(bulkEntityKey(info.entityType, info.id), info);
            }
            if (parsed.overflow) overflow.push(command);
        }
        return overflow;
    }

    /** Компании контактов, найденных поиском. */
    private contactCompanies(): Array<{
        entityType: DuplicateEntityType.COMPANY;
        id: number;
    }> {
        const refs: Array<{
            entityType: DuplicateEntityType.COMPANY;
            id: number;
        }> = [];
        for (const hit of this.hits) {
            if (hit.entityType !== DuplicateEntityType.CONTACT) continue;
            const companyId = this.infos.get(
                bulkEntityKey(hit.entityType, hit.id),
            )?.companyId;
            if (companyId) {
                refs.push({
                    entityType: DuplicateEntityType.COMPANY,
                    id: companyId,
                });
            }
        }
        return refs;
    }

    private addError(command: BulkCommand, error: string): void {
        this.errorCount++;
        if (this.errors.length >= WARNINGS_LIMIT) return;
        this.errors.push(
            `${command.method} (${command.meta.source}): ${error}`,
        );
    }
}
