import { createClient } from '@clickhouse/client';
import { buildClickHouseConfig } from '../config/logger.config';
import {
    AppLogRow,
    createClickHouseSink,
} from '../transports/clickhouse.transport';

jest.mock('@clickhouse/client', () => ({ createClient: jest.fn() }));

const row: AppLogRow = {
    timestamp: '2026-12-30 10:00:00.000',
    app: 'admin',
    env: 'production',
    level: 'info',
    context: '',
    message: 'сообщение',
    meta: '',
    trace: '',
    node: 'node3',
};

describe('createClickHouseSink', () => {
    it('вставка пропускает незнакомые поля: таблица без колонки node принимает строку', async () => {
        const client = {
            insert: jest.fn().mockResolvedValue(undefined),
            close: jest.fn().mockResolvedValue(undefined),
        };
        jest.mocked(createClient).mockReturnValue(client as never);

        const sink = createClickHouseSink(
            buildClickHouseConfig({ CLICKHOUSE_URL: 'http://clickhouse:8123' }),
        );
        await sink.insert([row]);

        expect(client.insert).toHaveBeenCalledTimes(1);
        expect(client.insert).toHaveBeenCalledWith({
            table: 'app_logs',
            values: [row],
            format: 'JSONEachRow',
            clickhouse_settings: { input_format_skip_unknown_fields: 1 },
        });
    });
});
