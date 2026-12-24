import {
    diffContracts,
    extractPayContract,
    formatDiffSummary,
    missingHealthPaths,
    serializeContract,
} from '../contract';

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

/** GET с ключом и ответами по схемам (пути проверки здоровья). */
const securedGet = (responses: Record<string, string>) => ({
    get: {
        security: [{ APIKeyHeader: [] }],
        responses: Object.fromEntries(
            Object.entries(responses).map(([status, schema]) => [
                status,
                { content: { 'application/json': { schema: ref(schema) } } },
            ]),
        ),
    },
});

/** Урезанная полная схема сервера: нужное, лишнее и вложенные ссылки. */
function fullSchema(siteKeys: string[] = ['april', 'kavkaz', 'ip']) {
    return {
        openapi: '3.1.0',
        info: { title: 'April Garant Backend Application', version: '2.0' },
        paths: {
            '/api/other': {
                get: { responses: { '200': { content: ref('Unused') } } },
            },
            '/api/ready': securedGet({
                '200': 'ReadyResponse',
                '503': 'ReadyResponse',
            }),
            '/api/health': securedGet({ '200': 'HealthResponse' }),
            '/api/pay/links/batch': {
                post: {
                    security: [{ APIKeyHeader: [] }],
                    requestBody: {
                        content: {
                            'application/json': {
                                schema: ref('PayLinkBatchRequest'),
                            },
                        },
                    },
                    responses: {
                        '200': {
                            content: {
                                'application/json': {
                                    schema: ref('PayLinkBatchResponse'),
                                },
                            },
                        },
                        '422': {
                            content: {
                                'application/json': {
                                    schema: ref('HTTPValidationError'),
                                },
                            },
                        },
                    },
                },
            },
        },
        webhooks: {
            'payment.succeeded': {
                post: {
                    requestBody: {
                        content: {
                            'application/json': {
                                schema: ref('PaymentSucceededWebhookPayload'),
                            },
                        },
                    },
                },
            },
            'other.event': { post: {} },
        },
        components: {
            schemas: {
                Unused: { type: 'object' },
                HealthResponse: { type: 'object' },
                ReadyResponse: {
                    properties: {
                        checks: { additionalProperties: ref('ReadyCheck') },
                    },
                },
                ReadyCheck: { type: 'object' },
                ValidationError: { type: 'object' },
                PayLinkBatchRequest: {
                    properties: {
                        items: { items: ref('PayLinkBatchItemRequest') },
                    },
                },
                PayLinkBatchItemRequest: {
                    properties: {
                        site_key: { type: 'string', enum: siteKeys },
                    },
                },
                PayLinkBatchResponse: {
                    properties: {
                        items: { items: ref('PayLinkBatchItemResponse') },
                    },
                },
                PayLinkBatchItemResponse: { type: 'object' },
                HTTPValidationError: {
                    properties: { detail: { items: ref('ValidationError') } },
                },
                PaymentSucceededWebhookPayload: {
                    properties: { site_key: { enum: siteKeys } },
                },
            },
            securitySchemes: {
                APIKeyHeader: {
                    type: 'apiKey',
                    in: 'header',
                    name: 'X-API-Key',
                },
                Basic: { type: 'http', scheme: 'basic' },
            },
        },
    };
}

