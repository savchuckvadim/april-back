import 'reflect-metadata';
import { JwtService } from '@nestjs/jwt';
import { type Counter, register } from 'prom-client';
import { AuthTokenService, Role } from '@lib/auth';
import { FirstLoadMetricsService } from '../first-load-metrics.service';
import {
    FIRST_LOAD_ADDRESS_PER_MINUTE,
    FIRST_LOAD_COMBINATIONS_MAX,
    FIRST_LOAD_METRIC,
    FIRST_LOAD_PAGES,
    FIRST_LOAD_PORTAL_PER_MINUTE,
} from '../first-load.const';

/** Метки ряда вместе со значением. */
type MetricRow = Record<string, string | number | undefined>;

const PORTAL = 'garant.bitrix24.ru';
const HONEST = {
    front: 'kpi-sales',
    page: 'all',
    result: 'shown',
    delivery: 'ready',
    source: 'server',
    tab: 'visible',
    seconds: 4,
    stages: [{ stage: 'session-ready', seconds: 1.5 }],
};

const tokensWith = (secret: string) =>
    new AuthTokenService(new JwtService({}), {
        jwt: { secret, expiresIn: '1h' },
    } as ConstructorParameters<typeof AuthTokenService>[1]);

const tokens = tokensWith('spec-secret');

const bearer = (domain: string, issuer = tokens, role = Role.CLIENT) =>
    `Bearer ${issuer.sign({ sub: '1', login: 'x', role, domain })}`;

const valuesOf = async (name: string) =>
    (await register.getSingleMetric(name)!.get()).values;

/** Метки рядов гистограммы (по ряду _count) или счётчика. */
const labelsOf = async (name: string) =>
    (await valuesOf(name))
        .filter(
            value =>
                !('metricName' in value) ||
                value.metricName === undefined ||
                value.metricName === `${name}_count`,
        )
        .map(({ labels, value }): MetricRow => ({ ...labels, value }));

