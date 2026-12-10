import { useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import {
  AppstoreOutlined,
  CloudDownloadOutlined,
  DashboardOutlined,
  DownOutlined,
  LinkOutlined,
  LockOutlined,
  LogoutOutlined,
  MenuOutlined,
  MoonOutlined,
  NotificationOutlined,
  ReloadOutlined,
  ShoppingOutlined,
  SunOutlined,
  TranslationOutlined,
  UserOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import { Button, Dropdown } from 'antd';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/hooks/useTheme';
import { useSubscriptionLabel } from '@/pages/subscriptions/ExternalSources';
import { LanguageManager } from '@/utils';
import './PortalLayout.css';

const sections = [
  'overview',
  'announcements',
  'plans',
  'subscription',
  'external',
  'wallet',
  'password',
] as const;
export type PortalSection = (typeof sections)[number];

function subscribeToSection(notify: () => void) {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
}

function getPortalHash() {
  return window.location.hash;
}

export function usePortalLocation(): { section: PortalSection; announcementID?: string } {
  const hash = useSyncExternalStore(subscribeToSection, getPortalHash);
  const match = /^#\/announcements\/([1-9]\d*)$/.exec(hash);
  if (match) return { section: 'announcements', announcementID: match[1] };
  return { section: sections.find((section) => hash === '#/' + section) ?? 'overview' };
}

interface PortalLayoutProps {
  section: PortalSection;
  username?: string;
  onRefresh: () => void;
  onLogout: () => void;
  children: ReactNode;
}

export default function PortalLayout({
  section,
  username,
  onRefresh,
  onLogout,
  children,
}: PortalLayoutProps) {
  const { t } = useTranslation();
  const sl = useSubscriptionLabel();
  const l = (key: string) => t('pages.commerce.' + key);
  const { isDark, isUltra, toggleTheme, toggleUltra } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);

  function changeTheme(event: MouseEvent<HTMLElement>) {
    const root = document.documentElement;
    if (root.hasAttribute('data-portal-theme-transition')) return;

    const applyTheme = () => {
      if (isUltra) toggleUltra();
      toggleTheme();
    };

    if (
      !document.startViewTransition ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      applyTheme();
      return;
    }

    const button = event.currentTarget.getBoundingClientRect();
    const x = button.left + button.width / 2;
    const y = button.top + button.height / 2;
    const radius = Math.ceil(
      Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)),
    );

    root.style.setProperty('--portal-theme-origin', `${x}px ${y}px`);
    root.style.setProperty('--portal-theme-radius', `${radius}px`);
    root.setAttribute('data-portal-theme-transition', '');

    const transition = document.startViewTransition(() => flushSync(applyTheme));
    const cleanup = () => {
      root.removeAttribute('data-portal-theme-transition');
      root.style.removeProperty('--portal-theme-origin');
      root.style.removeProperty('--portal-theme-radius');
    };
    // The browser can skip snapshots, for example when the tab becomes hidden.
    void transition.ready.catch(() => {});
    void transition.finished.then(cleanup, cleanup);
  }

  const labels: Record<PortalSection, string> = {
    overview: l('portalOverview'),
    announcements: l('announcements'),
    plans: l('portalShop'),
    subscription: l('subscriptionLink'),
    external: sl('mySources'),
    wallet: l('wallet'),
    password: l('changePassword'),
  };

  const icons: Record<PortalSection, ReactNode> = {
    overview: <DashboardOutlined aria-hidden />,
    announcements: <NotificationOutlined aria-hidden />,
    plans: <ShoppingOutlined aria-hidden />,
    subscription: <LinkOutlined aria-hidden />,
    external: <CloudDownloadOutlined aria-hidden />,
    wallet: <WalletOutlined aria-hidden />,
    password: <LockOutlined aria-hidden />,
  };

  function navigationLink(key: PortalSection) {
    return (
      <a
        key={key}
        href={'#/' + key}
        aria-current={section === key ? 'page' : undefined}
        className="portal-nav__link"
        onClick={() => setMenuOpen(false)}
      >
        {icons[key]}
        <span>{labels[key]}</span>
      </a>
    );
  }

  const navigation = (
    <>
      {navigationLink('overview')}
      {navigationLink('announcements')}
      <div className="portal-nav__group">
        <span className="portal-nav__label">{l('portalSubscriptionGroup')}</span>
        {navigationLink('plans')}
        {navigationLink('subscription')}
        {navigationLink('external')}
      </div>
      <div className="portal-nav__group">
        <span className="portal-nav__label">{l('account')}</span>
        {navigationLink('wallet')}
        {navigationLink('password')}
      </div>
    </>
  );

  return (
    <div className="portal-shell">
      <aside className="portal-sidebar">
        <a className="portal-brand" href="#/overview">
          <span className="portal-brand__symbol">
            <AppstoreOutlined aria-hidden />
          </span>
          <span>
            <strong>3x-ui</strong>
            <span className="portal-brand__caption">{l('portalTitle')}</span>
          </span>
        </a>

        <nav className="portal-nav" aria-label={l('portalTitle')}>
          {navigation}
        </nav>
      </aside>

      <div className="portal-main">
        <header className="portal-topbar">
          <div className="portal-topbar__title">
            <Button
              type="text"
              shape="circle"
              className="portal-tool portal-tool--mobile"
              aria-label={l('portalMenu')}
              aria-expanded={menuOpen}
              aria-controls="portal-mobile-nav"
              icon={<MenuOutlined aria-hidden />}
              onClick={() => setMenuOpen((open) => !open)}
            />
            <h1>{labels[section]}</h1>
          </div>
          <div className="portal-topbar__tools">
            <Button
              type="text"
              shape="circle"
              className="portal-tool"
              aria-label={t('menu.theme')}
              title={t('menu.theme')}
              aria-pressed={isDark}
              icon={isDark ? <MoonOutlined aria-hidden /> : <SunOutlined aria-hidden />}
              onClick={changeTheme}
            />
            <Dropdown
              trigger={['click']}
              menu={{
                selectedKeys: [LanguageManager.getLanguage()],
                items: LanguageManager.supportedLanguages.map(({ name, value }) => ({
                  key: value,
                  label: name,
                })),
                onClick: ({ key }) => LanguageManager.setLanguage(key),
              }}
            >
              <Button
                type="text"
                shape="circle"
                className="portal-tool"
                aria-label={t('pages.settings.language')}
                icon={<TranslationOutlined aria-hidden />}
              />
            </Dropdown>
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  { key: 'refresh', label: l('refresh'), icon: <ReloadOutlined aria-hidden /> },
                  { key: 'logout', label: l('logout'), icon: <LogoutOutlined aria-hidden /> },
                ],
                onClick: ({ key }) => (key === 'refresh' ? onRefresh() : onLogout()),
              }}
            >
              <Button
                type="text"
                className="portal-account"
                aria-label={username || l('account')}
                title={username}
                icon={<UserOutlined aria-hidden />}
              >
                <span>{username || l('account')}</span>
                <DownOutlined aria-hidden className="portal-account__arrow" />
              </Button>
            </Dropdown>
          </div>
        </header>
        <nav
          id="portal-mobile-nav"
          aria-label={l('portalTitle')}
          className="portal-nav portal-nav--mobile"
          hidden={!menuOpen}
        >
          {navigation}
        </nav>
        <main className="portal-content">{children}</main>
      </div>
    </div>
  );
}
