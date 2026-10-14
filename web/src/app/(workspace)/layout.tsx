import { AppShell } from '@/components/layout/app-shell';
import { requireSession } from '@/core/auth/session';
const WorkspaceLayout = async ({ children }: { children: React.ReactNode }) => {
  await requireSession();
  return <AppShell>{children}</AppShell>;
};
export default WorkspaceLayout;
