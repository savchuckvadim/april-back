import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MethodologySaveDto } from '../dto/methodology-editor.dto';
import { MethodologyAdminService } from '../methodology-admin.service';
import type { MethodologyRow } from '../methodology.repository';
import { parseMethodology } from '../methodology.validator';

/** Пункт презентации с заданными полями (сырой конфиг). */
const point = (
    code: string,
    over: Record<string, unknown> = {},
): Record<string, unknown> => ({
    code,
    title: `Пункт ${code}`,
    types: ['presentation'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

const CONFIRM = [
    { op: 'is', field: 'nextStepSet', value: true },
    { op: 'is', field: 'nextStepKind', value: 'presentation' },
    { op: 'is', field: 'nextStepHasWhen', value: true },
];

const BASE: Record<string, unknown>[] = [
    point('pres.demo_agreed'),
    point('pres.err.price', { kind: 'error' }),
    point('pres.rule', {
        evidence: 'fact',
        rule: [{ op: 'checkpoint_done', checkpoint: 'pres.demo_agreed' }],
    }),
];

/** Конфиг, где пункт `target` получает поля `over`. */
const config = (
    over: Record<string, unknown>,
    target = 'pres.demo_agreed',
): Record<string, unknown> => ({
    code: 'facts-test',
    title: 'Сверка с фактами',
    version: '1.0.0',
    types: ['presentation'],
    checkpoints: BASE.map(item =>
        item.code === target ? { ...item, ...over } : item,
    ),
});

const errorsOf = (over: Record<string, unknown>, target?: string): string[] => {
    const result = parseMethodology(config(over, target));
    return result.ok ? [] : result.errors;
};

const P = 'checkpoints[0].facts';

/**
 * Поле `facts` пункта (07.12.2026): сверка вердикта модели с фактами
 * разбора. Проверка конфига и путь поля через редактор методик.
 */
describe('валидатор: facts', () => {
    it('годные confirm и deny — в конфиге без потерь; лишние поля отбрасываются', () => {
        const parsed = parseMethodology(
            config({
                facts: {
                    confirm: CONFIRM,
                    deny: [{ op: 'is', field: 'nextStepSet', value: false }],
                    extra: 1,
                },
            }),
        );
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.value.checkpoints[0].facts).toEqual({
            confirm: CONFIRM,
            deny: [{ op: 'is', field: 'nextStepSet', value: false }],
        });
    });

    it('без поля или null — ключа facts нет', () => {
        for (const facts of [undefined, null]) {
            const parsed = parseMethodology(config({ facts }));
            expect(parsed.ok).toBe(true);
            if (parsed.ok) {
                expect('facts' in parsed.value.checkpoints[0]).toBe(false);
            }
        }
    });

    it('пустой объект и не объект — ошибка', () => {
        expect(errorsOf({ facts: {} })).toEqual([
            `${P}: нужен хотя бы один список — confirm (по фактам пункт выполнен) или deny (по фактам не выполнен)`,
        ]);
        expect(errorsOf({ facts: [CONFIRM] })).toEqual([
            `${P}: нужен объект условий { confirm, deny }`,
        ]);
    });

    it('пустой список и больше 5 условий — ошибка', () => {
        const message = `${P}.confirm: нужен список условий по фактам — от 1 до 5`;
        expect(errorsOf({ facts: { confirm: [] } })).toEqual([message]);
        const six = Array.from({ length: 6 }, () => CONFIRM[0]);
        expect(errorsOf({ facts: { confirm: six } })).toEqual([message]);
        const five = Array.from({ length: 5 }, () => CONFIRM[0]);
        expect(errorsOf({ facts: { confirm: five } })).toEqual([]);
    });

    it.each([
        'checkpoint_done',
        'checkpoint_missed',
        'above_norm',
        'within_norm',
    ])('операция %s в facts — ошибка', op => {
        expect(
            errorsOf({
                facts: {
                    deny: [
                        {
                            op,
                            field: 'talkRatioPct',
                            checkpoint: 'pres.err.price',
                        },
                    ],
                },
            }),
        ).toEqual([
            `${P}.deny[0].op: «${op}» — в facts только условия по фактам разбора, без статусов других пунктов и норм типа звонка`,
        ]);
    });

    it('неизвестный факт и неизвестная операция — ошибки условия с путём', () => {
        expect(
            errorsOf({
                facts: {
                    confirm: [
                        { op: 'is', field: 'nextStepWhen', value: true },
                        { op: 'like', field: 'nextStepKind' },
                    ],
                },
            }),
        ).toEqual([
            `${P}.confirm[0].field: неизвестный факт «nextStepWhen»`,
            `${P}.confirm[1].op: неизвестная операция «like»`,
        ]);
    });

    it('у пункта с правилом — ошибка', () => {
        expect(errorsOf({ facts: { confirm: CONFIRM } }, 'pres.rule')).toEqual([
            'checkpoints[2].facts: пункт с правилом считается кодом — сверка с фактами только у пункта, который оценивает модель',
        ]);
    });

    it('у пункта-ошибки — ошибка', () => {
        expect(
            errorsOf({ facts: { deny: CONFIRM } }, 'pres.err.price'),
        ).toEqual([
            'checkpoints[1].facts: у пункта-ошибки сверки с фактами нет — только у пункта-проверки',
        ]);
    });
});

const makeService = () => {
    const saved: MethodologyRow[] = [];
    const repository = {
        findById: jest.fn((id: string) =>
            Promise.resolve(saved.find(item => item.id === id) ?? null),
        ),
        upsert: jest.fn((input: Record<string, unknown>) => {
            const stored: MethodologyRow = {
                id: 'facts-uuid',
                code: input.code as string,
                title: input.title as string,
                version: input.version as string,
                scope: input.scope as MethodologyRow['scope'],
                portalDomain: input.portalDomain as string | null,
                // Как в таблице: JSON без классов и undefined.
                config: JSON.parse(JSON.stringify(input.config)) as unknown,
                isActive: input.isActive as boolean,
                updatedBy: input.updatedBy as string | null,
                updatedAt: new Date('2026-12-07T10:00:00.000Z'),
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

describe('facts: путь через редактор методик', () => {
    const CONFIG = config({ facts: { confirm: CONFIRM } });

    it('DTO сохранения с whitelist не теряет вложенное поле facts', async () => {
        const dto = plainToInstance(MethodologySaveDto, {
            id: null,
            scope: 'portal',
            portalDomain: 'garant.bitrix24.ru',
            isActive: true,
            config: CONFIG,
        });
        expect(await validate(dto, { whitelist: true })).toEqual([]);
        const checkpoints = dto.config.checkpoints as Record<string, unknown>[];
        expect(checkpoints[0].facts).toEqual({ confirm: CONFIRM });
    });

    it('сохранение пишет facts, карточка из базы отдаёт его же', async () => {
        const { service } = makeService();
        const detail = await service.save({
            id: null,
            scope: 'portal',
            portalDomain: 'garant.bitrix24.ru',
            isActive: true,
            config: CONFIG,
            updatedBy: 'vadim',
        });
        expect(detail.errors).toEqual([]);
        expect(detail.config.checkpoints[0].facts).toEqual({
            confirm: CONFIRM,
        });
        expect((await service.detail(detail.id, null)).config).toEqual(
            detail.config,
        );
    });
});
