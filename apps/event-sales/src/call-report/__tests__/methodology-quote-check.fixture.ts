import type {
    QuoteCheckItem,
    QuoteCheckRequest,
} from '../contracts/methodology-quote-check.contract';

/** Пункт проверки цитаты: утверждение и цитата по коду, без реплик рядом. */
export const quoteCheckItem = (code: string): QuoteCheckItem => ({
    code,
    claim: `Пункт ${code}`,
    subject: 'manager',
    kind: 'check',
    quote: `цитата ${code}`,
    before: null,
    after: null,
});

/** Ключи схемы ответа запроса: обязательные и описанные. */
export const schemaKeysOf = (request: QuoteCheckRequest) => ({
    required: request.schema.required,
    properties: Object.keys(
        request.schema.properties as Record<string, unknown>,
    ),
});

/** Ключи p1 … pN — как их ждёт схема ответа. */
export const quoteCheckKeys = (count: number): string[] =>
    Array.from({ length: count }, (_, index) => `p${index + 1}`);
