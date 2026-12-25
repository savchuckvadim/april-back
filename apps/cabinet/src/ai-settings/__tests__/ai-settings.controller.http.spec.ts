import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AuthModule, AuthTokenService, Role, type AuthUser } from '@lib/auth';
import { CabinetPortalService } from '@lib/cabinet';
import { CabinetAccessService } from '@lib/cabinet/access/cabinet-access.service';
import type { CabinetRole } from '@lib/cabinet/domain/cabinet.constants';
import { CabinetMembershipRepository } from '@lib/cabinet/persistence/cabinet-membership.repository';
import { CabinetPortalRepository } from '@lib/cabinet/persistence/cabinet-portal.repository';
import { CabinetUserRepository } from '@lib/cabinet/persistence/cabinet-user.repository';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { AiSettingsController } from '../controllers/ai-settings.controller';
import { AiSettingsService } from '../services/ai-settings.service';
import { DOMAIN, makeKnowledge, PORTAL_ID } from './ai-settings.fixture';

const FOREIGN_PORTAL_ID = 13;
const DIRECTOR_PORTAL_ID = 14;

/** Порталы в базе: на своём учётка — владелец, на втором — директор. */
const DOMAINS: Readonly<Record<string, string>> = {
    [PORTAL_ID]: DOMAIN,
    [FOREIGN_PORTAL_ID]: 'foreign.bitrix24.ru',
    [DIRECTOR_PORTAL_ID]: 'director.bitrix24.ru',
};
const ROLES: Readonly<Record<string, CabinetRole>> = {
    [PORTAL_ID]: 'owner',
    [DIRECTOR_PORTAL_ID]: 'director',
};

const ACCOUNT: AuthUser = {
    sub: 'user:17',
    login: 'owner@company.ru',
    role: Role.CLIENT,
    userId: 17,
};
const FRAME: AuthUser = {
    sub: 'member-1',
    login: 'bx',
    role: Role.CLIENT,
    portalId: PORTAL_ID,
    bitrixUserId: '7',
};
const ADMIN: AuthUser = { sub: 'admin', login: 'admin', role: Role.SUPER_USER };

const DOCUMENT = {
    kind: 'call-classify',
    fileName: 'mine.md',
    content: 'текст',
};
const DOCUMENT_QUERY = 'kind=call-classify&fileName=mine.md';

type Method = 'get' | 'post' | 'delete';

/** Все ручки портала: каждая — только владельцу. */
const PORTAL_ROUTES: readonly [Method, string][] = [
    ['get', 'kinds'],
    ['get', 'documents?kind=call-classify'],
    ['get', `document?${DOCUMENT_QUERY}`],
    ['post', 'document'],
    ['delete', `document?${DOCUMENT_QUERY}`],
    ['get', 'call-types'],
];

const portalRow = (id: bigint | number | string) => {
    const domain = DOMAINS[String(id)];
    return domain
        ? {
              id: BigInt(id),
              domain,
              member_id: null,
              client_id: null,
              approval_status: null,
              clients: null,
          }
        : null;
};

const membershipRow = (portalId: bigint | string) => {
    const role = ROLES[String(portalId)];
    return role
        ? {
              id: `m-${portalId}`,
              portalId: BigInt(portalId),
              userId: 17n,
              role,
              bitrixUserId: null,
              revokedAt: null,
              portal: portalRow(portalId),
          }
        : null;
};

/**
 * Ручки материалов AI вместе с настоящим доступом кабинета: гард, уровень по
 * членству и портал из адреса. Подменены только база и хранилище материалов.
 */
