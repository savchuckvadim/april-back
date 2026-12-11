import { ImportCompanyDraft, IMPORT_COMPANY_ACTION } from '@lib/data-import';
import { DATA_IMPORT_SUMMARY_ITEMS_MAX } from '../constants/data-import.const';
import {
    DataImportCompanyIssue,
    DataImportWriteProgress,
    DataImportWriteSummary,
} from './data-import-write.types';
import { ImportWriteStep } from './import-write.session';

const push = (
    list: DataImportCompanyIssue[],
    company: ImportCompanyDraft | undefined,
    groupKey: string,
    messages: readonly string[],
): void => {
    for (const message of messages) {
        if (list.length >= DATA_IMPORT_SUMMARY_ITEMS_MAX) return;
        list.push({
            groupKey,
            title: company?.title ?? groupKey,
            rowNumbers: company?.rowNumbers ?? [],
            message,
        });
    }
};

/** Шаги пачки → счётчики и замечания итога. */
export function applyWriteSteps(
    summary: DataImportWriteSummary,
    steps: readonly ImportWriteStep[],
    byKey: ReadonlyMap<string, ImportCompanyDraft>,
): void {
    for (const step of steps) {
        const company = byKey.get(step.groupKey);
        push(summary.errors, company, step.groupKey, step.errors);
        push(summary.warnings, company, step.groupKey, step.warnings);
        const written = step.written;
        if (!written) {
            summary.failed += 1;
            continue;
        }
        if (written.action === IMPORT_COMPANY_ACTION.skip) summary.skipped += 1;
        else if (written.action === IMPORT_COMPANY_ACTION.merge) {
            if (written.ok) summary.merged += 1;
            else summary.failed += 1;
        } else summary.created += 1;
        if (
            written.action === IMPORT_COMPANY_ACTION.create &&
            written.requisiteId
        )
            summary.requisitesCreated += 1;
        summary.contactsCreated += Object.keys(written.contactIds).length;
    }
}

/** Нераспознанные конкуренты загрузки (исходный текст, без повторов). */
export function unrecognizedCompetitors(
    companies: readonly ImportCompanyDraft[],
): string[] {
    const seen = new Map<string, string>();
    for (const company of companies) {
        for (const match of company.competitors) {
            if (!match.recognized) seen.set(match.raw.toLowerCase(), match.raw);
        }
    }
    return [...seen.values()].slice(0, DATA_IMPORT_SUMMARY_ITEMS_MAX);
}

/** Итог → ход записи для интерфейса. */
export function writeProgressOf(
    summary: DataImportWriteSummary,
    done: number,
    requests: number,
): DataImportWriteProgress {
    const total = summary.companies;
    return {
        phase: 'write',
        percent: total ? Math.min(100, Math.floor((done / total) * 100)) : 100,
        done,
        total,
        created: summary.created,
        merged: summary.merged,
        skipped: summary.skipped,
        failed: summary.failed,
        requests,
        updatedAt: new Date().toISOString(),
    };
}

/** Текст в колокольчик Битрикса: без кодов, по-человечески. */
export function writeBellMessage(
    fileName: string,
    summary: DataImportWriteSummary,
    end: 'done' | 'cancelled' | 'failed',
    error?: string,
): string {
    const head =
        end === 'done'
            ? `Загрузка клиентов из файла «${fileName}» завершена.`
            : end === 'cancelled'
              ? `Загрузка клиентов из файла «${fileName}» остановлена — её можно продолжить.`
              : `Загрузка клиентов из файла «${fileName}» прервалась: ${error ?? 'ошибка'}. Её можно продолжить.`;
    const counts =
        `Создано компаний: ${summary.created}, дописано: ${summary.merged}, ` +
        `пропущено: ${summary.skipped}, с ошибками: ${summary.failed}. ` +
        `Контактов создано: ${summary.contactsCreated}.`;
    const competitors = summary.unrecognizedCompetitors.length
        ? ` Не распознаны конкуренты: ${summary.unrecognizedCompetitors.length} — записаны как «Другое».`
        : '';
    return `${head} ${counts}${competitors}`;
}
