import { Logger } from '@nestjs/common';
import type { ResolvedMethodology } from '@lib/call-lib';
import { LlmUnavailableError } from '@lib/llm-gateway';
import { CallFocusAnalysisService } from '../services/call-focus-analysis.service';
import { noLongCall } from './call-long-input.fake';
import {
    groupAnswer,
    groupedResolved,
    schemaCodes,
} from './methodology-groups.fixture';

const DOMAIN = 'new.bitrix24.ru';
const USAGE = { promptTokens: 9000, completionTokens: 400, totalTokens: 9400 };

/** Ответ модели: по схеме методики — ответ группы, иначе пустой фокус. */
type Fail = (schema: unknown) => Error | null;

function makeService(options?: {
    fail?: Fail;
    registry?: ResolvedMethodology | null;
}) {
    const llm = {
        structuredCompletionWithUsage: jest.fn(
            (
                _system: string,
                _user: string,
                schemaName: string,
                schema: unknown,
            ): Promise<unknown> => {
                if (schemaName !== 'call_focus_methodology') {
                    return Promise.resolve({
                        result:
                            schemaName === 'call_focus_synthesis'
                                ? { summary: 'Итог', score: 8 }
                                : { sections: [] },
                        usage: USAGE,
                        model: 'bitrix/bitrixgpt-5.5',
                        provider: 'vibecode',
                    });
                }
                const error = options?.fail?.(schema) ?? null;
                if (error) return Promise.reject(error);
                return Promise.resolve({
                    result: groupAnswer(schema),
                    usage: USAGE,
                    model: 'bitrix/bitrixgpt-5.5',
                    provider: 'vibecode',
                });
            },
        ),
        reportExhausted: jest.fn().mockResolvedValue(undefined),
    };
    const materials = {
        collect: jest.fn((_domain: string, requests: { kind: string }[]) =>
            Promise.resolve(
                requests.map(request => ({
                    kind: request.kind,
                    text: '',
                    chars: 0,
                    truncated: false,
                })),
            ),
        ),
    };
    const service = new CallFocusAnalysisService(
        llm as never,
        materials as never,
        { resolve: jest.fn().mockResolvedValue({ types: {} }) } as never,
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ withCheckPresentation: false }),
        } as never,
        {
            resolve: jest
                .fn()
                .mockResolvedValue({ presentationStrictness: 'strict' }),
        } as never,
        {
            resolve: jest.fn().mockResolvedValue(options?.registry ?? null),
        } as never,
        noLongCall() as never,
    );
    /** Вызовы прохода методики: коды пунктов и отложена ли тревога. */
    const methodologyCalls = () =>
        (llm.structuredCompletionWithUsage.mock.calls as unknown[][])
            .filter(call => call[2] === 'call_focus_methodology')
            .map(call => ({
                codes: schemaCodes(call[3]),
                defer: (call[5] as { deferExhaustedAlert?: boolean })
                    .deferExhaustedAlert,
            }));
    return { service, llm, methodologyCalls };
}

/** Сбой запроса группы demo (по её пункту в схеме). */
const failDemo =
    (error: Error): Fail =>
    schema =>
        schemaCodes(schema).includes('pres.demo_swap') ? error : null;

/**
 * Режим групп прохода «методика» в сервисе разбора: проверка черновика
 * (runMethodologyPass) и штатный разбор (runWithOutcome).
 */
describe('CallFocusAnalysisService: проход методики по группам', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('проверка черновика: запрос на группу и спирали, ответ склеен, токены суммированы', async () => {
        const { service, methodologyCalls } = makeService();

        const outcome = await service.runMethodologyPass(
            DOMAIN,
            '[01:00] Менеджер: итак',
            'presentation',
            groupedResolved(),
        );

        expect(methodologyCalls()).toEqual([
            {
                codes: ['pres.needs', 'pres.client_wants'],
                defer: false,
            },
            { codes: ['pres.demo_swap', 'pres.step'], defer: false },
            { codes: ['pres.price'], defer: false },
            { codes: [], defer: false },
        ]);
        expect(outcome?.tokens).toBe(4 * 9400);
        expect(outcome?.model).toBe('bitrix/bitrixgpt-5.5');
        const result = outcome?.result as {
            checkpoints: { code: string }[];
            spirals: unknown[] | null;
            groupsUnchecked?: string[];
        };
        expect(result.checkpoints.map(item => item.code)).toEqual([
            'pres.needs',
            'pres.demo_swap',
            'pres.client_wants',
            'pres.price',
            'pres.step',
        ]);
        expect(result.spirals).toHaveLength(1);
        expect(result.groupsUnchecked).toBeUndefined();
    });

    it('проверка черновика: группа сорвалась — проход не падает, группа в списке непроверенных', async () => {
        const { service, llm } = makeService({
            fail: failDemo(new Error('таймаут')),
        });

        const outcome = await service.runMethodologyPass(
            DOMAIN,
            'текст',
            'presentation',
            groupedResolved(),
        );

        expect(
            (outcome?.result as { groupsUnchecked?: string[] }).groupsUnchecked,
        ).toEqual(['demo']);
        expect(outcome?.tokens).toBe(3 * 9400);
        expect(llm.reportExhausted).not.toHaveBeenCalled();
    });

    it('штатный разбор: итог методики с непроверенной группой, ошибками и расходом по каждому запросу', async () => {
        const unavailable = new LlmUnavailableError('никто не ответил', [
            { provider: 'vibecode', transient: true },
        ]);
        const { service, llm, methodologyCalls } = makeService({
            registry: groupedResolved(),
            fail: failDemo(unavailable),
        });

        const dto = await service.run(DOMAIN, 'текст', 'presentation');

        // Первая попытка — тревога отложена у всех запросов групп.
        expect(methodologyCalls().every(call => call.defer)).toBe(true);
        // Группа сорвалась, а проход удался — отложенная тревога уходит сразу.
        expect(llm.reportExhausted).toHaveBeenCalledTimes(1);
        expect(dto?.incompleteParts).toEqual([]);
        expect(dto?.methodology?.groupsUnchecked).toEqual(['demo']);
        const byCode = new Map(
            (dto?.methodology?.checkpoints ?? []).map(item => [
                item.code,
                item,
            ]),
        );
        expect(byCode.get('pres.demo_swap')).toMatchObject({
            kind: 'error',
            status: 'not_applicable',
        });
        expect(byCode.get('pres.client_wants')).toMatchObject({
            subject: 'client',
            status: 'done',
        });
        // Ошибки проверены ноль: их группа не проверена.
        expect(dto?.methodology?.errorsFound).toBe(0);
        expect(dto?.methodology?.errorsChecked).toBe(0);
        // Четыре фокуса, синтез и три удавшихся запроса методики.
        expect(dto?.usage?.calls).toBe(8);
        expect(dto?.usage?.byProvider).toEqual([
            { provider: 'vibecode', tokens: 8 * 9400, calls: 8 },
        ]);
    });

    it('штатный разбор: сорвались все запросы групп — проход методики считается несобравшимся', async () => {
        const { service } = makeService({
            registry: groupedResolved(),
            fail: () => new Error('модель недоступна'),
        });

        const dto = await service.run(DOMAIN, 'текст', 'presentation');

        expect(dto?.incompleteParts).toEqual(['methodology']);
        expect(dto?.methodology?.groupsUnchecked).toBeUndefined();
    });
});
