/**
 * Secure API Client for SIAKAD STAI Imam Syafi'i.
 * Communicates exclusively with the cPanel PHP security gateway (`./api-cache.php`).
 * Never embeds Google Apps Script URLs, secrets, or client cache snapshots.
 */

export const DEFAULT_LOGO_URL = './logo.png';
export const API_GATEWAY_URL =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_ENDPOINT) ||
  './api-cache.php';

export class ApiRequestError extends Error {
  status: number;
  code?: string;
  retryAfter?: number;

  constructor(message: string, status: number, code?: string, retryAfter?: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

type AuthFailureHandler = (code: 'UNAUTHENTICATED' | 'PASSWORD_CHANGE_REQUIRED') => void;
let authFailureHandler: AuthFailureHandler | null = null;

export const setAuthFailureHandler = (handler: AuthFailureHandler | null) => {
  authFailureHandler = handler;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let writeQueue: Promise<unknown> = Promise.resolve();
let pendingWriteCount = 0;
let lastWriteCompletedAt = 0;

export const getPendingWriteCount = () => pendingWriteCount;
export const getLastWriteCompletedAt = () => lastWriteCompletedAt;

const parseJsonSafe = async (res: Response): Promise<any> => {
  const text = await res.text();
  if (!text) return null;
  if (text.trim().startsWith('<?php')) {
    throw new ApiRequestError(
      'خادم PHP غير نشط في بيئة المعاينة الحالية. يعمل تسجيل الدخول والبيانات تلقائياً عند التشغيل على خادم cPanel.',
      503,
      'PHP_RUNTIME_UNAVAILABLE'
    );
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiRequestError('استجابة الخادم غير صالحة.', res.status || 502, 'INVALID_JSON');
  }
};

export const apiGet = async <T = any>(
  params: Record<string, string>,
  maxRetries = 2
): Promise<T> => {
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const qs = new URLSearchParams({
        ...params,
        _t: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      });
      const res = await fetch(`${API_GATEWAY_URL}?${qs.toString()}`, {
        method: 'GET',
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        redirect: 'follow'
      });

      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const waitMs = Math.min(5000, 600 * Math.pow(2, attempt)) + Math.floor(Math.random() * 350);
        await sleep(waitMs);
        continue;
      }

      const json = await parseJsonSafe(res);

      if (res.status === 401 || json?.code === 'UNAUTHENTICATED') {
        authFailureHandler?.('UNAUTHENTICATED');
        throw new ApiRequestError(json?.message || 'انتهت جلسة الدخول، يرجى تسجيل الدخول مجدداً.', 401, 'UNAUTHENTICATED');
      }
      if (res.status === 403 && json?.code === 'PASSWORD_CHANGE_REQUIRED') {
        authFailureHandler?.('PASSWORD_CHANGE_REQUIRED');
        throw new ApiRequestError(json?.message || 'يجب تغيير كلمة المرور قبل المتابعة.', 403, 'PASSWORD_CHANGE_REQUIRED');
      }
      if (!res.ok || json?.success === false) {
        throw new ApiRequestError(
          json?.message || `خطأ في الخادم (HTTP ${res.status})`,
          res.status,
          json?.code,
          json?.retryAfter
        );
      }

      return json as T;
    } catch (err: any) {
      lastError = err;
      if (err instanceof ApiRequestError && err.status >= 400 && err.status < 500 && err.status !== 429) {
        throw err;
      }
      if (attempt < maxRetries) {
        const waitMs = Math.min(5000, 600 * Math.pow(2, attempt)) + Math.floor(Math.random() * 350);
        await sleep(waitMs);
      }
    }
  }

  throw lastError instanceof Error ? lastError : new ApiRequestError('فشل الاتصال بالخادم.', 502);
};

export const apiPost = async <T = any>(
  action: string,
  payload: unknown,
  maxRetries = 3
): Promise<T> => {
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(API_GATEWAY_URL, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json;charset=utf-8',
          Accept: 'application/json',
          'X-Requested-With': 'XMLHttpRequest'
        },
        body: JSON.stringify({ action, payload }),
        redirect: 'follow'
      });

      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries && action !== 'LOGIN') {
        const waitMs = Math.min(6000, 750 * Math.pow(2, attempt)) + Math.floor(Math.random() * 400);
        await sleep(waitMs);
        continue;
      }

      const json = await parseJsonSafe(res);

      if (res.status === 401 && action !== 'LOGIN') {
        authFailureHandler?.('UNAUTHENTICATED');
        throw new ApiRequestError(json?.message || 'انتهت جلسة الدخول.', 401, 'UNAUTHENTICATED');
      }
      if (res.status === 403 && json?.code === 'PASSWORD_CHANGE_REQUIRED') {
        authFailureHandler?.('PASSWORD_CHANGE_REQUIRED');
        throw new ApiRequestError(json?.message || 'يجب تغيير كلمة المرور أولاً.', 403, 'PASSWORD_CHANGE_REQUIRED');
      }

      if (!res.ok || json?.success === false) {
        const msg = String(json?.message || `خطأ في الخادم (HTTP ${res.status})`);
        if ((msg.includes('sibuk') || msg.includes('Lock') || msg.includes('busy')) && attempt < maxRetries) {
          const waitMs = Math.min(6000, 900 * Math.pow(2, attempt)) + Math.floor(Math.random() * 450);
          await sleep(waitMs);
          continue;
        }
        throw new ApiRequestError(msg, res.status, json?.code, json?.retryAfter);
      }

      lastWriteCompletedAt = Date.now();
      return json as T;
    } catch (err: any) {
      lastError = err;
      if (err instanceof ApiRequestError && err.status >= 400 && err.status < 500 && err.status !== 429) {
        throw err;
      }
      if (action === 'LOGIN') {
        throw err;
      }
      if (attempt < maxRetries) {
        const waitMs = Math.min(6000, 750 * Math.pow(2, attempt)) + Math.floor(Math.random() * 400);
        await sleep(waitMs);
      }
    }
  }

  throw lastError instanceof Error ? lastError : new ApiRequestError('فشل حفظ البيانات على الخادم.', 502);
};

export const enqueueMutation = (action: string, payload: unknown): Promise<any> => {
  pendingWriteCount++;
  const task = writeQueue
    .then(
      () => apiPost(action, payload, 3),
      () => apiPost(action, payload, 3)
    )
    .finally(() => {
      pendingWriteCount = Math.max(0, pendingWriteCount - 1);
      lastWriteCompletedAt = Date.now();
    });
  writeQueue = task.catch(() => {});
  return task;
};
