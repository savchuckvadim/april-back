import { ForbiddenException } from '@nestjs/common';
import {
    assertSessionPortalDomain,
    type DataImportPortalSession,
} from '../services/data-import-portal-domain.check';
import {
    assertUploadMatchesPortalSession,
    DATA_IMPORT_UPLOAD_DOMAIN_MISMATCH,
    DATA_IMPORT_UPLOAD_SESSION_MISSING,
    DATA_IMPORT_UPLOAD_USER_MISMATCH,
    type DataImportUploadActor,
} from '../services/data-import-upload-session.check';

const DOMAIN = 'april-garant.bitrix24.ru';
const OTHER_DOMAIN = 'gsr.bitrix24.ru';

/** Отказ сверки: обязан быть 403, иное — провал теста. */
const rejectionOf = (run: () => void): ForbiddenException => {
    try {
        run();
    } catch (error) {
        if (error instanceof ForbiddenException) return error;
        throw error;
    }
    throw new Error('Сверка пропустила запрос');
};

describe('сверка домена запроса с порталом сессии', () => {
    const TEXTS = { sessionMissing: 'нет сессии', domainMismatch: 'не тот' };
    const session: DataImportPortalSession = { domain: DOMAIN };

    const check =
        (
            domain: unknown,
            owner: DataImportPortalSession | undefined = session,
        ) =>
        (): void =>
            assertSessionPortalDomain(domain, owner, TEXTS);

    it('домен совпал с порталом ключа — проходит', () => {
        expect(check(DOMAIN)).not.toThrow();
    });

    it('домен в другом регистре — проходит', () => {
        expect(check(DOMAIN.toUpperCase())).not.toThrow();
        expect(
            check(DOMAIN, { domain: 'April-Garant.Bitrix24.RU' }),
        ).not.toThrow();
    });

    it('чужой домен — 403 с текстом вызывающего', () => {
        const rejection = rejectionOf(check(OTHER_DOMAIN));

        expect(rejection.getStatus()).toBe(403);
        expect(rejection.message).toBe(TEXTS.domainMismatch);
    });

    const BROKEN: Array<[string, unknown]> = [
        ['домена нет', undefined],
        ['домен пустой', ''],
        ['домен списком (?domain=a&domain=b)', [DOMAIN, OTHER_DOMAIN]],
        ['домен списком из одного своего', [DOMAIN]],
        ['домен объектом', { eq: DOMAIN }],
        ['домен числом', 1],
    ];

    it.each(BROKEN)('%s — 403, а не пропуск', (_title, domain) => {
        expect(rejectionOf(check(domain)).message).toBe(TEXTS.domainMismatch);
    });

    it('в ключе нет домена или он пустой — 403', () => {
        expect(rejectionOf(check(DOMAIN, {})).message).toBe(
            TEXTS.domainMismatch,
        );
        expect(rejectionOf(check('', { domain: '' })).message).toBe(
            TEXTS.domainMismatch,
        );
    });

    it('сессии нет — 403 со своим текстом', () => {
        expect(
            rejectionOf(() =>
                assertSessionPortalDomain(DOMAIN, undefined, TEXTS),
            ).message,
        ).toBe(TEXTS.sessionMissing);
    });
});

describe('сверка загрузки файла с сессией портала', () => {
    const session = { domain: DOMAIN, bitrixUserId: '447' };
    const actor = { domain: DOMAIN, requesterUserId: '447' };

    it('домен и сотрудник совпали с сессией — проходит', () => {
        expect(() =>
            assertUploadMatchesPortalSession(actor, session),
        ).not.toThrow();
    });

    it('домен в другом регистре — проходит', () => {
        expect(() =>
            assertUploadMatchesPortalSession(
                { ...actor, domain: DOMAIN.toUpperCase() },
                session,
            ),
        ).not.toThrow();
    });

    it('чужой домен — 403', () => {
        const rejection = rejectionOf(() =>
            assertUploadMatchesPortalSession(
                { ...actor, domain: OTHER_DOMAIN },
                session,
            ),
        );
        expect(rejection.getStatus()).toBe(403);
        expect(rejection.message).toBe(DATA_IMPORT_UPLOAD_DOMAIN_MISMATCH);
    });

    it('чужой сотрудник — 403', () => {
        const rejection = rejectionOf(() =>
            assertUploadMatchesPortalSession(
                { ...actor, requesterUserId: '512' },
                session,
            ),
        );
        expect(rejection.getStatus()).toBe(403);
        expect(rejection.message).toBe(DATA_IMPORT_UPLOAD_USER_MISMATCH);
    });

    it('домена в теле нет — 403 с текстом загрузки', () => {
        expect(
            rejectionOf(() =>
                assertUploadMatchesPortalSession(
                    { requesterUserId: '447' },
                    session,
                ),
            ).message,
        ).toBe(DATA_IMPORT_UPLOAD_DOMAIN_MISMATCH);
    });

    const BROKEN_USER: Array<[string, DataImportUploadActor]> = [
        ['сотрудника нет', { domain: DOMAIN }],
        ['сотрудник пустой', { ...actor, requesterUserId: '' }],
        ['сотрудник числом', { ...actor, requesterUserId: 447 }],
        ['сотрудник списком', { ...actor, requesterUserId: ['447'] }],
    ];

    it.each(BROKEN_USER)('%s — 403, а не пропуск', (_title, broken) => {
        expect(
            rejectionOf(() => assertUploadMatchesPortalSession(broken, session))
                .message,
        ).toBe(DATA_IMPORT_UPLOAD_USER_MISMATCH);
    });

    it('сессии нет или в ключе нет сотрудника — 403', () => {
        expect(
            rejectionOf(() =>
                assertUploadMatchesPortalSession(actor, undefined),
            ).message,
        ).toBe(DATA_IMPORT_UPLOAD_SESSION_MISSING);
        expect(
            rejectionOf(() =>
                assertUploadMatchesPortalSession(actor, { domain: DOMAIN }),
            ).message,
        ).toBe(DATA_IMPORT_UPLOAD_USER_MISMATCH);
    });
});
