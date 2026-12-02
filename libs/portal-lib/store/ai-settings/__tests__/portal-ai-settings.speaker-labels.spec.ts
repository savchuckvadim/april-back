import type { Prisma } from 'generated/prisma';
import { PortalAiSettingsResponseDto } from '../dto/portal-ai-settings.dto';
import { parseAiSettingsJson } from '../portal-ai-settings.json.util';
import { PortalAiSettingsPrismaRepository } from '../portal-ai-settings.prisma.repository';
import { EMPTY_PORTAL_AI_SETTINGS } from '../portal-ai-settings.types';

/**
 * Настройка «разметка говорящих» (speakerLabelsEnabled): живёт в JSON-колонке
 * `settings`, поэтому добавлена без миграции. Не задана — null.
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

describe('настройка AI портала speakerLabelsEnabled', () => {
    it('по умолчанию не задана: в пустом наборе и в ответе API — null', () => {
        expect(EMPTY_PORTAL_AI_SETTINGS.speakerLabelsEnabled).toBeNull();
        expect(
            new PortalAiSettingsResponseDto(null).speakerLabelsEnabled,
        ).toBeNull();
    });

    it('JSON настроек: булево читается, мусор — как не задано', () => {
        expect(
            parseAiSettingsJson({ speakerLabelsEnabled: true })
                .speakerLabelsEnabled,
        ).toBe(true);
        expect(
            parseAiSettingsJson({ speakerLabelsEnabled: false })
                .speakerLabelsEnabled,
        ).toBe(false);
        expect(
            parseAiSettingsJson({ speakerLabelsEnabled: 'да' })
                .speakerLabelsEnabled,
        ).toBeUndefined();
        expect(parseAiSettingsJson({}).speakerLabelsEnabled).toBeUndefined();
    });

    it('запись — ключ в JSON `settings`, прочие ключи JSON целы; чтение отдаёт его обратно', async () => {
        const { repository, portalAiSettings } = makeRepository({
            ownOrgNames: ['Апрель'],
        });

        const saved = await repository.upsert(1, 'test.bitrix24.ru', {
            speakerLabelsEnabled: true,
        });

        expect(writtenSettings(portalAiSettings.upsert)).toEqual({
            ownOrgNames: ['Апрель'],
            speakerLabelsEnabled: true,
        });
        expect(saved.speakerLabelsEnabled).toBe(true);
        expect(saved.ownOrgNames).toEqual(['Апрель']);
    });

    it('null — сброс: ключ убирается из JSON, чтение — null', async () => {
        const { repository, portalAiSettings } = makeRepository({
            speakerLabelsEnabled: true,
            complianceReviewEnabled: true,
        });

        const saved = await repository.upsert(1, 'test.bitrix24.ru', {
            speakerLabelsEnabled: null,
        });

        expect(writtenSettings(portalAiSettings.upsert)).toEqual({
            complianceReviewEnabled: true,
        });
        expect(saved.speakerLabelsEnabled).toBeNull();
    });

    it('поле не передано — JSON `settings` не трогается', async () => {
        const { repository, portalAiSettings } = makeRepository({
            speakerLabelsEnabled: true,
        });

        await repository.upsert(1, 'test.bitrix24.ru', { enabled: true });

        expect(writtenSettings(portalAiSettings.upsert)).toBeUndefined();
    });
});
