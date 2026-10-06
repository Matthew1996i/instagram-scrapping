import { BadRequestException } from '@nestjs/common';

export function positiveInteger(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

export function validateUsername(value: string): string {
  if (!/^[A-Za-z0-9._]{1,30}$/.test(value)) {
    throw new BadRequestException('Invalid Instagram username');
  }
  return value.toLowerCase();
}

export function validateShortcode(value: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) {
    throw new BadRequestException('Invalid Instagram shortcode');
  }
  return value;
}
