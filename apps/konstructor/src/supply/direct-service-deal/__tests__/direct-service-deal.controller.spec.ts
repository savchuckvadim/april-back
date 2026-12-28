import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import request from 'supertest';
import type { App } from 'supertest/types';
import {
    type AuthJwtPayload,
    AuthTokenService,
    PortalSessionGuard,
    Role,
} from '@lib/auth';
import { AUTH_OPTIONS } from '@lib/auth/config/auth.constants';
import { PORTAL_SESSION_VIEW_AS_KEY } from '@lib/auth/portal-session/portal-session.const';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { DirectServiceDealController } from '../controllers/direct-service-deal.controller';
import { DirectServiceDealDto } from '../dto/direct-service-deal.dto';
import { DirectServiceDealUseCase } from '../use-cases/direct-service-deal.use-case';
import { DOMAIN, makeDto, OPERATION_ID } from './handover.fixtures';

const session = (domain: string, userId: string): AuthJwtPayload => ({
    sub: `portal:${domain}:${userId}`,
    login: `${userId}@${domain}`,
    role: Role.CLIENT,
    domain,
    bitrixUserId: userId,
    isAdmin: false,
});

const SESSIONS: Record<string, AuthJwtPayload> = {
    'own-portal': session(DOMAIN, '447'),
    'other-portal': session('april-garant.bitrix24.ru', '9'),
};

const verify = (token: string): AuthJwtPayload => {
    const found = SESSIONS[token];
    if (!found) throw new Error('invalid');
    return found;
};

/**
 * Передача пишет в Битрикс от лица сервера, поэтому сессия портала
 * проверяется всегда, даже когда на окружении guard только пишет в лог.
 */
describe('supply/direct-service-deal', () => {
    const useCase = { prepare: jest.fn(), execute: jest.fn() };
    let app: INestApplication;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            controllers: [DirectServiceDealController],
            providers: [
                PortalSessionGuard,
                { provide: DirectServiceDealUseCase, useValue: useCase },
                { provide: AuthTokenService, useValue: { verify } },
                {
                    provide: AUTH_OPTIONS,
                    useValue: {
                        enabled: false,
                        portalSession: { guardMode: 'report' },
                    },
                },
            ],
        }).compile();
        app = moduleRef.createNestApplication();
        app.useGlobalPipes(createGlobalValidationPipe());
        await app.init();
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(() => {
        useCase.prepare.mockReset();
        useCase.execute.mockReset();
    });

    const post = (path: string, body: object, token?: string) => {
        const call = request(app.getHttpServer() as App)
            .post(`/supply/direct-service-deal${path}`)
            .send(body);
        return token ? call.set('Authorization', `Bearer ${token}`) : call;
    };

    const prepareBody = { domain: DOMAIN, sourceDealId: 100 };

    it('prepare: сессия своего портала проходит, тело доходит целиком', async () => {
        useCase.prepare.mockResolvedValue({ companyId: 555 });

        const response = await post(
            '/prepare',
            prepareBody,
            'own-portal',
        ).expect(200);

        expect(response.body).toEqual({ companyId: 555 });
        expect(useCase.prepare).toHaveBeenCalledWith(
            expect.objectContaining(prepareBody),
        );
    });

    it('prepare: сделка обязательна', async () => {
        await post('/prepare', { domain: DOMAIN }, 'own-portal').expect(400);
        expect(useCase.prepare).not.toHaveBeenCalled();
    });

    it.each(['/prepare', ''])(
        'ручка «%s»: без сессии 401, с чужой 403',
        async path => {
            await post(path, prepareBody).expect(401);
            await post(path, prepareBody, 'other-portal').expect(403);

            expect(useCase.prepare).not.toHaveBeenCalled();
            expect(useCase.execute).not.toHaveBeenCalled();
        },
    );

    it('передача в режиме «Смотреть как…» закрыта', () => {
        const create = Object.getOwnPropertyDescriptor(
            DirectServiceDealController.prototype,
            'create',
        )?.value as object;

        expect(Reflect.getMetadata(PORTAL_SESSION_VIEW_AS_KEY, create)).toBe(
            false,
        );
    });

    it('автор передачи берётся из сессии', async () => {
        const dto = makeDto();
        useCase.execute.mockResolvedValue({ dealId: 200 });

        await app.get(DirectServiceDealController).create(dto, '447');

        expect(useCase.execute).toHaveBeenCalledWith(dto, 447);
    });

    describe('поля окна', () => {
        const invalidFields = async (over: Record<string, unknown>) =>
            (
                await validate(
                    plainToInstance(DirectServiceDealDto, {
                        managerOsId: 77,
                        operationId: OPERATION_ID,
                        ...over,
                    }),
                )
            )
                .map(error => error.property)
                .filter(property =>
                    [
                        'managerOsId',
                        'operationId',
                        'mode',
                        'targetDealId',
                        'knownServiceDealId',
                    ].includes(property),
                );

        it.each([
            ['минимум: менеджер ОС и ключ операции', {}, []],
            [
                'обновление выбранной сделки',
                { mode: 'update', targetDealId: 300 },
                [],
            ],
            ['окно сделки не показало', { knownServiceDealId: null }, []],
            ['окно показало сделку', { knownServiceDealId: 300 }, []],
            [
                'id показанной сделки не число',
                { knownServiceDealId: 'нет' },
                ['knownServiceDealId'],
            ],
            [
                'менеджер ОС не выбран',
                { managerOsId: undefined },
                ['managerOsId'],
            ],
            ['менеджер ОС нулевой', { managerOsId: 0 }, ['managerOsId']],
            ['ключ операции пустой', { operationId: '' }, ['operationId']],
            ['неизвестный режим', { mode: 'delete' }, ['mode']],
        ])('%s', async (_label, over, expected) => {
            expect(await invalidFields(over)).toEqual(expected);
        });
    });
});
