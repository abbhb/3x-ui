import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';

import { panelDestination, PANEL_TITLE_KEYS } from '@/routes/panelRoutes';

export function usePageTitle() {
  const { pathname, search } = useLocation();
  const { t } = useTranslation();

  useEffect(() => {
    const key = PANEL_TITLE_KEYS[panelDestination(pathname, search)];
    const title = key ? t(key) : t('menu.console');
    const host = window.location.hostname;
    document.title = host ? `${host} - ${title}` : title;
  }, [pathname, search, t]);
}
