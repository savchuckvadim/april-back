import { Injectable, NotFoundException } from '@nestjs/common';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import type { CabinetPortalRef } from '../../domain/cabinet-context';
import { ConnectionFlowFactsReader } from '../connection-flow/connection-flow-facts.reader';
import type { PortalFeatures } from './features.constants';
import { buildPortalFeatures } from './features.view';

/**
 * Вкладка портала «Возможности»: читает факты подключения и сохранённые
 * настройки портала, ответ собирает чистая функция
 * {@link buildPortalFeatures}. Только база, без вызовов Битрикс24.
 */
@Injectable()
export class CabinetFeaturesService {
    constructor(
        private readonly facts: ConnectionFlowFactsReader,
        private readonly settings: PortalAppSettingsService,
    ) {}

    async read(portal: CabinetPortalRef): Promise<PortalFeatures> {
        const [[facts], settings] = await Promise.all([
            this.facts.read([portal.id]),
            this.settings.listByPortal(Number(portal.id)),
        ]);
        if (!facts) throw new NotFoundException('Портал не найден');
        return buildPortalFeatures(facts, settings);
    }
}
