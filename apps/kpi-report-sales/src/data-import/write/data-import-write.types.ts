import type {
    ImportCompanyAction,
    ImportCompanyCreated,
} from '@lib/data-import';

/** Что сделано с компанией загрузки (запись в hash written). */
export interface DataImportWrittenCompany extends ImportCompanyCreated {
    action: ImportCompanyAction;
    /** Компания создана (create) или дописана (merge) успешно. */
    ok: boolean;
}

/** Ошибка или замечание по компании загрузки. */
export interface DataImportCompanyIssue {
    groupKey: string;
    title: string;
    rowNumbers: number[];
    message: string;
}

/** Итог записи загрузки (копится по пачкам, переживает продолжение). */
export interface DataImportWriteSummary {
    companies: number;
    created: number;
    merged: number;
    skipped: number;
    failed: number;
    contactsCreated: number;
    requisitesCreated: number;
    /** Ошибки команд: строка не записана целиком или частично. */
    errors: DataImportCompanyIssue[];
    /** Замечания: несколько совпадений, «в список не добавлено» и т.п. */
    warnings: DataImportCompanyIssue[];
    /** Замечания загрузки целиком (карта полей, шаблоны реквизитов). */
    preflightWarnings: string[];
    /** Нераспознанные конкуренты исходным текстом — расширить словарь. */
    unrecognizedCompetitors: string[];
    /** Откат не трогает дописанные поля существующих компаний. */
    note: string;
    startedAt: string;
    finishedAt: string | null;
}

/** Ход записи или отката (пишет только воркер). */
export interface DataImportWriteProgress {
    phase: 'write' | 'rollback';
    /** 0–100. */
    percent: number;
    /** Компаний обработано / всего (у отката — сущностей). */
    done: number;
    total: number;
    created: number;
    merged: number;
    skipped: number;
    failed: number;
    requests: number;
    updatedAt: string;
}

/** Итог отката. */
export interface DataImportRollbackSummary {
    contactsDeleted: number;
    companiesDeleted: number;
    requisitesDeleted: number;
    errors: string[];
    note: string;
    finishedAt: string;
}

export const DATA_IMPORT_MERGE_NOTE =
    'Откат удаляет только созданное этой загрузкой (компании, реквизиты, ' +
    'контакты с меткой загрузки). Поля, дописанные в уже существующие ' +
    'компании, откат не возвращает.';

export const emptyWriteSummary = (
    companies: number,
): DataImportWriteSummary => ({
    companies,
    created: 0,
    merged: 0,
    skipped: 0,
    failed: 0,
    contactsCreated: 0,
    requisitesCreated: 0,
    errors: [],
    warnings: [],
    preflightWarnings: [],
    unrecognizedCompetitors: [],
    note: DATA_IMPORT_MERGE_NOTE,
    startedAt: new Date().toISOString(),
    finishedAt: null,
});
