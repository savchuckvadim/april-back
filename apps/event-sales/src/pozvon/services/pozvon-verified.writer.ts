import { Logger } from '@nestjs/common';
import { BitrixService, IBXCompany, IBXDeal } from '@/modules/bitrix';
import { getErrorDetails } from '@/shared';
import { SalesBatchGroupBuffer } from '../../shared/batch';

/** Сущность, которую пишет прозвон. */
export type PozvonWriteEntity = 'deal' | 'company';

/** Поля записи прозвона: стадии, ответственные, даты, счётчики, метки. */
export type PozvonFields = Record<string, string | number>;

/** Строка сущности, прочитанная назад. */
export type PozvonRow = Record<string, unknown>;

/** Одна запись: что и куда. */
export interface PozvonUpdateCommand {
    id: number;
    fields: PozvonFields;
}

/** Как проверять запись. */
export interface PozvonVerifyOptions {
    /** Поля, которые после записи обязаны совпасть с записанным. */
    verify: readonly string[];
    /** Что ещё прочитать при проверке — чтобы не читать второй раз. */
    select?: readonly string[];
    /** Подпись в журнале: «перезапуск, шаг 1». */
    label: string;
}

/** Итог проверенной записи. */
export interface PozvonVerifiedResult {
    /** Записанные: подтверждены чтением или повтором по одной. */
    ok: number[];
    /** Не записались ни пакетом, ни по одной. */
    failed: number[];
    /** Строки, прочитанные при проверке (после записи пакета). */
    rows: Map<number, PozvonRow>;
}

/** Сколько команд в одном пакете Битрикса и сколько id в одном чтении. */
const CHUNK = 50;

/**
 * Запись пакетами Битрикса с проверкой ЧТЕНИЕМ.
 *
 * Зачем проверять: ошибка базы в одной команде пакета откатывает ВСЕ
 * команды пакета, а Битрикс при этом отвечает успехом и выдаёт id (gsv,
 * сделка 143623, 17.12.2026). Поэтому ответу пакета не верим: после записи
 * читаем сущности назад и сравниваем записанные поля. Не совпало — повтор
 * по одной: одиночный вызов отката соседей не знает, и его ответу верить
 * можно.
 *
 * Повтор безопасен: все записи прозвона — абсолютные значения (стадия,
 * ответственный, счётчик, посчитанный ДО записи), повторная запись того же
 * значения ничего не портит.
 *
 * Пакет — одна команда на сущность, без `$result[...]`, поэтому каждая
 * команда — своя группа буфера (ai/rules/bitrix-batch-grouping.md).
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * (CLAUDE.md). `pbxService.init` создаёт его заново на каждый прогон, так
 * что очередь пакета не смешается с ХО, идущим по тому же порталу.
 */
export class PozvonVerifiedWriter {
    private readonly logger = new Logger(PozvonVerifiedWriter.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly domain: string,
    ) {}

    /** Обновить пакетами, проверить чтением, недошедшее — повтор по одной. */
    async update(
        entity: PozvonWriteEntity,
        commands: readonly PozvonUpdateCommand[],
        options: PozvonVerifyOptions,
    ): Promise<PozvonVerifiedResult> {
        if (!commands.length) {
            return { ok: [], failed: [], rows: new Map<number, PozvonRow>() };
        }
        const batchErrors = await this.sendBatch(entity, commands);
        const ids = commands.map(command => command.id);
        const rows = await this.read(entity, ids, [
            ...options.verify,
            ...(options.select ?? []),
        ]);
        const ok: number[] = [];
        const retry: PozvonUpdateCommand[] = [];
        for (const command of commands) {
            if (
                matches(rows?.get(command.id), command.fields, options.verify)
            ) {
                ok.push(command.id);
            } else {
                retry.push(command);
            }
        }
        const failed: number[] = [];
        for (const command of retry) {
            if (await this.updateOne(entity, command, options.label)) {
                ok.push(command.id);
            } else {
                failed.push(command.id);
            }
        }
        this.logger.log(
            `[pozvon][пакет] ${this.domain} ${options.label}: ${entity} ${commands.length}, ` +
                `пакетом подтверждено ${commands.length - retry.length}, повтор по одной ${retry.length}, ` +
                `не записалось ${failed.length}` +
                (batchErrors.size
                    ? `; ошибки пакета: ${[...batchErrors.entries()].map(([id, e]) => `${id} ${e}`).join('; ')}`
                    : '') +
                (rows ? '' : '; проверка чтением не удалась — повторено всё'),
            { domain: this.domain },
        );
        return { ok, failed, rows: rows ?? new Map<number, PozvonRow>() };
    }

