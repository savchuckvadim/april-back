import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Prisma } from 'generated/prisma';
import {
    PortalAiSettingsResponseDto,
    UpdatePortalAiSettingsDto,
} from '../dto/portal-ai-settings.dto';
import { parseAiSettingsJson } from '../portal-ai-settings.json.util';
import { PortalAiSettingsPrismaRepository } from '../portal-ai-settings.prisma.repository';
import { PortalAiSettingsService } from '../portal-ai-settings.service';
import {
    EMPTY_PORTAL_AI_SETTINGS,
    type PortalAiSettingsRecord,
    type PortalAiSettingsUpdate,
} from '../portal-ai-settings.types';
import { PORTAL_ANALYSIS_RULE_CODES } from '../portal-analysis-rules.types';

/**
 * Настройка «правила разбора портала» (analysisRules, 02.12.2026): живёт в
 * JSON-колонке `settings` без миграции. Не задана — null: правил нет, задание
 * модели и разбор прежние.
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
        upsert: jest.fn((_portalId: number, _domain: string, update: object) =>
            Promise.resolve({
                ...EMPTY_PORTAL_AI_SETTINGS,
                ...update,
            } as PortalAiSettingsRecord),
        ),
    };
    const service = new PortalAiSettingsService(
        repository as never,
        {
            findById: jest.fn().mockResolvedValue({
                id: 5,
                domain: 'garantservisvoronezh.bitrix24.ru',
            }),
        } as never,
    );
    return { service, repository };
}

/** Поля с ошибками валидации тела PUT настроек. */
const errorFieldsOf = async (payload: Record<string, unknown>) =>
    (await validate(plainToInstance(UpdatePortalAiSettingsDto, payload))).map(
        error => error.property,
    );

describe('настройка AI портала analysisRules (правила разбора)', () => {
    it('по умолчанию не задана: в пустом наборе и в ответе API — null', () => {
        expect(PORTAL_ANALYSIS_RULE_CODES).toEqual([
            'cold_demo',
            'connection_lost',
            'agreed_step',
            'cold_single',
            'no_question_norm',
            'client_story',
        ]);
        expect(EMPTY_PORTAL_AI_SETTINGS.analysisRules).toBeNull();
        expect(new PortalAiSettingsResponseDto(null).analysisRules).toBeNull();
        expect(
            new PortalAiSettingsResponseDto({
                ...EMPTY_PORTAL_AI_SETTINGS,
                analysisRules: ['cold_demo'],
            }).analysisRules,
        ).toEqual(['cold_demo']);
    });

    it('JSON настроек: известные коды без повторов; мусор и пусто — как не задано', () => {
        expect(
            parseAiSettingsJson({
                analysisRules: ['cold_demo', 'cold_demo', 'нет-такого'],
            }).analysisRules,
        ).toEqual(['cold_demo']);
        for (const value of [[], ['нет-такого'], 'cold_demo', null, 5, {}]) {
            expect(
                parseAiSettingsJson({ analysisRules: value }).analysisRules,
            ).toBeUndefined();
        }
        expect(parseAiSettingsJson({}).analysisRules).toBeUndefined();
    });

    it('запись — ключ в JSON `settings`, прочие ключи целы; чтение отдаёт его обратно', async () => {
        const { repository, portalAiSettings } = makeRepository({
            speakerLabelsEnabled: true,
            presentationStrictness: 'normal',
        });

        const saved = await repository.upsert(5, 'gsv.bitrix24.ru', {
            analysisRules: ['cold_demo'],
        });

        expect(writtenSettings(portalAiSettings.upsert)).toEqual({
            speakerLabelsEnabled: true,
            presentationStrictness: 'normal',
            analysisRules: ['cold_demo'],
        });
        expect(saved.analysisRules).toEqual(['cold_demo']);
        expect(saved.speakerLabelsEnabled).toBe(true);
    });

    it.each([null, []])(
        'сброс (%j): ключ убирается из JSON, чтение — null',
        async value => {
            const { repository, portalAiSettings } = makeRepository({
                analysisRules: ['cold_demo'],
                complianceReviewEnabled: true,
            });

            const saved = await repository.upsert(5, 'gsv.bitrix24.ru', {
                analysisRules: value as PortalAiSettingsUpdate['analysisRules'],
            });

            expect(writtenSettings(portalAiSettings.upsert)).toEqual({
                complianceReviewEnabled: true,
            });
            expect(saved.analysisRules).toBeNull();
        },
    );

    it('поле не передано — JSON `settings` не трогается; правка другого JSON-поля ключ не добавляет', async () => {
        const untouched = makeRepository({ analysisRules: ['cold_demo'] });
        await untouched.repository.upsert(5, 'gsv.bitrix24.ru', {
            enabled: true,
        });
        expect(
            writtenSettings(untouched.portalAiSettings.upsert),
        ).toBeUndefined();

        const other = makeRepository({ revisorEnabled: true });
        await other.repository.upsert(5, 'gsv.bitrix24.ru', {
            llmTemperature: 0,
        });
        expect(writtenSettings(other.portalAiSettings.upsert)).toEqual({
            revisorEnabled: true,
            llmTemperature: 0,
        });
    });

    it('сервис: известный код, пусто и null сохраняются; незнакомый код — 400 без записи', async () => {
        const { service, repository } = makeService();
        for (const value of [['cold_demo'], [], null]) {
            await expect(
                service.save(5, {
                    analysisRules:
                        value as PortalAiSettingsUpdate['analysisRules'],
                }),
            ).resolves.toMatchObject({ analysisRules: value });
        }
        expect(repository.upsert).toHaveBeenCalledTimes(3);

        repository.upsert.mockClear();
        await expect(
            service.save(5, {
                analysisRules: [
                    'cold_demo',
                    'pres_visual',
                ] as unknown as PortalAiSettingsUpdate['analysisRules'],
            }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(repository.upsert).not.toHaveBeenCalled();
    });

    it('DTO обновления: коды перечня, пусто и null годны; незнакомый код и не список — отказ по полю', async () => {
        for (const value of [['cold_demo'], [], null]) {
            expect(await errorFieldsOf({ analysisRules: value })).toEqual([]);
        }
        expect(await errorFieldsOf({})).toEqual([]);
        for (const value of [['pres_visual'], 'cold_demo', [1]]) {
            expect(await errorFieldsOf({ analysisRules: value })).toEqual([
                'analysisRules',
            ]);
        }
    });
});
