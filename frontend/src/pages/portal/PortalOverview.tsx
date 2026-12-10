import { useState } from 'react';
import { ArrowRightOutlined, LockOutlined, RightOutlined, WalletOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Progress } from 'antd';
import { useTranslation } from 'react-i18next';
import { portalCoverURL } from '@/api/commerce';
import { bytes, date, money } from '@/pages/commerce/commerceFormat';
import { useSubscriptionLabel } from '@/pages/subscriptions/ExternalSources';
import type { Account } from '@/schemas/commerce';
import { announcementListOptions } from './PortalAnnouncements';
// Leo_Visions on Unsplash, https://unsplash.com/photos/UAMMYDJo0I0
import bridge from './bridge.webp';

export default function PortalOverview({
  account,
  token,
  coverVersion,
}: {
  account: Account;
  token: string;
  coverVersion: number;
}) {
  const { t, i18n } = useTranslation();
  const sl = useSubscriptionLabel();
  const l = (key: string) => t('pages.commerce.' + key);
  const { data: announcements } = useQuery(announcementListOptions(token, 1));
  const latest = announcements?.items[0];
  const [failedCover, setFailedCover] = useState<number>();
  const useCustomCover = coverVersion > 0 && coverVersion !== failedCover;
  const { subscription, usage } = account;
  const hasEntitlement = !!(subscription || account.client_id);
  const hasQuota = usage.data_limit > 0;
  const usedPercent = hasQuota
    ? Math.max(0, Math.min(100, Math.round((usage.used_traffic / usage.data_limit) * 100)))
    : 0;
  const remaining = hasQuota
    ? bytes(Math.max(0, usage.data_limit - usage.used_traffic))
    : l('unlimited');
  const canUseSubscription = !!account.client_id && usage.status === 'active';
  const status = l(usage.status || 'not_activated');

  return (
    <div className="portal-overview">
      <div className="portal-overview__top">
        <section className="portal-summary" aria-labelledby="portal-current-plan">
          <header className="portal-summary__header">
            <div>
              <p className="portal-kicker">
                {l(subscription ? 'currentPlan' : 'portalSubscriptionGroup')}
              </p>
              <h2 id="portal-current-plan">{subscription?.plan_name || status}</h2>
            </div>
            {subscription && (
              <span
                className="portal-status portal-status--usage"
                data-active={usage.status === 'active' || undefined}
                data-usage-status={usage.status}
              >
                {status}
              </span>
            )}
          </header>

          {hasEntitlement && (
            <>
              <div className="portal-summary__metrics">
                {hasQuota && (
                  <Progress
                    aria-label={l('usage')}
                    className="portal-summary__ring"
                    type="circle"
                    size={110}
                    percent={usedPercent}
                    strokeWidth={7}
                    strokeColor="var(--portal-action)"
                    railColor="var(--portal-track)"
                    format={() => (
                      <span className="portal-summary__percent">
                        {usedPercent}
                        <small>%</small>
                      </span>
                    )}
                  />
                )}
                <dl className="portal-summary__numbers">
                  <div>
                    <dt>{l('portalRemainingTraffic')}</dt>
                    <dd>{remaining}</dd>
                  </div>
                  <div>
                    <dt>{l('expires')}</dt>
                    <dd className="portal-summary__expiry" title={date(usage.expire)}>
                      {usage.expire
                        ? new Date(usage.expire).toLocaleDateString(i18n.resolvedLanguage)
                        : '—'}
                    </dd>
                  </div>
                </dl>
              </div>

              <dl className="portal-summary__usage">
                <div>
                  <dt>{l('usage')}</dt>
                  <dd>
                    {bytes(usage.used_traffic)}
                    {hasQuota && ' / ' + bytes(usage.data_limit)}
                  </dd>
                </div>
                <div>
                  <dt>{l('lifetime')}</dt>
                  <dd>{bytes(usage.lifetime_used_traffic)}</dd>
                </div>
              </dl>
            </>
          )}

          <div className="portal-summary__actions">
            <Button
              type="primary"
              className="portal-primary"
              href={canUseSubscription ? '#/subscription' : '#/plans'}
            >
              {canUseSubscription ? l('subscriptionLink') : l('portalShop')}
            </Button>
            {hasEntitlement && (
              <Button
                className="portal-secondary"
                href={canUseSubscription ? '#/plans' : '#/subscription'}
              >
                {canUseSubscription ? l('portalShop') : l('subscriptionLink')}
              </Button>
            )}
          </div>
        </section>

        <a className="portal-feature" href={latest ? '#/announcements/' + latest.id : '#/external'}>
          <img
            src={useCustomCover ? portalCoverURL(coverVersion) : bridge}
            onError={useCustomCover ? () => setFailedCover(coverVersion) : undefined}
            alt=""
            fetchPriority="high"
          />
          <span className="portal-feature__caption">
            <span className="portal-feature__text">
              {latest && <span>{l('latestAnnouncement')}</span>}
              <strong>{latest?.title ?? sl('mySources')}</strong>
            </span>
            <ArrowRightOutlined aria-hidden />
          </span>
        </a>
      </div>

      <section className="portal-shortcuts" aria-labelledby="portal-shortcuts">
        <h2 id="portal-shortcuts">{l('portalShortcuts')}</h2>
        <div className="portal-shortcuts__links">
          <a href="#/wallet">
            <span className="portal-shortcuts__icon portal-shortcuts__icon--wallet">
              <WalletOutlined aria-hidden />
            </span>
            <span className="portal-shortcuts__label">
              <strong>{l('wallet')}</strong>
              <span>
                {l('balance')} <b>{money(account.wallet_balance_minor)}</b>
              </span>
            </span>
            <RightOutlined className="portal-shortcuts__arrow" aria-hidden />
          </a>
          <a href="#/password">
            <span className="portal-shortcuts__icon portal-shortcuts__icon--security">
              <LockOutlined aria-hidden />
            </span>
            <span className="portal-shortcuts__label">
              <strong>{l('changePassword')}</strong>
            </span>
            <RightOutlined className="portal-shortcuts__arrow" aria-hidden />
          </a>
        </div>
      </section>
    </div>
  );
}
