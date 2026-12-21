import { AppShell } from '@/frontend/ui/app-shell/app-shell';

export default function CalculatorAppLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
