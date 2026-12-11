import { ImportCompanyCreated, ImportWriteCommand } from './import-write.types';

/** Ответ одной HTTP-пачки batch (то, что нам из него нужно). */
export interface ImportBatchChunk {
    result?: unknown;
    result_error?: unknown;
}

/** Ответы команд пачки: cmd → результат или текст ошибки. */
export interface ImportBatchAnswers {
    results: Map<string, unknown>;
    errors: Map<string, string>;
}

export function collectBatchAnswers(
    chunks: readonly ImportBatchChunk[],
): ImportBatchAnswers {
    const answers: ImportBatchAnswers = {
        results: new Map(),
        errors: new Map(),
    };
    for (const chunk of chunks) {
        const rows = chunk?.result;
        if (rows && typeof rows === 'object' && !Array.isArray(rows)) {
            for (const [cmd, value] of Object.entries(rows)) {
                answers.results.set(cmd, value);
            }
        }
        const errors = chunk?.result_error;
        if (errors && typeof errors === 'object' && !Array.isArray(errors)) {
            for (const [cmd, error] of Object.entries(errors)) {
                answers.errors.set(cmd, batchErrorText(error));
            }
        }
    }
    return answers;
}

export function batchErrorText(error: unknown): string {
    if (error && typeof error === 'object') {
        const { error_description: description, error: code } = error as {
            error_description?: unknown;
            error?: unknown;
        };
        if (typeof description === 'string' && description) return description;
        if (typeof code === 'string' && code) return code;
    }
    return String(error);
}

/** ID созданной сущности из ответа *.add (число или строка). */
export function createdId(value: unknown): number | null {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

/** Итог группы компании после пачки. */
export interface ImportCompanyOutcome {
    created: ImportCompanyCreated;
    /** Компания создана этой пачкой. */
    companyCreated: boolean;
    /** Дописывание выполнено (merge). */
    updated: boolean;
    contactsCreated: number;
    errors: string[];
    /**
     * Контакты, созданные, когда компания не создалась: висят без компании
     * (подстановка `$result` пустая) — их надо удалить сразу.
     */
    orphanContactIds: number[];
}

const ROLE_LABEL: Record<ImportWriteCommand['role'], string> = {
    company: 'Компания',
    update: 'Дописывание компании',
    requisite: 'Реквизит',
    address: 'Юр. адрес',
    contact: 'Контакт',
};

/** Команды группы + ответы пачки → что создано и что упало. */
export function companyOutcome(
    commands: readonly ImportWriteCommand[],
    answers: ImportBatchAnswers,
    before: ImportCompanyCreated,
): ImportCompanyOutcome {
    const created: ImportCompanyCreated = {
        companyId: before.companyId,
        requisiteId: before.requisiteId,
        contactIds: { ...before.contactIds },
    };
    const outcome: ImportCompanyOutcome = {
        created,
        companyCreated: false,
        updated: false,
        contactsCreated: 0,
        errors: [],
        orphanContactIds: [],
    };
    const companyFailed = commands.some(
        command => command.role === 'company' && !answerOk(command, answers),
    );
    for (const command of commands) {
        const error = answers.errors.get(command.cmd);
        const value = answers.results.get(command.cmd);
        if (error || value === undefined || value === false) {
            const label = ROLE_LABEL[command.role];
            const row = command.rowNumber
                ? ` (строка ${command.rowNumber})`
                : '';
            outcome.errors.push(
                `${label}${row}: ${error ?? 'Битрикс не выполнил команду'}`,
            );
            continue;
        }
        const id = createdId(value);
        if (command.role === 'company') {
            created.companyId = id;
            outcome.companyCreated = id !== null;
        } else if (command.role === 'update') {
            outcome.updated = true;
        } else if (command.role === 'requisite') {
            created.requisiteId = id;
        } else if (command.role === 'contact' && id && command.rowNumber) {
            if (companyFailed) {
                outcome.orphanContactIds.push(id);
                continue;
            }
            created.contactIds[command.rowNumber] = id;
            outcome.contactsCreated += 1;
        }
    }
    return outcome;
}

function answerOk(
    command: ImportWriteCommand,
    answers: ImportBatchAnswers,
): boolean {
    return (
        !answers.errors.has(command.cmd) &&
        createdId(answers.results.get(command.cmd)) !== null
    );
}
