import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { HttpError } from './season-service';

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: string[];
  };
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  details?: string[],
): NextResponse<ApiErrorBody> {
  return NextResponse.json(
    {
      error: details ? { code, message, details } : { code, message },
    },
    { status },
  );
}

/**
 * Converts thrown errors into consistent JSON API error responses
 * with zero stack-trace leaks.
 */
export function handleApiError(err: unknown): NextResponse<ApiErrorBody> {
  if (err instanceof HttpError) {
    return jsonError(err.status, err.code, err.message);
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : '(body)';
      return `${path}: ${issue.message}`;
    });
    return jsonError(
      400,
      'validation_error',
      'Invalid request payload or query parameters.',
      details,
    );
  }

  return jsonError(500, 'internal_error', 'An unexpected server error occurred.');
}

/**
 * Safely parses a JSON request body. Returns `{}` for empty bodies when
 * `allowEmpty` is true; otherwise throws a `HttpError(400, ...)`.
 */
export async function readJsonBody(
  request: Request,
  options: { allowEmpty?: boolean } = {},
): Promise<unknown> {
  const text = await request.text();
  if (text.trim().length === 0) {
    if (options.allowEmpty) {
      return {};
    }
    throw new HttpError(400, 'validation_error', 'Request body is required.');
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, 'validation_error', 'Request body must be valid JSON.');
  }
}
