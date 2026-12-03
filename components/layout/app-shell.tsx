"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { enumLabeler } from "@/lib/i18n/labels";
import { Command } from "cmdk";
import { Dialog as D } from "radix-ui";
import {
  Bell, Bot, BookOpen, CalendarDays, CalendarClock, ChartColumn, ChevronsLeft, ChevronsRight, Contact, FlaskConical, Headset, Inbox,
  LayoutDashboard, LogOut, Menu, Moon, Search, Settings, Sparkles, Stethoscope, Sun, Users, Workflow, ListTodo, Languages, Building2, Check,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api, mutate } from "@/lib/api/client";
import { Wordmark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/misc";

export type NavItem = { href: string; key: string; icon: keyof typeof ICONS; group: string; badge?: number };
export type ShellProps = {
  nav: NavItem[];
  user: { name: string; role: string };
  org: { id: string; name: string; isDemo: boolean; demoExpiresAt: string | null };
  orgs: Array<{ id: string; name: string; role: string }>;
  unreadNotifications: number;
  locale: "en" | "ar";
  children: React.ReactNode;
};

const ICONS = {
  dashboard: LayoutDashboard, inbox: Inbox, handover: Headset, leads: Users, contacts: Contact, followUps: ListTodo, appointments: CalendarClock,
  calendar: CalendarDays, services: Stethoscope, knowledgeBase: BookOpen, aiAgent: Bot, automations: Workflow, analytics: ChartColumn, settings: Settings, demo: FlaskConical,
} as const;

function subscribeSidebar(cb: () => void) {
  window.addEventListener("cf-sidebar", cb);
  window.addEventListener("storage", cb);
  return () => { window.removeEventListener("cf-sidebar", cb); window.removeEventListener("storage", cb); };
}
function readSidebar() {
  try {
    return localStorage.getItem("cf_sidebar") === "collapsed";
  } catch {
    return false;
  }
}

type Notification = { id: string; title: string; body: string; category: string; link_path: string | null; created_at: string; read: boolean };

function NavList({ nav, collapsed, onNavigate }: { nav: NavItem[]; collapsed: boolean; onNavigate?: () => void }) {
  const t = useTranslations("nav");
  const ts = useTranslations("shell");
  const pathname = usePathname();
  const groups = [...new Set(nav.map((n) => n.group))];
  return (
    <nav aria-label={ts("main")} className="flex flex-col gap-4">
      {groups.map((g) => (
        <div key={g} className="flex flex-col gap-0.5">
          {!collapsed && <p className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t(g)}</p>}
          {nav.filter((n) => n.group === g).map((n) => {
            const Icon = ICONS[n.icon];
            const active = pathname === n.href || pathname.startsWith(`${n.href}/`);
            return (
              <Link key={n.href} href={n.href} onClick={onNavigate} aria-current={active ? "page" : undefined} title={collapsed ? t(n.key) : undefined}
                className={cn("group flex h-9 items-center gap-3 rounded-md px-3 text-sm transition-colors", active ? "bg-accent-soft font-medium text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground", collapsed && "justify-center px-0")}>
                <Icon className="size-4 shrink-0" aria-hidden />
                {!collapsed && <span className="flex-1 truncate">{t(n.key)}</span>}
                {!collapsed && n.badge ? <Badge tone={n.icon === "handover" ? "warning" : "primary"}>{n.badge}</Badge> : null}
                {collapsed && n.badge ? <span className="sr-only">({n.badge})</span> : null}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

export function AppShell({ nav, user, org, orgs, unreadNotifications, locale, children }: ShellProps) {
  const t = useTranslations();
  const label = enumLabeler(useTranslations("enums"));
  const router = useRouter();
  const collapsed = React.useSyncExternalStore(subscribeSidebar, readSidebar, () => false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [cmdOpen, setCmdOpen] = React.useState(false);
  const [notifications, setNotifications] = React.useState<Notification[] | null>(null);
  const [unread, setUnread] = React.useState(unreadNotifications);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Lightweight polling for notifications (Supabase Realtime is used when configured; see docs/architecture.md).
  React.useEffect(() => {
    const id = setInterval(async () => {
      try {
        const r = await api<{ unread: number }>("/api/notifications?countOnly=1");
        setUnread(r.unread);
      } catch {
        /* ignore transient errors */
      }
    }, 30_000);
    return () => clearInterval(id);
  }, []);

  const toggleCollapsed = () => {
    try {
      localStorage.setItem("cf_sidebar", collapsed ? "expanded" : "collapsed");
    } catch {
      /* storage unavailable: preference not persisted */
    }
    window.dispatchEvent(new Event("cf-sidebar"));
  };

  const setPref = async (body: Record<string, string>) => {
    await mutate("/api/preferences", body);
    router.refresh();
  };

  const loadNotifications = async () => {
    try {
      const r = await api<{ items: Notification[]; unread: number }>("/api/notifications");
      setNotifications(r.items);
      setUnread(r.unread);
    } catch {
      setNotifications([]);
    }
  };

  const markAll = async () => {
    await mutate("/api/notifications/read", { all: true });
    setUnread(0);
    setNotifications((n) => n?.map((x) => ({ ...x, read: true })) ?? null);
  };

  const signOut = async () => {
    await mutate("/api/auth/logout", {});
    router.push("/login");
    router.refresh();
  };

  return (
    <div className="flex min-h-dvh">
      {/* Desktop sidebar */}
      <aside className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col border-e border-border bg-sidebar transition-[width] duration-200 lg:flex", collapsed ? "w-16" : "w-60")}>
        <div className={cn("flex h-14 items-center border-b border-border px-4", collapsed && "justify-center px-0")}>
          <Link href="/dashboard" aria-label={t("shell.home")}><Wordmark compact={collapsed} /></Link>
        </div>
        <div className="flex-1 overflow-y-auto p-2 scrollbar-thin"><NavList nav={nav} collapsed={collapsed} /></div>
        <div className="border-t border-border p-2">
          <Button variant="ghost" size="sm" className={cn("w-full", collapsed ? "justify-center" : "justify-start")} onClick={toggleCollapsed} aria-label={t("nav.toggleSidebar")}>
            {collapsed ? <ChevronsRight className="rtl:rotate-180" /> : <><ChevronsLeft className="rtl:rotate-180" /> <span>{t("nav.toggleSidebar")}</span></>}
          </Button>
        </div>
      </aside>

      {/* Mobile drawer */}
      <D.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-50 bg-slate-950/40 lg:hidden" />
          <D.Content className="fixed inset-y-0 start-0 z-50 flex w-72 max-w-[85vw] flex-col bg-sidebar shadow-xl lg:hidden">
            <D.Title className="sr-only">{t("shell.navigation")}</D.Title>
            <D.Description className="sr-only">{t("shell.navigationDescription")}</D.Description>
            <div className="flex h-14 items-center border-b border-border px-4"><Wordmark /></div>
            <div className="flex-1 overflow-y-auto p-2"><NavList nav={nav} collapsed={false} onNavigate={() => setMobileOpen(false)} /></div>
          </D.Content>
        </D.Portal>
      </D.Root>

      <div className="flex min-w-0 flex-1 flex-col">
        {org.isDemo && (
          <div className="no-print flex items-center justify-center gap-2 bg-primary px-4 py-1.5 text-center text-xs text-primary-foreground">
            <Sparkles className="size-3.5" aria-hidden />
            <span>{t("shell.demoBanner")}{org.demoExpiresAt ? ` · ${t("shell.demoExpires", { time: new Date(org.demoExpiresAt).toLocaleTimeString(locale === "ar" ? "ar-AE" : "en-AE", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" }) })}` : ""}</span>
          </div>
        )}
        <header className="no-print sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-border bg-background/90 px-3 backdrop-blur sm:px-4">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label={t("nav.openMenu")}><Menu /></Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="max-w-52 gap-2"><Building2 /><span className="truncate">{org.name}</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuLabel>{t("shell.workspaces")}</DropdownMenuLabel>
              {orgs.map((o) => (
                <DropdownMenuItem key={o.id} onSelect={() => o.id !== org.id && setPref({ orgId: o.id })}>
                  {o.id === org.id ? <Check /> : <span className="size-4" />}<span className="flex-1 truncate">{o.name}</span><span className="text-xs text-muted-foreground">{label("role", o.role)}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <button type="button" onClick={() => setCmdOpen(true)} className="ms-auto flex h-9 w-full max-w-xs items-center gap-2 rounded-md border border-border bg-card px-3 text-sm text-muted-foreground hover:bg-muted sm:ms-4 sm:me-auto">
            <Search className="size-4" aria-hidden /><span className="flex-1 truncate text-start">{t("common.search")}…</span>
            <kbd className="hidden rounded border border-border px-1.5 text-[10px] sm:inline">Ctrl K</kbd>
          </button>

          <DropdownMenu onOpenChange={(o) => o && loadNotifications()}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="relative">
                <Bell aria-hidden />
                <span className="sr-only">{t("shell.notificationsCount", { count: unread })}</span>
                {unread > 0 && <span aria-hidden className="absolute end-1.5 top-1.5 flex size-4 items-center justify-center rounded-full bg-danger text-[10px] font-semibold text-white">{unread > 9 ? "9+" : unread}</span>}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-80">
              <div className="flex items-center justify-between px-2 py-1.5">
                <span className="text-sm font-medium">{t("common.notifications")}</span>
                <Button variant="link" size="sm" onClick={markAll} disabled={unread === 0}>{t("common.markAllRead")}</Button>
              </div>
              <DropdownMenuSeparator />
              <div className="max-h-80 overflow-y-auto">
                {notifications === null && <p className="p-3 text-sm text-muted-foreground">{t("common.loading")}</p>}
                {notifications?.length === 0 && <p className="p-3 text-sm text-muted-foreground">{t("shell.noNotifications")}</p>}
                {notifications?.map((n) => {
                  // Stored titles/bodies are English; in Arabic show a translated category heading and keep both the
                  // original title and the body (it carries the details: metrics, error codes, next steps).
                  const localized = locale === "ar" && t.has(`notifications.${n.category}`);
                  return (
                  <DropdownMenuItem key={n.id} onSelect={() => n.link_path && router.push(n.link_path)} className="items-start" data-testid="notification-item">
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-primary")} aria-hidden />
                    <span className="grid gap-0.5"><span className="text-sm font-medium">{localized ? t(`notifications.${n.category}`) : n.title}</span>{localized && <span dir="auto" className="text-xs">{n.title}</span>}{n.body && <span dir="auto" className="text-xs text-muted-foreground">{n.body}</span>}<span className="text-[11px] text-muted-foreground">{new Date(n.created_at).toLocaleString(locale === "ar" ? "ar-AE" : "en-AE", { timeZone: "Asia/Dubai", dateStyle: "medium", timeStyle: "short" })}</span></span>
                  </DropdownMenuItem>
                  );
                })}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="rounded-full"><span aria-hidden><Avatar name={user.name} /></span><span className="sr-only">{t("shell.accountMenu")}: {user.name}</span></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel><span className="block text-sm text-foreground">{user.name}</span><span className="text-xs">{label("role", user.role)}</span></DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setPref({ locale: locale === "ar" ? "en" : "ar" })}><Languages />{locale === "ar" ? "English" : "العربية"}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setPref({ theme: document.documentElement.classList.contains("dark") ? "light" : "dark" })}><Moon className="dark:hidden" /><Sun className="hidden dark:block" />{t("shell.toggleTheme")}</DropdownMenuItem>
              <DropdownMenuItem asChild><Link href="/settings"><Settings />{t("nav.settings")}</Link></DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={signOut}><LogOut />{t("common.signOut")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>

        <main id="main" className="min-w-0 flex-1 p-3 sm:p-6">{children}</main>
      </div>

      <Command.Dialog open={cmdOpen} onOpenChange={setCmdOpen} label={t("shell.commandPalette")} className="fixed left-1/2 top-[15%] z-[60] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 overflow-hidden rounded-lg border border-border bg-card shadow-2xl" overlayClassName="fixed inset-0 z-[55] bg-slate-950/40">
        <Command.Input placeholder={t("nav.commandPlaceholder")} className="h-12 w-full border-b border-border bg-transparent px-4 text-sm outline-none" />
        <Command.List className="max-h-80 overflow-y-auto p-2">
          <Command.Empty className="p-4 text-sm text-muted-foreground">{t("common.noResults")}</Command.Empty>
          <Command.Group heading={t("shell.pages")} className="text-xs text-muted-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1">
            {nav.map((n) => {
              const Icon = ICONS[n.icon];
              return (
                <Command.Item key={n.href} value={`${t(`nav.${n.key}`)} ${n.href}`} onSelect={() => { setCmdOpen(false); router.push(n.href); }} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm text-foreground data-[selected=true]:bg-muted">
                  <Icon className="size-4" />{t(`nav.${n.key}`)}
                </Command.Item>
              );
            })}
          </Command.Group>
          <Command.Group heading={t("shell.actions")} className="text-xs text-muted-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1">
            {[
              [t("shell.actionNewLead"), "/leads?new=1"], [t("shell.actionNewAppointment"), "/appointments?new=1"], [t("shell.actionSimulate"), "/demo#whatsapp"], [t("shell.actionTestAi"), "/ai-agent#playground"], [t("shell.actionRunJobs"), "/automations"],
            ].map(([label, href]) => (
              <Command.Item key={href} value={label} onSelect={() => { setCmdOpen(false); router.push(href!); }} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm text-foreground data-[selected=true]:bg-muted">
                <Sparkles className="size-4" />{label}
              </Command.Item>
            ))}
          </Command.Group>
        </Command.List>
      </Command.Dialog>
    </div>
  );
}
