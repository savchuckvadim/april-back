import { ConfigService } from '@nestjs/config';
import type { MailSettingsService } from '@lib/mail';
import { LOCAL_APP_SCOPES } from '@lib/marketplace-core';
import { Prisma } from 'generated/prisma';
import { PrismaService } from '@lib/core/prisma/prisma.service';
import { CabinetConfig } from '../../config/cabinet.config';
import { ClientTelegramBotClient } from '../../telegram/client-telegram-bot.client';
import {
    CONNECTION_FLOW_STEP_TITLES,
    CONNECTION_FLOW_STEPS,
} from '../../admin/connection-flow/connection-flow.constants';
import {
    buildCabinetChecklist,
    CABINET_GUIDE_PAGES,
} from '../cabinet-guide.checklist';
import { CABINET_GUIDE_SECTIONS } from '../cabinet-guide.content';
import {
    LOCAL_APP_GUIDE,
    LOCAL_APP_SECTION_KEY,
    LOCAL_APP_STEP_GUIDES,
} from '../cabinet-guide.local-app';
import { CabinetCorsProbe } from '../cabinet-cors.probe';
import { CabinetGuideService } from '../cabinet-guide.service';
import type { CabinetGuideFacts } from '../cabinet-guide.types';

const READY: CabinetGuideFacts = {
    tablesReady: true,
    authJwtSecretSet: true,
    authEnabled: true,
    cookieDomain: '.april-app.ru',
    cors: 'ok',
    siteUrl: 'https://bitrix.april-app.ru',
    botTokenSet: true,
    botUsername: 'AprilReportBot',
    webhookUrl: 'https://api.bot.april-app.ru/api/cabinet/telegram/webhook',
    mailHost: 'smtp.example.ru',
};

const statusOf = (facts: CabinetGuideFacts) =>
    Object.fromEntries(
        buildCabinetChecklist(facts).map(item => [item.key, item.status]),
    );

describe('чек-лист кабинета', () => {
    it('всё настроено — автоматические пункты готовы, ручные остаются ручными', () => {
        const checks = buildCabinetChecklist(READY);
        expect(
            checks.filter(item => item.status === 'todo').map(item => item.key),
        ).toEqual([]);
        expect(
            checks
                .filter(item => item.status === 'manual')
                .map(item => item.key),
        ).toEqual(['webhook-live', 'e2e']);
        expect(checks.find(item => item.key === 'bot-token')?.hint).toContain(
            '@AprilReportBot',
        );
    });

    it('ничего не настроено — каждый автоматический пункт говорит, что сделать', () => {
        const statuses = statusOf({
            tablesReady: false,
            authJwtSecretSet: false,
            authEnabled: false,
            cookieDomain: null,
            cors: 'blocked',
            siteUrl: 'https://bitrix.april-app.ru',
            botTokenSet: false,
            botUsername: null,
            webhookUrl: '',
            mailHost: '',
        });
        for (const key of [
            'migrations',
            'jwt',
            'auth-enabled',
            'cookie-domain',
            'cors',
            'bot-token',
            'webhook-url',
            'mail',
        ]) {
            expect(statuses[key]).toBe('todo');
        }
    });

    it('токен есть, а Telegram его не узнал — не готово, подсказка про отзыв и прокси', () => {
        const bot = buildCabinetChecklist({
            ...READY,
            botUsername: null,
        }).find(item => item.key === 'bot-token');
        expect(bot?.status).toBe('todo');
        expect(bot?.hint).toContain('неверный или отозван');
    });

    it('разделы: уникальные коды, у каждого есть текст', () => {
        const keys = CABINET_GUIDE_SECTIONS.map(section => section.key);
        expect(new Set(keys).size).toBe(keys.length);
        for (const section of CABINET_GUIDE_SECTIONS) {
            expect(section.markdown.length).toBeGreaterThan(100);
        }
    });

    it('раздел «Сотрудники» описан: завести, роль, рассылки, Telegram, письмо', () => {
        const people = CABINET_GUIDE_SECTIONS.find(
            section => section.key === 'people',
        );
        for (const word of [
            'Завести из Битрикса',
            'Роль',
            'рассылки',
            'Telegram',
            'подтвердить почту',
        ]) {
            expect(people?.markdown).toContain(word);
        }
    });

    it('старых названий разделов админки в текстах нет', () => {
        const texts = [
            ...CABINET_GUIDE_SECTIONS.map(section => section.markdown),
            JSON.stringify(buildCabinetChecklist(READY)),
            JSON.stringify(CABINET_GUIDE_PAGES),
        ];
        for (const text of texts) {
            expect(text).not.toMatch(
                /Секреты приложений|«Маркетплейс»|«Marketplace»|«Settings»|«Сущности»|«PBX»/,
            );
        }
    });

    it('у портала — разделы меню, а не вкладки: названия как в админке', () => {
        const texts = [
            ...CABINET_GUIDE_SECTIONS.map(section => section.markdown),
            JSON.stringify(buildCabinetChecklist(READY)),
        ];
        for (const text of texts) {
            expect(text).not.toMatch(/вкладк\S* (портала )?«/i);
            expect(text).not.toContain('«Настройки приложения»');
            // Раздел — «Новое подключение»; «Начать подключение» — кнопка в нём.
            expect(text).not.toContain('→ «Начать подключение»');
        }
    });

    it('владелец подтверждает почту ссылкой, и шаги его не ждут', () => {
        const connect = CABINET_GUIDE_SECTIONS.find(
            section => section.key === 'connect',
        );
        expect(connect?.markdown).toContain('подтверждает почту');
        expect(connect?.markdown).toContain('остальные шаги этого не ждут');
        expect(LOCAL_APP_GUIDE).not.toContain('Подтверждение почты не нужно');
    });

    it('виджеты меняются на своей странице, а не в «Настройках April»', () => {
        const content = CABINET_GUIDE_SECTIONS.map(
            section => section.markdown,
        ).join('\n');
        for (const text of [content, LOCAL_APP_GUIDE]) {
            expect(text).toContain('«Подключение» → «Виджеты приложения»');
            expect(text).not.toContain('«Настройки April» → «Виджеты»');
        }
        expect(LOCAL_APP_GUIDE).not.toContain('через запятую');
    });

    it('таблица шагов совпадает с мастером и ведёт к инструкции шага', () => {
        const lines = LOCAL_APP_GUIDE.split('\n');
        CONNECTION_FLOW_STEPS.forEach((code, index) => {
            const row = lines.find(line => line.startsWith(`| ${index + 1} |`));
            expect(row).toContain(
                `[**${CONNECTION_FLOW_STEP_TITLES[code]}**](#local-app/${code})`,
            );
        });
    });
});

