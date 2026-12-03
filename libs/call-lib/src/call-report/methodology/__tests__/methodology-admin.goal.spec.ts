import { ConflictException } from '@nestjs/common';
import { MethodologyAdminService } from '../methodology-admin.service';
import type { MethodologyRow } from '../methodology.repository';

/** Своя методика с полями блока цели (03.12.2026). */
const CONFIG = {
    code: 'goal-own',
    title: 'Разбор от цели',
    version: '1.0.0',
    types: ['presentation'],
    checkpoints: [
        {
            code: 'pres.needs',
            title: 'Выяснил задачи',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
            group: 'needs',
            fail: 'Не выяснил задачи',
        },
        {
            code: 'pres.demo',
            title: 'Назначил демонстрацию',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
            group: 'demo',
        },
    ],
    groupTitles: { needs: 'Потребности', demo: 'Демонстрация' },
    goals: [
        {
            types: ['presentation'],
            title: 'Цель презентации',
            levels: [
                { code: 'min', title: 'Цель-минимум', checkpoint: 'pres.demo' },
            ],
            causes: [{ criterion: 'pres.demo', checkpoints: ['pres.needs'] }],
        },
    ],
};

const makeService = () => {
    const saved: MethodologyRow[] = [];
    const repository = {
        findById: jest.fn((id: string) =>
            Promise.resolve(saved.find(item => item.id === id) ?? null),
        ),
        upsert: jest.fn((input: Record<string, unknown>) => {
            const stored: MethodologyRow = {
                id: 'goal-uuid',
                code: input.code as string,
                title: input.title as string,
                version: input.version as string,
                scope: input.scope as MethodologyRow['scope'],
                portalDomain: input.portalDomain as string | null,
                // Как в таблице: JSON без классов и undefined.
                config: JSON.parse(JSON.stringify(input.config)) as unknown,
                isActive: input.isActive as boolean,
                updatedBy: input.updatedBy as string | null,
                updatedAt: new Date('2026-12-03T10:00:00.000Z'),
            };
            saved.splice(0, saved.length, stored);
            return Promise.resolve(stored);
        }),
    };
    const service = new MethodologyAdminService(
        repository as never,
        { invalidate: jest.fn() } as never,
    );
    return { service, repository };
};

const save = (service: MethodologyAdminService, config: unknown) =>
    service.save({
        id: null,
        scope: 'portal',
        portalDomain: 'gsr.bitrix24.ru',
        isActive: true,
        config,
        updatedBy: 'vadim',
    });

/**
 * Редактор методик (PUT item) и поля блока цели: сохранение не теряет
 * `fail`, `groupTitles` и `goals`, карточка отдаёт их форме обратно.
 */
describe('MethodologyAdminService: поля блока цели', () => {
    it('сохранение пишет fail, groupTitles и goals; карточка отдаёт их же', async () => {
        const { service } = makeService();
        const detail = await save(service, CONFIG);
        expect(detail.errors).toEqual([]);
        expect(detail.config.checkpoints[0].fail).toBe('Не выяснил задачи');
        expect(detail.config.groupTitles).toEqual(CONFIG.groupTitles);
        expect(detail.config.goals).toEqual(CONFIG.goals);

        // Повторное сохранение карточки как есть — поля на месте.
        const again = await service.save({
            id: detail.id,
            scope: 'portal',
            portalDomain: 'gsr.bitrix24.ru',
            isActive: true,
            config: detail.config,
            updatedBy: 'vadim',
        });
        expect(again.config).toEqual(detail.config);
        expect((await service.detail(detail.id, null)).config).toEqual(
            detail.config,
        );
    });

    it('ошибка в цели — 409 с текстом валидатора, строка не пишется', async () => {
        const { service, repository } = makeService();
        const rejected = save(service, {
            ...CONFIG,
            goals: [{ ...CONFIG.goals[0], title: '' }],
        });
        await expect(rejected).rejects.toBeInstanceOf(ConflictException);
        await rejected.catch((error: ConflictException) => {
            expect(error.getResponse()).toMatchObject({
                errors: ['goals[0].title: заголовок цели — от 1 до 80 знаков'],
            });
        });
        expect(repository.upsert).not.toHaveBeenCalled();
    });

    it('проверка конфига (validate) принимает конфиг с целями', () => {
        const { service } = makeService();
        expect(service.validate(CONFIG)).toMatchObject({
            ok: true,
            errors: [],
        });
    });
});
