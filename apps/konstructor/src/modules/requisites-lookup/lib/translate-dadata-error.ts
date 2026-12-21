import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    DadataAuthError,
    DadataError,
    DadataKeyNotConfiguredError,
    DadataRateLimitError,
    DadataValidationError,
} from '@lib/dadata';
import {
    REQUISITES_ERROR_CODES,
    REQUISITES_MESSAGES,
    type RequisitesErrorCode,
} from './requisites-lookup.const';

/** Ответ менеджеру и как писать сбой в лог. */
export interface TranslatedError {
    exception: UserInputException;
    /** Сбой настройки или сервиса: в лог error (не чаще окна на вид сбоя). */
    isIncident: boolean;
}

const input = (
    code: RequisitesErrorCode,
    message: string,
    isIncident: boolean,
): TranslatedError => ({
    exception: new UserInputException(message, { code }),
    isIncident,
});

/**
 * Ошибка библиотеки DaData в ответ менеджеру. Любой сбой отдаётся как
 * UserInputException (400 с кодом в теле): фильтр приложения не печатает для
 * неё многострочный блок с разбором стека и не шлёт тревогу. Сам сбой виден
 * в логе одной строкой.
 *
 * DaData: 403 значит «нет такого ключа, не подтверждена почта или исчерпан
 * суточный лимит», 429 только всплеск запросов в секунду. Ошибка не из
 * библиотеки (например TypeError в маппере) сюда не попадает: вернётся
 * undefined, и вызывающий пробросит её как есть.
 *
 * @param totalNearLimit наш общий суточный счётчик близок к порогу
 */
export function translateDadataError(
    error: unknown,
    totalNearLimit: boolean,
): TranslatedError | undefined {
    if (!(error instanceof DadataError)) return undefined;
    if (error instanceof DadataValidationError) {
        return input(REQUISITES_ERROR_CODES.invalidInput, error.message, false);
    }
    if (error instanceof DadataRateLimitError) {
        return input(
            REQUISITES_ERROR_CODES.rateLimit,
            REQUISITES_MESSAGES.burst,
            false,
        );
    }
    if (error instanceof DadataKeyNotConfiguredError) {
        return input(
            REQUISITES_ERROR_CODES.notConfigured,
            REQUISITES_MESSAGES.notConfigured,
            true,
        );
    }
    if (error instanceof DadataAuthError) {
        return totalNearLimit
            ? input(
                  REQUISITES_ERROR_CODES.rateLimit,
                  REQUISITES_MESSAGES.totalLimit,
                  true,
              )
            : input(
                  REQUISITES_ERROR_CODES.unavailable,
                  REQUISITES_MESSAGES.keyOrLimit,
                  true,
              );
    }
    return input(
        REQUISITES_ERROR_CODES.unavailable,
        REQUISITES_MESSAGES.unavailable,
        true,
    );
}
