import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import {
    type AuthJwtPayload,
    AuthTokenService,
    PortalSessionGuard,
    Role,
} from '@lib/auth';
import { AUTH_OPTIONS } from '@lib/auth/config/auth.constants';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { DATA_IMPORT_FILE_FIELD } from '../constants/data-import.const';
import { DataImportController } from '../data-import.controller';
import { DataImportReviewController } from '../data-import-review.controller';
import { DataImportSessionController } from '../data-import-session.controller';
import { DataImportWriteController } from '../data-import-write.controller';
import { DATA_IMPORT_READ_DOMAIN_MISMATCH } from '../services/data-import-read-session.interceptor';
import {
    DATA_IMPORT_UPLOAD_DOMAIN_MISMATCH,
    DATA_IMPORT_UPLOAD_USER_MISMATCH,
} from '../services/data-import-upload-session.check';
import { DataImportCancelUseCase } from '../use-cases/data-import-cancel.use-case';
import { DataImportColumnsUseCase } from '../use-cases/data-import-columns.use-case';
import { DataImportEmployeesUseCase } from '../use-cases/data-import-employees.use-case';
import { DataImportDuplicatesStartUseCase } from '../use-cases/data-import-duplicates-start.use-case';
import { DataImportListUseCase } from '../use-cases/data-import-list.use-case';
import { DataImportPreflightUseCase } from '../use-cases/data-import-preflight.use-case';
import { DataImportRollbackUseCase } from '../use-cases/data-import-rollback.use-case';
import { DataImportSavedPreviewUseCase } from '../use-cases/data-import-saved-preview.use-case';
import { DataImportStatusUseCase } from '../use-cases/data-import-status.use-case';
import { DataImportTemplateUseCase } from '../use-cases/data-import-template.use-case';
import { DataImportUploadUseCase } from '../use-cases/data-import-upload.use-case';
import { DataImportWriteStartUseCase } from '../use-cases/data-import-write-start.use-case';

/**
 * Ручки «Загрузки данных» по HTTP, guard — в режиме «только лог», как на
 * проде: без ключа сессии не проходит ни одна, кроме шаблона. Отдельно —
 * то, чего guard не видит: query у чтения (портал сверяет перехватчик) и
 * тело multipart у загрузки файла (домен и сотрудника сверяет перехватчик
 * после разбора тела).
 */
const DOMAIN = 'april-garant.bitrix24.ru';
const OTHER_DOMAIN = 'gsr.bitrix24.ru';

const sessionOf = (domain: string, bitrixUserId: string): AuthJwtPayload => ({
    sub: `portal:${domain}:${bitrixUserId}`,
    login: `${bitrixUserId}@${domain}`,
    role: Role.CLIENT,
    domain,
    bitrixUserId,
    isAdmin: false,
});

const SESSIONS: Record<string, AuthJwtPayload> = {
    own: sessionOf(DOMAIN, '7'),
    'other-portal': sessionOf(OTHER_DOMAIN, '7'),
};

const verify = (token: string): AuthJwtPayload => {
    const session = SESSIONS[token];
    if (!session) throw new Error('invalid');
    return session;
};

const ACTOR = { domain: DOMAIN, requesterUserId: '7' };

/** Все ручки под сессией: метод, путь. */
const PROTECTED: Array<['get' | 'post', string]> = [
    ['post', '/data-import/preview'],
    ['get', '/data-import'],
    ['get', '/data-import/imp1'],
    ['get', '/data-import/imp1/preview'],
    ['get', '/data-import/imp1/preflight'],
    ['get', '/data-import/imp1/columns'],
    ['get', '/data-import/employees'],
    ['post', '/data-import/imp1/duplicates'],
    ['post', '/data-import/imp1/cancel'],
    ['post', '/data-import/imp1/start'],
    ['post', '/data-import/imp1/rollback'],
];

