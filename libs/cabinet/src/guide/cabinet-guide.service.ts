import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from 'generated/prisma';
import { MailSettingsService } from '@lib/mail';
import { PrismaService } from '@lib/core/prisma/prisma.service';
import { CabinetConfig } from '../config/cabinet.config';
import type { CabinetRole } from '../domain/cabinet.constants';
import { ClientTelegramBotClient } from '../telegram/client-telegram-bot.client';
import { CabinetCorsProbe } from './cabinet-cors.probe';
import {
    buildCabinetChecklist,
    CABINET_GUIDE_PAGES,
} from './cabinet-guide.checklist';
import {
    CABINET_GUIDE_SECTIONS,
    CABINET_GUIDE_SUMMARY,
} from './cabinet-guide.content';
import type {
    CabinetGuide,
    CabinetGuideCounters,
    CabinetGuideFacts,
} from './cabinet-guide.types';

const OWNER: CabinetRole = 'owner';
const PENDING: CabinetRole = 'pending';

/** Таблицы нет — миграция не применена (Prisma P2021). */
const TABLE_MISSING = 'P2021';

/**
 * Путеводитель «Кабинет клиента» для админки: тексты + живой чек-лист.
 * Окружение — admin (корневой .env общий для pbx, bot и admin), CORS —
 * живым запросом к api.pbx, бот — настройка «Telegram-боты» с проверкой у
 * Telegram, счётчики — из БД.
 */
@Injectable()
export class CabinetGuideService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly cabinetConfig: CabinetConfig,
        private readonly config: ConfigService,
        private readonly bot: ClientTelegramBotClient,
        private readonly corsProbe: CabinetCorsProbe,
        private readonly mail: MailSettingsService,
    ) {}

    async build(): Promise<CabinetGuide> {
        const siteUrl = this.cabinetConfig.siteUrl();
        const [counters, botTokenSet, botUsername, cors, mail] =
            await Promise.all([
                this.counters(),
                this.bot.isConfigured(),
                this.bot.botUsername(),
                this.corsProbe.check(siteUrl),
                this.mail.current(),
            ]);
        const facts: CabinetGuideFacts = {
            tablesReady: counters !== null,
            authJwtSecretSet: Boolean(this.env('AUTH_JWT_SECRET')),
            authEnabled: this.env('AUTH_ENABLED') === 'true',
            cookieDomain: this.cabinetConfig.cookieDomain(),
            cors,
            siteUrl,
            botTokenSet,
            botUsername,
            webhookUrl: this.cabinetConfig.telegramWebhookUrl(),
            mailHost: mail.host ?? '',
        };
        return {
            summary: CABINET_GUIDE_SUMMARY,
            counters,
            checklist: buildCabinetChecklist(facts),
            sections: [...CABINET_GUIDE_SECTIONS],
            links: [
                CABINET_GUIDE_PAGES.clients,
                CABINET_GUIDE_PAGES.portals,
                CABINET_GUIDE_PAGES.vendorSettings,
                CABINET_GUIDE_PAGES.secrets,
                { title: 'Сайт кабинета', href: facts.siteUrl },
            ],
        };
    }

    /** null — таблицы кабинета ещё не созданы. */
    private async counters(): Promise<CabinetGuideCounters | null> {
        const active = { revokedAt: null };
        try {
            const [
                portals,
                portalsWithClient,
                owners,
                members,
                pending,
                telegramBindings,
            ] = await Promise.all([
                this.prisma.portal.count(),
                this.prisma.portal.count({
                    where: { client_id: { not: null } },
                }),
                this.prisma.portalUser.groupBy({
                    by: ['portalId'],
                    where: { ...active, role: OWNER },
                }),
                this.prisma.portalUser.count({
                    where: { ...active, role: { not: PENDING } },
                }),
                this.prisma.portalUser.count({
                    where: { ...active, role: PENDING },
                }),
                this.prisma.telegramBinding.count({ where: active }),
            ]);
            return {
                portals,
                portalsWithClient,
                portalsWithOwner: owners.length,
                members,
                pending,
                telegramBindings,
            };
        } catch (error) {
            if (
                error instanceof Prisma.PrismaClientKnownRequestError &&
                error.code === TABLE_MISSING
            ) {
                return null;
            }
            throw error;
        }
    }

    private env(key: string): string {
        return (this.config.get<string>(key) ?? '').trim();
    }
}