describe('ai-settings: доступ кабинета', () => {
    const knowledge = makeKnowledge();
    const portals = {
        findById: jest.fn((id: bigint) => Promise.resolve(portalRow(id))),
        findByLookup: jest.fn(({ portalId }: { portalId: number }) =>
            Promise.resolve(portalRow(portalId)),
        ),
    };
    const memberships = {
        findByPortalUser: jest.fn((portalId: bigint) =>
            Promise.resolve(membershipRow(portalId)),
        ),
        listActiveByUser: jest.fn(() =>
            Promise.resolve(Object.keys(ROLES).map(membershipRow)),
        ),
        findActiveByBitrix: jest.fn(),
    };
    const users = { findById: jest.fn().mockResolvedValue({ id: 17n }) };
    let app: INestApplication;
    let tokens: AuthTokenService;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            imports: [
                AuthModule.forIssuer({
                    jwt: { secret: 'ai-settings-spec', expiresIn: '5m' },
                }),
            ],
            controllers: [AiSettingsController],
            providers: [
                CabinetAccessService,
                { provide: CabinetPortalRepository, useValue: portals },
                { provide: CabinetMembershipRepository, useValue: memberships },
                { provide: CabinetUserRepository, useValue: users },
                {
                    provide: AiSettingsService,
                    useValue: new AiSettingsService(
                        new CabinetPortalService(
                            portals as never,
                            memberships as never,
                            users as never,
                            {} as never,
                            {} as never,
                        ),
                        knowledge.knowledgeStorage as never,
                        knowledge.knowledgeContent as never,
                        knowledge.callTypeRegistry as never,
                    ),
                },
            ],
        }).compile();
        tokens = moduleRef.get(AuthTokenService);
        app = moduleRef.createNestApplication({ logger: false });
        app.useGlobalPipes(createGlobalValidationPipe());
        await app.init();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        memberships.findActiveByBitrix.mockResolvedValue(null);
    });

    afterAll(async () => {
        await app.close();
    });

    const call = (
        user: AuthUser | null,
        method: Method,
        path: string,
        body: object = DOCUMENT,
    ) => {
        const agent = request(app.getHttpServer() as App);
        const url = `/ai-settings/${path}`;
        const pending =
            method === 'post' ? agent.post(url).send(body) : agent[method](url);
        return user
            ? pending.set('Authorization', `Bearer ${tokens.sign(user)}`)
            : pending;
    };

    const expectStorageUntouched = (): void => {
        for (const mock of Object.values(knowledge.knowledgeStorage)) {
            expect(mock).not.toHaveBeenCalled();
        }
        expect(knowledge.knowledgeContent.readDocument).not.toHaveBeenCalled();
        expect(knowledge.callTypeRegistry.resolve).not.toHaveBeenCalled();
    };

    it('без токена — 401 на каждой ручке', async () => {
        await call(null, 'get', 'portals').expect(401);
        for (const [method, path] of PORTAL_ROUTES) {
            await call(null, method, `portals/${PORTAL_ID}/${path}`).expect(
                401,
            );
        }
        expectStorageUntouched();
    });

    it('мои порталы — только те, где учётка владелец', async () => {
        const response = await call(ACCOUNT, 'get', 'portals').expect(200);
        expect(response.body as unknown).toEqual([
            { id: PORTAL_ID, domain: DOMAIN },
        ]);
    });

    it.each(PORTAL_ROUTES)('владелец: %s %s — 200', async (method, path) => {
        await call(ACCOUNT, method, `portals/${PORTAL_ID}/${path}`).expect(200);
    });

    it.each(PORTAL_ROUTES)(
        'чужой портал: %s %s — 403',
        async (method, path) => {
            await call(
                ACCOUNT,
                method,
                `portals/${FOREIGN_PORTAL_ID}/${path}`,
            ).expect(403);
            expectStorageUntouched();
        },
    );

    it.each(PORTAL_ROUTES)(
        'участник, но не владелец: %s %s — 403',
        async (method, path) => {
            await call(
                ACCOUNT,
                method,
                `portals/${DIRECTOR_PORTAL_ID}/${path}`,
            ).expect(403);
            expectStorageUntouched();
        },
    );

    it('домен берётся из портала адреса, а не из тела запроса', async () => {
        await call(ACCOUNT, 'post', `portals/${PORTAL_ID}/document`, {
            ...DOCUMENT,
            domain: DOMAINS[FOREIGN_PORTAL_ID],
        }).expect(200);
        expect(
            knowledge.knowledgeStorage.saveTextDocument,
        ).toHaveBeenCalledWith(
            DOCUMENT.kind,
            DOCUMENT.fileName,
            DOCUMENT.content,
            DOMAIN,
        );
    });

    it('администратор April — любой портал, список порталов пуст', async () => {
        await call(
            ADMIN,
            'get',
            `portals/${FOREIGN_PORTAL_ID}/call-types`,
        ).expect(200);
        expect(knowledge.callTypeRegistry.resolve).toHaveBeenCalledWith(
            DOMAINS[FOREIGN_PORTAL_ID],
        );
        const response = await call(ADMIN, 'get', 'portals').expect(200);
        expect(response.body as unknown).toEqual([]);
    });

    it('сотрудник из фрейма без доступа в кабинет — 403', async () => {
        await call(FRAME, 'get', 'portals').expect(403);
        for (const [method, path] of PORTAL_ROUTES) {
            await call(FRAME, method, `portals/${PORTAL_ID}/${path}`).expect(
                403,
            );
        }
        expectStorageUntouched();
    });

    it('владелец из фрейма — портал своей сессии', async () => {
        memberships.findActiveByBitrix.mockResolvedValue(
            membershipRow(String(PORTAL_ID)),
        );
        const response = await call(FRAME, 'get', 'portals').expect(200);
        expect(response.body as unknown).toEqual([
            { id: PORTAL_ID, domain: DOMAIN },
        ]);
        await call(FRAME, 'get', `portals/${PORTAL_ID}/call-types`).expect(200);
        await call(
            FRAME,
            'get',
            `portals/${FOREIGN_PORTAL_ID}/call-types`,
        ).expect(403);
    });
});
