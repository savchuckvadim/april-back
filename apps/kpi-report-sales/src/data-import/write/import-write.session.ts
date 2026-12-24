import {
    buildCompanyCommands,
    companyOutcome,
    contactCommand,
    ImportCompanyCommands,
    ImportCompanyCreated,
    ImportCompanyDraft,
    ImportCompanyPlan,
    ImportExistingCompany,
    ImportRequisitePresets,
    ImportWriteFieldMap,
    IMPORT_COMPANY_ACTION,
    ImportBatchAnswers,
} from '@lib/data-import';
import { ImportBatchSender } from './import-batch.sender';
import { ImportMergeReader } from './import-merge.reader';
import { ImportRecovery } from './import-recovery';
import { DataImportWrittenCompany } from './data-import-write.types';

export interface ImportWriteInput {
    importId: string;
    companies: readonly ImportCompanyDraft[];
    plans: readonly ImportCompanyPlan[];
    map: ImportWriteFieldMap;
    presets: ImportRequisitePresets;
    /** Уже записанные компании — пропускаются. */
    written: ReadonlyMap<string, DataImportWrittenCompany>;
    /** Частично созданное (пачка в полёте до перезапуска). */
    recovered: ReadonlyMap<string, ImportCompanyCreated>;
    batchSize: number;
}

/** Одна компания, обработанная пачкой. */
export interface ImportWriteStep {
    groupKey: string;
    written: DataImportWrittenCompany | null;
    errors: string[];
    warnings: string[];
}

export interface ImportWriteHooks {
    isCancelled(): Promise<boolean>;
    /** Пачка уходит: запомнить её компании (проверка по метке после сбоя). */
    beforeBatch(groupKeys: readonly string[]): Promise<void>;
    /** Пачка обработана; false — остановиться (слот потерян). */
    afterBatch(steps: readonly ImportWriteStep[]): Promise<boolean>;
}

export type ImportWriteEnd = 'done' | 'cancelled' | 'stopped';

interface Group {
    plan: ImportCompanyPlan;
    company: ImportCompanyDraft;
    built: ImportCompanyCommands;
    before: ImportCompanyCreated;
}

const NOTHING: ImportCompanyCreated = {
    companyId: null,
    requisiteId: null,
    contactIds: {},
};

/**
 * Запись загрузки: компании окнами, группа компании (компания → реквизит
 * → контакты) целиком в одной пачке ≤ batchSize команд. Недошедшая пачка —
 * проверка по метке и один повтор только недостающего; второй сбой —
 * исключение (загрузку можно продолжить). Не @Injectable: держит
 * отправитель своего домена.
 */
export class ImportWriteSession {
    private readonly byKey: Map<string, ImportCompanyDraft>;
    private readonly existing = new Map<number, ImportExistingCompany>();

    constructor(
        private readonly input: ImportWriteInput,
        private readonly sender: ImportBatchSender,
        private readonly mergeReader: ImportMergeReader,
        private readonly recovery: ImportRecovery,
        private readonly hooks: ImportWriteHooks,
    ) {
        this.byKey = new Map(input.companies.map(c => [c.groupKey, c]));
    }

    async run(): Promise<ImportWriteEnd> {
        const pending = this.input.plans.filter(
            plan => !this.input.written.has(plan.groupKey),
        );
        let at = 0;
        while (at < pending.length) {
            if (await this.hooks.isCancelled()) return 'cancelled';
            const window = pending.slice(at, at + this.input.batchSize);
            await this.readExisting(window);
            const steps: ImportWriteStep[] = [];
            const groups: Group[] = [];
            let size = 0;
            let consumed = 0;
            for (const plan of window) {
                const group = this.group(
                    plan,
                    this.input.recovered.get(plan.groupKey) ?? NOTHING,
                );
                const count = group.built.commands.length;
                if (groups.length && size + count > this.input.batchSize) break;
                consumed++;
                if (!count && !group.built.deferredContacts.length) {
                    steps.push(this.idleStep(group));
                    continue;
                }
                groups.push(group);
                size += count;
            }
            at += consumed;
            steps.push(...(await this.sendGroups(groups)));
            if (!(await this.hooks.afterBatch(steps))) return 'stopped';
        }
        return 'done';
    }

    private group(
        plan: ImportCompanyPlan,
        before: ImportCompanyCreated,
    ): Group {
        const company = this.byKey.get(plan.groupKey);
        if (!company)
            throw new Error(`Компания ${plan.groupKey} не найдена в разборе`);
        const built = buildCompanyCommands({
            company,
            plan,
            importId: this.input.importId,
            map: this.input.map,
            presets: this.input.presets,
            existing: plan.targetCompanyId
                ? (this.existing.get(plan.targetCompanyId) ?? null)
                : null,
            created: before,
            maxCommands: this.input.batchSize,
        });
        return { plan, company, built, before };
    }

