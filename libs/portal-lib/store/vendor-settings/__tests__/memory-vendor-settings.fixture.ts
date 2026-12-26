import {
    VendorSettingRow,
    VendorSettingsRepository,
    VendorSettingUpsert,
} from '../vendor-settings.repository';
import { VendorSettingsService } from '../vendor-settings.service';

/** Память вместо Prisma; `failing` — таблицы нет (миграция не применена). */
export class MemoryVendorSettingsRepository extends VendorSettingsRepository {
    rows = new Map<string, VendorSettingRow>();
    reads = 0;
    failing = false;
    /** Время, которым помечаются записи. */
    now = new Date('2026-10-29T15:00:00Z');

    findAll(): Promise<VendorSettingRow[]> {
        this.reads += 1;
        if (this.failing) {
            return Promise.reject(
                new Error("Table 'vendor_settings' doesn't exist"),
            );
        }
        return Promise.resolve([...this.rows.values()]);
    }

    upsert(row: VendorSettingUpsert): Promise<void> {
        this.rows.set(row.key, {
            key: row.key,
            value: row.value,
            isSecret: row.isSecret,
            updatedAt: this.now,
            updatedBy: row.updatedBy,
        });
        return Promise.resolve();
    }

    remove(key: string): Promise<void> {
        this.rows.delete(key);
        return Promise.resolve();
    }

    async applyBatch(
        upserts: readonly VendorSettingUpsert[],
        removes: readonly string[],
    ): Promise<void> {
        for (const row of upserts) await this.upsert(row);
        for (const key of removes) await this.remove(key);
    }
}

/** «Шифрование» наоборот — достаточно, чтобы отличить хранимое от открытого. */
const crypto = {
    encrypt: (plain: string) => `enc(${plain})`,
    decrypt: (payload: string) => {
        const match = /^enc\((.*)\)$/.exec(payload);
        if (!match) throw new Error('bad payload');
        return match[1];
    },
};

/** Настоящий сервис настроек вендора поверх памяти и заданного окружения. */
export const memoryVendorSettings = (env: Record<string, string> = {}) => {
    const repository = new MemoryVendorSettingsRepository();
    const config = { get: (key: string) => env[key] };
    const service = new VendorSettingsService(
        repository,
        crypto as never,
        config as never,
    );
    return { service, repository };
};
