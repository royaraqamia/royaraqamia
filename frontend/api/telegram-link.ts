import { request } from '@/frontend/transport/http';
import type { TelegramLinkStatus } from '@/shared/contracts/telegram-link';

interface TelegramLinkResponse {
  success: true;
  status: TelegramLinkStatus;
}

export async function getTelegramLink(): Promise<TelegramLinkStatus> {
  const response = await request<TelegramLinkResponse>('/api/account/telegram-link', {
    method: 'GET',
  });
  return response.status;
}

export async function startTelegramLink(): Promise<TelegramLinkStatus> {
  const response = await request<TelegramLinkResponse>('/api/account/telegram-link', {
    method: 'POST',
  });
  return response.status;
}

export async function unlinkTelegram(): Promise<TelegramLinkStatus> {
  const response = await request<TelegramLinkResponse>('/api/account/telegram-link', {
    method: 'DELETE',
  });
  return response.status;
}

export async function setTelegramDelivery(deliverReminders: boolean): Promise<TelegramLinkStatus> {
  const response = await request<TelegramLinkResponse>('/api/account/telegram-link', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ deliverReminders }),
  });
  return response.status;
}