    /** Пропуск, нечего дописывать, или не во что дописать. */
    private idleStep(group: Group): ImportWriteStep {
        const { plan, built } = group;
        const missing =
            plan.action === IMPORT_COMPANY_ACTION.merge &&
            !this.existing.has(plan.targetCompanyId ?? 0);
        return {
            groupKey: plan.groupKey,
            written: missing
                ? null
                : { action: plan.action, ok: true, ...group.before },
            errors: missing ? built.warnings : [],
            warnings: missing
                ? plan.warnings
                : [...plan.warnings, ...built.warnings],
        };
    }

    private async readExisting(
        window: readonly ImportCompanyPlan[],
    ): Promise<void> {
        const ids = window
            .filter(
                plan =>
                    plan.action === IMPORT_COMPANY_ACTION.merge &&
                    plan.targetCompanyId,
            )
            .map(plan => plan.targetCompanyId as number)
            .filter(id => !this.existing.has(id));
        const read = await this.mergeReader.read(ids, this.input.map);
        read.forEach((company, id) => this.existing.set(id, company));
    }

    private async sendGroups(groups: Group[]): Promise<ImportWriteStep[]> {
        if (!groups.length) return [];
        await this.hooks.beforeBatch(groups.map(g => g.plan.groupKey));
        let answers: ImportBatchAnswers;
        try {
            answers = await this.sender.send(
                groups.flatMap(g => g.built.commands),
            );
        } catch {
            // Пачка могла выполниться: что создано — узнаём по метке и
            // досылаем только недостающее, один раз.
            const found = await this.recovery.find(
                groups.map(g => ({ plan: g.plan, company: g.company })),
            );
            groups = groups.map(g =>
                this.group(g.plan, found.get(g.plan.groupKey) ?? g.before),
            );
            answers = await this.sender.send(
                groups.flatMap(g => g.built.commands),
            );
        }
        const steps: ImportWriteStep[] = [];
        const orphans: number[] = [];
        for (const group of groups) {
            const outcome = companyOutcome(
                group.built.commands,
                answers,
                group.before,
            );
            orphans.push(...outcome.orphanContactIds);
            const errors = [...outcome.errors];
            const { created } = outcome;
            if (group.plan.action === IMPORT_COMPANY_ACTION.merge) {
                // Дописывали в компанию портала — её ID и запоминаем.
                created.companyId = group.plan.targetCompanyId;
            }
            if (created.companyId && group.built.deferredContacts.length) {
                errors.push(...(await this.sendDeferred(group, created)));
            }
            steps.push({
                groupKey: group.plan.groupKey,
                written: writtenOf(group, created, answers),
                errors,
                warnings: [...group.plan.warnings, ...group.built.warnings],
            });
        }
        if (orphans.length) await this.deleteOrphans(orphans);
        return steps;
    }

    /** Контакты, не влезшие в группу: с настоящим ID компании. */
    private async sendDeferred(
        group: Group,
        created: ImportCompanyCreated,
    ): Promise<string[]> {
        const companyId = created.companyId as number;
        const responsibleId =
            group.plan.action === IMPORT_COMPANY_ACTION.merge
                ? (this.existing.get(companyId)?.assignedById ?? null)
                : group.plan.responsibleId;
        const commands = group.built.deferredContacts.map(contact =>
            contactCommand(
                this.input.importId,
                group.plan.index,
                contact,
                companyId,
                responsibleId,
                this.input.map,
            ),
        );
        const answers = await this.sender.sendAll(
            commands,
            this.input.batchSize,
        );
        const outcome = companyOutcome(commands, answers, created);
        Object.assign(created.contactIds, outcome.created.contactIds);
        return outcome.errors;
    }

    /** Контакты без компании (компания не создалась) — удалить сразу. */
    private async deleteOrphans(ids: readonly number[]): Promise<void> {
        await this.sender
            .sendAll(
                ids.map((id, i) => ({
                    cmd: `x${i}`,
                    method: 'crm.contact.delete',
                    params: { id },
                })),
                this.input.batchSize,
            )
            .catch(() => undefined);
    }
}

/**
 * Отметка «записано». Не отмечаем, только если ничего не создано и не
 * дописано, — продолжение попробует компанию ещё раз. Создано хоть что-то
 * — отмечаем: повтор задвоил бы контакты (ошибки остаются в итоге).
 */
function writtenOf(
    group: Group,
    created: ImportCompanyCreated,
    answers: ImportBatchAnswers,
): DataImportWrittenCompany | null {
    const { action } = group.plan;
    const contacts = Object.keys(created.contactIds).length;
    if (action !== IMPORT_COMPANY_ACTION.merge) {
        return created.companyId ? { action, ok: true, ...created } : null;
    }
    const update = group.built.commands.find(c => c.role === 'update');
    const updateOk = !update || !answers.errors.has(update.cmd);
    if (!updateOk && !contacts) return null;
    return { action, ok: updateOk, ...created };
}
