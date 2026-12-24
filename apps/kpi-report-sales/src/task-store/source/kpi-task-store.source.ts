import { Injectable, Logger } from '@nestjs/common';
import { KpiDayStorePortalResolver } from '@lib/kpi-day-store';
import {
    KpiTaskFactRepository,
    KpiTaskStoreSettingsReader,
    KpiTaskSyncRepository,
} from '@lib/kpi-task-store';
import { KpiTaskStoreEntryDeltaService } from '../services/task-store-entry-delta.service';
import { KpiTaskStoreRun } from './kpi-task-store.run';
import type {
    KpiTaskStoreRunPort,
    KpiTaskStoreSourcePort,
    KpiTaskStoreTarget,
} from './task-store-source.types';

/**
 * Порт хранилища задач для потребителей (задача 5, часть C): отчёт
 * «Просрочено (задачи)», дайджест («просрочено сейчас», задачи дня, снимок
 * по ростеру), список за числом, лист Google. Решение «можно ли брать базу»
 * (режим портала `on`/`shadow`, полная загрузка не старше 8 суток той же
 * группы, свежесть — короткая дочитка на входе), чтение базы и сверка — в
 * `KpiTaskStoreRun`, один на счёт. Режим `off` — только настройка портала,
 * к таблицам задач ни одного обращения. @Injectable без bitrix-состояния:
 * дочитку делает `KpiTaskStoreEntryDeltaService` (`PBXService.init` на
 * вызов).
 */
@Injectable()
export class KpiTaskStoreSource implements KpiTaskStoreSourcePort {
    private readonly logger = new Logger(KpiTaskStoreSource.name);

    constructor(
        private readonly settings: KpiTaskStoreSettingsReader,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly syncs: KpiTaskSyncRepository,
        private readonly facts: KpiTaskFactRepository,
        private readonly entry: KpiTaskStoreEntryDeltaService,
    ) {}

    begin(target: KpiTaskStoreTarget): KpiTaskStoreRunPort {
        return new KpiTaskStoreRun(
            {
                settings: this.settings,
                portals: this.portals,
                syncs: this.syncs,
                facts: this.facts,
                entry: this.entry,
                logger: this.logger,
            },
            target,
        );
    }
}