describe('extractPayContract', () => {
    const result = extractPayContract(fullSchema()) as {
        paths: Record<string, unknown>;
        webhooks: Record<string, unknown>;
        components: {
            schemas: Record<string, unknown>;
            securitySchemes: Record<string, unknown>;
        };
        info: unknown;
    };

    it('оставляет нужные пути (ссылки, затем health и ready) и вебхук payment.succeeded', () => {
        expect(Object.keys(result.paths)).toEqual([
            '/api/pay/links/batch',
            '/api/health',
            '/api/ready',
        ]);
        expect(Object.keys(result.webhooks)).toEqual(['payment.succeeded']);
        expect(missingHealthPaths(result)).toEqual([]);
    });

    it('берёт схемы по ссылкам рекурсивно, лишние отбрасывает, имена по алфавиту', () => {
        expect(Object.keys(result.components.schemas)).toEqual([
            'HTTPValidationError',
            'HealthResponse',
            'PayLinkBatchItemRequest',
            'PayLinkBatchItemResponse',
            'PayLinkBatchRequest',
            'PayLinkBatchResponse',
            'PaymentSucceededWebhookPayload',
            'ReadyCheck',
            'ReadyResponse',
            'ValidationError',
        ]);
    });

    it('пути health и ready необязательны: нет в схеме — без ошибки, их видно в missingHealthPaths', () => {
        const noHealth = fullSchema();
        const paths = noHealth.paths as Record<string, unknown>;
        delete paths['/api/health'];
        delete paths['/api/ready'];
        const out = extractPayContract(noHealth) as {
            paths: Record<string, unknown>;
            components: { schemas: Record<string, unknown> };
        };
        expect(Object.keys(out.paths)).toEqual(['/api/pay/links/batch']);
        expect(out.components.schemas.ReadyResponse).toBeUndefined();
        expect(missingHealthPaths(out)).toEqual(['/api/health', '/api/ready']);
    });

    it('сохраняет info, берёт только используемую схему безопасности', () => {
        expect(result.info).toEqual({
            title: 'April Garant Backend Application',
            version: '2.0',
        });
        expect(Object.keys(result.components.securitySchemes)).toEqual([
            'APIKeyHeader',
        ]);
    });

    it('порядок разделов фиксирован и не зависит от порядка в источнике', () => {
        expect(Object.keys(result)).toEqual([
            'openapi',
            'info',
            'paths',
            'webhooks',
            'components',
        ]);
        const shuffled = fullSchema();
        shuffled.components.schemas = Object.fromEntries(
            Object.entries(shuffled.components.schemas).reverse(),
        ) as typeof shuffled.components.schemas;
        expect(serializeContract(extractPayContract(shuffled))).toBe(
            serializeContract(result),
        );
    });

    it('схема вебхука нужна, даже если вебхук в схеме не описан', () => {
        const noWebhooks: Record<string, unknown> = { ...fullSchema() };
        delete noWebhooks.webhooks;
        const out = extractPayContract(noWebhooks) as {
            webhooks?: unknown;
            components: { schemas: Record<string, unknown> };
        };
        expect(out.webhooks).toBeUndefined();
        expect(
            out.components.schemas.PaymentSucceededWebhookPayload,
        ).toBeDefined();
    });

    it('нет нужного пути или схемы — понятная ошибка', () => {
        const noPath = fullSchema();
        delete (noPath.paths as Record<string, unknown>)[
            '/api/pay/links/batch'
        ];
        expect(() => extractPayContract(noPath)).toThrow(
            '/api/pay/links/batch',
        );
        const brokenRef = fullSchema();
        delete (brokenRef.components.schemas as Record<string, unknown>)
            .ValidationError;
        expect(() => extractPayContract(brokenRef)).toThrow('ValidationError');
        expect(() => extractPayContract('x')).toThrow();
    });
});

describe('diffContracts', () => {
    it('одинаковые схемы — отличий нет', () => {
        const a = extractPayContract(fullSchema());
        expect(diffContracts(a, extractPayContract(fullSchema()))).toEqual([]);
        expect(formatDiffSummary([])).toContain('нет');
    });

    it('новое значение enum видно с путём до поля в обеих схемах', () => {
        const before = extractPayContract(fullSchema(['april', 'kavkaz']));
        const after = extractPayContract(fullSchema());
        const diffs = diffContracts(before, after);
        expect(diffs.map(diff => diff.path)).toEqual([
            'components.schemas.PayLinkBatchItemRequest.properties.site_key.enum',
            'components.schemas.PaymentSucceededWebhookPayload.properties.site_key.enum',
        ]);
        expect(diffs[0]).toMatchObject({
            before: '["april","kavkaz"]',
            after: '["april","kavkaz","ip"]',
        });
    });

    it('добавленная и удалённая схема отмечаются как (нет)', () => {
        const before = extractPayContract(fullSchema());
        const after = JSON.parse(JSON.stringify(before)) as {
            components: { schemas: Record<string, unknown> };
        };
        delete after.components.schemas.ValidationError;
        after.components.schemas.Extra = { type: 'object' };
        const paths = diffContracts(before, after).map(diff => diff.path);
        expect(paths).toContain('components.schemas.ValidationError');
        expect(paths).toContain('components.schemas.Extra');
    });

    it('сводка обрезается по лимиту', () => {
        const diffs = Array.from({ length: 5 }, (_, i) => ({
            path: `p${i}`,
            before: 'a',
            after: 'b',
        }));
        const text = formatDiffSummary(diffs, 2);
        expect(text).toContain('Отличий: 5');
        expect(text).toContain('и ещё 3');
    });
});
