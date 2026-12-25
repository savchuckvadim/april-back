import type { IssuedLink } from '../../session/issued-link';
import type { IssuedTelegramCode } from '../../telegram/telegram-link-code';
import type { AddPersonResult } from './cabinet-people-add.service';
import type { AddPersonResultDto, PersonLinkDto } from './dto/people-add.dto';
import type { TelegramLinkDto } from './dto/people-change.dto';

export function toPersonLinkDto(link: IssuedLink): PersonLinkDto {
    return {
        url: link.url,
        expiresAt: link.expiresAt.toISOString(),
        emailSent: link.emailSent,
    };
}

export function toAddPersonResultDto(
    result: AddPersonResult,
): AddPersonResultDto {
    return {
        email: result.email,
        bitrixUserId: result.bitrixUserId,
        ok: result.ok,
        error: result.error,
        person: result.person,
        link: result.link && toPersonLinkDto(result.link),
    };
}

export function toTelegramLinkDto(issued: IssuedTelegramCode): TelegramLinkDto {
    return {
        url: issued.deepLink,
        code: issued.code,
        expiresAt: issued.expiresAt,
        botUsername: issued.botUsername,
    };
}
