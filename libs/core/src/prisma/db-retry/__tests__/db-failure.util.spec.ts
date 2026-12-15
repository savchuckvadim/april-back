import { classifyDbFailure, DB_FAILURE } from '../db-failure.util';
import { dbErrors } from './db-retry.fixtures';

describe('classifyDbFailure — вид ошибки связи с базой', () => {
    it('связь оборвалась: P1001 и P1017 — исход неизвестен', () => {
        expect(classifyDbFailure(dbErrors.cantReach())).toBe(
            DB_FAILURE.UNKNOWN_OUTCOME,
        );
        expect(classifyDbFailure({ code: 'P1001', message: '' })).toBe(
            DB_FAILURE.UNKNOWN_OUTCOME,
        );
        expect(classifyDbFailure({ errorCode: 'P1001', message: '' })).toBe(
            DB_FAILURE.UNKNOWN_OUTCOME,
        );
        expect(classifyDbFailure(dbErrors.closed())).toBe(
            DB_FAILURE.UNKNOWN_OUTCOME,
        );
    });

    it('связь оборвалась: те же ошибки текстом, без кода Prisma', () => {
        const messages = [
            "Can't reach database server at `10.0.0.5:3306`",
            'Server has closed the connection.',
            'Server error: `ERROR HY000 (2013): Lost connection to MySQL server during query`',
            'Server error: `ERROR HY000 (2006): MySQL server has gone away`',
            'kind: QueryError(Server(MysqlError { code: 2013, message: "Lost connection to MySQL server during query", state: "HY000" }))',
        ];
        for (const message of messages) {
            expect(classifyDbFailure(new Error(message))).toBe(
                DB_FAILURE.UNKNOWN_OUTCOME,
            );
        }
    });

    it('база ответила отказом: Router без главного узла (2003)', () => {
        expect(classifyDbFailure(dbErrors.routerRefused())).toBe(
            DB_FAILURE.NOT_APPLIED,
        );
        expect(
            classifyDbFailure(
                new Error(
                    'kind: QueryError(Server(MysqlError { code: 2003, message: "Can\'t connect to remote MySQL server for client connected to \'0.0.0.0:6446\'", state: "HY000" }))',
                ),
            ),
        ).toBe(DB_FAILURE.NOT_APPLIED);
    });

    it('база ответила отказом: узел принимает только чтение (1290)', () => {
        expect(classifyDbFailure(dbErrors.readOnly())).toBe(
            DB_FAILURE.NOT_APPLIED,
        );
        const messages = [
            'kind: QueryError(Server(MysqlError { code: 1290, message: "The MySQL server is running with the --super-read-only option so it cannot execute this statement", state: "HY000" }))',
            'Server error: `ERROR HY000 (1290): The MySQL server is running with the --super-read-only option so it cannot execute this statement`',
        ];
        for (const message of messages) {
            expect(classifyDbFailure(new Error(message))).toBe(
                DB_FAILURE.NOT_APPLIED,
            );
        }
    });

    it('база ответила отказом: группа откатила транзакцию (3101)', () => {
        const messages = [
            'Server error: `ERROR 40000 (3101): Plugin instructed the server to rollback the current transaction.`',
            'kind: QueryError(Server(MysqlError { code: 3101, message: "Plugin instructed the server to rollback the current transaction.", state: "40000" }))',
        ];
        for (const message of messages) {
            expect(classifyDbFailure(new Error(message))).toBe(
                DB_FAILURE.NOT_APPLIED,
            );
        }
    });

    it('1290 с другой настройкой сервера — не смена главного узла', () => {
        expect(
            classifyDbFailure(
                new Error(
                    'kind: QueryError(Server(MysqlError { code: 1290, message: "The MySQL server is running with the --secure-file-priv option so it cannot execute this statement", state: "HY000" }))',
                ),
            ),
        ).toBe(DB_FAILURE.OTHER);
    });

    it('занятый пул соединений и P1002 — не обрыв связи', () => {
        expect(classifyDbFailure(dbErrors.poolTimeout())).toBe(
            DB_FAILURE.OTHER,
        );
        expect(classifyDbFailure({ errorCode: 'P1002', message: '' })).toBe(
            DB_FAILURE.OTHER,
        );
    });

    it('ошибка данных и запроса — не связь', () => {
        expect(classifyDbFailure(dbErrors.duplicate())).toBe(DB_FAILURE.OTHER);
        expect(classifyDbFailure(new Error('Record not found'))).toBe(
            DB_FAILURE.OTHER,
        );
    });

    it('данные, похожие на код ошибки, за обрыв связи не принимаются', () => {
        const duplicateWithNumber = Object.assign(
            new Error(
                "Raw query failed. Code: `1062`. Message: `Duplicate entry 'Отчёт (2003)' for key 'title'`",
            ),
            { code: 'P2010' },
        );
        expect(classifyDbFailure(duplicateWithNumber)).toBe(DB_FAILURE.OTHER);
    });

    it('не объект — не связь', () => {
        expect(classifyDbFailure(null)).toBe(DB_FAILURE.OTHER);
        expect(classifyDbFailure(undefined)).toBe(DB_FAILURE.OTHER);
        expect(classifyDbFailure('P1001')).toBe(DB_FAILURE.OTHER);
        expect(classifyDbFailure({ code: 1001 })).toBe(DB_FAILURE.OTHER);
    });
});