describe('«Загрузка данных» по HTTP: сессия портала обязательна', () => {
    const template = {
        execute: jest.fn().mockResolvedValue({
            buffer: Buffer.from('xlsx'),
            fileName: 'shablon.xlsx',
            mimeType: 'application/octet-stream',
        }),
    };
    const upload = { execute: jest.fn() };
    const other = { execute: jest.fn() };
    let app: INestApplication;

    const server = (): App => app.getHttpServer() as App;

    const authorized = (call: request.Test, token?: string): request.Test =>
        token ? call.set('Authorization', `Bearer ${token}`) : call;

    /** Загрузка файла multipart-телом: поля — как их шлёт фронт. */
    const uploadFile = (
        token: string | undefined,
        fields: Record<string, string>,
    ): request.Test => {
        let call = authorized(
            request(server()).post('/data-import/preview'),
            token,
        );
        for (const [name, value] of Object.entries(fields)) {
            call = call.field(name, value);
        }
        return call.attach(
            DATA_IMPORT_FILE_FIELD,
            Buffer.from('Название;ИНН\nРомашка;7707083893\n'),
            'clients.csv',
        );
    };

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            // Порядок — как в DataImportModule: employees раньше :importId.
            controllers: [
                DataImportController,
                DataImportReviewController,
                DataImportWriteController,
                DataImportSessionController,
            ],
            providers: [
                PortalSessionGuard,
                { provide: AuthTokenService, useValue: { verify } },
                {
                    provide: AUTH_OPTIONS,
                    useValue: {
                        enabled: false,
                        portalSession: { guardMode: 'report' },
                    },
                },
                { provide: DataImportTemplateUseCase, useValue: template },
                { provide: DataImportUploadUseCase, useValue: upload },
                ...[
                    DataImportStatusUseCase,
                    DataImportDuplicatesStartUseCase,
                    DataImportCancelUseCase,
                    DataImportListUseCase,
                    DataImportWriteStartUseCase,
                    DataImportRollbackUseCase,
                    DataImportSavedPreviewUseCase,
                    DataImportPreflightUseCase,
                    DataImportColumnsUseCase,
                    DataImportEmployeesUseCase,
                ].map(useCase => ({ provide: useCase, useValue: other })),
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
        upload.execute.mockReset().mockResolvedValue({ importId: 'imp1' });
        other.execute.mockReset().mockResolvedValue({ ok: true });
    });

    it.each(PROTECTED)(
        '%s %s без ключа — 401, хотя guard в режиме «только лог»',
        async (method, path) => {
            const call =
                method === 'get'
                    ? request(server()).get(path).query({ domain: DOMAIN })
                    : request(server()).post(path).send(ACTOR);

            await call.expect(401);
            expect(upload.execute).not.toHaveBeenCalled();
            expect(other.execute).not.toHaveBeenCalled();
        },
    );

    it('шаблон отдаётся без ключа', async () => {
        await request(server()).get('/data-import/template').expect(200);
    });

    describe('чтение (GET): портал из query — только свой', () => {
        const READS = [
            '/data-import',
            '/data-import/imp1',
            '/data-import/imp1/preview',
            '/data-import/imp1/preflight',
            '/data-import/imp1/columns',
            '/data-import/employees',
        ];

        /** Чтение с сырой строкой query — как её пришлёт клиент. */
        const read = (
            path: string,
            token: string,
            query: string,
        ): request.Test =>
            authorized(request(server()).get(`${path}?${query}`), token);

        it('GET /data-import/employees — сотрудники, а не загрузка с номером «employees»', async () => {
            await read('/data-import/employees', 'own', `domain=${DOMAIN}`);
            expect(other.execute).toHaveBeenCalledWith(DOMAIN);
        });

        it.each(READS)('GET %s: ключ своего портала — 200', async path => {
            await read(path, 'own', `domain=${DOMAIN}`).expect(200);
            await read(path, 'own', `domain=${DOMAIN.toUpperCase()}`).expect(
                200,
            );
            expect(other.execute).toHaveBeenCalledTimes(2);
        });

        it.each(READS)(
            'GET %s: ключ чужого портала с доменом жертвы в query — 403, данные не читаются',
            async path => {
                const response = await read(
                    path,
                    'other-portal',
                    `domain=${DOMAIN}`,
                ).expect(403);

                expect(response.body).toMatchObject({
                    message: DATA_IMPORT_READ_DOMAIN_MISMATCH,
                });
                expect(other.execute).not.toHaveBeenCalled();
            },
        );

        it.each(READS)(
            'GET %s: domain не передан или передан дважды — 403, а не пропуск',
            async path => {
                await read(path, 'own', 'offset=0').expect(403);
                await read(
                    path,
                    'own',
                    `domain=${DOMAIN}&domain=${OTHER_DOMAIN}`,
                ).expect(403);
                expect(other.execute).not.toHaveBeenCalled();
            },
        );

        it.each(READS)(
            'GET %s: сотрудник не сверяется — «Смотреть как…» на чтении открыт',
            async path => {
                await read(
                    path,
                    'own',
                    `domain=${DOMAIN}&requesterUserId=9`,
                ).expect(200);
            },
        );
    });

    it('откат: свой портал и от своего имени — проходит, чужой сотрудник или портал — 403', async () => {
        const rollback = (body: Record<string, string>): request.Test =>
            authorized(
                request(server()).post('/data-import/imp1/rollback').send(body),
                'own',
            );

        await rollback({ ...ACTOR, requesterUserId: '9' }).expect(403);
        await rollback({ ...ACTOR, domain: OTHER_DOMAIN }).expect(403);
        expect(other.execute).not.toHaveBeenCalled();

        await rollback(ACTOR).expect(200);
        expect(other.execute).toHaveBeenCalledWith('imp1', ACTOR);
    });

    describe('загрузка файла (multipart)', () => {
        it('свой портал и свой сотрудник — файл уходит в разбор', async () => {
            const response = await uploadFile('own', ACTOR).expect(200);

            expect(response.body).toEqual({ importId: 'imp1' });
            expect(upload.execute).toHaveBeenCalledWith(
                ACTOR,
                expect.objectContaining({ originalname: 'clients.csv' }),
            );
        });

        it('домен в другом регистре — проходит', async () => {
            await uploadFile('own', {
                ...ACTOR,
                domain: DOMAIN.toUpperCase(),
            }).expect(200);
        });

        it('чужой домен в теле — 403, файл не разбирается', async () => {
            const response = await uploadFile('own', {
                ...ACTOR,
                domain: OTHER_DOMAIN,
            }).expect(403);

            expect(response.body).toMatchObject({
                message: DATA_IMPORT_UPLOAD_DOMAIN_MISMATCH,
            });
            expect(upload.execute).not.toHaveBeenCalled();
        });

        it('чужой сотрудник в теле — 403, файл не разбирается', async () => {
            const response = await uploadFile('own', {
                ...ACTOR,
                requesterUserId: '9',
            }).expect(403);

            expect(response.body).toMatchObject({
                message: DATA_IMPORT_UPLOAD_USER_MISMATCH,
            });
            expect(upload.execute).not.toHaveBeenCalled();
        });

        it('ключ другого портала — 403', async () => {
            await uploadFile('other-portal', ACTOR).expect(403);
            expect(upload.execute).not.toHaveBeenCalled();
        });

        it('тело без домена и сотрудника — 403, а не пропуск', async () => {
            await uploadFile('own', {}).expect(403);
            expect(upload.execute).not.toHaveBeenCalled();
        });
    });
});
