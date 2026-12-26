import { ConnectionClientRow } from '../../persistence/cabinet-portal.repository';
import {
    ConnectionFlowStatus,
    ConnectionFlowStep,
    ConnectionFlowStepCode,
    ConnectionPortal,
    isOptionalFlowStep,
} from '../connection-flow/connection-flow.constants';
import { ConnectionFlowFacts } from '../connection-flow/connection-flow.facts';
import { connectionFlowSteps } from '../connection-flow/connection-flow.steps';

/** Состояние шага на доске — без текстов, их показывает мастер. */
export interface ConnectionBoardStep {
    code: ConnectionFlowStepCode;
    status: ConnectionFlowStatus;
    /** Ждём клиента — шаг не держит остальные. */
    waiting: boolean;
}

/**
 * С чего продолжить: первый несделанный обязательный шаг. Шаг, где ждём
 * клиента, пропускается; остались только такие — первый из них.
 */
export type ConnectionBoardNextStep = Pick<
    ConnectionFlowStep,
    'code' | 'title' | 'hint'
>;

/** Портал на доске подключений. */
export interface ConnectionBoardPortal extends ConnectionPortal {
    /** Все шаги по порядку, вместе с необязательными. */
    steps: ConnectionBoardStep[];
    /** Сделано обязательных шагов. */
    doneCount: number;
    /** Всего обязательных шагов. */
    totalCount: number;
    /** null — сделаны все обязательные шаги. */
    nextStep: ConnectionBoardNextStep | null;
    updatedAt: string | null;
}

/** Организация, у которой ещё нет портала. */
export interface ConnectionBoardClient {
    clientId: number;
    name: string;
    email: string | null;
    createdAt: string | null;
}

/** Доска подключений: все порталы и клиенты без портала. */
export interface ConnectionBoard {
    portals: ConnectionBoardPortal[];
    clientsWithoutPortal: ConnectionBoardClient[];
}

export function toBoardPortal(
    facts: ConnectionFlowFacts,
): ConnectionBoardPortal {
    const { updatedAt, ...portal } = facts.portal;
    const steps = connectionFlowSteps(facts);
    // Необязательный шаг не держит портал среди незаконченных.
    const required = steps.filter(step => !isOptionalFlowStep(step.code));
    const left = required.filter(step => step.status !== 'done');
    const next = left.find(step => !step.waiting) ?? left[0];
    return {
        ...portal,
        steps: steps.map(({ code, status, waiting }) => ({
            code,
            status,
            waiting,
        })),
        doneCount: required.filter(step => step.status === 'done').length,
        totalCount: required.length,
        nextStep: next
            ? { code: next.code, title: next.title, hint: next.hint }
            : null,
        updatedAt: updatedAt?.toISOString() ?? null,
    };
}

export function toBoardClient(row: ConnectionClientRow): ConnectionBoardClient {
    return {
        clientId: Number(row.id),
        name: row.name,
        email: row.email,
        createdAt: row.created_at?.toISOString() ?? null,
    };
}

/**
 * Порядок доски: сначала ждущие одобрения, затем те, где сделано меньше
 * шагов, затем по домену (портал без домена — последним).
 */
export function compareBoardPortals(
    left: ConnectionBoardPortal,
    right: ConnectionBoardPortal,
): number {
    return (
        pendingRank(left) - pendingRank(right) ||
        left.doneCount - right.doneCount ||
        compareDomains(left.domain, right.domain)
    );
}

const pendingRank = (portal: ConnectionBoardPortal): number =>
    portal.approval === 'pending' ? 0 : 1;

function compareDomains(left: string | null, right: string | null): number {
    if (left === right) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    return left < right ? -1 : 1;
}
