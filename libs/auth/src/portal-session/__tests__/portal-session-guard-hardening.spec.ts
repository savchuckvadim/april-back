import { ForbiddenException, Logger } from '@nestjs/common';
import { PORTAL_SESSION_VIEW_AS_WRITE_FORBIDDEN_MESSAGE } from '../portal-session.const';
import {
    CLIENT,
    DOMAIN,
    makeContext,
    makeGuard,
    makeViewAs,
    OWN_BODY,
    VIEW_AS_BODY,
} from './fixtures/portal-session-guard.fixture';

/**
 * Ужесточение guard'а перед enforce: «Смотреть как…» только на читающих
 * ручках и только со строковым domain в теле; поля тела не строкой и не
 * числом — несовпадение; значения из тела в журнале — очищенные.
 */
describe('PortalSessionGuard: ужесточение перед enforce', () => {
    let log: jest.SpyInstance;
    let warn: jest.SpyInstance;

    beforeEach(() => {
        log = jest
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined);
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    /** Строки предупреждений, записанные guard'ом. */
    const warnings = (): string[] =>
        (warn.mock.calls as unknown[][]).map(call => String(call[0]));

    describe('пишущая ручка (viewAs: false)', () => {
        it('enforce — суперпользователю с чужим requesterUserId 403 с понятным текстом, порт не спрашивается', async () => {
            const viewAs = makeViewAs(true);
            const { guard } = makeGuard('enforce', {
                viewAs,
                viewAsClosed: true,
            });
            const { ctx, request } = makeContext({
                authorization: 'Bearer t',
                body: VIEW_AS_BODY,
            });

            const error: unknown = await guard
                .canActivate(ctx)
                .catch((thrown: unknown) => thrown);
            expect(error).toBeInstanceOf(ForbiddenException);
            expect((error as ForbiddenException).message).toBe(
                PORTAL_SESSION_VIEW_AS_WRITE_FORBIDDEN_MESSAGE,
            );
            expect(viewAs.canViewAs).not.toHaveBeenCalled();
            expect(request.portalSessionViewAs).toBeUndefined();
        });

        it('report — пропуск с предупреждением, факта режима нет', async () => {
            const viewAs = makeViewAs(true);
            const { guard } = makeGuard('report', {
                viewAs,
                viewAsClosed: true,
            });
            const { ctx, request } = makeContext({
                authorization: 'Bearer t',
                body: VIEW_AS_BODY,
            });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
            expect(viewAs.canViewAs).not.toHaveBeenCalled();
            expect(request.user).toBeUndefined();
            expect(warnings()).toEqual([
                expect.stringContaining('requester_mismatch'),
            ]);
            expect(warnings()[0]).toContain('ручка без «Смотреть как…»');
        });

        it('от своего имени — проходит', async () => {
            const { guard } = makeGuard('enforce', {
                viewAs: makeViewAs(true),
                viewAsClosed: true,
            });
            const { ctx, request } = makeContext({
                authorization: 'Bearer t',
                body: OWN_BODY,
            });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
            expect(request.user).toEqual(CLIENT);
        });
    });

    describe('guard без Reflector — пометку не прочитать, «Смотреть как…» закрыт', () => {
        it('суперпользователь с чужим requesterUserId — 403, порт не спрашивается', async () => {
            const viewAs = makeViewAs(true);
            const { guard } = makeGuard('enforce', {
                viewAs,
                noReflector: true,
            });
            const { ctx, request } = makeContext({
                authorization: 'Bearer t',
                body: VIEW_AS_BODY,
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                PORTAL_SESSION_VIEW_AS_WRITE_FORBIDDEN_MESSAGE,
            );
            expect(viewAs.canViewAs).not.toHaveBeenCalled();
            expect(request.portalSessionViewAs).toBeUndefined();
        });

        it('от своего имени — проходит', async () => {
            const { guard } = makeGuard('enforce', {
                viewAs: makeViewAs(true),
                noReflector: true,
            });
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: OWN_BODY,
            });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
        });
    });

    describe('«Смотреть как…» только со строковым domain в теле', () => {
        it('тело без domain у суперпользователя — отказ, порт не спрашивается', async () => {
            const viewAs = makeViewAs(true);
            const { guard } = makeGuard('enforce', { viewAs });
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: { requesterUserId: '99' },
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                ForbiddenException,
            );
            expect(viewAs.canViewAs).not.toHaveBeenCalled();
        });

        it('ключ без домена при подключённом порте — отказ, порт не спрашивается', async () => {
            const viewAs = makeViewAs(true);
            const { guard } = makeGuard('enforce', {
                viewAs,
                verify: () => ({ ...CLIENT, domain: undefined }),
            });
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: { requesterUserId: '99' },
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                ForbiddenException,
            );
            expect(viewAs.canViewAs).not.toHaveBeenCalled();
        });

        it('requesterUserId не Bitrix-id — отказ без вопроса к порту', async () => {
            const viewAs = makeViewAs(true);
            const { guard } = makeGuard('enforce', { viewAs });
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: { ...OWN_BODY, requesterUserId: '99abc' },
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                ForbiddenException,
            );
            expect(viewAs.canViewAs).not.toHaveBeenCalled();
        });
    });

    describe('поле тела не строка и не число — несовпадение', () => {
        const NOT_SCALARS: [string, unknown][] = [
            ['объект', { id: '447' }],
            ['массив со своим id', ['447']],
            ['boolean true', true],
            ['boolean false', false],
        ];

        it.each(NOT_SCALARS)(
            'requesterUserId — %s: 403, даже с портом',
            async (_label, value) => {
                const viewAs = makeViewAs(true);
                const { guard } = makeGuard('enforce', { viewAs });
                const { ctx, request } = makeContext({
                    authorization: 'Bearer t',
                    body: { ...OWN_BODY, requesterUserId: value },
                });

                await expect(guard.canActivate(ctx)).rejects.toThrow(
                    'requesterUserId запроса не совпадает с пользователем сессии',
                );
                expect(viewAs.canViewAs).not.toHaveBeenCalled();
                expect(request.user).toBeUndefined();
            },
        );

        it.each(NOT_SCALARS)(
            'domain — %s: 403 (без порта — как в event-sales и konstructor)',
            async (_label, value) => {
                const { guard } = makeGuard('enforce');
                const { ctx } = makeContext({
                    authorization: 'Bearer t',
                    body: { ...OWN_BODY, domain: value },
                });

                await expect(guard.canActivate(ctx)).rejects.toThrow(
                    'Домен запроса не совпадает с доменом сессии',
                );
            },
        );

        it('report — предупреждение с причиной, без значения из тела', async () => {
            const { guard } = makeGuard('report');
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: { ...OWN_BODY, requesterUserId: { $ne: '' } },
            });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
            expect(warnings()).toEqual([
                expect.stringContaining(
                    'requester_mismatch — POST /api/ai-analytics/settings/save ' +
                        '(requesterUserId не строка и не число)',
                ),
            ]);
        });

        it('null — как отсутствие поля (как @IsOptional в DTO)', async () => {
            const { guard } = makeGuard('enforce');
            const { ctx, request } = makeContext({
                authorization: 'Bearer t',
                body: { domain: null, requesterUserId: null },
            });

            await expect(guard.canActivate(ctx)).resolves.toBe(true);
            expect(request.user).toEqual(CLIENT);
        });
    });

    describe('значения из тела в журнале — очищенные', () => {
        it.each([
            ['перевод строки', '99\nportal-session: подделка'],
            ['длиннее 32 цифр', '9'.repeat(33)],
            ['буквы', 'abc'],
        ])(
            'requesterUserId с «%s» — пишется как «некорректное значение»',
            async (_label, requesterUserId) => {
                const { guard } = makeGuard('report');
                const { ctx } = makeContext({
                    authorization: 'Bearer t',
                    body: { ...OWN_BODY, requesterUserId },
                });

                await guard.canActivate(ctx);
                const [line] = warnings();
                expect(line).toContain('(некорректное значение ≠ 447)');
                expect(line).not.toMatch(/[\r\n]/);
                expect(line).not.toContain('подделка');
            },
        );

        it('32 цифры — пишутся как есть', async () => {
            const id = '9'.repeat(32);
            const { guard } = makeGuard('report');
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: { ...OWN_BODY, requesterUserId: id },
            });

            await guard.canActivate(ctx);
            expect(warnings()[0]).toContain(`(${id} ≠ 447)`);
        });

        it('чужой домен с переводом строки — «некорректное значение», одной строкой', async () => {
            const { guard } = makeGuard('report');
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: { ...OWN_BODY, domain: 'evil.ru\r\nportal-session: x' },
            });

            await guard.canActivate(ctx);
            const [line] = warnings();
            expect(line).toContain(
                `domain_mismatch — POST /api/ai-analytics/settings/save ` +
                    `(некорректное значение ≠ ${DOMAIN})`,
            );
            expect(line).not.toMatch(/[\r\n]/);
        });

        /** Имя хоста из меток по 63 знака нужной общей длины. */
        const hostOfLength = (length: number): string => {
            const head = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.`;
            return head + 'd'.repeat(length - head.length);
        };

        it.each([
            ['253 знака — пишется как есть', 253, true],
            [
                '254 знака — «некорректное значение», хотя метки по форме верные',
                254,
                false,
            ],
            ['10 000 знаков — «некорректное значение»', 10_000, false],
        ])('чужой домен: %s', async (_label, length, kept) => {
            const domain =
                length > 300 ? 'a'.repeat(length) : hostOfLength(length);
            expect(domain).toHaveLength(length);
            const { guard } = makeGuard('report');
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: { ...OWN_BODY, domain },
            });

            await guard.canActivate(ctx);
            const [line] = warnings();
            expect(line).toContain(
                kept
                    ? `(${domain} ≠ ${DOMAIN})`
                    : `(некорректное значение ≠ ${DOMAIN})`,
            );
        });

        it('ошибка порта с переводом строки — предупреждение одной строкой', async () => {
            const { guard } = makeGuard('enforce', {
                viewAs: makeViewAs(new Error('line1\nline2')),
            });
            const { ctx } = makeContext({
                authorization: 'Bearer t',
                body: VIEW_AS_BODY,
            });

            await expect(guard.canActivate(ctx)).rejects.toThrow(
                ForbiddenException,
            );
            const [line] = warnings();
            expect(line).toContain('line1 line2');
            expect(line).not.toMatch(/[\r\n]/);
            expect(log).not.toHaveBeenCalled();
        });
    });
});
