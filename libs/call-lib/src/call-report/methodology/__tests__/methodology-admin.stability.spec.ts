import { MethodologyAdminService } from '../methodology-admin.service';
import type { MethodologyRow } from '../methodology.repository';

const point = (code: string, over: Record<string, unknown> = {}) => ({
    code,
    title: `Пункт ${code}`,
    types: ['presentation'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

const APPLICABLE = {
    onlyWhenDone: ['cold.agreed'],
    requiredWhenDone: ['cold.agreed'],
};

/** Своя методика с полями устойчивости выводов (04.12.2026). */
const CONFIG = {
    code: 'stability-own',
    title: 'Устойчивые выводы',
    version: '1.0.0',
    types: ['presentation'],
    passVotes: 3,
    checkpoints: [
        point('deal.decision', { excludedBy: ['deal.err.feedback'] }),
        point('deal.err.feedback', { kind: 'error' }),
        point('cold.agreed', { subject: 'client' }),
        point('cold.system', { applicable: APPLICABLE }),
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
                id: 'stability-uuid',
                code: input.code as string,
                title: input.title as string,
                version: input.version as string,
                scope: input.scope as MethodologyRow['scope'],
                portalDomain: input.portalDomain as string | null,
                // Как в таблице: JSON без классов и undefined.
                config: JSON.parse(JSON.stringify(input.config)) as unknown,
                isActive: input.isActive as boolean,
                updatedBy: input.updatedBy as string | null,
                updatedAt: new Date('2026-12-04T10:00:00.000Z'),
            };
            saved.splice(0, saved.length, stored);
            return Promise.resolve(stored);
        }),
    };
    const service = new MethodologyAdminService(
        repository as never,
        { invalidate: jest.fn() } as never,
    );
    return { service };
};

/**
 * Редактор методик (validate, PUT item, detail) и поля устойчивости:
 * сохранение не теряет `excludedBy`, `applicable` и `passVotes`, карточка
 * отдаёт их форме обратно.
 */
describe('MethodologyAdminService: поля устойчивости выводов', () => {
    it('сохранение пишет excludedBy, applicable и passVotes; карточка отдаёт их же', async () => {
        const { service } = makeService();
        const detail = await service.save({
            id: null,
            scope: 'portal',
            portalDomain: 'gsr.bitrix24.ru',
            isActive: true,
            config: CONFIG,
            updatedBy: 'vadim',
        });
        expect(detail.errors).toEqual([]);
        expect(detail.config.checkpoints[0].excludedBy).toEqual([
            'deal.err.feedback',
        ]);
        expect(detail.config.checkpoints[3].applicable).toEqual(APPLICABLE);
        expect(detail.config.passVotes).toBe(3);
        expect((await service.detail(detail.id, null)).config).toEqual(
            detail.config,
        );
    });

    it('проверка конфига (validate) принимает поля и копит ошибки ссылок', () => {
        const { service } = makeService();
        expect(service.validate(CONFIG)).toMatchObject({
            ok: true,
            errors: [],
        });
        const broken = {
            ...CONFIG,
            checkpoints: CONFIG.checkpoints.map(item =>
                item.code === 'deal.decision'
                    ? { ...item, excludedBy: ['cold.agreed'] }
                    : item,
            ),
        };
        expect(service.validate(broken)).toMatchObject({
            ok: false,
            errors: [
                'checkpoints[0].excludedBy[0]: «cold.agreed» — не пункт-ошибка; исключает только ошибка (kind: error)',
            ],
        });
    });
});
