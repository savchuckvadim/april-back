import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { ROLES_KEY } from '@lib/auth/config/auth.constants';
import { Role } from '@lib/auth';
import { findMissingDependenciesDeep } from '@lib/core/testing/module-di-deep';
import { PrismaService } from 'src/core/prisma';
import { EventReportJournalAdminModule } from '../event-report-journal-admin.module';
import {
    EVENT_REPORT_JOURNAL_ADMIN_PATH,
    EventReportJournalController,
} from '../controllers/event-report-journal.controller';
import {
    EVENT_REPORT_KPI_RESEND_ADMIN_PATH,
    EventReportKpiResendController,
} from '../controllers/event-report-kpi-resend.controller';

/**
 * «Отчёты с ошибкой»: пути и методы (контракт для страницы админки), права
 * (только суперпользователь) и DI-граф модуля — он живёт только в админке.
 */
const handlerOf = (controller: { prototype: object }, name: string) =>
    (controller.prototype as Record<string, object>)[name];

const routeOf = (controller: { prototype: object }, name: string) => ({
    method: Reflect.getMetadata(
        METHOD_METADATA,
        handlerOf(controller, name),
    ) as RequestMethod,
    path: Reflect.getMetadata(
        PATH_METADATA,
        handlerOf(controller, name),
    ) as string,
});

describe('ручки «Отчёты с ошибкой»', () => {
    it('пути разделов', () => {
        expect(EVENT_REPORT_JOURNAL_ADMIN_PATH).toBe(
            'admin/event-report-journal',
        );
        expect(EVENT_REPORT_KPI_RESEND_ADMIN_PATH).toBe(
            'admin/event-report-journal/kpi-resend',
        );
        expect(
            Reflect.getMetadata(PATH_METADATA, EventReportJournalController),
        ).toBe(EVENT_REPORT_JOURNAL_ADMIN_PATH);
        expect(
            Reflect.getMetadata(PATH_METADATA, EventReportKpiResendController),
        ).toBe(EVENT_REPORT_KPI_RESEND_ADMIN_PATH);
    });

    it('список и отчёт — GET, повтор — POST', () => {
        expect(routeOf(EventReportJournalController, 'listFailed')).toEqual({
            method: RequestMethod.GET,
            path: 'failed',
        });
        expect(routeOf(EventReportJournalController, 'entry')).toEqual({
            method: RequestMethod.GET,
            path: 'entry',
        });
        expect(routeOf(EventReportJournalController, 'retry')).toEqual({
            method: RequestMethod.POST,
            path: 'retry',
        });
    });

    it('«Дослать KPI»: предпросмотр и запись — POST, состояние — GET', () => {
        expect(routeOf(EventReportKpiResendController, 'preview')).toEqual({
            method: RequestMethod.POST,
            path: 'preview',
        });
        expect(routeOf(EventReportKpiResendController, 'write')).toEqual({
            method: RequestMethod.POST,
            path: 'write',
        });
        expect(routeOf(EventReportKpiResendController, 'status')).toEqual({
            method: RequestMethod.GET,
            path: '/',
        });
    });

    it.each([
        [
            'журнал',
            EventReportJournalController,
            ['listFailed', 'entry', 'retry'],
        ],
        [
            'дослать KPI',
            EventReportKpiResendController,
            ['preview', 'write', 'status'],
        ],
    ])('%s: только суперпользователь', (_name, controller, methods) => {
        expect(Reflect.getMetadata(ROLES_KEY, controller)).toEqual([
            Role.SUPER_USER,
        ]);
        for (const name of methods) {
            expect(
                Reflect.getMetadata(ROLES_KEY, handlerOf(controller, name)),
            ).toBeUndefined();
        }
    });

    it('модуль поднимается в DI: журнал, статус, замок, постановка, очередь', () => {
        expect(
            findMissingDependenciesDeep(EventReportJournalAdminModule, [
                ConfigService,
                PrismaService,
            ]),
        ).toEqual([]);
    });
});