describe('FirstLoadMetricsService', () => {
    let service: FirstLoadMetricsService;

    beforeEach(() => {
        Object.values(FIRST_LOAD_METRIC).forEach(name =>
            register.removeSingleMetric(name),
        );
        service = new FirstLoadMetricsService(tokens);
    });

    const send = (
        body: unknown,
        authorization?: string,
        address = '1.1.1.1',
    ): void => service.accept({ body, authorization, address });

    it('портал — из проверенного токена, домен из тела не берётся', async () => {
        send(
            { ...HONEST, domain: 'evil.bitrix24.ru' },
            bearer('Garant.bitrix24.ru'),
        );
        expect(await labelsOf(FIRST_LOAD_METRIC.seconds)).toEqual([
            {
                front: 'kpi-sales',
                page: 'all',
                domain: PORTAL,
                tab: 'visible',
                value: 1,
            },
        ]);
        expect(await labelsOf(FIRST_LOAD_METRIC.stageSeconds)).toEqual([
            {
                front: 'kpi-sales',
                stage: 'session-ready',
                tab: 'visible',
                value: 1,
            },
        ]);
        expect(await labelsOf(FIRST_LOAD_METRIC.total)).toEqual([
            {
                front: 'kpi-sales',
                page: 'all',
                result: 'shown',
                delivery: 'ready',
                source: 'server',
                tab: 'visible',
                value: 1,
            },
        ]);
    });

    it.each([
        ['нет токена', undefined],
        ['чужая подпись', bearer(PORTAL, tokensWith('forged'))],
        ['не токен', 'Bearer abc.def.ghi'],
        ['не Bearer', `Basic ${PORTAL}`],
        ['токен админки, не портала', bearer(PORTAL, tokens, Role.SUPER_USER)],
    ])('%s — портал unknown, замер записан', async (_, authorization) => {
        send(HONEST, authorization);
        expect(await labelsOf(FIRST_LOAD_METRIC.seconds)).toEqual([
            {
                front: 'kpi-sales',
                page: 'all',
                domain: 'unknown',
                tab: 'visible',
                value: 1,
            },
        ]);
    });

    it('протухший токен — unknown', async () => {
        const expired = `Bearer ${tokens.sign(
            { sub: '1', login: 'x', role: Role.CLIENT, domain: PORTAL },
            { expiresIn: -10 },
        )}`;
        send(HONEST, expired);
        const [row] = await labelsOf(FIRST_LOAD_METRIC.seconds);
        expect(row).toMatchObject({ domain: 'unknown' });
    });

    it('не показано: только счётчик и стадии, способ и источник — none', async () => {
        send({ ...HONEST, result: 'abandoned' }, bearer(PORTAL));
        expect(await labelsOf(FIRST_LOAD_METRIC.seconds)).toEqual([]);
        expect(await labelsOf(FIRST_LOAD_METRIC.total)).toEqual([
            {
                front: 'kpi-sales',
                page: 'all',
                result: 'abandoned',
                delivery: 'none',
                source: 'none',
                tab: 'visible',
                value: 1,
            },
        ]);
        expect(await labelsOf(FIRST_LOAD_METRIC.stageSeconds)).toHaveLength(1);
    });

    it('вкладка в фоне и старый фронт без отметки — свои ряды', async () => {
        const old: Partial<typeof HONEST> = { ...HONEST };
        delete old.tab;
        send({ ...HONEST, tab: 'hidden' }, bearer(PORTAL));
        send(old, bearer(PORTAL));
        for (const name of [
            FIRST_LOAD_METRIC.seconds,
            FIRST_LOAD_METRIC.stageSeconds,
            FIRST_LOAD_METRIC.total,
        ]) {
            expect((await labelsOf(name)).map(row => row.tab)).toEqual([
                'hidden',
                'none',
            ]);
        }
    });

    it('незнакомое приложение — только счётчик: гистограммы на него не растут', async () => {
        send({ ...HONEST, front: 'evil' }, bearer(PORTAL));
        expect(await labelsOf(FIRST_LOAD_METRIC.total)).toEqual([
            expect.objectContaining({ front: 'other', page: 'other' }),
        ]);
        expect(await labelsOf(FIRST_LOAD_METRIC.seconds)).toEqual([]);
        expect(await labelsOf(FIRST_LOAD_METRIC.stageSeconds)).toEqual([]);
    });

    it('сверх частоты: портал и адрес без сессии — раздельные пределы', async () => {
        const total = FIRST_LOAD_ADDRESS_PER_MINUTE + 5;
        for (let i = 0; i < total; i += 1) send(HONEST);
        expect(await labelsOf(FIRST_LOAD_METRIC.rejected)).toEqual([
            { reason: 'rate_limit', value: 5 },
        ]);
        // Другой адрес и портал с сессией с того же адреса — проходят.
        send(HONEST, undefined, '2.2.2.2');
        for (let i = 0; i < FIRST_LOAD_PORTAL_PER_MINUTE + 1; i += 1) {
            send(HONEST, bearer(PORTAL));
        }
        expect(await labelsOf(FIRST_LOAD_METRIC.rejected)).toEqual([
            { reason: 'rate_limit', value: 6 },
        ]);
    });

    it('нечитаемое тело — отдельная причина, рядов замера нет', async () => {
        send('не json');
        send(undefined);
        expect(await labelsOf(FIRST_LOAD_METRIC.rejected)).toEqual([
            { reason: 'unreadable', value: 2 },
        ]);
        expect(await labelsOf(FIRST_LOAD_METRIC.total)).toEqual([]);
    });

    it('сочетаний «портал × экран» не больше потолка', async () => {
        const pages = FIRST_LOAD_PAGES['kpi-sales'];
        for (let i = 0; i < 30; i += 1) {
            for (const page of pages) {
                send({ ...HONEST, page }, bearer(`p${i}.bitrix24.ru`));
            }
        }
        const rows = await labelsOf(FIRST_LOAD_METRIC.seconds);
        const own = rows.filter(row => String(row.domain) !== 'other');
        expect(own).toHaveLength(FIRST_LOAD_COMBINATIONS_MAX);
        expect(rows).toHaveLength(FIRST_LOAD_COMBINATIONS_MAX + pages.length);
    });

    it('сбой метрики наружу не выходит', () => {
        const total = register.getSingleMetric(FIRST_LOAD_METRIC.total);
        jest.spyOn(total as Counter, 'inc').mockImplementation(() => {
            throw new Error('реестр сломан');
        });
        expect(() => send(HONEST)).not.toThrow();
    });
});
