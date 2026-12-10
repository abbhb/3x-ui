import { useState } from 'react';
import { WalletOutlined } from '@ant-design/icons';
import { Button, Empty, Popconfirm, Spin } from 'antd';
import { useTranslation } from 'react-i18next';
import { bytes, money } from '@/pages/commerce/commerceFormat';
import type { Account, Plan } from '@/schemas/commerce';

interface PortalCatalogProps {
  account: Account;
  plans: Plan[];
  loading: boolean;
  locked: boolean;
  onPurchase: (planId: number) => Promise<void>;
}

export default function PortalCatalog({
  account,
  plans,
  loading,
  locked,
  onPurchase,
}: PortalCatalogProps) {
  const { t } = useTranslation();
  const l = (key: string) => t('pages.commerce.' + key);
  const [duration, setDuration] = useState<number | null>(null);
  const durations = [...new Set(plans.map((plan) => plan.duration_days))].sort((a, b) => a - b);
  const selectedDuration = duration !== null && durations.includes(duration) ? duration : null;
  const visiblePlans =
    selectedDuration === null
      ? plans
      : plans.filter((plan) => plan.duration_days === selectedDuration);

  return (
    <section className="portal-catalog" aria-label={l('portalShop')}>
      <div className="portal-catalog__toolbar">
        {durations.length > 1 && (
          <div className="portal-period" role="group" aria-label={l('portalDurationFilter')}>
            {[null, ...durations].map((term) => (
              <button
                type="button"
                key={term ?? 'all'}
                aria-pressed={term === selectedDuration}
                onClick={() => setDuration(term)}
              >
                {term === null
                  ? l('portalAllDurations')
                  : t('pages.commerce.portalDays', { count: term })}
              </button>
            ))}
          </div>
        )}
        <a className="portal-balance-chip" href="#/wallet">
          <WalletOutlined aria-hidden />
          <span>{l('balance')}</span>
          <strong>{money(account.wallet_balance_minor)}</strong>
        </a>
      </div>

      {loading ? (
        <div className="portal-empty">
          <Spin />
        </div>
      ) : visiblePlans.length ? (
        <div className="portal-plans">
          {visiblePlans.map((plan) => {
            const current = account.subscription?.plan_id === plan.id;
            const insufficient = plan.price_minor > account.wallet_balance_minor;
            const warning = !plan.has_routes
              ? l('portalPlanUnavailable')
              : insufficient
                ? l('insufficient')
                : '';
            const planTitleId = 'portal-plan-' + plan.id;
            const helpId = planTitleId + '-help';
            return (
              <article
                key={plan.id}
                aria-labelledby={planTitleId}
                className="portal-plan"
                data-current={current || undefined}
              >
                <div className="portal-plan__name">
                  <h2 id={planTitleId}>{plan.name}</h2>
                  {current && (
                    <span className="portal-status" data-active>
                      {l('currentPlan')}
                    </span>
                  )}
                </div>
                <strong className="portal-plan__price">{money(plan.price_minor)}</strong>
                <dl className="portal-plan__facts">
                  <div>
                    <dt>{l('portalPlanQuota')}</dt>
                    <dd>{plan.data_limit ? bytes(plan.data_limit) : l('unlimited')}</dd>
                  </div>
                  <div>
                    <dt>{l('portalValidity')}</dt>
                    <dd>{t('pages.commerce.portalDays', { count: plan.duration_days })}</dd>
                  </div>
                </dl>
                {plan.description && <p className="portal-plan__description">{plan.description}</p>}

                <div className="portal-plan__footer">
                  {warning && (
                    <p className="portal-plan__hint" id={helpId}>
                      {warning}
                    </p>
                  )}
                  <Popconfirm
                    title={l('purchaseConfirm')}
                    onConfirm={() => onPurchase(plan.id)}
                    okText={l('confirm')}
                    cancelText={l('cancel')}
                  >
                    <Button
                      type="primary"
                      block
                      className="portal-primary"
                      aria-describedby={warning ? helpId : undefined}
                      disabled={locked || !plan.has_routes || insufficient}
                    >
                      {l(current ? 'portalBuyAgain' : 'portalBuy')}
                    </Button>
                  </Popconfirm>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="portal-empty">
          <Empty description={l('noPlans')} />
        </div>
      )}
    </section>
  );
}
