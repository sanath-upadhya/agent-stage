import { NextResponse } from 'next/server';
import { listAllCartridges } from '@/modes/registry';
import { handleApiError } from '@/server/http';

export function GET() {
  try {
    const cartridges = listAllCartridges();
    return NextResponse.json({ cartridges }, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