    /**
     * Прочитать сущности по id частями по 50 — по запросу на часть. null —
     * чтение не удалось:
     * проверить нельзя, вызывающий решает сам (обновления — повторить,
     * создания — не повторять).
     */
    async read(
        entity: PozvonWriteEntity,
        ids: readonly number[],
        select: readonly string[],
    ): Promise<Map<number, PozvonRow> | null> {
        const rows = new Map<number, PozvonRow>();
        const fields = ['ID', ...new Set(select)];
        try {
            for (let i = 0; i < ids.length; i += CHUNK) {
                const filter = { '=ID': ids.slice(i, i + CHUNK) } as never;
                // Одна страница: в чтении не больше 50 id. `all` листал бы
                // дальше и тратил лишний запрос на пустую страницу; `-1` —
                // без подсчёта total.
                const response =
                    entity === 'deal'
                        ? await this.bitrix.deal.getList(
                              filter,
                              fields,
                              undefined,
                              -1,
                          )
                        : await this.bitrix.company.getList(filter, fields);
                const part = (response?.result ?? []) as unknown as PozvonRow[];
                for (const row of part) {
                    rows.set(Number(row.ID), row);
                }
            }
            return rows;
        } catch (error) {
            this.logger.warn(
                `[pozvon][пакет] ${this.domain}: ${entity} не прочитаны назад ` +
                    `(${getErrorDetails(error).message})`,
                { domain: this.domain },
            );
            return null;
        }
    }

    /** Пакет обновлений. Возвращает ошибки пакета по id — для журнала. */
    private async sendBatch(
        entity: PozvonWriteEntity,
        commands: readonly PozvonUpdateCommand[],
    ): Promise<Map<number, string>> {
        const buffer = new SalesBatchGroupBuffer(this.bitrix);
        try {
            for (const command of commands) {
                const key = `pozvon_${entity}_${command.id}`;
                buffer.queue(() =>
                    entity === 'deal'
                        ? this.bitrix.batch.deal.update(
                              key,
                              command.id,
                              command.fields as Partial<IBXDeal>,
                          )
                        : this.bitrix.batch.company.update(
                              key,
                              command.id,
                              command.fields as Partial<IBXCompany>,
                          ),
                );
                await buffer.endGroup();
            }
            await buffer.flush();
        } catch (error) {
            // Пакет не дошёл целиком — не беда: проверка чтением покажет,
            // что записалось, остальное уйдёт повтором по одной.
            this.logger.warn(
                `[pozvon][пакет] ${this.domain}: пакет ${entity} не отправлен ` +
                    `(${getErrorDetails(error).message}) — проверю чтением`,
                { domain: this.domain },
            );
        }
        const errors = new Map<number, string>();
        for (const result of buffer.getResults()) {
            if (Array.isArray(result.result_error)) continue;
            for (const [key, error] of Object.entries(result.result_error)) {
                const id = Number(key.split('_').pop());
                errors.set(id, error.error_description || error.error);
            }
        }
        return errors;
    }

    private async updateOne(
        entity: PozvonWriteEntity,
        command: PozvonUpdateCommand,
        label: string,
    ): Promise<boolean> {
        try {
            if (entity === 'deal') {
                await this.bitrix.deal.update(
                    command.id,
                    command.fields as Partial<IBXDeal>,
                );
            } else {
                await this.bitrix.company.update(
                    command.id,
                    command.fields as Partial<IBXCompany>,
                );
            }
            return true;
        } catch (error) {
            this.logger.warn(
                `[pozvon][пакет] ${this.domain} ${label}: ${entity} ${command.id} не записан ` +
                    `(${getErrorDetails(error).message})`,
                { domain: this.domain },
            );
            return false;
        }
    }
}

/** Пустые значения Битрикса (null, false, '') считаются одним «пусто». */
const normalize = (value: unknown): string =>
    value === null || value === undefined || value === false
        ? ''
        : typeof value === 'string' ||
            typeof value === 'number' ||
            typeof value === 'boolean'
          ? String(value)
          : JSON.stringify(value);

/** Строка совпала с записанным по всем проверяемым полям. */
const matches = (
    row: PozvonRow | undefined,
    fields: PozvonFields,
    verify: readonly string[],
): boolean =>
    row !== undefined &&
    verify.every(
        key =>
            !(key in fields) || normalize(row[key]) === normalize(fields[key]),
    );