describe('инструкция «Локальное приложение: по шагам»', () => {
    /** Якоря всех заголовков путеводителя: «раздел/якорь». */
    const anchors = new Set(
        CABINET_GUIDE_SECTIONS.flatMap(section =>
            [...section.markdown.matchAll(/^#+ .+ \{#([\w-]+)\}$/gm)].map(
                match => `${section.key}/${match[1]}`,
            ),
        ),
    );

    it('у каждого шага мастера есть место, куда ведёт его ссылка', () => {
        for (const code of CONNECTION_FLOW_STEPS) {
            expect(anchors).toContain(`${LOCAL_APP_SECTION_KEY}/${code}`);
        }
    });

    it('ссылки внутри путеводителя никуда не проваливаются', () => {
        const sections = new Set(
            CABINET_GUIDE_SECTIONS.map(section => section.key),
        );
        const targets = CABINET_GUIDE_SECTIONS.flatMap(section =>
            [...section.markdown.matchAll(/\]\(#([^)]+)\)/g)].map(
                match => match[1] ?? '',
            ),
        );
        expect(targets.length).toBeGreaterThan(CONNECTION_FLOW_STEPS.length);
        expect(
            targets.filter(
                target => !anchors.has(target) && !sections.has(target),
            ),
        ).toEqual([]);
    });

    it('что делают в Битрикс24 — со ссылкой на его документацию', () => {
        for (const code of [
            'webhook',
            'app_keys',
            'install',
            'widgets',
            'auth_mode',
        ] as const) {
            expect(LOCAL_APP_STEP_GUIDES[code].text).toMatch(
                /\*\*Документация Битрикс24:\*\* \[[^\]]+\]\(https:\/\/apidocs\.bitrix24\.ru\//,
            );
        }
    });

    it('у каждого шага есть снимок экрана', () => {
        const without = CONNECTION_FLOW_STEPS.filter(
            code =>
                !LOCAL_APP_STEP_GUIDES[code].text.includes(
                    '](/guide/local-app/',
                ),
        );
        expect(without).toEqual([]);
    });

    it('снимки — отдельной строкой, с подписью и из своей папки админки', () => {
        const images = LOCAL_APP_GUIDE.split('\n').filter(line =>
            line.includes('!['),
        );
        expect(images.length).toBeGreaterThanOrEqual(8);
        for (const line of images) {
            expect(line).toMatch(
                /^!\[[^\]]{10,}\]\(\/guide\/local-app\/[a-z-]+\.webp\)$/,
            );
        }
        expect(new Set(images).size).toBe(images.length);
    });

    it('форма Битрикс24: оба адреса, галочка установки и все права', () => {
        const { text } = LOCAL_APP_STEP_GUIDES.app_keys;
        expect(text).toContain('/api/bitrix-marketplace/install');
        expect(text).toContain('/api/bitrix-marketplace/app');
        expect(text).toMatch(
            /Приложение само завершает установку \| \*\*поставить галочку\*\*/,
        );
        for (const scope of LOCAL_APP_SCOPES) {
            expect(text).toContain(`(${scope})`);
        }
    });

    it('переустановка снимает виджеты — сказано, что делать дальше', () => {
        const { text } = LOCAL_APP_STEP_GUIDES.install;
        expect(text).toContain('Битрикс24 снимает виджеты');
        expect(text).toContain('«Обновить виджеты»');
    });
});

describe('проверка CORS в чек-листе', () => {
    it('api.pbx не ответил — проверить вручную, а не «не сделано»', () => {
        const cors = buildCabinetChecklist({
            ...READY,
            cors: 'unreachable',
        }).find(item => item.key === 'cors');
        expect(cors?.status).toBe('manual');
    });

    it('не пускает — подсказка про CORS_ORIGIN окружения pbx и apps/pbx/.env', () => {
        const cors = buildCabinetChecklist({ ...READY, cors: 'blocked' }).find(
            item => item.key === 'cors',
        );
        expect(cors?.status).toBe('todo');
        expect(cors?.hint).toContain('apps/pbx/.env');
    });
});

describe('CabinetGuideService', () => {
    function setup(prisma: unknown) {
        const env: Record<string, string> = {
            AUTH_JWT_SECRET: 'x',
            AUTH_ENABLED: 'true',
        };
        return new CabinetGuideService(
            prisma as PrismaService,
            {
                cookieDomain: () => '.april-app.ru',
                siteUrl: () => 'https://bitrix.april-app.ru',
                telegramWebhookUrl: () => '',
            } as unknown as CabinetConfig,
            { get: (key: string) => env[key] } as unknown as ConfigService,
            {
                isConfigured: () => Promise.resolve(true),
                botUsername: () => Promise.resolve('AprilReportBot'),
            } as unknown as ClientTelegramBotClient,
            {
                check: () => Promise.resolve('ok'),
            } as unknown as CabinetCorsProbe,
            {
                current: () => Promise.resolve({ host: null }),
            } as unknown as MailSettingsService,
        );
    }

    it('считает подключённые порталы, участников и привязки', async () => {
        const count = jest.fn().mockResolvedValue(3);
        const guide = await setup({
            portal: {
                count: jest
                    .fn()
                    .mockResolvedValueOnce(10)
                    .mockResolvedValueOnce(4),
            },
            portalUser: {
                count,
                groupBy: jest
                    .fn()
                    .mockResolvedValue([{ portalId: 1n }, { portalId: 2n }]),
            },
            telegramBinding: { count: jest.fn().mockResolvedValue(5) },
        }).build();
        expect(guide.counters).toEqual({
            portals: 10,
            portalsWithClient: 4,
            portalsWithOwner: 2,
            members: 3,
            pending: 3,
            telegramBindings: 5,
        });
        // Участники — все роли, кроме заявок: новая роль не выпадает из счёта.
        expect(count).toHaveBeenCalledWith({
            where: { revokedAt: null, role: { not: 'pending' } },
        });
        const statuses = Object.fromEntries(
            guide.checklist.map(item => [item.key, item.status]),
        );
        expect(statuses).toMatchObject({
            migrations: 'done',
            cors: 'done',
            'bot-token': 'done',
            'webhook-url': 'todo',
            mail: 'todo',
        });
    });

    it('таблиц нет (миграции не применены) — счётчиков нет, пункт «миграции» не готов', async () => {
        const missing = new Prisma.PrismaClientKnownRequestError(
            'table does not exist',
            { code: 'P2021', clientVersion: 'test' },
        );
        const guide = await setup({
            portal: { count: jest.fn().mockResolvedValue(10) },
            portalUser: {
                count: jest.fn().mockRejectedValue(missing),
                groupBy: jest.fn().mockRejectedValue(missing),
            },
            telegramBinding: { count: jest.fn().mockRejectedValue(missing) },
        }).build();
        expect(guide.counters).toBeNull();
        expect(
            guide.checklist.find(item => item.key === 'migrations')?.status,
        ).toBe('todo');
    });
});
