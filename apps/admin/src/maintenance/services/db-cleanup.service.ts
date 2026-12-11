import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    Logger,
} from '@nestjs/common';
import { DbTablesRepository } from '../repositories/db-tables.repository';
import { DbTablesReadService } from './db-tables-read.service';
import { DB_CLEANUP_TARGETS } from '../lib/db-cleanup-targets';
import { DbCleanupRequestDto, DbCleanupResultDto } from '../dto/db-tables.dto';

/** MySQL отвечает так, когда у пользователя базы нет нужного права. */
const PERMISSION_DENIED = /command denied/i;

/**
 * Очистка «мёртвых» таблиц из закрытого списка.
 *
 * Порядок защиты: ключ подтверждения введён руками и совпал → свежих записей
 * нет дольше порога → TRUNCATE. Каждая очистка пишется в журнал приложения
 * (раздел «Журналы» админки) с логином того, кто её запустил.
 */
@Injectable()
export class DbCleanupService {
    private readonly logger = new Logger(DbCleanupService.name);

    constructor(
        private readonly repository: DbTablesRepository,
        private readonly reader: DbTablesReadService,
    ) {}

    async cleanup(
        dto: DbCleanupRequestDto,
        actor: string | null,
    ): Promise<DbCleanupResultDto> {
        const expected: string = dto.target;
        if (dto.confirm.trim() !== expected) {
            throw new BadRequestException(
                `Для подтверждения введите «${dto.target}»`,
            );
        }

        const before = await this.reader.describe(dto.target);
        if (before.blockReason) {
            throw new ConflictException(before.blockReason);
        }

        const tables = DB_CLEANUP_TARGETS[dto.target].tables;
        await this.truncate(tables);
        await this.refreshStats(tables);

        const cleanedAt = new Date().toISOString();
        this.logger.warn(
            `Очищены таблицы ${tables.join(', ')} (${dto.target}): ` +
                `${before.totalBytes} байт, ~${before.approxRows} строк, ` +
                `запустил ${actor ?? 'неизвестно'}`,
        );

        return {
            target: dto.target,
            tables: [...tables],
            freedBytes: before.totalBytes,
            cleanedAt,
        };
    }

    private async truncate(tables: readonly string[]): Promise<void> {
        try {
            await this.repository.truncate(tables);
        } catch (error) {
            const message = error instanceof Error ? error.message : '';
            if (PERMISSION_DENIED.test(message)) {
                throw new ForbiddenException(
                    'У пользователя базы нет права очищать таблицы ' +
                        '(для TRUNCATE нужно право DROP на эти таблицы).',
                );
            }
            throw error;
        }
    }

    /** Без свежей статистики список ещё сутки показывал бы старые размеры. */
    private async refreshStats(tables: readonly string[]): Promise<void> {
        try {
            await this.repository.analyze(tables);
        } catch (error) {
            const message = error instanceof Error ? error.message : '';
            this.logger.warn(
                `Статистика после очистки не обновлена: ${message}`,
            );
        }
    }
}
