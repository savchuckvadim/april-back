import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Prisma } from 'generated/prisma';
import {
    PortalAiSettingsResponseDto,
    UpdatePortalAiSettingsDto,
} from '../dto/portal-ai-settings.dto';
import {
    parseAiSettingsJson,
    toLlmTemperature,
} from '../portal-ai-settings.json.util';
import { PortalAiSettingsPrismaRepository } from '../portal-ai-settings.prisma.repository';
import { PortalAiSettingsService } from '../portal-ai-settings.service';
import {
    EMPTY_PORTAL_AI_SETTINGS,
    type PortalAiSettingsRecord,
} from '../portal-ai-settings.types';

/**
 * Настройка «температура модели» (llmTemperature, 01.12.2026): живёт в
 * JSON-колонке `settings`, поэтому добавлена без миграции. Не задана —
 * null, температура в запросах не передаётся.
 */

type UpsertArgs = {
    create: Record<string, unknown>;
    update: Record<string, unknown>;
};

/** Репозиторий на подставной Prisma: строка с JSON `settings`, upsert возвращает записанное. */
function makeRepository(currentSettings: Prisma.JsonValue | null) {
    const current =
        currentSettings === null ? null : { settings: currentSettings };
    const portalAiSettings = {
        findUnique: jest.fn().mockResolvedValue(current),
        upsert: jest.fn((args: UpsertArgs) =>
            Promise.resolve({ ...(current ?? {}), ...args.update }),
        ),
    };
    const repository = new PortalAiSettingsPrismaRepository(
        { portalAiSettings } as never,
        { encrypt: jest.fn(), decrypt: jest.fn() } as never,
    );

    return { repository, portalAiSettings };
}

const writtenSettings = (
    upsert: jest.Mock,
): Record<string, unknown> | undefined =>
    ((upsert.mock.calls[0] as unknown[])[0] as UpsertArgs).update.settings as
        | Record<string, unknown>
        | undefined;

/** Сервис с портальным репозиторием «портал 5 есть» и записью как есть. */
function makeService() {
    const repository = {
        upsert: jest.fn(
            (_portalId: number, _domain: string, update: object) =>
                Promise.resolve({
                    ...EMPTY_PORTAL_AI_SETTINGS,
                    ...update,
                } as PortalAiSettingsRecord),
        ),
    };
    const service = new PortalAiSettingsService(
        repository as never,
        {
            findById: jest
                .fn()
                .mockResolvedValue({ id: 5, domain: 'gsr.bitrix24.ru' }),
        } as never,
    );
    return { service, repository };
}

/** Поля с ошибками валидации тела PATCH настроек. */
const errorFieldsOf = async (payload: Record<string, unknown>) =>
    (await validate(plainToInstance(UpdatePortalAiSettingsDto, payload))).map(
        error => error.property,
    );

describe('настройка AI портала llmTemperature', () => {
    it('по умолчанию не задана: в пустом наборе и в ответе API — null', () => {
        expect(EMPTY_PORTAL_AI_SETTINGS.llmTemperature).toBeNull();
        expect(new PortalAiSettingsResponseDto(null).llmTemperature).toBeNull();
    });

    it('ответ API отдаёт ноль как ноль, а не как «не задано»', () => {
        expect(
            new PortalAiSettingsResponseDto({
                ...EMPTY_PORTAL_AI_SETTINGS,
                llmTemperature: 0,
            }).llmTemperature,
        ).toBe(0);
    });

    it('JSON настроек: число 0–2 читается, вне границ и мусор — как не задано', () => {
        for (const value of [0, 0.2, 1, 2]) {
            expect(
                parseAiSettingsJson({ llmTemperature: value }).llmTemperature,
            ).toBe(value);
        }
        for (const value of [-0.1, 2.01, '0.5', null, true, 'нет']) {
            expect(
                parseAiSettingsJson({ llmTemperature: value }).llmTemperature,
            ).toBeUndefined();
        }
        expect(toLlmTemperature(NaN)).toBeUndefined();
        expect(toLlmTemperature(Infinity)).toBeUndefined();
        expect(parseAiSettingsJson({}).llmTemperature).toBeUndefined();
    });

    it('запись — ключ в JSON `settings`, прочие ключи JSON целы; чтение отдаёт его обратно', async () => {
        const { repository, portalAiSettings } = makeRepository({
            speakerLabelsEnabled: true,
        });

        const saved = await repository.upsert(1, 'test.bitrix24.ru', {
            llmTemperature: 0.2,
        });

        expect(writtenSettings(portalAiSettings.upsert)).toEqual({
            speakerLabelsEnabled: true,
            llmTemperature: 0.2,
        });
        expect(saved.llmTemperature).toBe(0.2);
        expect(saved.speakerLabelsEnabled).toBe(true);
    });

    it('ноль хранится и читается как значение', async () => {
        const { repository, portalAiSettings } = makeRepository({});

        const saved = await repository.upsert(1, 'test.bitrix24.ru', {
            llmTemperature: 0,
        });

        expect(writtenSettings(portalAiSettings.upsert)).toEqual({
            llmTemperature: 0,
        });
        expect(saved.llmTemperature).toBe(0);
    });

    it('null — сброс: ключ убирается из JSON, чтение — null', async () => {
        const { repository, portalAiSettings } = makeRepository({
            llmTemperature: 0.7,
            complianceReviewEnabled: true,
        });

        const saved = await repository.upsert(1, 'test.bitrix24.ru', {
            llmTemperature: null,
        });

        expect(writtenSettings(portalAiSettings.upsert)).toEqual({
            complianceReviewEnabled: true,
        });
        expect(saved.llmTemperature).toBeNull();
    });

    it('поле не передано — JSON `settings` не трогается', async () => {
        const { repository, portalAiSettings } = makeRepository({
            llmTemperature: 0.7,
        });

        await repository.upsert(1, 'test.bitrix24.ru', { enabled: true });

        expect(writtenSettings(portalAiSettings.upsert)).toBeUndefined();
    });

    it('сервис: 0, 2 и null сохраняются; вне 0–2 и не число — 400 без записи', async () => {
        const { service, repository } = makeService();
        for (const value of [0, 1.3, 2, null]) {
            await expect(
                service.save(5, { llmTemperature: value }),
            ).resolves.toMatchObject({ llmTemperature: value });
        }
        expect(repository.upsert).toHaveBeenCalledTimes(4);

        repository.upsert.mockClear();
        for (const value of [-0.1, 2.5, NaN, Infinity]) {
            await expect(
                service.save(5, { llmTemperature: value }),
            ).rejects.toBeInstanceOf(BadRequestException);
        }
        expect(repository.upsert).not.toHaveBeenCalled();
    });

    it('DTO обновления: 0–2 и null годны, вне границ и строка — отказ по полю', async () => {
        for (const value of [0, 0.5, 2, null]) {
            expect(await errorFieldsOf({ llmTemperature: value })).toEqual([]);
        }
        expect(await errorFieldsOf({})).toEqual([]);
        for (const value of [-1, 2.1, '0.5']) {
            expect(await errorFieldsOf({ llmTemperature: value })).toEqual([
                'llmTemperature',
            ]);
        }
    });
});
