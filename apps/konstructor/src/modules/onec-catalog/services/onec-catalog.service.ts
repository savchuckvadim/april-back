import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PageSlice, PageWindow } from '@lib/shared';
import { ProviderService } from '@lib/portal-lib/konstructor/provider';
import {
    invoiceManagerId,
    type IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';
import {
    OnecCatalogItemFilter,
    OnecCatalogItemPatch,
    OnecCatalogRepository,
    OnecCatalogSummary,
    OnecMappableEntity,
} from '../repositories/onec-catalog.repository';
import {
    CatalogImportReport,
    CatalogImportSection,
    MovedMapping,
    ONEC_CATALOG,
    ONEC_MAPPING_ENTITY,
    ONEC_MAPPING_TARGETS,
    OnecCatalogItem,
    OnecItemRef,
    OnecMapping,
    OnecMappingEntity,
    SINGLE_TARGET_ENTITIES,
} from '../type/onec-catalog.type';
import { OnecManagerNamesService } from './onec-manager-names.service';
import { parseOnecCatalogJson } from '../lib/parse-onec-catalog-json';
import { planCatalogImport } from '../lib/plan-catalog-import';
import {
    suggestByInn,
    suggestByName,
    suggestContractKind,
} from '../lib/suggest-onec-item';

/** Ячейка соответствия: справочник 1С, текущий выбор и подсказка. */
export interface OnecMappingCell {
    readonly catalog: string;
    readonly current: OnecItemRef | null;
    readonly source: 'auto' | 'manual' | null;
    readonly suggestion: OnecItemRef | null;
}

/** Строка экрана соответствий: наша запись и её ячейки. */
export interface OnecMappingRow {
    readonly entityType: OnecMappingEntity;
    readonly entityCode: string;
    readonly entityName: string;
    readonly hint: string | null;
    readonly cells: readonly OnecMappingCell[];
}

/** Что пишет экран соответствий: наш код, справочник, элемент (null — снять). */
export interface OnecMappingChange {
    readonly entityCode: string;
    readonly catalog: string;
    readonly itemKey: string | null;
}

/** GUID 1С для счёта: что сопоставлено и чего не хватает. */
export interface OnecInvoiceMapping {
    readonly organization: OnecItemRef | null;
    readonly complect: OnecItemRef | null;
    readonly carrier: OnecItemRef | null;
    readonly placement: OnecItemRef | null;
    readonly delivery: OnecItemRef | null;
    readonly periodicity: OnecItemRef | null;
    readonly contractKind: OnecItemRef | null;
    readonly manager: OnecItemRef | null;
    readonly blocks: ReadonlyArray<{
        readonly code: string;
        readonly name: string | null;
        readonly ref: OnecItemRef | null;
    }>;
    /** Что не сопоставлено, словами: «комплект buh», «поставка internet_std: размещение». */
    readonly unmapped: readonly string[];
}

const toRef = (item: OnecCatalogItem | null | undefined): OnecItemRef | null =>
    item
        ? {
              catalog: item.catalog,
              itemKey: item.itemKey,
              guid: item.guid,
              code: item.code,
              name: item.name,
              removed: Boolean(item.removedAt),
          }
        : null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const textOf = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : null;

/**
 * Легаси-номер комплекта из набора снимка: первая строка Гаранта, она главная.
 * У «Бухгалтера» номер 0, и тот же 0 стоит у строк без комплекта (Legal Tech,
 * консалтинг, СТАР), поэтому другие группы набора не читаются.
 */
const mainComplectNumber = (set: unknown): number | null => {
    const rows = isRecord(set) && isRecord(set.rows) ? set.rows.garant : null;
    if (!Array.isArray(rows)) return null;
    for (const row of rows as unknown[]) {
        const raw =
            isRecord(row) && isRecord(row.complect)
                ? row.complect.number
                : null;
        // null и пустая строка через Number стали бы нулём, «Бухгалтером»
        const number = raw === null || raw === '' ? NaN : Number(raw);
        if (Number.isInteger(number) && number >= 0) return number;
    }
    return null;
};

/** Выбранные блоки наполнения из снимка: группы → блоки с кодом. */
const checkedBlocks = (
    complect: unknown,
): Array<{ code: string; name: string | null }> => {
    if (!Array.isArray(complect)) return [];
    const blocks: Array<{ code: string; name: string | null }> = [];
    for (const group of complect) {
        if (!isRecord(group) || !Array.isArray(group.value)) continue;
        for (const block of group.value) {
            if (!isRecord(block) || block.checked === false) continue;
            const code = textOf(block.code);
            if (code) {
                blocks.push({
                    code,
                    name: textOf(block.title) ?? textOf(block.name),
                });
            }
        }
    }
    return blocks;
};

/**
 * Справочники 1С портала и соответствия нашему каталогу: загрузка выгрузки
 * бухгалтера, ручная правка, автоподбор и GUID для детализации счёта.
 */
@Injectable()
export class OnecCatalogService {
    private readonly logger = new Logger('1С: обмен');

    constructor(
        private readonly repository: OnecCatalogRepository,
        private readonly providers: ProviderService,
        private readonly managerNames: OnecManagerNamesService,
    ) {}

    /** Домен портала: для журнала обмена в Telegram. */
    portalDomain(portalId: number): Promise<string | null> {
        return this.repository.findPortalDomain(portalId);
    }

    summary(portalId: number): Promise<OnecCatalogSummary[]> {
        return this.repository.summary(portalId);
    }

    listItems(
        portalId: number,
        filter: OnecCatalogItemFilter,
        window: PageWindow,
    ): Promise<PageSlice<OnecCatalogItem>> {
        return this.repository.listItems(portalId, filter, window);
    }

    async updateItem(
        portalId: number,
        id: string,
        patch: OnecCatalogItemPatch,
    ): Promise<OnecCatalogItem | null> {
        const item = await this.repository.updateItem(portalId, id, patch);
        if (item) {
            const domain = await this.repository.findPortalDomain(portalId);
            this.logger.log(
                `${domain ?? portalId}: справочник 1С «${item.catalog}» — элемент ${item.itemKey} поправлен вручную: ${item.code ?? '—'} «${item.name}»${patch.restore ? ', восстановлен' : ''}`,
                { telegram: true, domain: domain ?? undefined, onec: true },
            );
        }
        return item;
    }

    /**
     * Загрузка выгрузки бухгалтера. Каждый справочник — своей транзакцией:
     * новые, изменённые, исчезнувшие (removed_at), вернувшиеся. Соответствия
     * исчезнувших элементов переезжают на элемент с тем же кодом и именем.
     * `dryRun` — только отчёт.
     *
     * @throws Error файл не JSON или не объект справочников
     */
    async import(
        portalId: number,
        file: Buffer | string,
        dryRun: boolean,
    ): Promise<CatalogImportReport> {
        const parsed = parseOnecCatalogJson(file);
        const known = new Set<string>(Object.values(ONEC_CATALOG));
        const sections: CatalogImportSection[] = [];
        const movedMappings: MovedMapping[] = [];

        for (const [catalog, items] of parsed.catalogs) {
            const existing = await this.repository.itemsOf(portalId, [catalog]);
            const plan = planCatalogImport(catalog, items, existing);
            sections.push(plan.section);
            if (plan.moved.length) {
                const affected = await this.repository.mappingsByItems(
                    portalId,
                    catalog,
                    plan.moved.map(move => move.fromKey),
                );
                for (const mapping of affected) {
                    const move = plan.moved.find(
                        entry => entry.fromKey === mapping.itemKey,
                    );
                    if (move) {
                        movedMappings.push({
                            entityType: mapping.entityType,
                            entityCode: mapping.entityCode,
                            catalog,
                            fromKey: move.fromKey,
                            toKey: move.toKey,
                            name: move.name,
                        });
                    }
                }
            }
            if (!dryRun) {
                await this.repository.applyImport(portalId, plan);
            }
        }

        const report: CatalogImportReport = {
            dryRun,
            sections,
            unknownCatalogs: [...parsed.catalogs.keys()].filter(
                catalog => !known.has(catalog),
            ),
            skipped: parsed.skipped,
            movedMappings,
        };
        const domain = await this.repository.findPortalDomain(portalId);
        this.logger.log(
            `${domain ?? portalId}: справочники 1С ${dryRun ? 'проверены (без записи)' : 'загружены'}` +
                `\n${sections.map(section => `${section.catalog}: +${section.created}, изменено ${section.updated}, удалено ${section.removed}, вернулось ${section.restored}, без изменений ${section.unchanged}`).join('\n')}` +
                (report.unknownCatalogs.length
                    ? `\nнезнакомые справочники: ${report.unknownCatalogs.join(', ')}`
                    : '') +
                (report.skipped.length
                    ? `\nпропущено записей: ${report.skipped.length}`
                    : '') +
                (movedMappings.length
                    ? `\nсоответствия переехали на новый guid: ${movedMappings.map(move => `${move.entityType} ${move.entityCode} «${move.name}»`).join('; ')}`
                    : ''),
            { telegram: true, domain: domain ?? undefined, onec: true },
        );
        return report;
    }

    /** Строки экрана соответствий типа: наши записи, текущий выбор, подсказки. */
    async mappingRows(
        portalId: number,
        entityType: OnecMappingEntity,
    ): Promise<OnecMappingRow[]> {
        const targets = ONEC_MAPPING_TARGETS[entityType];
        const [entities, mappings, items] = await Promise.all([
            this.entitiesOf(portalId, entityType),
            this.repository.mappings(portalId, entityType),
            this.repository.itemsOf(portalId, targets),
        ]);
        const itemByKey = new Map(
            items.map(item => [`${item.catalog}|${item.itemKey}`, item]),
        );
        const single = SINGLE_TARGET_ENTITIES.includes(entityType);

        return entities.map(entity => {
            const own = mappings.filter(
                mapping => mapping.entityCode === entity.code,
            );
            const cellOf = (catalog: string, mapping?: OnecMapping) => {
                const catalogItems = items.filter(item =>
                    single
                        ? targets.includes(item.catalog)
                        : item.catalog === catalog,
                );
                const suggestion = this.suggest(
                    entityType,
                    entity,
                    catalogItems,
                );
                return {
                    catalog: mapping?.catalog ?? suggestion?.catalog ?? catalog,
                    current: mapping
                        ? (toRef(
                              itemByKey.get(
                                  `${mapping.catalog}|${mapping.itemKey}`,
                              ),
                          ) ?? {
                              catalog: mapping.catalog,
                              itemKey: mapping.itemKey,
                              guid: null,
                              code: null,
                              name: '(элемента нет в справочнике)',
                              removed: true,
                          })
                        : null,
                    source: mapping?.source ?? null,
                    suggestion: toRef(suggestion),
                };
            };
            const cells = single
                ? [cellOf(targets[0], own[0])]
                : targets.map(catalog =>
                      cellOf(
                          catalog,
                          own.find(mapping => mapping.catalog === catalog),
                      ),
                  );
            return {
                entityType,
                entityCode: entity.code,
                entityName: entity.name,
                hint: entity.hint,
                cells,
            };
        });
    }

    /** Записать соответствия руками (itemKey null — снять). */
    async writeMappings(
        portalId: number,
        entityType: OnecMappingEntity,
        changes: readonly OnecMappingChange[],
    ): Promise<number> {
        await this.assertMappingTargets(portalId, entityType, changes);
        const written = await this.repository.writeMappings(
            portalId,
            entityType,
            changes.map(change => ({ ...change, source: 'manual' as const })),
            SINGLE_TARGET_ENTITIES.includes(entityType),
        );
        const domain = await this.repository.findPortalDomain(portalId);
        this.logger.log(
            `${domain ?? portalId}: соответствия 1С «${entityType}» поправлены вручную: ${changes.map(change => `${change.entityCode} → ${change.itemKey ? `${change.catalog} ${change.itemKey}` : 'снято'}`).join('; ')}`,
            { telegram: true, domain: domain ?? undefined, onec: true },
        );
        return written;
    }

    /** Заполнить пустые соответствия подсказками автоподбора. Сколько заполнено. */
    async autoFill(
        portalId: number,
        entityType: OnecMappingEntity,
    ): Promise<number> {
        const rows = await this.mappingRows(portalId, entityType);
        const changes = rows.flatMap(row =>
            row.cells
                .filter(cell => !cell.current && cell.suggestion)
                .map(cell => ({
                    entityCode: row.entityCode,
                    catalog: cell.suggestion?.catalog ?? cell.catalog,
                    itemKey: cell.suggestion?.itemKey ?? null,
                    source: 'auto' as const,
                })),
        );
        if (!changes.length) return 0;
        const written = await this.repository.writeMappings(
            portalId,
            entityType,
            changes,
            SINGLE_TARGET_ENTITIES.includes(entityType),
        );
        const domain = await this.repository.findPortalDomain(portalId);
        this.logger.log(
            `${domain ?? portalId}: соответствия 1С «${entityType}» заполнены подсказками: ${written}`,
            { telegram: true, domain: domain ?? undefined, onec: true },
        );
        return written;
    }

    /**
     * GUID 1С для счёта: организация, комплект, четыре поля поставки, вид
     * договора, менеджер, блоки. Где соответствия нет — null и строка в
     * `unmapped`. Организация без соответствия ищется по ИНН поставщика.
     */
    async resolveInvoice(invoice: IssuedInvoice): Promise<OnecInvoiceMapping> {
        const allTargets = [
            ...new Set(Object.values(ONEC_MAPPING_TARGETS).flat()),
        ];
        const [mappings, items] = await Promise.all([
            this.repository.mappings(invoice.portalId),
            this.repository.itemsOf(invoice.portalId, allTargets),
        ]);
        const itemByKey = new Map(
            items.map(item => [`${item.catalog}|${item.itemKey}`, item]),
        );
        const mapped = (
            entityType: OnecMappingEntity,
            code: string | null,
            catalog?: string,
        ): OnecItemRef | null => {
            if (!code) return null;
            const mapping = mappings.find(
                entry =>
                    entry.entityType === entityType &&
                    entry.entityCode === code &&
                    (!catalog || entry.catalog === catalog),
            );
            return mapping
                ? toRef(itemByKey.get(`${mapping.catalog}|${mapping.itemKey}`))
                : null;
        };
        const unmapped: string[] = [];
        const need = (ref: OnecItemRef | null, label: string) => {
            if (!ref) unmapped.push(label);
            return ref;
        };

        const snapshot = invoice.snapshot;
        const supply = isRecord(snapshot?.supply) ? snapshot.supply : {};
        const supplyCode = textOf(supply.code);
        const supplyType = textOf(supply.type) ?? 'internet';
        const budget = invoice.clientType === 'org_state';
        const managerId = invoiceManagerId(invoice);
        const complectNumber = mainComplectNumber(snapshot?.set);
        const complectCode =
            complectNumber === null
                ? null
                : await this.repository.complectCodeByNumber(complectNumber);

        const organization = need(
            mapped(
                ONEC_MAPPING_ENTITY.provider,
                String(invoice.providerRqId),
            ) ??
                toRef(
                    suggestByInn(
                        invoice.providerInn,
                        items.filter(
                            item => item.catalog === ONEC_CATALOG.organizations,
                        ),
                    ),
                ),
            `организация (ИНН ${invoice.providerInn ?? '—'})`,
        );
        const supplyRef = (catalog: string) =>
            need(
                mapped(ONEC_MAPPING_ENTITY.supply, supplyCode, catalog),
                `поставка ${supplyCode ?? '—'}: ${catalog}`,
            );
        const blocks = checkedBlocks(snapshot?.complect).map(block => ({
            ...block,
            ref: need(
                mapped(ONEC_MAPPING_ENTITY.infoblock, block.code),
                `блок ${block.code}`,
            ),
        }));

        return {
            organization,
            complect: need(
                mapped(ONEC_MAPPING_ENTITY.complect, complectCode),
                `комплект ${complectCode ?? invoice.complectTitle ?? '—'}`,
            ),
            carrier: supplyRef(ONEC_CATALOG.carrier),
            placement: supplyRef(ONEC_CATALOG.placement),
            delivery: supplyRef(ONEC_CATALOG.delivery),
            periodicity: supplyRef(ONEC_CATALOG.periodicity),
            contractKind: need(
                mapped(
                    ONEC_MAPPING_ENTITY.contractKind,
                    `${supplyType}:${budget ? 'budget' : 'common'}`,
                ),
                `вид договора ${supplyType}:${budget ? 'budget' : 'common'}`,
            ),
            // менеджер счёта: ответственный сделки; у старых строк — кто выставил
            manager: need(
                mapped(
                    ONEC_MAPPING_ENTITY.manager,
                    managerId ? String(managerId) : null,
                ),
                `менеджер ${managerId ?? '—'}`,
            ),
            blocks,
            unmapped,
        };
    }

    /**
     * Соответствие ссылается на элемент внешним ключом: справочник должен
     * подходить сущности, а элемент — быть в этом справочнике портала и не
     * быть папкой. Иначе 400 с понятной причиной вместо ошибки базы.
     */
    private async assertMappingTargets(
        portalId: number,
        entityType: OnecMappingEntity,
        changes: readonly OnecMappingChange[],
    ): Promise<void> {
        const targets = ONEC_MAPPING_TARGETS[entityType];
        const items = await this.repository.itemsOf(portalId, targets);
        const byKey = new Map(
            items.map(item => [`${item.catalog}|${item.itemKey}`, item]),
        );
        for (const change of changes) {
            if (!targets.includes(change.catalog)) {
                throw new BadRequestException(
                    `Справочник «${change.catalog}» не подходит для «${entityType}»: ожидается ${targets.join(', ')}`,
                );
            }
            if (!change.itemKey) continue;
            const item = byKey.get(`${change.catalog}|${change.itemKey}`);
            if (!item) {
                throw new BadRequestException(
                    `В справочнике «${change.catalog}» нет элемента ${change.itemKey}`,
                );
            }
            if (item.isFolder) {
                throw new BadRequestException(
                    `«${item.name}» — папка справочника «${change.catalog}», выберите элемент`,
                );
            }
        }
    }

    private suggest(
        entityType: OnecMappingEntity,
        entity: OnecMappableEntity,
        items: readonly OnecCatalogItem[],
    ): OnecCatalogItem | null {
        if (entityType === ONEC_MAPPING_ENTITY.provider) {
            return suggestByInn(entity.inn, items);
        }
        if (entityType === ONEC_MAPPING_ENTITY.contractKind) {
            const [supplyType, kind] = entity.code.split(':');
            return suggestContractKind(supplyType, kind === 'budget', items);
        }
        return suggestByName(entity.names, items);
    }

    /**
     * Менеджеры из счетов; имена берём у сотрудников портала (кэш на сутки).
     * Портал недоступен: остаются имена из слепков счетов или «Сотрудник N».
     */
    private async managersWithPortalNames(
        portalId: number,
    ): Promise<OnecMappableEntity[]> {
        const managers = await this.repository.managers(portalId);
        if (!managers.length) return managers;
        const domain = await this.repository.findPortalDomain(portalId);
        if (!domain) return managers;
        const names = await this.managerNames.resolve(
            domain,
            managers.map(manager => Number(manager.code)),
        );
        return managers.map(manager => {
            const portalName = names[Number(manager.code)];
            if (!portalName) return manager;
            return {
                ...manager,
                name: portalName,
                // в 1С менеджеры записаны по имени: подсказка по полному и по первому слову
                names: [
                    portalName,
                    portalName.split(/\s+/)[0],
                    ...manager.names,
                ],
            };
        });
    }

    private async entitiesOf(
        portalId: number,
        entityType: OnecMappingEntity,
    ): Promise<OnecMappableEntity[]> {
        switch (entityType) {
            case ONEC_MAPPING_ENTITY.complect:
                return this.repository.complects();
            case ONEC_MAPPING_ENTITY.supply:
                return this.repository.supplies();
            case ONEC_MAPPING_ENTITY.infoblock:
                return this.repository.infoblocks();
            case ONEC_MAPPING_ENTITY.manager:
                return this.managersWithPortalNames(portalId);
            case ONEC_MAPPING_ENTITY.contractKind: {
                const types = await this.repository.supplyTypes();
                return types.flatMap(type => [
                    {
                        code: `${type}:common`,
                        name: `${type} — коммерция`,
                        names: [],
                        hint: null,
                    },
                    {
                        code: `${type}:budget`,
                        name: `${type} — бюджет`,
                        names: [],
                        hint: null,
                    },
                ]);
            }
            case ONEC_MAPPING_ENTITY.provider: {
                const domain = await this.repository.findPortalDomain(portalId);
                const providers = domain
                    ? ((await this.providers.findByDomain(domain)) ?? [])
                    : [];
                return providers.map(provider => ({
                    code: String(provider.rq.id),
                    name:
                        provider.rq.fullname ||
                        provider.rq.name ||
                        provider.name,
                    names: [provider.rq.fullname, provider.rq.name],
                    hint: provider.rq.inn ? `ИНН ${provider.rq.inn}` : null,
                    inn: provider.rq.inn ?? null,
                }));
            }
            default:
                return [];
        }
    }
}
