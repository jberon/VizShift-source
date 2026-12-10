import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

describe('App', () => {
  it('App.tsx file exists and exports default', () => {
    const appPath = path.resolve(__dirname, 'App.tsx');
    expect(fs.existsSync(appPath)).toBe(true);
  });

  it('App.tsx contains required provider setup', () => {
    const appPath = path.resolve(__dirname, 'App.tsx');
    const content = fs.readFileSync(appPath, 'utf-8');
    expect(content).toContain('QueryClientProvider');
    expect(content).toContain('SidebarProvider');
    expect(content).toContain('UserRoleProvider');
    expect(content).toContain('DemoModeProvider');
    expect(content).toContain('FavoritesProvider');
    expect(content).toContain('MostUsedProvider');
    expect(content).toContain('TooltipProvider');
  });

  it('App.tsx contains Router with route definitions', () => {
    const appPath = path.resolve(__dirname, 'App.tsx');
    const content = fs.readFileSync(appPath, 'utf-8');
    expect(content).toContain('Switch');
    expect(content).toContain('Route');
    expect(content).toContain('path="/"');
    expect(content).toContain('path="/dashboard"');
  });

  it('App.tsx includes all core layout components', () => {
    const appPath = path.resolve(__dirname, 'App.tsx');
    const content = fs.readFileSync(appPath, 'utf-8');
    expect(content).toContain('AppSidebar');
    expect(content).toContain('ThemeToggle');
    expect(content).toContain('SidebarTrigger');
    expect(content).toContain('Toaster');
    expect(content).toContain('CommandPalette');
    expect(content).toContain('Breadcrumbs');
  });

  it('App.tsx lazy-loads all page components', () => {
    const appPath = path.resolve(__dirname, 'App.tsx');
    const content = fs.readFileSync(appPath, 'utf-8');
    const lazyMatches = content.match(/lazy\(\(\) => import\(/g);
    expect(lazyMatches).toBeTruthy();
    expect(lazyMatches!.length).toBeGreaterThanOrEqual(100);
  });

  it('App.tsx uses Suspense with fallback for lazy components', () => {
    const appPath = path.resolve(__dirname, 'App.tsx');
    const content = fs.readFileSync(appPath, 'utf-8');
    expect(content).toContain('Suspense');
    expect(content).toContain('fallback');
  });

  it('provides shell, route, and invite lazy recovery boundaries', () => {
    const appPath = path.resolve(__dirname, 'App.tsx');
    const content = fs.readFileSync(appPath, 'utf-8');
    expect(content).toContain('<AppErrorBoundary level="shell">');
    expect(content).toContain('<AppErrorBoundary level="route"');
    expect(content).toContain('fallback={<LoadingFallback label="Loading invitation" />}');
    expect(content).not.toContain('<Suspense fallback={null}>');
  });

  it('App.tsx exports default component', () => {
    const appPath = path.resolve(__dirname, 'App.tsx');
    const content = fs.readFileSync(appPath, 'utf-8');
    expect(content).toContain('export default');
    expect(content).toContain('function App');
  });
});
