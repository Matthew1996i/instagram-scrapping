import { z } from 'zod';
export const workspaceNameSchema = z.string().trim().min(1, 'Informe o nome do workspace.').max(100, 'Use até 100 caracteres.');
export const workspaceSchema = z.object({ name: workspaceNameSchema });
