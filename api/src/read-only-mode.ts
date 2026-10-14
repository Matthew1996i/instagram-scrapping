import { ForbiddenException } from '@nestjs/common';

export const readOnlyMode = () => process.env.API_READ_ONLY === 'true';
export function requireWritable() {
  if (readOnlyMode()) throw new ForbiddenException('Este ambiente está em modo somente leitura.');
}
